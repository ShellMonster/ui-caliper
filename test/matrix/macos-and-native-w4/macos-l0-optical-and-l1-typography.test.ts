import { describe, expect, it } from 'vitest';
import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
  expectTierIsolation,
} from '../../kit/contracts/index.js';
import {
  renderSynthScene,
  type GlyphRunSpec,
  type RgbaColor,
  type RoundedBoxSpec,
} from '../../kit/pixel-synth/index.js';
import { box, makeMacOSPayload, type MacNodeInput } from './_helpers.js';

const CANVAS_BG: RgbaColor = [242, 244, 248, 1];
const PILL_BG: RgbaColor = [30, 64, 175, 1];
const WHITE_INK: RgbaColor = [255, 255, 255, 1];
const FIELD_BG: RgbaColor = [255, 255, 255, 1];
const FIELD_BORDER: RgbaColor = [148, 163, 184, 1];
const DARK_INK: RgbaColor = [15, 23, 42, 1];

function synthRetina(
  wPt: number,
  hPt: number,
  boxes: readonly RoundedBoxSpec[],
  glyphs: readonly GlyphRunSpec[],
  background: RgbaColor = CANVAS_BG,
) {
  const s = 2;
  return renderSynthScene({
    width: wPt * s,
    height: hPt * s,
    background,
    ssaaFactor: 2,
    boxes: boxes.map((b) => ({
      ...b,
      x: b.x * s,
      y: b.y * s,
      width: b.width * s,
      height: b.height * s,
      radii: typeof b.radii === 'number' ? b.radii * s : b.radii,
      stroke: b.stroke ? { color: b.stroke.color, width: b.stroke.width * s } : undefined,
      outerShadow: b.outerShadow
        ? {
            ...b.outerShadow,
            offsetX: (b.outerShadow.offsetX ?? 0) * s,
            offsetY: (b.outerShadow.offsetY ?? 0) * s,
            blur: b.outerShadow.blur * s,
            spread: (b.outerShadow.spread ?? 0) * s,
          }
        : undefined,
    })),
    glyphs: glyphs.map((g) => ({
      ...g,
      x: g.x * s,
      y: g.y * s,
      width: g.width * s,
      height: g.height * s,
    })),
  }).png;
}

function buildRetinaSnapshot(
  wPt: number,
  hPt: number,
  children: readonly MacNodeInput[],
  png: Buffer,
) {
  const raw = JSON.stringify(
    makeMacOSPayload({
      width: wPt,
      height: hPt,
      scaleFactor: 2,
      screenshotStatus: 'captured',
      children,
    }),
  );
  const parsed = parseMacOSCaptureResponse(raw);
  return buildMacOSSnapshot(parsed, { screenshotPng: png });
}

describe('macOS native L0 optical rules (2x Retina PNG) and L1 macos-hig-typography-minimum', () => {
  it('detects pill-group-text-padding-drift across sibling macOS AXButton controls', async () => {
    const w = 520;
    const h = 240;
    const boxes: RoundedBoxSpec[] = [
      { id: 'b1', x: 40, y: 90, width: 120, height: 36, radii: 18, fill: PILL_BG },
      { id: 'b2', x: 184, y: 90, width: 120, height: 36, radii: 18, fill: PILL_BG },
      { id: 'b3', x: 328, y: 90, width: 120, height: 36, radii: 18, fill: PILL_BG },
    ];
    // b1 and b2 centered vertically (topGap=10, bottomGap=10); b3 shifted +3pt lower (topGap=13, bottomGap=7)
    const driftPng = synthRetina(w, h, boxes, [
      { id: 'g1', template: 'HE', x: 66, y: 100, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b1' },
      { id: 'g2', template: 'HE', x: 210, y: 100, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b2' },
      { id: 'g3', template: 'HE', x: 354, y: 102.5, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b3' },
    ]);
    const nodes: MacNodeInput[] = [
      { id: 'pill-1', role: 'AXButton', roleCategory: 'button', title: 'BUILD', rect: { x: 40, y: 90, w: 120, h: 36 } },
      { id: 'pill-2', role: 'AXButton', roleCategory: 'button', title: 'TESTS', rect: { x: 184, y: 90, w: 120, h: 36 } },
      { id: 'pill-3', role: 'AXButton', roleCategory: 'button', title: 'CHECK', rect: { x: 328, y: 90, w: 120, h: 36 } },
    ];
    const snap = buildRetinaSnapshot(w, h, nodes, driftPng);
    const res = await analyzeCaptureSnapshot(snap, {
      checkPillOptical: true,
      pillOpticalOptions: { minAsymmetry: 8, groupDriftMin: 1.5 },
    });
    expectFindingContract(
      res.analysis.findings,
      { rule: 'pill-group-text-padding-drift', subject: 'pill-3', axis: 'optical', signedDelta: 5, tolerance: 1.2 },
      { allowExtra: true },
    );

    const uniformPng = synthRetina(w, h, boxes, [
      { id: 'g1', template: 'HE', x: 66, y: 100, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b1' },
      { id: 'g2', template: 'HE', x: 210, y: 100, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b2' },
      { id: 'g3', template: 'HE', x: 354, y: 100, width: 68, height: 16, color: WHITE_INK, containerBoxId: 'b3' },
    ]);
    const cleanSnap = buildRetinaSnapshot(w, h, nodes, uniformPng);
    const cleanRes = await analyzeCaptureSnapshot(cleanSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: cleanRes.analysis, atoms: cleanSnap.atoms },
      {
        expectedTargets: ['pill-1', 'pill-2', 'pill-3'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 3,
        forbidRules: ['pill-group-text-padding-drift'],
      },
    );
  });

  it('detects pill-text-horizontal-asymmetry on off-center AXButton while exempting AXPopUpButton trailing chevron compensation', async () => {
    const w = 440;
    const h = 220;
    // Regular AXButton [60..220] (w=160): text shifted left (leftGap=12, rightGap=68) -> horizontalAsymmetry=-56
    const badPng = synthRetina(
      w,
      h,
      [{ id: 'btn', x: 60, y: 80, width: 160, height: 36, radii: 10, fill: PILL_BG }],
      [{ id: 'txt', template: 'HE', x: 72, y: 90, width: 70, height: 16, color: WHITE_INK, containerBoxId: 'btn' }],
    );
    const badSnap = buildRetinaSnapshot(
      w,
      h,
      [{ id: 'asym-btn', role: 'AXButton', roleCategory: 'button', title: 'EXPORT', rect: { x: 60, y: 80, w: 160, h: 36 } }],
      badPng,
    );
    const bad = await analyzeCaptureSnapshot(badSnap, { checkPillOptical: true });
    expectFindingContract(
      bad.analysis.findings,
      { rule: 'pill-text-horizontal-asymmetry', subject: 'asym-btn', axis: 'optical', signedDelta: -66, tolerance: 8 },
      { allowExtra: true },
    );

    // Benign negative: macOS AXPopUpButton with text + right-side native up/down chevron indicator
    // Outer gaps: leftGap=12, trailing chevron at right (rightGap=8) => delta=+4pt (exempted by trailing icon compensation <5.5pt)
    const popupPng = synthRetina(
      w,
      h,
      [{ id: 'pop', x: 60, y: 80, width: 150, height: 32, radii: 8, fill: FIELD_BG, stroke: { color: FIELD_BORDER, width: 1 } }],
      [
        { id: 'lbl', template: 'HE', x: 72, y: 89, width: 72, height: 14, color: DARK_INK, containerBoxId: 'pop' },
        { id: 'chev', template: 'play-icon', x: 186, y: 89, width: 14, height: 14, color: DARK_INK, containerBoxId: 'pop' },
      ],
    );
    const popupSnap = buildRetinaSnapshot(
      w,
      h,
      [{ id: 'mac-popup', role: 'AXPopUpButton', roleCategory: 'button', title: 'Region', rect: { x: 60, y: 80, w: 150, h: 32 } }],
      popupPng,
    );
    const popupRes = await analyzeCaptureSnapshot(popupSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: popupRes.analysis, atoms: popupSnap.atoms },
      {
        expectedTargets: ['mac-popup'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 1,
        forbidRules: ['pill-text-horizontal-asymmetry'],
      },
    );
  });

  it('detects icon-text-misalign and icon-text-gap-drift on macOS icon+text AXButton rows', async () => {
    const w = 560;
    const h = 240;
    const boxes: RoundedBoxSpec[] = [
      { id: 'ib1', x: 40, y: 90, width: 140, height: 36, radii: 10, fill: PILL_BG },
      { id: 'ib2', x: 204, y: 90, width: 140, height: 36, radii: 10, fill: PILL_BG },
      { id: 'ib3', x: 368, y: 90, width: 140, height: 36, radii: 10, fill: PILL_BG },
    ];
    const nodes: MacNodeInput[] = [
      { id: 'ic-btn-1', role: 'AXButton', roleCategory: 'button', title: 'SYNC', rect: { x: 40, y: 90, w: 140, h: 36 } },
      { id: 'ic-btn-2', role: 'AXButton', roleCategory: 'button', title: 'PULL', rect: { x: 204, y: 90, w: 140, h: 36 } },
      { id: 'ic-btn-3', role: 'AXButton', roleCategory: 'button', title: 'SEND', rect: { x: 368, y: 90, w: 140, h: 36 } },
    ];
    // ib1: icon centered at y=98..114 (midY=106), text shifted down to y=103..117 (midY=110) => +4pt misalign
    // ib1/ib2 gap=8pt, ib3 gap=18pt (+10pt gap drift)
    const badPng = synthRetina(w, h, boxes, [
      { id: 'i1', template: 'play-icon', x: 56, y: 98, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib1' },
      { id: 't1', template: 'HE', x: 80, y: 103, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib1' },
      { id: 'i2', template: 'play-icon', x: 220, y: 100, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib2' },
      { id: 't2', template: 'HE', x: 244, y: 101, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib2' },
      { id: 'i3', template: 'play-icon', x: 382, y: 100, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib3' },
      { id: 't3', template: 'HE', x: 416, y: 101, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib3' },
    ]);
    const badSnap = buildRetinaSnapshot(w, h, nodes, badPng);
    const bad = await analyzeCaptureSnapshot(badSnap, { checkPillOptical: true });
    expectFindingContract(
      bad.analysis.findings,
      [
        { rule: 'icon-text-misalign', subject: 'ic-btn-1', axis: 'optical', signedDelta: 4, tolerance: 1.5 },
        { rule: 'icon-text-gap-drift', subject: 'ic-btn-3', axis: 'optical', signedDelta: 10, tolerance: 2.5 },
      ],
      { allowExtra: true },
    );

    const goodPng = synthRetina(w, h, boxes, [
      { id: 'i1', template: 'play-icon', x: 56, y: 100, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib1' },
      { id: 't1', template: 'HE', x: 80, y: 101, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib1' },
      { id: 'i2', template: 'play-icon', x: 220, y: 100, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib2' },
      { id: 't2', template: 'HE', x: 244, y: 101, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib2' },
      { id: 'i3', template: 'play-icon', x: 384, y: 100, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'ib3' },
      { id: 't3', template: 'HE', x: 408, y: 101, width: 72, height: 14, color: WHITE_INK, containerBoxId: 'ib3' },
    ]);
    const goodSnap = buildRetinaSnapshot(w, h, nodes, goodPng);
    const good = await analyzeCaptureSnapshot(goodSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: good.analysis, atoms: goodSnap.atoms },
      {
        expectedTargets: ['ic-btn-1', 'ic-btn-2', 'ic-btn-3'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 3,
        forbidRules: ['icon-text-misalign', 'icon-text-gap-drift'],
      },
    );
  });

  it('detects icon-text-contact when icon and text ink fuse inside a macOS AXButton', async () => {
    const w = 360;
    const h = 200;
    // Distinct gold icon [80..96] directly touching white 'HE' left stem (which starts ~4pt inside glyph run box)
    const GOLD_ICON: RgbaColor = [250, 204, 21, 1];
    const touchPng = synthRetina(
      w,
      h,
      [
        { id: 'b', x: 60, y: 80, width: 150, height: 36, radii: 10, fill: PILL_BG },
        { id: 'ic-box', x: 80, y: 90, width: 16, height: 16, radii: 0, fill: GOLD_ICON },
        { id: 'tx-stem', x: 96, y: 90, width: 6, height: 16, radii: 0, fill: WHITE_INK },
      ],
      [
        { id: 'tx', template: 'HE', x: 100, y: 90, width: 66, height: 16, color: WHITE_INK, containerBoxId: 'b' },
      ],
    );
    const baseSnap = buildRetinaSnapshot(
      w,
      h,
      [{ id: 'contact-btn', role: 'AXButton', roleCategory: 'button', title: 'SAVE', rect: { x: 60, y: 80, w: 150, h: 36 } }],
      touchPng,
    );
    const withHintSnap = {
      ...baseSnap,
      atoms: baseSnap.atoms.map((a) => ({
        ...a,
        iconTextHint: {
          icon: box(80, 90, 16, 16),
          text: box(96, 90, 70, 16),
          textColor: [255, 255, 255] as const,
        },
      })),
    };
    const res = await analyzeCaptureSnapshot(withHintSnap, { checkPillOptical: true });
    expectFindingContract(
      res.analysis.findings,
      { rule: 'icon-text-contact', subject: 'contact-btn', axis: 'optical', signedDelta: 0, tolerance: 1 },
      { allowExtra: true },
    );

    const sepPng = synthRetina(
      w,
      h,
      [{ id: 'b', x: 60, y: 80, width: 150, height: 36, radii: 10, fill: PILL_BG }],
      [
        { id: 'ic', template: 'play-icon', x: 76, y: 90, width: 16, height: 16, color: WHITE_INK, containerBoxId: 'b' },
        { id: 'tx', template: 'HE', x: 100, y: 90, width: 70, height: 16, color: WHITE_INK, containerBoxId: 'b' },
      ],
    );
    const sepSnap = buildRetinaSnapshot(
      w,
      h,
      [{ id: 'contact-btn', role: 'AXButton', roleCategory: 'button', title: 'SAVE', rect: { x: 60, y: 80, w: 150, h: 36 } }],
      sepPng,
    );
    const sepRes = await analyzeCaptureSnapshot(sepSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: sepRes.analysis, atoms: sepSnap.atoms },
      {
        expectedTargets: ['contact-btn'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 1,
        forbidRules: ['icon-text-contact'],
      },
    );
  });

  it('detects field-text-optical-drift and field-group-text-inset-drift across stacked AXTextFields', async () => {
    const w = 440;
    const h = 320;
    const boxes: RoundedBoxSpec[] = [
      { id: 'f1', x: 60, y: 60, width: 260, height: 36, radii: 6, fill: FIELD_BG, stroke: { color: FIELD_BORDER, width: 1 } },
      { id: 'f2', x: 60, y: 112, width: 260, height: 36, radii: 6, fill: FIELD_BG, stroke: { color: FIELD_BORDER, width: 1 } },
      { id: 'f3', x: 60, y: 164, width: 260, height: 36, radii: 6, fill: FIELD_BG, stroke: { color: FIELD_BORDER, width: 1 } },
    ];
    const nodes: MacNodeInput[] = [
      { id: 'fld-1', role: 'AXTextField', roleCategory: 'field', rect: { x: 60, y: 60, w: 260, h: 36 } },
      { id: 'fld-2', role: 'AXTextField', roleCategory: 'field', rect: { x: 60, y: 112, w: 260, h: 36 } },
      { id: 'fld-3', role: 'AXTextField', roleCategory: 'field', rect: { x: 60, y: 164, w: 260, h: 36 } },
    ];
    // f1: vertical drift (top=14, bottom=6 => asym=+8pt); f3: horizontal inset drift (leftInset=24 vs 12 => +12pt)
    const badPng = synthRetina(w, h, boxes, [
      { id: 't1', template: 'HE', x: 72, y: 74, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f1' },
      { id: 't2', template: 'HE', x: 72, y: 123, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f2' },
      { id: 't3', template: 'HE', x: 84, y: 175, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f3' },
    ]);
    const badSnap = buildRetinaSnapshot(w, h, nodes, badPng);
    const bad = await analyzeCaptureSnapshot(badSnap, { checkPillOptical: true });
    expectFindingContract(
      bad.analysis.findings,
      [
        { rule: 'field-text-optical-drift', subject: 'fld-1', axis: 'optical', signedDelta: 8, tolerance: 2 },
        { rule: 'field-group-text-inset-drift', subject: 'fld-3', axis: 'optical', signedDelta: 12, tolerance: 2 },
      ],
      { allowExtra: true },
    );

    const goodPng = synthRetina(w, h, boxes, [
      { id: 't1', template: 'HE', x: 72, y: 71, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f1' },
      { id: 't2', template: 'HE', x: 72, y: 123, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f2' },
      { id: 't3', template: 'HE', x: 72, y: 175, width: 96, height: 14, color: DARK_INK, containerBoxId: 'f3' },
    ]);
    const goodSnap = buildRetinaSnapshot(w, h, nodes, goodPng);
    const good = await analyzeCaptureSnapshot(goodSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: good.analysis, atoms: goodSnap.atoms },
      {
        expectedTargets: ['fld-1', 'fld-2', 'fld-3'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 3,
        forbidRules: ['field-text-optical-drift', 'field-group-text-inset-drift'],
      },
    );
  });

  it('detects surface-boundary-invisible on a melting macOS AXCard while exempting a soft-shadow NSBox card', async () => {
    const w = 520;
    const h = 320;
    const nodes: MacNodeInput[] = [
      {
        id: 'nsbox-card',
        role: 'AXGroup',
        subrole: 'AXCard',
        roleCategory: 'card',
        title: 'Summary Box',
        rect: { x: 60, y: 60, w: 300, h: 180 },
      },
    ];
    // Add a visible dark button outside the card so the screenshot passes non-uniformity check
    const meltPng = synthRetina(
      w,
      h,
      [
        { id: 'melt', x: 60, y: 60, width: 300, height: 180, radii: 10, fill: [244, 246, 250, 1] },
        { id: 'hdr', x: 400, y: 60, width: 80, height: 180, radii: 8, fill: [30, 41, 59, 1] },
      ],
      [],
      [246, 247, 250, 1],
    );
    const meltSnap = buildRetinaSnapshot(w, h, nodes, meltPng);
    const meltRes = await analyzeCaptureSnapshot(meltSnap, { checkPillOptical: true });
    expectFindingContract(
      meltRes.analysis.findings,
      { rule: 'surface-boundary-invisible', subject: 'nsbox-card', axis: 'optical', signedDelta: 0.7, tolerance: 2.5 },
      { allowExtra: true },
    );

    // Benign negative: white card on soft light canvas with visible outer drop shadow (no border stroke)
    const shadowPng = synthRetina(
      w,
      h,
      [
        {
          id: 'shadow-card',
          x: 60,
          y: 60,
          width: 300,
          height: 180,
          radii: 10,
          fill: [255, 255, 255, 1],
          outerShadow: { color: [15, 23, 42, 0.35], offsetX: 0, offsetY: 2, blur: 8, spread: 1 },
        },
        { id: 'hdr', x: 400, y: 60, width: 80, height: 180, radii: 8, fill: [30, 41, 59, 1] },
      ],
      [],
      [248, 250, 252, 1],
    );
    const shadowSnap = buildRetinaSnapshot(w, h, nodes, shadowPng);
    const shadowRes = await analyzeCaptureSnapshot(shadowSnap, { checkPillOptical: true });
    expectCleanWithExecutionProof(
      { analysis: shadowRes.analysis, atoms: shadowSnap.atoms },
      {
        expectedTargets: ['nsbox-card'],
        requireOpticalExecuted: true,
        forbidRules: ['surface-boundary-invisible'],
      },
    );
  });

  it('enforces L1 macos-hig-typography-minimum knife-edges for Latin (9.9 vs 10.0pt) and CJK (10.9 vs 11.0pt) with strict L0 isolation', async () => {
    const buildTypoSnap = (latinPt: number, cjkPt: number) => {
      const raw = JSON.stringify(
        makeMacOSPayload({
          width: 800,
          height: 500,
          children: [
            {
              id: 'latin-body',
              role: 'AXStaticText',
              roleCategory: 'text',
              title: 'macOS system configuration description text.',
              rect: { x: 40, y: 80, w: 420, h: 24 },
              typography: { fontSize: latinPt, fontWeight: 400, lineHeight: latinPt * 1.4, lineCount: 1 },
            },
            {
              id: 'cjk-body',
              role: 'AXStaticText',
              roleCategory: 'text',
              title: '这是一段用于检查 macOS 字体可读性下限的正文说明。',
              rect: { x: 40, y: 120, w: 420, h: 24 },
              typography: { fontSize: cjkPt, fontWeight: 400, lineHeight: cjkPt * 1.5, lineCount: 1 },
            },
            {
              id: 'ok-btn',
              role: 'AXButton',
              roleCategory: 'button',
              title: 'Confirm',
              rect: { x: 40, y: 180, w: 110, h: 32 },
              typography: { fontSize: 13, fontWeight: 500, lineHeight: 18 },
            },
          ],
        }),
      );
      return buildMacOSSnapshot(parseMacOSCaptureResponse(raw));
    };

    const belowSnap = buildTypoSnap(9.9, 10.9);
    const baseOff = await analyzeCaptureSnapshot(belowSnap, { checkPillOptical: false });
    const withL1 = await analyzeCaptureSnapshot(belowSnap, {
      checkPillOptical: false,
      analyzerOptions: { guidelines: 'macos-hig' },
    });

    expectTierIsolation(baseOff.analysis, withL1.analysis, { requirePopulatedChannels: ['guidelines'] });
    const l1Items = withL1.analysis.guidelines?.items.filter(
      (item) => item.id === 'macos-hig-typography-minimum',
    ) ?? [];
    expect(l1Items).toHaveLength(2);
    for (const item of l1Items) {
      expect(item.level).toBe('info');
      expect(item.autoFix).toBe(false);
      expect(item.affectsScore).toBe(false);
      expect(item.affectsGate).toBe(false);
    }

    const atMinSnap = buildTypoSnap(10.0, 11.0);
    const atMinRes = await analyzeCaptureSnapshot(atMinSnap, {
      checkPillOptical: false,
      analyzerOptions: { guidelines: 'macos-hig' },
    });
    expect(atMinRes.analysis.guidelines?.state).toBe('measured');
    const atMinItems = atMinRes.analysis.guidelines?.items.filter(
      (item) => item.id === 'macos-hig-typography-minimum',
    ) ?? [];
    expect(atMinItems).toHaveLength(0);
  });
});
