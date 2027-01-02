import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';

async function openOfflinePage(
  browser: Browser,
  viewport = { width: 1280, height: 800 },
  deviceScaleFactor = 2,
): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('about:') || url.startsWith('data:')) {
      return route.continue();
    }
    return route.abort();
  });
  return page;
}

async function runPageScan(
  page: Page,
  scaleFactor: number,
  options?: { readonly layoutSpec?: LayoutSpec; readonly extendedChecks?: boolean },
) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });
  await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
  const extracted = decodeDomExtractResult(
    await page.evaluate(extractVisualAtomsInBrowser<true>, {
      returnJsonString: true as const,
      ...(options?.extendedChecks ? { extendedChecks: true } : {}),
    }),
  );
  const screenshot = decodePng(await page.screenshot());
  const analysis = analyzeAtomsAndOptical({
    atoms: extracted.atoms,
    viewport: extracted.viewport,
    pageMeta: extracted.pageMeta,
    opticalOcclusions: extracted.opticalOcclusions,
    typographySamples: extracted.typographySamples,
    decodedScreenshot: screenshot,
    scaleFactor,
    analyzerOptions: {
      ...(options?.layoutSpec ? { layoutSpec: options.layoutSpec } : {}),
      ...(options?.extendedChecks ? { extendedChecks: true, opticalV2: true } : {}),
    },
  });
  return { extracted, analysis };
}

describe('Tianmu Phase A Real Chromium E2E Regressions (#1, #2, #3, #11, #15)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#15 eliminates 14px thin-stroke CJK link/button FPs in light & dark mode (1x & 2x) while catching true defects', async () => {
    const lightHtml = `<!doctype html>
      <html lang="zh-CN"><head><meta charset="utf-8" /><style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 24px; background: #ffffff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", sans-serif; }
        .row { display: flex; gap: 28px; align-items: center; margin-bottom: 24px; }
        .alt { background: #fafafa; padding: 12px 16px; }
        .link-btn { padding: 0; border: 0; background: transparent; height: 22px; line-height: 22px; font-size: 14px; font-weight: 400; text-decoration: none; display: inline-flex; align-items: center; }
        .danger-ok { color: #cf1322; }
        .primary-ok { color: #4753DB; }
        .danger-bad { color: #ff4d4f; }
        .placeholder-bad { padding: 0 12px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; color: #bfbfbf; font-size: 14px; font-weight: 400; display: inline-flex; align-items: center; gap: 8px; }
        .grad-bad { background: linear-gradient(90deg, #ffffff 0%, #ff9999 60%); padding: 0 6px; color: #cf1322; }
        .alpha-bad { color: rgba(207, 19, 34, 0.55); }
      </style></head><body>
        <div class="row">
          <button id="ok-del-white" class="link-btn danger-ok">删除</button>
          <a id="ok-pick-white" href="#pick" class="link-btn primary-ok">素材圈选</a>
          <a id="ok-view-white" href="#view" class="link-btn primary-ok">查看创意</a>
        </div>
        <div class="row alt">
          <button id="ok-del-alt" class="link-btn danger-ok">删除</button>
          <a id="ok-pick-alt" href="#pick2" class="link-btn primary-ok">查看创意</a>
        </div>
        <div class="row">
          <button id="bad-placeholder" class="placeholder-bad"><span>请选择广告创意</span><svg width="12" height="12"><path d="M2 4l4 4 4-4" stroke="#bfbfbf" fill="none"/></svg></button>
          <a id="bad-red" href="#bad" class="link-btn danger-bad">删除规则</a>
          <a id="bad-grad" href="#grad" class="link-btn grad-bad">删除规则</a>
          <button id="bad-alpha" class="link-btn alpha-bad">删除规则</button>
          <a id="bad-split" href="#split" class="link-btn danger-ok"><span>删</span><span style="opacity:0.45">除规则</span></a>
        </div>
        <div class="row" style="opacity:0.45">
          <button id="bad-anc-opacity" class="link-btn danger-ok">删除规则</button>
        </div>
      </body></html>`;

    const darkHtml = `<!doctype html>
      <html lang="zh-CN"><head><meta charset="utf-8" /><style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 24px; background: #141414; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", sans-serif; }
        .row { display: flex; gap: 28px; align-items: center; margin-bottom: 24px; }
        .link-btn { padding: 0; border: 0; background: transparent; height: 22px; line-height: 22px; font-size: 14px; font-weight: 400; text-decoration: none; display: inline-flex; align-items: center; }
        .dark-danger-ok { color: #ea6b6e; }
        .dark-primary-ok { color: #7980ca; }
        .dark-solid-bad { height: 32px; padding: 0 14px; border: 0; border-radius: 6px; background: #7980ca; color: #ffffff; font-size: 14px; font-weight: 400; }
      </style></head><body>
        <div class="row">
          <button id="dark-ok-del" class="link-btn dark-danger-ok">删除</button>
          <a id="dark-ok-view" href="#dview" class="link-btn dark-primary-ok">查看创意</a>
          <button id="dark-bad-solid" class="dark-solid-bad">确认提交</button>
        </div>
      </body></html>`;

    for (const dpr of [1, 2]) {
      const pLight = await openOfflinePage(browser, { width: 1280, height: 800 }, dpr);
      try {
        await pLight.setContent(lightHtml);
        await pLight.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
        const view = await analyzeOpenPage(
          pLight,
          { id: 'desk', label: 'Desktop', width: 1280, height: 800 },
          { extendedChecks: true, opticalV2: true, captureScreenshots: 'never' },
        );
        const contrastSelectors = new Set(
          view.analysis.findings
            .filter((f) => f.rule === 'low-contrast-text')
            .map((f) => f.subject.selector),
        );
        expect(contrastSelectors.has('#ok-del-white')).toBe(false);
        expect(contrastSelectors.has('#ok-pick-white')).toBe(false);
        expect(contrastSelectors.has('#ok-view-white')).toBe(false);
        expect(contrastSelectors.has('#ok-del-alt')).toBe(false);
        expect(contrastSelectors.has('#ok-pick-alt')).toBe(false);

        const okDelVerdict = view.probeVerdicts?.find(
          (v) => v.rule === 'low-contrast-text' && v.subject.selector.includes('ok-del-white'),
        );
        expect(okDelVerdict?.state).toBe('passed');
        const okPickVerdict = view.probeVerdicts?.find(
          (v) => v.rule === 'low-contrast-text' && v.subject.selector.includes('ok-pick-white'),
        );
        expect(okPickVerdict?.state).toBe('passed');

        // True low-contrast defects MUST all be caught (both T0 button and extended action link channels)
        expect(contrastSelectors.has('#bad-placeholder')).toBe(true);
        expect(contrastSelectors.has('#bad-red')).toBe(true);
        expect(contrastSelectors.has('#bad-grad')).toBe(true);
        expect(contrastSelectors.has('#bad-alpha')).toBe(true);
        expect(contrastSelectors.has('#bad-split')).toBe(true);
        expect(contrastSelectors.has('#bad-anc-opacity')).toBe(true);
      } finally {
        await pLight.close();
      }

      const pDark = await openOfflinePage(browser, { width: 1280, height: 800 }, dpr);
      try {
        await pDark.setContent(darkHtml);
        await pDark.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
        const view = await analyzeOpenPage(
          pDark,
          { id: 'desk', label: 'Desktop', width: 1280, height: 800 },
          { extendedChecks: true, opticalV2: true, captureScreenshots: 'never' },
        );
        const contrastSelectors = new Set(
          view.analysis.findings
            .filter((f) => f.rule === 'low-contrast-text')
            .map((f) => f.subject.selector),
        );
        expect(contrastSelectors.has('#dark-ok-del')).toBe(false);
        expect(contrastSelectors.has('#dark-ok-view')).toBe(false);
        expect(contrastSelectors.has('#dark-bad-solid')).toBe(true);
        const darkOkViewVerdict = view.probeVerdicts?.find(
          (v) => v.rule === 'low-contrast-text' && v.subject.selector.includes('dark-ok-view'),
        );
        expect(darkOkViewVerdict?.state).toBe('passed');
      } finally {
        await pDark.close();
      }
    }
  }, 60_000);

  it('#1 demotes stacked 14px+12px table cells across 1-row and 5-row tables while catching cross-col & inline drifts', async () => {
    const page = await openOfflinePage(browser, { width: 1280, height: 800 }, 2);
    try {
      await page.setContent(`<!doctype html>
        <html lang="zh-CN"><head><meta charset="utf-8" /><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 24px; background: #fff; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
          table { width: 920px; border-collapse: collapse; margin-bottom: 24px; }
          td, th { border: 1px solid #e5e7eb; padding: 8px 12px; text-align: left; vertical-align: top; }
          .stack { display: flex; flex-direction: column; gap: 2px; }
          .p14 { font-size: 14px; line-height: 22px; color: #1f2937; }
          .s12 { font-size: 12px; line-height: 16px; color: #8c8c8c; }
          .s125 { font-size: 12.5px; line-height: 22px; color: #1f2937; }
        </style></head><body>
          <table id="tbl-1row">
            <thead><tr><th>名称</th><th>主体</th><th>金额</th><th>状态</th></tr></thead>
            <tbody>
              <tr>
                <td><span class="stack"><span class="p14"><span>SSP 脱敏数据</span></span><span class="s12"><span id="sub-1row">ID: ssp-1635</span></span></span></td>
                <td><span class="p14">华东媒体</span></td>
                <td><span class="p14">81.75</span></td>
                <td><span class="p14">已通过</span></td>
              </tr>
            </tbody>
          </table>
          <table id="tbl-5row-drift">
            <thead><tr><th>列1</th><th>列2</th><th>列3</th><th>列4</th><th>列5</th></tr></thead>
            <tbody>
              <tr>
                <td><span class="stack"><span class="p14">主名称 A</span><span class="s12" id="sub-5row">ID: a-001</span></span></td>
                <td><span class="p14">值 B1</span></td>
                <td><span class="p14">值 C1</span></td>
                <td><span class="p14">值 D1</span></td>
                <td><span class="s12" id="real-col-drift">异常十二号</span></td>
              </tr>
              <tr>
                <td><span class="p14">值 A2</span></td>
                <td><span class="p14">值 B2</span></td>
                <td><span class="p14">值 C2</span></td>
                <td><span class="p14">值 D2</span></td>
                <td><span class="p14">值 E2</span></td>
              </tr>
              <tr>
                <td><span class="p14">值 A3</span></td>
                <td><span class="p14">值 B3</span></td>
                <td><span class="p14">值 C3</span></td>
                <td><span class="p14">值 D3</span></td>
                <td><span class="p14">值 E3</span></td>
              </tr>
              <tr>
                <td><span class="p14">值 A4</span></td>
                <td><span class="p14">值 B4</span></td>
                <td><span class="p14">值 C4</span></td>
                <td><span class="p14">值 D4</span></td>
                <td><span class="p14">值 E4</span></td>
              </tr>
              <tr>
                <td><span class="p14">值 A5</span></td>
                <td><span class="p14">值 B5</span></td>
                <td><span class="p14">值 C5</span></td>
                <td><span class="p14">值 D5</span></td>
                <td><span class="p14">值 E5</span></td>
              </tr>
            </tbody>
          </table>
          <table id="tbl-inline-drift">
            <tbody>
              <tr>
                <td><span class="p14">价格</span><span class="s125" id="inline-peer-drift"> 12.50</span></td>
                <td><span class="p14">标准 A</span></td>
                <td><span class="p14">标准 B</span></td>
                <td><span class="p14">标准 C</span></td>
              </tr>
            </tbody>
          </table>
        </body></html>`);

      const { extracted, analysis } = await runPageScan(page, 2, { extendedChecks: false });
      const samples = extracted.typographySamples ?? [];
      expect(samples.find((s) => s.selector === '#sub-1row')?.role).toBe('caption-meta');
      expect(samples.find((s) => s.selector === '#sub-5row')?.role).toBe('caption-meta');
      expect(samples.find((s) => s.selector === '#real-col-drift')?.role).toBe('field-value');
      expect(samples.find((s) => s.selector === '#inline-peer-drift')?.role).toBe('field-value');

      const driftSelectors = analysis.findings
        .filter((f) => f.rule === 'peer-font-size-drift')
        .map((f) => f.subject.selector);
      expect(driftSelectors).not.toContain('#sub-1row');
      expect(driftSelectors).not.toContain('#sub-5row');
      expect(driftSelectors).toContain('#real-col-drift');
      expect(driftSelectors).toContain('#inline-peer-drift');
    } finally {
      await page.close();
    }
  }, 45_000);

  it('#2, #3 & #11 verify viewport-clipped height, 32x56 sidebar collapse ear, and Switch row isolation in real DOM', async () => {
    const page = await openOfflinePage(browser, { width: 1280, height: 800 }, 2);
    try {
      await page.setContent(`<!doctype html>
        <html lang="zh-CN"><head><meta charset="utf-8" /><style>
          * { box-sizing: border-box; }
          body { margin: 0; background: #f5f7fa; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
          .sider { position: fixed; left: 0; top: 0; width: 200px; height: 800px; background: #ffffff; border-right: 1px solid #e5e7eb; }
          #edge-collapse { position: absolute; right: -16px; top: 372px; width: 32px; height: 56px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; display: flex; align-items: center; justify-content: center; padding: 0; }
          main { margin-left: 224px; padding: 20px; }
          .card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
          .row { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
          .row-top { display: flex; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
          .sw-16 { width: 28px; height: 16px; border-radius: 8px; border: 0; background: #1677ff; padding: 0; }
          .sw-22 { width: 44px; height: 22px; border-radius: 11px; border: 0; background: #1677ff; padding: 0; }
          .ghost-white { height: 48px; padding: 0 12px; border: 0; background: #ffffff; color: #1f2937; font-size: 14px; }
          .link-22 { height: 22px; padding: 0; border: 0; background: transparent; color: #4753DB; font-size: 14px; }
          .sel-32 { width: 160px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; padding: 0 8px; font-size: 14px; }
          .solid-32 { height: 32px; padding: 0 16px; border: 0; border-radius: 6px; background: #1677ff; color: #ffffff; font-size: 14px; }
          .solid-52 { height: 52px; padding: 0 16px; border: 0; border-radius: 6px; background: #1677ff; color: #ffffff; font-size: 14px; }
          .solid-26 { height: 26px; padding: 0 14px; border: 0; border-radius: 6px; background: #1677ff; color: #ffffff; font-size: 14px; }
          .inp-32 { width: 180px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; padding: 0 8px; font-size: 14px; }
          .cols { display: flex; gap: 32px; margin-top: 420px; }
          .col-form { display: flex; flex-direction: column; gap: 20px; width: 320px; }
          .col-inp { width: 320px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; padding: 0 10px; font-size: 14px; }
          .col-inp-short { width: 320px; height: 24px; border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; padding: 0 10px; font-size: 14px; }
        </style></head><body>
          <div class="sider">
            <button id="edge-collapse" aria-label="收起侧边栏"><svg width="12" height="12"><path d="M8 2L4 6l4 4" stroke="#334155" fill="none"/></svg></button>
          </div>
          <main>
            <div class="card">
              <div class="row">
                <button id="sw-table" role="switch" aria-checked="true" aria-label="启用" class="sw-16"></button>
                <button id="link-table" class="link-22">IP排除，设备参数</button>
              </div>
              <div class="row">
                <select id="sel-filter" class="sel-32"><option>全部状态</option></select>
                <button id="sw-filter-ok" role="switch" aria-checked="true" aria-label="强刷" class="sw-22"></button>
              </div>
              <div class="row-top">
                <select id="sel-mis" class="sel-32"><option>待审核</option></select>
                <button id="sw-filter-mis" role="switch" aria-checked="false" aria-label="偏移" class="sw-22"></button>
              </div>
              <div class="row">
                <input id="inp-pair" class="inp-32" value="媒体名称" />
                <button id="btn-short-pair" class="solid-26">筛选</button>
                <button id="btn-white-ghost" class="ghost-white">无边框白底按钮</button>
                <button id="btn-ok-solid" class="solid-32">保存</button>
                <button id="btn-bad-solid" class="solid-52">提交订单</button>
              </div>
            </div>
            <div class="cols">
              <form id="form-clipped-ok" class="col-form">
                <input id="ok-c1" class="col-inp" value="字段一" />
                <input id="ok-c2" class="col-inp" value="字段二" />
                <input id="ok-c3" class="col-inp" value="底缘裁切字段" />
              </form>
              <form id="form-clipped-bad" class="col-form">
                <input id="bad-c1" class="col-inp" value="字段一" />
                <input id="bad-c2" class="col-inp" value="字段二" />
                <input id="bad-c3" class="col-inp-short" value="真短高字段" />
              </form>
            </div>
          </main>
        </body></html>`);

      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          controlHeights: [
            { id: 'btn-solid-max-40', role: 'button-solid', maxVisualHeight: 40, tolerance: 0.5 },
          ],
        },
      };
      const { extracted, analysis } = await runPageScan(page, 2, {
        layoutSpec: spec,
        extendedChecks: false,
      });

      // #3: 32x56 sidebar collapse ear is icon-button + isEdgeHandle; white-on-white borderless is not button-solid
      const edgeAtom = extracted.atoms.find((a) => a.selector === '#edge-collapse')!;
      expect(edgeAtom.controlTag).toBe('icon-button');
      expect(edgeAtom.isEdgeHandle).toBe(true);
      const whiteGhostAtom = extracted.atoms.find((a) => a.selector === '#btn-white-ghost')!;
      expect(whiteGhostAtom.hasDistinctSurface).toBe(false);
      const solidViolAtomIds = (analysis.specViolations ?? [])
        .filter((v) => v.ruleId === 'btn-solid-max-40')
        .flatMap((v) => v.atomIds);
      const badSolidAtom = extracted.atoms.find((a) => a.selector === '#btn-bad-solid')!;
      expect(solidViolAtomIds).toEqual([badSolidAtom.id]);

      // #2: Viewport-clipped 32px field passes; real 24px clipped field fails column-control-height-inconsistent
      const okC3 = extracted.atoms.find((a) => a.selector === '#ok-c3')!;
      const badC3 = extracted.atoms.find((a) => a.selector === '#bad-c3')!;
      expect(okC3.rect.bottom).toBeGreaterThan(800);
      expect(okC3.visibleRect?.height).toBeLessThan(32);
      const colDriftSelectors = analysis.findings
        .filter((f) => f.rule === 'column-control-height-inconsistent')
        .map((f) => f.subject.selector);
      expect(colDriftSelectors).not.toContain('#ok-c3');
      expect(colDriftSelectors).toContain(badC3.selector);

      // #11: Switch rows have 0 row-height-inconsistent; uncentered Switch hits y-rail-row-misalign; Input vs solid Button hits row-height-inconsistent
      const rowHeightPairs = analysis.findings
        .filter((f) => f.rule === 'row-height-inconsistent')
        .map((f) => `${f.subject.selector}|${f.anchor.selector}`);
      expect(rowHeightPairs.some((p) => p.includes('#sw-table') || p.includes('#sw-filter-ok'))).toBe(false);
      expect(rowHeightPairs.some((p) => p.includes('#btn-short-pair') && p.includes('#inp-pair'))).toBe(true);
      const yMisalignPairs = analysis.findings
        .filter((f) => f.rule === 'y-rail-row-misalign')
        .map((f) => `${f.subject.selector}|${f.anchor.selector}`);
      expect(yMisalignPairs.some((p) => p.includes('#sw-filter-mis') && p.includes('#sel-mis'))).toBe(true);
    } finally {
      await page.close();
    }
  }, 45_000);

  it('#3 classifies 0.03-alpha & rounded white-on-white corner buttons as ghost (0 button-solid FP) while catching solid 48px buttons (1x & 2x)', async () => {
    const html = `<!doctype html><html><head><meta charset="utf-8" /><style>
      body { margin: 0; padding: 24px; background: #fff; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
      .card { background:#fff; border:1px solid #e5e7eb; border-radius:12px; width:280px; height:140px; position:relative; margin-bottom:20px; padding:16px; }
      #alpha03 { height:48px; padding:0 12px; border:0; border-radius:6px; background:rgba(22,119,255,0.03); font-size:14px; color:#1f2937; }
      #white-corner { position:absolute; right:0; top:0; height:48px; width:120px; padding:0 12px; border:0; border-radius:12px; background:#fff; font-size:14px; color:#1f2937; }
      #real-solid-48 { height:48px; padding:0 16px; border:1px solid #1677ff; border-radius:6px; background:#1677ff; font-size:14px; color:#fff; }
    </style></head><body>
      <div class="card"><button id="alpha03">筛选条件</button></div>
      <div class="card"><button id="white-corner">筛选条件</button></div>
      <div class="card"><button id="real-solid-48">确认提交</button></div>
    </body></html>`;
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        controlHeights: [{ id: 'btn-solid-max-40', role: 'button-solid', maxVisualHeight: 40, tolerance: 0.5 }],
      },
    };
    for (const dpr of [1, 2]) {
      const page = await openOfflinePage(browser, { width: 1280, height: 800 }, dpr);
      try {
        await page.setContent(html);
        const { extracted, analysis } = await runPageScan(page, dpr, {
          layoutSpec: spec,
          extendedChecks: false,
        });
        const alpha03 = extracted.atoms.find((a) => a.selector === '#alpha03')!;
        const whiteCorner = extracted.atoms.find((a) => a.selector === '#white-corner')!;
        const realSolid = extracted.atoms.find((a) => a.selector === '#real-solid-48')!;
        expect(alpha03.hasDistinctSurface).toBe(false);
        expect(whiteCorner.hasDistinctSurface).toBe(false);
        expect(realSolid.hasDistinctSurface).toBe(true);
        const violAtomIds = (analysis.specViolations ?? [])
          .filter((v) => v.ruleId === 'btn-solid-max-40')
          .flatMap((v) => v.atomIds);
        expect(violAtomIds).toEqual([realSolid.id]);
      } finally {
        await page.close();
      }
    }
  }, 45_000);
});
