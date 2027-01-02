import { createServer } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng } from '../src/core/png-codec.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';

describe('Wave 5 Root-Cause Fixes — Real Chromium Integration Regressions', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('handles non-modal cookie role="dialog" without rootScope hijack, isolates position:absolute listbox portals, and preserves true modal dialog', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    try {
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        body { padding: 24px; background: #fff; }
        .main-bar { display: flex; gap: 12px; margin-top: 20px; }
        .main-btn { height: 36px; padding: 0 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #111; }
        #cookie-banner { position: fixed; bottom: 0; left: 0; right: 0; height: 72px; background: #1e293b; color: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 24px; z-index: 40; }
        #select-portal { position: absolute; top: 44px; left: 24px; width: 180px; background: #fff; border: 1px solid #d1d5db; border-radius: 6px; z-index: 1050; padding: 4px; }
        #select-portal [role="option"] { height: 32px; line-height: 32px; padding: 0 12px; text-align: left; background: #eef2ff; border-radius: 4px; color: #111; }
      </style>
      <main>
        <h1>Dashboard Overview</h1>
        <div class="main-bar">
          <button id="q-btn" class="main-btn">Query</button>
          <button id="r-btn" class="main-btn">Reset</button>
          <button id="e-btn" class="main-btn">Export</button>
        </div>
      </main>
      <div id="select-portal" role="listbox">
        <div id="opt-1" role="option" aria-selected="true">应用名称</div>
        <div id="opt-2" role="option">应用ID</div>
      </div>
      <div id="cookie-banner" role="dialog" aria-label="Cookie Notice">
        <span>We use cookies to improve your experience.</span>
        <button id="cookie-ok" class="main-btn">Accept</button>
      </div>`);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(extracted.atoms.some((a) => a.selector === '#q-btn')).toBe(true);
      expect(extracted.atoms.some((a) => a.selector === '#r-btn')).toBe(true);
      expect(extracted.atoms.some((a) => a.selector === '#e-btn')).toBe(true);
      const qBtn = extracted.atoms.find((a) => a.selector === '#q-btn');
      const cookieOk = extracted.atoms.find((a) => a.selector === '#cookie-ok');
      const opt1 = extracted.atoms.find((a) => a.selector === '#opt-1');
      expect(qBtn).toBeDefined();
      expect(cookieOk).toBeDefined();
      expect(qBtn!.fixedOverlayGroupId).toBeUndefined();
      expect(cookieOk!.fixedOverlayGroupId).toBeDefined();
      expect(opt1).toBeDefined();
      expect(opt1!.fixedOverlayGroupId).toBeDefined();

      const analysis = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        pageMeta: extracted.pageMeta,
        opticalOcclusions: extracted.opticalOcclusions,
        decodedScreenshot: decodePng(await page.screenshot()),
        scaleFactor: 2,
      });
      expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
      expect(analysis.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('fixes Discourse transparent linear-gradient buttons, Plate toolbar ghost buttons, descendant ellipsis td, phpBB text-indent, Excalidraw absolute tooltips, and sticky-footer half-clipped field', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    try {
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        body { background: #fff; color: #111; }
        header { height: 52px; display: flex; align-items: center; justify-content: flex-end; padding: 0 24px; background: #fff; border-bottom: 1px solid #e5e7eb; }
        .discourse-btn {
          width: 40px; height: 40px; padding: 0; border: 1px solid transparent;
          background-color: transparent; background-image: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0));
          display: inline-flex; align-items: center; justify-content: center;
        }
        [role="toolbar"] { display: inline-flex; margin: 16px 24px; border: 1px solid #e5e7eb; border-radius: 6px; padding: 4px; }
        .ghost-tool { width: 28px; height: 28px; border: 0; background: transparent; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
        .excali-bar { position: relative; display: inline-flex; gap: 8px; padding: 8px 12px; margin: 12px 24px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: visible; }
        .excali-hint { position: absolute; top: 100%; left: 0; margin-top: 16px; white-space: nowrap; font-size: 13px; color: #64748b; }
        .phpbb-link { display: inline-block; width: 30px; height: 30px; overflow: hidden; text-indent: 999px; white-space: nowrap; background: #e2e8f0; margin-left: 24px; }
        table { width: 300px; table-layout: fixed; border-collapse: collapse; margin: 48px 24px 0; }
        td { width: 150px; overflow: hidden; padding: 6px 10px; border: 1px solid #e5e7eb; }
        .ellipsis-inner { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .hard-clip-td { white-space: nowrap; }
        .half-covered-field { position: fixed; left: 40px; top: 752px; width: 260px; height: 32px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0 10px; background: #fff; }
        .sticky-footer { position: fixed; left: 0; right: 0; bottom: 0; height: 34px; background: #ffffff; border-top: 1px solid #e5e7eb; z-index: 30; }
      </style>
      <header>
        <button id="d-1" class="discourse-btn" aria-label="Search"><svg width="16" height="16"><circle cx="8" cy="8" r="6" fill="#64748b"/></svg></button>
        <button id="d-2" class="discourse-btn" aria-label="Menu"><svg width="16" height="16"><rect x="2" y="4" width="12" height="8" fill="#64748b"/></svg></button>
      </header>
      <div role="toolbar">
        <button id="tb-1" class="ghost-tool" aria-label="Undo"><svg width="14" height="14"><rect x="2" y="2" width="10" height="10" fill="#334155"/></svg></button>
        <button id="tb-2" class="ghost-tool" aria-label="Redo"><svg width="14" height="14"><rect x="2" y="2" width="10" height="10" fill="#334155"/></svg></button>
      </div>
      <div id="excali-box" class="excali-bar">
        <span>Tool</span>
        <div class="excali-hint">Pick a tool &amp; Start drawing!</div>
      </div>
      <div><a id="phpbb-a" class="phpbb-link" href="#login">登录</a></div>
      <table>
        <tr>
          <td id="td-ellipsis"><span class="ellipsis-inner">demo-tm-manual-view-20260626-very-long-name</span></td>
          <td id="td-hardclip" class="hard-clip-td">hard-clipped-without-ellipsis-very-long-cell-value</td>
        </tr>
      </table>
      <input id="half-field" class="half-covered-field" value="Selected value" />
      <footer class="sticky-footer"></footer>`);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const d1 = extracted.atoms.find((a) => a.selector === '#d-1');
      expect(d1).toBeDefined();
      expect(d1!.hasDistinctSurface).toBe(false);

      const analysis = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        pageMeta: extracted.pageMeta,
        opticalOcclusions: extracted.opticalOcclusions,
        decodedScreenshot: decodePng(await page.screenshot()),
        scaleFactor: 2,
      });

      expect(analysis.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
      const ovSelectors = analysis.findings
        .filter((f) => f.rule === 'content-clipped-or-overflow')
        .map((f) => f.subject.selector);
      expect(ovSelectors).not.toContain('#phpbb-a');
      expect(ovSelectors).not.toContain('#td-ellipsis');
      expect(ovSelectors.some((s) => s.includes('excali'))).toBe(false);
      expect(ovSelectors).toContain('#td-hardclip');
      expect(
        analysis.findings.some((f) => f.rule === 'field-text-optical-drift' && f.subject.selector === '#half-field'),
      ).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('C13 live: emits non-fatal authRedirectWarning when scanUrls redirects to /user/login', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/flow/app') {
        res.writeHead(302, { Location: '/user/login?redirect=%2Fflow%2Fapp' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><main><h1>Sign in</h1><button>Login</button></main></body></html>');
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind redirect test server');
    const targetUrl = `http://127.0.0.1:${addr.port}/flow/app`;
    try {
      const { results } = await scanUrls({
        urls: [targetUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: false,
        waitAfterLoadMs: 0,
        waitForReady: (p) => p.waitForLoadState('load'),
        analyzerOptions: { lang: 'en' },
      });
      expect(results).toHaveLength(1);
      expect(results[0].error).toBeUndefined();
      expect(results[0].redirectedFrom).toBe(targetUrl);
      expect(results[0].authRedirectWarning).toContain('Auth/login redirect detected');

      const summary = buildCliSummaryJson(results, { lang: 'en' });
      expect(summary.allFailed).toBe(false);
      expect(summary.totalErrors).toBe(0);
      expect(summary.views[0].redirectedFrom).toBe(targetUrl);
      expect(summary.views[0].authRedirectWarning).toContain('Auth/login redirect detected');
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('Codex #1, #2a/b/c, #3, #4a/b/c, #6c, #7a/b, #8b: real Chromium counterexample regressions', async () => {
    const p1 = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p1.setContent(`<!doctype html><style>
        body, button { margin: 0; border: 0; padding: 0; }
        h2 { margin: 16px; }
        #full { position: fixed; left: 40px; top: 744px; width: 12px; height: 12px; background: #111; }
        #clipped { position: fixed; left: 30px; top: 757px; width: 32px; height: 32px; background: #2563eb; }
      </style>${'<h2>Heading</h2>'.repeat(6)}<button id="full"></button><button id="clipped"></button>`);
      const ex1 = decodeDomExtractResult(
        await p1.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(ex1.webTargets).toBeDefined();
      expect(ex1.webTargets!.map((t) => t.selector)).toEqual(['#full', '#clipped']);
      const res1 = analyzeAtomsAndOptical({ ...ex1, platform: 'web', analyzerOptions: { guidelines: 'web-wcag' } });
      expect(res1.guidelines).toBeDefined();
      expect(res1.guidelines!.state).toBe('measured');
      expect(res1.guidelines!.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined))).toEqual(['#full']);
    } finally {
      await p1.close();
    }

    const p2 = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    try {
      await p2.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        body { padding: 16px; background: #fff; color: #111; }
        #outer-130 { width: 130px; overflow: hidden; margin-bottom: 12px; border: 1px solid #cbd5e1; }
        #inner-320 { display: block; width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #indent-260 { width: 260px; overflow: hidden; text-indent: 105px; white-space: nowrap; margin-bottom: 12px; border: 1px solid #cbd5e1; }
        #clip-parent { position: relative; display: inline-flex; align-items: center; width: 120px; height: 36px; overflow: hidden; background: transparent; border: 0; margin-bottom: 12px; }
        #clip-icon { position: absolute; right: -11px; top: 0; width: 36px; height: 36px; border: 0; background: transparent; padding: 2px; }
        #rel-box { position: relative; width: 360px; height: 80px; margin-bottom: 16px; border: 1px solid #e2e8f0; }
        #rel-sib { position: absolute; left: 20px; top: 12px; width: 120px; height: 36px; background: #2563eb; color: #fff; border: 0; border-radius: 6px; }
        #rel-abs { position: absolute; left: 104px; top: 8px; width: 160px; height: 56px; z-index: 100; background: #f8fafc; border: 1px solid #94a3b8; display: flex; align-items: center; justify-content: flex-start; padding: 0; }
        #rel-abs-btn { width: 120px; height: 36px; background: #1e293b; color: #fff; border: 0; }
        #wrap-host { display: flex; flex-wrap: wrap; position: relative; width: 300px; height: 48px; margin-bottom: 16px; }
        #abs-shell { position: absolute; left: 0; top: 0; width: 120px; height: 36px; }
        #abs-shell-btn { width: 100px; height: 32px; background: #e2e8f0; border: 1px solid #94a3b8; }
        aside { position: fixed; right: 16px; top: 16px; width: 220px; height: 300px; background: #f8fafc; border: 1px solid #e2e8f0; }
        #aside-flow { position: relative; left: 0; top: 6px; width: 110px; height: 36px; background: #1e293b; color: #fff; border: 0; }
        #aside-edit { position: absolute; left: 85px; top: 6px; width: 40px; height: 32px; background: #ef4444; color: #fff; border: 0; }
        #aside-edge { position: absolute; left: -12px; top: 140px; width: 24px; height: 24px; border-radius: 12px; background: #fff; border: 1px solid #cbd5e1; padding: 0; }
        #card-list { list-style: none; padding: 0; margin: 0; width: 380px; }
        #card-list li { margin: 0; padding: 0; }
        #card-list article { width: 380px; height: 56px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 12px; }
        #centered-mi { margin-top: 12px; width: 180px; height: 36px; text-align: center; padding-left: 48px; padding-right: 8px; background: #e2e8f0; border: 1px solid #94a3b8; border-radius: 6px; }
      </style>
      <div id="outer-130"><span id="inner-320">Hello world fits inside 320px</span><span>Second</span></div>
      <div id="indent-260">Indented paragraph text truncated by 260px box</div>
      <div id="clip-parent" role="button"><span>Parent</span><button id="clip-icon" aria-label="Expand"><svg width="32" height="32"><rect width="32" height="32" fill="#0f172a"/></svg></button></div>
      <div id="rel-box">
        <button id="rel-sib">Action</button>
        <div id="rel-abs"><button id="rel-abs-btn">Inside Abs</button></div>
      </div>
      <div id="wrap-host"><div id="abs-shell"><button id="abs-shell-btn">Shell</button></div></div>
      <ul id="card-list">
        <li style="margin-bottom:12px"><article id="c1">Card 1</article></li>
        <li style="margin-bottom:12px"><article id="c2">Card 2</article></li>
        <li style="margin-bottom:28px"><article id="c3">Card 3</article></li>
        <li style="margin-bottom:12px"><article id="c4">Card 4</article></li>
        <li><article id="c5">Card 5</article></li>
      </ul>
      <button id="centered-mi" role="menuitem">Centered</button>
      <aside>
        <button id="aside-flow">Primary Nav</button>
        <button id="aside-edit">Edit</button>
        <button id="aside-edge" aria-label="Collapse"><svg width="12" height="12"><path d="M8 2L4 6l4 4" stroke="#334155" fill="none"/></svg></button>
      </aside>`);

      const ex2 = decodeDomExtractResult(
        await p2.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const res2 = analyzeAtomsAndOptical({
        atoms: ex2.atoms,
        viewport: ex2.viewport,
        pageMeta: ex2.pageMeta,
        opticalOcclusions: ex2.opticalOcclusions,
        decodedScreenshot: decodePng(await p2.screenshot()),
        scaleFactor: 2,
      });

      const ovSelectors = res2.findings.filter((f) => f.rule === 'content-clipped-or-overflow').map((f) => f.subject.selector);
      expect(ovSelectors).toContain('#outer-130');
      expect(ovSelectors).toContain('#indent-260');
      expect(ovSelectors).toContain('#clip-icon');

      const asideEdit = ex2.atoms.find((a) => a.selector === '#aside-edit')!;
      const asideEdge = ex2.atoms.find((a) => a.selector === '#aside-edge')!;
      expect(asideEdit.isFloatingTool).toBeUndefined();
      expect(asideEdit.isEdgeHandle).toBeUndefined();
      expect(asideEdge.isEdgeHandle).toBe(true);
      expect(
        res2.findings.some(
          (f) => f.rule === 'element-overlap' && [f.subject.selector, f.anchor.selector].includes('#aside-edit') && [f.subject.selector, f.anchor.selector].includes('#aside-flow'),
        ),
      ).toBe(true);

      const relAbsBtn = ex2.atoms.find((a) => a.selector === '#rel-abs-btn');
      expect(relAbsBtn).toBeDefined();
      expect(relAbsBtn!.fixedOverlayGroupId).toBeUndefined();
      expect(res2.findings.some((f) => f.rule === 'element-overlap' && [f.subject.selector, f.anchor.selector].includes('#rel-sib'))).toBe(true);
      expect(res2.findings.some((f) => f.rule === 'sibling-gap-inconsistent')).toBe(true);

      const absShellBtn = ex2.atoms.find((a) => a.selector === '#abs-shell-btn')!;
      expect(absShellBtn.wrapAxis).toBeUndefined();
      expect(res2.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.selector === '#centered-mi')).toBe(true);
    } finally {
      await p2.close();
    }

    const p6 = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await p6.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; } body { background: #fff; }
        .t-icon { position: absolute; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        #plus-1 { left: 20px; top: 20px; width: 48px; height: 48px; } #plus-2 { left: 25px; top: 20px; width: 48px; height: 48px; }
        #solid-1 { left: 20px; top: 120px; width: 40px; height: 40px; } #solid-2 { left: 54px; top: 120px; width: 40px; height: 40px; }
        #tldraw-bar { position: absolute; left: 20px; top: 220px; width: 120px; height: 44px; background: #edf0f2; }
        #td-1 { left: 22px; top: 222px; width: 40px; height: 40px; } #td-2 { left: 58px; top: 222px; width: 40px; height: 40px; }
      </style>
      <button id="plus-1" class="t-icon" aria-label="Add A"><svg width="12" height="12"><path d="M6 0v12M0 6h12" stroke="#111" stroke-width="1"/></svg></button>
      <button id="plus-2" class="t-icon" aria-label="Add B"><svg width="12" height="12"><path d="M6 0v12M0 6h12" stroke="#111" stroke-width="1"/></svg></button>
      <button id="solid-1" class="t-icon" aria-label="Solid A"><svg width="38" height="38"><rect width="38" height="38" fill="#0f172a"/></svg></button>
      <button id="solid-2" class="t-icon" aria-label="Solid B"><svg width="38" height="38"><rect width="38" height="38" fill="#0f172a"/></svg></button>
      <div id="tldraw-bar"></div>
      <button id="td-1" class="t-icon" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="td-2" class="t-icon" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>`);
      const ex6 = decodeDomExtractResult(
        await p6.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const res6 = analyzeAtomsAndOptical({
        atoms: ex6.atoms,
        viewport: ex6.viewport,
        pageMeta: ex6.pageMeta,
        opticalOcclusions: ex6.opticalOcclusions,
        decodedScreenshot: decodePng(await p6.screenshot()),
        scaleFactor: 2,
      });
      const ovPairs = res6.findings.filter((f) => f.rule === 'element-overlap').map((f) => [f.anchor.selector, f.subject.selector].sort().join('+'));
      expect(ovPairs).toContain('#plus-1+#plus-2');
      expect(ovPairs).toContain('#solid-1+#solid-2');
      expect(ovPairs).not.toContain('#td-1+#td-2');
    } finally {
      await p6.close();
    }

    const p4a = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p4a.setContent(`<!doctype html><style>
        body { margin: 0; } #bg-btn { margin: 40px; width: 120px; height: 36px; }
        #scrim { position: fixed; inset: 0; background: rgba(0,0,0,0.45); z-index: 40; }
        #wrapper { position: fixed; inset: 0; background: transparent; z-index: 50; }
        #modal-br { position: fixed; right: 16px; bottom: 16px; width: 350px; height: 120px; background: #fff; border-radius: 8px; padding: 16px; }
      </style>
      <main><button id="bg-btn">Background</button></main><div id="scrim"></div>
      <div id="wrapper"><div id="modal-br" role="dialog" aria-modal="true"><button id="modal-ok">Confirm</button></div></div>`);
      const ex4a = decodeDomExtractResult(
        await p4a.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ex4a.atoms.some((a) => a.selector === '#modal-ok')).toBe(true);
      expect(ex4a.atoms.some((a) => a.selector === '#bg-btn')).toBe(false);
    } finally {
      await p4a.close();
    }

    const p4b = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p4b.setContent(`<!doctype html><style>
        body { margin: 0; } #main-cta { margin: 40px; width: 140px; height: 36px; }
        #corner-banner { position: fixed; right: 16px; bottom: 16px; width: 280px; height: 510px; background: #fff; border: 1px solid #cbd5e1; z-index: 40; }
      </style>
      <main><button id="main-cta">Main CTA</button></main>
      <div id="corner-banner" role="dialog" aria-modal="false"><button id="banner-ok">Got it</button></div>`);
      const ex4b = decodeDomExtractResult(
        await p4b.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ex4b.atoms.some((a) => a.selector === '#main-cta')).toBe(true);
    } finally {
      await p4b.close();
    }

    const p4c = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p4c.setContent(`<!doctype html><style>
        body { margin: 0; } #page-btn { margin: 40px; width: 140px; height: 36px; }
        dialog { width: 320px; height: 180px; padding: 20px; }
      </style>
      <main><button id="page-btn">Behind Modal</button></main>
      <dialog id="native-dlg"><button id="dlg-btn">Inside Native Dialog</button></dialog>
      <script>document.getElementById('native-dlg').showModal();</script>`);
      const ex4c = decodeDomExtractResult(
        await p4c.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ex4c.atoms.some((a) => a.selector === '#dlg-btn')).toBe(true);
      expect(ex4c.atoms.some((a) => a.selector === '#page-btn')).toBe(false);
    } finally {
      await p4c.close();
    }
  });
});
