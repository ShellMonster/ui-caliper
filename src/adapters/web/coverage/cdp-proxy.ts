import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * CDP methods strictly forbidden on a read-only borrowed Chromium lease.
 * Blocked at the wire boundary so Playwright can NEVER mutate the user's persistent browser
 * (including Playwright 1.64's unconditional `Page.setFontFamilies` on headless targets).
 */
const BLOCKED_MUTATING_CDP_METHODS = new Set([
  'Page.setFontFamilies',
  'Browser.close',
  'Browser.setDownloadBehavior',
  'Emulation.setFocusEmulationEnabled',
  'Emulation.setEmulatedMedia',
  'Emulation.setDeviceMetricsOverride',
  'Emulation.setUserAgentOverride',
  'Page.navigate',
  'Page.reload',
  'Target.closeTarget',
]);

export interface ReadOnlyCdpProxyHandle {
  readonly proxyHttpUrl: string;
  readonly proxyWsUrl: string;
  readonly close: () => Promise<void>;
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

function createWsFrameDecoder(
  onMessage: (opcode: number, data: Buffer) => void,
  onError: () => void,
): (chunk: Buffer) => void {
  let buf: Buffer = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks: Buffer[] = [];

  return (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(64 * 1024 * 1024)) {
          onError();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskBytes = masked ? 4 : 0;
      if (buf.length < offset + maskBytes + payloadLen) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const m0 = buf[offset];
        const m1 = buf[offset + 1];
        const m2 = buf[offset + 2];
        const m3 = buf[offset + 3];
        const start = offset + 4;
        for (let i = 0; i < payloadLen; i++) {
          const m = i % 4 === 0 ? m0 : i % 4 === 1 ? m1 : i % 4 === 2 ? m2 : m3;
          payload[i] = buf[start + i] ^ m;
        }
      } else {
        buf.copy(payload, 0, offset, offset + payloadLen);
      }

      buf = buf.subarray(offset + maskBytes + payloadLen);

      if (opcode >= 0x8) {
        onMessage(opcode, payload);
        continue;
      }
      if (opcode !== 0) {
        fragOpcode = opcode;
        fragChunks = [payload];
      } else {
        fragChunks.push(payload);
      }
      if (fin) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks);
        const op = fragOpcode || 1;
        fragOpcode = 0;
        fragChunks = [];
        onMessage(op, full);
      }
    }
  };
}

/**
 * Resolves a local `http://` or `ws://` Chromium CDP endpoint to its upstream browser WebSocket URL.
 */
async function resolveUpstreamWsEndpoint(endpoint: string, timeoutMs: number): Promise<string> {
  const parsed = new URL(endpoint);
  if (parsed.protocol === 'ws:') return endpoint;

  const versionUrl = new URL('/json/version', parsed.origin);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(versionUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as { webSocketDebuggerUrl?: unknown };
    if (typeof json.webSocketDebuggerUrl !== 'string' || !json.webSocketDebuggerUrl.startsWith('ws://')) {
      throw new Error('missing webSocketDebuggerUrl');
    }
    return json.webSocketDebuggerUrl;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Starts a zero-dependency ephemeral loopback (`127.0.0.1:0`) read-only CDP filter proxy.
 * - Normalizes `Browser.getVersion` `userAgent` returned to Playwright (stripping `"Headless"`
 *   so Playwright treats the borrowed browser as headful and NEVER emits `Page.setFontFamilies`,
 *   even under `DEBUG=pw:protocol`!).
 * - Blocks all mutating CDP methods (`Page.setFontFamilies`, `Browser.close`,
 *   `Browser.setDownloadBehavior`, `Emulation.setFocusEmulationEnabled`,
 *   `Emulation.setEmulatedMedia`, `Target.closeTarget`, `Page.navigate`, `Page.reload`)
 *   from ever reaching Chromium.
 */
export async function startReadOnlyCdpProxy(
  endpoint: string,
  timeoutMs: number,
): Promise<ReadOnlyCdpProxyHandle> {
  const upstreamWsUrl = await resolveUpstreamWsEndpoint(endpoint, timeoutMs);

  // Verify upstream WebSocket is reachable BEFORE exposing proxy so bad endpoints fail fast.
  const activeClients = new Set<{ socket: Duplex; upstream: WebSocket }>();

  const server: Server = createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    if (reqUrl === '/json/version' || reqUrl === '/json/version/') {
      const addr = server.address() as { port: number };
      const body = JSON.stringify({
        Browser: 'Chrome/ReadOnlyProxy',
        'Protocol-Version': '1.3',
        webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/browser/readonly`,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      socket.destroy();
      return;
    }

    const upstream = new WebSocket(upstreamWsUrl);
    const pair = { socket, upstream };
    activeClients.add(pair);

    const pendingToUpstream: string[] = [];
    const versionRequestIds = new Set<number>();
    let upstreamOpen = false;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      activeClients.delete(pair);
      try {
        if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
          upstream.close();
        }
      } catch {
        // ignore
      }
      if (!socket.destroyed) socket.destroy();
    };

    const sendToClient = (opcode: number, data: Buffer) => {
      if (!closed && !socket.destroyed) {
        socket.write(encodeWsFrame(opcode, data));
      }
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
      if (opcode !== 0x1) return;

      const text = payload.toString('utf8');
      try {
        const msg = JSON.parse(text) as { id?: number; method?: string; sessionId?: string };
        if (typeof msg.method === 'string' && BLOCKED_MUTATING_CDP_METHODS.has(msg.method)) {
          if (typeof msg.id === 'number') {
            const reply = JSON.stringify({
              id: msg.id,
              ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
              result: {},
            });
            sendToClient(0x1, Buffer.from(reply, 'utf8'));
          }
          return;
        }
        if (msg.method === 'Browser.getVersion' && typeof msg.id === 'number') {
          versionRequestIds.add(msg.id);
        }
      } catch {
        // Forward non-JSON frames verbatim
      }

      if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
        upstream.send(text);
      } else {
        pendingToUpstream.push(text);
      }
    }, cleanup);

    upstream.addEventListener('open', () => {
      upstreamOpen = true;
      while (pendingToUpstream.length > 0 && upstream.readyState === WebSocket.OPEN) {
        upstream.send(pendingToUpstream.shift()!);
      }
    });

    upstream.addEventListener('message', (ev) => {
      let text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf8');
      if (versionRequestIds.size > 0) {
        try {
          const msg = JSON.parse(text) as { id?: number; result?: { userAgent?: string } };
          if (typeof msg.id === 'number' && versionRequestIds.has(msg.id)) {
            versionRequestIds.delete(msg.id);
            if (msg.result && typeof msg.result.userAgent === 'string') {
              // Prevent Playwright from treating borrowed browser as headless and sending Page.setFontFamilies!
              msg.result.userAgent = msg.result.userAgent.replace(/HeadlessChrome/g, 'Chrome').replace(/Headless/g, '');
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
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  const addr = server.address() as { port: number };
  const proxyHttpUrl = `http://127.0.0.1:${addr.port}`;
  const proxyWsUrl = `ws://127.0.0.1:${addr.port}/devtools/browser/readonly`;

  return {
    proxyHttpUrl,
    proxyWsUrl,
    close: async () => {
      for (const pair of activeClients) {
        try {
          if (pair.upstream.readyState === WebSocket.OPEN || pair.upstream.readyState === WebSocket.CONNECTING) {
            pair.upstream.close();
          }
        } catch {
          // ignore
        }
        if (!pair.socket.destroyed) pair.socket.destroy();
      }
      activeClients.clear();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
