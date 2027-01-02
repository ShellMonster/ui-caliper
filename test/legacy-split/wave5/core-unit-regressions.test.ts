import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { afterAll, describe, expect, it } from 'vitest';
import { detectAuthRedirect } from '../../../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../../../src/core/optical/measure-pill.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import { createTempDistHandle, makeAtom, makeImage, paintRect, REPO_ROOT } from './_helpers.js';

const distHandle = createTempDistHandle();
afterAll(() => {
  distHandle.cleanup();
});

describe('Wave 5 Root-Cause Fixes — Core Unit Regressions', () => {
  it('A1: preserves BOTH leading and trailing icon runs in dual-icon pills (tianmu Mock 环境 pattern)', () => {
    const img = makeImage(300, 100, [255, 255, 255]);
    paintRect(img, 40, 30, 200, 64, [240, 244, 255]);
    paintRect(img, 52, 43, 60, 51, [99, 102, 241]);
    paintRect(img, 72, 41, 160, 53, [17, 24, 39]);
    paintRect(img, 178, 43, 188, 51, [100, 116, 139]);

    const pill = makeAtom('dual-pill', 40, 30, 160, 34, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      hasTrailingIcon: true,
      text: 'Mock 环境',
    });

    const m = measurePillOpticalInImage(pill, img, 1, 'px', { bgDiffThreshold: 10, inkDiffThreshold: 24 });
    expect(m).not.toBeNull();
    expect(m!.leftGap).toBe(12);
    expect(m!.rightGap).toBe(12);
    expect(m!.horizontalAsymmetry).toBe(0);

    const opt = analyzePillOpticalAlignment([pill], img, 1, 'px', { bgDiffThreshold: 10, inkDiffThreshold: 24 });
    expect(opt.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry')).toHaveLength(0);
  });

  it('A2: rejects collapsed SDF refined visual box on light-bordered buttons (sonner pattern)', () => {
    const img = makeImage(320, 120, [255, 255, 255]);
    paintRect(img, 60, 40, 130, 58, [232, 232, 232]);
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
        (f) => f.rule === 'pill-text-horizontal-asymmetry' || f.rule === 'pill-text-vertical-asymmetry',
      ),
    ).toHaveLength(0);
  });

  it('A3: ignores rounded-corner AA artifacts in corner cap (pixijs full-pill pattern)', () => {
    const img = makeImage(260, 100, [255, 255, 255]);
    paintRect(img, 40, 20, 154, 60, [225, 29, 72]);
    paintRect(img, 41, 48, 52, 59, [255, 255, 255]);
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
    paintRect(img, 28, 28, 48, 48, [215, 215, 215]);
    paintRect(img, 80, 20, 180, 52, [245, 245, 245]);
    paintRect(img, 104, 30, 156, 42, [255, 105, 105]);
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
    expect(analyzeSpacingAndGeometry([h1, codeCard], vp).findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const h3 = makeAtom('sub-h3', 97, 500, 448, 80, { kind: 'heading', subKind: 'heading', tag: 'h3' });
    const h1b = makeAtom('main-h1', 57, 200, 480, 100, { kind: 'heading', subKind: 'heading', tag: 'h1' });
    expect(analyzeRailGrid([h1b, h3], vp).findings.filter((f) => f.rule === 'x-rail-right-drift')).toHaveLength(0);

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

    const kpi1 = makeAtom('kpi1', 40, 40, 180, 100, { kind: 'card', subKind: 'card', directParentId: 'par-grid' });
    const kpi2 = makeAtom('kpi2', 40, 152, 180, 100, { kind: 'card', subKind: 'card', directParentId: 'par-grid' });
    const chartCard = makeAtom('chart', 40, 268, 600, 200, { kind: 'card', subKind: 'card', directParentId: 'par-main' });
    expect(analyzeSpacingAndGeometry([kpi1, kpi2, chartCard], vp).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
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
    expect(analyzePillOpticalAlignment([clippedField], img, 1, 'px').findings.filter((f) => f.rule === 'field-text-optical-drift')).toHaveLength(0);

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
    expect(res.guidelines).toBeDefined();
    expect(res.guidelines!.state).toBe('measured');
    expect(res.guidelines!.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined))).toEqual(['#clear-btn']);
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

    expect(detectAuthRedirect('http://127.0.0.1:61094/user/login', 'http://127.0.0.1:61094/user/login?tab=pwd', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://example.test/docs', 'https://example.test/docs/getting-started', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://example.test/docs/getting-started', 'https://example.test/docs/auth/config', 'en')).toBeUndefined();
  });

  it('Codex #1, #5, #6a/b, #7c, #8a/b/c/e: unit regressions for adversarial review counterexamples', () => {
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
    expect(r1.guidelines).toBeDefined();
    expect(r1.guidelines!.items.map((it) => ('selectors' in it ? it.selectors[0] : undefined))).toEqual(['#full-12']);

    const axImg = makeImage(240, 100, [255, 255, 255]);
    paintRect(axImg, 52, 30, 148, 54, [37, 99, 235]);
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
    expect(r5.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'ios-ax-pill')).toBe(true);

    const plusImg = makeImage(240, 200, [255, 255, 255]);
    paintRect(plusImg, 38, 44, 50, 45, [20, 20, 20]);
    paintRect(plusImg, 44, 38, 45, 50, [20, 20, 20]);
    paintRect(plusImg, 43, 44, 55, 45, [20, 20, 20]);
    paintRect(plusImg, 49, 38, 50, 50, [20, 20, 20]);
    const plusA = makeAtom('plus-a', 20, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    const plusB = makeAtom('plus-b', 25, 20, 48, 48, { controlTag: 'icon-button', hasDistinctSurface: false });
    expect(analyzeAtomsAndOptical({ atoms: [plusA, plusB], viewport: { width: 240, height: 200 }, decodedScreenshot: plusImg, scaleFactor: 1 }).findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    const solidSvgImg = makeImage(240, 200, [255, 255, 255]);
    paintRect(solidSvgImg, 21, 21, 59, 59, [30, 41, 59]);
    paintRect(solidSvgImg, 55, 21, 93, 59, [30, 41, 59]);
    const svgA = makeAtom('svg-a', 20, 20, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    const svgB = makeAtom('svg-b', 54, 20, 40, 40, { controlTag: 'icon-button', hasDistinctSurface: false });
    expect(analyzeAtomsAndOptical({ atoms: [svgA, svgB], viewport: { width: 240, height: 200 }, decodedScreenshot: solidSvgImg, scaleFactor: 1 }).findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    const uniformRows = [
      makeAtom('u-1', 152, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-2', 152, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-3', 158, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('u-4', 152, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    expect(analyzeRailGrid(uniformRows, { width: 800, height: 600 }).findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'u-3')).toBe(true);
    const varRows = [
      makeAtom('v-1', 152, 40, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('v-2', 152, 90, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
      makeAtom('v-3', 158, 140, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 126 }),
      makeAtom('v-4', 152, 190, 80, 32, { subKind: 'button', precedingFlowTextSpanPx: 120 }),
    ];
    expect(analyzeRailGrid(varRows, { width: 800, height: 600 }).findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

    const pill8a = makeImage(260, 100, [255, 255, 255]);
    paintRect(pill8a, 40, 20, 200, 60, [30, 41, 59]);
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
    expect(analyzePillOpticalAlignment([atom8a], pill8a, 1, 'px').findings.some((f) => f.rule === 'icon-text-misalign')).toBe(true);

    const menuImg = makeImage(260, 80, [255, 255, 255]);
    paintRect(menuImg, 20, 20, 200, 56, [241, 245, 249]);
    paintRect(menuImg, 100, 32, 160, 44, [17, 24, 39]);
    const centeredMenuItem = makeAtom('centered-mi', 20, 20, 180, 36, {
      subKind: 'button',
      role: 'menuitem',
      isPillCandidate: true,
      hasDistinctSurface: true,
      isLeftAlignedContent: false,
      text: 'Menu Item',
    });
    expect(analyzePillOpticalAlignment([centeredMenuItem], menuImg, 1, 'px').findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry')).toBe(true);

    const symImg = makeImage(260, 80, [255, 255, 255]);
    paintRect(symImg, 20, 20, 100, 52, [245, 245, 245]);
    paintRect(symImg, 36, 30, 84, 42, [190, 190, 190]);
    paintRect(symImg, 120, 20, 200, 52, [245, 245, 245]);
    paintRect(symImg, 146, 30, 174, 42, [190, 190, 190]);
    const brailleAtom = makeAtom('braille-btn', 20, 20, 80, 32, { subKind: 'button', isPillCandidate: true, hasDistinctSurface: true, text: '⠓⠑⠇⠇⠕' });
    const circledAtom = makeAtom('circled-btn', 120, 20, 80, 32, { subKind: 'button', isPillCandidate: true, hasDistinctSurface: true, text: '➊' });
    expect(
      analyzePillOpticalAlignment([brailleAtom, circledAtom], symImg, 1, 'px').findings
        .filter((f) => f.rule === 'low-contrast-text')
        .map((f) => f.subject.id),
    ).toEqual(['braille-btn', 'circled-btn']);
  });

  it('rejects old 5-field pre-0.8.1 IPC stats in decodeDomExtractResult', () => {
    const legacyPayload = {
      frameId: 'frame:0',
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
    expect(() => decodeDomExtractResult(legacyPayload)).toThrow(/stats/);
    expect(() => decodeDomExtractResult(JSON.stringify(legacyPayload))).toThrow(/stats/);
  });

  it('verifies extractVisualAtomsInBrowser compiles in an empty VM context under BOTH tsx AND dist/', async () => {
    const tsxFn = vm.runInNewContext(`(${extractVisualAtomsInBrowser.toString()})`, {});
    expect(typeof tsxFn).toBe('function');

    const distPath = pathToFileURL(join(distHandle.ensureDistDir(), 'adapters/web/programs/extractVisualAtomsInBrowser.js')).href;
    const distMod = (await import(distPath)) as { extractVisualAtomsInBrowser: typeof extractVisualAtomsInBrowser };
    const distFn = vm.runInNewContext(`(${distMod.extractVisualAtomsInBrowser.toString()})`, {});
    expect(typeof distFn).toBe('function');
  }, 30_000);

  it('C13 CLI: -V and --version print package.json version only at top level (not inside subcommands)', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
    const cliPath = join(distHandle.ensureDistDir(), 'interfaces/cli.js');
    expect(execFileSync(process.execPath, [cliPath, '-V'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
    expect(execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim()).toBe(pkg.version);
    expect(() =>
      execFileSync(process.execPath, [cliPath, 'scan', '--json', '--version'], { encoding: 'utf8', stdio: 'pipe' }),
    ).toThrow();
  });
});
