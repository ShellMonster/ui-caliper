import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectAuthRedirect, scanUrls } from '../../../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { buildHtmlReport } from '../../../src/report/html-report.js';
import { createTempDistHandle, makeAtom, makeImage, paintRect } from './_helpers.js';

const distHandle = createTempDistHandle();

describe('Wave 5 Root-Cause Fixes — Codex Rounds 2-4 Chromium Regressions', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    distHandle.cleanup();
  });

  it('Codex Round 2 #1-#7: dialog:modal stacking & small 260x72, fixed <main> backdrop guard, painted ::before icon-button, init --version guard, 0.25px hitRect clip, OAuth/OIDC redirects, DPR-3 thin strokes, opposite-direction rail shift, and -130px text-indent', async () => {
    const cliPath = join(distHandle.ensureDistDir(), 'interfaces/cli.js');
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-init-guard-'));
    try {
      const cfgPath = join(tmpDir, 'caliper.config.json');
      expect(() =>
        execFileSync(process.execPath, [cliPath, 'init', '--version'], { cwd: tmpDir, encoding: 'utf8', stdio: 'pipe' }),
      ).toThrow();
      expect(existsSync(cfgPath)).toBe(false);

      writeFileSync(cfgPath, '{"sentinel":true}\n', 'utf8');
      expect(() =>
        execFileSync(process.execPath, [cliPath, 'init', '--force', '--version'], { cwd: tmpDir, encoding: 'utf8', stdio: 'pipe' }),
      ).toThrow();
      expect(readFileSync(cfgPath, 'utf8')).toBe('{"sentinel":true}\n');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    expect(detectAuthRedirect('https://app.example.test/dashboard', 'https://auth.example.test/authorize?client_id=1', 'en')).toBeDefined();
    expect(detectAuthRedirect('https://app.example.test/dashboard', 'https://auth.example.test/oauth/authorize?client_id=1', 'en')).toBeDefined();
    expect(detectAuthRedirect('https://app.example.test/dashboard', 'https://sso.example.test/realms/acme/protocol/openid-connect/auth?client_id=1', 'en')).toBeDefined();
    expect(detectAuthRedirect('https://example.test/docs', 'https://example.test/docs/auth/config', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://example.test/docs', 'https://example.test/docs/oauth/authorize', 'en')).toBeUndefined();

    const dpr3 = 3;
    const dpr3Img = makeImage(240 * dpr3, 200 * dpr3, [255, 255, 255]);
    paintRect(dpr3Img, 38 * dpr3, 44 * dpr3, 50 * dpr3, 44 * dpr3 + 1, [20, 20, 20]);
    paintRect(dpr3Img, 44 * dpr3, 38 * dpr3, 44 * dpr3 + 1, 50 * dpr3, [20, 20, 20]);
    const dpr3A = makeAtom('dpr3-a', 20, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const dpr3B = makeAtom('dpr3-b', 25, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    expect(
      analyzeAtomsAndOptical({ atoms: [dpr3A, dpr3B], viewport: { width: 240, height: 200 }, decodedScreenshot: dpr3Img, scaleFactor: dpr3 })
        .findings.some((f) => f.rule === 'element-overlap'),
    ).toBe(true);

    const oppRows = [
      makeAtom('opp-1', 132, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('opp-2', 132, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('opp-3', 138, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 114 }),
      makeAtom('opp-4', 132, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    expect(analyzeRailGrid(oppRows, { width: 800, height: 600 }).findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'opp-3')).toBe(true);

    const pSmallModal = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pSmallModal.setContent(`<!doctype html><style>
        body { margin: 0; } #bg-small { margin: 40px; width: 140px; height: 36px; } dialog { width: 260px; height: 72px; padding: 12px; }
      </style><main><button id="bg-small">Behind</button></main><dialog id="small-dlg"><button id="small-ok">Confirm</button></dialog><script>document.getElementById('small-dlg').showModal();</script>`);
      const exSmall = decodeDomExtractResult(await pSmallModal.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      expect(exSmall.atoms.some((a) => a.selector === '#small-ok')).toBe(true);
      expect(exSmall.atoms.some((a) => a.selector === '#bg-small')).toBe(false);
    } finally {
      await pSmallModal.close();
    }

    const pStack = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pStack.setContent(`<!doctype html><style>
        body { margin: 0; }
        #d-top { position: fixed; inset: 40px auto auto 40px; width: 240px; height: 80px; z-index: 1; padding: 12px; }
        #d-low { position: fixed; inset: 40px auto auto 360px; width: 240px; height: 80px; z-index: 99; padding: 12px; }
      </style>
      <dialog id="d-top"><button id="top-btn">Top Active</button></dialog>
      <dialog id="d-low"><button id="low-btn">Lower Inert</button></dialog>
      <script>document.getElementById('d-low').showModal();document.getElementById('d-top').showModal();</script>`);
      const exStack = decodeDomExtractResult(
        await pStack.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exStack.atoms.some((a) => a.selector === '#top-btn')).toBe(true);
      expect(exStack.atoms.some((a) => a.selector === '#low-btn')).toBe(false);
      expect(exStack.webTargets).toBeDefined();
      expect(exStack.webTargets!.map((t) => t.selector)).toEqual(['#top-btn']);
    } finally {
      await pStack.close();
    }

    const pFixedMain = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pFixedMain.setContent(`<!doctype html><style>
        body { margin: 0; } main { position: fixed; inset: 0; background: #f8fafc; padding: 24px; }
        #app-btn { width: 140px; height: 36px; }
        #corner-dlg { position: fixed; right: 16px; bottom: 16px; width: 320px; height: 120px; background: #fff; border: 1px solid #cbd5e1; z-index: 20; }
      </style><main><button id="app-btn">App Action</button></main><div id="corner-dlg" role="dialog" aria-modal="true"><button id="dlg-close">Close</button></div>`);
      const exFixedTrue = decodeDomExtractResult(await pFixedMain.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      expect(exFixedTrue.atoms.some((a) => a.selector === '#app-btn')).toBe(true);
      await pFixedMain.evaluate(() => { document.getElementById('corner-dlg')?.setAttribute('aria-modal', 'false'); });
      const exFixedFalse = decodeDomExtractResult(await pFixedMain.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      expect(exFixedFalse.atoms.some((a) => a.selector === '#app-btn')).toBe(true);
    } finally {
      await pFixedMain.close();
    }

    const pPseudo = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pPseudo.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; } body { background: #fff; }
        .p-btn { position: absolute; top: 30px; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .p-btn::before { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: #2563eb; z-index: 0; }
        .p-btn svg { position: relative; z-index: 1; } #pb-1 { left: 30px; } #pb-2 { left: 59px; }
        #neg-indent { position: absolute; left: 30px; top: 120px; width: 120px; overflow: hidden; white-space: nowrap; text-indent: -130px; border: 1px solid #cbd5e1; }
      </style>
      <button id="pb-1" class="p-btn" aria-label="One"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#fff"/></svg></button>
      <button id="pb-2" class="p-btn" aria-label="Two"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#fff"/></svg></button>
      <div id="neg-indent">Hidden left-shifted label text that still overflows past the 120px right boundary</div>`);
      const exPseudo = decodeDomExtractResult(await pPseudo.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      const resPseudo = analyzeAtomsAndOptical({
        atoms: exPseudo.atoms,
        viewport: exPseudo.viewport,
        pageMeta: exPseudo.pageMeta,
        opticalOcclusions: exPseudo.opticalOcclusions,
        decodedScreenshot: decodePng(await pPseudo.screenshot()),
        scaleFactor: 2,
      });
      expect(resPseudo.findings.some((f) => f.rule === 'element-overlap' && [f.anchor.selector, f.subject.selector].sort().join('+') === '#pb-1+#pb-2')).toBe(true);
      expect(resPseudo.findings.some((f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#neg-indent')).toBe(true);
    } finally {
      await pPseudo.close();
    }

    const pSubpx = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pSubpx.setContent(`<!doctype html><style>
        body, button { margin: 0; border: 0; padding: 0; } h2 { margin: 16px; }
        #sub-1 { position: fixed; left: 40px; top: 720.25px; width: 32px; height: 24px; background: #111; }
        #sub-2 { position: fixed; left: 40px; top: 744.25px; width: 32px; height: 24px; background: #2563eb; }
      </style>${'<h2>Heading</h2>'.repeat(6)}<button id="sub-1"></button><button id="sub-2"></button>`);
      const exSubpx = decodeDomExtractResult(
        await pSubpx.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      const sub2 = exSubpx.webTargets?.find((t) => t.selector === '#sub-2');
      expect(sub2).toBeDefined();
      expect(sub2!.hitRect).toBeDefined();
      expect(sub2!.hitRect!.height).toBeCloseTo(24, 2);
      const resSubpx = analyzeAtomsAndOptical({ ...exSubpx, platform: 'web', analyzerOptions: { guidelines: 'web-wcag' } });
      expect(resSubpx.guidelines).toBeDefined();
      expect(resSubpx.guidelines!.state).toBe('measured');
      expect(resSubpx.guidelines!.items).toEqual([]);
    } finally {
      await pSubpx.close();
    }
  }, 30_000);

  it('Codex Round 3 #1-#4: modal wrapper internal landmarks, nested showModal(), icon-only showModal() parity, transparent ::before border/shadow, and symmetric /docs/ + hash auth redirects', async () => {
    expect(detectAuthRedirect('https://app.example.test/docs/authorize', 'https://app.example.test/login', 'en')).toBeDefined();
    expect(detectAuthRedirect('https://app.example.test/dashboard', 'https://app.example.test/#/docs/authorize', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://app.example.test/dashboard', 'https://app.example.test/#/user/login?next=/dashboard', 'en')).toBeDefined();

    const pWrapLm = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pWrapLm.setContent(`<!doctype html><style>
        body { margin: 0; } #bg-lm-btn { margin: 40px; width: 140px; height: 36px; }
        #wrap-lm { position: fixed; inset: 0; background: rgba(0,0,0,0.4); z-index: 50; }
        #dlg-lm { position: fixed; right: 16px; bottom: 16px; width: 320px; height: 140px; background: #fff; padding: 12px; }
      </style><main><button id="bg-lm-btn">Background</button></main>
      <div id="wrap-lm"><div id="dlg-lm" role="dialog" aria-modal="true"><header><h3>Confirm</h3></header><section><p>Proceed?</p></section><footer><button id="dlg-lm-ok">OK</button></footer></div></div>`);
      const exWrapLm = decodeDomExtractResult(await pWrapLm.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      expect(exWrapLm.atoms.some((a) => a.selector === '#dlg-lm-ok')).toBe(true);
      expect(exWrapLm.atoms.some((a) => a.selector === '#bg-lm-btn')).toBe(false);
    } finally {
      await pWrapLm.close();
    }

    const pNested = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pNested.setContent(`<!doctype html><style>
        body { margin: 0; } #outer-m { width: 400px; height: 240px; padding: 16px; } #inner-m { width: 240px; height: 100px; padding: 12px; }
      </style>
      <dialog id="outer-m"><button id="outer-btn">Outer Action</button><dialog id="inner-m"><button id="inner-btn">Inner Confirm</button></dialog></dialog>
      <script>document.getElementById('outer-m').showModal();document.getElementById('inner-m').showModal();</script>`);
      const exNested = decodeDomExtractResult(
        await pNested.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exNested.atoms.some((a) => a.selector === '#inner-btn')).toBe(true);
      expect(exNested.atoms.some((a) => a.selector === '#outer-btn')).toBe(false);
      expect(exNested.webTargets).toBeDefined();
      expect(exNested.webTargets!.map((t) => t.selector)).toEqual(['#inner-btn']);
    } finally {
      await pNested.close();
    }

    const pIconModal = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pIconModal.setContent(`<!doctype html><style>
        body { margin: 0; } #bg-icon-btn { margin: 40px; width: 140px; height: 36px; }
        #icon-dlg { width: 260px; height: 89px; padding: 12px; display: flex; gap: 2px; align-items: center; }
        #icon-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; }
      </style><main><button id="bg-icon-btn">Background</button></main>
      <dialog id="icon-dlg"><button id="ico-1" aria-label="Approve"></button><button id="ico-2" aria-label="Reject"></button></dialog>
      <script>document.getElementById('icon-dlg').showModal();</script>`);
      const exIcon = decodeDomExtractResult(
        await pIconModal.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exIcon.atoms.some((a) => a.selector === '#bg-icon-btn')).toBe(false);
      expect(exIcon.webTargets).toBeDefined();
      expect(exIcon.webTargets!.map((t) => t.selector)).toEqual(['#ico-1', '#ico-2']);
      const resIconOff = analyzeAtomsAndOptical({ ...exIcon, platform: 'web', analyzerOptions: { guidelines: 'off' } });
      const resIcon = analyzeAtomsAndOptical({ ...exIcon, platform: 'web', analyzerOptions: { guidelines: 'web-wcag' } });
      expect(resIcon.coverage).toBeDefined();
      expect(resIconOff.coverage).toBeDefined();
      expect(resIcon.coverage!.extractionConfidence).toBe('low-coverage');
      expect(resIcon.coverage!.extractionConfidence).toBe(resIconOff.coverage!.extractionConfidence);
      expect(resIcon.metrics.gridScore).toBe(resIconOff.metrics.gridScore);
      expect(resIcon.guidelines).toBeDefined();
      expect(resIcon.guidelines!.state).toBe('measured');
      expect(resIcon.guidelines!.items).toHaveLength(2);
    } finally {
      await pIconModal.close();
    }

    const pTransPseudo = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pTransPseudo.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; } body { background: #fff; }
        .tp-bar { position: absolute; left: 20px; top: 20px; width: 120px; height: 44px; background: #edf0f2; }
        .tp-btn { position: absolute; top: 22px; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .tp-btn::before { content: ""; position: absolute; inset: 2px; border: 1px solid transparent; box-shadow: 0 0 0 1px transparent; background: transparent; }
        #tp-1 { left: 22px; } #tp-2 { left: 58px; }
      </style><div class="tp-bar"></div>
      <button id="tp-1" class="tp-btn" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="tp-2" class="tp-btn" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>`);
      const exTp = decodeDomExtractResult(await pTransPseudo.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      const resTp = analyzeAtomsAndOptical({
        atoms: exTp.atoms,
        viewport: exTp.viewport,
        pageMeta: exTp.pageMeta,
        opticalOcclusions: exTp.opticalOcclusions,
        decodedScreenshot: decodePng(await pTransPseudo.screenshot()),
        scaleFactor: 2,
      });
      expect(resTp.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
    } finally {
      await pTransPseudo.close();
    }
  }, 30_000);

  it('Codex Round 4 #1-#4: T0/HTML score invariance across guidelines off vs web-wcag, native 1-atom invariance, exploreLayers modal T1, non-enumerable scopedToModal IPC guard, and CSS Color 4 / multi-layer boxShadow in isPaintedPseudo', async () => {
    for (const badVal of ['yes', null, 1]) {
      const poisonedPageMeta: Record<string, unknown> = {};
      Object.defineProperty(poisonedPageMeta, 'scopedToModal', { value: badVal, enumerable: false });
      const payload = {
        frameId: 'frame:0',
        viewport: { width: 1024, height: 768 },
        atoms: [],
        pageMeta: poisonedPageMeta,
        stats: {
          domNodesVisited: 5, prunedSubtrees: 0, tableRowsSampled: 0, virtualItemsSampled: 0, extractTimeMs: 1,
          budgetReached: false, stopReason: 'complete', candidatesSampled: 0, probedOpticalAtomIds: [],
          supplementalNodesVisited: 0, supplementalBudgetReached: false, signalNodesIndexed: 0, textNodesScanned: 0, clipScanned: 0,
        },
      };
      expect(() => decodeDomExtractResult(payload)).toThrow(TypeError);
    }

    for (const [platform, unit] of [['ios', 'pt'], ['android', 'dp'], ['macos', 'pt']] as const) {
      const oneAtom = makeAtom(`nat-${platform}`, 20, 20, 40, 40, { controlTag: 'button' });
      const natRes = analyzeAtomsAndOptical({
        viewport: { width: 390, height: 844 },
        platform,
        unit,
        atoms: [oneAtom],
        pageMeta: { scopedToModal: true },
        analyzerOptions: { guidelines: 'auto' },
      });
      expect(natRes.coverage).toBeDefined();
      expect(natRes.coverage!.extractionConfidence).toBe('low-coverage');
    }

    const rowButtons = '<button class="row-btn">One</button><button class="row-btn">Two</button><button class="row-btn">Three</button><button class="row-btn">Four</button><button class="row-btn">Five</button><button class="row-btn">Six</button>';
    const baseStyle = '* { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; } body { padding: 24px; background: #fff; } main { display: flex; flex-direction: column; gap: 16px; } .row-btn { width: 140px; height: 36px; background: #2563eb; color: #fff; border: 0; border-radius: 6px; }';
    const modalHtml = `<!doctype html><style>${baseStyle} #m-dlg { width: 260px; height: 90px; padding: 12px; display: flex; gap: 2px; align-items: center; } #m-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; }</style><main>${rowButtons}</main><dialog id="m-dlg"><button id="m-1" aria-label="Approve"></button><button id="m-2" aria-label="Reject"></button></dialog><script>document.getElementById('m-dlg').showModal();</script>`;
    const modalUnscorableHtml = `<!doctype html><style>${baseStyle} #m-dlg { width: 260px; height: 90px; padding: 12px; display: flex; flex-wrap: wrap; gap: 2px; align-items: center; } #m-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; } #m-dlg span { width: 2px; height: 2px; display: inline-block; }</style><dialog id="m-dlg"><button id="m-1" aria-label="Approve"></button><button id="m-2" aria-label="Reject"></button>${'<span></span>'.repeat(45)}</dialog><script>document.getElementById('m-dlg').showModal();</script>`;
    const normalPageHtml = `<!doctype html><style>${baseStyle}</style><main>${rowButtons}</main>`;

    const srv = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.url === '/modal' ? modalHtml : req.url === '/modal-unscorable' ? modalUnscorableHtml : normalPageHtml);
    });
    await new Promise<void>((resolveListen) => srv.listen(0, '127.0.0.1', () => resolveListen()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind Round 4 test server');
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const scanOpts = {
        urls: [`${base}/normal`, `${base}/modal`, `${base}/modal-unscorable`],
        viewports: [{ id: 'desktop', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never' as const,
        checkPillOptical: false,
        waitAfterLoadMs: 0,
        waitForReady: (p: { waitForLoadState: (s: 'load') => Promise<void> }) => p.waitForLoadState('load'),
      };
      const scanOff = await scanUrls({ ...scanOpts, analyzerOptions: { lang: 'en', guidelines: 'off' } });
      const scanOn = await scanUrls({ ...scanOpts, analyzerOptions: { lang: 'en', guidelines: 'web-wcag' } });
      expect(scanOn.results.map((r) => r.analysis.coverage?.extractionConfidence)).toEqual(
        scanOff.results.map((r) => r.analysis.coverage?.extractionConfidence),
      );
      expect(scanOn.results.map((r) => r.analysis.metrics.gridScore)).toEqual(
        scanOff.results.map((r) => r.analysis.metrics.gridScore),
      );
      expect(scanOn.results[1].analysis.coverage!.extractionConfidence).toBe('low-coverage');
      expect(scanOn.results[1].analysis.guidelines!.state).toBe('measured');
      expect(scanOn.results[1].analysis.guidelines!.items).toHaveLength(2);
      expect(scanOn.results[2].analysis.coverage!.extractionConfidence).toBe('unscorable');
      expect(scanOn.results[2].analysis.guidelines!.state).toBe('measured');
      expect(scanOn.results[2].analysis.guidelines!.items).toHaveLength(2);

      const extractAvg = (html: string) => /Avg Grid Score:\s*([^·<]+)/.exec(html)?.[1]?.trim();
      expect(extractAvg(buildHtmlReport([scanOff.results[0], scanOff.results[1]], { lang: 'en' }))).toBe('50/100');
      expect(extractAvg(buildHtmlReport([scanOn.results[0], scanOn.results[1]], { lang: 'en' }))).toBe('50/100');

      const htmlUnscOff = buildHtmlReport([scanOff.results[0], scanOff.results[2]], { lang: 'en' });
      const htmlUnscOn = buildHtmlReport([scanOn.results[0], scanOn.results[2]], { lang: 'en' });
      expect(extractAvg(htmlUnscOff)).toBe('100/100');
      expect(extractAvg(htmlUnscOn)).toBe('100/100');
      expect(htmlUnscOff).toContain('Avg Grid Score: 100/100');
      expect(htmlUnscOn).toContain('Avg Grid Score: 100/100');

      const scanLayers = await scanUrls({
        ...scanOpts,
        urls: [`${base}/modal`],
        exploreLayers: true,
        analyzerOptions: { lang: 'en', guidelines: 'web-wcag' },
      });
      const modalLayerView = scanLayers.results.find((v) => v.layer?.kind === 'dialog');
      expect(modalLayerView).toBeDefined();
      expect(modalLayerView!.analysis.guidelines).toBeDefined();
      expect(modalLayerView!.analysis.guidelines!.state).toBe('measured');
      expect(modalLayerView!.analysis.guidelines!.items).toHaveLength(2);
    } finally {
      srv.close();
      srv.closeAllConnections();
    }

    const pC4 = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pC4.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; } body { background: #fff; }
        .c4-bar { position: absolute; left: 20px; top: 20px; width: 120px; height: 44px; background: #edf0f2; }
        .c4-btn { position: absolute; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .c4-zero::before { content: ""; position: absolute; inset: 2px; background: color(srgb 0 0 0 / 0); border: 1px solid oklch(50% 0.1 30 / 0); box-shadow: 0 0 0 1px color(srgb 0 0 0 / 0); }
        .c4-mixed::before { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: transparent; box-shadow: 0 0 0 1px transparent, 0 0 0 3px oklch(50% 0.1 30); }
        #z-1 { left: 22px; top: 22px; } #z-2 { left: 58px; top: 22px; } #m-b1 { left: 30px; top: 120px; } #m-b2 { left: 59px; top: 120px; }
      </style><div class="c4-bar"></div>
      <button id="z-1" class="c4-btn c4-zero" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="z-2" class="c4-btn c4-zero" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="m-b1" class="c4-btn c4-mixed" aria-label="One"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#111"/></svg></button>
      <button id="m-b2" class="c4-btn c4-mixed" aria-label="Two"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#111"/></svg></button>`);
      const exC4 = decodeDomExtractResult(await pC4.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }));
      const resC4 = analyzeAtomsAndOptical({
        atoms: exC4.atoms,
        viewport: exC4.viewport,
        pageMeta: exC4.pageMeta,
        opticalOcclusions: exC4.opticalOcclusions,
        decodedScreenshot: decodePng(await pC4.screenshot()),
        scaleFactor: 2,
      });
      const ovPairs = resC4.findings.filter((f) => f.rule === 'element-overlap').map((f) => [f.anchor.selector, f.subject.selector].sort().join('+'));
      expect(ovPairs).not.toContain('#z-1+#z-2');
      expect(ovPairs).toContain('#m-b1+#m-b2');
    } finally {
      await pC4.close();
    }
  }, 20_000);
});
