import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  readBoundedFileBuffer,
  scanBoundedXmlTree,
} from '../../../src/adapters/native-xml-scanner.js';
import { startReadOnlyCdpProxy } from '../../../src/adapters/web/coverage/cdp-proxy.js';
import {
  loadProtectedStorageState,
  redactEndpointUrl,
  redactSecretsInText,
} from '../../../src/adapters/web/coverage/session.js';
import {
  createWireExtraBudget,
  measureJsonUtf8Bytes,
} from '../../../src/adapters/web/extractor/page/wire-budget.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { selectorPosition } from '../../../src/adapters/web/page-shared/selectors.js';
import { detectAuthRedirect } from '../../../src/adapters/web/scan/document.js';

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function buildMaskedClientFrame(opcode: number, payload: Buffer): Buffer {
  const mask = randomBytes(4);
  const len = payload.length;
  const header =
    len < 126
      ? Buffer.from([0x80 | (opcode & 0x0f), 0x80 | len])
      : Buffer.from([0x80 | (opcode & 0x0f), 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

describe('Audit Group B — Node Runtime, Wire IPC, XML Scanner & CDP Proxy (Items 16-23)', () => {
  it('#16: redacts protocol-relative credentials/queries/fragments, about: queries, and redirectedFrom hash devtools secrets', () => {
    expect(redactEndpointUrl('//u:EXAMPLE@site.test/p?email=QUERY#FRAGMENT')).toBe('//site.test/p');
    expect(redactEndpointUrl('about:blank?q=SECRET#frag')).toBe('about:blank');

    const scrubbed = redactSecretsInText(
      'Failed loading //u:EXAMPLE@site.test/p?email=QUERY#FRAGMENT and about:blank?q=SECRET',
    );
    expect(scrubbed).not.toContain('EXAMPLE');
    expect(scrubbed).not.toContain('QUERY');
    expect(scrubbed).not.toContain('FRAGMENT');
    expect(scrubbed).not.toContain('SECRET');
    expect(scrubbed).toContain('//site.test/p');
    expect(scrubbed).toContain('about:blank');

    const redirect = detectAuthRedirect(
      'https://app.test/app#/devtools/browser/HASHSECRET',
      'https://app.test/login?next=1',
      'en',
    );
    expect(redirect).toBeDefined();
    expect(redirect!.redirectedFrom).toBe('https://app.test/app');
    expect(redirect!.redirectedFrom).not.toContain('HASHSECRET');
    expect(redirect!.authRedirectWarning).not.toContain('HASHSECRET');
  });

  it('#17b: wire-budget accounts for 6-byte control-char JSON escaping and caps extra payload under 2 MiB', () => {
    const ctrlTestId = '\u0001'.repeat(400); // 400 chars -> 2,400 JSON-escaped UTF-8 bytes
    const sampleEntry = { scope: 'doc:0', id: 'A-1', identity: `test:${ctrlTestId}`, role: 'subject' };
    const exactJsonBytes = Buffer.byteLength(JSON.stringify(sampleEntry), 'utf8');
    expect(measureJsonUtf8Bytes(sampleEntry, 100_000)).toBe(exactJsonBytes);

    const budget = createWireExtraBudget(50_000, 1024);
    const items = Array.from({ length: 100 }, (_, i) => ({
      scope: 'doc:0',
      id: `A-${i}`,
      identity: `test:${ctrlTestId}`,
      role: 'subject',
    }));
    const truncatedChannels: string[] = [];
    const kept = budget.trimArray(items, 'facts', truncatedChannels);
    expect(kept.length).toBeLessThan(items.length);
    expect(truncatedChannels).toContain('facts');
    expect(Buffer.byteLength(JSON.stringify(kept), 'utf8')).toBeLessThanOrEqual(50_000);
  });

  it('#18: decodeDomExtractResult rejects child frame scope without parent and rejects legacy facts side-table', () => {
    const atom = {
      id: 'A-1',
      kind: 'control',
      subKind: 'button',
      controlTag: 'button',
      tag: 'button',
      selector: '#btn',
      label: 'Save',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: { left: 10, top: 10, right: 90, bottom: 42, width: 80, height: 32, midX: 50, midY: 26 },
    };
    const rootScope = {
      id: 'doc:0',
      kind: 'document',
      compareGroup: 'doc:0',
      transform: [1, 0, 0, 1, 0, 0],
      clip: { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800, midX: 640, midY: 400 },
    };
    const orphanChildScope = {
      id: 'frame:1',
      kind: 'frame',
      compareGroup: 'frame:1',
      transform: [1, 0, 0, 1, 20, 20],
      clip: { left: 20, top: 20, right: 420, bottom: 320, width: 400, height: 300, midX: 220, midY: 170 },
    };
    const stats = {
      domNodesVisited: 10,
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      extractTimeMs: 1,
      budgetReached: false,
      stopReason: 'complete',
      candidatesSampled: 1,
      probedOpticalAtomIds: [],
      supplementalNodesVisited: 0,
      supplementalBudgetReached: false,
      signalNodesIndexed: 2,
      textNodesScanned: 0,
      clipScanned: 0,
    };
    const payloadOrphanFrame = {
      frameId: 'frame:0',
      atoms: [atom],
      viewport: { width: 1280, height: 800 },
      stats,
      scopes: [rootScope, orphanChildScope],
      witnesses: [],
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
    };
    expect(() => decodeDomExtractResult(payloadOrphanFrame)).toThrow(/must declare a parent scope/i);
    expect(() =>
      decodeDomExtractResult({
        ...payloadOrphanFrame,
        scopes: [rootScope],
        facts: [{ scope: 'doc:0', id: 'A-1', role: 'subject' }],
      }),
    ).toThrow(/Unknown DOM extraction field/i);
  });

  it('#19: loadProtectedStorageState rejects a writer-less FIFO immediately without blocking', async () => {
    if (process.platform === 'win32') return;
    const dir = makeTmpDir('caliper-fifo-');
    const fifoPath = join(dir, 'state.fifo');
    execFileSync('mkfifo', [fifoPath]);
    const t0 = Date.now();
    await expect(loadProtectedStorageState(fifoPath)).rejects.toThrow(/not a regular file/i);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('#20: scanBoundedXmlTree rejects unclosed <hierarchy>, and readBoundedFileBuffer enforces chunked fd limit & rejects FIFOs', async () => {
    expect(() =>
      scanBoundedXmlTree('<hierarchy><node index="0" bounds="[0,0][100,40]" /></node>', {
        label: 'Android',
        wrapperTags: new Set(['hierarchy']),
        acceptTag: (t) => t === 'node',
      }),
    ).toThrow(/mismatched closing tag/i);

    expect(() =>
      scanBoundedXmlTree('<hierarchy><node index="0" bounds="[0,0][100,40]" />', {
        label: 'Android',
        wrapperTags: new Set(['hierarchy']),
        acceptTag: (t) => t === 'node',
      }),
    ).toThrow(/unclosed tag <hierarchy>/i);

    const valid = scanBoundedXmlTree(
      '<hierarchy><node index="0" bounds="[0,0][100,40]" /></hierarchy>',
      {
        label: 'Android',
        wrapperTags: new Set(['hierarchy']),
        acceptTag: (t) => t === 'node',
      },
    );
    expect(valid).toHaveLength(1);

    const dir = makeTmpDir('caliper-xml-');
    const bigPath = join(dir, 'big.xml');
    writeFileSync(bigPath, 'x'.repeat(2048));
    await expect(readBoundedFileBuffer(bigPath, 1024, 'Test XML')).rejects.toThrow(/exceeds limit 1024/);

    if (process.platform !== 'win32') {
      const fifoPath = join(dir, 'tree.fifo');
      execFileSync('mkfifo', [fifoPath]);
      await expect(readBoundedFileBuffer(fifoPath, 1024, 'Test XML')).rejects.toThrow(/not a regular file/i);
    }
  });

  it('#21: read-only CDP proxy accepts RFC 6455 Pong (0xA) control frames cleanly without disconnecting', async () => {
    const upstreamServer = createServer();
    let upstreamMessages = 0;
    upstreamServer.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (typeof key !== 'string') return socket.destroy();
      const accept = createHash('sha1')
        .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      socket.on('data', () => {
        upstreamMessages++;
        const reply = Buffer.from(JSON.stringify({ id: 1, result: {} }), 'utf8');
        socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
      });
    });
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', () => resolve()));
    const upAddr = upstreamServer.address();
    if (!upAddr || typeof upAddr === 'string') throw new Error('Failed to bind upstream WS');
    const upstreamWsUrl = `ws://127.0.0.1:${upAddr.port}/devtools/browser/test-id`;

    const proxy = await startReadOnlyCdpProxy(upstreamWsUrl, 5000);
    try {
      const parsed = new URL(proxy.proxyWsUrl);
      const client = net.connect(Number(parsed.port), parsed.hostname);
      const wsKey = randomBytes(16).toString('base64');
      await new Promise<void>((resolve, reject) => {
        client.once('error', reject);
        client.once('connect', () => {
          client.write(
            `GET ${parsed.pathname} HTTP/1.1\r\n` +
              `Host: ${parsed.host}\r\n` +
              'Upgrade: websocket\r\n' +
              'Connection: Upgrade\r\n' +
              `Sec-WebSocket-Key: ${wsKey}\r\n` +
              'Sec-WebSocket-Version: 13\r\n\r\n',
          );
        });
        let handshakeBuf = '';
        const onData = (chunk: Buffer) => {
          handshakeBuf += chunk.toString('latin1');
          if (handshakeBuf.includes('\r\n\r\n')) {
            client.off('data', onData);
            resolve();
          }
        };
        client.on('data', onData);
      });

      // Send unsolicited RFC 6455 Pong (0xA), followed by a legal allowlisted CDP request
      let closedEarly = false;
      client.once('close', () => {
        closedEarly = true;
      });
      client.write(buildMaskedClientFrame(0xA, Buffer.from('pong-payload', 'utf8')));
      const cdpReq = Buffer.from(JSON.stringify({ id: 1, method: 'Page.getLayoutMetrics' }), 'utf8');
      client.write(buildMaskedClientFrame(0x1, cdpReq));

      const responseText = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for CDP response after Pong')), 2000);
        client.on('data', (buf: Buffer) => {
          const text = buf.toString('utf8');
          if (text.includes('"id":1')) {
            clearTimeout(timer);
            resolve(text);
          }
        });
      });
      expect(closedEarly).toBe(false);
      expect(upstreamMessages).toBeGreaterThanOrEqual(1);
      expect(responseText).toContain('"id":1');
      client.destroy();
    } finally {
      await proxy.close();
      upstreamServer.close();
      upstreamServer.closeAllConnections();
    }
  });

  it('#23: selectorPosition caches sibling indices per parent so 4,000 siblings stay O(N)', () => {
    let elementReads = 0;
    const rawChildren = Array.from({ length: 4000 }, () => ({ tagName: 'DIV' }));
    const childrenProxy = new Proxy(rawChildren, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) {
          elementReads++;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const parent = { children: childrenProxy } as unknown as ParentNode;

    for (let i = 0; i < rawChildren.length; i++) {
      const sel = selectorPosition(rawChildren[i] as unknown as Element, parent, '', 'div');
      expect(sel).toBe(`div:nth-of-type(${i + 1})`);
    }
    // Without per-parent caching this does 4,000 * 4,000 = 16,000,000 reads; with cache it is <= 12,005!
    expect(elementReads).toBeLessThan(20_000);
  });
});
