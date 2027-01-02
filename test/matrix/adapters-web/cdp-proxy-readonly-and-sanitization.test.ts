import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALLOWED_READONLY_CDP_METHODS,
  startReadOnlyCdpProxy,
  type ReadOnlyCdpProxyHandle,
} from '../../../src/adapters/web/coverage/cdp-proxy.js';
import {
  redactSecretsInText,
  sanitizeRouteUrlForProvenance,
  sanitizeUrlForDisplay,
  validateLocalCdpUrl,
} from '../../../src/core/url-sanitize.js';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

interface MockUpstreamServer {
  readonly origin: string;
  readonly port: number;
  readonly wsUrl: string;
  readonly forwardedCommands: Array<{ id?: number; method: string; params?: unknown }>;
  readonly getOpenSocketCount: () => number;
  close(): Promise<void>;
}

function encodeServerTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const hdr = Buffer.allocUnsafe(4);
  hdr[0] = 0x81;
  hdr[1] = 126;
  hdr.writeUInt16BE(payload.length, 2);
  return Buffer.concat([hdr, payload]);
}

function decodeMaskedClientFrames(chunk: Buffer): { readonly texts: string[]; readonly closed: boolean } {
  const texts: string[] = [];
  let closed = false;
  let offset = 0;
  while (offset + 2 <= chunk.length) {
    const opcode = chunk[offset] & 0x0f;
    const b1 = chunk[offset + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > chunk.length) break;
      len = chunk.readUInt16BE(pos);
      pos += 2;
    }
    const maskStart = pos;
    const dataStart = masked ? pos + 4 : pos;
    if (dataStart + len > chunk.length) break;
    if (opcode === 0x8) {
      closed = true;
    } else if (opcode === 0x1) {
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) {
        payload[i] = masked ? chunk[dataStart + i] ^ chunk[maskStart + (i % 4)] : chunk[dataStart + i];
      }
      texts.push(payload.toString('utf8'));
    }
    offset = dataStart + len;
  }
  return { texts, closed };
}

async function createMockCdpUpstream(
  httpHandler?: (req: IncomingMessage, res: import('node:http').ServerResponse) => void,
): Promise<MockUpstreamServer> {
  const forwardedCommands: Array<{ id?: number; method: string; params?: unknown }> = [];
  const openSockets = new Set<Duplex>();
  const secretPath = '/devtools/browser/9f8e7d6c-5b4a-3210-abcd-ef0123456789';

  const server: Server = createServer((req, res) => {
    if (req.url === '/__health') {
      res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' });
      res.end('ok');
      return;
    }
    if (httpHandler) {
      httpHandler(req, res);
      return;
    }
    if (req.url === '/json/version') {
      const addr = server.address() as { port: number };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: 'HeadlessChrome/131.0.0.0',
          webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}${secretPath}`,
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('connection', (sock) => {
    openSockets.add(sock);
    sock.on('close', () => openSockets.delete(sock));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(key + WS_MAGIC).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.on('data', (chunk: Buffer) => {
      const { texts, closed } = decodeMaskedClientFrames(chunk);
      for (const txt of texts) {
        try {
          const parsed = JSON.parse(txt) as { id?: number; method: string; params?: unknown };
          forwardedCommands.push(parsed);
          if (parsed.method === 'Browser.getVersion' && typeof parsed.id === 'number') {
            socket.write(
              encodeServerTextFrame(
                JSON.stringify({
                  id: parsed.id,
                  result: {
                    product: 'HeadlessChrome/131.0',
                    userAgent: 'Mozilla/5.0 HeadlessChrome/131.0 Safari/537.36',
                  },
                }),
              ),
            );
          } else if (typeof parsed.id === 'number') {
            socket.write(
              encodeServerTextFrame(JSON.stringify({ id: parsed.id, result: { ok: true } })),
            );
          }
        } catch {
          // ignore control frames
        }
      }
      if (closed && !socket.destroyed) {
        socket.end(Buffer.from([0x88, 0x00]));
      }
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = server.address() as { port: number };
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    wsUrl: `ws://127.0.0.1:${addr.port}${secretPath}`,
    forwardedCommands,
    getOpenSocketCount: () => openSockets.size,
    async close() {
      for (const s of openSockets) {
        if (!s.destroyed) s.destroy();
      }
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

describe('Read-only CDP proxy adversarial security, socket hygiene & full-chain sanitization', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn().catch(() => {});
    }
  });

  it('destroys sockets immediately without hanging on HTTP 403, 500, 302 redirect, and malformed JSON', async () => {
    const failureModes = [
      {
        name: 'HTTP 403',
        expected: /HTTP 403/,
        handler: (_req: IncomingMessage, res: import('node:http').ServerResponse) => {
          res.writeHead(403, { 'content-type': 'text/plain' });
          res.write('Forbidden body that never finishes if kept alive');
          // Intentionally keep stream open unless client destroys socket!
        },
      },
      {
        name: 'HTTP 500',
        expected: /HTTP 500/,
        handler: (_req: IncomingMessage, res: import('node:http').ServerResponse) => {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.write('Internal Server Error stream');
        },
      },
      {
        name: 'HTTP 302 redirect',
        expected: /redirect \(302\) rejected/,
        handler: (_req: IncomingMessage, res: import('node:http').ServerResponse) => {
          res.writeHead(302, { location: 'http://evil.example/json/version' });
          res.end();
        },
      },
      {
        name: 'Malformed JSON never echoes secret body',
        expected: /invalid JSON/,
        handler: (_req: IncomingMessage, res: import('node:http').ServerResponse) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('NOT-JSON-BEARER-SECRET-TOKEN-99999');
        },
      },
    ] as const;

    for (const mode of failureModes) {
      const upstream = await createMockCdpUpstream(mode.handler);
      cleanups.push(() => upstream.close());

      let caught: Error | undefined;
      try {
        await startReadOnlyCdpProxy(upstream.origin, 1500);
      } catch (err) {
        caught = err instanceof Error ? err : new Error(String(err));
      }
      expect(caught).toBeDefined();
      expect(caught!.message).toMatch(mode.expected);
      expect(caught!.message).not.toContain('SECRET-TOKEN-99999');

      // Complete an independent loopback round-trip so the kernel delivers any pending TCP FIN/RST,
      // then assert the rejected /json/version socket was destroyed immediately (zero leaked sockets).
      const healthRes = await fetch(`${upstream.origin}/__health`, {
        headers: { connection: 'close' },
      });
      expect(healthRes.status).toBe(200);
      await healthRes.text();
      for (let tick = 0; tick < 8 && upstream.getOpenSocketCount() > 0; tick++) {
        await new Promise<void>((r) => setImmediate(r));
      }
      expect(upstream.getOpenSocketCount()).toBe(0);
    }
  });

  it('rejects all non-loopback hosts, IPv6 non-loopback, embedded credentials, and #fragment URLs', async () => {
    const forbiddenEndpoints = [
      'http://192.168.1.1:9222',
      'http://10.0.0.5:9222',
      'http://example.com:9222',
      'ws://evil.internal:9222/devtools/browser/abc',
      'http://[2001:db8::1]:9222',
      'http://[::1]:9222',
      'https://127.0.0.1:9222',
      'http://user:pass@127.0.0.1:9222',
      'http://127.0.0.1:9222/#secret-fragment',
      'ws://127.0.0.1:9222/devtools/browser/abc#frag',
    ] as const;

    for (const bad of forbiddenEndpoints) {
      expect(() => validateLocalCdpUrl(bad)).toThrow(RangeError);
      await expect(startReadOnlyCdpProxy(bad, 1000)).rejects.toThrow(RangeError);
    }

    // Valid loopback endpoints are accepted by validateLocalCdpUrl
    expect(validateLocalCdpUrl('http://127.0.0.1:9222').hostname).toBe('127.0.0.1');
    expect(validateLocalCdpUrl('ws://localhost:9222/devtools/browser/123').hostname).toBe(
      'localhost',
    );
  });

  it('blocks Browser.close, Page.setFontFamilies, Input.*, Emulation.*, and mutating Runtime.evaluate while forwarding allowed read-only methods', async () => {
    const upstream = await createMockCdpUpstream();
    cleanups.push(() => upstream.close());

    const proxy: ReadOnlyCdpProxyHandle = await startReadOnlyCdpProxy(upstream.origin, 2000);
    cleanups.push(() => proxy.close());

    // Proxy HTTP discovery routes must return 404 (zero unauthenticated token leakage)
    const httpProbe = await fetch(proxy.proxyWsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/.*$/, '/json/version'));
    expect(httpProbe.status).toBe(404);

    // Connect a WebSocket client to the proxy and send blocked + allowed CDP commands
    const ws = new WebSocket(proxy.proxyWsUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.addEventListener('open', () => resolveOpen());
      ws.addEventListener('error', () => rejectOpen(new Error('WS failed to open')));
    });

    const sendAndWait = (payload: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolveMsg) => {
        const expectedId = payload.id;
        const onMsg = (ev: MessageEvent) => {
          const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
          if (parsed.id === expectedId) {
            ws.removeEventListener('message', onMsg);
            resolveMsg(parsed);
          }
        };
        ws.addEventListener('message', onMsg);
        ws.send(JSON.stringify(payload));
      });

    const blockedMethods = [
      'Browser.close',
      'Page.setFontFamilies',
      'Page.navigate',
      'Input.dispatchMouseEvent',
      'Input.insertText',
      'Emulation.setDeviceMetricsOverride',
      'Target.closeTarget',
    ] as const;

    let idSeq = 1;
    for (const method of blockedMethods) {
      expect(ALLOWED_READONLY_CDP_METHODS.has(method)).toBe(false);
      const reply = await sendAndWait({ id: idSeq++, method, params: {} });
      expect(reply.error).toEqual({
        code: -32601,
        message: 'Method not allowed on read-only CDP lease',
      });
    }

    // Main-world script injection & userGesture: true on Runtime.evaluate must be rejected (-32602)
    const badEval = await sendAndWait({
      id: idSeq++,
      method: 'Runtime.evaluate',
      params: { expression: '1+1', contextId: 1, userGesture: true },
    });
    expect((badEval.error as { code: number }).code).toBe(-32602);

    const badBootstrap = await sendAndWait({
      id: idSeq++,
      method: 'Page.addScriptToEvaluateOnNewDocument',
      params: { source: 'window.pwn=1' },
    });
    expect((badBootstrap.error as { code: number }).code).toBe(-32602);

    // Allowed read-only command: Browser.getVersion (also verifies Headless UA stripping)
    const versionReply = await sendAndWait({ id: idSeq++, method: 'Browser.getVersion' });
    const ua = (versionReply.result as { userAgent: string }).userAgent;
    expect(ua).toContain('Chrome/131.0');
    expect(ua).not.toContain('Headless');

    // Allowed read-only command: Page.getLayoutMetrics
    const metricsReply = await sendAndWait({ id: idSeq++, method: 'Page.getLayoutMetrics' });
    expect(metricsReply.result).toEqual({ ok: true });

    ws.close();

    // Verify upstream NEVER received any blocked method
    const forwardedNames = upstream.forwardedCommands.map((c) => c.method);
    expect(forwardedNames).toEqual(['Browser.getVersion', 'Page.getLayoutMetrics']);

    // Closing the proxy must promptly tear down all upstream & client sockets (zero lingering sockets)
    await proxy.close();
    const healthAfterClose = await fetch(`${upstream.origin}/__health`, {
      headers: { connection: 'close' },
    });
    expect(healthAfterClose.status).toBe(200);
    await healthAfterClose.text();
    for (let tick = 0; tick < 8 && upstream.getOpenSocketCount() > 0; tick++) {
      await new Promise<void>((r) => setImmediate(r));
    }
    expect(upstream.getOpenSocketCount()).toBe(0);
  });

  it('redacts /devtools/browser/<secret>, userinfo, sensitive queries, and non-route fragments across all URL sanitizers', () => {
    const devtoolsUrl =
      'ws://127.0.0.1:9222/devtools/browser/9f8e7d6c-5b4a-3210-abcd-ef0123456789';
    const credUrl =
      'https://alice:SuperSecretPwd@app.example.com/dashboard?tab=billing&access_token=tok_live_987654&api_key=sk_12345&jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig#non-route-secret';
    const spaHashUrl =
      'https://admin:pw@spa.example.com/app#/orders/list?page=2&token=secret_abc_999&email=bob@example.com';

    expect(sanitizeUrlForDisplay(devtoolsUrl)).toBe(
      'ws://127.0.0.1:9222/devtools/browser/<redacted>',
    );
    expect(sanitizeUrlForDisplay(credUrl)).toBe('https://app.example.com/dashboard');

    const provCred = sanitizeRouteUrlForProvenance(credUrl);
    expect(provCred).toBe('https://app.example.com/dashboard?tab=billing');
    expect(provCred).not.toContain('SuperSecretPwd');
    expect(provCred).not.toContain('tok_live_987654');
    expect(provCred).not.toContain('sk_12345');
    expect(provCred).not.toContain('eyJhbGci');
    expect(provCred).not.toContain('non-route-secret');

    const provSpa = sanitizeRouteUrlForProvenance(spaHashUrl);
    expect(provSpa).toBe('https://spa.example.com/app#/orders/list?page=2');
    expect(provSpa).not.toContain('secret_abc_999');
    expect(provSpa).not.toContain('bob@example.com');
    expect(provSpa).not.toContain('admin');

    const errText = `CDP connect failed at ${devtoolsUrl} while loading ${credUrl}`;
    const redactedErr = redactSecretsInText(errText, { maskLocalCdpHost: true });
    expect(redactedErr).toContain('<local-cdp-host>');
    expect(redactedErr).not.toContain('9f8e7d6c-5b4a-3210-abcd-ef0123456789');
    expect(redactedErr).not.toContain('SuperSecretPwd');
    expect(redactedErr).not.toContain('tok_live_987654');
    expect(redactedErr).not.toContain('non-route-secret');
  });
});
