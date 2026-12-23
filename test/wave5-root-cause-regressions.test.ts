import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectAuthRedirect,
  scanUrls,
  VIEWPORT_PRESETS,
} from '../src/adapters/web/browser.js';
import {
  extractVisualAtomsInBrowser,
  unpackExtractedVisualAtomsResult,
} from '../src/adapters/web/dom-extractor.js';
import { makeBoxRect } from '../src/core/geometry.js';
import {
  analyzePillOpticalAlignment,
  measurePillOpticalInImage,
} from '../src/core/pill-optical.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng, type PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails.js';
import { analyzeSpacingAndGeometry } from '../src/core/spacing-rules.js';
import type { VisualAtom } from '../src/core/types.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';

function makeImage(
  width: number,
  height: number,
  bg: [number, number, number] = [255, 255, 255],
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function paintRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number],
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(img.width, Math.ceil(x1));
  const by = Math.min(img.height, Math.ceil(y1));
  for (let y = ly; y < by; y++) {
    for (let x = lx; x < rx; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

describe('Wave 5 Root-Cause Fixes — Core Unit Regressions', () => {
  it('A1: preserves BOTH leading and trailing icon runs in dual-icon pills (tianmu Mock 环境 pattern)', () => {
    const img = makeImage(300, 100, [255, 255, 255]);
    // Pill [40..200, 30..64] (160x34) with subtle light-blue surface fill
    paintRect(img, 40, 30, 200, 64, [240, 244, 255]);
    // Leading 8x8 dot at x=52..60 (leftGap = 12px)
    paintRect(img, 52, 43, 60, 51, [99, 102, 241]);
    // Center text run at x=72..160
    paintRect(img, 72, 41, 160, 53, [17, 24, 39]);
    // Trailing 10x8 chevron at x=178..188 (rightGap = 12px)
    paintRect(img, 178, 43, 188, 51, [100, 116, 139]);

    const pill = makeAtom('dual-pill', 40, 30, 160, 34, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      hasTrailingIcon: true,
      text: 'Mock 环境',
    });

    const m = measurePillOpticalInImage(pill, img, 1, 'px', {
      bgDiffThreshold: 10,
      inkDiffThreshold: 24,
    });
    expect(m).not.toBeNull();
    expect(m!.leftGap).toBe(12);
    expect(m!.rightGap).toBe(12);
    expect(m!.horizontalAsymmetry).toBe(0);

    const opt = analyzePillOpticalAlignment([pill], img, 1, 'px', {
      bgDiffThreshold: 10,
      inkDiffThreshold: 24,
    });
    expect(opt.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry')).toHaveLength(0);
  });

  it('A2: rejects collapsed SDF refined visual box on light-bordered buttons (sonner pattern)', () => {
    const img = makeImage(320, 120, [255, 255, 255]);
    // Button DOM box [60..212, 40..80] (152x40) with very faint border + subtle top-left corner tint
    // that previously caused refined box to collapse to ~73x20 top-left quarter.
    paintRect(img, 60, 40, 130, 58, [232, 232, 232]);
    // Centered "GitHub" ink at x=112..160, y=54..66 (L=52, R=52, T=14, B=14 inside 152x40)
    paintRect(img, 112, 54, 160, 66, [20, 20, 20]);

    const btn = makeAtom('sonner-gh', 60, 40, 152, 40, {
      subKind: 'pill',
      controlTag: 'pill',
      isPillCandidate: true,
      hasDistinctSurface: true,
      hasLeadingIcon: false,
      hasTrailingIcon: false,
      borderRadiusPx: 6,
      text: 'GitHub',
    });

    const opt = analyzePillOpticalAlignment([btn], img, 1, 'px');
    expect(opt.measurements).toHaveLength(1);
    expect(opt.measurements[0].metrics.pillRect.width).toBe(152);
    expect(opt.measurements[0].metrics.pillRect.height).toBe(40);
    expect(
      opt.findings.filter(
        (f) =>
          f.rule === 'pill-text-horizontal-asymmetry' ||
          f.rule === 'pill-text-vertical-asymmetry',
      ),
    ).toHaveLength(0);
  });

  it('A3: ignores rounded-corner AA artifacts in corner cap (pixijs full-pill pattern)', () => {
    const img = makeImage(260, 100, [255, 255, 255]);
    // Pink full-pill [40..154, 20..60] (114x40, radius 20)
    paintRect(img, 40, 20, 154, 60, [225, 29, 72]);
    // Simulate white rounded-corner exterior bleed in bottom-left corner [41..52, 48..59]
    paintRect(img, 41, 48, 52, 59, [255, 255, 255]);
    // Centered white text [68..134, 34..46]
    paintRect(img, 68, 34, 134, 46, [255, 255, 255]);

    const pill = makeAtom('pixi-gh', 40, 20, 114, 40, {
      subKind: 'nav-link',
      controlTag: 'nav-link',
      hasDistinctSurface: false,
      hasLeadingIcon: true,
      borderRadiusPx: 20,
      text: 'GitHub',
    });

    const opt = analyzePillOpticalAlignment([pill], img, 1, 'px');
    expect(opt.findings.filter((f) => f.rule === 'icon-text-misalign')).toHaveLength(0);
  });

  it('A4 & A5: skips low-contrast-text on decorative symbol-only tiles (warp) & horizontal asymmetry on role="option", while keeping real low-contrast TP', () => {
    const img = makeImage(320, 160, [255, 255, 255]);
    // Decorative tile [20..56, 20..56] with low-contrast hatch ink
    paintRect(img, 28, 28, 48, 48, [215, 215, 215]);
    // Real low-contrast danger button [80..180, 20..52] (#ff4d4f on white ~3.27:1)
    paintRect(img, 80, 20, 180, 52, [245, 245, 245]);
    paintRect(img, 104, 30, 156, 42, [255, 105, 105]);
    // Left-aligned role="option" row [20..220, 80..112]
    paintRect(img, 20, 80, 220, 112, [235, 240, 255]);
    paintRect(img, 32, 90, 96, 102, [17, 24, 39]);

    const tile = makeAtom('warp-tile', 20, 20, 36, 36, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: false,
      text: '▩',
    });
    const danger = makeAtom('tp-danger', 80, 20, 100, 32, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '移除',
    });
    const optionRow = makeAtom('opt-row', 20, 80, 200, 32, {
      subKind: 'pill',
      controlTag: 'pill',
      role: 'option',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '应用名称',
    });

    const opt = analyzePillOpticalAlignment([tile, danger, optionRow], img, 1, 'px');
    expect(opt.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'warp-tile')).toBe(false);
    expect(opt.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'tp-danger')).toBe(true);
    expect(opt.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'opt-row')).toBe(false);
  });

  it('B6, B8, B9: exempts transparent icon hit-slop overlap, borderless heading empty-box overlap/right-rail, wrapped filter X-rails, floating handles, and cross-parent card sibling-gap while preserving real TPs', () => {
    const vp = { width: 1280, height: 800 };
    // B6: transparent 40x40 icon buttons overlapping 4px -> 0 overlap; opaque solid buttons overlapping 5px -> MUST fire!
    const swatchA = makeAtom('swatch-a', 100, 100, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const swatchB = makeAtom('swatch-b', 136, 100, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const solidA = makeAtom('solid-a', 300, 100, 120, 36, { controlTag: 'button', hasDistinctSurface: true });
    const solidB = makeAtom('solid-b', 390, 130, 60, 36, { controlTag: 'button', hasDistinctSurface: true });
    const sp6 = analyzeSpacingAndGeometry([swatchA, swatchB, solidA, solidB], vp);
    expect(sp6.findings.filter((f) => f.rule === 'element-overlap').map((f) => [f.anchor.id, f.subject.id])).toEqual([
      ['solid-a', 'solid-b'],
    ]);

    // B8: borderless h1 block box overlaps code card by 40px on right, but textLineRects end before card -> 0 overlap
    const h1 = makeAtom('hero-h1', 64, 144, 592, 120, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h1',
      textLineRects: [makeBoxRect(64, 144, 420, 200)],
    });
    const codeCard = makeAtom('code-card', 624, 160, 480, 260, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      hasDistinctSurface: true,
    });
    const sp8 = analyzeSpacingAndGeometry([h1, codeCard], vp);
    expect(sp8.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    // B8 right-rail: borderless h1 & h3 with different right edges -> 0 x-rail-right-drift
    const h3 = makeAtom('sub-h3', 97, 500, 448, 80, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h3',
    });
    const h1b = makeAtom('main-h1', 57, 200, 480, 100, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h1',
    });
    const r8 = analyzeRailGrid([h1b, h3], vp);
    expect(r8.findings.filter((f) => f.rule === 'x-rail-right-drift')).toHaveLength(0);

    // B9: wrapped flex-wrap heterogeneous fields -> 0 cross-row X-rail drift; floating handle -> 0 y-rail-row-misalign
    const f1 = makeAtom('f1', 40, 40, 220, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const f2 = makeAtom('f2', 272, 40, 120, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const f3 = makeAtom('f3', 40, 84, 150, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const f4 = makeAtom('f4', 202, 84, 170, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const f5 = makeAtom('f5', 265, 128, 170, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const f6 = makeAtom('f6', 40, 128, 213, 32, { subKind: 'field', wrapAxis: 'vertical', controlGroupId: 'grp-1' });
    const navItem = makeAtom('nav-item', 16, 300, 160, 40, { subKind: 'button', controlTag: 'option', regionId: 'sidebar' });
    const collapseBtn = makeAtom('collapse', 180, 310, 24, 40, { subKind: 'button', controlTag: 'icon-button', isFloatingTool: true, regionId: 'sidebar' });
    const r9 = analyzeRailGrid([f1, f2, f3, f4, f5, f6, navItem, collapseBtn], vp);
    expect(r9.findings.filter((f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift')).toHaveLength(0);
    expect(r9.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);

    // B9 sibling-gap parent scoping: cards in grid (12px gap, par-grid) vs outer section card (16px gap, par-main) -> 0 FP
    const kpi1 = makeAtom('kpi1', 40, 40, 180, 100, { kind: 'card', subKind: 'card', directParentId: 'par-grid' });
    const kpi2 = makeAtom('kpi2', 40, 152, 180, 100, { kind: 'card', subKind: 'card', directParentId: 'par-grid' });
    const chartCard = makeAtom('chart', 40, 268, 600, 200, { kind: 'card', subKind: 'card', directParentId: 'par-main' });
    const sp9 = analyzeSpacingAndGeometry([kpi1, kpi2, chartCard], vp);
    expect(sp9.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
  });

  it('C11: suppresses optical field drift when visibleRect is half-clipped and skips T1 clipped slivers', () => {
    const img = makeImage(400, 300, [255, 255, 255]);
    paintRect(img, 20, 200, 320, 232, [245, 245, 245]);
    paintRect(img, 32, 210, 120, 218, [30, 30, 30]);
    const clippedField = makeAtom('half-field', 20, 200, 300, 32, {
      subKind: 'field',
      hasDistinctSurface: true,
      visibleRect: makeBoxRect(20, 200, 320, 219),
    });
    const opt = analyzePillOpticalAlignment([clippedField], img, 1, 'px');
    expect(opt.findings.filter((f) => f.rule === 'field-text-optical-drift')).toHaveLength(0);

    // T1: 792x32 tree row clipped at viewport bottom to 792x1 -> 0 T1 item; genuine 12x12 clear button -> MUST fire T1!
    const headings = Array.from({ length: 6 }, (_, i) =>
      makeAtom(`h-${i}`, 20, 20 + i * 50, 200, 24, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
    );
    const treeRow = makeAtom('tree-row', 40, 767, 792, 32, {
      role: 'treeitem',
      tag: 'div',
      visibleRect: makeBoxRect(40, 767, 832, 768),
    });
    const treePrev = makeAtom('tree-prev', 40, 735, 792, 32, { role: 'treeitem', tag: 'div' });
    const clearBtn = makeAtom('clear-btn', 300, 400, 12, 12, { tag: 'button' });
    const inputPeer = makeAtom('name-input', 120, 390, 200, 32, { tag: 'input', subKind: 'field' });
    const res = analyzeAtomsAndOptical({
      viewport: { width: 1024, height: 768 },
      platform: 'web',
      atoms: [...headings, treePrev, treeRow, clearBtn, inputPeer],
      webTargets: [treePrev, treeRow, clearBtn, inputPeer],
      analyzerOptions: { guidelines: 'web-wcag' },
    });
    expect(res.guidelines?.state).toBe('measured');
    expect(
      res.guidelines?.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined)),
    ).toEqual(['#clear-btn']);
  });

  it('C13: detectAuthRedirect flags non-login -> login redirects cleanly and ignores login -> login', () => {
    const hit = detectAuthRedirect(
      'http://127.0.0.1:61094/flow/app',
      'http://127.0.0.1:61094/user/login?redirect=%2Fflow%2Fapp',
      'en',
    );
    expect(hit).toBeDefined();
    expect(hit!.redirectedFrom).toBe('http://127.0.0.1:61094/flow/app');
    expect(hit!.authRedirectWarning).toContain('Auth/login redirect detected');

    expect(
      detectAuthRedirect(
        'http://127.0.0.1:61094/user/login',
        'http://127.0.0.1:61094/user/login?tab=pwd',
        'en',
      ),
    ).toBeUndefined();
    expect(
      detectAuthRedirect(
        'https://example.test/docs',
        'https://example.test/docs/getting-started',
        'en',
      ),
    ).toBeUndefined();
  });

  it('preserves old 5-field IPC backward compatibility in unpackExtractedVisualAtomsResult', () => {
    const legacyPayload = {
      viewport: { width: 1280, height: 800 },
      atoms: [makeAtom('legacy-1', 20, 20, 100, 36)],
      stats: {
        domNodesVisited: 42,
        prunedSubtrees: 3,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        extractTimeMs: 4.2,
      },
    };
    const unpackedObj = unpackExtractedVisualAtomsResult(legacyPayload);
    const unpackedJson = unpackExtractedVisualAtomsResult(JSON.stringify(legacyPayload));
    expect(unpackedObj.atoms).toHaveLength(1);
    expect(unpackedJson.atoms).toHaveLength(1);
    expect(unpackedObj.stats.domNodesVisited).toBe(42);
  });

  it('verifies extractVisualAtomsInBrowser compiles in an empty VM context under BOTH tsx AND dist/', async () => {
    const tsxFn = vm.runInNewContext(`(${extractVisualAtomsInBrowser.toString()})`, {});
    expect(typeof tsxFn).toBe('function');

    const distPath = resolve(__dirname, '../dist/adapters/web/dom-extractor.js');
    const distMod = (await import(distPath)) as {
      extractVisualAtomsInBrowser: typeof extractVisualAtomsInBrowser;
    };
    const distFn = vm.runInNewContext(`(${distMod.extractVisualAtomsInBrowser.toString()})`, {});
    expect(typeof distFn).toBe('function');
  });

  it('C13 CLI: -V and --version print package.json version cleanly with exit 0', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as {
      version: string;
    };
    const cliPath = resolve(__dirname, '../dist/interfaces/cli.js');
    expect(execFileSync(process.execPath, [cliPath, '-V'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
    expect(execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
  });
});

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

      const extracted = unpackExtractedVisualAtomsResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      // Non-modal bottom cookie role="dialog" MUST NOT hijack rootScope: main page atoms survive!
      expect(extracted.atoms.some((a) => a.selector === '#q-btn')).toBe(true);
      expect(extracted.atoms.some((a) => a.selector === '#r-btn')).toBe(true);
      expect(extracted.atoms.some((a) => a.selector === '#e-btn')).toBe(true);
      // Cookie banner & position:absolute listbox portal are isolated in separate fixedOverlayGroupId scopes
      const qBtn = extracted.atoms.find((a) => a.selector === '#q-btn')!;
      const cookieOk = extracted.atoms.find((a) => a.selector === '#cookie-ok')!;
      const opt1 = extracted.atoms.find((a) => a.selector === '#opt-1');
      expect(qBtn.fixedOverlayGroupId).toBeUndefined();
      expect(cookieOk.fixedOverlayGroupId).toBeDefined();
      if (opt1) expect(opt1.fixedOverlayGroupId).toBeDefined();

      const analysis = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        pageMeta: extracted.pageMeta,
        opticalOcclusions: extracted.opticalOcclusions,
        decodedScreenshot: decodePng(await page.screenshot()),
        scaleFactor: 2,
      });
      // Portal options do NOT overlap base page buttons and do NOT fire pill-text-horizontal-asymmetry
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

      const extracted = unpackExtractedVisualAtomsResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const d1 = extracted.atoms.find((a) => a.selector === '#d-1');
      expect(d1?.hasDistinctSurface).toBe(false);

      const analysis = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        pageMeta: extracted.pageMeta,
        opticalOcclusions: extracted.opticalOcclusions,
        decodedScreenshot: decodePng(await page.screenshot()),
        scaleFactor: 2,
      });

      // Zero crowded FPs on Discourse transparent gradient buttons & Plate toolbar ghost buttons
      expect(analysis.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
      // Zero overflow FPs on Excalidraw absolute tooltip, phpBB text-indent:999px, and ellipsis td
      const ovSelectors = analysis.findings
        .filter((f) => f.rule === 'content-clipped-or-overflow')
        .map((f) => f.subject.selector);
      expect(ovSelectors).not.toContain('#phpbb-a');
      expect(ovSelectors).not.toContain('#td-ellipsis');
      expect(ovSelectors.some((s) => s.includes('excali'))).toBe(false);
      // Negative guard: genuine hard-clipped td WITHOUT ellipsis MUST still fire!
      expect(ovSelectors).toContain('#td-hardclip');
      // Sticky-footer half-covered field MUST NOT fire field-text-optical-drift
      expect(
        analysis.findings.some(
          (f) => f.rule === 'field-text-optical-drift' && f.subject.selector === '#half-field',
        ),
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
});
