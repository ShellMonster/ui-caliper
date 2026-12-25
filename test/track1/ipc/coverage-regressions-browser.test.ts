import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodePng } from '../../../src/core/png-codec.js';
import {
  evaluateGluedDoubleVButtons,
  runCoverage,
} from '../../../src/core/rules/coverage/run.js';
import { makeFrozenPageContext } from '../../support/step-b-fixtures.js';

describe('Track B1 — Review Regression Suite (IPC Chromium: Blockers #7–#12)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('Blocker #7: multi-frame unique IDs, depth-2 recursion, ancestor overflow clip, rotated ancestor skip & cross-realm li-card', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; font-family: sans-serif; }
        .clip-wrap { width: 50px; height: 80px; overflow: hidden; position: absolute; left: 20px; top: 320px; }
        .rot-wrap { transform: rotate(10deg); position: absolute; left: 600px; top: 20px; }
      </style>
      <button id="parent-btn">Parent</button>
      <h4 id="parent-h4">Parent Heading</h4>

      <!-- Depth 1 -> Depth 2 nested same-origin iframes -->
      <iframe id="f-depth1" width="400" height="220" srcdoc='<!doctype html><body style="margin:0">
        <a id="d1-link" href="#d1">Child Action</a>
        <h4 id="d1-h4">Child Heading</h4>
        <ul><li id="d1-card" style="width:140px;height:70px;border:1px solid #ccc;background:#fff">Card</li></ul>
        <iframe id="f-depth2" width="220" height="80"></iframe>
      </body>'></iframe>

      <!-- Clipped iframe: link at x=200 inside 50px overflow:hidden parent MUST be clipped out -->
      <div class="clip-wrap">
        <iframe id="f-clipped" width="300" height="80" srcdoc='<!doctype html><body style="margin:0">
          <a id="clipped-link" href="#clip" style="position:absolute;left:200px;top:10px">HiddenLink</a>
        </body>'></iframe>
      </div>

      <!-- Rotated ancestor container: iframe MUST be skipped as rotated-or-perspective -->
      <div class="rot-wrap">
        <iframe id="f-rotated" width="200" height="80" srcdoc='<!doctype html><body><a id="rot-link" href="#r">Rot</a></body>'></iframe>
      </div>`);

      await page.frameLocator('#f-depth1').locator('#d1-link').waitFor({ state: 'visible' });
      await page.evaluate(() => {
        const f1 = document.getElementById('f-depth1') as HTMLIFrameElement;
        const f2 = f1.contentDocument!.getElementById('f-depth2') as HTMLIFrameElement;
        f2.srcdoc = '<!doctype html><body style="margin:0"><a id="d2-link" href="#d2">Depth2</a></body>';
      });
      await page.frameLocator('#f-depth1').frameLocator('#f-depth2').locator('#d2-link').waitFor({ state: 'visible' });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      // decodeDomExtractResult enforces unique witness subject IDs AND unique recall IDs across all frames!
      const decoded = decodeDomExtractResult(raw);

      // Depth-1 and Depth-2 frame scopes both discovered with stable identity
      expect((decoded.scopes ?? []).some((s) => s.id === 'doc:0/frame:id-f-depth1')).toBe(true);
      expect(
        (decoded.scopes ?? []).some(
          (s) => s.parent === 'doc:0/frame:id-f-depth1' && s.kind === 'frame',
        ),
      ).toBe(true);

      // Parent + depth-1 + depth-2 actions all extracted with unique IDs
      const actions = (decoded.witnesses ?? []).filter((w) => w.kind === 'action');
      expect(actions.some((a) => a.subject.selector === '#parent-btn')).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#d1-link')).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#d2-link')).toBe(true);

      // Clipped link at x=200 inside 50px overflow:hidden parent MUST NOT be emitted
      expect(actions.some((a) => a.subject.selector === '#clipped-link')).toBe(false);

      // Rotated ancestor iframe skipped cleanly
      expect(
        (decoded.coverage?.frameSkips ?? []).some(
          (s) => s.selector === '#f-rotated' && s.reason === 'rotated-or-perspective',
        ),
      ).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#rot-link')).toBe(false);

      // Cross-realm <li> card in child iframe detected (proves cross-realm HTMLElement fix)
      expect(
        (decoded.coverage?.recallFacts ?? []).some(
          (r) => r.kind === 'li-card' && r.selector === '#d1-card',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('Blocker #8: single bounded walk reports truncated=true when DOM exceeds 4,000 nodes', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent('<!doctype html><div id="filler"></div><button id="after-4010">LateBtn</button>');
      await page.evaluate(() => {
        const host = document.getElementById('filler')!;
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 4010; i++) {
          frag.appendChild(document.createElement('i'));
        }
        host.appendChild(frag);
      });
      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      expect(decoded.budgets?.truncated).toBe(true);
      expect(decoded.budgets?.truncatedChannels).toContain('dom-walk');
    } finally {
      await page.close();
    }
  });

  it('Blocker #9: skips pointer-events:none text painted above img and filter:opacity(0.1) foregrounds', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; font-family: sans-serif; }
        .card { position: relative; width: 320px; height: 200px; margin: 20px; }
        .pe-none-tag { position: absolute; left: 16px; top: 16px; z-index: 2; pointer-events: none; color: #fff; font-size: 14px; }
        .opaque-box { position: relative; width: 320px; height: 180px; background: #1e293b; }
        .normal-tag { position: absolute; left: 16px; top: 16px; color: #111; font-size: 14px; }
        .filter-alpha-box { position: relative; width: 320px; height: 180px; background: #1e293b; filter: opacity(0.1); }
      </style>
      <article class="card">
        <span id="pe-none" class="pe-none-tag">Above</span>
        <div class="opaque-box"></div>
      </article>
      <article class="card">
        <span id="under-filter" class="normal-tag">VisibleThroughFilter</span>
        <div class="filter-alpha-box"></div>
      </article>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      expect((decoded.witnesses ?? []).filter((w) => w.kind === 'cover')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('Blocker #10: passes 5x5 dot near canvas edge and detects <strong>No Data</strong> empty state', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; background: #fff; font-family: sans-serif; }
        figure { display: inline-block; margin: 0 20px 0 0; }
        canvas { display: block; background: #fff; }
      </style>
      <figure id="edge-dot-chart">
        <canvas id="c-edge" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>
      <figure id="nodata-chart">
        <canvas id="c-nodata" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
        <div class="overlay"><strong>No Data</strong></div>
      </figure>
      <script>
        const ctx1 = document.getElementById('c-edge').getContext('2d');
        ctx1.fillStyle = '#ffffff';
        ctx1.fillRect(0, 0, 320, 160);
        ctx1.fillStyle = '#1677ff';
        ctx1.fillRect(4, 4, 5, 5);
        const ctx2 = document.getElementById('c-nodata').getContext('2d');
        ctx2.fillStyle = '#ffffff';
        ctx2.fillRect(0, 0, 320, 160);
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const plots = (decoded.witnesses ?? []).filter((w) => w.kind === 'plot');
      const noDataPlot = plots.find((p) => p.subject.selector === '#c-nodata');
      expect(noDataPlot?.empty).toBe('yes');

      const img = decodePng(await page.screenshot({ type: 'png' }));
      const out = runCoverage(
        makeFrozenPageContext({
          width: 1024,
          height: 600,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );
      expect(out.candidates.filter((c) => c.rule === 'empty-chart-canvas')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('Blocker #11: rejects clipped/hidden/invalid dates (2026-02-31) and invisible/whitespace sticky-column clips', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; font-family: Arial, sans-serif; font-size: 14px; }
        .clipped-date { width: 66px; height: 16px; line-height: 16px; overflow: hidden; }
        .hidden-date { width: 66px; opacity: 0; }
        .invalid-date { width: 66px; }
        .wrap { width: 320px; overflow-x: auto; margin-top: 20px; }
        table { border-collapse: separate; border-spacing: 0; width: 440px; table-layout: fixed; }
        th { height: 36px; text-align: left; white-space: nowrap; background: #fafafa; }
        .col-gap { width: 220px; }
        .col-sticky-inv { width: 130px; position: sticky; right: 0; background: #fff; opacity: 0; }
        .col-sticky-ws { width: 130px; position: sticky; right: 0; background: #fff; }
      </style>
      <div id="d-clipped" class="clipped-date">2026-10-31</div>
      <div id="d-opacity0" class="hidden-date">2026-10-31</div>
      <div id="d-feb31" class="invalid-date">2026-02-31</div>

      <!-- Invisible opacity:0 sticky column -->
      <div class="wrap">
        <table><thead><tr>
          <th style="width:150px">Name</th>
          <th style="width:160px">ThresholdHeaderTextLong</th>
          <th class="col-sticky-inv">Actions</th>
        </tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table>
      </div>

      <!-- Sticky edge passes only through 80px blank gap between A and B -->
      <div class="wrap">
        <table><thead><tr>
          <th style="width:120px">ID</th>
          <th class="col-gap"><span>A</span><span style="display:inline-block;width:90px"></span><span>B</span></th>
          <th class="col-sticky-ws">Actions</th>
        </tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table>
      </div>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      expect((decoded.witnesses ?? []).filter((w) => w.kind === 'break')).toHaveLength(0);
      expect((decoded.witnesses ?? []).filter((w) => w.kind === 'pin')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('Blocker #12: isolates side-drawer from base page, skips opacity:0 / fieldset[disabled] / [inert] & inline div prose links', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; }
        .base-glued { display: flex; gap: 0; margin: 20px; }
        .base-glued button { height: 32px; border-radius: 6px; padding: 0 12px; border: 1px solid #ccc; background: #fff; }
        .drawer-root { position: fixed; inset: 0; }
        .drawer-mask { position: absolute; inset: 0; background: rgba(0,0,0,0.4); }
        .drawer { position: fixed; right: 0; top: 0; width: 520px; height: 900px; background: #fff; padding: 24px; }
        .row { display: flex; gap: 0; margin-bottom: 12px; }
        .row button { height: 32px; border-radius: 6px; padding: 0 12px; border: 1px solid #ccc; background: #fff; }
      </style>
      <!-- Base page has glued buttons that MUST NOT leak when drawer is open -->
      <main>
        <div class="base-glued">
          <button id="base-a">BaseA</button>
          <button id="base-b">BaseB</button>
        </div>
      </main>
      <div class="drawer-root">
        <div class="drawer-mask"></div>
        <section id="active-drawer" class="drawer" role="dialog" aria-modal="true">
          <div class="row" style="opacity:0">
            <button id="inv-a">InvA</button><button id="inv-b">InvB</button>
          </div>
          <fieldset disabled>
            <div class="row"><button id="fs-a">FsA</button><button id="fs-b">FsB</button></div>
          </fieldset>
          <div inert class="row">
            <button id="inert-a">InertA</button><button id="inert-b">InertB</button>
          </div>
          <div>Read our complete <a id="div-prose" href="#docs">documentation</a> before saving.</div>
        </section>
      </div>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      expect(decoded.coverage?.modalScope.scopedToModal).toBe(true);
      expect(decoded.coverage?.modalScope.modalKind).toBe('side-drawer');

      // Base page glued buttons, opacity:0, fieldset[disabled], and [inert] buttons all excluded!
      expect(decoded.coverage?.buttonCorners ?? []).toHaveLength(0);
      expect(evaluateGluedDoubleVButtons(decoded.coverage?.buttonCorners ?? []).candidates).toHaveLength(0);

      // Inline prose <a> inside <div> excluded from actions
      const actions = (decoded.witnesses ?? []).filter((w) => w.kind === 'action');
      expect(actions.some((a) => a.subject.selector === '#div-prose')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('Round 2 #4 & #5: cross-frame adjacent buttons do not collide, clipped iframe date drops, CSS rotate:12deg & depth-3 frame skip, 33 hidden iframes & 10px break-all date survive decodeCoverage', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: Arial, sans-serif; font-size: 14px; }
        #parent-btn { position: absolute; left: 0; top: 0; width: 80px; height: 32px; border-radius: 6px; border: 1px solid #ccc; background: #fff; }
        #adj-frame { position: absolute; left: 80px; top: 0; width: 120px; height: 40px; border: 0; }
        .clip16 { position: absolute; left: 0; top: 60px; width: 100px; height: 16px; overflow: hidden; }
        #rot-css { position: absolute; left: 300px; top: 0; width: 140px; height: 60px; rotate: 12deg; }
        #break-all { position: absolute; left: 0; top: 100px; width: 10px; word-break: break-all; }
        #f-d1 { position: absolute; left: 500px; top: 0; width: 220px; height: 160px; }
      </style>
      <button id="parent-btn">Left</button>
      <iframe id="adj-frame" srcdoc='<!doctype html><body style="margin:0"><button id="child-btn" style="position:absolute;left:0;top:0;width:80px;height:32px;border-radius:6px;border:1px solid #ccc;background:#fff">Right</button></body>'></iframe>
      <div class="clip16">
        <iframe id="clip-date-frame" width="100" height="60" style="border:0" srcdoc='<!doctype html><body style="margin:0;font:14px/16px Arial"><div id="cf-date" style="width:66px">2026-10-31</div></body>'></iframe>
      </div>
      <iframe id="rot-css" srcdoc='<!doctype html><body><a id="rot-a" href="#x">Rot</a></body>'></iframe>
      <div id="break-all">2026-10-31</div>
      <iframe id="f-d1"></iframe>
      <div id="hidden-frames"></div>`);

      // Build depth-1 -> depth-2 -> depth-3 nested iframes + 33 hidden iframes
      await page.frameLocator('#adj-frame').locator('#child-btn').waitFor({ state: 'visible' });
      await page.evaluate(() => {
        const f1 = document.getElementById('f-d1') as HTMLIFrameElement;
        f1.srcdoc = '<!doctype html><body style="margin:0"><iframe id="f-d2" width="180" height="120"></iframe></body>';
        const host = document.getElementById('hidden-frames')!;
        for (let i = 0; i < 33; i++) {
          const h = document.createElement('iframe');
          h.id = `hid-${i}`;
          h.style.display = 'none';
          host.appendChild(h);
        }
      });
      await page.frameLocator('#f-d1').locator('#f-d2').waitFor({ state: 'attached' });
      await page.evaluate(() => {
        const f1 = document.getElementById('f-d1') as HTMLIFrameElement;
        const f2 = f1.contentDocument!.getElementById('f-d2') as HTMLIFrameElement;
        f2.srcdoc = '<!doctype html><body style="margin:0"><iframe id="f-d3" width="120" height="80"></iframe></body>';
      });
      await page.frameLocator('#f-d1').frameLocator('#f-d2').locator('#f-d3').waitFor({ state: 'attached' });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      // MUST survive our own wire decoder despite 33 hidden iframes & >8 line break-all date!
      const decoded = decodeDomExtractResult(raw);

      // Cross-frame adjacent buttons MUST NOT collide across scopes!
      expect(evaluateGluedDoubleVButtons(decoded.coverage?.buttonCorners ?? []).candidates).toHaveLength(0);

      // Clipped iframe date (2nd line outside 16px parent clip) MUST NOT emit break witness!
      expect((decoded.witnesses ?? []).some((w) => w.kind === 'break' && w.subject.selector === '#cf-date')).toBe(false);

      // Standalone CSS `rotate: 12deg` iframe skipped
      expect(
        (decoded.coverage?.frameSkips ?? []).some(
          (s) => s.selector === '#rot-css' && s.reason === 'rotated-or-perspective',
        ),
      ).toBe(true);

      // Depth-3 frame recorded as depth-limit (or truncated when 33 skips cap at 32)
      expect((decoded.coverage?.frameSkips ?? []).length).toBeLessThanOrEqual(32);
      expect(decoded.budgets?.truncated).toBe(true);
      expect(decoded.budgets?.truncatedChannels).toContain('frames');

      // 10px break-all date capped to <= 8 lines and flagged truncated
      const breakAll = (decoded.witnesses ?? []).find((w) => w.kind === 'break' && w.subject.selector === '#break-all');
      expect(breakAll).toBeDefined();
      expect(breakAll!.kind === 'break' && breakAll!.lines.length <= 8).toBe(true);
      expect(decoded.budgets?.truncatedChannels).toContain('token');
    } finally {
      await page.close();
    }
  });

  it('Round 2 #6: edge-row (40,1) 200x1 line, 125 <i> before <strong>No Data</strong>, clipped 60px canvas, and opacity:0.1 sticky column', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 700 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 16px; background: #fff; font-family: sans-serif; }
        figure { display: inline-block; vertical-align: top; margin: 0 16px 16px 0; }
        canvas { display: block; background: #fff; }
        .clip60 { width: 60px; overflow: hidden; }
        .wrap { width: 320px; overflow-x: auto; }
        table { border-collapse: separate; border-spacing: 0; width: 420px; table-layout: fixed; }
        th { height: 36px; text-align: left; white-space: nowrap; background: #fafafa; }
        th.sticky-alpha { width: 130px; position: sticky; right: 0; background: #ffffff; opacity: 0.1; }
      </style>
      <!-- Edge-row 1px black line at y=1 -->
      <figure id="fig-edge-line">
        <canvas id="c-edge-line" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>
      <!-- 125 <i> spacers before <strong>No Data</strong> -->
      <figure id="fig-125">
        <canvas id="c-125" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
        <div id="spacers"></div>
        <strong>No Data</strong>
      </figure>
      <!-- Clipped 60px canvas with ink at x=200 -->
      <figure id="fig-clipped">
        <div class="clip60"><canvas id="c-clipped" width="320" height="160"></canvas></div>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>
      <!-- Sticky column with opacity:0.1 -->
      <div class="wrap">
        <table><thead><tr>
          <th style="width:150px">Name</th>
          <th style="width:140px">监控阈值告警配置</th>
          <th class="sticky-alpha">操作</th>
        </tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table>
      </div>
      <script>
        const ctx1 = document.getElementById('c-edge-line').getContext('2d');
        ctx1.fillStyle = '#fff'; ctx1.fillRect(0, 0, 320, 160);
        ctx1.fillStyle = '#000'; ctx1.fillRect(40, 1, 200, 1);

        const ctx2 = document.getElementById('c-125').getContext('2d');
        ctx2.fillStyle = '#fff'; ctx2.fillRect(0, 0, 320, 160);
        const sp = document.getElementById('spacers');
        for (let i = 0; i < 125; i++) {
          const el = document.createElement('i'); el.textContent = ' '; sp.appendChild(el);
        }

        const ctx3 = document.getElementById('c-clipped').getContext('2d');
        ctx3.fillStyle = '#fff'; ctx3.fillRect(0, 0, 320, 160);
        ctx3.fillStyle = '#000'; ctx3.fillRect(200, 60, 20, 40);
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const img = decodePng(await page.screenshot({ type: 'png' }));
      const evalOut = runCoverage(
        makeFrozenPageContext({
          width: 1024,
          height: 700,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );

      // None of the three charts should false-positive as empty-chart-canvas!
      expect(evalOut.candidates.filter((c) => c.rule === 'empty-chart-canvas')).toHaveLength(0);
      // Clipped 60px canvas was skipped from plot witnesses
      expect((decoded.witnesses ?? []).some((w) => w.kind === 'plot' && w.subject.selector === '#c-clipped')).toBe(false);
      // opacity:0.1 sticky column MUST NOT emit pin witness!
      expect((decoded.witnesses ?? []).filter((w) => w.kind === 'pin')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('Round 3 #5 & #6: 130-char break-all token & 2049-char id survive decodeCoverage; hidden/script No Data and 1px outer canvas border still fire empty-chart-canvas', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
    try {
      const longToken = `v1.2.3-${'a'.repeat(130)}`;
      const longId = `btn_${'x'.repeat(2049)}`;
      await page.setContent(`<!doctype html><style>
        body { margin: 16px; background: #fff; font-family: Arial, sans-serif; font-size: 14px; }
        #long-break { width: 66px; word-break: break-all; }
        figure { display: inline-block; vertical-align: top; margin: 12px 16px 0 0; }
        canvas { display: block; background: #fff; }
      </style>
      <div id="long-break">${longToken}</div>
      <button id="${longId}" style="border-radius:6px;border:1px solid #999;background:#eee;height:32px">LongIdBtn</button>

      <!-- Hidden <span hidden>No Data</span> MUST NOT exempt an empty chart -->
      <figure id="fig-hidden-nodata">
        <canvas id="c-hidden-nodata" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
        <span hidden>No Data</span>
      </figure>

      <!-- <script type="application/json">{"fallback":"No Data"}</script> MUST NOT exempt an empty chart -->
      <figure id="fig-script-nodata">
        <canvas id="c-script-nodata" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
        <script type="application/json">{"fallback":"No Data"}</script>
      </figure>

      <!-- Empty canvas with 1px CSS border AND 1px drawn outer frame on perimeter MUST still fire empty-chart-canvas -->
      <figure id="fig-bordered-empty">
        <canvas id="c-bordered-empty" width="320" height="160" style="border:1px solid #000"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- Interior (40, 1) 200x1 line MUST still suppress empty-chart-canvas -->
      <figure id="fig-interior-y1">
        <canvas id="c-interior-y1" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <script>
        for (const id of ['c-hidden-nodata', 'c-script-nodata']) {
          const c = document.getElementById(id).getContext('2d');
          c.fillStyle = '#fff'; c.fillRect(0, 0, 320, 160);
        }
        const cb = document.getElementById('c-bordered-empty').getContext('2d');
        cb.fillStyle = '#fff'; cb.fillRect(0, 0, 320, 160);
        cb.strokeStyle = '#000'; cb.lineWidth = 1; cb.strokeRect(0.5, 0.5, 319, 159);

        const cy1 = document.getElementById('c-interior-y1').getContext('2d');
        cy1.fillStyle = '#fff'; cy1.fillRect(0, 0, 320, 160);
        cy1.fillStyle = '#000'; cy1.fillRect(40, 1, 200, 1);
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      expect(decoded.budgets?.truncated).toBe(true);

      // 130-char semver token capped cleanly to length <= 128
      const longBreak = (decoded.witnesses ?? []).find((w) => w.kind === 'break' && w.subject.selector === '#long-break');
      expect(longBreak).toBeDefined();
      expect(longBreak!.kind === 'break' && longBreak!.length <= 128).toBe(true);

      // 2049-char id button fell back to compact structural selector <= 2048 chars
      expect((decoded.coverage?.buttonCorners ?? []).some((b) => b.selector.length <= 2048)).toBe(true);

      const img = decodePng(await page.screenshot({ type: 'png' }));
      const evalOut = runCoverage(
        makeFrozenPageContext({
          width: 1200,
          height: 800,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );
      const emptySelectors = evalOut.candidates
        .filter((c) => c.rule === 'empty-chart-canvas')
        .map((c) => c.subject.selector);
      expect(emptySelectors).toContain('#c-hidden-nodata');
      expect(emptySelectors).toContain('#c-script-nodata');
      expect(emptySelectors).toContain('#c-bordered-empty');
      expect(emptySelectors).not.toContain('#c-interior-y1');
    } finally {
      await page.close();
    }
  });

  it('Round 4 #4: geometric outer border detection preserves subpixel top:200.25px fillRect(40,1,200,1) AND partial y=0 fillRect(40,0,200,1) while still flagging 1px bordered empty canvas', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; background: #fff; font-family: Arial, sans-serif; font-size: 12px; }
        figure { margin: 0; padding: 0; }
        canvas { display: block; background: #fff; }
      </style>
      <!-- (a) 1px outer border frame on empty canvas MUST still fire empty-chart-canvas -->
      <figure style="position:absolute;left:20px;top:20px">
        <canvas id="c-r4-border-empty" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- (b) Subpixel top:200.25px with fillRect(40,1,200,1) MUST NOT fire empty-chart-canvas -->
      <figure style="position:absolute;left:20px;top:200.25px">
        <canvas id="c-r4-subpixel-y1" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- (c) Partial y=0 data line fillRect(40,0,200,1) MUST NOT fire empty-chart-canvas -->
      <figure style="position:absolute;left:400px;top:200.25px">
        <canvas id="c-r4-partial-y0" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <script>
        const ca = document.getElementById('c-r4-border-empty').getContext('2d');
        ca.fillStyle = '#fff'; ca.fillRect(0, 0, 320, 160);
        ca.strokeStyle = '#000'; ca.lineWidth = 1; ca.strokeRect(0.5, 0.5, 319, 159);

        const cb = document.getElementById('c-r4-subpixel-y1').getContext('2d');
        cb.fillStyle = '#fff'; cb.fillRect(0, 0, 320, 160);
        cb.fillStyle = '#000'; cb.fillRect(40, 1, 200, 1);

        const cc = document.getElementById('c-r4-partial-y0').getContext('2d');
        cc.fillStyle = '#fff'; cc.fillRect(0, 0, 320, 160);
        cc.fillStyle = '#000'; cc.fillRect(40, 0, 200, 1);
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const img = decodePng(await page.screenshot({ type: 'png' }));
      const evalOut = runCoverage(
        makeFrozenPageContext({
          width: 1200,
          height: 600,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );

      const emptySelectors = evalOut.candidates
        .filter((c) => c.rule === 'empty-chart-canvas')
        .map((c) => c.subject.selector);
      expect(emptySelectors).toContain('#c-r4-border-empty');
      expect(emptySelectors).not.toContain('#c-r4-subpixel-y1');
      expect(emptySelectors).not.toContain('#c-r4-partial-y0');
    } finally {
      await page.close();
    }
  });

  it('Round 5 & Round 6: snapped 4-sided border handles top:200px & top:200.25px empty borders while preserving red y=1 line and 1x1 red dot on both', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; background: #fff; font-family: Arial, sans-serif; font-size: 12px; }
        figure { margin: 0; padding: 0; }
        canvas { display: block; background: #fff; }
      </style>
      <!-- 1. Integer top:200px black 1px border alone -> MUST fire empty-chart-canvas -->
      <figure style="position:absolute;left:20px;top:20px">
        <canvas id="c-r6-int-border" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- 2. Subpixel top:200.25px black 1px border alone -> MUST fire empty-chart-canvas -->
      <figure style="position:absolute;left:20px;top:200.25px">
        <canvas id="c-r6-sub-border" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- 3a. Integer black 1px border + red 200x1 line at (40, 1) -> MUST NOT fire -->
      <figure style="position:absolute;left:380px;top:20px">
        <canvas id="c-r6-int-red-line" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- 3b. Subpixel top:200.25px black 1px border + red 200x1 line at (40, 1) -> MUST NOT fire -->
      <figure style="position:absolute;left:380px;top:200.25px">
        <canvas id="c-r6-sub-red-line" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- 4a. Integer black 1px border + red 1x1 dot at (100, 1) -> MUST NOT fire -->
      <figure style="position:absolute;left:740px;top:20px">
        <canvas id="c-r6-int-red-dot" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <!-- 4b. Subpixel top:200.25px black 1px border + red 1x1 dot at (100, 1) -> MUST NOT fire -->
      <figure style="position:absolute;left:740px;top:200.25px">
        <canvas id="c-r6-sub-red-dot" width="320" height="160"></canvas>
        <div><span>0</span> <span>50</span> <span>100</span></div>
      </figure>

      <script>
        for (const id of [
          'c-r6-int-border', 'c-r6-sub-border',
          'c-r6-int-red-line', 'c-r6-sub-red-line',
          'c-r6-int-red-dot', 'c-r6-sub-red-dot'
        ]) {
          const c = document.getElementById(id).getContext('2d');
          c.fillStyle = '#fff'; c.fillRect(0, 0, 320, 160);
          c.strokeStyle = '#000'; c.lineWidth = 1; c.strokeRect(0.5, 0.5, 319, 159);
        }
        for (const id of ['c-r6-int-red-line', 'c-r6-sub-red-line']) {
          const cl = document.getElementById(id).getContext('2d');
          cl.fillStyle = '#ff0000'; cl.fillRect(40, 1, 200, 1);
        }
        for (const id of ['c-r6-int-red-dot', 'c-r6-sub-red-dot']) {
          const cd = document.getElementById(id).getContext('2d');
          cd.fillStyle = '#ff0000'; cd.fillRect(100, 1, 1, 1);
        }
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const img = decodePng(await page.screenshot({ type: 'png' }));
      const evalOut = runCoverage(
        makeFrozenPageContext({
          width: 1200,
          height: 600,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );

      const emptySelectors = evalOut.candidates
        .filter((c) => c.rule === 'empty-chart-canvas')
        .map((c) => c.subject.selector);
      expect(emptySelectors).toContain('#c-r6-int-border');
      expect(emptySelectors).toContain('#c-r6-sub-border');
      expect(emptySelectors).not.toContain('#c-r6-int-red-line');
      expect(emptySelectors).not.toContain('#c-r6-sub-red-line');
      expect(emptySelectors).not.toContain('#c-r6-int-red-dot');
      expect(emptySelectors).not.toContain('#c-r6-sub-red-dot');
    } finally {
      await page.close();
    }
  });
});
