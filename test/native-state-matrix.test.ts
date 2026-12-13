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
import type { BoxRect } from '../src/index.js';

// Offline anonymous reconstructed fixtures covering 8 cross-state mobile dimensions.
// Capture boundaries, ground-truth derivations, and unresolved gaps are documented in
// docs/NATIVE_STATE_MATRIX.md.
const fixturesDir = fileURLToPath(new URL('./fixtures/native-states/', import.meta.url));
const readFixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf8');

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
    expect(clean.findings.filter(f =>
      ['x-rail-left-drift', 'x-rail-right-drift', 'element-overlap', 'element-crowded', 'touch-target-too-small'].includes(f.rule),
    )).toEqual([]);

    // Inject +8 dp (+22 px at 2.75) left-edge drift on "Billing History".
    const driftedXml = xml.replace('[44,506][1034,638]', '[66,506][1056,638]');
    const drifted = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(driftedXml, { density }),
      platform: 'android',
    });
    expect(drifted.findings.filter(f => f.rule === 'x-rail-left-drift')).toMatchObject([{
      axis: 'x',
      subject: { text: 'Billing History' },
      deltaPx: 8,
    }]);

    // Inject 8 dp vertical overlap: move "Security Keys" up by 24 dp (66 px) into "Billing History" (bottom 232 dp).
    const overlappedXml = xml.replace('[44,682][1034,814]', '[44,616][1034,748]');
    const overlapped = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(overlappedXml, { density }),
      platform: 'android',
    });
    expect(overlapped.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Billing History' },
      subject: { text: 'Security Keys' },
      deltaPx: 8,
      spacingMetrics: { unit: 'dp', highlightRect: { top: 224, height: 8 } },
    }]);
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
    expect(clean.findings.filter(f =>
      ['x-rail-left-drift', 'x-rail-right-drift', 'element-overlap', 'element-crowded', 'touch-target-too-small'].includes(f.rule),
    )).toEqual([]);

    // Inject +8 pt left-edge drift on "Billing History".
    const driftedTree = JSON.parse(raw);
    driftedTree[0].children[2].frame.x = 24;
    const drifted = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(driftedTree),
      platform: 'ios',
    });
    expect(drifted.findings.filter(f => f.rule === 'x-rail-left-drift')).toMatchObject([{
      axis: 'x',
      subject: { text: 'Billing History' },
      deltaPx: 8,
    }]);

    // Inject 8 pt vertical overlap: move "Security Keys" from y=248 to y=224 (Billing History ends at 232).
    const overlappedTree = JSON.parse(raw);
    overlappedTree[0].children[3].frame.y = 224;
    const overlapped = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(overlappedTree),
      platform: 'ios',
    });
    expect(overlapped.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Billing History' },
      subject: { text: 'Security Keys' },
      deltaPx: 8,
      spacingMetrics: { unit: 'pt', highlightRect: { top: 224, height: 8 } },
    }]);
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
    expect(clean.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);

    // Shift "Share" left by 24 dp (63 px) so it overlaps "Edit" (right 272 dp) by 8 dp.
    const faultXml = xml.replace('[756,682][1008,808]', '[693,682][945,808]');
    const fault = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(faultXml, { density }),
      platform: 'android',
    });
    expect(fault.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Edit' },
      subject: { text: 'Share' },
      deltaPx: 8,
      spacingMetrics: { unit: 'dp', highlightRect: { left: 264, width: 8 } },
    }]);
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
    expect(clean.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);

    // Shift "Share" left from x=280 to x=256 so it overlaps "Edit" (right=264) by 8 pt.
    const faultTree = JSON.parse(raw);
    faultTree.value.children[1].children[1].rect.x = 256;
    const fault = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(faultTree),
      platform: 'ios',
    });
    expect(fault.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Edit' },
      subject: { text: 'Share' },
      deltaPx: 8,
      spacingMetrics: { unit: 'pt', highlightRect: { left: 256, width: 8 } },
    }]);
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
    expect(clean.findings.filter(f =>
      ['element-overlap', 'element-crowded', 'touch-target-too-small'].includes(f.rule),
    )).toEqual([]);

    // Fault A: shift "Confirm" left by 24 dp (72 px) to overlap "Cancel" by 8 dp.
    const overlapXml = xml.replace('[432,576][720,720]', '[360,576][648,720]');
    const overlap = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(overlapXml, { density }),
      platform: 'android',
    });
    expect(overlap.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Cancel' },
      subject: { text: 'Confirm' },
      deltaPx: 8,
      spacingMetrics: { unit: 'dp', highlightRect: { left: 120, width: 8 } },
    }]);

    // Fault B: shrink "Cancel" height from 48 dp (144 px) to 36 dp (108 px).
    const smallXml = xml.replace(
      'text="Cancel" clickable="true" bounds="[96,576][384,720]"',
      'text="Cancel" clickable="true" bounds="[96,576][384,684]"',
    );
    const small = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(smallXml, { density }),
      platform: 'android',
    });
    expect(small.findings.filter(f => f.rule === 'touch-target-too-small')).toMatchObject([{
      subject: { text: 'Cancel' },
      deltaPx: -12,
      spacingMetrics: { unit: 'dp', measuredPx: 36, expectedPx: 48 },
    }]);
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
    expect(clean.findings.filter(f =>
      ['element-overlap', 'element-crowded', 'touch-target-too-small', 'safe-area-violation'].includes(f.rule),
    )).toEqual([]);

    // Fault A: shift "Confirm" left from x=144 to x=120 to overlap "Cancel" (right=128) by 8 pt.
    const overlapTree = JSON.parse(raw);
    overlapTree.value.children[0].children[5].rect.x = 120;
    const overlap = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(overlapTree),
      platform: 'ios',
    });
    expect(overlap.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Cancel' },
      subject: { text: 'Confirm' },
      deltaPx: 8,
      spacingMetrics: { unit: 'pt', highlightRect: { left: 120, width: 8 } },
    }]);

    // Fault B: shrink "Cancel" height from 48 pt to 36 pt (< 44 pt iOS minimum).
    const smallTree = JSON.parse(raw);
    smallTree.value.children[0].children[4].rect.height = 36;
    const small = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(smallTree),
      platform: 'ios',
    });
    expect(small.findings.filter(f => f.rule === 'touch-target-too-small')).toMatchObject([{
      subject: { text: 'Cancel' },
      deltaPx: -8,
      spacingMetrics: { unit: 'pt', measuredPx: 36, expectedPx: 44 },
    }]);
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

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android' });
    expect(cleanBase.findings.filter(f => f.rule === 'x-rail-right-drift')).toEqual([]);
    expect(cleanMenu.findings.filter(f => f.rule === 'popover-viewport-overflow')).toEqual([]);

    // Fault A: shift 2nd right-aligned bilingual button left by 6 dp (18 px) -> right edge drifts -6 dp.
    const driftXml = xml.replace('[168,588][1032,768]', '[150,588][1014,768]');
    const [driftBase] = parseAndroidLayersFromXml(driftXml, { density });
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'android' });
    expect(driftRes.findings.filter(f => f.rule === 'x-rail-right-drift')).toMatchObject([{
      axis: 'x',
      subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
      deltaPx: -6,
    }]);

    // Fault B: push RTL left-anchored PopupMenu past left viewport edge by 10 dp (-30 px).
    const overflowXml = xml.replace('[48,1206][528,1530]', '[-30,1206][450,1530]');
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expect(overflowRes.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
      deltaPx: 10,
      spacingMetrics: { direction: 'left', unit: 'dp', measuredPx: 10 },
    }]);
  });

  it('iOS validates right-aligned RTL rails and left-edge menu overflow with bilingual 60 pt controls', () => {
    const raw = readFixture('rtl-long-text-large-font.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.atoms.filter(a => a.inNavContainer).map(a => a.text)).toEqual([
      'إعدادات الحساب — 账户安全',
      'رجوع',
    ]);
    expect(menu.layer.kind).toBe('menu');

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios' });
    expect(cleanBase.findings.filter(f => f.rule === 'x-rail-right-drift')).toEqual([]);
    expect(cleanMenu.findings.filter(f => f.rule === 'popover-viewport-overflow')).toEqual([]);

    // Fault A: shift 2nd right-aligned bilingual button left by 6 pt -> right edge drifts -6 pt.
    const driftTree = JSON.parse(raw);
    driftTree.value.children[2].rect.x -= 6;
    const [driftBase] = parseIosLayersFromTree(driftTree);
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'ios' });
    expect(driftRes.findings.filter(f => f.rule === 'x-rail-right-drift')).toMatchObject([{
      axis: 'x',
      subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
      deltaPx: -6,
    }]);

    // Fault B: push RTL left-anchored Menu past left viewport edge by 10 pt (x = -10).
    const overflowTree = JSON.parse(raw);
    overflowTree.value.children[5].rect.x = -10;
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expect(overflowRes.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
      deltaPx: 10,
      spacingMetrics: { direction: 'left', unit: 'pt', measuredPx: 10 },
    }]);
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
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expect(frameA.analysis.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);
    expect(frameB.analysis.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);

    // Inject 6 dp vertical overlap between recycled Row 2 (bottom 152 dp) and Row 3 (top moved 160 -> 146 dp).
    const faultXml = xml.replaceAll('[32,320][1048,416]', '[32,292][1048,388]');
    const fault = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(faultXml, { density }),
      platform: 'android',
    });
    expect(fault.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Row 2' },
      subject: { text: 'Row 3' },
      deltaPx: 6,
      spacingMetrics: { unit: 'dp', highlightRect: { top: 146, height: 6 } },
    }]);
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
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expect(frameA.analysis.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);
    expect(frameB.analysis.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);

    // Inject 6 pt overlap between recycled Row 2 (bottom 152 pt) and Row 3 (top moved 160 -> 146 pt).
    const faultTree = JSON.parse(raw);
    faultTree[0].children[0].children[3].frame.y = 146;
    faultTree[0].children[0].children[3].children[0].frame.y = 146;
    const fault = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(faultTree),
      platform: 'ios',
    });
    expect(fault.findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'Row 2' },
      subject: { text: 'Row 3' },
      deltaPx: 6,
      spacingMetrics: { unit: 'pt', highlightRect: { top: 146, height: 6 } },
    }]);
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
      expect(res.findings.filter(f =>
        ['element-overlap', 'popover-viewport-overflow'].includes(f.rule),
      )).toEqual([]);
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

      const [, cleanRes, driftRes, overlapRes, overflowRes] = results;
      expect(cleanRes.analysis.findings.filter(f => f.rule.startsWith('popover-'))).toEqual([]);
      expect(driftRes.analysis.findings.filter(f => f.rule === 'popover-anchor-misalign')).toMatchObject([{
        axis: 'x',
        deltaPx: 5,
      }]);
      expect(overlapRes.analysis.findings.filter(f => f.rule === 'popover-anchor-gap')).toMatchObject([{
        deltaPx: 8,
        spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'dp' },
      }]);
      expect(overflowRes.analysis.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
        deltaPx: 14,
        spacingMetrics: { direction: 'bottom', unit: 'dp' },
      }]);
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
      expect(res.findings.filter(f =>
        ['element-overlap', 'popover-viewport-overflow'].includes(f.rule),
      )).toEqual([]);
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

      const [, cleanRes, driftRes, overlapRes, overflowRes] = results;
      expect(cleanRes.analysis.findings.filter(f => f.rule.startsWith('popover-'))).toEqual([]);
      expect(driftRes.analysis.findings.filter(f => f.rule === 'popover-anchor-misalign')).toMatchObject([{
        axis: 'x',
        deltaPx: 5,
      }]);
      expect(overlapRes.analysis.findings.filter(f => f.rule === 'popover-anchor-gap')).toMatchObject([{
        deltaPx: 8,
        spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'pt' },
      }]);
      expect(overflowRes.analysis.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
        deltaPx: 14,
        spacingMetrics: { direction: 'bottom', unit: 'pt' },
      }]);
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

    const safeArea = { top: 32, bottom: 20 };
    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expect(cleanBase.findings.filter(f => f.rule === 'safe-area-violation')).toEqual([]);
    expect(cleanMenu.findings.filter(f => f.rule === 'popover-viewport-overflow')).toEqual([]);

    // Fault A: push PopupMenu bottom past 1080 px by 21 px (8 dp).
    const overflowXml = xml.replace('[1890,630][2352,1008]', '[1890,723][2352,1101]');
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expect(overflowRes.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
      deltaPx: 8,
      spacingMetrics: { direction: 'bottom', unit: 'dp', measuredPx: 8 },
    }]);

    // Fault B: move non-nav "Details" top to 42 px (16 dp) inside 32 dp top safe area -> delta -16 dp.
    const safeXml = xml.replace('[504,210][924,336]', '[504,42][924,168]');
    const [safeBase] = parseAndroidLayersFromXml(safeXml, { density });
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expect(safeRes.findings.filter(f => f.rule === 'safe-area-violation')).toMatchObject([{
      subject: { text: 'Details' },
      deltaPx: -16,
      spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'dp' },
    }]);
  });

  it('iOS preserves landscape viewport, exempts NavigationBar in top safe area, and catches bottom overflow and content safe-area intrusion', () => {
    const raw = readFixture('landscape-split.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.viewport).toEqual({ width: 852, height: 393 });
    expect(menu.viewport).toEqual(base.viewport);

    const safeArea = { top: 32, bottom: 21 };
    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expect(cleanBase.findings.filter(f => f.rule === 'safe-area-violation')).toEqual([]);
    expect(cleanMenu.findings.filter(f => f.rule === 'popover-viewport-overflow')).toEqual([]);

    // Fault A: push Menu bottom to 401 pt (8 pt past 393 pt viewport).
    const overflowTree = JSON.parse(raw);
    overflowTree.value.children[3].rect.y = 257;
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expect(overflowRes.findings.filter(f => f.rule === 'popover-viewport-overflow')).toMatchObject([{
      deltaPx: 8,
      spacingMetrics: { direction: 'bottom', unit: 'pt', measuredPx: 8 },
    }]);

    // Fault B: move non-nav "Details" y to 16 pt inside 32 pt top safe area -> delta -16 pt.
    const safeTree = JSON.parse(raw);
    safeTree.value.children[2].rect.y = 16;
    const [safeBase] = parseIosLayersFromTree(safeTree);
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expect(safeRes.findings.filter(f => f.rule === 'safe-area-violation')).toMatchObject([{
      subject: { text: 'Details' },
      deltaPx: -16,
      spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'pt' },
    }]);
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
      expect(clean.findings.filter(f => f.rule === 'touch-target-too-small')).toEqual([]);

      // Shrink "Secondary" from 132 px (48 dp) to 110 px (40 dp) -> -8 dp violation.
      const xml = readFileSync(treePath, 'utf8').replace('[418,330][748,462]', '[418,330][748,440]');
      const fault = analyzeAtomsAndOptical({
        ...parseAndroidUiAutomatorXml(xml, { density }),
        platform: 'android',
      });
      expect(fault.findings.filter(f => f.rule === 'touch-target-too-small')).toMatchObject([{
        subject: { text: 'Secondary' },
        deltaPx: -8,
        spacingMetrics: { unit: 'dp', measuredPx: 40, expectedPx: 48 },
      }]);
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
      expect(clean.findings.filter(f => f.rule === 'touch-target-too-small')).toEqual([]);

      // Shrink "Secondary" from 44 pt to 36 pt -> -8 pt violation.
      const faultTree = JSON.parse(readFileSync(treePath, 'utf8'));
      faultTree[0].children[1].frame.height = 36;
      const fault = analyzeAtomsAndOptical({
        ...parseIosAccessibilityTree(faultTree),
        platform: 'ios',
      });
      expect(fault.findings.filter(f => f.rule === 'touch-target-too-small')).toMatchObject([{
        subject: { text: 'Secondary' },
        deltaPx: -8,
        spacingMetrics: { unit: 'pt', measuredPx: 36, expectedPx: 44 },
      }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Unresolved adapter gaps (executable reproducers asserting true ground truth)', () => {
  // These cases use `it.fails` so they execute on every run and assert the true expected
  // ground truth rather than encoding current bugs as passing expectations. When a gap is
  // fixed in src/adapters/, Vitest will flag the corresponding `it.fails` to be promoted to `it`.

  it.fails('GAP-1 (Android): 76 dp large-font wrapped Button is dropped (> 68 dp cap), missing a 10 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="确认提交超大字号双语操作按钮 Confirm Large Font Action" clickable="true" bounds="[48,360][1032,588]"/>
      <node class="android.widget.Button" text="次要操作按钮 Secondary Action" clickable="true" bounds="[48,558][1032,702]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms).toHaveLength(2);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 10,
      spacingMetrics: { unit: 'dp' },
    }]);
  });

  it.fails('GAP-1 (iOS): 76 pt Dynamic Type wrapped Button is dropped (> 68 pt cap), missing a 10 pt overlap', () => {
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
    expect(findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 10,
      spacingMetrics: { unit: 'pt' },
    }]);
  });

  it.fails('GAP-2 (Android): full-bleed Compose clickable ViewGroup (> 94% vw) is dropped, missing an 8 dp overlap', () => {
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

  it.fails('GAP-3 (Android & iOS): long localized NavigationBar/Toolbar heading (> 40/36 chars or > 260 pt) is dropped', () => {
    const longTitle = 'Account Security & Two-Factor Authentication — 账户安全与双重验证';
    const androidXml = `<hierarchy rotation="1"><node class="android.widget.FrameLayout" bounds="[0,0][2400,1080]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,0][2400,168]">
        <node class="android.widget.TextView" text="${longTitle}" bounds="[48,36][1200,132]"/>
      </node>
    </node></hierarchy>`;
    const iosTree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [{
          type: 'XCUIElementTypeNavigationBar',
          rect: { x: 0, y: 0, width: 852, height: 52 },
          children: [{
            type: 'XCUIElementTypeStaticText',
            label: longTitle,
            rect: { x: 16, y: 12, width: 320, height: 28 },
          }],
        }],
      },
    };
    const androidParsed = parseAndroidUiAutomatorXml(androidXml, { density: 3 });
    const iosParsed = parseIosAccessibilityTree(iosTree);
    expect(androidParsed.atoms.map(a => a.kind)).toEqual(['heading']);
    expect(iosParsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it.fails('GAP-4 (Android): clickable ViewGroup wrapping a 20×20 dp clickable ImageView drops both parent and child, missing touch-target-too-small', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="[72,396][540,468]"/>
        <node class="android.widget.ImageView" content-desc="Info" clickable="true" bounds="[936,402][996,462]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map(a => a.text)).toContain('Info');
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter(f => f.rule === 'touch-target-too-small')).toMatchObject([{
      subject: { text: 'Info' },
      deltaPx: -28,
      spacingMetrics: { unit: 'dp', measuredPx: 20, expectedPx: 48 },
    }]);
  });
});
