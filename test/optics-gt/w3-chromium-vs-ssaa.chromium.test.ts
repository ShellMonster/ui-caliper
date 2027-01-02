import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../src/adapters/web/browser.js';
import { makeBoxRect } from '../../src/core/geometry.js';
import { measurePillOpticalDetails } from '../../src/core/optical/measure-pill.js';
import { measureIconVisualCentroid } from '../../src/core/optical/v2/icon-centroid.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';
import { decodePng } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { ViewportPreset } from '../../src/core/types/base.js';
import type { ExtractedPageContext } from '../../src/core/types/observation.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
  setDeterministicHtml,
  withIsolatedPage,
} from '../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../kit/contracts/index.js';
import {
  renderControlPillPng,
  renderSynthScene,
  type GlyphTemplateId,
} from '../kit/pixel-synth/index.js';

const PARITY_VP: ViewportPreset = {
  id: 'w3-optics-parity',
  label: 'W3 Optics Parity 320x220',
  width: 320,
  height: 220,
};

const SHARED_RESET_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; }';

function makeSynthAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  const text = overrides.text ?? id;
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${text}"`,
    text,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    isPillCandidate: true,
    fontSizePx: 16,
    fontWeight: 400,
    rect: makeBoxRect(left, top, left + width, top + height),
    ...overrides,
  };
}

function makeDocCtx(width: number, height: number, atoms: readonly VisualAtom[]): ExtractedPageContext {
  return {
    key: {
      ordinal: 0,
      requested: 'https://parity.local/',
      effective: 'https://parity.local/',
      platform: 'web',
      profile: 'parity',
      width,
      height,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
    generation: 1,
    frameId: 'doc:0',
    unit: 'px',
    scaleFactor: 1,
    scopes: [
      {
        id: 'doc:0',
        kind: 'document',
        compareGroup: 'main',
        transform: [1, 0, 0, 1, 0, 0],
        clip: makeBoxRect(0, 0, width, height),
      },
    ],
    atoms,
    targets: { state: 'not-run', reason: 'guidelines-off' },
    masks: { state: 'measured', data: [], truncated: false },
    witnesses: { state: 'measured', data: [], truncated: false },
    styles: { state: 'not-run', reason: 'parity' },
    workspace: { state: 'not-run', reason: 'advisories-off' },
    stats: { probedOpticalAtomIds: atoms.map((a) => a.id) },
  };
}

function uniqueRuleNames(findings: readonly { readonly rule: string }[]): string[] {
  return [...new Set(findings.map((f) => f.rule))].sort();
}

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L-C W3-2 (Live Chromium vs 8x8 SSAA): Multi-script, gradient, shadow, Halo & SVG icon parity', () => {
  it('achieves 100% rule-set parity across multi-script, descender, accent, short numeric & RTL cases', async () => {
    const liveCases = [
      {
        id: 'descender-clean',
        html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:168px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:16px;line-height:40px;">Deploying</button>
        </div>`,
      },
      {
        id: 'accent-descender',
        html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:168px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:16px;line-height:40px;">äöüß gjp</button>
        </div>`,
      },
      {
        id: 'short-numeric',
        html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" class="badge pill" style="width:88px;height:30px;background:#1e293b;color:#ffffff;border:0;border-radius:9999px;font-size:13px;line-height:30px;">v2.4</button>
        </div>`,
      },
      {
        id: 'cjk-clean',
        html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:152px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:16px;line-height:40px;">确定取消</button>
        </div>`,
      },
      {
        id: 'rtl-clean',
        html: `<div dir="rtl" style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" dir="rtl" style="width:152px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:16px;line-height:40px;">HELO 08</button>
        </div>`,
      },
    ];

    const liveResults = await runBatchStaticCases(liveCases, {
      viewport: PARITY_VP,
      mode: 'sequential',
      sharedCss: SHARED_RESET_CSS,
      analyzeOptions: { checkPillOptical: true, opticalV2: true },
    });

    const ssaaPairs: ReadonlyArray<{
      readonly id: string;
      readonly expectRules: readonly string[];
      readonly build: () => { readonly atoms: readonly VisualAtom[]; readonly png: Buffer; readonly v2: boolean };
    }> = [
      {
        id: 'descender-clean',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [241, 245, 249, 1],
            boxX: 76, boxY: 90, boxWidth: 168, boxHeight: 40, radii: 8,
            fill: [15, 23, 42, 1], template: 'gjpqy', textColor: [255, 255, 255, 1], textWidth: 92, textHeight: 16,
          });
          return { atoms: [makeSynthAtom('target-el', 76, 90, 168, 40, { text: 'Deploying', borderRadiusPx: 8 })], png: out.png, v2: true };
        },
      },
      {
        id: 'accent-descender',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [241, 245, 249, 1],
            boxX: 76, boxY: 90, boxWidth: 168, boxHeight: 40, radii: 8,
            fill: [15, 23, 42, 1], template: 'Ágjp', textColor: [255, 255, 255, 1], textWidth: 92, textHeight: 16,
          });
          return { atoms: [makeSynthAtom('target-el', 76, 90, 168, 40, { text: 'äöüß gjp', borderRadiusPx: 8 })], png: out.png, v2: true };
        },
      },
      {
        id: 'short-numeric',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [241, 245, 249, 1],
            boxX: 116, boxY: 95, boxWidth: 88, boxHeight: 30, radii: 15,
            fill: [30, 41, 59, 1], template: 'v2.4', textColor: [255, 255, 255, 1], textWidth: 44, textHeight: 14,
          });
          return { atoms: [makeSynthAtom('target-el', 116, 95, 88, 30, { text: 'v2.4', controlTag: 'pill', borderRadiusPx: 15 })], png: out.png, v2: true };
        },
      },
      {
        id: 'cjk-clean',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [241, 245, 249, 1],
            boxX: 84, boxY: 90, boxWidth: 152, boxHeight: 40, radii: 8,
            fill: [15, 23, 42, 1], template: 'cjk-dense', textColor: [255, 255, 255, 1], textWidth: 82, textHeight: 16,
          });
          return { atoms: [makeSynthAtom('target-el', 84, 90, 152, 40, { text: '确定取消', borderRadiusPx: 8 })], png: out.png, v2: true };
        },
      },
      {
        id: 'rtl-clean',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [241, 245, 249, 1],
            boxX: 84, boxY: 90, boxWidth: 152, boxHeight: 40, radii: 8,
            fill: [15, 23, 42, 1], template: 'arabic-rtl', textColor: [255, 255, 255, 1], textWidth: 82, textHeight: 16,
          });
          return { atoms: [makeSynthAtom('target-el', 84, 90, 152, 40, { text: 'العربية', borderRadiusPx: 8 })], png: out.png, v2: true };
        },
      },
    ];

    for (const pair of ssaaPairs) {
      const liveView = liveResults.get(pair.id)!;
      const synth = pair.build();
      const synthRes = analyzeAtomsAndOptical({
        atoms: synth.atoms,
        viewport: { width: 320, height: 220 },
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        stats: { probedOpticalAtomIds: synth.atoms.map((a) => a.id) },
        decodedScreenshot: decodePng(synth.png),
        checkPillOptical: true,
        opticalV2: synth.v2,
        extendedContext: makeDocCtx(320, 220, synth.atoms),
      });
      expect(uniqueRuleNames(liveView.analysis.findings), `Live rules for ${pair.id}`).toEqual(pair.expectRules);
      expect(uniqueRuleNames(synthRes.findings), `SSAA parity for ${pair.id}`).toEqual(pair.expectRules);
      expectCleanWithExecutionProof(liveView.analysis, { expectedTargets: ['#target-el'], requireOpticalExecuted: true });
      expectCleanWithExecutionProof({ analysis: synthRes, atoms: synth.atoms }, { expectedTargets: ['#target-el'], requireOpticalExecuted: true });
    }
  }, 15_000);

  it('achieves 100% rule-set parity across gradient contrast, soft-shadow card & O80B Halo v2 cases', async () => {
    const liveCases = [
      {
        id: 'gradient-low-contrast',
        html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:168px;height:40px;background:linear-gradient(90deg,#f8fafc,#eef2f6);color:#9ca3af;border:1px solid #cbd5e1;border-radius:8px;font-size:16px;line-height:38px;">DEPLOY</button>
        </div>`,
      },
      {
        id: 'soft-shadow-card',
        html: `<div style="width:320px;height:220px;background:#f8fafc;position:relative;">
          <div style="position:absolute;left:0;top:164px;width:320px;height:56px;background:#0f172a;"></div>
          <article id="target-el" style="position:absolute;left:48px;top:30px;width:224px;height:108px;background:#ffffff;border:0;border-radius:8px;box-shadow:0 2px 10px rgba(15,23,42,0.20);padding:16px;color:#0f172a;font-size:14px;">Shadow Card</article>
        </div>`,
      },
      {
        id: 'o80b-halo-high',
        html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:176px;height:42px;background:#ffffff;color:#0f172a;border:1px solid #94a3b8;border-radius:6px;font-size:18px;line-height:40px;letter-spacing:1px;">O80B</button>
        </div>`,
      },
      {
        id: 'o80b-halo-low',
        html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
          <button id="target-el" style="width:176px;height:42px;background:#ffffff;color:#cbd5e1;border:1px solid #94a3b8;border-radius:6px;font-size:18px;line-height:40px;letter-spacing:1px;">O80B</button>
        </div>`,
      },
    ];

    const liveResults = await runBatchStaticCases(liveCases, {
      viewport: PARITY_VP,
      mode: 'sequential',
      sharedCss: SHARED_RESET_CSS,
      analyzeOptions: { checkPillOptical: true, opticalV2: true },
    });

    const ssaaPairs: ReadonlyArray<{
      readonly id: string;
      readonly expectRules: readonly string[];
      readonly build: () => { readonly atoms: readonly VisualAtom[]; readonly png: Buffer; readonly v2: boolean };
    }> = [
      {
        id: 'gradient-low-contrast',
        expectRules: ['low-contrast-text'],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [226, 232, 240, 1],
            boxX: 76, boxY: 90, boxWidth: 168, boxHeight: 40, radii: 8,
            gradient: { angleDeg: 0, from: [248, 250, 252, 1], to: [238, 242, 246, 1] },
            stroke: { color: [203, 213, 225, 1], width: 1 },
            template: 'HE', textColor: [156, 163, 175, 1], textWidth: 88, textHeight: 16,
          });
          return { atoms: [makeSynthAtom('target-el', 76, 90, 168, 40, { text: 'DEPLOY', borderRadiusPx: 8 })], png: out.png, v2: true };
        },
      },
      {
        id: 'soft-shadow-card',
        expectRules: [],
        build: () => {
          const out = renderSynthScene({
            width: 320, height: 220, ssaaFactor: 4, background: [248, 250, 252, 1],
            boxes: [
              { id: 'footer', x: 0, y: 164, width: 320, height: 56, fill: [15, 23, 42, 1] },
              {
                id: 'card', x: 48, y: 30, width: 224, height: 108, radii: 8,
                fill: [255, 255, 255, 1], outerShadow: { offsetY: 2, blur: 6, color: [15, 23, 42, 0.22] },
              },
            ],
          });
          const cardAtom: VisualAtom = {
            id: 'target-el', kind: 'card', subKind: 'card', tag: 'article',
            label: 'card "Shadow Card"', selector: '#target-el', regionId: 'main',
            ancestorAtomIds: [], hasDistinctSurface: true, rect: makeBoxRect(48, 30, 272, 138),
          };
          return { atoms: [cardAtom], png: out.png, v2: true };
        },
      },
      {
        id: 'o80b-halo-high',
        expectRules: [],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [226, 232, 240, 1],
            boxX: 72, boxY: 89, boxWidth: 176, boxHeight: 42, radii: 6,
            fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 },
            template: 'O80B', textColor: [15, 23, 42, 1], textWidth: 104, textHeight: 20,
          });
          return { atoms: [makeSynthAtom('target-el', 72, 89, 176, 42, { text: 'O80B', fontSizePx: 18, borderRadiusPx: 6 })], png: out.png, v2: true };
        },
      },
      {
        id: 'o80b-halo-low',
        expectRules: ['low-contrast-text'],
        build: () => {
          const out = renderControlPillPng({
            canvasWidth: 320, canvasHeight: 220, canvasBg: [226, 232, 240, 1],
            boxX: 72, boxY: 89, boxWidth: 176, boxHeight: 42, radii: 6,
            fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 },
            template: 'O80B', textColor: [203, 213, 225, 1], textWidth: 104, textHeight: 20,
          });
          return { atoms: [makeSynthAtom('target-el', 72, 89, 176, 42, { text: 'O80B', fontSizePx: 18, borderRadiusPx: 6 })], png: out.png, v2: true };
        },
      },
    ];

    for (const pair of ssaaPairs) {
      const liveView = liveResults.get(pair.id)!;
      const synth = pair.build();
      const synthRes = analyzeAtomsAndOptical({
        atoms: synth.atoms,
        viewport: { width: 320, height: 220 },
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        stats: { probedOpticalAtomIds: synth.atoms.map((a) => a.id) },
        decodedScreenshot: decodePng(synth.png),
        checkPillOptical: true,
        opticalV2: synth.v2,
        extendedContext: makeDocCtx(320, 220, synth.atoms),
      });

      const liveRules = uniqueRuleNames(liveView.analysis.findings);
      const ssaaRules = uniqueRuleNames(synthRes.findings);
      expect(liveRules, `Live Chromium vs expected rules for ${pair.id}`).toEqual(pair.expectRules);
      expect(ssaaRules, `SSAA vs Live Chromium rule parity for ${pair.id}`).toEqual(liveRules);

      if (pair.expectRules.length === 0) {
        expectCleanWithExecutionProof(liveView.analysis, { expectedTargets: ['#target-el'], requireOpticalExecuted: true });
        expectCleanWithExecutionProof({ analysis: synthRes, atoms: synth.atoms }, { expectedTargets: ['#target-el'], requireOpticalExecuted: true });
      } else {
        expect(liveView.analysis.findings.length).toBeGreaterThanOrEqual(1);
        expect(synthRes.findings.length).toBeGreaterThanOrEqual(1);
      }
    }
  }, 15_000);

  it('agrees within <= 0.35px on inkCentroidOffsetY and eccentric SVG play-icon 2D centroid between Chromium and 8x8 SSAA', async () => {
    await withIsolatedPage({ viewport: { width: 320, height: 220 } }, async (page) => {
      // 1. Centered uppercase HELO pill: compare Chromium measured inkCentroidOffsetY vs 8x8 SSAA
      await setDeterministicHtml(
        page,
        `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="helo-btn" style="width:160px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:16px;line-height:40px;text-align:center;">HELO</button>
        </div>`,
        { extraCss: SHARED_RESET_CSS },
      );
      const livePng = await page.screenshot({ type: 'png' });
      const liveView = await analyzeOpenPage(page, PARITY_VP, { checkPillOptical: true });
      expectCleanWithExecutionProof(liveView.analysis, {
        expectedTargets: ['#helo-btn'],
        requireOpticalExecuted: true,
      });

      const liveBtnRect = makeBoxRect(80, 90, 240, 130);
      const liveAtom = makeSynthAtom('helo-btn', 80, 90, 160, 40, { text: 'HELO', borderRadiusPx: 8 });
      const liveDetail = measurePillOpticalDetails(liveAtom, decodePng(livePng), 1, 'px', {
        bgDiffThreshold: 16,
        inkDiffThreshold: 28,
      });
      // CaliperTestSans font metrics: UPM=1000, Ascent=800, Descent=-200, CapHeight=700.
      // At 16px: capHeight = 11.2px (HE template spans 0.84 of textHeight => 13.33px),
      // and cap-height midpoint sits at (ascent - capHeight/2) - UPM/2 = -0.8px relative to box midY.
      const capHeightOffsetY = ((800 - 700 / 2) - 500) / 1000 * 16;
      const ssaaHelo = renderControlPillPng({
        canvasWidth: 320,
        canvasHeight: 220,
        canvasBg: [241, 245, 249, 1],
        boxX: 80,
        boxY: 90,
        boxWidth: 160,
        boxHeight: 40,
        radii: 8,
        fill: [15, 23, 42, 1],
        template: 'HE',
        textColor: [255, 255, 255, 1],
        textWidth: 68,
        textHeight: 11.2 / 0.84,
        textOffsetY: capHeightOffsetY,
        ssaaFactor: 8,
      });
      const ssaaDetail = measurePillOpticalDetails(liveAtom, decodePng(ssaaHelo.png), 1, 'px', {
        bgDiffThreshold: 16,
        inkDiffThreshold: 28,
      });
      expect(liveDetail).not.toBeNull();
      expect(ssaaDetail).not.toBeNull();
      expect(
        Math.abs((liveDetail!.metrics.inkCentroidOffsetY ?? 99) - (ssaaDetail!.metrics.inkCentroidOffsetY ?? -99)),
      ).toBeLessThanOrEqual(0.35);

      // 2. Eccentric SVG right-pointing play triangle (▶) vs SSAA 'play-triangle' 2D centroid parity
      await setDeterministicHtml(
        page,
        `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="play-svg-btn" aria-label="Play" style="width:60px;height:60px;background:#0f172a;border:0;border-radius:4px;display:flex;align-items:center;justify-content:center;">
            <svg width="36" height="36" viewBox="0 0 36 36"><polygon points="3.6,2.88 32.4,18 3.6,33.12" fill="#ffffff"/></svg>
          </button>
        </div>`,
        { extraCss: SHARED_RESET_CSS },
      );
      const svgPng = await page.screenshot({ type: 'png' });
      const svgBox = makeBoxRect(130, 80, 190, 140);
      const svgCentroid = measureIconVisualCentroid(decodePng(svgPng), svgBox, 1, { borderInsetPx: 4 });
      const ssaaPlay = renderSynthScene({
        width: 320,
        height: 220,
        ssaaFactor: 8,
        background: [241, 245, 249, 1],
        boxes: [{ id: 'p', x: 130, y: 80, width: 60, height: 60, radii: 4, fill: [15, 23, 42, 1] }],
        glyphs: [{ id: 'tri', template: 'play-triangle', x: 142, y: 92, width: 36, height: 36, color: [255, 255, 255, 1], containerBoxId: 'p' }],
      });
      const ssaaCentroid = measureIconVisualCentroid(decodePng(ssaaPlay.png), svgBox, 1, { borderInsetPx: 4 });
      expect(svgCentroid).not.toBeNull();
      expect(ssaaCentroid).not.toBeNull();
      expect(Math.abs(svgCentroid!.visualCentroid.x - ssaaCentroid!.visualCentroid.x)).toBeLessThanOrEqual(0.35);
      expect(Math.abs(svgCentroid!.visualCentroid.y - ssaaCentroid!.visualCentroid.y)).toBeLessThanOrEqual(0.35);

      // 3. Live Chromium misaligned SVG icon + text pill fires #028 icon-text-misalign
      await setDeterministicHtml(
        page,
        `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="icon-misalign-btn" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;transform:translateY(-6px);"><polygon points="2,2 14,8 2,14" fill="#ffffff"/></svg>
            <span>DEPLOY</span>
          </button>
        </div>`,
        { extraCss: SHARED_RESET_CSS },
      );
      const misalignView = await analyzeOpenPage(page, PARITY_VP, { checkPillOptical: true, opticalV2: true });
      expectFindingContract(
        misalignView.analysis.findings,
        {
          rule: 'icon-text-misalign',
          subject: '#icon-misalign-btn',
          axis: 'optical',
          signedDelta: 6,
          tolerance: 3,
        },
        { allowExtra: true },
      );
      expect(liveBtnRect.width).toBe(160);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
