import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  encodePng,
  loadAndroidDumpSnapshots,
  loadIosDumpSnapshots,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseIosLayersFromTree,
  scanMobileTarget,
} from '../src/index.js';
import type { BoxRect, DriftFinding } from '../src/index.js';

// Offline anonymous reconstructed fixtures covering 8 cross-state mobile dimensions.
// Capture boundaries, ground-truth derivations, and unresolved gaps are documented in
// docs/NATIVE_STATE_MATRIX.md.
const fixturesDir = fileURLToPath(new URL('./fixtures/native-states/', import.meta.url));
const readFixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf8');

// Unresolved adapter gap reproducers stay out of the default pass bar until their
// corresponding Android/iOS adapter fixes land. Never use `it.fails`, which masks
// unexpected exceptions. Run explicitly with:
//   UI_CALIPER_RUN_UNRESOLVED_GAPS=1 pnpm exec vitest run test/native-state-matrix.test.ts -t "Unresolved adapter gaps"
const RUN_UNRESOLVED_GAPS = process.env.UI_CALIPER_RUN_UNRESOLVED_GAPS === '1';
const describeUnresolvedGaps = RUN_UNRESOLVED_GAPS ? describe : describe.skip;

interface ExpectedFinding {
  rule: DriftFinding['rule'];
  axis?: DriftFinding['axis'];
  subject?: { text?: string };
  anchor?: { text?: string };
  deltaPx: number;
  spacingMetrics?: Record<string, unknown>;
}

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function shiftXmlBoundsList(
  xml: string,
  boundsList: readonly string[],
  dx: number,
  dy: number,
): string {
  let out = xml;
  for (const bounds of boundsList) {
    const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(bounds);
    if (!match) {
      throw new Error(`Invalid Android bounds token: ${bounds}`);
    }
    const shifted = `[${Number(match[1]) + dx},${Number(match[2]) + dy}][${Number(match[3]) + dx},${Number(match[4]) + dy}]`;
    expect(out).toContain(`bounds="${bounds}"`);
    out = out.replace(`bounds="${bounds}"`, `bounds="${shifted}"`);
  }
  return out;
}

function shiftIosSubtree(
  node: {
    rect?: { x: number; y: number; width: number; height: number };
    frame?: { x: number; y: number; width: number; height: number };
    children?: unknown[];
  },
  dx: number,
  dy: number,
): void {
  if (node.rect) {
    node.rect.x += dx;
    node.rect.y += dy;
  }
  if (node.frame) {
    node.frame.x += dx;
    node.frame.y += dy;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (child && typeof child === 'object') {
        shiftIosSubtree(child as Parameters<typeof shiftIosSubtree>[0], dx, dy);
      }
    }
  }
}

function findingSortKey(f: {
  rule: string;
  subject?: { text?: string };
  anchor?: { text?: string };
  deltaPx?: number;
}): string {
  return [
    f.rule,
    f.subject?.text ?? '',
    f.anchor?.text ?? '',
    f.deltaPx ?? '',
  ].join('|');
}

function expectExactFindings(
  findings: readonly DriftFinding[],
  expected: readonly ExpectedFinding[],
): void {
  const actualSorted = [...findings].sort((a, b) =>
    findingSortKey(a).localeCompare(findingSortKey(b)),
  );
  const expectedSorted = [...expected].sort((a, b) =>
    findingSortKey(a).localeCompare(findingSortKey(b)),
  );
  expect(actualSorted).toHaveLength(expectedSorted.length);
  expect(actualSorted).toMatchObject(expectedSorted);
}

describe('1. Compose and SwiftUI semantic merging', () => {
  it('Android Compose merged clickable nodes extract one control per row and catch injected drift/overlap', () => {
    const density = 2.75;
    const xml = readFixture('compose-semantic-merge.android.xml');
    const parsed = parseAndroidUiAutomatorXml(xml, { density });

    expect(parsed.viewport).toEqual({ width: 392.73, height: 872.73 });
    expect(parsed.atoms.map(a => a.text)).toEqual([
      'Account Plan',
      'Billing History',
      'Security Keys',
    ]);
    expect(parsed.atoms.map(a => a.rect.left)).toEqual([16, 16, 16]);
    expect(parsed.atoms.map(a => a.rect.height)).toEqual([48, 48, 48]);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(clean.findings, []);

    // Inject +8 dp (+22 px at 2.75) horizontal shift on "Billing History" (left 16 -> 24, right 376 -> 384).
    // Derived multiset: left/right rail drift (+8 dp each) plus viewport margin asymmetry
    // (leftMargin=16 on "Account Plan" vs rightMargin=392.73-384=8.73 on "Billing History" -> +7.27 dp).
    const driftedXml = shiftXmlBoundsList(xml, ['[44,506][1034,638]'], 22, 0);
    const drifted = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(driftedXml, { density }),
      platform: 'android',
    });
    expectExactFindings(drifted.findings, [
      {
        rule: 'x-rail-left-drift',
        axis: 'x',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 8,
      },
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 8,
      },
      {
        rule: 'viewport-margin-asymmetry',
        axis: 'spacing',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 7.27,
        spacingMetrics: { kind: 'margin', unit: 'dp' },
      },
    ]);

    // Inject 8 dp vertical overlap: move "Security Keys" AND its descendant subtree up by 24 dp (-66 px)
    // into "Billing History" (bottom 232 dp).
    const overlappedXml = shiftXmlBoundsList(
      xml,
      ['[44,682][1034,814]', '[66,704][990,792]', '[88,715][770,781]'],
      0,
      -66,
    );
    const overlapped = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(overlappedXml, { density }),
      platform: 'android',
    });
    expectExactFindings(overlapped.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Billing History' },
        subject: { text: 'Security Keys' },
        deltaPx: 8,
        spacingMetrics: { unit: 'dp', highlightRect: { top: 224, height: 8 } },
      },
    ]);
  });

  it('iOS SwiftUI idb combined buttons extract one control per row and catch injected drift/overlap', () => {
    const raw = readFixture('swiftui-semantic-merge.ios.idb.json');
    const parsed = parseIosAccessibilityTree(raw);

    expect(parsed.viewport).toEqual({ width: 393, height: 852 });
    expect(parsed.atoms.map(a => [a.kind, a.text])).toEqual([
      ['heading', 'Workspace'],
      ['control', 'Account Plan'],
      ['control', 'Billing History'],
      ['control', 'Security Keys'],
    ]);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
    expectExactFindings(clean.findings, []);

    // Inject +8 pt horizontal shift on "Billing History" (left 16 -> 24, right 377 -> 385).
    // Derived multiset: left/right rail drift (+8 pt each) plus viewport margin asymmetry
    // (leftMargin=16 on "Account Plan" vs rightMargin=393-385=8 on "Billing History" -> +8 pt).
    const driftedTree = JSON.parse(raw);
    shiftIosSubtree(driftedTree[0].children[2], 8, 0);
    const drifted = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(driftedTree),
      platform: 'ios',
    });
    expectExactFindings(drifted.findings, [
      {
        rule: 'x-rail-left-drift',
        axis: 'x',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 8,
      },
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 8,
      },
      {
        rule: 'viewport-margin-asymmetry',
        axis: 'spacing',
        subject: { text: 'Billing History' },
        anchor: { text: 'Account Plan' },
        deltaPx: 8,
        spacingMetrics: { kind: 'margin', unit: 'pt' },
      },
    ]);

    // Inject 8 pt vertical overlap: move "Security Keys" from y=248 to y=224 (Billing History ends at 232).
    const overlappedTree = JSON.parse(raw);
    shiftIosSubtree(overlappedTree[0].children[3], 0, -24);
    const overlapped = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(overlappedTree),
      platform: 'ios',
    });
    expectExactFindings(overlapped.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Billing History' },
        subject: { text: 'Security Keys' },
        deltaPx: 8,
        spacingMetrics: { unit: 'pt', highlightRect: { top: 224, height: 8 } },
      },
    ]);
  });
});

describe('2. Clickable parent-child hierarchy', () => {
  it('Android isolates clickable CardView/ViewGroup ancestors from child buttons while catching sibling overlap', () => {
    const density = 2.625;
    const xml = readFixture('clickable-parent-child.android.xml');
    const parsed = parseAndroidUiAutomatorXml(xml, { density });

    const card = parsed.atoms.find(a => a.kind === 'card')!;
    const follow = parsed.atoms.find(a => a.text === 'Follow')!;
    expect(card).toBeDefined();
    expect(follow.ancestorAtomIds).toEqual([card.id]);
    // Clickable ViewGroup row defers to inner clickable buttons ("Edit", "Share").
    expect(parsed.atoms.map(a => a.text)).toEqual([undefined, 'Follow', 'Edit', 'Share']);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(clean.findings, []);

    // Shift "Share" left by 24 dp (-63 px) so it overlaps "Edit" (right 272 dp) by 8 dp.
    const faultXml = shiftXmlBoundsList(xml, ['[756,682][1008,808]'], -63, 0);
    const fault = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(faultXml, { density }),
      platform: 'android',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Edit' },
        subject: { text: 'Share' },
        deltaPx: 8,
        spacingMetrics: { unit: 'dp', highlightRect: { left: 264, width: 8 } },
      },
    ]);
  });

  it('iOS links ancestorAtomIds for Cell/Button nesting without false overlap while catching sibling overlap', () => {
    const raw = readFixture('clickable-parent-child.ios.wda.json');
    const parsed = parseIosAccessibilityTree(raw);

    const card = parsed.atoms.find(a => a.kind === 'card')!;
    const follow = parsed.atoms.find(a => a.text === 'Follow')!;
    const row = parsed.atoms.find(a => a.text === 'Permissions Row')!;
    const edit = parsed.atoms.find(a => a.text === 'Edit')!;
    const share = parsed.atoms.find(a => a.text === 'Share')!;
    expect(follow.ancestorAtomIds).toEqual([card.id]);
    expect(edit.ancestorAtomIds).toEqual([row.id]);
    expect(share.ancestorAtomIds).toEqual([row.id]);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
    expectExactFindings(clean.findings, []);

    // Shift "Share" left from x=280 to x=256 so it overlaps "Edit" (right=264) by 8 pt.
    const faultTree = JSON.parse(raw);
    shiftIosSubtree(faultTree.value.children[1].children[1], -24, 0);
    const fault = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(faultTree),
      platform: 'ios',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Edit' },
        subject: { text: 'Share' },
        deltaPx: 8,
        spacingMetrics: { unit: 'pt', highlightRect: { left: 256, width: 8 } },
      },
    ]);
  });
});

describe('3. Decorative, hidden, and disabled child nodes', () => {
  it('Android ignores hairlines, decorative icons, and hidden overlapping controls while catching visible faults', () => {
    const density = 3;
    const xml = readFixture('decorative-children.android.xml');
    const parsed = parseAndroidUiAutomatorXml(xml, { density });

    expect(parsed.atoms.map(a => a.text)).toEqual([undefined, 'Cancel', 'Confirm']);
    expect(parsed.stats.prunedSubtrees).toBeGreaterThanOrEqual(2);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(clean.findings, []);

    // Fault A: shift "Confirm" left by 24 dp (-72 px) to overlap "Cancel" by 8 dp.
    const overlapXml = shiftXmlBoundsList(xml, ['[432,576][720,720]'], -72, 0);
    const overlap = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(overlapXml, { density }),
      platform: 'android',
    });
    expectExactFindings(overlap.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Cancel' },
        subject: { text: 'Confirm' },
        deltaPx: 8,
        spacingMetrics: { unit: 'dp', highlightRect: { left: 120, width: 8 } },
      },
    ]);

    // Fault B: shrink "Cancel" height from 48 dp (144 px) to 36 dp (108 px).
    // Derived multiset: touch-target-too-small (-12 dp vs 48 dp) plus y-rail-row-misalign
    // (+12 dp bottom offset on same-row "Confirm" relative to "Cancel").
    const smallXml = xml.replace(
      'text="Cancel" clickable="true" bounds="[96,576][384,720]"',
      'text="Cancel" clickable="true" bounds="[96,576][384,684]"',
    );
    const small = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(smallXml, { density }),
      platform: 'android',
    });
    expectExactFindings(small.findings, [
      {
        rule: 'touch-target-too-small',
        axis: 'size',
        subject: { text: 'Cancel' },
        anchor: { text: 'Cancel' },
        deltaPx: -12,
        spacingMetrics: { unit: 'dp', measuredPx: 36, expectedPx: 48 },
      },
      {
        rule: 'y-rail-row-misalign',
        axis: 'y',
        subject: { text: 'Confirm' },
        anchor: { text: 'Cancel' },
        deltaPx: 12,
      },
    ]);
  });

  it('iOS ignores decorative images, hairlines, hidden/disabled buttons, and safe-area slivers', () => {
    const raw = readFixture('decorative-children.ios.wda.json');
    const parsed = parseIosAccessibilityTree(raw);

    expect(parsed.atoms.map(a => a.text)).toEqual(['confirm_card', 'Cancel', 'Confirm']);

    const clean = analyzeAtomsAndOptical({
      ...parsed,
      platform: 'ios',
      spacingOptions: { safeAreaInsets: { top: 47, bottom: 34 } },
    });
    expectExactFindings(clean.findings, []);

    // Fault A: shift "Confirm" left from x=144 to x=120 to overlap "Cancel" (right=128) by 8 pt.
    const overlapTree = JSON.parse(raw);
    shiftIosSubtree(overlapTree.value.children[0].children[5], -24, 0);
    const overlap = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(overlapTree),
      platform: 'ios',
    });
    expectExactFindings(overlap.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Cancel' },
        subject: { text: 'Confirm' },
        deltaPx: 8,
        spacingMetrics: { unit: 'pt', highlightRect: { left: 120, width: 8 } },
      },
    ]);

    // Fault B: shrink "Cancel" height from 48 pt to 36 pt (< 44 pt iOS minimum).
    // Derived multiset: touch-target-too-small (-8 pt vs 44 pt) plus y-rail-row-misalign
    // (+12 pt bottom offset on same-row "Confirm" relative to "Cancel").
    const smallTree = JSON.parse(raw);
    smallTree.value.children[0].children[4].rect.height = 36;
    const small = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(smallTree),
      platform: 'ios',
    });
    expectExactFindings(small.findings, [
      {
        rule: 'touch-target-too-small',
        axis: 'size',
        subject: { text: 'Cancel' },
        anchor: { text: 'Cancel' },
        deltaPx: -8,
        spacingMetrics: { unit: 'pt', measuredPx: 36, expectedPx: 44 },
      },
      {
        rule: 'y-rail-row-misalign',
        axis: 'y',
        subject: { text: 'Confirm' },
        anchor: { text: 'Cancel' },
        deltaPx: 12,
      },
    ]);
  });
});

describe('4. RTL, CJK+EN long text, and large font', () => {
  it('Android validates right-aligned RTL rails and left-edge menu overflow with bilingual 60 dp controls', () => {
    const density = 3;
    const xml = readFixture('rtl-long-text-large-font.android.xml');
    const [base, menu] = parseAndroidLayersFromXml(xml, { density });

    expect(base.atoms.filter(a => a.inNavContainer).map(a => a.text)).toEqual([
      'إعدادات الحساب — 账户安全',
      'رجوع',
    ]);
    expect(menu.layer.kind).toBe('menu');
    expect(menu.layer.anchor?.surfaceRect).toEqual(box(16, 402, 160, 108));

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android' });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    // Fault A: shift 2nd right-aligned bilingual button left by 6 dp (-18 px) -> right edge drifts -6 dp.
    const driftXml = shiftXmlBoundsList(xml, ['[168,588][1032,768]'], -18, 0);
    const [driftBase] = parseAndroidLayersFromXml(driftXml, { density });
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'android' });
    expectExactFindings(driftRes.findings, [
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
        anchor: { text: 'رجوع' },
        deltaPx: -6,
      },
    ]);

    // Fault B: push RTL left-anchored PopupMenu AND its child buttons left by 26 dp (-78 px)
    // so the menu surface extends 10 dp (-30 px) past the left viewport edge.
    const overflowXml = shiftXmlBoundsList(
      xml,
      ['[48,1206][528,1530]', '[60,1224][516,1368]', '[60,1380][516,1524]'],
      -78,
      0,
    );
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    expect(overflowMenu.layer.anchor?.surfaceRect).toEqual(box(-10, 402, 160, 108));
    expect(overflowMenu.atoms.map(a => a.rect.left)).toEqual([-6, -6]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { direction: 'left', unit: 'dp', measuredPx: 10 },
      },
    ]);
  });

  it('iOS validates right-aligned RTL rails and left-edge menu overflow with bilingual 60 pt controls', () => {
    const raw = readFixture('rtl-long-text-large-font.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.atoms.filter(a => a.inNavContainer).map(a => a.text)).toEqual([
      'إعدادات الحساب — 账户安全',
      'رجوع',
    ]);
    expect(menu.layer.kind).toBe('menu');
    expect(menu.layer.anchor?.surfaceRect).toEqual(box(16, 406, 160, 108));

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios' });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    // Fault A: shift 2nd right-aligned bilingual button left by 6 pt -> right edge drifts -6 pt.
    const driftTree = JSON.parse(raw);
    shiftIosSubtree(driftTree.value.children[2], -6, 0);
    const [driftBase] = parseIosLayersFromTree(driftTree);
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'ios' });
    expectExactFindings(driftRes.findings, [
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
        anchor: { text: 'رجوع' },
        deltaPx: -6,
      },
    ]);

    // Fault B: push RTL left-anchored Menu AND its MenuItem subtree left by 26 pt (x: 16 -> -10).
    const overflowTree = JSON.parse(raw);
    shiftIosSubtree(overflowTree.value.children[5], -26, 0);
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    expect(overflowMenu.layer.anchor?.surfaceRect).toEqual(box(-10, 406, 160, 108));
    expect(overflowMenu.atoms.map(a => a.rect.left)).toEqual([-6, -6]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { direction: 'left', unit: 'pt', measuredPx: 10 },
      },
    ]);
  });
});

describe('5. Scroll recycling and duplicate offline frames', () => {
  it('Android prunes off-screen rows, caps RecyclerView sampling, keeps duplicate resource-ids, and replays duplicate frames cleanly', async () => {
    const density = 2;
    const treePath = join(fixturesDir, 'scroll-recycled-list.android.xml');
    const xml = readFileSync(treePath, 'utf8');
    const parsed = parseAndroidUiAutomatorXml(xml, { density });

    // Row 0 is off-screen above (pruned), rows 1..19 sampled (19 rows), rows 20..22 capped by maxRowsPerList=20, row 23 off-screen below.
    expect(parsed.stats.virtualItemsSampled).toBe(19);
    expect(parsed.stats.prunedSubtrees).toBeGreaterThanOrEqual(5);
    expect(parsed.atoms).toHaveLength(19);
    expect(new Set(parsed.atoms.map(a => a.id)).size).toBe(19);
    expect(new Set(parsed.atoms.map(a => a.regionId)).size).toBe(19);
    expect(parsed.atoms.every(a => a.testId === 'sample:id/row_btn')).toBe(true);

    // Duplicate frame replay via scanMobileTarget must produce identical decisions without state leakage.
    const { results: [frameA, frameB] } = await scanMobileTarget({
      platform: 'android',
      treePath,
      density,
      extraLayers: [{ treePath, kind: 'tab-panel', label: 'duplicate-frame' }],
    });
    expect(frameA.layer?.kind).toBe('base');
    expect(frameB.layer?.label).toBe('duplicate-frame');
    expect(frameB.layer?.kind).toBe('tab-panel');
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expectExactFindings(frameA.analysis.findings, []);
    expectExactFindings(frameB.analysis.findings, []);

    // Inject 6 dp vertical overlap between recycled Row 2 (bottom 152 dp) and Row 3 (top moved 160 -> 146 dp).
    const faultXml = xml.replaceAll('[32,320][1048,416]', '[32,292][1048,388]');
    const fault = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(faultXml, { density }),
      platform: 'android',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Row 2' },
        subject: { text: 'Row 3' },
        deltaPx: 6,
        spacingMetrics: { unit: 'dp', highlightRect: { top: 146, height: 6 } },
      },
    ]);
  });

  it('iOS prunes off-screen cells, caps CollectionView sampling, keeps duplicate AXUniqueIds, and replays duplicate frames cleanly', async () => {
    const treePath = join(fixturesDir, 'scroll-recycled-list.ios.idb.json');
    const raw = readFileSync(treePath, 'utf8');
    const parsed = parseIosAccessibilityTree(raw);

    expect(parsed.stats.virtualItemsSampled).toBe(19);
    expect(parsed.stats.prunedSubtrees).toBeGreaterThanOrEqual(5);
    expect(parsed.atoms).toHaveLength(19);
    expect(new Set(parsed.atoms.map(a => a.id)).size).toBe(19);
    expect(new Set(parsed.atoms.map(a => a.regionId)).size).toBe(19);
    expect(parsed.atoms.every(a => a.testId === 'row_btn')).toBe(true);

    const { results: [frameA, frameB] } = await scanMobileTarget({
      platform: 'ios',
      treePath,
      scaleFactor: 3,
      extraLayers: [{ treePath, kind: 'tab-panel', label: 'duplicate-frame' }],
    });
    expect(frameA.layer?.kind).toBe('base');
    expect(frameB.layer?.label).toBe('duplicate-frame');
    expect(frameB.layer?.kind).toBe('tab-panel');
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expectExactFindings(frameA.analysis.findings, []);
    expectExactFindings(frameB.analysis.findings, []);

    // Inject 6 pt overlap between recycled Row 2 (bottom 152 pt) and Row 3 (top moved 160 -> 146 pt).
    const faultTree = JSON.parse(raw);
    shiftIosSubtree(faultTree[0].children[0].children[3], 0, -14);
    const fault = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(faultTree),
      platform: 'ios',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Row 2' },
        subject: { text: 'Row 3' },
        deltaPx: 6,
        spacingMetrics: { unit: 'pt', highlightRect: { top: 146, height: 6 } },
      },
    ]);
  });
});

describe('6. Soft keyboard pruning and nested/anchored overlays', () => {
  it('Android prunes IME keyboard window, isolates Sheet > PopupMenu layers, and validates anchored popover faults', async () => {
    const density = 3;
    const xml = readFixture('keyboard-and-overlays.android.xml');
    const layers = parseAndroidLayersFromXml(xml, { density });

    expect(layers.map(l => l.layer.kind)).toEqual(['base', 'sheet', 'menu']);
    expect(layers.map(l => l.atoms.map(a => a.text))).toEqual([
      ['Message', 'Send'],
      ['Attach Photo'],
      ['Camera', 'Gallery'],
    ]);
    for (const layer of layers) {
      const res = analyzeAtomsAndOptical({ ...layer, platform: 'android' });
      expectExactFindings(res.findings, []);
    }

    // Anchored extraLayer checks via scanMobileTarget (clean vs misalign, trigger overlap, viewport overflow).
    const dir = await mkdtemp(join(tmpdir(), 'caliper-android-overlay-'));
    try {
      const basePath = join(dir, 'base.xml');
      const cleanMenuPath = join(dir, 'menu-clean.xml');
      const driftMenuPath = join(dir, 'menu-drift.xml');
      const overlapMenuPath = join(dir, 'menu-overlap.xml');
      const overflowMenuPath = join(dir, 'menu-overflow.xml');

      await writeFile(basePath, `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.widget.Button" text="Trigger" clickable="true" bounds="[48,552][336,696]"/>
      </node></hierarchy>`);
      const makeMenu = (leftDp: number, topDp: number, widthDp: number, heightDp: number) =>
        `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.PopupMenu" bounds="[${leftDp * 3},${topDp * 3},${(leftDp + widthDp) * 3},${(topDp + heightDp) * 3}]">
            <node class="android.widget.Button" text="Item" clickable="true" bounds="[${(leftDp + 4) * 3},${(topDp + 4) * 3},${(leftDp + widthDp - 4) * 3},${(topDp + 52) * 3}]"/>
          </node></node></hierarchy>`.replace(/\[(-?\d+),(-?\d+),(-?\d+),(-?\d+)\]/g, '[$1,$2][$3,$4]');

      await writeFile(cleanMenuPath, makeMenu(16, 238, 160, 120));
      await writeFile(driftMenuPath, makeMenu(21, 238, 160, 120));
      await writeFile(overlapMenuPath, makeMenu(16, 224, 160, 120));
      await writeFile(overflowMenuPath, makeMenu(16, 694, 160, 120));

      const triggerRect = box(16, 184, 96, 48);
      const { results } = await scanMobileTarget({
        platform: 'android',
        treePath: basePath,
        density,
        extraLayers: [
          { treePath: cleanMenuPath, kind: 'menu', label: 'clean', triggerRect },
          { treePath: driftMenuPath, kind: 'menu', label: 'drift', triggerRect },
          { treePath: overlapMenuPath, kind: 'menu', label: 'overlap', triggerRect },
          { treePath: overflowMenuPath, kind: 'menu', label: 'overflow', triggerRect },
        ],
      });

      expect(results).toHaveLength(5);
      expect(results[0].layer?.kind).toBe('base');
      expectExactFindings(results[0].analysis.findings, []);
      expect(results.slice(1).map(r => r.layer?.label)).toEqual([
        'clean',
        'drift',
        'overlap',
        'overflow',
      ]);

      const byLabel = new Map(results.slice(1).map(r => [r.layer?.label, r]));
      const expectedOverlays: readonly {
        label: string;
        surfaceRect: BoxRect;
        findings: readonly ExpectedFinding[];
      }[] = [
        { label: 'clean', surfaceRect: box(16, 238, 160, 120), findings: [] },
        {
          label: 'drift',
          surfaceRect: box(21, 238, 160, 120),
          findings: [{ rule: 'popover-anchor-misalign', axis: 'x', deltaPx: 5 }],
        },
        {
          label: 'overlap',
          surfaceRect: box(16, 224, 160, 120),
          findings: [
            {
              rule: 'popover-anchor-gap',
              axis: 'spacing',
              deltaPx: 8,
              spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'dp' },
            },
          ],
        },
        {
          label: 'overflow',
          surfaceRect: box(16, 694, 160, 120),
          findings: [
            {
              rule: 'popover-viewport-overflow',
              axis: 'spacing',
              deltaPx: 14,
              spacingMetrics: { direction: 'bottom', unit: 'dp' },
            },
          ],
        },
      ];

      for (const spec of expectedOverlays) {
        const res = byLabel.get(spec.label);
        expect(res).toBeDefined();
        expect(res!.layer?.kind).toBe('menu');
        expect(res!.layer?.label).toBe(spec.label);
        expect(res!.layer?.anchor?.triggerRect).toEqual(triggerRect);
        expect(res!.layer?.anchor?.surfaceRect).toEqual(spec.surfaceRect);
        expectExactFindings(res!.analysis.findings, spec.findings);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('iOS prunes Keyboard, deduplicates structural Popover wrapper, isolates Sheet > Popover, and validates anchored faults', async () => {
    const raw = readFixture('keyboard-and-overlays.ios.wda.json');
    const layers = parseIosLayersFromTree(raw);

    expect(layers.map(l => l.layer.kind)).toEqual(['base', 'sheet', 'popover']);
    expect(layers.map(l => l.atoms.map(a => a.text))).toEqual([
      ['Message', 'Send'],
      ['Attach Photo'],
      ['Camera', 'Gallery'],
    ]);
    for (const layer of layers) {
      const res = analyzeAtomsAndOptical({ ...layer, platform: 'ios' });
      expectExactFindings(res.findings, []);
    }

    const dir = await mkdtemp(join(tmpdir(), 'caliper-ios-overlay-'));
    try {
      const basePath = join(dir, 'base.json');
      const cleanMenuPath = join(dir, 'menu-clean.json');
      const driftMenuPath = join(dir, 'menu-drift.json');
      const overlapMenuPath = join(dir, 'menu-overlap.json');
      const overflowMenuPath = join(dir, 'menu-overflow.json');

      await writeFile(basePath, JSON.stringify({
        value: {
          type: 'Window', rect: { x: 0, y: 0, width: 393, height: 852 },
          children: [{ type: 'Button', label: 'Trigger', rect: { x: 16, y: 184, width: 96, height: 48 } }],
        },
      }));
      const makeMenu = (x: number, y: number, w: number, h: number) => JSON.stringify({
        value: {
          type: 'Window', rect: { x: 0, y: 0, width: 393, height: 852 },
          children: [{
            type: 'Menu', label: 'Menu', rect: { x, y, width: w, height: h },
            children: [{ type: 'MenuItem', label: 'Item', rect: { x: x + 4, y: y + 4, width: w - 8, height: 48 } }],
          }],
        },
      });

      await writeFile(cleanMenuPath, makeMenu(16, 238, 160, 120));
      await writeFile(driftMenuPath, makeMenu(21, 238, 160, 120));
      await writeFile(overlapMenuPath, makeMenu(16, 224, 160, 120));
      await writeFile(overflowMenuPath, makeMenu(16, 746, 160, 120));

      const triggerRect = box(16, 184, 96, 48);
      const { results } = await scanMobileTarget({
        platform: 'ios',
        treePath: basePath,
        scaleFactor: 3,
        extraLayers: [
          { treePath: cleanMenuPath, kind: 'menu', label: 'clean', triggerRect },
          { treePath: driftMenuPath, kind: 'menu', label: 'drift', triggerRect },
          { treePath: overlapMenuPath, kind: 'menu', label: 'overlap', triggerRect },
          { treePath: overflowMenuPath, kind: 'menu', label: 'overflow', triggerRect },
        ],
      });

      expect(results).toHaveLength(5);
      expect(results[0].layer?.kind).toBe('base');
      expectExactFindings(results[0].analysis.findings, []);
      expect(results.slice(1).map(r => r.layer?.label)).toEqual([
        'clean',
        'drift',
        'overlap',
        'overflow',
      ]);

      const byLabel = new Map(results.slice(1).map(r => [r.layer?.label, r]));
      const expectedOverlays: readonly {
        label: string;
        surfaceRect: BoxRect;
        findings: readonly ExpectedFinding[];
      }[] = [
        { label: 'clean', surfaceRect: box(16, 238, 160, 120), findings: [] },
        {
          label: 'drift',
          surfaceRect: box(21, 238, 160, 120),
          findings: [{ rule: 'popover-anchor-misalign', axis: 'x', deltaPx: 5 }],
        },
        {
          label: 'overlap',
          surfaceRect: box(16, 224, 160, 120),
          findings: [
            {
              rule: 'popover-anchor-gap',
              axis: 'spacing',
              deltaPx: 8,
              spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'pt' },
            },
          ],
        },
        {
          label: 'overflow',
          surfaceRect: box(16, 746, 160, 120),
          findings: [
            {
              rule: 'popover-viewport-overflow',
              axis: 'spacing',
              deltaPx: 14,
              spacingMetrics: { direction: 'bottom', unit: 'pt' },
            },
          ],
        },
      ];

      for (const spec of expectedOverlays) {
        const res = byLabel.get(spec.label);
        expect(res).toBeDefined();
        expect(res!.layer?.kind).toBe('menu');
        expect(res!.layer?.label).toBe(spec.label);
        expect(res!.layer?.anchor?.triggerRect).toEqual(triggerRect);
        expect(res!.layer?.anchor?.surfaceRect).toEqual(spec.surfaceRect);
        expectExactFindings(res!.analysis.findings, spec.findings);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('7. Portrait and landscape orientation', () => {
  it('Android preserves landscape viewport, exempts Toolbar in top safe area, and catches bottom overflow and content safe-area intrusion', () => {
    const density = 2.625;
    const xml = readFixture('landscape-split.android.xml');
    const [base, menu] = parseAndroidLayersFromXml(xml, { density });

    expect(base.viewport).toEqual({ width: 914.29, height: 411.43 });
    expect(menu.viewport).toEqual(base.viewport);
    expect(menu.layer.anchor?.surfaceRect).toEqual(box(720, 240, 176, 144));

    const safeArea = { top: 32, bottom: 20 };
    expect(base.atoms.map(a => ({ text: a.text, inNavContainer: Boolean(a.inNavContainer) }))).toEqual([
      { text: 'Back', inNavContainer: true },
      { text: 'Overview', inNavContainer: false },
      { text: 'Details', inNavContainer: false },
    ]);
    const backAtom = base.atoms.find(a => a.text === 'Back')!;
    expect(backAtom.rect.top).toBeLessThan(safeArea.top);

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    // Fault A: push PopupMenu AND its child buttons down by +93 px so bottom extends 21 px (8 dp) past 1080 px.
    const overflowXml = shiftXmlBoundsList(
      xml,
      ['[1890,630][2352,1008]', '[1911,651][2331,777]', '[1911,819][2331,945]'],
      0,
      93,
    );
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    expect(overflowMenu.layer.anchor?.surfaceRect?.bottom).toBeCloseTo(419.43, 2);
    expect(overflowMenu.atoms.map(a => a.rect.top)).toEqual([283.43, 347.43]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 8,
        spacingMetrics: { direction: 'bottom', unit: 'dp', measuredPx: 8 },
      },
    ]);

    // Fault B: move non-nav "Details" top to 42 px (16 dp) inside 32 dp top safe area -> delta -16 dp.
    const safeXml = shiftXmlBoundsList(xml, ['[504,210][924,336]'], 0, -168);
    const [safeBase] = parseAndroidLayersFromXml(safeXml, { density });
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(safeRes.findings, [
      {
        rule: 'safe-area-violation',
        axis: 'spacing',
        subject: { text: 'Details' },
        anchor: { text: 'Details' },
        deltaPx: -16,
        spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'dp' },
      },
    ]);
  });

  it('iOS preserves landscape viewport, exempts NavigationBar in top safe area, and catches bottom overflow and content safe-area intrusion', () => {
    const raw = readFixture('landscape-split.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.viewport).toEqual({ width: 852, height: 393 });
    expect(menu.viewport).toEqual(base.viewport);
    expect(menu.layer.anchor?.surfaceRect).toEqual(box(660, 220, 176, 144));

    const safeArea = { top: 32, bottom: 21 };
    expect(base.atoms.map(a => ({ text: a.text, inNavContainer: Boolean(a.inNavContainer) }))).toEqual([
      { text: 'Back', inNavContainer: true },
      { text: 'Overview', inNavContainer: false },
      { text: 'Details', inNavContainer: false },
    ]);
    const backAtom = base.atoms.find(a => a.text === 'Back')!;
    expect(backAtom.rect.top).toBeLessThan(safeArea.top);

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    // Fault A: push Menu AND its MenuItem subtree down by +37 pt so bottom reaches 401 pt (8 pt past 393 pt).
    const overflowTree = JSON.parse(raw);
    shiftIosSubtree(overflowTree.value.children[3], 0, 37);
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    expect(overflowMenu.layer.anchor?.surfaceRect).toEqual(box(660, 257, 176, 144));
    expect(overflowMenu.atoms.map(a => a.rect.top)).toEqual([269, 333]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 8,
        spacingMetrics: { direction: 'bottom', unit: 'pt', measuredPx: 8 },
      },
    ]);

    // Fault B: move non-nav "Details" y from 80 to 16 pt inside 32 pt top safe area -> delta -16 pt.
    const safeTree = JSON.parse(raw);
    shiftIosSubtree(safeTree.value.children[2], 0, -64);
    const [safeBase] = parseIosLayersFromTree(safeTree);
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(safeRes.findings, [
      {
        rule: 'safe-area-violation',
        axis: 'spacing',
        subject: { text: 'Details' },
        anchor: { text: 'Details' },
        deltaPx: -16,
        spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'pt' },
      },
    ]);
  });
});

describe('8. Non-integer densities and scale factors', () => {
  it('Android preserves exact 2.75x (440 dpi) dp coordinates with matching PNG and catches 48 dp touch-target boundary violation', async () => {
    const density = 2.75;
    const treePath = join(fixturesDir, 'fractional-density.android.xml');
    const dir = await mkdtemp(join(tmpdir(), 'caliper-android-frac-'));
    try {
      const screenshotPath = join(dir, 'screen.png');
      await writeFile(screenshotPath, encodePng(createPixelImage(1080, 2400)));
      const [snap] = await loadAndroidDumpSnapshots({ treePath, screenshotPath, density });

      expect(snap.unit).toBe('dp');
      expect(snap.scaleFactor).toBe(2.75);
      expect(snap.screenSizePx).toEqual({ width: 1080, height: 2400 });
      expect(snap.atoms.map(a => ({ text: a.text, w: a.rect.width, h: a.rect.height }))).toEqual([
        { text: 'Primary', w: 120, h: 48 },
        { text: 'Secondary', w: 120, h: 48 },
      ]);

      const clean = analyzeAtomsAndOptical({ ...snap, platform: 'android' });
      expectExactFindings(clean.findings, []);

      // Shrink "Secondary" from 132 px (48 dp) to 110 px (40 dp) on the same row as "Primary" (48 dp).
      // Derived multiset: touch-target-too-small (-8 dp), row-height-inconsistent (-8 dp), y-rail-row-misalign (-8 dp).
      const xml = readFileSync(treePath, 'utf8').replace('[418,330][748,462]', '[418,330][748,440]');
      const fault = analyzeAtomsAndOptical({
        ...parseAndroidUiAutomatorXml(xml, { density }),
        platform: 'android',
      });
      expectExactFindings(fault.findings, [
        {
          rule: 'touch-target-too-small',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Secondary' },
          deltaPx: -8,
          spacingMetrics: { unit: 'dp', measuredPx: 40, expectedPx: 48 },
        },
        {
          rule: 'row-height-inconsistent',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
        {
          rule: 'y-rail-row-misalign',
          axis: 'y',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('iOS infers non-integer 2.61x PNG scale without altering fractional pt coordinates and catches 44 pt touch-target violation', async () => {
    const treePath = join(fixturesDir, 'fractional-scale.ios.idb.json');
    const dir = await mkdtemp(join(tmpdir(), 'caliper-ios-frac-'));
    try {
      const screenshotPath = join(dir, 'screen.png');
      // 1080 / 414 = 2.60869... -> rounded to 2.61
      await writeFile(screenshotPath, encodePng(createPixelImage(1080, 1920)));
      const [snap] = await loadIosDumpSnapshots({ treePath, screenshotPath });

      expect(snap.unit).toBe('pt');
      expect(snap.scaleFactor).toBe(2.61);
      expect(snap.atoms.map(a => ({ text: a.text, left: a.rect.left, top: a.rect.top, h: a.rect.height }))).toEqual([
        { text: 'Primary', left: 16.33, top: 120.67, h: 44 },
        { text: 'Secondary', left: 152.33, top: 120.67, h: 44 },
      ]);

      const clean = analyzeAtomsAndOptical({ ...snap, platform: 'ios' });
      expectExactFindings(clean.findings, []);

      // Shrink "Secondary" from 44 pt to 36 pt on the same row as "Primary" (44 pt).
      // Derived multiset: touch-target-too-small (-8 pt), row-height-inconsistent (-8 pt), y-rail-row-misalign (-8 pt).
      const faultTree = JSON.parse(readFileSync(treePath, 'utf8'));
      faultTree[0].children[1].frame.height = 36;
      const fault = analyzeAtomsAndOptical({
        ...parseIosAccessibilityTree(faultTree),
        platform: 'ios',
      });
      expectExactFindings(fault.findings, [
        {
          rule: 'touch-target-too-small',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Secondary' },
          deltaPx: -8,
          spacingMetrics: { unit: 'pt', measuredPx: 36, expectedPx: 44 },
        },
        {
          rule: 'row-height-inconsistent',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
        {
          rule: 'y-rail-row-misalign',
          axis: 'y',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describeUnresolvedGaps('Unresolved adapter gaps (pending acceptance; set UI_CALIPER_RUN_UNRESOLVED_GAPS=1 to run)', () => {
  // Normal assertions gated by UI_CALIPER_RUN_UNRESOLVED_GAPS=1 (never `it.fails`).
  // When the corresponding Android/iOS adapter fixes land, remove the env gate so all
  // tests in this block run as default regression tests.

  it('GAP-1 (Android): 76 dp non-square large-font wrapped Button is dropped (> 68 dp cap; square clickable <= 80 dp is exempted), missing a 10 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="确认提交超大字号双语操作按钮 Confirm Large Font Action" clickable="true" bounds="[48,360][1032,588]"/>
      <node class="android.widget.Button" text="次要操作按钮 Secondary Action" clickable="true" bounds="[48,558][1032,702]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms).toHaveLength(2);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { unit: 'dp' },
      },
    ]);
  });

  it('GAP-1 (iOS): 76 pt Dynamic Type wrapped Button is dropped (> 68 pt cap), missing a 10 pt overlap', () => {
    const tree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            label: '确认提交超大字号双语操作按钮 Confirm Large Font Action',
            rect: { x: 16, y: 120, width: 361, height: 76 },
          },
          {
            type: 'XCUIElementTypeButton',
            label: '次要操作按钮 Secondary Action',
            rect: { x: 16, y: 186, width: 361, height: 48 },
          },
        ],
      },
    };
    const parsed = parseIosAccessibilityTree(tree);
    expect(parsed.atoms).toHaveLength(2);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
    expectExactFindings(findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { unit: 'pt' },
      },
    ]);
  });

  it('GAP-2 (Android): full-bleed Compose clickable ViewGroup (> 94% vw) is dropped, missing an 8 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,360][1080,504]">
        <node class="android.widget.TextView" text="Full-Bleed Row 1" clickable="false" bounds="[48,396][600,468]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,480][1080,624]">
        <node class="android.widget.TextView" text="Full-Bleed Row 2" clickable="false" bounds="[48,516][600,588]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map(a => a.text)).toEqual(['Full-Bleed Row 1', 'Full-Bleed Row 2']);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 8,
      spacingMetrics: { unit: 'dp' },
    }]);
  });

  it('GAP-3a (Android): long localized Toolbar heading (> 40 chars) in valid escaped XML is dropped', () => {
    const longTitle = 'Account Security & Two-Factor Authentication — 账户安全与双重验证';
    const shortTitle = 'Account Security & 2FA Settings';
    const makeToolbarXml = (title: string) => `<hierarchy rotation="1"><node class="android.widget.FrameLayout" bounds="[0,0][2400,1080]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,0][2400,168]">
        <node class="android.widget.TextView" text="${escapeXmlAttr(title)}" bounds="[48,36][1200,132]"/>
      </node>
    </node></hierarchy>`;

    // Verify control input (<= 40 chars, same geometry) is valid and extracts as heading.
    expect(parseAndroidUiAutomatorXml(makeToolbarXml(shortTitle), { density: 3 }).atoms.map(a => a.kind)).toEqual(['heading']);

    const parsed = parseAndroidUiAutomatorXml(makeToolbarXml(longTitle), { density: 3 });
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-3b (iOS char cap): NavigationBar heading > 36 chars within legal <= 260 pt width is dropped', () => {
    const longTitleWithinWidth = 'Account Security & Two-Factor Settings — 账户安全'; // 45 chars, width 240 <= 260 pt
    const shortTitleWithinWidth = 'Account Security & 2FA'; // 22 chars, width 240 <= 260 pt
    const makeNavTree = (label: string) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [{
          type: 'XCUIElementTypeNavigationBar',
          rect: { x: 0, y: 0, width: 852, height: 52 },
          children: [{
            type: 'XCUIElementTypeStaticText',
            label,
            rect: { x: 16, y: 12, width: 240, height: 28 },
          }],
        }],
      },
    });

    // Verify legal baseline (<= 36 chars, width 240 pt) extracts as heading.
    expect(parseIosAccessibilityTree(makeNavTree(shortTitleWithinWidth)).atoms.map(a => a.kind)).toEqual(['heading']);

    const parsed = parseIosAccessibilityTree(makeNavTree(longTitleWithinWidth));
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-3c (iOS width cap): NavigationBar heading > 260 pt width within legal <= 36 chars is dropped', () => {
    const shortTitle = 'Account Security & 2FA'; // 22 chars <= 36
    const makeNavTree = (width: number) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [{
          type: 'XCUIElementTypeNavigationBar',
          rect: { x: 0, y: 0, width: 852, height: 52 },
          children: [{
            type: 'XCUIElementTypeStaticText',
            label: shortTitle,
            rect: { x: 16, y: 12, width, height: 28 },
          }],
        }],
      },
    });

    // Verify legal baseline (22 chars, width 260 pt) extracts as heading.
    expect(parseIosAccessibilityTree(makeNavTree(260)).atoms.map(a => a.kind)).toEqual(['heading']);

    const parsed = parseIosAccessibilityTree(makeNavTree(320));
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-4 (Android): declared clickable 20×20 dp ImageView inside clickable ViewGroup drops both nodes, missing -28 dp declared-bounds risk (contrasted with parent-delegated control)', () => {
    const makeRowXml = (iconClickable: boolean) => `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="[72,396][540,468]"/>
        <node class="android.widget.ImageView" content-desc="Info" clickable="${iconClickable}" bounds="[936,402][996,462]"/>
      </node>
    </node></hierarchy>`;

    // Control group (parent-delegated): child ImageView clickable="false" -> parent 48 dp ViewGroup is extracted cleanly.
    const parentDelegated = parseAndroidUiAutomatorXml(makeRowXml(false), { density: 3 });
    expect(parentDelegated.atoms.map(a => a.text)).toEqual(['Notifications']);
    expectExactFindings(analyzeAtomsAndOptical({ ...parentDelegated, platform: 'android' }).findings, []);

    // Target group (declared clickable child): based on declared XML bounds (20×20 dp vs 48 dp minimum,
    // without claiming runtime TouchDelegate hit area), the declared-bounds risk is -28 dp.
    const childClickable = parseAndroidUiAutomatorXml(makeRowXml(true), { density: 3 });
    expect(childClickable.atoms.map(a => a.text)).toContain('Info');
    const { findings } = analyzeAtomsAndOptical({ ...childClickable, platform: 'android' });
    expectExactFindings(findings, [
      {
        rule: 'touch-target-too-small',
        axis: 'size',
        subject: { text: 'Info' },
        anchor: { text: 'Info' },
        deltaPx: -28,
        spacingMetrics: { unit: 'dp', measuredPx: 20, expectedPx: 48 },
      },
    ]);
  });
});
