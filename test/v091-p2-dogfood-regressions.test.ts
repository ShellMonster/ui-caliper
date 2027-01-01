import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { extractActionBarsFromContainer } from '../src/adapters/web/extractor/page/standards/action-bars.js';
import { waitAnimationFramesInBrowser } from '../src/adapters/web/readiness/page/frames.js';
import { analyzeOpenPage, scanUrls } from '../src/adapters/web/browser.js';
import { runResponsiveSweep } from '../src/adapters/web/dynamic/sweep.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { formatOverlayFindingBadge } from '../src/core/rails/overlay-dto.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';
import type { OverlayDto } from '../src/core/types/l0/overlay.js';

let server: Server;
let baseUrl = '';

const CJK_CONTRAST_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; background: #ffffff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", sans-serif; }
    .row { display: flex; gap: 24px; align-items: center; margin-bottom: 24px; }
    .cjk-pass {
      height: 24px; padding: 0 8px; border: none; background: #ffffff;
      color: #cf1322; font-size: 12px; font-weight: 400; line-height: 24px;
    }
    .cjk-low-gray {
      height: 24px; padding: 0 8px; border: none; background: #ffffff;
      color: #999999; font-size: 12px; font-weight: 400; line-height: 24px;
    }
    .cjk-red-on-red {
      height: 24px; padding: 0 8px; border: none; background: #b91c1c;
      color: #cf1322; font-size: 12px; font-weight: 400; line-height: 24px;
    }
    .cjk-centered-gradient {
      width: 100px; height: 24px; padding: 0 8px; border: none;
      background: linear-gradient(#f99, #f99 80%, #fff) center / 60px 18px no-repeat #ffffff;
      color: #cf1322; font-size: 12px; font-weight: 400; line-height: 24px;
    }
    .cjk-w100 { font-weight: 100; }
    .cjk-split-opacity {
      height: 24px; padding: 0 8px; border: none; background: #ffffff;
      color: #cf1322; font-size: 12px; font-weight: 400; line-height: 24px;
    }
  </style>
</head>
<body>
  <div class="row">
    <button id="cjk-pass" class="cjk-pass"><span>删除规则</span></button>
    <button id="cjk-pass-save-400" class="cjk-pass">保存</button>
    <button id="cjk-pass-save-100" class="cjk-pass cjk-w100">保存</button>
    <button id="cjk-pass-123-400" class="cjk-pass">一二三</button>
    <button id="cjk-pass-query-100" class="cjk-pass cjk-w100">查询</button>
  </div>
  <div class="row">
    <button id="cjk-low-gray" class="cjk-low-gray"><span>删除规则</span></button>
    <button id="cjk-red-on-red" class="cjk-red-on-red"><span>删除规则</span></button>
    <button id="cjk-split-opacity" class="cjk-split-opacity"><span>删</span><span style="opacity:0.45">除规则测试</span></button>
  </div>
  <div class="row">
    <button id="cjk-centered-gradient" class="cjk-centered-gradient"><span>删除规则</span></button>
    <button id="cjk-grad-save-400" class="cjk-centered-gradient">保存</button>
    <button id="cjk-grad-save-100" class="cjk-centered-gradient cjk-w100">保存</button>
    <button id="cjk-grad-123-400" class="cjk-centered-gradient">一二三</button>
    <button id="cjk-grad-123-100" class="cjk-centered-gradient cjk-w100">一二三</button>
    <button id="cjk-grad-query-400" class="cjk-centered-gradient">查询</button>
    <button id="cjk-grad-query-100" class="cjk-centered-gradient cjk-w100">查询</button>
  </div>
</body>
</html>`;

const TEXTBOX_WHITESPACE_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#ffffff;">
  <div id="huge-tb" role="textbox" style="width:200px;height:36px;border:1px solid #cbd5e1;padding:6px 8px;font-size:12px;color:#cf1322;background:#ffffff;overflow:hidden;">测试</div>
  <script>
    const tb = document.getElementById('huge-tb');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 10000; i++) {
      const s = document.createElement('span');
      s.textContent = ' ';
      frag.appendChild(s);
    }
    tb.appendChild(frag);
    window.__tbTextWalkerSteps = 0;
    const origCreate = Document.prototype.createTreeWalker;
    Document.prototype.createTreeWalker = function(root, whatToShow, filter) {
      const tw = origCreate.call(this, root, whatToShow, filter);
      if (root === tb && whatToShow === NodeFilter.SHOW_TEXT) {
        const origNext = tw.nextNode.bind(tw);
        tw.nextNode = function() {
          window.__tbTextWalkerSteps++;
          return origNext();
        };
      }
      return tw;
    };
  </script>
</body>
</html>`;

const CJK_HTML_OPACITY_HTML = `<!doctype html>
<html style="opacity: 0.45">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; background: #ffffff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    .cjk-btn { height: 24px; padding: 0 8px; border: none; background: #ffffff; color: #cf1322; font-size: 12px; font-weight: 400; line-height: 24px; }
  </style>
</head>
<body>
  <button id="cjk-html-dim" class="cjk-btn"><span>删除规则</span></button>
</body>
</html>`;

const FLEX_WRAP_TOOLBAR_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #ffffff; font-family: system-ui, sans-serif; }
    .toolbar {
      width: 780px; display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center;
      padding: 16px; border: 1px solid #e5e7eb; border-radius: 8px;
    }
    .item-wrap { display: inline-flex; align-items: center; }
    .f-110 { width: 110px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 0 8px; }
    .f-140 { width: 140px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 0 8px; }
    .f-160 { width: 160px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 0 8px; }
    .f-200 { width: 200px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 0 8px; }
    .btn-pair { display: inline-flex; gap: 8px; }
    .btn {
      width: 64px; height: 32px; border: 1px solid #d1d5db; border-radius: 4px;
      background: #fff; color: #111827; font-size: 13px;
    }
    .btn-primary { background: #1d4ed8; color: #fff; border-color: #1d4ed8; }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="item-wrap"><input class="f-110" value="Row1-A" /></div>
    <div class="item-wrap"><input class="f-140" value="Row1-B" /></div>
    <div class="item-wrap"><input class="f-140" value="Row1-C" /></div>
    <div class="item-wrap"><input class="f-140" value="Row1-D" /></div>
    <div class="item-wrap"><input class="f-140" value="Row2-A" /></div>
    <div class="item-wrap"><input class="f-140" value="Row2-B" /></div>
    <div class="item-wrap"><select id="row2-select" class="f-140"><option>Channel</option></select></div>
    <div class="item-wrap"><input class="f-140" value="Row2-D" /></div>
    <div class="item-wrap"><input class="f-160" value="Row2-E" /></div>
    <div class="item-wrap"><input class="f-140" value="Row3-A" /></div>
    <div class="item-wrap"><input class="f-140" value="Row3-B" /></div>
    <div class="item-wrap"><input class="f-140" value="Row3-C" /></div>
    <div class="item-wrap"><input class="f-140" value="Row3-D" /></div>
    <div class="item-wrap"><input class="f-200" value="Owner" /></div>
    <div class="btn-pair">
      <button id="query-btn" class="btn btn-primary">Query</button>
      <button id="reset-btn" class="btn">Reset</button>
    </div>
  </div>
</body>
</html>`;

const VERTICAL_FORM_DRIFT_TP_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; background: #fff; font-family: system-ui, sans-serif; }
    .form-box { width: 400px; padding: 20px; border: 1px solid #e5e7eb; }
    .row { margin-bottom: 12px; }
    .field { width: 220px; height: 34px; border: 1px solid #cbd5e1; padding: 0 8px; }
    .submit-drift { margin-left: 8px; width: 100px; height: 34px; background: #1d4ed8; color: #fff; border: none; }
  </style>
</head>
<body>
  <form class="form-box">
    <div class="row"><input id="v1" class="field" value="One" /></div>
    <div class="row"><input id="v2" class="field" value="Two" /></div>
    <div class="row"><button id="v-submit" class="submit-drift">Submit</button></div>
  </form>
</body>
</html>`;

const GRID_FORM_DRIFT_TP_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px; background: #fff; font-family: system-ui, sans-serif; }
    .grid-form {
      display: grid; grid-template-columns: 160px 200px; gap: 10px 16px;
      width: 420px; padding: 20px; border: 1px solid #e5e7eb;
    }
    .g-field { width: 100%; height: 32px; border: 1px solid #cbd5e1; padding: 0 8px; }
    .g-submit {
      width: 100px; height: 32px; margin-left: 8px;
      background: #1d4ed8; color: #fff; border: none; border-radius: 4px;
    }
  </style>
</head>
<body>
  <form class="grid-form">
    <input id="g-r1-c1" class="g-field" value="R1C1" />
    <input id="g-r1-c2" class="g-field" value="R1C2" />
    <input id="g-r2-c1" class="g-field" value="R2C1" />
    <input id="g-r2-c2" class="g-field" value="R2C2" />
    <input id="g-r3-c1" class="g-field" value="R3C1" />
    <input id="g-r3-c2" class="g-field" value="R3C2" />
    <button id="g-submit" type="submit" class="g-submit">Submit</button>
  </form>
</body>
</html>`;

const SWEEP_TRANSITION_CLEAN_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; }
    .layout { position: relative; width: 100%; min-height: 600px; }
    .sidebar {
      position: fixed; top: 0; left: 0; width: 240px; height: 600px;
      background: #0f172a; color: #fff; padding: 16px;
      transition: width 200ms linear;
    }
    .sidebar-btn {
      display: block; width: 100%; height: 36px; margin-bottom: 12px;
      background: #1e293b; color: #fff; border: 1px solid #334155;
    }
    .content {
      margin-left: 260px; padding: 24px;
    }
    .content-btn {
      height: 36px; width: 140px; background: #1d4ed8; color: #fff; border: none;
    }
    @media (max-width: 1100px) {
      /* Content snaps immediately to left: 100px while sidebar transitions 240px -> 80px over 200ms!
         Mid-transition (~50ms), sidebar is still ~190px wide and overlaps content at x=100!
         Once the 200ms transition settles, sidebar is 80px and content at 100px has 0 overlap. */
      .sidebar { width: 80px; }
      .content { margin-left: 100px; }
    }
  </style>
</head>
<body>
  <div class="layout">
    <aside class="sidebar">
      <button class="sidebar-btn">Nav 1</button>
      <button class="sidebar-btn">Nav 2</button>
    </aside>
    <main class="content">
      <button id="main-cta" class="content-btn">Create Order</button>
    </main>
  </div>
</body>
</html>`;

const SWEEP_STATIC_FRACTURE_TP_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font-family: system-ui, sans-serif; }
    .bar { position: relative; height: 60px; }
    .b1 { position: absolute; left: 20px; top: 10px; width: 140px; height: 36px; background: #1d4ed8; color: #fff; border: none; }
    .b2 { position: absolute; left: 200px; top: 10px; width: 140px; height: 36px; background: #0f766e; color: #fff; border: none; }
    @media (max-width: 1100px) and (min-width: 900px) {
      .b2 { left: 80px; }
    }
  </style>
</head>
<body>
  <div class="bar">
    <button id="s1" class="b1">Alpha</button>
    <button id="s2" class="b2">Beta</button>
  </div>
</body>
</html>`;

const TABPANEL_DRAWER_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: #f3f4f6; }
    .drawer {
      position: fixed; top: 0; right: 0; width: 640px; height: 900px;
      background: #fff; display: flex; flex-direction: column;
    }
    .drawer-body { flex: 1; overflow-y: auto; padding: 24px; }
    .field { width: 260px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 0 8px; }
    .drawer-footer {
      height: 52px; padding: 10px 24px; border-top: 1px solid #e5e7eb;
      display: flex; justify-content: flex-end; gap: 12px;
    }
    .btn { height: 32px; padding: 0 16px; border: 1px solid #d1d5db; border-radius: 4px; background: #fff; }
    .btn-primary { background: #1d4ed8; color: #fff; border-color: #1d4ed8; }
  </style>
</head>
<body>
  <div role="dialog" aria-label="Edit Association" class="drawer">
    <div class="drawer-body">
      <div class="summary-block">
        <input disabled class="field" value="ID-901" />
        <input disabled class="field" value="Media-A" />
      </div>
      <div class="w1"><div class="w2"><div class="w3"><div class="w4">
        <form id="tab-form">
          <div class="w5"><div class="w6"><div class="w7"><div class="w8">
            <div role="tablist"><button type="button" role="tab" aria-selected="true">Basic</button></div>
            <div class="w9"><div class="w10">
              <div role="tabpanel">
                <div class="w11"><div class="w12"><div class="w13"><div class="w14"><div class="w15">
                  <div class="w16"><div class="w17"><div class="w18">
                    <input id="deep-edit-1" class="field" value="Slot Name" />
                    <input id="deep-edit-2" class="field" value="Slot Code" />
                  </div></div></div>
                </div></div></div></div></div>
              </div>
            </div></div>
          </div></div></div></div>
        </form>
      </div></div></div></div>
    </div>
    <div class="drawer-footer">
      <button type="button" class="btn">Cancel</button>
      <button type="button" class="btn btn-primary">Save</button>
    </div>
  </div>
</body>
</html>`;

const SWITCH_LABEL_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px; background: #fff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    .form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 24px; }
    .lbl-wrap {
      width: 96px; font-size: 14px; line-height: 22px; text-align: right; color: #111827;
    }
    .lbl-single {
      width: 140px; height: 32px; line-height: 32px; font-size: 14px; text-align: right; color: #111827;
    }
    .ctrl-wrap { height: 32px; display: flex; align-items: center; }
    .sw {
      width: 44px; height: 22px; border-radius: 11px; border: none;
      background: #1677ff; position: relative; padding: 0;
    }
  </style>
</head>
<body>
  <form>
    <div class="form-row">
      <label for="sw-bad" class="lbl-wrap">展示优化开启状态：</label>
      <div class="ctrl-wrap">
        <button id="sw-bad" type="button" role="switch" aria-checked="true" class="sw"></button>
      </div>
    </div>
    <div class="form-row">
      <label for="sw-good" class="lbl-single">启用状态：</label>
      <div class="ctrl-wrap">
        <button id="sw-good" type="button" role="switch" aria-checked="true" class="sw"></button>
      </div>
    </div>
  </form>
</body>
</html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const routes: Record<string, string> = {
      '/cjk-contrast': CJK_CONTRAST_HTML,
      '/cjk-html-opacity': CJK_HTML_OPACITY_HTML,
      '/textbox-whitespace': TEXTBOX_WHITESPACE_HTML,
      '/flex-wrap-toolbar': FLEX_WRAP_TOOLBAR_HTML,
      '/vertical-form-tp': VERTICAL_FORM_DRIFT_TP_HTML,
      '/grid-form-tp': GRID_FORM_DRIFT_TP_HTML,
      '/sweep-transition-clean': SWEEP_TRANSITION_CLEAN_HTML,
      '/sweep-static-tp': SWEEP_STATIC_FRACTURE_TP_HTML,
      '/tabpanel-drawer': TABPANEL_DRAWER_HTML,
      '/switch-label': SWITCH_LABEL_HTML,
    };
    const html = routes[path];
    if (html) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('v0.9.1 P2 dogfood root-cause fixes', () => {
  it('P2-1: avoids 12px thin-stroke CJK AA contrast FP while firing on genuine low-contrast CJK pairs', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/cjk-contrast`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 600 }],
      captureScreenshots: 'never',
    });
    const findings = res.results[0].analysis.findings.filter((f) => f.rule === 'low-contrast-text');
    const selectors = findings.map((f) => f.subject.selector);
    for (const passSel of [
      '#cjk-pass',
      '#cjk-pass-save-400',
      '#cjk-pass-save-100',
      '#cjk-pass-123-400',
      '#cjk-pass-query-100',
    ]) {
      expect(selectors).not.toContain(passSel);
    }
    for (const failSel of [
      '#cjk-low-gray',
      '#cjk-red-on-red',
      '#cjk-split-opacity',
      '#cjk-centered-gradient',
      '#cjk-grad-save-400',
      '#cjk-grad-save-100',
      '#cjk-grad-123-400',
      '#cjk-grad-123-100',
      '#cjk-grad-query-400',
      '#cjk-grad-query-100',
    ]) {
      expect(selectors).toContain(failSel);
    }

    // <html style="opacity: 0.45"> must also fail-closed (never bypassed by CJK AA guard)!
    const htmlDimRes = await scanUrls({
      urls: [`${baseUrl}/cjk-html-opacity`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 600 }],
      captureScreenshots: 'never',
    });
    const htmlDimFindings = htmlDimRes.results[0].analysis.findings.filter(
      (f) => f.rule === 'low-contrast-text',
    );
    expect(htmlDimFindings.map((f) => f.subject.selector)).toContain('#cjk-html-dim');
  }, 60_000);

  it('P2-2A: suppresses flex-wrap cross-row heterogeneous button-vs-select X-rail FP while preserving vertical and CSS Grid form X-rail drift TP', async () => {
    const fpRes = await scanUrls({
      urls: [`${baseUrl}/flex-wrap-toolbar`],
      viewports: [{ id: 'compact', label: 'Compact', width: 1024, height: 768 }],
      captureScreenshots: 'never',
    });
    const resetDrifts = fpRes.results[0].analysis.findings.filter(
      (f) => f.rule === 'x-rail-left-drift' && f.subject.selector === '#reset-btn',
    );
    expect(resetDrifts).toEqual([]);

    const tpRes = await scanUrls({
      urls: [`${baseUrl}/vertical-form-tp`],
      viewports: [{ id: 'compact', label: 'Compact', width: 1024, height: 768 }],
      captureScreenshots: 'never',
    });
    const formDrifts = tpRes.results[0].analysis.findings.filter(
      (f) => f.rule === 'x-rail-left-drift' && f.subject.selector === '#v-submit',
    );
    expect(formDrifts.length).toBeGreaterThanOrEqual(1);

    // CSS Grid form (160px / 200px columns, row-4 100px Submit button margin-left: 8px) MUST NOT be exempted!
    const gridTpRes = await scanUrls({
      urls: [`${baseUrl}/grid-form-tp`],
      viewports: [{ id: 'compact', label: 'Compact', width: 1024, height: 768 }],
      captureScreenshots: 'never',
    });
    const gridDrifts = gridTpRes.results[0].analysis.findings.filter(
      (f) => f.rule === 'x-rail-left-drift' && f.subject.selector === '#g-submit',
    );
    expect(gridDrifts.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('P2-2B: waits for short CSS layout transitions during responsive-sweep while still catching genuine static 1024px fractures', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();

      await page.goto(`${baseUrl}/sweep-transition-clean`, { waitUntil: 'domcontentloaded' });
      const cleanSweep = await runResponsiveSweep(page, {
        baseWidths: [1200, 1024, 768],
        height: 900,
      });
      expect(cleanSweep.analysis.fractures).toEqual([]);

      await page.goto(`${baseUrl}/sweep-static-tp`, { waitUntil: 'domcontentloaded' });
      const tpSweep = await runResponsiveSweep(page, {
        baseWidths: [1200, 1024, 768],
        height: 900,
      });
      expect(tpSweep.analysis.fractures.length).toBeGreaterThanOrEqual(1);
      await ctx.close();
    } finally {
      await browser.close();
    }
  }, 60_000);

  it('P2-3A: classifies deeply nested TabPanel form drawer with preceding disabled summary fields as drawer-form', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/tabpanel-drawer`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1440, height: 900 }],
      coverageMode: 'enhanced',
      captureScreenshots: 'never',
      analyzerOptions: { advisories: 'craft' },
    });
    const obs = res.results[0].consistencyObservations ?? [];
    expect(obs.length).toBeGreaterThanOrEqual(1);
    const drawerObs = obs.find((o) => o.observationKind !== 'typography');
    expect(drawerObs).toBeDefined();
    expect(drawerObs!.archetype).toBe('drawer-form');
    expect(drawerObs!.logicalSlot).toBe('footer-end');
  }, 60_000);

  it('P2-3B: catches 2-line wrapped label beside 22px [role="switch"] while keeping single-line aligned Switch label at 0 FP', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/switch-label`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 600 }],
      captureScreenshots: 'never',
    });
    const misalign = res.results[0].analysis.findings.filter(
      (f) => f.rule === 'form-label-control-misalign',
    );
    expect(misalign.some((f) => f.anchor.selector === '#sw-bad')).toBe(true);
    expect(misalign.some((f) => f.anchor.selector === '#sw-good')).toBe(false);
  }, 60_000);

  it('P2-3C: formats vertical form-label-control-misalign badge as dy:+6px and renders all redline badges in a dedicated topmost pass', () => {
    const atom: VisualAtom = {
      id: 'A-1',
      kind: 'control',
      subKind: 'label',
      tag: 'label',
      label: 'label "Field"',
      selector: '#lbl',
      regionId: 'r1',
      ancestorAtomIds: [],
      rect: makeBoxRect(40, 100, 140, 144),
    };
    const field: VisualAtom = {
      id: 'A-2',
      kind: 'control',
      subKind: 'field',
      tag: 'input',
      label: 'input "Field"',
      selector: '#fld',
      regionId: 'r1',
      ancestorAtomIds: [],
      rect: makeBoxRect(150, 100, 350, 132),
    };
    const formFinding: LayoutFinding = {
      id: 'F-1',
      rule: 'form-label-control-misalign',
      axis: 'y',
      severity: 'error',
      subject: atom,
      anchor: field,
      deltaPx: 6,
      crossRegion: false,
      message: 'Misaligned',
      spacingMetrics: {
        kind: 'gap',
        direction: 'vertical',
        measuredPx: 6,
        expectedPx: 0,
        highlightRect: atom.rect,
        unit: 'px',
      },
    };
    expect(formatOverlayFindingBadge(formFinding, 'px')).toBe('F-1 dy:+6px');

    // Verify topmost badge pass: finding 2's blue anchor box edge crosses directly through finding 1's badge!
    const width = 320;
    const height = 220;
    const blank: PixelImage = {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4).fill(255),
    };
    const dto: OverlayDto = {
      unit: 'px',
      hudTitle: 'UI Caliper',
      metrics: {
        gridScore: 80,
        strongXRails: 1,
        strongYRails: 1,
        findingCount: 2,
        totalAtoms: 4,
      },
      xRails: [],
      yRails: [],
      findings: [
        {
          id: 'F-1',
          rule: 'element-overlap',
          axis: 'spacing',
          severity: 'error',
          deltaPx: 10,
          badgeText: 'F-1 overlap (+10px)',
          anchorRect: makeBoxRect(40, 100, 120, 140),
          subjectRect: makeBoxRect(60, 100, 160, 140),
          spacingMetrics: {
            kind: 'overlap',
            measuredPx: 400,
            expectedPx: 0,
            highlightRect: makeBoxRect(60, 100, 120, 140),
            unit: 'px',
          },
        },
        {
          id: 'F-2',
          rule: 'element-overlap',
          axis: 'spacing',
          severity: 'error',
          deltaPx: 12,
          badgeText: 'F-2 overlap (+12px)',
          // Anchor box top edge at y=86 cuts straight through F-1's badge (placed above y=100, around y=83..96)!
          anchorRect: makeBoxRect(20, 86, 260, 160),
          subjectRect: makeBoxRect(180, 120, 250, 155),
          spacingMetrics: {
            kind: 'overlap',
            measuredPx: 400,
            expectedPx: 0,
            highlightRect: makeBoxRect(180, 120, 250, 155),
            unit: 'px',
          },
        },
      ],
    };

    const painted = drawRedlineOnPixelImage(blank, dto, {
      scaleFactor: 1,
      showGlobalRails: false,
      showHud: false,
    });
    // Scan the row y=86 across F-1's badge X range (x=60..140): must contain ONLY red badge fill (220,38,38)
    // or pure white glyph text (255,255,255) — ZERO blue anchor stroke pixels (37,99,235)!
    let redOrWhiteCount = 0;
    let blueStrokeCount = 0;
    for (let x = 62; x <= 140; x++) {
      const idx = (86 * width + x) * 4;
      const r = painted.data[idx];
      const g = painted.data[idx + 1];
      const b = painted.data[idx + 2];
      if ((r === 220 && g === 38 && b === 38) || (r === 255 && g === 255 && b === 255)) {
        redOrWhiteCount++;
      }
      if (b > r + 40) {
        blueStrokeCount++;
      }
    }
    expect(redOrWhiteCount).toBeGreaterThan(60);
    expect(blueStrokeCount).toBe(0);
  });

  it('bounds action-bars multi-scroll-container row clustering (1,400 buttons) and waitAnimationFramesInBrowser getAnimations() (10,000 infinite animations)', async () => {
    // 1. 1,400 same-height buttons in 1,400 distinct overflow-y:auto containers: O(N) grouping, not 979,300 O(N^2) checks
    const cRect = { left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
    const baseStyle = {
      display: 'block', visibility: 'visible', opacity: '1', direction: 'ltr',
      overflowX: 'visible', overflowY: 'visible', position: 'static',
      borderTopWidth: '0px', borderTopStyle: 'none', paddingLeft: '0px', paddingRight: '0px',
      backgroundColor: 'rgb(255, 255, 255)', backgroundImage: 'none', color: 'rgb(0, 0, 0)',
      fontWeight: '400',
    } as CSSStyleDeclaration;
    const scrollStyle = { ...baseStyle, overflowY: 'auto' } as CSSStyleDeclaration;
    const container = {
      tagName: 'DIV',
      getAttribute: () => 'dialog',
      hasAttribute: () => false,
      matches: () => false,
      contains: () => true,
      parentElement: null,
      getRootNode: () => ({}),
      ownerDocument: { defaultView: { innerWidth: 1280, innerHeight: 900 } },
    } as unknown as Element;
    const rects = new WeakMap<Element, DOMRect>();
    const styles = new WeakMap<Element, CSSStyleDeclaration>();
    rects.set(container, cRect);
    styles.set(container, baseStyle);

    const descendants: Element[] = [];
    for (let i = 0; i < 1400; i++) {
      const scroller = {
        tagName: 'DIV',
        parentElement: container,
        getRootNode: () => ({}),
        getAttribute: () => null,
        hasAttribute: () => false,
        matches: () => false,
      } as unknown as Element;
      const btn = {
        tagName: 'BUTTON',
        parentElement: scroller,
        getRootNode: () => ({}),
        textContent: `B${i}`,
        getAttribute: () => null,
        hasAttribute: () => false,
        matches: (sel: string) => sel.includes('button'),
        closest: () => null,
      } as unknown as Element;
      const bRect = { left: 20, top: 400, right: 100, bottom: 432, width: 80, height: 32, x: 20, y: 400, toJSON() { return this; } } as DOMRect;
      rects.set(scroller, cRect);
      styles.set(scroller, scrollStyle);
      rects.set(btn, bRect);
      styles.set(btn, baseStyle);
      descendants.push(btn);
    }
    const cache = {
      getRect: (el: Element) => rects.get(el) ?? cRect,
      getStyle: (el: Element) => styles.get(el) ?? baseStyle,
    };
    const t0 = performance.now();
    extractActionBarsFromContainer(container, 'drawer', descendants, cache, () => 'btn');
    expect(performance.now() - t0).toBeLessThan(250);

    // 2. 10,000 infinite animations: getAnimations() inspection strictly capped at <= 128!
    let inspectedCount = 0;
    const fakeAnims = Array.from({ length: 10_000 }, () => ({
      playState: 'running',
      effect: {
        getComputedTiming() {
          inspectedCount++;
          return { iterations: Number.POSITIVE_INFINITY, activeDuration: Number.POSITIVE_INFINITY, localTime: 10, endTime: Number.POSITIVE_INFINITY };
        },
      },
      finished: new Promise(() => {}),
    }));
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    try {
      (globalThis as unknown as { document: unknown }).document = { getAnimations: () => fakeAnims };
      (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
      await waitAnimationFramesInBrowser({ frames: 1, settleTransitionsMs: 200 });
      expect(inspectedCount).toBe(128);
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
      (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf;
    }

    // 3. 200x36 role="textbox" with "测试" + 10,000 <span> </span> whitespace nodes:
    //    resolveUniformOpaqueTextStyle TreeWalker.nextNode() strictly capped at <= 64 calls!
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/textbox-whitespace`, { waitUntil: 'domcontentloaded' });
      await analyzeOpenPage(page, { id: 'desk', label: 'Desk', width: 800, height: 600 }, {
        captureScreenshots: 'never',
      });
      const steps = await page.evaluate(
        () => (window as unknown as { __tbTextWalkerSteps: number }).__tbTextWalkerSteps,
      );
      expect(steps).toBeGreaterThan(0);
      expect(steps).toBeLessThanOrEqual(64);
      await ctx.close();
    } finally {
      await browser.close();
    }
  }, 60_000);
});
