import { runInNewContext } from 'node:vm';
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

describe('Track B1 — Unified Browser Coverage Collection (Null-Prototype VM & Unshimmed Chromium)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('links to a genuine closed browser function executable in null-prototype VM', () => {
    const source = Function.prototype.toString.call(extractVisualAtomsInBrowser);
    expect(Object.hasOwn(extractVisualAtomsInBrowser, 'toString')).toBe(false);
    expect(String(extractVisualAtomsInBrowser)).toBe(source);

    const vmFn = runInNewContext(`(${source})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(typeof vmFn).toBe('function');

    const env = {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    };
    const raw = runInNewContext(
      `(${source})({ rootSelector: "#missing", includeCoverage: true, returnJsonString: true })`,
      env,
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } },
    ) as string;
    const decoded = decodeDomExtractResult(raw);
    expect(decoded.frameId).toBe('frame:0');
    expect(decoded.witnesses).toEqual([]);
  });

  it('detects buried <span class="tag"> behind opaque sibling <img> and ignores visible/transparent counterexamples', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; font-family: sans-serif; }
        .card { position: relative; width: 320px; height: 220px; margin: 20px; background: #fff; }
        .tag { position: absolute; left: 12px; top: 12px; font-size: 14px; color: #111; }
        .thumb { position: relative; display: block; width: 320px; height: 190px; background: #2c3e50; }
        .tag-top { position: absolute; left: 12px; top: 12px; z-index: 2; font-size: 14px; color: #fff; }
        .thumb-alpha { position: relative; display: block; width: 320px; height: 190px; background: #2c3e50; opacity: 0.2; }
      </style>
      <article id="buried-card" class="card">
        <span id="buried-tag" class="tag">图片</span>
        <div id="opaque-front" class="thumb"></div>
      </article>
      <article id="visible-card" class="card">
        <span id="top-tag" class="tag-top">图片</span>
        <div class="thumb"></div>
      </article>
      <article id="alpha-card" class="card">
        <span id="alpha-tag" class="tag">图片</span>
        <div class="thumb-alpha"></div>
      </article>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const covers = (decoded.witnesses ?? []).filter((w) => w.kind === 'cover');
      expect(covers).toHaveLength(1);
      expect(covers[0].subject.selector).toContain('#buried-tag');
      expect(covers[0].front.selector).toContain('#opaque-front');

      const evalOut = runCoverage(
        makeFrozenPageContext({
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
      );
      expect(evalOut.candidates.filter((c) => c.rule === 'sibling-text-occluded')).toHaveLength(1);
    } finally {
      await page.close();
    }
  });

  it('detects borderless action link witness while excluding inline prose links and disabled buttons', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; font-family: sans-serif; background: #fff; }
        .act { color: #ff4d4f; text-decoration: none; font-size: 14px; display: inline-flex; padding: 4px 8px; }
      </style>
      <div class="row-actions">
        <a id="del-link" class="act" href="#delete">删除</a>
        <button id="disabled-btn" disabled>禁用</button>
      </div>
      <p>This is a longer running paragraph with an <a id="prose-link" href="#docs">inline link</a> inside body copy.</p>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const actions = (decoded.witnesses ?? []).filter((w) => w.kind === 'action');
      expect(actions.some((a) => a.subject.selector === '#del-link')).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#prose-link')).toBe(false);
      expect(actions.some((a) => a.subject.selector === '#disabled-btn')).toBe(false);
      const del = actions.find((a) => a.subject.selector === '#del-link')!;
      expect(del.wall).toBe(false);
      expect(del.enabled).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('flags blank single-day chart canvas and passes chart with a single 4x4 data dot', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; background: #fff; font-family: sans-serif; }
        .chart-card { display: inline-block; padding: 12px; border: 1px solid #eee; margin-right: 20px; }
        canvas { display: block; background: #ffffff; }
        .ticks { display: flex; gap: 24px; font-size: 12px; color: #666; }
      </style>
      <figure id="empty-chart" class="chart-card">
        <canvas id="c-empty" width="320" height="160"></canvas>
        <div class="ticks"><span>0</span><span>50</span><span>100</span><span>2026-12-23</span></div>
        <div data-chart-legend>Revenue</div>
      </figure>
      <figure id="dot-chart" class="chart-card">
        <canvas id="c-dot" width="320" height="160"></canvas>
        <div class="ticks"><span>0</span><span>50</span><span>100</span><span>2026-12-23</span></div>
        <div data-chart-legend>Clicks</div>
      </figure>
      <script>
        const ctx1 = document.getElementById('c-empty').getContext('2d');
        ctx1.fillStyle = '#ffffff';
        ctx1.fillRect(0, 0, 320, 160);
        const ctx2 = document.getElementById('c-dot').getContext('2d');
        ctx2.fillStyle = '#ffffff';
        ctx2.fillRect(0, 0, 320, 160);
        ctx2.fillStyle = '#1677ff';
        ctx2.fillRect(150, 75, 4, 4);
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const plots = (decoded.witnesses ?? []).filter((w) => w.kind === 'plot');
      expect(plots).toHaveLength(2);

      const pngBuf = await page.screenshot({ type: 'png' });
      const img = decodePng(pngBuf);
      const evalOut = runCoverage(
        makeFrozenPageContext({
          width: 1024,
          height: 768,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        { pixels: img },
      );

      const chartFindings = evalOut.candidates.filter((c) => c.rule === 'empty-chart-canvas');
      expect(chartFindings).toHaveLength(1);
      expect(chartFindings[0].subject.selector).toBe('#c-empty');
    } finally {
      await page.close();
    }
  });

  it('detects mid-token ISO date wrap (2026-10- / 31) and ignores normal single-line date & <code>', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; font-family: Arial, sans-serif; font-size: 14px; }
        .narrow { width: 66px; border: 1px solid #ccc; }
        .wide { width: 160px; border: 1px solid #ccc; }
      </style>
      <div id="broken-date" class="narrow">2026-10-31</div>
      <div id="ok-date" class="wide">2026-10-31</div>
      <code id="code-date" class="narrow" style="display:block">2026-10-31</code>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const breaks = (decoded.witnesses ?? []).filter((w) => w.kind === 'break');
      expect(breaks.some((b) => b.subject.selector === '#broken-date' && b.token === 'date')).toBe(true);
      expect(breaks.some((b) => b.subject.selector === '#ok-date')).toBe(false);
      expect(breaks.some((b) => b.subject.selector === '#code-date')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('detects right-sticky column slicing header text at scrollLeft=0 and skips when scrolled', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 20px; font-family: sans-serif; }
        .wrap { width: 320px; overflow-x: auto; border: 1px solid #ccc; }
        table { border-collapse: separate; border-spacing: 0; width: 420px; table-layout: fixed; }
        th { height: 36px; padding: 0 4px; text-align: left; white-space: nowrap; background: #fafafa; }
        th.col-a { width: 150px; }
        th.col-threshold { width: 140px; }
        th.col-actions { width: 130px; position: sticky; right: 0; background: #ffffff; z-index: 2; }
      </style>
      <div id="scroller" class="wrap">
        <table><thead><tr>
          <th class="col-a">名称</th>
          <th id="th-threshold" class="col-threshold">监控阈值告警配置</th>
          <th id="th-actions" class="col-actions">操作</th>
        </tr></thead><tbody><tr><td>Row</td><td>100</td><td>编辑</td></tr></tbody></table>
      </div>`);

      const raw0 = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const dec0 = decodeDomExtractResult(raw0);
      const pins0 = (dec0.witnesses ?? []).filter((w) => w.kind === 'pin');
      expect(pins0).toHaveLength(1);
      expect(pins0[0].side).toBe('right');
      expect(pins0[0].subject.selector).toBe('#th-threshold');

      // Now scroll horizontally: must NOT fire once scrolled past initial origin.
      await page.evaluate(() => {
        document.getElementById('scroller')!.scrollLeft = 40;
      });
      const raw1 = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const dec1 = decodeDomExtractResult(raw1);
      expect((dec1.witnesses ?? []).filter((w) => w.kind === 'pin')).toHaveLength(0);
    } finally {
      await page.close();
    }
  });

  it('detects glued double-V rounded buttons vs flattened ButtonGroup and scopes side-docked drawer', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; }
        .drawer-root { position: fixed; inset: 0; }
        .drawer-mask { position: absolute; inset: 0; background: rgba(0,0,0,0.45); }
        .drawer-panel { position: fixed; right: 0; top: 0; width: 560px; height: 900px; background: #fff; padding: 24px; }
        .glued { display: flex; gap: 0px; margin-bottom: 24px; }
        .glued button { height: 32px; border-radius: 6px; padding: 0 14px; font-size: 14px; }
        #btn-cancel { background: #fff; border: 1px solid #d9d9d9; color: #333; }
        #btn-edit { background: #4753db; border: 1px solid #4753db; color: #fff; }
        .btn-group { display: flex; gap: 0px; }
        .btn-group button { height: 32px; padding: 0 14px; background: #fff; border: 1px solid #d9d9d9; }
        #grp-left { border-radius: 6px 0 0 6px; }
        #grp-right { border-radius: 0 6px 6px 0; margin-left: -1px; }
      </style>
      <div class="drawer-root">
        <div class="drawer-mask"></div>
        <section id="member-drawer" class="drawer-panel" role="dialog" aria-modal="true">
          <div class="glued">
            <button id="btn-cancel" type="button">取消</button>
            <button id="btn-edit" type="button">编辑成员</button>
          </div>
          <div class="btn-group">
            <button id="grp-left" type="button">列表</button>
            <button id="grp-right" type="button">卡片</button>
          </div>
        </section>
      </div>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);

      expect(decoded.coverage?.modalScope.scopedToModal).toBe(true);
      expect(decoded.coverage?.modalScope.modalKind).toBe('side-drawer');
      expect(decoded.coverage?.modalScope.hasBackdrop).toBe(true);

      const gluedOut = evaluateGluedDoubleVButtons(decoded.coverage?.buttonCorners ?? []);
      expect(gluedOut.candidates).toHaveLength(1);
      expect(gluedOut.candidates[0].anchor.selector).toBe('#btn-cancel');
      expect(gluedOut.candidates[0].subject.selector).toBe('#btn-edit');
      expect(gluedOut.candidates[0].deltaValue).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('survives Plone-style broken String.prototype.startsWith polyfill and stitches scaled same-origin <iframe>', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        iframe {
          position: absolute; left: 100px; top: 80px;
          width: 400px; height: 240px;
          border: 4px solid #333; padding: 10px;
          transform-origin: 0 0; transform: scale(0.8);
          box-sizing: content-box;
        }
      </style>
      <iframe id="child-frame" srcdoc='<!doctype html><style>
        body { margin: 0; font-family: sans-serif; }
        a { position: absolute; left: 20px; top: 30px; color: #ff4d4f; text-decoration: none; font-size: 14px; }
      </style><a id="frame-del" href="#del">删除</a>'></iframe>`);

      // Wait for srcdoc iframe to render
      await page.frameLocator('#child-frame').locator('#frame-del').waitFor({ state: 'visible' });

      // Poison String.prototype.startsWith like broken Plone polyfill on tu-dresden.de
      await page.evaluate(() => {
        String.prototype.startsWith = () => {
          throw new Error('broken Plone startsWith polyfill');
        };
      });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);

      expect((decoded.scopes ?? []).some((s) => s.kind === 'frame')).toBe(true);
      const frameAction = (decoded.witnesses ?? []).find(
        (w) => w.kind === 'action' && w.subject.selector === '#frame-del',
      );
      expect(frameAction).toBeDefined();
      // Expected X = 100 + 0.8 * (4 + 10 + 20) = 127.2, Y = 80 + 0.8 * (4 + 10 + 30) = 115.2
      expect(frameAction!.subject.rect.left).toBeCloseTo(127.2, 0);
      expect(frameAction!.subject.rect.top).toBeCloseTo(115.2, 0);
    } finally {
      await page.close();
    }
  });
});
