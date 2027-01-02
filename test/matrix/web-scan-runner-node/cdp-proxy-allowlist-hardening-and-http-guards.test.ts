import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALLOWED_READONLY_CDP_METHODS,
  startReadOnlyCdpProxy,
  type ReadOnlyCdpProxyHandle,
} from '../../../src/adapters/web/coverage/cdp-proxy.js';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const openServers: Server[] = [];
const openProxies: ReadOnlyCdpProxyHandle[] = [];
const openSockets: Socket[] = [];

afterEach(async () => {
  while (openSockets.length > 0) {
    openSockets.pop()!.destroy();
  }
  while (openProxies.length > 0) {
    await openProxies.pop()!.close().catch(() => {});
  }
  while (openServers.length > 0) {
    const s = openServers.pop()!;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

function encodeMaskedClientTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]);
  }
  const hdr = Buffer.alloc(4);
  hdr[0] = 0x81;
  hdr[1] = 0x80 | 126;
  hdr.writeUInt16BE(payload.length, 2);
  return Buffer.concat([hdr, mask, masked]);
}

function encodeServerTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const hdr = Buffer.alloc(4);
  hdr[0] = 0x81;
  hdr[1] = 126;
  hdr.writeUInt16BE(payload.length, 2);
  return Buffer.concat([hdr, payload]);
}

function decodeFrames(buf: Buffer): { frames: string[]; rest: Buffer } {
  const frames: string[] = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = off + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;
    const raw = Buffer.from(buf.subarray(pos + maskLen, pos + maskLen + len));
    if (masked) {
      const m = buf.subarray(pos, pos + 4);
      for (let i = 0; i < raw.length; i++) raw[i] ^= m[i & 3];
    }
    frames.push(raw.toString('utf8'));
    off = pos + maskLen + len;
  }
  return { frames, rest: buf.subarray(off) };
}

async function startMockUpstreamCdp(): Promise<{
  readonly port: number;
  readonly httpUrl: string;
  readonly wsUrl: string;
  readonly receivedUpstream: Array<Record<string, unknown>>;
}> {
  const receivedUpstream: Array<Record<string, unknown>> = [];
  let serverPort = 0;
  const server = createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          webSocketDebuggerUrl: `ws://127.0.0.1:${serverPort}/devtools/browser/secret-uuid-9999`,
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  server.on('upgrade', (req, socket) => {
    openSockets.push(socket as unknown as Socket);
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(`${key}${WS_MAGIC}`).digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let pending: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      const parsed = decodeFrames(pending);
      pending = Buffer.from(parsed.rest);
      for (const text of parsed.frames) {
        if (!text.trim().startsWith('{')) continue;
        const msg = JSON.parse(text) as Record<string, unknown>;
        receivedUpstream.push(msg);
        socket.write(
          encodeServerTextFrame(JSON.stringify({ id: msg.id, result: { echoed: msg.method } })),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
  serverPort = addr.port;
  openServers.push(server);
  return {
    port: serverPort,
    httpUrl: `http://127.0.0.1:${serverPort}`,
    wsUrl: `ws://127.0.0.1:${serverPort}/devtools/browser/secret-uuid-9999`,
    receivedUpstream,
  };
}

async function openRawWsClient(wsUrl: string): Promise<{
  readonly sendJson: (obj: unknown) => Promise<Record<string, unknown>>;
}> {
  const parsed = new URL(wsUrl);
  const socket = createConnection({ host: parsed.hostname, port: Number(parsed.port) });
  openSockets.push(socket);
  let buf: Buffer = Buffer.alloc(0);
  const queue: string[] = [];
  const waiters: Array<(msg: string) => void> = [];

  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.write(
        `GET ${parsed.pathname}${parsed.search} HTTP/1.1\r\nHost: ${parsed.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const onHandshake = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onHandshake);
      buf = buf.subarray(end + 4);
      const consume = () => {
        const res = decodeFrames(buf);
        buf = Buffer.from(res.rest);
        for (const f of res.frames) {
          const waiter = waiters.shift();
          if (waiter) waiter(f);
          else queue.push(f);
        }
      };
      consume();
      socket.on('data', (next: Buffer) => {
        buf = Buffer.concat([buf, next]);
        consume();
      });
      resolve();
    };
    socket.on('data', onHandshake);
  });

  const nextFrame = () =>
    queue.length > 0
      ? Promise.resolve(queue.shift()!)
      : new Promise<string>((resolve) => waiters.push(resolve));

  return {
    async sendJson(obj: unknown) {
      socket.write(encodeMaskedClientTextFrame(JSON.stringify(obj)));
      return JSON.parse(await nextFrame()) as Record<string, unknown>;
    },
  };
}

describe('coverage/cdp-proxy: strict read-only allowlist, parameter hardening, and HTTP upstream guards', () => {
  it('matches the exact independent read-only CDP allowlist contract and forwards ONLY hardened read-only commands', async () => {
    const expectedAllowedMethods = [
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
    ];
    expect([...ALLOWED_READONLY_CDP_METHODS].sort()).toEqual(expectedAllowedMethods);

    const forbiddenMethods = [
      'Browser.close',
      'Browser.setDownloadBehavior',
      'Page.setFontFamilies',
      'Page.navigate',
      'Page.reload',
      'Emulation.setEmulatedMedia',
      'Emulation.setDeviceMetricsOverride',
      'Target.closeTarget',
      'Target.createTarget',
      'Input.dispatchMouseEvent',
    ];
    for (const m of forbiddenMethods) {
      expect(expectedAllowedMethods.includes(m), m).toBe(false);
    }

    const upstream = await startMockUpstreamCdp();
    const proxy = await startReadOnlyCdpProxy(upstream.httpUrl, 5000);
    openProxies.push(proxy);
    const client = await openRawWsClient(proxy.proxyWsUrl);

    // 1. Allowed read-only command is forwarded upstream
    const okResp = await client.sendJson({ id: 1, method: 'Browser.getVersion' });
    expect(okResp.id).toBe(1);
    expect((okResp.result as { echoed: string }).echoed).toBe('Browser.getVersion');

    // 2. Mutating commands are blocked locally with CDP error and NEVER reach upstream
    const blockedClose = await client.sendJson({ id: 2, method: 'Browser.close' });
    expect(blockedClose.error).toBeDefined();
    const blockedFonts = await client.sendJson({ id: 3, method: 'Page.setFontFamilies', params: {} });
    expect(blockedFonts.error).toBeDefined();
    const blockedUnknown = await client.sendJson({ id: 4, method: 'Unknown.command' });
    expect(blockedUnknown.error).toBeDefined();

    // 3. Script-capable parameter hardening
    const mainWorldInject = await client.sendJson({
      id: 5,
      method: 'Page.addScriptToEvaluateOnNewDocument',
      params: { source: 'window.__x = 1' },
    });
    expect(mainWorldInject.error).toBeDefined();

    const oversizedBootstrap = await client.sendJson({
      id: 6,
      method: 'Page.addScriptToEvaluateOnNewDocument',
      params: { worldName: 'iso', source: 'x'.repeat(300) },
    });
    expect(oversizedBootstrap.error).toBeDefined();

    const badEvalUserGesture = await client.sendJson({
      id: 7,
      method: 'Runtime.evaluate',
      params: { expression: '1+1', contextId: 1, userGesture: true },
    });
    expect(badEvalUserGesture.error).toBeDefined();

    const badEvalBothContexts = await client.sendJson({
      id: 8,
      method: 'Runtime.evaluate',
      params: { expression: '1+1', contextId: 1, uniqueContextId: 'u1' },
    });
    expect(badEvalBothContexts.error).toBeDefined();

    const badCallGesture = await client.sendJson({
      id: 9,
      method: 'Runtime.callFunctionOn',
      params: { functionDeclaration: '() => 1', objectId: 'obj-1', userGesture: true },
    });
    expect(badCallGesture.error).toBeDefined();

    // 4. Playwright's internal utilityScript wrapper has userGesture stripped to false before forwarding
    const utilityCall = await client.sendJson({
      id: 10,
      method: 'Runtime.callFunctionOn',
      params: {
        functionDeclaration: '(utilityScript, ...args) => utilityScript.evaluate(...args)',
        objectId: 'obj-util',
        userGesture: true,
      },
    });
    expect((utilityCall.result as { echoed: string }).echoed).toBe('Runtime.callFunctionOn');

    // Upstream received ONLY id=1 and id=10 (with userGesture stripped to false!)
    expect(upstream.receivedUpstream.map((m) => m.id)).toEqual([1, 10]);
    expect((upstream.receivedUpstream[1].params as Record<string, unknown>).userGesture).toBe(false);
  });

  it('destroys non-200 HTTP /json/version responses immediately and rejects non-loopback endpoints', async () => {
    await expect(startReadOnlyCdpProxy('http://10.0.0.1:9222', 2000)).rejects.toThrow(RangeError);

    const errServer = createServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('Service Unavailable');
    });
    await new Promise<void>((resolve) => errServer.listen(0, '127.0.0.1', () => resolve()));
    openServers.push(errServer);
    const addr = errServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');

    await expect(
      startReadOnlyCdpProxy(`http://127.0.0.1:${addr.port}`, 2000),
    ).rejects.toThrow(/503|CDP/i);
  });
});
