import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { startReadOnlyCdpProxy } from '../../../src/adapters/web/coverage/cdp-proxy.js';
import { acquireReadOnlyCdpLease } from '../../../src/adapters/web/coverage/session.js';

describe('Track B1 — Read-Only CDP Filter Proxy Security & Backpressure Suite', () => {
  it('Round 3 #1: blocks 302 redirect, external ws://, /unexpected path, 2nd client, non-JSON & Test.unknown, #hash/missing WebSocket & hung HTTP socket', async () => {
    // 1a. /json/version 302 redirect MUST be rejected
    const redirSrv = createHttpServer((_req, res) => {
      res.writeHead(302, { location: 'http://example.invalid/json/version' });
      res.end();
    });
    await new Promise<void>((r) => redirSrv.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (redirSrv.address() as { port: number }).port;
      await expect(
        startReadOnlyCdpProxy(`http://127.0.0.1:${port}`, 1000),
      ).rejects.toThrow(/302/);
    } finally {
      await new Promise<void>((r) => redirSrv.close(() => r()));
    }

    // 1b. External webSocketDebuggerUrl (ws://example.invalid) MUST be rejected
    const evilWsSrv = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ webSocketDebuggerUrl: 'ws://example.invalid/devtools/browser/1' }));
    });
    await new Promise<void>((r) => evilWsSrv.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (evilWsSrv.address() as { port: number }).port;
      await expect(
        startReadOnlyCdpProxy(`http://127.0.0.1:${port}`, 1000),
      ).rejects.toThrow(/host/);
    } finally {
      await new Promise<void>((r) => evilWsSrv.close(() => r()));
    }

    // 1c. Invalid #hash WS URL rejects cleanly without uncaught exception
    await expect(
      startReadOnlyCdpProxy('ws://127.0.0.1:9222/devtools/browser/1#frag', 1000),
    ).rejects.toThrow(/fragment|hash|invalid/i);

    // 1d. Missing global WebSocket rejects Promise cleanly without process crash
    const savedWs = globalThis.WebSocket;
    try {
      (globalThis as unknown as { WebSocket?: unknown }).WebSocket = undefined;
      await expect(
        startReadOnlyCdpProxy('ws://127.0.0.1:9222/devtools/browser/1', 1000),
      ).rejects.toThrow(/WebSocket/);
    } finally {
      globalThis.WebSocket = savedWs;
    }

    // 1e. Live mock upstream WS server: verify /unexpected 403, 2nd client 409,
    //     non-JSON & Test.unknown blocked by strict allowlist, and unfinished HTTP socket closes promptly!
    const upstreamReceived: string[] = [];
    const upstreamSockets = new Set<Socket>();
    const mockUpstream = createHttpServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    mockUpstream.on('upgrade', (req, socket: Socket) => {
      upstreamSockets.add(socket);
      socket.once('close', () => upstreamSockets.delete(socket));
      const key = req.headers['sec-websocket-key'];
      const accept = createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      socket.on('data', (chunk: Buffer) => {
        if (chunk.length >= 6 && (chunk[0] & 0x0f) === 0x1) {
          const len = chunk[1] & 0x7f;
          const mask = chunk.subarray(2, 6);
          const payload = Buffer.alloc(len);
          for (let i = 0; i < len; i++) payload[i] = chunk[6 + i] ^ mask[i & 3];
          upstreamReceived.push(payload.toString('utf8'));
        }
      });
    });
    await new Promise<void>((r) => mockUpstream.listen(0, '127.0.0.1', () => r()));
    const upPort = (mockUpstream.address() as { port: number }).port;
    const proxy = await startReadOnlyCdpProxy(
      `ws://127.0.0.1:${upPort}/devtools/browser/mock-id`,
      2000,
    );
    try {
      const proxyUrl = new URL(proxy.proxyWsUrl);
      const pPort = Number(proxyUrl.port);

      // Wrong path `/unexpected` MUST be rejected with 403!
      const badPathStatus = await new Promise<string>((resolveStatus) => {
        const s = netConnect(pPort, '127.0.0.1', () => {
          s.write(
            'GET /unexpected HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
              'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
          );
        });
        s.once('data', (d) => {
          resolveStatus(d.toString('utf8').split('\r\n')[0]);
          s.destroy();
        });
      });
      expect(badPathStatus).toContain('403');

      // Authorized 1st client connects via one-time token path
      const ws1 = new WebSocket(proxy.proxyWsUrl);
      await new Promise<void>((resolveOpen, rejectOpen) => {
        ws1.addEventListener('open', () => resolveOpen(), { once: true });
        ws1.addEventListener('error', () => rejectOpen(new Error('ws1 error')), { once: true });
      });

      // 2nd client attempting the same valid path MUST be rejected with 409!
      const secondStatus = await new Promise<string>((resolveStatus) => {
        const s = netConnect(pPort, '127.0.0.1', () => {
          s.write(
            `GET ${proxyUrl.pathname} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
              'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
          );
        });
        s.once('data', (d) => {
          resolveStatus(d.toString('utf8').split('\r\n')[0]);
          s.destroy();
        });
      });
      expect(secondStatus).toContain('409');

      // Send disallowed `Test.unknown` FIRST -> synthetic -32601 error reply, NEVER forwarded upstream!
      const replyPromise = new Promise<string>((resolveMsg) => {
        ws1.addEventListener('message', (ev) => resolveMsg(String(ev.data)), { once: true });
      });
      ws1.send(JSON.stringify({ id: 77, method: 'Test.unknown', params: {} }));
      const reply = JSON.parse(await replyPromise) as { id: number; error?: { code: number } };
      expect(reply.id).toBe(77);
      expect(reply.error?.code).toBe(-32601);

      // Send malformed non-JSON -> proxy closes connection immediately, NEVER forwarded upstream!
      const closePromise = new Promise<void>((resolveClose) => {
        ws1.addEventListener('close', () => resolveClose(), { once: true });
      });
      ws1.send('not-valid-json{{{');
      await closePromise;
      await new Promise((r) => setTimeout(r, 40));
      expect(upstreamReceived).toEqual([]);

      // Open an unfinished HTTP header socket and verify `proxy.close()` finishes promptly (no hang!)
      const hungSock = netConnect(pPort, '127.0.0.1', () => {
        hungSock.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n');
      });
      await new Promise((r) => setTimeout(r, 20));
      const tClose = Date.now();
      await proxy.close();
      expect(Date.now() - tClose).toBeLessThan(800);
      hungSock.destroy();
    } finally {
      await proxy.close();
      for (const s of upstreamSockets) s.destroy();
      await new Promise<void>((r) => mockUpstream.close(() => r()));
    }
  });

  it('Round 4 & Round 5 #3: redacts invalid /json/version JSON, closes dangling 302 sockets, removes /json/version route, enforces strict script param types/mutual-exclusion, UTF-8 pending cap & upstream backpressure', async () => {
    // #1a: HTTP 200 invalid JSON "FAKE_AUTH_TOKEN" must NEVER echo secret in proxy or lease error!
    const badJsonSrv = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('FAKE_AUTH_TOKEN');
    });
    await new Promise<void>((r) => badJsonSrv.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (badJsonSrv.address() as { port: number }).port;
      let err1 = '';
      try {
        await startReadOnlyCdpProxy(`http://127.0.0.1:${port}`, 1000);
      } catch (e) {
        err1 = e instanceof Error ? e.message : String(e);
      }
      expect(err1).toContain('invalid JSON');
      expect(err1).not.toContain('FAKE_AUTH_TOKEN');

      let err2 = '';
      try {
        await acquireReadOnlyCdpLease({ cdpUrl: `http://127.0.0.1:${port}`, timeoutMs: 1000 });
      } catch (e) {
        err2 = e instanceof Error ? e.message : String(e);
      }
      expect(err2.length).toBeGreaterThan(0);
      expect(err2).not.toContain('FAKE_AUTH_TOKEN');
    } finally {
      await new Promise<void>((r) => badJsonSrv.close(() => r()));
    }

    // #1b: HTTP 302 with Content-Length: 40 and only 1 byte sent must abort & close upstream socket immediately!
    let active302Sockets = 0;
    const partial302Srv = createHttpServer((_req, res) => {
      res.writeHead(302, {
        location: 'http://127.0.0.1:9/other',
        'content-length': '40',
      });
      res.write('x');
    });
    partial302Srv.on('connection', (sock) => {
      active302Sockets++;
      sock.once('close', () => {
        active302Sockets--;
      });
    });
    await new Promise<void>((r) => partial302Srv.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (partial302Srv.address() as { port: number }).port;
      await expect(
        startReadOnlyCdpProxy(`http://127.0.0.1:${port}`, 1000),
      ).rejects.toThrow(/302/);
      for (let i = 0; i < 20 && active302Sockets > 0; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(active302Sockets).toBe(0);
    } finally {
      partial302Srv.closeAllConnections?.();
      await new Promise<void>((r) => partial302Srv.close(() => r()));
    }

    // #2a, #2b & Round 5 #3: Proxy returns 404 on /json/version and strictly validates script param types & mutual exclusion
    const forwarded: string[] = [];
    const upSockets = new Set<Socket>();
    const mockUp = createHttpServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    mockUp.on('upgrade', (req, socket: Socket) => {
      upSockets.add(socket);
      socket.once('close', () => upSockets.delete(socket));
      const key = req.headers['sec-websocket-key'];
      const accept = createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      socket.on('data', (chunk: Buffer) => {
        if (chunk.length < 6 || (chunk[0] & 0x0f) !== 0x1) return;
        let len = chunk[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          len = chunk.readUInt16BE(2);
          off = 4;
        }
        const mask = chunk.subarray(off, off + 4);
        const payload = Buffer.alloc(len);
        for (let i = 0; i < len; i++) payload[i] = chunk[off + 4 + i] ^ mask[i & 3];
        forwarded.push(payload.toString('utf8'));
      });
    });
    await new Promise<void>((r) => mockUp.listen(0, '127.0.0.1', () => r()));
    const upPort = (mockUp.address() as { port: number }).port;
    const proxy = await startReadOnlyCdpProxy(`ws://127.0.0.1:${upPort}/devtools/browser/mock`, 2000);
    try {
      const pUrl = new URL(proxy.proxyWsUrl);
      const verRes = await fetch(`http://127.0.0.1:${pUrl.port}/json/version`);
      expect(verRes.status).toBe(404);
      expect(await verRes.text()).not.toContain(pUrl.pathname);

      const ws = new WebSocket(proxy.proxyWsUrl);
      await new Promise<void>((res, rej) => {
        ws.addEventListener('open', () => res(), { once: true });
        ws.addEventListener('error', () => rej(new Error('ws open failed')), { once: true });
      });

      const sendAndRecv = async (payloadObj: Record<string, unknown>) => {
        const p = new Promise<Record<string, unknown>>((resolveMsg) => {
          ws.addEventListener('message', (ev) => resolveMsg(JSON.parse(String(ev.data))), { once: true });
        });
        ws.send(JSON.stringify(payloadObj));
        return p;
      };

      // Reject main-world injection AND non-boolean includeCommandLineAPI: "abc" on Page.addScriptToEvaluateOnNewDocument
      for (const badReq of [
        {
          id: 101,
          method: 'Page.addScriptToEvaluateOnNewDocument',
          params: { source: 'window.__pwned = 1;' },
        },
        {
          id: 102,
          method: 'Page.addScriptToEvaluateOnNewDocument',
          params: { source: '', worldName: 'iso', includeCommandLineAPI: 'abc' },
        },
        {
          id: 103,
          method: 'Runtime.evaluate',
          params: { expression: '1+1', contextId: 1, userGesture: true },
        },
        {
          id: 104,
          method: 'Runtime.evaluate',
          params: { expression: '1+1', contextId: 1, userGesture: 'abc' },
        },
        {
          id: 105,
          method: 'Runtime.evaluate',
          params: { expression: '1+1', contextId: 1, includeCommandLineAPI: 'abc' },
        },
        {
          id: 106,
          method: 'Runtime.evaluate',
          params: { expression: '1+1', contextId: 1, uniqueContextId: 'u-1' },
        },
        {
          id: 107,
          method: 'Runtime.callFunctionOn',
          params: { functionDeclaration: '() => 1', objectId: '1.1.1', userGesture: true },
        },
        {
          id: 108,
          method: 'Runtime.callFunctionOn',
          params: { functionDeclaration: '() => 1', objectId: '1.1.1', userGesture: 'abc' },
        },
        {
          id: 109,
          method: 'Runtime.callFunctionOn',
          params: { functionDeclaration: '() => 1', objectId: '1.1.1', includeCommandLineAPI: 'abc' },
        },
      ]) {
        const res = await sendAndRecv(badReq);
        expect((res.error as { code: number }).code, `id=${badReq.id} must be rejected`).toBe(-32602);
      }

      // Playwright internal utilityScript wrapper with userGesture: true gets downgraded to userGesture: false
      ws.send(
        JSON.stringify({
          id: 110,
          method: 'Runtime.callFunctionOn',
          params: {
            functionDeclaration: '(utilityScript, ...args) => utilityScript.evaluate(...args)',
            objectId: '1.1.1',
            userGesture: true,
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 60));
      expect(forwarded).toHaveLength(1);
      const fwdObj = JSON.parse(forwarded[0]) as { id: number; params: { userGesture: boolean } };
      expect(fwdObj.id).toBe(110);
      expect(fwdObj.params.userGesture).toBe(false);
      ws.close();
    } finally {
      await proxy.close();
      for (const s of upSockets) s.destroy();
      await new Promise<void>((r) => mockUp.close(() => r()));
    }

    // #3a: Pending queue MUST count true UTF-8 bytes (3 x 500,000 CJK chars = ~4.5 MB > 4 MiB limit!)
    const heldSockets = new Set<Socket>();
    const slowUp = createHttpServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    slowUp.on('upgrade', (_req, socket: Socket) => {
      heldSockets.add(socket);
      socket.once('close', () => heldSockets.delete(socket));
    });
    await new Promise<void>((r) => slowUp.listen(0, '127.0.0.1', () => r()));
    const slowPort = (slowUp.address() as { port: number }).port;
    const qProxy = await startReadOnlyCdpProxy(`ws://127.0.0.1:${slowPort}/devtools/browser/slow`, 2000);
    try {
      const wsQ = new WebSocket(qProxy.proxyWsUrl);
      await new Promise<void>((res, rej) => {
        wsQ.addEventListener('open', () => res(), { once: true });
        wsQ.addEventListener('error', () => rej(new Error('wsQ error')), { once: true });
      });
      const closedPromise = new Promise<void>((res) => {
        wsQ.addEventListener('close', () => res(), { once: true });
      });
      const cjkChunk = '汉'.repeat(500_000);
      for (let i = 1; i <= 3; i++) {
        if (wsQ.readyState === WebSocket.OPEN) {
          wsQ.send(
            JSON.stringify({
              id: i,
              method: 'Runtime.evaluate',
              params: { expression: `"${cjkChunk}"`, contextId: 1 },
            }),
          );
        }
      }
      await closedPromise;
      expect(wsQ.readyState).toBe(WebSocket.CLOSED);
    } finally {
      await qProxy.close();
      for (const s of heldSockets) s.destroy();
      await new Promise<void>((r) => slowUp.close(() => r()));
    }

    // #3b: Upstream bufferedAmount > 16 MiB (16,777,217) MUST reject/close WITHOUT calling upstream.send!
    const OrigWS = globalThis.WebSocket;
    let upstreamSendCalls = 0;
    class BackpressuredFakeWS extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readyState = 1;
      bufferedAmount = 16_777_217;
      constructor(url: string) {
        super();
        void url;
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      send(): void {
        upstreamSendCalls++;
      }
      close(): void {
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
      }
    }
    try {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = BackpressuredFakeWS;
      const bpProxy = await startReadOnlyCdpProxy('ws://127.0.0.1:9222/devtools/browser/bp', 2000);
      try {
        const wsBp = new OrigWS(bpProxy.proxyWsUrl);
        await new Promise<void>((res, rej) => {
          wsBp.addEventListener('open', () => res(), { once: true });
          wsBp.addEventListener('error', () => rej(new Error('wsBp error')), { once: true });
        });
        const bpClosed = new Promise<void>((res) => {
          wsBp.addEventListener('close', () => res(), { once: true });
        });
        wsBp.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
        await bpClosed;
        expect(upstreamSendCalls).toBe(0);
      } finally {
        await bpProxy.close();
      }
    } finally {
      globalThis.WebSocket = OrigWS;
    }
  });
});
