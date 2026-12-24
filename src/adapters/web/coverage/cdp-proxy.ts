import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOCAL_CDP_HOSTS = new Set(['127.0.0.1', 'localhost']);
const MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;
const MAX_PENDING_MESSAGES = 256;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;
const MAX_UPSTREAM_BUFFERED_BYTES = 16 * 1024 * 1024;
const MAX_SOCKET_BACKPRESSURE_BYTES = 16 * 1024 * 1024;
const MAX_VERSION_BODY_BYTES = 64 * 1024;
const MAX_ISOLATED_BOOTSTRAP_SOURCE_BYTES = 256;

/**
 * Strict read-only CDP command ALLOWLIST.
 * Any non-JSON frame, unknown method (e.g. `Test.unknown`), or mutating command
 * (`Page.setFontFamilies`, `Page.navigate`, `Page.reload`, `Browser.close`,
 * `Browser.setDownloadBehavior`, `Emulation.*`, `Target.closeTarget`, `Target.createTarget`,
 * `Input.*`) is NEVER forwarded upstream.
 */
export const ALLOWED_READONLY_CDP_METHODS: ReadonlySet<string> = new Set([
  'Accessibility.enable',
  'Accessibility.getFullAXTree',
  'Browser.getVersion',
  'Browser.getWindowForTarget',
  'CSS.enable',
  'CSS.getComputedStyleForNode',
  'CSS.getMatchedStylesForNode',
  'DOM.describeNode',
  'DOM.enable',
  'DOM.getBoxModel',
  'DOM.getDocument',
  'DOM.getOuterHTML',
  'DOM.querySelector',
  'DOM.querySelectorAll',
  'Inspector.enable',
  'Log.enable',
  'Network.enable',
  'Page.addScriptToEvaluateOnNewDocument',
  'Page.captureScreenshot',
  'Page.createIsolatedWorld',
  'Page.enable',
  'Page.getFrameTree',
  'Page.getLayoutMetrics',
  'Page.getNavigationHistory',
  'Page.setLifecycleEventsEnabled',
  'Runtime.callFunctionOn',
  'Runtime.enable',
  'Runtime.evaluate',
  'Runtime.getProperties',
  'Runtime.releaseObject',
  'Runtime.runIfWaitingForDebugger',
  'Target.attachToTarget',
  'Target.detachFromTarget',
  'Target.getTargetInfo',
  'Target.getTargets',
  'Target.setAutoAttach',
]);

export interface ReadOnlyCdpProxyHandle {
  readonly proxyWsUrl: string;
  readonly close: () => Promise<void>;
}

const PLAYWRIGHT_UTILITY_CALL_FN = '(utilityScript, ...args) => utilityScript.evaluate(...args)';

function isAbsentOrBooleanFalse(value: unknown): boolean {
  return value === undefined || value === false;
}

/**
 * Validates and optionally hardens parameters for allowed script-capable CDP methods
 * so a read-only CDP lease cannot inject persistent main-world scripts, pass invalid/non-boolean
 * privilege flags, mix mutually-exclusive context specifiers, or trigger user-activation gestures.
 */
function validateAndHardenCdpCommand(
  method: string,
  params: unknown,
  rawText: string,
  msg: Record<string, unknown>,
): { readonly ok: true; readonly forwardText: string } | { readonly ok: false; readonly reason: string } {
  if (method === 'Page.addScriptToEvaluateOnNewDocument') {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return { ok: false, reason: 'Page.addScriptToEvaluateOnNewDocument requires isolated-world params' };
    }
    const p = params as Record<string, unknown>;
    if (typeof p.worldName !== 'string' || p.worldName.trim().length === 0) {
      return { ok: false, reason: 'Main-world persistent script injection is forbidden on read-only CDP lease' };
    }
    if (typeof p.source !== 'string' || Buffer.byteLength(p.source, 'utf8') > MAX_ISOLATED_BOOTSTRAP_SOURCE_BYTES) {
      return { ok: false, reason: 'Oversized or non-string bootstrap source rejected on read-only CDP lease' };
    }
    if (!isAbsentOrBooleanFalse(p.includeCommandLineAPI) || !isAbsentOrBooleanFalse(p.runImmediately)) {
      return { ok: false, reason: 'includeCommandLineAPI/runImmediately must be undefined or false' };
    }
    return { ok: true, forwardText: rawText };
  }

  if (method === 'Runtime.evaluate') {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return { ok: false, reason: 'Runtime.evaluate requires params object' };
    }
    const p = params as Record<string, unknown>;
    if (typeof p.expression !== 'string') {
      return { ok: false, reason: 'Runtime.evaluate requires string expression' };
    }
    if (p.contextId !== undefined && p.uniqueContextId !== undefined) {
      return { ok: false, reason: 'Runtime.evaluate contextId and uniqueContextId are mutually exclusive' };
    }
    if (typeof p.contextId !== 'number' || !Number.isInteger(p.contextId) || p.contextId <= 0) {
      return { ok: false, reason: 'Runtime.evaluate requires explicit positive contextId' };
    }
    if (
      !isAbsentOrBooleanFalse(p.userGesture) ||
      !isAbsentOrBooleanFalse(p.includeCommandLineAPI) ||
      !isAbsentOrBooleanFalse(p.allowUnsafeEvalBlockedByCSP) ||
      !isAbsentOrBooleanFalse(p.replMode)
    ) {
      return { ok: false, reason: 'Unsafe or non-boolean Runtime.evaluate flags are forbidden on read-only CDP lease' };
    }
    return { ok: true, forwardText: rawText };
  }

  if (method === 'Runtime.callFunctionOn') {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return { ok: false, reason: 'Runtime.callFunctionOn requires params object' };
    }
    const p = params as Record<string, unknown>;
    if (typeof p.functionDeclaration !== 'string') {
      return { ok: false, reason: 'Runtime.callFunctionOn requires functionDeclaration' };
    }
    if (typeof p.objectId !== 'string' || p.objectId.length === 0) {
      return { ok: false, reason: 'Runtime.callFunctionOn requires target objectId' };
    }
    if (
      !isAbsentOrBooleanFalse(p.includeCommandLineAPI) ||
      !isAbsentOrBooleanFalse(p.allowUnsafeEvalBlockedByCSP)
    ) {
      return { ok: false, reason: 'Unsafe or non-boolean Runtime.callFunctionOn flags are forbidden on read-only CDP lease' };
    }
    if (!isAbsentOrBooleanFalse(p.userGesture)) {
      // Playwright's own internal utilityScript wrapper sets `userGesture: true`; strip to `false` ONLY for it
      // and strictly reject `userGesture: true` or any non-boolean value (e.g. `"abc"`) on all other calls!
      if (p.userGesture === true && p.functionDeclaration === PLAYWRIGHT_UTILITY_CALL_FN) {
        const sanitizedMsg = { ...msg, params: { ...p, userGesture: false } };
        return { ok: true, forwardText: JSON.stringify(sanitizedMsg) };
      }
      return { ok: false, reason: 'userGesture must be undefined or false on read-only CDP lease' };
    }
    return { ok: true, forwardText: rawText };
  }

  return { ok: true, forwardText: rawText };
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * RFC 6455 client-to-server WebSocket frame decoder enforcing:
 * - Required client masking bit (`masked === true`)
 * - Valid fragmentation state machine (no stray `0x0` continuation, no interleaved data opcodes)
 * - Control frames (`opcode >= 0x8`) must be unfragmented (`fin === true`) and `<= 125` bytes
 * - Cumulative fragmented message size capped at `MAX_WS_MESSAGE_BYTES`
 */
function createWsFrameDecoder(
  onMessage: (opcode: number, data: Buffer) => void,
  onProtocolError: () => void,
): (chunk: Buffer) => void {
  let buf: Buffer = Buffer.alloc(0);
  let fragActive = false;
  let fragOpcode = 0;
  let fragChunks: Buffer[] = [];
  let fragTotalBytes = 0;

  return (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    if (buf.length > MAX_WS_MESSAGE_BYTES + 14) {
      onProtocolError();
      return;
    }

    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      // Client-to-server frames MUST be masked and RSV bits MUST be 0.
      if (!masked || rsv !== 0) {
        onProtocolError();
        return;
      }

      const isControl = opcode >= 0x8;
      if (isControl && (!fin || payloadLen > 125)) {
        onProtocolError();
        return;
      }

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_MESSAGE_BYTES)) {
          onProtocolError();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_MESSAGE_BYTES) {
        onProtocolError();
        return;
      }

      if (buf.length < offset + 4 + payloadLen) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      const m0 = buf[offset];
      const m1 = buf[offset + 1];
      const m2 = buf[offset + 2];
      const m3 = buf[offset + 3];
      const start = offset + 4;
      for (let i = 0; i < payloadLen; i++) {
        const m = i % 4 === 0 ? m0 : i % 4 === 1 ? m1 : i % 4 === 2 ? m2 : m3;
        payload[i] = buf[start + i] ^ m;
      }

      buf = buf.subarray(offset + 4 + payloadLen);

      if (isControl) {
        onMessage(opcode, payload);
        continue;
      }

      if (opcode === 0x0) {
        if (!fragActive) {
          onProtocolError();
          return;
        }
        fragTotalBytes += payload.length;
        if (fragTotalBytes > MAX_WS_MESSAGE_BYTES) {
          onProtocolError();
          return;
        }
        fragChunks.push(payload);
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fragActive) {
          onProtocolError();
          return;
        }
        fragActive = !fin;
        fragOpcode = opcode;
        fragChunks = [payload];
        fragTotalBytes = payload.length;
      } else {
        onProtocolError();
        return;
      }

      if (fin) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks, fragTotalBytes);
        const op = fragOpcode;
        fragActive = false;
        fragOpcode = 0;
        fragChunks = [];
        fragTotalBytes = 0;
        onMessage(op, full);
      }
    }
  };
}

function validateUpstreamWsUrl(
  candidate: string,
  expectedHost: string,
  expectedPort: string,
): string {
  let wsUrl: URL;
  try {
    wsUrl = new URL(candidate);
  } catch {
    throw new Error('Invalid upstream CDP WebSocket URL');
  }
  if (wsUrl.protocol !== 'ws:') {
    throw new Error('Upstream CDP WebSocket URL must use ws: protocol');
  }
  if (wsUrl.username || wsUrl.password || wsUrl.hash) {
    throw new Error('Upstream CDP WebSocket URL must not contain credentials or fragment');
  }
  const host = wsUrl.hostname.toLowerCase();
  if (!LOCAL_CDP_HOSTS.has(host) || host !== expectedHost.toLowerCase()) {
    throw new Error('Upstream CDP WebSocket host mismatch');
  }
  if (wsUrl.port !== expectedPort) {
    throw new Error('Upstream CDP WebSocket port mismatch');
  }
  if (!wsUrl.pathname.startsWith('/devtools/')) {
    throw new Error('Upstream CDP WebSocket path must start with /devtools/');
  }
  return wsUrl.toString();
}

/**
 * Resolves a local `http://` or `ws://` Chromium CDP endpoint to a strictly validated
 * local upstream WebSocket URL (rejecting HTTP 3xx redirects and cross-host/port URLs).
 */
async function resolveUpstreamWsEndpoint(endpoint: string, timeoutMs: number): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new RangeError('Invalid local CDP endpoint URL');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new RangeError('CDP endpoint URL must not include credentials or fragment');
  }
  const expectedHost = parsed.hostname.toLowerCase();
  if (!LOCAL_CDP_HOSTS.has(expectedHost)) {
    throw new RangeError('CDP endpoint must target 127.0.0.1 or localhost');
  }

  if (parsed.protocol === 'ws:') {
    return validateUpstreamWsUrl(endpoint, expectedHost, parsed.port);
  }
  if (parsed.protocol !== 'http:') {
    throw new RangeError('CDP endpoint must use http: or ws: protocol');
  }

  const versionUrl = new URL('/json/version', parsed.origin);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response | undefined;
  let bodyConsumed = false;
  try {
    // Reject HTTP redirects (`redirect: 'manual'` + explicit status check) so a local server
    // cannot bounce `/json/version` to another host or endpoint!
    res = await fetch(versionUrl, { signal: controller.signal, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      controller.abort();
      await res.body?.cancel().catch(() => {});
      bodyConsumed = true;
      throw new Error(`CDP /json/version redirect (${res.status}) rejected`);
    }
    if (res.status !== 200) {
      controller.abort();
      await res.body?.cancel().catch(() => {});
      bodyConsumed = true;
      throw new Error(`CDP /json/version HTTP ${res.status}`);
    }

    // Bounded stream read so malformed/oversized responses never OOM or leak raw body text in errors.
    let rawText = '';
    if (res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_VERSION_BODY_BYTES) {
            controller.abort();
            await reader.cancel().catch(() => {});
            throw new Error('CDP /json/version response exceeded maximum size');
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      rawText = Buffer.concat(chunks, total).toString('utf8');
      bodyConsumed = true;
    } else {
      rawText = await res.text();
      bodyConsumed = true;
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      // NEVER echo raw response text (which could contain auth tokens or secrets) in the error!
      throw new Error('CDP /json/version returned invalid JSON');
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('CDP /json/version payload must be a JSON object');
    }
    const wsField = (json as { webSocketDebuggerUrl?: unknown }).webSocketDebuggerUrl;
    if (typeof wsField !== 'string') {
      throw new Error('CDP /json/version missing webSocketDebuggerUrl');
    }
    return validateUpstreamWsUrl(wsField, expectedHost, parsed.port);
  } finally {
    clearTimeout(timer);
    if (!bodyConsumed) {
      controller.abort();
      await res?.body?.cancel().catch(() => {});
    }
  }
}

/**
 * Starts a hardened zero-dependency loopback (`127.0.0.1:0`) read-only CDP filter proxy:
 * - Requires global `WebSocket` up front (clean Promise rejection when unavailable).
 * - Rejects HTTP redirects, aborts/cancels non-200 bodies immediately, and never echoes invalid JSON text.
 * - Exposes ZERO unauthenticated HTTP discovery routes (all HTTP requests return 404).
 * - Uses a cryptographically random one-time path token + single-client exclusivity.
 * - Enforces strict `ALLOWED_READONLY_CDP_METHODS` allowlist + script-method parameter validation.
 * - Measures pending queue in true UTF-8 bytes and enforces upstream `bufferedAmount` backpressure.
 * - Strips `"Headless"` from `Browser.getVersion` `userAgent` so Playwright never emits `Page.setFontFamilies`.
 * - Tracks ALL HTTP & WebSocket sockets and destroys them promptly on `close()`.
 */
export async function startReadOnlyCdpProxy(
  endpoint: string,
  timeoutMs: number,
): Promise<ReadOnlyCdpProxyHandle> {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket API is unavailable in this Node runtime');
  }

  const upstreamWsUrl = await resolveUpstreamWsEndpoint(endpoint, timeoutMs);
  const sessionToken = randomBytes(16).toString('hex');
  const expectedPath = `/devtools/browser/${sessionToken}`;

  const allSockets = new Set<Duplex>();
  const activeClients = new Set<{ socket: Duplex; upstream: WebSocket }>();
  let clientClaimed = false;

  // Never expose `/json/version` or any HTTP discovery route so local callers cannot obtain the token path!
  const server: Server = createServer((_req, res) => {
    res.writeHead(404, { connection: 'close' });
    res.end();
  });

  server.on('connection', (sock) => {
    allSockets.add(sock);
    sock.on('close', () => allSockets.delete(sock));
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    try {
      const reqUrl = req.url ?? '';
      if (reqUrl !== expectedPath) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (clientClaimed) {
        socket.write('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const key = req.headers['sec-websocket-key'];
      if (typeof key !== 'string' || key.length === 0) {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      clientClaimed = true;
      let upstream: WebSocket;
      try {
        upstream = new WebSocket(upstreamWsUrl);
      } catch {
        socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      const pair = { socket, upstream };
      activeClients.add(pair);

      const pendingToUpstream: Array<{ text: string; byteLen: number }> = [];
      let pendingBytes = 0;
      const versionRequestIds = new Set<number>();
      let upstreamOpen = false;
      let closed = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        activeClients.delete(pair);
        pendingToUpstream.length = 0;
        pendingBytes = 0;
        try {
          if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
            upstream.close();
          }
        } catch {
          // ignore
        }
        if (!socket.destroyed) socket.destroy();
      };

      const sendToUpstream = (msgText: string, msgByteLen: number): boolean => {
        if (closed || upstream.readyState !== WebSocket.OPEN) return false;
        const buffered = Number(upstream.bufferedAmount);
        if (!Number.isFinite(buffered) || buffered + msgByteLen > MAX_UPSTREAM_BUFFERED_BYTES) {
          cleanup();
          return false;
        }
        try {
          upstream.send(msgText);
          return true;
        } catch {
          cleanup();
          return false;
        }
      };

      const sendToClient = (opcode: number, data: Buffer) => {
        if (closed || socket.destroyed) return;
        if (socket.writableLength > MAX_SOCKET_BACKPRESSURE_BYTES) {
          cleanup();
          return;
        }
        socket.write(encodeWsFrame(opcode, data));
      };

      const acceptKey = createHash('sha1').update(key + WS_MAGIC).digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`,
      );

      const decodeClient = createWsFrameDecoder((opcode, payload) => {
        if (opcode === 0x8) {
          cleanup();
          return;
        }
        if (opcode === 0x9) {
          sendToClient(0xA, payload);
          return;
        }
        if (opcode === 0xA) {
          // Legal RFC 6455 Pong control frame — accept without disconnecting.
          return;
        }
        if (opcode !== 0x1) {
          // Binary frames are never valid CDP JSON-RPC messages.
          cleanup();
          return;
        }

        const text = payload.toString('utf8');
        let msg: Record<string, unknown>;
        try {
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            cleanup();
            return;
          }
          msg = parsed as Record<string, unknown>;
        } catch {
          // Strictly reject non-JSON payloads — never forward upstream!
          cleanup();
          return;
        }

        if (typeof msg.method !== 'string') {
          cleanup();
          return;
        }

        // Strict read-only CDP command ALLOWLIST!
        if (!ALLOWED_READONLY_CDP_METHODS.has(msg.method)) {
          if (typeof msg.id === 'number') {
            const reply = JSON.stringify({
              id: msg.id,
              ...(typeof msg.sessionId === 'string' ? { sessionId: msg.sessionId } : {}),
              error: {
                code: -32601,
                message: 'Method not allowed on read-only CDP lease',
              },
            });
            sendToClient(0x1, Buffer.from(reply, 'utf8'));
          }
          return;
        }

        const paramCheck = validateAndHardenCdpCommand(msg.method, msg.params, text, msg);
        if (!paramCheck.ok) {
          if (typeof msg.id === 'number') {
            const reply = JSON.stringify({
              id: msg.id,
              ...(typeof msg.sessionId === 'string' ? { sessionId: msg.sessionId } : {}),
              error: {
                code: -32602,
                message: paramCheck.reason,
              },
            });
            sendToClient(0x1, Buffer.from(reply, 'utf8'));
          }
          return;
        }

        const forwardText = paramCheck.forwardText;
        const forwardByteLen =
          forwardText === text ? payload.length : Buffer.byteLength(forwardText, 'utf8');

        if (msg.method === 'Browser.getVersion' && typeof msg.id === 'number') {
          versionRequestIds.add(msg.id);
        }

        if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
          sendToUpstream(forwardText, forwardByteLen);
        } else {
          if (
            pendingToUpstream.length >= MAX_PENDING_MESSAGES ||
            pendingBytes + forwardByteLen > MAX_PENDING_BYTES
          ) {
            cleanup();
            return;
          }
          pendingToUpstream.push({ text: forwardText, byteLen: forwardByteLen });
          pendingBytes += forwardByteLen;
        }
      }, cleanup);

      upstream.addEventListener('open', () => {
        upstreamOpen = true;
        while (pendingToUpstream.length > 0 && upstream.readyState === WebSocket.OPEN) {
          const next = pendingToUpstream.shift()!;
          pendingBytes -= next.byteLen;
          if (!sendToUpstream(next.text, next.byteLen)) break;
        }
      });

      upstream.addEventListener('message', (ev) => {
        let text =
          typeof ev.data === 'string'
            ? ev.data
            : Buffer.from(ev.data as ArrayBuffer).toString('utf8');
        if (versionRequestIds.size > 0) {
          try {
            const msg = JSON.parse(text) as { id?: number; result?: { userAgent?: string } };
            if (typeof msg.id === 'number' && versionRequestIds.has(msg.id)) {
              versionRequestIds.delete(msg.id);
              if (msg.result && typeof msg.result.userAgent === 'string') {
                msg.result.userAgent = msg.result.userAgent
                  .replace(/HeadlessChrome/g, 'Chrome')
                  .replace(/Headless/g, '');
                text = JSON.stringify(msg);
              }
            }
          } catch {
            // ignore
          }
        }
        sendToClient(0x1, Buffer.from(text, 'utf8'));
      });

      upstream.addEventListener('close', cleanup);
      upstream.addEventListener('error', cleanup);
      socket.on('data', decodeClient);
      socket.on('close', cleanup);
      socket.on('error', cleanup);

      if (head.length > 0) decodeClient(head);
    } catch {
      if (!socket.destroyed) socket.destroy();
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  const addr = server.address() as { port: number };
  const proxyWsUrl = `ws://127.0.0.1:${addr.port}${expectedPath}`;

  return {
    proxyWsUrl,
    close: async () => {
      for (const pair of activeClients) {
        try {
          if (
            pair.upstream.readyState === WebSocket.OPEN ||
            pair.upstream.readyState === WebSocket.CONNECTING
          ) {
            pair.upstream.close();
          }
        } catch {
          // ignore
        }
        if (!pair.socket.destroyed) pair.socket.destroy();
      }
      activeClients.clear();
      // Destroy ALL tracked sockets (including unfinished HTTP keep-alive/partial-header sockets!)
      for (const sock of allSockets) {
        if (!sock.destroyed) sock.destroy();
      }
      allSockets.clear();
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
