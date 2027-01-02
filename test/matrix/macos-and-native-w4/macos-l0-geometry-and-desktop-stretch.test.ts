import { describe, expect, it } from 'vitest';
import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { expectCleanWithExecutionProof, expectFindingContract } from '../../kit/contracts/index.js';
import { makeMacOSPayload, type MacNodeInput } from './_helpers.js';

function toMacSnapshot(opts: Parameters<typeof makeMacOSPayload>[0]) {
  const raw = JSON.stringify(makeMacOSPayload(opts));
  const parsed = parseMacOSCaptureResponse(raw);
  return buildMacOSSnapshot(parsed);
}

describe('macOS native L0 geometry, spacing, desktop stretch & popover gap closure', () => {
  it('detects y-rail-card-top-drift and stays clean on aligned side-by-side cards', async () => {
    const mkCard = (id: string, x: number, y: number, h: number): MacNodeInput => ({
      id,
      role: 'AXGroup',
      subrole: 'AXCard',
      roleCategory: 'card',
      title: id,
      rect: { x, y, w: 320, h },
      children: [
        {
          id: `${id}-btn`,
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Open',
          rect: { x: x + 20, y: y + 20, w: 96, h: 32 },
        },
      ],
    });

    const driftedSnap = toMacSnapshot({
      width: 1120,
      height: 700,
      children: [
        mkCard('card-a', 40, 80, 180),
        mkCard('card-b', 380, 80, 180),
        mkCard('card-c', 720, 86, 174),
      ],
    });
    const drifted = await analyzeCaptureSnapshot(driftedSnap, { checkPillOptical: false });
    expectFindingContract(
      drifted.analysis.findings,
      { rule: 'y-rail-card-top-drift', subject: 'card-c', axis: 'y', signedDelta: 6 },
      { allowExtra: true },
    );

    const alignedSnap = toMacSnapshot({
      width: 1120,
      height: 700,
      children: [
        mkCard('card-a', 40, 80, 180),
        mkCard('card-b', 380, 80, 180),
        mkCard('card-c', 720, 80, 180),
      ],
    });
    const clean = await analyzeCaptureSnapshot(alignedSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: clean.analysis, atoms: alignedSnap.atoms },
      {
        expectedTargets: ['card-a', 'card-b', 'card-c'],
        forbidRules: ['y-rail-card-top-drift', 'y-rail-card-bottom-drift'],
      },
    );
  });

  it('detects y-rail-card-bottom-drift while exempting intentional unequal-height waterfall cards', async () => {
    const mkCard = (id: string, x: number, h: number): MacNodeInput => ({
      id,
      role: 'AXGroup',
      subrole: 'AXCard',
      roleCategory: 'card',
      title: id,
      rect: { x, y: 80, w: 300, h },
      children: [
        {
          id: `${id}-btn`,
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Details',
          rect: { x: x + 20, y: 100, w: 100, h: 32 },
        },
      ],
    });

    const driftedSnap = toMacSnapshot({
      width: 1060,
      height: 700,
      children: [mkCard('bot-a', 40, 180), mkCard('bot-b', 360, 180), mkCard('bot-c', 680, 188)],
    });
    const drifted = await analyzeCaptureSnapshot(driftedSnap, { checkPillOptical: false });
    expectFindingContract(
      drifted.analysis.findings,
      { rule: 'y-rail-card-bottom-drift', subject: 'bot-c', axis: 'y', signedDelta: 8 },
      { allowExtra: true },
    );

    // Benign negative: 48pt height difference (>14pt near-miss ceiling) represents intentional adaptive height
    const waterfallSnap = toMacSnapshot({
      width: 1060,
      height: 700,
      children: [mkCard('wf-a', 40, 180), mkCard('wf-b', 360, 180), mkCard('wf-c', 680, 240)],
    });
    const waterfall = await analyzeCaptureSnapshot(waterfallSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: waterfall.analysis, atoms: waterfallSnap.atoms },
      {
        expectedTargets: ['wf-a', 'wf-b', 'wf-c'],
        forbidRules: ['y-rail-card-bottom-drift'],
      },
    );
  });

  it('detects block-gap-collapsed between stacked macOS cards and clears with breathing room', async () => {
    const mkStackedCard = (id: string, y: number): MacNodeInput => ({
      id,
      role: 'AXGroup',
      subrole: 'AXCard',
      roleCategory: 'card',
      title: id,
      rect: { x: 40, y, w: 640, h: 120 },
      children: [
        {
          id: `${id}-cta`,
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Edit',
          rect: { x: 64, y: y + 40, w: 100, h: 32 },
        },
      ],
    });

    const collapsedSnap = toMacSnapshot({
      width: 800,
      height: 640,
      children: [mkStackedCard('sec-1', 60), mkStackedCard('sec-2', 180)],
    });
    const collapsed = await analyzeCaptureSnapshot(collapsedSnap, { checkPillOptical: false });
    expectFindingContract(
      collapsed.analysis.findings,
      { rule: 'block-gap-collapsed', subject: 'sec-2', anchor: 'sec-1', axis: 'spacing', signedDelta: 0 },
      { allowExtra: true },
    );

    const spacedSnap = toMacSnapshot({
      width: 800,
      height: 640,
      children: [mkStackedCard('sec-1', 60), mkStackedCard('sec-2', 204)],
    });
    const spaced = await analyzeCaptureSnapshot(spacedSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: spaced.analysis, atoms: spacedSnap.atoms },
      {
        expectedTargets: ['sec-1', 'sec-2'],
        forbidRules: ['block-gap-collapsed'],
      },
    );
  });

  it('detects heading-proximity-violation and clears when heading sits closer to its own block', async () => {
    const buildScene = (headingY: number) =>
      toMacSnapshot({
        width: 900,
        height: 700,
        children: [
          {
            id: 'prev-card',
            role: 'AXGroup',
            subrole: 'AXCard',
            roleCategory: 'card',
            title: 'Previous Section',
            rect: { x: 40, y: 60, w: 680, h: 120 },
            children: [
              {
                id: 'prev-btn',
                role: 'AXButton',
                roleCategory: 'button',
                title: 'Inspect',
                rect: { x: 64, y: 100, w: 100, h: 32 },
              },
            ],
          },
          {
            id: 'sec-heading',
            role: 'AXHeading',
            roleCategory: 'heading',
            title: 'Network Preferences',
            rect: { x: 40, y: headingY, w: 280, h: 28 },
          },
          {
            id: 'next-card',
            role: 'AXGroup',
            subrole: 'AXCard',
            roleCategory: 'card',
            title: 'Next Section',
            rect: { x: 40, y: 270, w: 680, h: 140 },
            children: [
              {
                id: 'next-btn',
                role: 'AXButton',
                roleCategory: 'button',
                title: 'Apply',
                rect: { x: 64, y: 310, w: 100, h: 32 },
              },
            ],
          },
        ],
      });

    // Heading at y=188 -> aboveGap=8pt, belowGap=54pt (inverted proximity!)
    const badSnap = buildScene(188);
    const bad = await analyzeCaptureSnapshot(badSnap, { checkPillOptical: false });
    expectFindingContract(
      bad.analysis.findings,
      { rule: 'heading-proximity-violation', subject: 'sec-heading', axis: 'spacing', signedDelta: 46 },
      { allowExtra: true },
    );

    // Heading at y=226 -> aboveGap=46pt, belowGap=16pt (proper grouping)
    const okSnap = buildScene(226);
    const ok = await analyzeCaptureSnapshot(okSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: ok.analysis, atoms: okSnap.atoms },
      {
        expectedTargets: ['prev-card', 'sec-heading', 'next-card'],
        forbidRules: ['heading-proximity-violation'],
      },
    );
  });

  it('detects card-padding-asymmetry and card-padding-vertical-asymmetry on AXCard containers', async () => {
    // Card [60..460, 60..260]: child 356x156 at (74,74) -> leftPad=14, rightPad=30 (delta=-16); topPad=14, bottomPad=30 (delta=-16)
    const buildCard = (btnX: number, btnY: number) =>
      toMacSnapshot({
        width: 900,
        height: 600,
        children: [
          {
            id: 'pref-card',
            role: 'AXGroup',
            subrole: 'AXCard',
            roleCategory: 'card',
            title: 'Settings Card',
            rect: { x: 60, y: 60, w: 400, h: 200 },
            children: [
              {
                id: 'pref-action',
                role: 'AXButton',
                roleCategory: 'button',
                title: 'Save Changes',
                rect: { x: btnX, y: btnY, w: 356, h: 156 },
              },
            ],
          },
        ],
      });

    const asymSnap = buildCard(74, 74);
    const asym = await analyzeCaptureSnapshot(asymSnap, { checkPillOptical: false });
    expectFindingContract(
      asym.analysis.findings,
      [
        { rule: 'card-padding-asymmetry', subject: 'pref-card', axis: 'spacing', signedDelta: -16 },
        { rule: 'card-padding-vertical-asymmetry', subject: 'pref-card', axis: 'spacing', signedDelta: -16 },
      ],
      { allowExtra: true },
    );

    // Symmetric: left=22, right=22, top=22, bottom=22
    const symSnap = buildCard(82, 82);
    const sym = await analyzeCaptureSnapshot(symSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: sym.analysis, atoms: symSnap.atoms },
      {
        expectedTargets: ['pref-card', 'pref-action'],
        forbidRules: ['card-padding-asymmetry', 'card-padding-vertical-asymmetry'],
      },
    );
  });

  it('detects viewport-edge-flush when a macOS button touches the window boundary', async () => {
    const flushSnap = toMacSnapshot({
      width: 960,
      height: 640,
      children: [
        {
          id: 'flush-btn',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Flush Action',
          rect: { x: 1, y: 120, w: 140, h: 32 },
        },
        {
          id: 'safe-btn',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Safe Action',
          rect: { x: 200, y: 120, w: 140, h: 32 },
        },
      ],
    });
    const flush = await analyzeCaptureSnapshot(flushSnap, { checkPillOptical: false });
    expectFindingContract(
      flush.analysis.findings,
      { rule: 'viewport-edge-flush', subject: 'flush-btn', axis: 'spacing', signedDelta: 1 },
      { allowExtra: true },
    );

    const safeSnap = toMacSnapshot({
      width: 960,
      height: 640,
      children: [
        {
          id: 'inset-btn-1',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'First',
          rect: { x: 24, y: 120, w: 140, h: 32 },
        },
        {
          id: 'inset-btn-2',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Second',
          rect: { x: 184, y: 120, w: 140, h: 32 },
        },
      ],
    });
    const safe = await analyzeCaptureSnapshot(safeSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: safe.analysis, atoms: safeSnap.atoms },
      {
        expectedTargets: ['inset-btn-1', 'inset-btn-2'],
        forbidRules: ['viewport-edge-flush'],
      },
    );
  });
});
