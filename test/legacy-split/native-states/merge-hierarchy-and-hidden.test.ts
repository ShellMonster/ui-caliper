import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
} from '../../../src/index.js';
import {
  expectExactFindings,
  readFixture,
  shiftIosSubtree,
  shiftXmlBoundsList,
} from './_helpers.js';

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

    const card = parsed.atoms.find(a => a.kind === 'card');
    const follow = parsed.atoms.find(a => a.text === 'Follow');
    expect(card).toBeDefined();
    expect(follow).toBeDefined();
    expect(follow!.ancestorAtomIds).toEqual([card!.id]);
    expect(parsed.atoms.map(a => a.text)).toEqual([undefined, 'Follow', 'Edit', 'Share']);

    const clean = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(clean.findings, []);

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
        subject: { text: 'Cancel', rect: { height: 36 } },
        anchor: { text: 'Cancel' },
        deltaPx: -12,
        spacingMetrics: { unit: 'dp', evidenceSource: 'accessibility-tree', expectedPx: 48 },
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

  it('iOS ignores decorative images, hairlines, hidden buttons, and safe-area slivers while retaining visible disabled buttons with isDisabled=true', () => {
    const raw = readFixture('decorative-children.ios.wda.json');
    const parsed = parseIosAccessibilityTree(raw);

    expect(parsed.atoms.map(a => a.text)).toEqual(['confirm_card', 'Locked', 'Cancel', 'Confirm']);
    const lockedAtom = parsed.atoms.find(a => a.text === 'Locked');
    expect(lockedAtom).toBeDefined();
    expect(lockedAtom!.isDisabled).toBe(true);

    const clean = analyzeAtomsAndOptical({
      ...parsed,
      platform: 'ios',
      spacingOptions: { safeAreaInsets: { top: 47, bottom: 34 } },
    });
    expectExactFindings(clean.findings, []);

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
        subject: { text: 'Cancel', rect: { height: 36 } },
        anchor: { text: 'Cancel' },
        deltaPx: -8,
        spacingMetrics: { unit: 'pt', evidenceSource: 'accessibility-tree', expectedPx: 44 },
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
