import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectAuthRedirect,
  scanUrls,
  VIEWPORT_PRESETS,
} from '../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { unpackExtractedVisualAtomsResult } from '../src/adapters/web/extractor/wire/decode.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../src/core/optical/measure-pill.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng, type PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';
import { buildHtmlReport } from '../src/report/html-report.js';

const REPO_ROOT = resolve(__dirname, '..');
let sharedTempBuildRoot: string | null = null;

function ensureTempDistDir(): string {
  if (sharedTempBuildRoot) return join(sharedTempBuildRoot, 'dist');
  const root = mkdtempSync(join(tmpdir(), 'caliper-wave5-build-'));
  const distDir = join(root, 'dist');
  copyFileSync(join(REPO_ROOT, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'));
  execFileSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts/build-linked.mjs'), '--outDir', distDir],
    { cwd: REPO_ROOT, stdio: 'pipe' },
  );
  sharedTempBuildRoot = root;
  return distDir;
}

afterAll(() => {
  if (sharedTempBuildRoot) {
    rmSync(sharedTempBuildRoot, { recursive: true, force: true });
    sharedTempBuildRoot = null;
  }
});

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
    // B6: transparent 40x40 icon buttons with non-colliding centered icons -> 0 overlap under screenshot;
    // opaque solid buttons overlapping -> MUST fire!
    const swatchImg = makeImage(520, 200, [255, 255, 255]);
    paintRect(swatchImg, 112, 112, 128, 128, [30, 30, 30]);
    paintRect(swatchImg, 148, 112, 164, 128, [30, 30, 30]);
    paintRect(swatchImg, 300, 100, 420, 136, [37, 99, 235]);
    paintRect(swatchImg, 390, 130, 450, 166, [220, 38, 38]);
    const swatchA = makeAtom('swatch-a', 100, 100, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const swatchB = makeAtom('swatch-b', 136, 100, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const solidA = makeAtom('solid-a', 300, 100, 120, 36, { controlTag: 'button', hasDistinctSurface: true });
    const solidB = makeAtom('solid-b', 390, 130, 60, 36, { controlTag: 'button', hasDistinctSurface: true });
    const sp6 = analyzeAtomsAndOptical({
      atoms: [swatchA, swatchB, solidA, solidB],
      viewport: vp,
      decodedScreenshot: swatchImg,
      scaleFactor: 1,
    });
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
    expect(
      detectAuthRedirect(
        'https://example.test/docs/getting-started',
        'https://example.test/docs/auth/config',
        'en',
      ),
    ).toBeUndefined();
  });

  it('Codex #1, #5, #6a/b, #7c, #8a/b/c/e: unit regressions for adversarial review counterexamples', () => {
    // #1 SDK: 1024x768 with 6 h2s + full 12x12 at (40,744) + clipped 32x32 at (30,757) with visibleRect
    const h2s = Array.from({ length: 6 }, (_, i) =>
      makeAtom(`r1-h-${i}`, 20, 20 + i * 50, 200, 24, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
    );
    const full12 = makeAtom('full-12', 40, 744, 12, 12, { tag: 'button' });
    const clipped32 = makeAtom('clipped-32', 30, 757, 32, 32, {
      tag: 'button',
      visibleRect: makeBoxRect(30, 757, 62, 768),
    });
    const r1 = analyzeAtomsAndOptical({
      viewport: { width: 1024, height: 768 },
      platform: 'web',
      atoms: [...h2s, full12, clipped32],
      webTargets: [full12, clipped32],
      analyzerOptions: { guidelines: 'web-wcag' },
    });
    expect(
      r1.guidelines?.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined)),
    ).toEqual(['#full-12']);

    // #5: 160x44pt native AX frame (hasDistinctSurface unset) containing centered 96x24 blue pill & left-shifted 48x10 white text -> MUST refine & report 16pt asymmetry!
    const axImg = makeImage(240, 100, [255, 255, 255]);
    // Centered 96x24 blue pill inside [20..180, 20..64]: x=52..148, y=30..54
    paintRect(axImg, 52, 30, 148, 54, [37, 99, 235]);
    // Left-shifted 48x10 white text: L=16 (x=68..116), R=32 (148-116=32) -> Δ=16pt
    paintRect(axImg, 68, 37, 116, 47, [255, 255, 255]);
    const nativeAxAtom = makeAtom('ios-ax-pill', 20, 20, 160, 44, {
      subKind: 'pill',
      controlTag: 'pill',
      isPillCandidate: true,
      text: 'Action',
    });
    const r5 = analyzePillOpticalAlignment([nativeAxAtom], axImg, 1, 'pt');
    expect(r5.measurements).toHaveLength(1);
    expect(r5.measurements[0].metrics.pillRect.width).toBe(96);
    expect(
      r5.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'ios-ax-pill'),
    ).toBe(true);

    // #6a: two 48x48 transparent buttons with 12px 1px-stroke plus icons 5px apart (43px overlap) -> MUST fire element-overlap!
    const plusImg = makeImage(240, 200, [255, 255, 255]);
    // Plus 1 centered at (44, 44) inside [20..68, 20..68]
    paintRect(plusImg, 38, 44, 50, 45, [20, 20, 20]);
    paintRect(plusImg, 44, 38, 45, 50, [20, 20, 20]);
    // Plus 2 centered at (49, 44) inside [25..73, 20..68]
    paintRect(plusImg, 43, 44, 55, 45, [20, 20, 20]);
    paintRect(plusImg, 49, 38, 50, 50, [20, 20, 20]);
    const plusA = makeAtom('plus-a', 20, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const plusB = makeAtom('plus-b', 25, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const r6a = analyzeAtomsAndOptical({
      atoms: [plusA, plusB],
      viewport: { width: 240, height: 200 },
      decodedScreenshot: plusImg,
      scaleFactor: 1,
    });
    expect(r6a.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    // #6b: two 40x40 transparent buttons with 38x38 solid SVGs and -6px margin (4px real ink overlap) -> MUST fire element-overlap!
    const solidSvgImg = makeImage(240, 200, [255, 255, 255]);
    paintRect(solidSvgImg, 21, 21, 59, 59, [30, 41, 59]);
    paintRect(solidSvgImg, 55, 21, 93, 59, [30, 41, 59]);
    const svgA = makeAtom('svg-a', 20, 20, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const svgB = makeAtom('svg-b', 54, 20, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const r6b = analyzeAtomsAndOptical({
      atoms: [svgA, svgB],
      viewport: { width: 240, height: 200 },
      decodedScreenshot: solidSvgImg,
      scaleFactor: 1,
    });
    expect(r6b.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    // #7c: 4 uniform rows (fixed 120px span + button with 12/12/18/12 left offsets) -> MUST fire 6px x-rail-left-drift!
    const uniformRows = [
      makeAtom('u-1', 152, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-2', 152, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-3', 158, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-4', 152, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    const r7cUniform = analyzeRailGrid(uniformRows, { width: 800, height: 600 });
    expect(
      r7cUniform.findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'u-3'),
    ).toBe(true);
    // Variable-width preceding flow text (juejin pattern) -> MUST NOT fire x-rail-left-drift!
    const varRows = [
      makeAtom('v-1', 152, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('v-2', 152, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('v-3', 158, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 126 }),
      makeAtom('v-4', 152, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    const r7cVar = analyzeRailGrid(varRows, { width: 800, height: 600 });
    expect(r7cVar.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

    // #8a: 8x8 icon at (8, 6) inside radius-20 160x40 pill -> MUST NOT be rejected as corner AA, MUST fire icon-text-misalign!
    const pill8a = makeImage(260, 100, [255, 255, 255]);
    paintRect(pill8a, 40, 20, 200, 60, [30, 41, 59]);
    // 8x8 icon at (40+8, 20+6) = [48..56, 26..34] (centerY=30), text at [68..148, 34..46] (centerY=40) -> 10px vertical misalign!
    paintRect(pill8a, 48, 26, 56, 34, [255, 255, 255]);
    paintRect(pill8a, 68, 34, 148, 46, [255, 255, 255]);
    const atom8a = makeAtom('pill-8a', 40, 20, 160, 40, {
      subKind: 'pill',
      controlTag: 'pill',
      isPillCandidate: true,
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      borderRadiusPx: 20,
      text: 'Settings',
    });
    const r8a = analyzePillOpticalAlignment([atom8a], pill8a, 1, 'px');
    expect(r8a.findings.some((f) => f.rule === 'icon-text-misalign')).toBe(true);

    // #8b: explicitly centered menuitem (`isLeftAlignedContent: false`) with skewed padding -> MUST fire horizontal asymmetry!
    const menuImg = makeImage(260, 80, [255, 255, 255]);
    paintRect(menuImg, 20, 20, 200, 56, [241, 245, 249]);
    paintRect(menuImg, 100, 32, 160, 44, [17, 24, 39]); // L=80, R=40 -> Δ=40px
    const centeredMenuItem = makeAtom('centered-mi', 20, 20, 180, 36, {
      subKind: 'button',
      role: 'menuitem',
      isPillCandidate: true,
      hasDistinctSurface: true,
      isLeftAlignedContent: false,
      text: 'Menu Item',
    });
    const r8b = analyzePillOpticalAlignment([centeredMenuItem], menuImg, 1, 'px');
    expect(r8b.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry')).toBe(true);

    // #8c: Braille and circled digits (`➊`) MUST NOT be treated as decorative-symbol-only -> MUST fire low-contrast-text!
    const symImg = makeImage(260, 80, [255, 255, 255]);
    paintRect(symImg, 20, 20, 100, 52, [245, 245, 245]);
    paintRect(symImg, 36, 30, 84, 42, [190, 190, 190]);
    paintRect(symImg, 120, 20, 200, 52, [245, 245, 245]);
    paintRect(symImg, 146, 30, 174, 42, [190, 190, 190]);
    const brailleAtom = makeAtom('braille-btn', 20, 20, 80, 32, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '⠓⠑⠇⠇⠕',
    });
    const circledAtom = makeAtom('circled-btn', 120, 20, 80, 32, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '➊',
    });
    const r8c = analyzePillOpticalAlignment([brailleAtom, circledAtom], symImg, 1, 'px');
    expect(
      r8c.findings.filter((f) => f.rule === 'low-contrast-text').map((f) => f.subject.id),
    ).toEqual(['braille-btn', 'circled-btn']);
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

    const distPath = pathToFileURL(join(ensureTempDistDir(), 'adapters/web/programs/extractVisualAtomsInBrowser.js')).href;
    const distMod = (await import(distPath)) as {
      extractVisualAtomsInBrowser: typeof extractVisualAtomsInBrowser;
    };
    const distFn = vm.runInNewContext(`(${distMod.extractVisualAtomsInBrowser.toString()})`, {});
    expect(typeof distFn).toBe('function');
  }, 30_000);

  it('C13 CLI: -V and --version print package.json version only at top level (not inside subcommands)', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as {
      version: string;
    };
    const cliPath = join(ensureTempDistDir(), 'interfaces/cli.js');
    expect(execFileSync(process.execPath, [cliPath, '-V'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
    expect(execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
    // #8e: `caliper scan --json --version` must NOT hijack to print version with exit 0
    expect(() =>
      execFileSync(process.execPath, [cliPath, 'scan', '--json', '--version'], {
        encoding: 'utf8',
        stdio: 'pipe',
      }),
    ).toThrow();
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

  it('Codex #1, #2a/b/c, #3, #4a/b/c, #6c, #7a/b, #8b: real Chromium counterexample regressions', async () => {
    // #1: 1024x768 with 6 h2s + full 12x12 at (40,744) + clipped 32x32 at (30,757) -> full warns, clipped does not
    const p1 = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p1.setContent(`<!doctype html><style>
        body, button { margin: 0; border: 0; padding: 0; }
        h2 { margin: 16px; }
        #full { position: fixed; left: 40px; top: 744px; width: 12px; height: 12px; background: #111; }
        #clipped { position: fixed; left: 30px; top: 757px; width: 32px; height: 32px; background: #2563eb; }
      </style>${'<h2>Heading</h2>'.repeat(6)}<button id="full"></button><button id="clipped"></button>`);
      const ex1 = unpackExtractedVisualAtomsResult(
        await p1.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(ex1.webTargets?.map((t) => t.selector)).toEqual(['#full', '#clipped']);
      const res1 = analyzeAtomsAndOptical({
        ...ex1,
        platform: 'web',
        analyzerOptions: { guidelines: 'web-wcag' },
      });
      expect(res1.guidelines?.state).toBe('measured');
      expect(
        res1.guidelines?.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined)),
      ).toEqual(['#full']);
    } finally {
      await p1.close();
    }

    // #2a (wider inner ellipsis span clipped by 130px ancestor), #2b (105px text-indent in 260px box),
    // #2c (overflow:hidden parent clipping -11px transparent icon), #3 (<aside> 400 items + interior Edit overlap + edge handle),
    // #6c (plain position:absolute z-index:100 inside position:relative parent), #7a (5 <li><article> cards),
    // #7b (button inside position:absolute shell inside flex-wrap), #8b (centered menuitem)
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

      const ex2 = unpackExtractedVisualAtomsResult(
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

      const ovSelectors = res2.findings
        .filter((f) => f.rule === 'content-clipped-or-overflow')
        .map((f) => f.subject.selector);
      expect(ovSelectors).toContain('#outer-130');
      expect(ovSelectors).toContain('#indent-260');
      expect(ovSelectors).toContain('#clip-icon');

      // #3: interior Edit button is NOT isFloatingTool/isEdgeHandle and overlaps #aside-flow
      const asideEdit = ex2.atoms.find((a) => a.selector === '#aside-edit')!;
      const asideEdge = ex2.atoms.find((a) => a.selector === '#aside-edge')!;
      expect(asideEdit.isFloatingTool).toBeUndefined();
      expect(asideEdit.isEdgeHandle).toBeUndefined();
      expect(asideEdge.isEdgeHandle).toBe(true);
      expect(
        res2.findings.some(
          (f) =>
            f.rule === 'element-overlap' &&
            [f.subject.selector, f.anchor.selector].includes('#aside-edit') &&
            [f.subject.selector, f.anchor.selector].includes('#aside-flow'),
        ),
      ).toBe(true);

      // #6c: plain position:absolute z-index:100 inside position:relative is NOT isolated -> overlap fires!
      const relAbsBtn = ex2.atoms.find((a) => a.selector === '#rel-abs-btn');
      expect(relAbsBtn?.fixedOverlayGroupId).toBeUndefined();
      expect(
        res2.findings.some(
          (f) =>
            f.rule === 'element-overlap' &&
            [f.subject.selector, f.anchor.selector].includes('#rel-sib'),
        ),
      ).toBe(true);

      // #7a: 5 <li><article> cards with 12/12/28/12 gaps fire sibling-gap-inconsistent!
      expect(res2.findings.some((f) => f.rule === 'sibling-gap-inconsistent')).toBe(true);

      // #7b: button inside position:absolute shell inside flex-wrap does NOT inherit wrapAxis!
      const absShellBtn = ex2.atoms.find((a) => a.selector === '#abs-shell-btn')!;
      expect(absShellBtn.wrapAxis).toBeUndefined();

      // #8b: centered menuitem with padding-left:48px fires pill-text-horizontal-asymmetry!
      expect(
        res2.findings.some(
          (f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.selector === '#centered-mi',
        ),
      ).toBe(true);
    } finally {
      await p2.close();
    }

    // #6a & #6b real Chromium SVG icon collisions + tldraw-style 15x15 child icon separation
    const p6 = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await p6.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; }
        body { background: #fff; }
        .t-icon { position: absolute; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        #plus-1 { left: 20px; top: 20px; width: 48px; height: 48px; }
        #plus-2 { left: 25px; top: 20px; width: 48px; height: 48px; }
        #solid-1 { left: 20px; top: 120px; width: 40px; height: 40px; }
        #solid-2 { left: 54px; top: 120px; width: 40px; height: 40px; }
        #tldraw-bar { position: absolute; left: 20px; top: 220px; width: 120px; height: 44px; background: #edf0f2; }
        #td-1 { left: 22px; top: 222px; width: 40px; height: 40px; }
        #td-2 { left: 58px; top: 222px; width: 40px; height: 40px; }
      </style>
      <button id="plus-1" class="t-icon" aria-label="Add A"><svg width="12" height="12"><path d="M6 0v12M0 6h12" stroke="#111" stroke-width="1"/></svg></button>
      <button id="plus-2" class="t-icon" aria-label="Add B"><svg width="12" height="12"><path d="M6 0v12M0 6h12" stroke="#111" stroke-width="1"/></svg></button>
      <button id="solid-1" class="t-icon" aria-label="Solid A"><svg width="38" height="38"><rect width="38" height="38" fill="#0f172a"/></svg></button>
      <button id="solid-2" class="t-icon" aria-label="Solid B"><svg width="38" height="38"><rect width="38" height="38" fill="#0f172a"/></svg></button>
      <div id="tldraw-bar"></div>
      <button id="td-1" class="t-icon" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="td-2" class="t-icon" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>`);
      const ex6 = unpackExtractedVisualAtomsResult(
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
      const ovPairs = res6.findings
        .filter((f) => f.rule === 'element-overlap')
        .map((f) => [f.anchor.selector, f.subject.selector].sort().join('+'));
      expect(ovPairs).toContain('#plus-1+#plus-2');
      expect(ovPairs).toContain('#solid-1+#solid-2');
      expect(ovPairs).not.toContain('#td-1+#td-2');
    } finally {
      await p6.close();
    }

    // #4a (fullscreen scrim + transparent wrapper + bottom-right 350x120 aria-modal=true),
    // #4b (1024x768 with 280x510 aria-modal=false corner banner must NOT hijack rootScope),
    // #4c (native dialog.showModal() without role="dialog" scopes to modal dialog)
    const p4a = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p4a.setContent(`<!doctype html><style>
        body { margin: 0; }
        #bg-btn { margin: 40px; width: 120px; height: 36px; }
        #scrim { position: fixed; inset: 0; background: rgba(0,0,0,0.45); z-index: 40; }
        #wrapper { position: fixed; inset: 0; background: transparent; z-index: 50; }
        #modal-br { position: fixed; right: 16px; bottom: 16px; width: 350px; height: 120px; background: #fff; border-radius: 8px; padding: 16px; }
      </style>
      <main><button id="bg-btn">Background</button></main>
      <div id="scrim"></div>
      <div id="wrapper">
        <div id="modal-br" role="dialog" aria-modal="true"><button id="modal-ok">Confirm</button></div>
      </div>`);
      const ex4a = unpackExtractedVisualAtomsResult(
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
        body { margin: 0; }
        #main-cta { margin: 40px; width: 140px; height: 36px; }
        #corner-banner { position: fixed; right: 16px; bottom: 16px; width: 280px; height: 510px; background: #fff; border: 1px solid #cbd5e1; z-index: 40; }
      </style>
      <main><button id="main-cta">Main CTA</button></main>
      <div id="corner-banner" role="dialog" aria-modal="false"><button id="banner-ok">Got it</button></div>`);
      const ex4b = unpackExtractedVisualAtomsResult(
        await p4b.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ex4b.atoms.some((a) => a.selector === '#main-cta')).toBe(true);
    } finally {
      await p4b.close();
    }

    const p4c = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await p4c.setContent(`<!doctype html><style>
        body { margin: 0; }
        #page-btn { margin: 40px; width: 140px; height: 36px; }
        dialog { width: 320px; height: 180px; padding: 20px; }
      </style>
      <main><button id="page-btn">Behind Modal</button></main>
      <dialog id="native-dlg"><button id="dlg-btn">Inside Native Dialog</button></dialog>
      <script>document.getElementById('native-dlg').showModal();</script>`);
      const ex4c = unpackExtractedVisualAtomsResult(
        await p4c.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ex4c.atoms.some((a) => a.selector === '#dlg-btn')).toBe(true);
      expect(ex4c.atoms.some((a) => a.selector === '#page-btn')).toBe(false);
    } finally {
      await p4c.close();
    }
  });

  it('Codex Round 2 #1-#7: dialog:modal stacking & small 260x72, fixed <main> backdrop guard, painted ::before icon-button, init --version guard, 0.25px hitRect clip, OAuth/OIDC redirects, DPR-3 thin strokes, opposite-direction rail shift, and -130px text-indent', async () => {
    // #4 CLI: `caliper init --version` and `caliper init --force --version` must reject without touching disk
    const cliPath = join(ensureTempDistDir(), 'interfaces/cli.js');
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-init-guard-'));
    try {
      const cfgPath = join(tmpDir, 'caliper.config.json');
      expect(() =>
        execFileSync(process.execPath, [cliPath, 'init', '--version'], {
          cwd: tmpDir,
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow();
      expect(existsSync(cfgPath)).toBe(false);

      writeFileSync(cfgPath, '{"sentinel":true}\n', 'utf8');
      expect(() =>
        execFileSync(process.execPath, [cliPath, 'init', '--force', '--version'], {
          cwd: tmpDir,
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow();
      expect(readFileSync(cfgPath, 'utf8')).toBe('{"sentinel":true}\n');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // #6: OAuth/OIDC authorization endpoints detected; docs paths still excluded
    expect(
      detectAuthRedirect('https://app.example.test/dashboard', 'https://auth.example.test/authorize?client_id=1', 'en'),
    ).toBeDefined();
    expect(
      detectAuthRedirect('https://app.example.test/dashboard', 'https://auth.example.test/oauth/authorize?client_id=1', 'en'),
    ).toBeDefined();
    expect(
      detectAuthRedirect(
        'https://app.example.test/dashboard',
        'https://sso.example.test/realms/acme/protocol/openid-connect/auth?client_id=1',
        'en',
      ),
    ).toBeDefined();
    expect(
      detectAuthRedirect('https://example.test/docs', 'https://example.test/docs/auth/config', 'en'),
    ).toBeUndefined();
    expect(
      detectAuthRedirect('https://example.test/docs', 'https://example.test/docs/oauth/authorize', 'en'),
    ).toBeUndefined();

    // #7a: DPR 3 thin 1-physical-px SVG plus icon inside 48x48 transparent buttons (5px apart) MUST fire!
    const dpr3 = 3;
    const dpr3Img = makeImage(240 * dpr3, 200 * dpr3, [255, 255, 255]);
    // 12 CSS px = 36 phys px, crisp 1-phys-px cross centered inside button A [20..68] (center 44*3=132)
    paintRect(dpr3Img, 38 * dpr3, 44 * dpr3, 50 * dpr3, 44 * dpr3 + 1, [20, 20, 20]);
    paintRect(dpr3Img, 44 * dpr3, 38 * dpr3, 44 * dpr3 + 1, 50 * dpr3, [20, 20, 20]);
    const dpr3A = makeAtom('dpr3-a', 20, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const dpr3B = makeAtom('dpr3-b', 25, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const r7a = analyzeAtomsAndOptical({
      atoms: [dpr3A, dpr3B],
      viewport: { width: 240, height: 200 },
      decodedScreenshot: dpr3Img,
      scaleFactor: dpr3,
    });
    expect(r7a.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    // #7b: opposite-direction shift (text shorter -6px: 120->114, button shifted RIGHT +6px: 132->138) MUST fire!
    const oppRows = [
      makeAtom('opp-1', 132, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('opp-2', 132, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('opp-3', 138, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 114 }),
      makeAtom('opp-4', 132, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    const r7b = analyzeRailGrid(oppRows, { width: 800, height: 600 });
    expect(
      r7b.findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'opp-3'),
    ).toBe(true);

    // #1a: small 260x72 native dialog:modal without role="dialog" scopes cleanly (no arbitrary 120x90 cutoff)
    const pSmallModal = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pSmallModal.setContent(`<!doctype html><style>
        body { margin: 0; }
        #bg-small { margin: 40px; width: 140px; height: 36px; }
        dialog { width: 260px; height: 72px; padding: 12px; }
      </style>
      <main><button id="bg-small">Behind</button></main>
      <dialog id="small-dlg"><button id="small-ok">Confirm</button></dialog>
      <script>document.getElementById('small-dlg').showModal();</script>`);
      const exSmall = unpackExtractedVisualAtomsResult(
        await pSmallModal.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(exSmall.atoms.some((a) => a.selector === '#small-ok')).toBe(true);
      expect(exSmall.atoms.some((a) => a.selector === '#bg-small')).toBe(false);
    } finally {
      await pSmallModal.close();
    }

    // #1b: two stacked dialog:modal elements opened in reverse DOM order (lower inert one has z-index:99)
    // MUST pick the true topmost active modal & extract webTargets inside it!
    const pStack = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pStack.setContent(`<!doctype html><style>
        body { margin: 0; }
        #d-top { position: fixed; inset: 40px auto auto 40px; width: 240px; height: 80px; z-index: 1; padding: 12px; }
        #d-low { position: fixed; inset: 40px auto auto 360px; width: 240px; height: 80px; z-index: 99; padding: 12px; }
      </style>
      <dialog id="d-top"><button id="top-btn">Top Active</button></dialog>
      <dialog id="d-low"><button id="low-btn">Lower Inert</button></dialog>
      <script>
        document.getElementById('d-low').showModal();
        document.getElementById('d-top').showModal();
      </script>`);
      const exStack = unpackExtractedVisualAtomsResult(
        await pStack.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exStack.atoms.some((a) => a.selector === '#top-btn')).toBe(true);
      expect(exStack.atoms.some((a) => a.selector === '#low-btn')).toBe(false);
      expect(exStack.webTargets?.map((t) => t.selector)).toEqual(['#top-btn']);
    } finally {
      await pStack.close();
    }

    // #2: fullscreen position:fixed <main> must NEVER be mistaken for a modal backdrop scrim
    const pFixedMain = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pFixedMain.setContent(`<!doctype html><style>
        body { margin: 0; }
        main { position: fixed; inset: 0; background: #f8fafc; padding: 24px; }
        #app-btn { width: 140px; height: 36px; }
        #corner-dlg { position: fixed; right: 16px; bottom: 16px; width: 320px; height: 120px; background: #fff; border: 1px solid #cbd5e1; z-index: 20; }
      </style>
      <main><button id="app-btn">App Action</button></main>
      <div id="corner-dlg" role="dialog" aria-modal="true"><button id="dlg-close">Close</button></div>`);
      const exFixedTrue = unpackExtractedVisualAtomsResult(
        await pFixedMain.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(exFixedTrue.atoms.some((a) => a.selector === '#app-btn')).toBe(true);

      await pFixedMain.evaluate(() => {
        document.getElementById('corner-dlg')?.setAttribute('aria-modal', 'false');
      });
      const exFixedFalse = unpackExtractedVisualAtomsResult(
        await pFixedMain.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(exFixedFalse.atoms.some((a) => a.selector === '#app-btn')).toBe(true);
    } finally {
      await pFixedMain.close();
    }

    // #3: painted ::before (content:"", blue circle) inside transparent 40x40 icon buttons overlapping 11px MUST fire!
    // #7c: -130px text-indent inside 120px overflow:hidden box MUST fire content-clipped-or-overflow!
    const pPseudo = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pPseudo.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        body { background: #fff; }
        .p-btn { position: absolute; top: 30px; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .p-btn::before { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: #2563eb; z-index: 0; }
        .p-btn svg { position: relative; z-index: 1; }
        #pb-1 { left: 30px; }
        #pb-2 { left: 59px; }
        #neg-indent { position: absolute; left: 30px; top: 120px; width: 120px; overflow: hidden; white-space: nowrap; text-indent: -130px; border: 1px solid #cbd5e1; }
      </style>
      <button id="pb-1" class="p-btn" aria-label="One"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#fff"/></svg></button>
      <button id="pb-2" class="p-btn" aria-label="Two"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#fff"/></svg></button>
      <div id="neg-indent">Hidden left-shifted label text that still overflows past the 120px right boundary</div>`);
      const exPseudo = unpackExtractedVisualAtomsResult(
        await pPseudo.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const resPseudo = analyzeAtomsAndOptical({
        atoms: exPseudo.atoms,
        viewport: exPseudo.viewport,
        pageMeta: exPseudo.pageMeta,
        opticalOcclusions: exPseudo.opticalOcclusions,
        decodedScreenshot: decodePng(await pPseudo.screenshot()),
        scaleFactor: 2,
      });
      expect(
        resPseudo.findings.some(
          (f) =>
            f.rule === 'element-overlap' &&
            [f.anchor.selector, f.subject.selector].sort().join('+') === '#pb-1+#pb-2',
        ),
      ).toBe(true);
      expect(
        resPseudo.findings.some(
          (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#neg-indent',
        ),
      ).toBe(true);
    } finally {
      await pPseudo.close();
    }

    // #5: sub-pixel 0.25px clip on two 32x24 buttons at top=720.25/744.25 in 768px viewport -> 0 T1 FP!
    const pSubpx = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pSubpx.setContent(`<!doctype html><style>
        body, button { margin: 0; border: 0; padding: 0; }
        h2 { margin: 16px; }
        #sub-1 { position: fixed; left: 40px; top: 720.25px; width: 32px; height: 24px; background: #111; }
        #sub-2 { position: fixed; left: 40px; top: 744.25px; width: 32px; height: 24px; background: #2563eb; }
      </style>${'<h2>Heading</h2>'.repeat(6)}<button id="sub-1"></button><button id="sub-2"></button>`);
      const exSubpx = unpackExtractedVisualAtomsResult(
        await pSubpx.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      const sub2 = exSubpx.webTargets?.find((t) => t.selector === '#sub-2');
      expect(sub2?.hitRect?.height).toBeCloseTo(24, 2);
      const resSubpx = analyzeAtomsAndOptical({
        ...exSubpx,
        platform: 'web',
        analyzerOptions: { guidelines: 'web-wcag' },
      });
      expect(resSubpx.guidelines?.state).toBe('measured');
      expect(resSubpx.guidelines?.items).toEqual([]);
    } finally {
      await pSubpx.close();
    }
  });

  it('Codex Round 3 #1-#4: modal wrapper internal landmarks, nested showModal(), icon-only showModal() parity, transparent ::before border/shadow, and symmetric /docs/ + hash auth redirects', async () => {
    // #4: Symmetric /docs/ & hash route handling in detectAuthRedirect
    expect(
      detectAuthRedirect('https://app.example.test/docs/authorize', 'https://app.example.test/login', 'en'),
    ).toBeDefined();
    expect(
      detectAuthRedirect('https://app.example.test/dashboard', 'https://app.example.test/#/docs/authorize', 'en'),
    ).toBeUndefined();
    expect(
      detectAuthRedirect('https://app.example.test/dashboard', 'https://app.example.test/#/user/login?next=/dashboard', 'en'),
    ).toBeDefined();

    // #1: Fullscreen wrapper enclosing dialogEl that contains its own <header>/<section>/<footer> MUST still scope to dialogEl
    const pWrapLm = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pWrapLm.setContent(`<!doctype html><style>
        body { margin: 0; }
        #bg-lm-btn { margin: 40px; width: 140px; height: 36px; }
        #wrap-lm { position: fixed; inset: 0; background: rgba(0,0,0,0.4); z-index: 50; }
        #dlg-lm { position: fixed; right: 16px; bottom: 16px; width: 320px; height: 140px; background: #fff; padding: 12px; }
      </style>
      <main><button id="bg-lm-btn">Background</button></main>
      <div id="wrap-lm">
        <div id="dlg-lm" role="dialog" aria-modal="true">
          <header><h3>Confirm</h3></header>
          <section><p>Proceed?</p></section>
          <footer><button id="dlg-lm-ok">OK</button></footer>
        </div>
      </div>`);
      const exWrapLm = unpackExtractedVisualAtomsResult(
        await pWrapLm.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(exWrapLm.atoms.some((a) => a.selector === '#dlg-lm-ok')).toBe(true);
      expect(exWrapLm.atoms.some((a) => a.selector === '#bg-lm-btn')).toBe(false);
    } finally {
      await pWrapLm.close();
    }

    // #2a: Nested showModal() (<dialog id="outer-m"> containing <dialog id="inner-m">) MUST scope strictly to #inner-m
    const pNested = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pNested.setContent(`<!doctype html><style>
        body { margin: 0; }
        #outer-m { width: 400px; height: 240px; padding: 16px; }
        #inner-m { width: 240px; height: 100px; padding: 12px; }
      </style>
      <dialog id="outer-m">
        <button id="outer-btn">Outer Action</button>
        <dialog id="inner-m"><button id="inner-btn">Inner Confirm</button></dialog>
      </dialog>
      <script>
        document.getElementById('outer-m').showModal();
        document.getElementById('inner-m').showModal();
      </script>`);
      const exNested = unpackExtractedVisualAtomsResult(
        await pNested.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exNested.atoms.some((a) => a.selector === '#inner-btn')).toBe(true);
      expect(exNested.atoms.some((a) => a.selector === '#outer-btn')).toBe(false);
      expect(exNested.webTargets?.map((t) => t.selector)).toEqual(['#inner-btn']);
    } finally {
      await pNested.close();
    }

    // #2b: Icon-only 260x89 showModal() isolates T0 background identically to text showModal() AND keeps T1 normal confidence
    const pIconModal = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await pIconModal.setContent(`<!doctype html><style>
        body { margin: 0; }
        #bg-icon-btn { margin: 40px; width: 140px; height: 36px; }
        #icon-dlg { width: 260px; height: 89px; padding: 12px; display: flex; gap: 2px; align-items: center; }
        #icon-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; }
      </style>
      <main><button id="bg-icon-btn">Background</button></main>
      <dialog id="icon-dlg">
        <button id="ico-1" aria-label="Approve"></button>
        <button id="ico-2" aria-label="Reject"></button>
      </dialog>
      <script>document.getElementById('icon-dlg').showModal();</script>`);
      const exIcon = unpackExtractedVisualAtomsResult(
        await pIconModal.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const }),
      );
      expect(exIcon.atoms.some((a) => a.selector === '#bg-icon-btn')).toBe(false);
      expect(exIcon.webTargets?.map((t) => t.selector)).toEqual(['#ico-1', '#ico-2']);
      const resIconOff = analyzeAtomsAndOptical({
        ...exIcon,
        platform: 'web',
        analyzerOptions: { guidelines: 'off' },
      });
      const resIcon = analyzeAtomsAndOptical({
        ...exIcon,
        platform: 'web',
        analyzerOptions: { guidelines: 'web-wcag' },
      });
      expect(resIcon.coverage?.extractionConfidence).toBe('low-coverage');
      expect(resIcon.coverage?.extractionConfidence).toBe(resIconOff.coverage?.extractionConfidence);
      expect(resIcon.metrics.gridScore).toBe(resIconOff.metrics.gridScore);
      expect(resIcon.guidelines?.state).toBe('measured');
      expect(resIcon.guidelines?.items).toHaveLength(2);
    } finally {
      await pIconModal.close();
    }

    // #3: Transparent border & box-shadow on ::before MUST NOT count as painted surface (keeps 15x15 icon separation)
    const pTransPseudo = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pTransPseudo.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; }
        body { background: #fff; }
        .tp-bar { position: absolute; left: 20px; top: 20px; width: 120px; height: 44px; background: #edf0f2; }
        .tp-btn { position: absolute; top: 22px; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .tp-btn::before { content: ""; position: absolute; inset: 2px; border: 1px solid transparent; box-shadow: 0 0 0 1px transparent; background: transparent; }
        #tp-1 { left: 22px; }
        #tp-2 { left: 58px; }
      </style>
      <div class="tp-bar"></div>
      <button id="tp-1" class="tp-btn" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="tp-2" class="tp-btn" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>`);
      const exTp = unpackExtractedVisualAtomsResult(
        await pTransPseudo.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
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
  });

  it('Codex Round 4 #1-#4: T0/HTML score invariance across guidelines off vs web-wcag, native 1-atom invariance, exploreLayers modal T1, non-enumerable scopedToModal IPC guard, and CSS Color 4 / multi-layer boxShadow in isPaintedPseudo', async () => {
    // #3: Non-enumerable invalid scopedToModal on direct-object IPC MUST be rejected
    for (const badVal of ['yes', null, 1]) {
      const poisonedPageMeta: Record<string, unknown> = {};
      Object.defineProperty(poisonedPageMeta, 'scopedToModal', {
        value: badVal,
        enumerable: false,
      });
      const payload = {
        viewport: { width: 1024, height: 768 },
        atoms: [],
        pageMeta: poisonedPageMeta,
        stats: {
          domNodesVisited: 5,
          prunedSubtrees: 0,
          tableRowsSampled: 0,
          virtualItemsSampled: 0,
          extractTimeMs: 1,
        },
      };
      expect(() => unpackExtractedVisualAtomsResult(payload)).toThrow(TypeError);
    }

    // #1b: Native iOS / Android / macOS 1-atom inputs MUST stay low-coverage even with pageMeta.scopedToModal=true
    for (const [platform, unit] of [
      ['ios', 'pt'],
      ['android', 'dp'],
      ['macos', 'pt'],
    ] as const) {
      const oneAtom = makeAtom(`nat-${platform}`, 20, 20, 40, 40, { controlTag: 'button' });
      const natRes = analyzeAtomsAndOptical({
        viewport: { width: 390, height: 844 },
        platform,
        unit,
        atoms: [oneAtom],
        pageMeta: { scopedToModal: true },
        analyzerOptions: { guidelines: 'auto' },
      });
      expect(natRes.coverage?.extractionConfidence).toBe('low-coverage');
    }

    // #1a + #2: 0-atom 260x90 modal + 100-score page: HTML average score & T0 extractionConfidence
    // MUST be 100% invariant between guidelines='off' vs guidelines='web-wcag', AND exploreLayers=true
    // on the same modal MUST keep its 2 T1 items!
    const modalHtml = `<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; background: #fff; }
      main { display: flex; flex-direction: column; gap: 16px; }
      .row-btn { width: 140px; height: 36px; background: #2563eb; color: #fff; border: 0; border-radius: 6px; }
      #m-dlg { width: 260px; height: 90px; padding: 12px; display: flex; gap: 2px; align-items: center; }
      #m-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; }
    </style>
    <main>
      <button class="row-btn">One</button>
      <button class="row-btn">Two</button>
      <button class="row-btn">Three</button>
      <button class="row-btn">Four</button>
      <button class="row-btn">Five</button>
      <button class="row-btn">Six</button>
    </main>
    <dialog id="m-dlg">
      <button id="m-1" aria-label="Approve"></button>
      <button id="m-2" aria-label="Reject"></button>
    </dialog>
    <script>document.getElementById('m-dlg').showModal();</script>`;
    const modalUnscorableHtml = `<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; background: #fff; }
      #m-dlg { width: 260px; height: 90px; padding: 12px; display: flex; flex-wrap: wrap; gap: 2px; align-items: center; }
      #m-dlg button { width: 20px; height: 20px; border: 0; background: #2563eb; }
      #m-dlg span { width: 2px; height: 2px; display: inline-block; }
    </style>
    <dialog id="m-dlg">
      <button id="m-1" aria-label="Approve"></button>
      <button id="m-2" aria-label="Reject"></button>
      ${'<span></span>'.repeat(45)}
    </dialog>
    <script>document.getElementById('m-dlg').showModal();</script>`;
    const normalPageHtml = `<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; background: #fff; }
      main { display: flex; flex-direction: column; gap: 16px; }
      .row-btn { width: 140px; height: 36px; background: #2563eb; color: #fff; border: 0; border-radius: 6px; }
    </style>
    <main>
      <button class="row-btn">One</button>
      <button class="row-btn">Two</button>
      <button class="row-btn">Three</button>
      <button class="row-btn">Four</button>
      <button class="row-btn">Five</button>
      <button class="row-btn">Six</button>
    </main>`;
    const srv = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        req.url === '/modal'
          ? modalHtml
          : req.url === '/modal-unscorable'
            ? modalUnscorableHtml
            : normalPageHtml,
      );
    });
    await new Promise<void>((resolveListen) => srv.listen(0, '127.0.0.1', () => resolveListen()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind Round 4 test server');
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const scanOff = await scanUrls({
        urls: [`${base}/normal`, `${base}/modal`, `${base}/modal-unscorable`],
        viewports: [{ id: 'desktop', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
        checkPillOptical: false,
        waitAfterLoadMs: 0,
        waitForReady: (p) => p.waitForLoadState('load'),
        analyzerOptions: { lang: 'en', guidelines: 'off' },
      });
      const scanOn = await scanUrls({
        urls: [`${base}/normal`, `${base}/modal`, `${base}/modal-unscorable`],
        viewports: [{ id: 'desktop', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
        checkPillOptical: false,
        waitAfterLoadMs: 0,
        waitForReady: (p) => p.waitForLoadState('load'),
        analyzerOptions: { lang: 'en', guidelines: 'web-wcag' },
      });
      // T0 extractionConfidence & gridScore MUST match identically across all 3 views!
      expect(scanOn.results.map((r) => r.analysis.coverage?.extractionConfidence)).toEqual(
        scanOff.results.map((r) => r.analysis.coverage?.extractionConfidence),
      );
      expect(scanOn.results.map((r) => r.analysis.metrics.gridScore)).toEqual(
        scanOff.results.map((r) => r.analysis.metrics.gridScore),
      );
      expect(scanOn.results[1].analysis.coverage?.extractionConfidence).toBe('low-coverage');
      expect(scanOn.results[1].analysis.guidelines?.state).toBe('measured');
      expect(scanOn.results[1].analysis.guidelines?.items).toHaveLength(2);
      expect(scanOn.results[2].analysis.coverage?.extractionConfidence).toBe('unscorable');
      expect(scanOn.results[2].analysis.guidelines?.state).toBe('measured');
      expect(scanOn.results[2].analysis.guidelines?.items).toHaveLength(2);
      // Real HTML `Avg Grid Score` label MUST match identically (non-undefined!) across off vs web-wcag:
      // - Small low-coverage modal + 100-score page -> 50/100 on both
      // - 45-span (47-node) unscorable modal + 100-score page -> 100/100 on both (unscorable excluded!)
      const extractAvg = (html: string) => /Avg Grid Score:\s*([^·<]+)/.exec(html)?.[1]?.trim();
      const htmlLowOff = buildHtmlReport([scanOff.results[0], scanOff.results[1]], { lang: 'en' });
      const htmlLowOn = buildHtmlReport([scanOn.results[0], scanOn.results[1]], { lang: 'en' });
      expect(extractAvg(htmlLowOff)).toBe('50/100');
      expect(extractAvg(htmlLowOn)).toBe('50/100');

      const htmlUnscOff = buildHtmlReport([scanOff.results[0], scanOff.results[2]], { lang: 'en' });
      const htmlUnscOn = buildHtmlReport([scanOn.results[0], scanOn.results[2]], { lang: 'en' });
      expect(extractAvg(htmlUnscOff)).toBe('100/100');
      expect(extractAvg(htmlUnscOn)).toBe('100/100');
      expect(htmlUnscOff).toContain('Avg Grid Score: 100/100');
      expect(htmlUnscOn).toContain('Avg Grid Score: 100/100');

      // #2: exploreLayers=true on the same modal MUST keep its 2 T1 items!
      const scanLayers = await scanUrls({
        urls: [`${base}/modal`],
        viewports: [{ id: 'desktop', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
        checkPillOptical: false,
        exploreLayers: true,
        waitAfterLoadMs: 0,
        waitForReady: (p) => p.waitForLoadState('load'),
        analyzerOptions: { lang: 'en', guidelines: 'web-wcag' },
      });
      const modalLayerView = scanLayers.results.find((v) => v.layer?.kind === 'dialog');
      expect(modalLayerView).toBeDefined();
      expect(modalLayerView!.analysis.guidelines?.state).toBe('measured');
      expect(modalLayerView!.analysis.guidelines?.items).toHaveLength(2);
    } finally {
      srv.close();
      srv.closeAllConnections();
    }

    // #4: CSS Color 4 slash-alpha (`color(srgb 0 0 0 / 0)`) vs mixed multi-layer `box-shadow` with `oklch`
    const pC4 = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    try {
      await pC4.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; }
        body { background: #fff; }
        .c4-bar { position: absolute; left: 20px; top: 20px; width: 120px; height: 44px; background: #edf0f2; }
        .c4-btn { position: absolute; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; display: flex; align-items: center; justify-content: center; }
        .c4-zero::before {
          content: ""; position: absolute; inset: 2px;
          background: color(srgb 0 0 0 / 0);
          border: 1px solid oklch(50% 0.1 30 / 0);
          box-shadow: 0 0 0 1px color(srgb 0 0 0 / 0);
        }
        .c4-mixed::before {
          content: ""; position: absolute; inset: 2px; border-radius: 50%;
          background: transparent;
          box-shadow: 0 0 0 1px transparent, 0 0 0 3px oklch(50% 0.1 30);
        }
        #z-1 { left: 22px; top: 22px; }
        #z-2 { left: 58px; top: 22px; }
        #m-b1 { left: 30px; top: 120px; }
        #m-b2 { left: 59px; top: 120px; }
      </style>
      <div class="c4-bar"></div>
      <button id="z-1" class="c4-btn c4-zero" aria-label="Undo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="z-2" class="c4-btn c4-zero" aria-label="Redo"><div style="width:15px;height:15px;background:#111"></div></button>
      <button id="m-b1" class="c4-btn c4-mixed" aria-label="One"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#111"/></svg></button>
      <button id="m-b2" class="c4-btn c4-mixed" aria-label="Two"><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#111"/></svg></button>`);
      const exC4 = unpackExtractedVisualAtomsResult(
        await pC4.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const resC4 = analyzeAtomsAndOptical({
        atoms: exC4.atoms,
        viewport: exC4.viewport,
        pageMeta: exC4.pageMeta,
        opticalOcclusions: exC4.opticalOcclusions,
        decodedScreenshot: decodePng(await pC4.screenshot()),
        scaleFactor: 2,
      });
      const ovPairs = resC4.findings
        .filter((f) => f.rule === 'element-overlap')
        .map((f) => [f.anchor.selector, f.subject.selector].sort().join('+'));
      expect(ovPairs).not.toContain('#z-1+#z-2');
      expect(ovPairs).toContain('#m-b1+#m-b2');
    } finally {
      await pC4.close();
    }
  }, 20_000);
});
