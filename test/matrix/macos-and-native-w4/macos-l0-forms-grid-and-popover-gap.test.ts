import { describe, expect, it } from 'vitest';
import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { expectCleanWithExecutionProof, expectFindingContract } from '../../kit/contracts/index.js';
import { box, makeMacOSPayload, type MacNodeInput } from './_helpers.js';

function toMacSnapshot(opts: Parameters<typeof makeMacOSPayload>[0]) {
  const raw = JSON.stringify(makeMacOSPayload(opts));
  const parsed = parseMacOSCaptureResponse(raw);
  return buildMacOSSnapshot(parsed);
}

describe('macOS native L0 grid columns, container center, forms, desktop stretch, off-grid, and popover gap', () => {
  it('detects grid-column-width-drift and container-center-drift on macOS window layouts', async () => {
    const mkColCard = (id: string, x: number, w: number): MacNodeInput => ({
      id,
      role: 'AXGroup',
      subrole: 'AXCard',
      roleCategory: 'card',
      title: id,
      rect: { x, y: 80, w, h: 160 },
    });

    const driftColSnap = toMacSnapshot({
      width: 1080,
      height: 640,
      children: [mkColCard('col-1', 40, 300), mkColCard('col-2', 360, 300), mkColCard('col-3', 680, 314)],
    });
    const driftCol = await analyzeCaptureSnapshot(driftColSnap, { checkPillOptical: false });
    expectFindingContract(
      driftCol.analysis.findings,
      { rule: 'grid-column-width-drift', subject: 'col-3', axis: 'size', signedDelta: 14 },
      { allowExtra: true },
    );

    const uniformColSnap = toMacSnapshot({
      width: 1080,
      height: 640,
      children: [mkColCard('col-1', 60, 300), mkColCard('col-2', 390, 300), mkColCard('col-3', 720, 300)],
    });
    const uniformCol = await analyzeCaptureSnapshot(uniformColSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: uniformCol.analysis, atoms: uniformColSnap.atoms },
      {
        expectedTargets: ['col-1', 'col-2', 'col-3'],
        forbidRules: ['grid-column-width-drift'],
      },
    );

    // Parent AXCard [200..800] (midX=500); sole child AXButton width=200 at x=414 (midX=514 -> +14pt)
    const offCenterSnap = toMacSnapshot({
      width: 1000,
      height: 640,
      children: [
        {
          id: 'center-panel',
          role: 'AXGroup',
          subrole: 'AXCard',
          roleCategory: 'card',
          title: 'Account Summary',
          rect: { x: 200, y: 120, w: 600, h: 200 },
          children: [
            {
              id: 'center-cta',
              role: 'AXButton',
              roleCategory: 'button',
              title: 'Continue',
              rect: { x: 414, y: 200, w: 200, h: 36 },
            },
          ],
        },
      ],
    });
    const offCenter = await analyzeCaptureSnapshot(offCenterSnap, { checkPillOptical: false });
    expectFindingContract(
      offCenter.analysis.findings,
      { rule: 'container-center-drift', subject: 'center-cta', anchor: 'center-panel', axis: 'x', signedDelta: 14 },
      { allowExtra: true },
    );

    const centeredSnap = toMacSnapshot({
      width: 1000,
      height: 640,
      children: [
        {
          id: 'center-panel',
          role: 'AXGroup',
          subrole: 'AXCard',
          roleCategory: 'card',
          title: 'Account Summary',
          rect: { x: 200, y: 120, w: 600, h: 200 },
          children: [
            {
              id: 'center-cta',
              role: 'AXButton',
              roleCategory: 'button',
              title: 'Continue',
              rect: { x: 400, y: 200, w: 200, h: 36 },
            },
          ],
        },
      ],
    });
    const centered = await analyzeCaptureSnapshot(centeredSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: centered.analysis, atoms: centeredSnap.atoms },
      {
        expectedTargets: ['center-panel', 'center-cta'],
        forbidRules: ['container-center-drift'],
      },
    );
  });

  it('detects form-label-control-misalign on macOS preferences form rows and clears when vertically centered', async () => {
    const buildPrefForm = (labelYOffset: number) => {
      const snap = toMacSnapshot({
        width: 900,
        height: 600,
        children: [
          { id: 'pref-host-field', role: 'AXTextField', roleCategory: 'field', title: 'Server Host', rect: { x: 240, y: 120, w: 280, h: 32 } },
          { id: 'pref-port-field', role: 'AXTextField', roleCategory: 'field', title: 'Server Port', rect: { x: 240, y: 172, w: 280, h: 32 } },
        ],
      });
      const labelAtoms = [
        {
          id: 'macos-lbl-host',
          kind: 'control' as const,
          subKind: 'label' as const,
          tag: 'StaticText',
          label: 'StaticText(Server Host:)',
          text: 'Server Host:',
          selector: 'AXStaticText#lbl-host',
          regionId: 'region-content',
          ancestorAtomIds: [],
          directParentId: 'win-root',
          associatedControlId: 'macos-pref-host-field',
          rect: box(100, 126 + labelYOffset, 128, 20),
        },
        {
          id: 'macos-lbl-port',
          kind: 'control' as const,
          subKind: 'label' as const,
          tag: 'StaticText',
          label: 'StaticText(Server Port:)',
          text: 'Server Port:',
          selector: 'AXStaticText#lbl-port',
          regionId: 'region-content',
          ancestorAtomIds: [],
          directParentId: 'win-root',
          associatedControlId: 'macos-pref-port-field',
          rect: box(100, 178, 128, 20),
        },
      ];
      return { ...snap, atoms: [...labelAtoms, ...snap.atoms] };
    };

    const badSnap = buildPrefForm(6);
    const bad = await analyzeCaptureSnapshot(badSnap, { checkPillOptical: false });
    expectFindingContract(
      bad.analysis.findings,
      { rule: 'form-label-control-misalign', subject: 'macos-lbl-host', anchor: 'pref-host-field', axis: 'y', signedDelta: 6 },
      { allowExtra: true },
    );

    const alignedSnap = buildPrefForm(0);
    const aligned = await analyzeCaptureSnapshot(alignedSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: aligned.analysis, atoms: alignedSnap.atoms },
      {
        expectedTargets: ['macos-lbl-host', 'pref-host-field', 'pref-port-field'],
        forbidRules: ['form-label-control-misalign'],
      },
    );
  });

  it('detects desktop-only responsive-stretch-overflow on wide macOS windows while exempting full-width AXTable', async () => {
    const stretchedSnap = toMacSnapshot({
      width: 1680,
      height: 900,
      children: [
        { id: 'wide-search-field', role: 'AXTextField', roleCategory: 'field', title: 'Global Query', rect: { x: 40, y: 100, w: 1280, h: 36 } },
        { id: 'wide-data-table', role: 'AXTable', roleCategory: 'table', title: 'Events Table', rect: { x: 40, y: 168, w: 1600, h: 480 } },
      ],
    });
    const stretched = await analyzeCaptureSnapshot(stretchedSnap, { checkPillOptical: false });
    expectFindingContract(
      stretched.analysis.findings,
      { rule: 'responsive-stretch-overflow', subject: 'wide-search-field', axis: 'size', signedDelta: 320 },
      { allowExtra: true },
    );

    const constrainedSnap = toMacSnapshot({
      width: 1680,
      height: 900,
      children: [
        { id: 'bounded-field', role: 'AXTextField', roleCategory: 'field', title: 'Bounded Query', rect: { x: 40, y: 100, w: 640, h: 36 } },
        { id: 'full-table', role: 'AXTable', roleCategory: 'table', title: 'Full Table', rect: { x: 40, y: 168, w: 1600, h: 480 } },
      ],
    });
    const constrained = await analyzeCaptureSnapshot(constrainedSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: constrained.analysis, atoms: constrainedSnap.atoms },
      {
        expectedTargets: ['bounded-field', 'full-table'],
        forbidRules: ['responsive-stretch-overflow'],
      },
    );
  });

  it('detects spacing-off-grid with gridStepPx=8, stays silent by default, and checks popover-anchor-gap on AXPopover layers', async () => {
    const offGridSnap = toMacSnapshot({
      width: 900,
      height: 600,
      children: [
        { id: 'g-btn-1', role: 'AXButton', roleCategory: 'button', title: 'One', rect: { x: 40, y: 100, w: 120, h: 32 } },
        { id: 'g-btn-2', role: 'AXButton', roleCategory: 'button', title: 'Two', rect: { x: 173, y: 100, w: 120, h: 32 } },
        { id: 'g-btn-3', role: 'AXButton', roleCategory: 'button', title: 'Three', rect: { x: 306, y: 100, w: 120, h: 32 } },
      ],
    });

    const defaultRun = await analyzeCaptureSnapshot(offGridSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: defaultRun.analysis, atoms: offGridSnap.atoms },
      { expectedTargets: ['g-btn-1', 'g-btn-2', 'g-btn-3'], forbidRules: ['spacing-off-grid'] },
    );

    const gridRun = await analyzeCaptureSnapshot(offGridSnap, {
      checkPillOptical: false,
      spacingOptions: { gridStepPx: 8 },
    });
    expectFindingContract(
      gridRun.analysis.findings,
      { rule: 'spacing-off-grid', subject: 'g-btn-2', anchor: 'g-btn-1', axis: 'spacing', signedDelta: -3 },
      { allowExtra: true },
    );

    const popBase = toMacSnapshot({
      width: 900,
      height: 600,
      children: [{ id: 'pop-item-1', role: 'AXButton', roleCategory: 'button', title: 'Copy Link', rect: { x: 200, y: 196, w: 180, h: 32 } }],
    });
    const detachedPop = await analyzeCaptureSnapshot(
      {
        ...popBase,
        layer: {
          id: 'layer-popover',
          kind: 'popover',
          label: 'Share Popover',
          index: 1,
          anchor: { triggerRect: box(200, 120, 120, 32), surfaceRect: box(200, 188, 220, 120), triggerLabel: 'Share' },
        },
      },
      { checkPillOptical: false },
    );
    expectFindingContract(
      detachedPop.analysis.findings,
      { rule: 'popover-anchor-gap', subject: 'LAYER-SURFACE-layer-popover', axis: 'spacing', signedDelta: 12 },
      { allowExtra: true },
    );

    const cleanPop = await analyzeCaptureSnapshot(
      {
        ...popBase,
        layer: {
          id: 'layer-popover-ok',
          kind: 'popover',
          label: 'Share Popover',
          index: 1,
          anchor: { triggerRect: box(200, 120, 120, 32), surfaceRect: box(200, 158, 220, 120), triggerLabel: 'Share' },
        },
      },
      { checkPillOptical: false },
    );
    expectCleanWithExecutionProof(
      { analysis: cleanPop.analysis, atoms: popBase.atoms },
      {
        expectedTargets: ['pop-item-1'],
        forbidRules: ['popover-anchor-gap', 'popover-anchor-misalign', 'popover-viewport-overflow'],
      },
    );
  });

  it('preserves toggle/range widget isolation when AXCheckBox and AXSlider share a macOS row with AXButton', async () => {
    const rowSnap = toMacSnapshot({
      width: 900,
      height: 500,
      children: [
        { id: 'enable-switch', role: 'AXCheckBox', subrole: 'AXSwitch', roleCategory: 'button', title: 'Enable Sync', rect: { x: 40, y: 106, w: 38, h: 20 } },
        { id: 'volume-slider', role: 'AXSlider', roleCategory: 'field', title: 'Volume', rect: { x: 100, y: 108, w: 140, h: 16 } },
        { id: 'apply-btn', role: 'AXButton', roleCategory: 'button', title: 'Apply', rect: { x: 260, y: 100, w: 96, h: 32 } },
      ],
    });
    const res = await analyzeCaptureSnapshot(rowSnap, { checkPillOptical: false });
    expectCleanWithExecutionProof(
      { analysis: res.analysis, atoms: rowSnap.atoms },
      { expectedTargets: ['enable-switch', 'volume-slider', 'apply-btn'], forbidRules: ['row-height-inconsistent'] },
    );
  });
});
