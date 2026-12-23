import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startReadOnlyCdpProxy } from '../../../src/adapters/web/coverage/cdp-proxy.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import { compareSpaBaseline } from '../../../src/adapters/web/coverage/recovery.js';
import {
  acquireReadOnlyCdpLease,
  loadProtectedStorageState,
  matchesCdpTargetUrl,
  MAX_STORAGE_STATE_BYTES,
  redactEndpointUrl,
} from '../../../src/adapters/web/coverage/session.js';
import {
  decodeCoverage,
  type DecodedCoveragePayload,
} from '../../../src/adapters/web/extractor/wire/coverage/decode.js';
import { analyzePixelFallback, MAX_FALLBACK_SAMPLES } from '../../../src/core/pixel-fallback.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import {
  evaluateEmptyChartCanvas,
  evaluateGluedDoubleVButtons,
  type GluedButtonItem,
} from '../../../src/core/rules/coverage/run.js';
import { parseCoverageOptions } from '../../../src/interfaces/requests/coverage/options.js';
import {
  projectCoverageContext,
  renderCoverageContextHtml,
  sanitizeReportUrl,
} from '../../../src/report/coverage-features/context.js';
import {
  makeBoxRect,
  makeFrozenCoverFixture,
  makeFrozenObservationScope,
  makeFrozenPaintRef,
} from '../../support/step-b-fixtures.js';

function makeMinimalWire(): DecodedCoveragePayload {
  return {
    wireVersion: 2,
    frameId: 'frame:0',
    scopes: [makeFrozenObservationScope('doc:0', 1280, 800)],
    witnesses: [makeFrozenCoverFixture().witness],
    buttonCorners: [],
    recallFacts: [],
    modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
    frameSkips: [],
    budgets: {
      coverCandidates: 1,
      coverRays: 5,
      tokenRangeProbes: 0,
      truncated: false,
      truncatedChannels: [],
    },
  };
}

describe('Track B1 — Review Regression Suite (Node Shard: Blockers #2, #3, #5, #6, #8, #10, #12)', () => {
  it('Blocker #2: prevents CDP prefix hijack, rejects IPv6 [::1], and redacts secrets in errors & reports', async () => {
    // Prefix `/pri` MUST NOT match `/private?token=FAKE`
    expect(
      matchesCdpTargetUrl('http://127.0.0.1:8080/private?token=FAKE', 'http://127.0.0.1:8080/pri'),
    ).toBe(false);
    expect(
      matchesCdpTargetUrl('http://127.0.0.1:8080/private?token=FAKE', 'http://127.0.0.1:8080/private'),
    ).toBe(true);
    expect(
      matchesCdpTargetUrl(
        'http://127.0.0.1:8080/private?token=OTHER',
        'http://127.0.0.1:8080/private?token=FAKE',
      ),
    ).toBe(false);

    // Reject IPv6 [::1]
    expect(() => parseCoverageOptions({ cdpUrl: 'http://[::1]:9222' })).toThrow(/127\.0\.0\.1 or localhost/);
    expect(() =>
      planCoverage({ urls: ['https://example.test/'], cdpUrl: 'http://[::1]:9222' }),
    ).toThrow(/127\.0\.0\.1 or localhost/);

    // Closed port with query secret must NEVER leak token in error message
    let errMsg = '';
    try {
      await acquireReadOnlyCdpLease({
        cdpUrl: 'http://127.0.0.1:1/probe?token=FAKE_AUTH_SECRET',
        timeoutMs: 1000,
      });
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }
    expect(errMsg.length).toBeGreaterThan(0);
    expect(errMsg).not.toContain('FAKE_AUTH_SECRET');
    expect(errMsg).not.toContain('?token=');
    expect(redactEndpointUrl('http://user:pass@127.0.0.1:9222/probe?token=SECRET#frag')).toBe(
      'http://127.0.0.1:9222/probe',
    );

    // Report context strips credentials/query/hash from redirectedFrom & authRedirectWarning
    expect(sanitizeReportUrl('https://alice:pw@app.test/login?token=TOP_SECRET#x')).toBe(
      'https://app.test/login',
    );
    const projected = projectCoverageContext(
      {
        redirectedFrom: 'https://app.test/private?token=LEAK_ME',
        authRedirectWarning: 'Redirected to https://app.test/login?code=OAUTH_CODE',
      },
      'en',
    );
    expect(projected.redirectNotice).not.toContain('LEAK_ME');
    expect(projected.redirectNotice).not.toContain('OAUTH_CODE');
    const html = renderCoverageContextHtml(
      { redirectedFrom: 'https://app.test/private?token=HTML_LEAK' },
      'en',
    );
    expect(html).not.toContain('HTML_LEAK');
    expect(html).toContain('https://app.test/private');
  });

  it('Blocker #3: enforces bounded chunked fd read on storageState and rejects oversized/symlink files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-b1-fd-'));
    try {
      const overPath = join(dir, 'huge.json');
      writeFileSync(overPath, Buffer.alloc(MAX_STORAGE_STATE_BYTES + 16_384, 0x20));
      await expect(loadProtectedStorageState(overPath)).rejects.toThrow(/exceeds maximum/);

      const targetPath = join(dir, 'valid.json');
      writeFileSync(targetPath, JSON.stringify({ cookies: [], origins: [] }));
      const linkPath = join(dir, 'link.json');
      symlinkSync(targetPath, linkPath);
      await expect(loadProtectedStorageState(linkPath)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Blocker #5: --full-page enters enhanced mode, normalized options compose cleanly, and layer slots enforce truncation', () => {
    const parsed = parseCoverageOptions({ fullPage: true });
    expect(parsed.coverageMode).toBe('enhanced');
    expect(parsed.folds).toBe(5);
    expect(parsed.fullPageApplied).toBe(true);

    // Passing normalized options into planCoverage must NOT trigger a false mutual-exclusion error!
    const fromParsed = planCoverage({ urls: ['https://example.test/'], ...parsed });
    expect(fromParsed.coverageMode).toBe('enhanced');
    expect(fromParsed.folds).toBe(5);

    // Direct planCoverage({ fullPage: true }) also enters enhanced mode
    const directFull = planCoverage({ urls: ['https://example.test/'], fullPage: true });
    expect(directFull.coverageMode).toBe('enhanced');

    // 2 schemes x 5 folds x 20 layer slots = 200 slots > 32 cap -> MUST report truncated=true and cap slots!
    const layerCapped = planCoverage({
      urls: ['https://example.test/'],
      colorScheme: 'both',
      folds: 5,
      exploreLayers: true,
      maxLayersPerPage: 20,
    });
    expect(layerCapped.truncated).toBe(true);
    expect(layerCapped.totalReservedSlots).toBeLessThanOrEqual(32);
  });

  it('Blocker #6: SPA recovery rejects query string mutations and detects scrollX drift', () => {
    const base = {
      origin: 'https://app.test',
      pathname: '/members',
      search: '',
      hash: '',
      scrollX: 0,
      scrollY: 0,
      selectedTabs: ['tab-1'],
      expandedControls: [],
      landmarkCount: 2,
    };
    const queryChanged = compareSpaBaseline(base, { ...base, search: '?action=sent' });
    expect(queryChanged.status).toBe('failed');
    expect(queryChanged.sessionInvalidated).toBe(true);

    const scrollXDrifted = compareSpaBaseline(base, { ...base, scrollX: 200 });
    expect(scrollXDrifted.status).toBe('partial');
    expect(scrollXDrifted.mismatches.some((m) => m.includes('scrollX'))).toBe(true);
  });

  it('Blocker #8: wire decoder never invokes hostile kind.toString(), rejects cross-scope front, bad trigger, and hits > budget', () => {
    const base = makeMinimalWire();

    // Hostile kind object with toString side effect must NOT be invoked
    let toStringCalled = false;
    const hostileKind = structuredClone(base);
    (hostileKind.witnesses[0] as unknown as { kind: unknown }).kind = {
      toString() {
        toStringCalled = true;
        return 'cover';
      },
    };
    expect(() => decodeCoverage(hostileKind)).toThrow(/Invalid witness kind type/);
    expect(toStringCalled).toBe(false);

    // Cross-scope front reference rejected
    const crossScope = structuredClone(base);
    (crossScope.scopes as unknown[]).push(makeFrozenObservationScope('doc:0/frame:1', 400, 300, { parent: 'doc:0', kind: 'frame' }));
    ((crossScope.witnesses[0] as Extract<DecodedCoveragePayload['witnesses'][number], { kind: 'cover' }>).front as { scope: string }).scope =
      'doc:0/frame:1';
    expect(() => decodeCoverage(crossScope)).toThrow(/front scope/);

    // Non-existent trigger ID rejected
    const badTrigger = structuredClone(base);
    (badTrigger.scopes as unknown[]).push(
      makeFrozenObservationScope('layer:1', 400, 300, {
        parent: 'doc:0',
        kind: 'layer',
        trigger: { scope: 'doc:0', id: 'NON_EXISTENT_ID' },
      }),
    );
    expect(() => decodeCoverage(badTrigger)).toThrow(/non-existent id/);

    // Hits exceeding declared budget rejected (5 rays when coverRays=0)
    const badBudget = structuredClone(base);
    (badBudget.budgets as { coverRays: number }).coverRays = 0;
    expect(() => decodeCoverage(badBudget)).toThrow(/exceeds budgets\.coverRays/);
  });

  it('Blocker #10: pixel-fallback enforces <=4096 samples on 255x255, truncated 1000x600 chart withdraws, and 1px dot passes', () => {
    // 255x255 must NEVER exceed 4,096 sampled pixels
    const img255 = createPixelImage(255, 255, [255, 255, 255, 255]);
    const fb = analyzePixelFallback(img255);
    expect(fb.sampledPixels).toBeLessThanOrEqual(MAX_FALLBACK_SAMPLES);

    // 1000x600 white canvas (>400,000 pixels => truncated=true) with 820x1 black line at (60,101)
    // Must NEVER emit empty-chart-canvas when truncated!
    const largeImg = createPixelImage(1040, 640, [255, 255, 255, 255]);
    for (let x = 60; x < 880; x++) {
      const idx = (101 * largeImg.width + x) * 4;
      largeImg.data[idx] = 0;
      largeImg.data[idx + 1] = 0;
      largeImg.data[idx + 2] = 0;
      largeImg.data[idx + 3] = 255;
    }
    const largePlot = makeBoxRect(20, 20, 1000, 600);
    const largeOut = evaluateEmptyChartCanvas(
      [
        {
          kind: 'plot',
          frameId: 'frame:0',
          subject: makeFrozenPaintRef('W-plot-big', largePlot),
          plot: largePlot,
          ticks: 6,
          legend: true,
          axis: 'dom',
          empty: 'no',
          exclude: [],
        },
      ],
      largeImg,
      1,
    );
    expect(largeOut.candidates).toHaveLength(0);

    // Single 1px dark dot on a 320x160 white canvas MUST pass (data-ink-detected)
    const dotImg = createPixelImage(360, 200, [255, 255, 255, 255]);
    const dotIdx = (90 * dotImg.width + 160) * 4;
    dotImg.data[dotIdx] = 20;
    dotImg.data[dotIdx + 1] = 90;
    dotImg.data[dotIdx + 2] = 220;
    dotImg.data[dotIdx + 3] = 255;
    const smallPlot = makeBoxRect(10, 10, 320, 160);
    const dotOut = evaluateEmptyChartCanvas(
      [
        {
          kind: 'plot',
          frameId: 'frame:0',
          subject: makeFrozenPaintRef('W-plot-1px', smallPlot),
          plot: smallPlot,
          ticks: 4,
          legend: true,
          axis: 'dom',
          empty: 'no',
          exclude: [],
        },
      ],
      dotImg,
      1,
    );
    expect(dotOut.candidates).toHaveLength(0);
    expect(dotOut.verdicts[0].state).toBe('passed');
    expect(dotOut.verdicts[0].reason).toBe('data-ink-detected');
  });

  it('Blocker #12: glued-buttons runs in bounded O(n log n) time on 3,000 buttons', () => {
    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
    const buttons: GluedButtonItem[] = [];
    for (let row = 0; row < 1500; row++) {
      const y = row * 40;
      buttons.push({
        scope: 'doc:0',
        selector: `#b-${row}-l`,
        parentSelector: `#row-${row}`,
        rect: makeBoxRect(20, y, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      });
      // Every 100th row has a glued pair (gap = 0), others have 12px gap
      const gap = row % 100 === 0 ? 0 : 12;
      buttons.push({
        scope: 'doc:0',
        selector: `#b-${row}-r`,
        parentSelector: `#row-${row}`,
        rect: makeBoxRect(100 + gap, y, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      });
    }
    const t0 = performance.now();
    const out = evaluateGluedDoubleVButtons(buttons);
    const elapsed = performance.now() - t0;
    expect(out.candidates).toHaveLength(15);
    expect(elapsed).toBeLessThan(200);
  });

  it('Round 2 #2 & #3 & #5 & #7: hash matching, devtools secret redaction, about/protocol-relative redaction, NaN maxLayersPerPage, self-invented atomId trigger, and glued-buttons invariance & probe skip', async () => {
    // #2: hash mismatch must NOT match
    expect(
      matchesCdpTargetUrl(
        'http://127.0.0.1:8080/private?token=FAKE#/admin',
        'http://127.0.0.1:8080/private#/public',
      ),
    ).toBe(false);
    expect(
      matchesCdpTargetUrl(
        'http://127.0.0.1:8080/private?token=FAKE#/public',
        'http://127.0.0.1:8080/private#/public',
      ),
    ).toBe(true);

    // #2: closed-port /devtools/browser/FAKE_SECRET must not leak host:port or FAKE_SECRET
    let cdpErr = '';
    try {
      await acquireReadOnlyCdpLease({
        cdpUrl: 'ws://127.0.0.1:1/devtools/browser/FAKE_SECRET_UUID',
        timeoutMs: 1000,
      });
    } catch (e) {
      cdpErr = e instanceof Error ? e.message : String(e);
    }
    expect(cdpErr).not.toContain('FAKE_SECRET_UUID');
    expect(cdpErr).not.toContain('127.0.0.1:1');

    // #2: about:blank?token=FAKE and //user:FAKE@localhost/test must be redacted
    expect(sanitizeReportUrl('about:blank?token=FAKE_ABOUT')).toBe('about:blank');
    expect(sanitizeReportUrl('//user:FAKE_PASS@localhost/test?k=1#h')).toBe('//localhost/test');
    const ctxHtml = renderCoverageContextHtml(
      {
        redirectedFrom: '//user:FAKE_PASS@localhost/test?token=SECRET',
        authRedirectWarning: 'From about:blank?token=ABOUT_LEAK',
      },
      'en',
    );
    expect(ctxHtml).not.toContain('FAKE_PASS');
    expect(ctxHtml).not.toContain('SECRET');
    expect(ctxHtml).not.toContain('ABOUT_LEAK');

    // #3: maxLayersPerPage: NaN must throw RangeError
    expect(() =>
      planCoverage({
        urls: ['https://example.test/'],
        exploreLayers: true,
        maxLayersPerPage: Number.NaN,
      }),
    ).toThrow(/maxLayersPerPage/);

    // #5: self-invented atomId on a cover witness cannot satisfy scope.trigger validation
    const forged = makeMinimalWire();
    (forged.scopes as unknown[]).push(
      makeFrozenObservationScope('layer:1', 400, 300, {
        parent: 'doc:0',
        kind: 'layer',
        trigger: { scope: 'doc:0', id: 'A-thumb-1' },
      }),
    );
    expect(() => decodeCoverage(forged)).toThrow(/non-existent id/);

    // #7: reversing two ID-less buttons produces 100% identical PaintRef IDs and candidates
    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
    const bLeft: GluedButtonItem = {
      scope: 'doc:0',
      selector: '#a',
      parentSelector: '.row',
      rect: makeBoxRect(10, 100, 70, 32),
      radii: r6,
      hasDistinctSurface: true,
    };
    const bRight: GluedButtonItem = {
      scope: 'doc:0',
      selector: '#b',
      parentSelector: '.row',
      rect: makeBoxRect(80, 100, 70, 32),
      radii: r6,
      hasDistinctSurface: true,
    };
    const fwd = evaluateGluedDoubleVButtons([bLeft, bRight]);
    const rev = evaluateGluedDoubleVButtons([bRight, bLeft]);
    expect(rev.candidates).toEqual(fwd.candidates);

    // #7: 24 overlapping candidates at x=78 + qualifying neighbor at x=80 explicitly emits skip!
    const crowded: GluedButtonItem[] = [
      {
        scope: 'doc:0',
        selector: '#left',
        parentSelector: '.row',
        rect: makeBoxRect(0, 100, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      },
      ...Array.from({ length: 24 }, (_, idx) => ({
        scope: 'doc:0',
        selector: `#ov-${idx}`,
        parentSelector: '.row',
        rect: makeBoxRect(78, 100, 10, 10),
        radii: r6,
        hasDistinctSurface: true,
      })),
      {
        scope: 'doc:0',
        selector: '#qualifying-right',
        parentSelector: '.row',
        rect: makeBoxRect(80, 100, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      },
    ];
    const budOut = evaluateGluedDoubleVButtons(crowded);
    expect(budOut.skips.some((s) => s.reason === 'neighbor-probe-budget-exhausted')).toBe(true);
  });

  it('Round 3 #1: cdp-proxy blocks 302 redirect, external ws://, /unexpected path, 2nd client, non-JSON & Test.unknown, #hash/missing WebSocket & hung HTTP socket', async () => {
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

  it('Round 3 #4, #5 & #7: scrubs /devtools/browser secret in redirectedFrom, rejects missing buttonCorner scope, and enforces order invariance before maxButtons & clean probe skip', () => {
    // #4: /devtools/browser/FAKE_SECRET scrubbed in protocol-relative redirectedFrom
    const scrubbed = sanitizeReportUrl('//localhost/devtools/browser/FAKE_SECRET?token=FAKE_AUTH');
    expect(scrubbed).not.toContain('FAKE_SECRET');
    expect(scrubbed).not.toContain('FAKE_AUTH');
    expect(scrubbed).toContain('<redacted>');
    const html = renderCoverageContextHtml(
      { redirectedFrom: '//localhost/devtools/browser/FAKE_SECRET?token=FAKE_AUTH' },
      'en',
    );
    expect(html).not.toContain('FAKE_SECRET');
    expect(html).not.toContain('FAKE_AUTH');

    // #5: wire decoder rejects buttonCorner with missing scope; glued-buttons NEVER pairs missing/empty scope
    const missingScopeWire = makeMinimalWire();
    (missingScopeWire.buttonCorners as unknown[]).push({
      selector: '#child',
      rect: makeBoxRect(80, 0, 80, 32),
      radii: { tl: 6, tr: 6, br: 6, bl: 6 },
      hasDistinctSurface: true,
      hasFourVisibleBorders: true,
      inTabOrRadioGroup: false,
      isPaginationItem: false,
      parentSelector: 'body',
    });
    expect(() => decodeCoverage(missingScopeWire)).toThrow();

    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
    const noScopePair = evaluateGluedDoubleVButtons([
      {
        scope: 'doc:0',
        selector: '#parent',
        parentSelector: 'body',
        rect: makeBoxRect(0, 0, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      },
      {
        selector: '#child-no-scope',
        parentSelector: 'body',
        rect: makeBoxRect(80, 0, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      },
    ]);
    expect(noScopePair.candidates).toHaveLength(0);
    expect(noScopePair.skips.some((s) => s.reason === 'missing-button-scope')).toBe(true);

    // #7a: 3 equal 80px buttons at x=0, 80, 165 with maxButtons=2 MUST produce identical findings forward & reversed
    const threeBtns: GluedButtonItem[] = [
      { scope: 'doc:0', selector: '#b0', parentSelector: '.r', rect: makeBoxRect(0, 100, 80, 32), radii: r6, hasDistinctSurface: true },
      { scope: 'doc:0', selector: '#b1', parentSelector: '.r', rect: makeBoxRect(80, 100, 80, 32), radii: r6, hasDistinctSurface: true },
      { scope: 'doc:0', selector: '#b2', parentSelector: '.r', rect: makeBoxRect(165, 100, 80, 32), radii: r6, hasDistinctSurface: true },
    ];
    const fMax2 = evaluateGluedDoubleVButtons(threeBtns, { maxButtons: 2 });
    const rMax2 = evaluateGluedDoubleVButtons([...threeBtns].reverse(), { maxButtons: 2 });
    expect(fMax2.candidates).toHaveLength(1);
    expect(rMax2.candidates).toHaveLength(1);
    expect(rMax2.candidates).toEqual(fMax2.candidates);

    // #7b: 24 distractors at x=79 MUST NEVER emit both a finding and a contradictory probe-budget skip on same subject
    const distractors79: GluedButtonItem[] = [
      { scope: 'doc:0', id: 'subj-left', selector: '#left', parentSelector: '.r', rect: makeBoxRect(0, 100, 80, 32), radii: r6, hasDistinctSurface: true },
      ...Array.from({ length: 24 }, (_, idx) => ({
        scope: 'doc:0',
        selector: `#d79-${idx}`,
        parentSelector: '.r',
        rect: makeBoxRect(79, 100, 80, 32),
        radii: r6,
        hasDistinctSurface: true,
      })),
    ];
    const dOut = evaluateGluedDoubleVButtons(distractors79);
    const leftFinding = dOut.candidates.find((c) => c.anchor.selector === '#left');
    const leftSkip = dOut.skips.find(
      (s) => s.reason === 'neighbor-probe-budget-exhausted' && s.witnessId === 'subj-left',
    );
    expect(Boolean(leftFinding && leftSkip)).toBe(false);
    expect(leftFinding).toBeDefined();
  });

  it('Round 4 #1, #2 & #3: redacts invalid /json/version JSON, closes dangling 302 sockets, removes /json/version route, validates script CDP params, enforces UTF-8 pending cap & upstream bufferedAmount backpressure', async () => {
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
      // Intentionally keep response open to verify client aborts & cancels body promptly!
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
      // Wait briefly for TCP FIN/RST propagation and verify zero dangling sockets remain!
      for (let i = 0; i < 20 && active302Sockets > 0; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(active302Sockets).toBe(0);
    } finally {
      partial302Srv.closeAllConnections?.();
      await new Promise<void>((r) => partial302Srv.close(() => r()));
    }

    // #2a & #2b: Proxy returns 404 on /json/version (no unauthenticated discovery!) and validates script params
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
      // #2a: Unauthenticated GET /json/version MUST return 404 and never leak token path
      const verRes = await fetch(`http://127.0.0.1:${pUrl.port}/json/version`);
      expect(verRes.status).toBe(404);
      expect(await verRes.text()).not.toContain(pUrl.pathname);

      // #2b: Script method parameter validation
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

      // Main-world persistent Page.addScriptToEvaluateOnNewDocument MUST be rejected (-32602)
      const rMainWorld = await sendAndRecv({
        id: 101,
        method: 'Page.addScriptToEvaluateOnNewDocument',
        params: { source: 'window.__pwned = 1;' },
      });
      expect((rMainWorld.error as { code: number }).code).toBe(-32602);

      // Runtime.evaluate with userGesture: true MUST be rejected (-32602)
      const rEvalGesture = await sendAndRecv({
        id: 102,
        method: 'Runtime.evaluate',
        params: { expression: '1+1', contextId: 1, userGesture: true },
      });
      expect((rEvalGesture.error as { code: number }).code).toBe(-32602);

      // Runtime.callFunctionOn with userGesture: true gets rewritten to userGesture: false before forwarding!
      ws.send(
        JSON.stringify({
          id: 103,
          method: 'Runtime.callFunctionOn',
          params: {
            functionDeclaration: '() => 1',
            objectId: '1.1.1',
            userGesture: true,
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 60));
      expect(forwarded).toHaveLength(1);
      const fwdObj = JSON.parse(forwarded[0]) as { id: number; params: { userGesture: boolean } };
      expect(fwdObj.id).toBe(103);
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
    // Hold upgrade without completing handshake so upstream WebSocket stays CONNECTING and proxy queues!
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
      const cjkChunk = '汉'.repeat(500_000); // 500k UTF-16 chars, 1.5 MB UTF-8 bytes!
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
