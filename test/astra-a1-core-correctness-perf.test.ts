import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { analyzeDomLayoutRules } from '../src/core/dom-rules.js';
import { compareVisualAtoms } from '../src/core/finding-collector.js';
import { makeBoxRect, median, round2 } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { analyzeRailGrid, mergeAdditionalFindings } from '../src/core/rails.js';
import { analyzeSpacingAndGeometry } from '../src/core/spacing-rules.js';
import { buildSpatialIndex } from '../src/core/spatial-index.js';
import type { VisualAtom } from '../src/core/types.js';

const viewport = { width: 1800, height: 900 };
const wide = { width: 7680, height: 4320 };

function control(id: string, x: number, y: number, extra: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', label: id, selector: '#' + id,
    regionId: 'main', ancestorAtomIds: [], rect: makeBoxRect(x, y, x + 32, y + 22),
    ...extra,
  };
}

function wrapped(count: number) {
  return Array.from({ length: count }, (_, i) =>
    control(String(i), i % 10 * 100, Math.floor(i / 10) * 50, { wrappedLineCount: 2 }));
}

describe('platform applicability and stage budgets', () => {
  const atoms = [control('wide', 0, 0, {
    subKind: 'field', rect: makeBoxRect(10, 100, 1510, 140), wrappedLineCount: 2,
  })];
  const pageMeta = { horizontalOverflowPx: 50 };

  it.each(['ios', 'android', 'macos'] as const)('rejects DOM signals on %s', platform => {
    const analysis = analyzeAtomsAndOptical({ atoms, viewport, platform, pageMeta });
    expect(analysis.coverage?.geometry).toMatchObject({ domRulesExecuted: false, domRulesApplicable: false });
    const rules = analysis.findings.map(f => f.rule);
    expect(rules).not.toContain('horizontal-page-overflow');
    expect(rules).not.toContain('control-unexpected-wrap');
    const stretch = analysis.findings.filter(f => f.rule === 'responsive-stretch-overflow');
    expect(stretch).toHaveLength(platform === 'macos' ? 1 : 0);
    if (platform === 'macos') expect(stretch[0].spacingMetrics?.unit).toBe('pt');
  });

  it('retains native AX clipping evidence while excluding Web-only hints in the same snapshot', () => {
    const rect = atoms[0].rect;
    const result = analyzeAtomsAndOptical({
      atoms, viewport, platform: 'macos',
      pageMeta: {
        ...pageMeta,
        containerOverflows: [{
          kind: 'silent-clip', direction: 'right', overflowPx: 60,
          containerSelector: 'AXGroup', containerLabel: 'panel', containerRect: rect,
          offenderSelector: 'AXButton', offenderLabel: 'button', offenderRect: rect,
        }],
      },
    });
    expect(result.coverage?.geometry.domRulesExecuted).toBe(false);
    expect(result.findings.map(f => f.rule)).toEqual(['content-clipped-or-overflow', 'responsive-stretch-overflow']);
  });

  it('allows Web DOM and spacing checks to be switched independently', () => {
    const dom = analyzeAtomsAndOptical({ atoms, viewport, pageMeta, analyzerOptions: { enableSpacingRules: false } });
    expect(dom.findings.map(f => f.rule)).toEqual(['control-unexpected-wrap', 'horizontal-page-overflow']);
    expect(dom.coverage?.geometry).toMatchObject({ spacingExecuted: false, domRulesExecuted: true });
    const spacing = analyzeAtomsAndOptical({ atoms, viewport, pageMeta, analyzerOptions: { enableDomRules: false } });
    expect(spacing.findings.map(f => f.rule)).toEqual(['responsive-stretch-overflow']);
    expect(spacing.coverage?.geometry).toMatchObject({ spacingExecuted: true, domRulesExecuted: false });
  });

  it('distinguishes adapter budget exhaustion from known atom loss', () => {
    const stats = { stopReason: 'max-atoms', budgetReached: true };
    const coverage = analyzeAtomsAndOptical({ atoms: wrapped(8), viewport, stats }).coverage;
    expect(coverage).toMatchObject({
      completeCoverageClaimed: false, extractionConfidence: 'low-coverage',
      atoms: { ...stats, collected: 8, retained: 8, truncated: 0 }, geometry: { truncated: true },
    });
    const legacy = analyzeAtomsAndOptical({ atoms: wrapped(8), viewport }).coverage;
    expect(legacy?.atoms).not.toHaveProperty('budgetReached');
    expect(legacy?.extractionConfidence).toBe('normal');
    const empty = analyzeAtomsAndOptical({ atoms: [], viewport, stats: { ...stats, domNodesVisited: 40 } });
    expect(empty.coverage?.extractionConfidence).toBe('unscorable');
  });

  it.each([79, 80, 81])('reports the DOM cap separately from known drops at %i', n => {
    const result = analyzeDomLayoutRules(wrapped(n), viewport);
    expect(result.truncated).toBe(n > 80);
    expect(result.findings).toHaveLength(Math.min(n, 80));
    if (n > 80) expect(result.truncation?.findings).toMatchObject({ attempted: n, retained: 80 });
  });

  it('keeps the late table error and assigns identical IDs across reversed input', () => {
    const drifts = Array.from({ length: 81 }, (_, columnIndex) => ({
      tableSelector: 'table', tableLabel: 'table', columnIndex, headerLabel: 'name',
      headerRect: atoms[0].rect, cellRect: atoms[0].rect,
      leftDeltaPx: columnIndex === 80 ? 6 : 3, rightDeltaPx: 0,
    }));
    const run = (tableColumnDrifts: typeof drifts) => analyzeDomLayoutRules([], viewport, { tableColumnDrifts });
    const exact = run(drifts.slice(0, 80));
    expect(exact.truncated).toBe(false);
    expect(exact.truncation).toBeUndefined();
    const forward = run(drifts);
    const reverse = run([...drifts].reverse());
    expect(reverse.findings).toEqual(forward.findings);
    expect(forward.findings.filter(f => f.severity === 'error')).toHaveLength(1);
    expect(forward.findings[0].deltaPx).toBe(6);
    expect(forward.truncation?.findings?.droppedByRule).toEqual({ 'table-header-cell-misalign': 1 });
    const controls = wrapped(81);
    expect(analyzeDomLayoutRules(controls, viewport).findings)
      .toEqual(analyzeDomLayoutRules([...controls].reverse(), viewport).findings);
  });

  it('breaks the last DOM slot tie by layer and remaining atom evidence in either order', () => {
    const first = wrapped(79);
    const shared = control('tie', 100, 800, { wrappedLineCount: 2 });
    for (const [a, b] of [
      [{ fixedOverlayGroupId: 'a' }, { fixedOverlayGroupId: 'b' }],
      [{ regionId: 'a' }, { regionId: 'b' }],
      [{ testId: 'a' }, { testId: 'b' }],
    ]) {
      const atoms = [...first, { ...shared, ...a }, { ...shared, ...b }];
      const forward = analyzeDomLayoutRules(atoms, viewport);
      const reverse = analyzeDomLayoutRules([...atoms].reverse(), viewport);
      expect(reverse.findings).toEqual(forward.findings);
      expect(forward.findings[79].subject).toMatchObject(a);
      expect(forward.truncation?.findings?.droppedByRule).toEqual({ 'control-unexpected-wrap': 1 });
    }
  });

  it('keeps the same focus edge at F-80 in Chinese and English', () => {
    const tie = control('tie', 100, 800);
    const atoms: VisualAtom[] = [...wrapped(79),
      { ...tie, clippedFocusEdge: 'right' }, { ...tie, clippedFocusEdge: 'left' }];
    const run = (lang: 'en' | 'zh') => analyzeAtomsAndOptical({
      atoms, viewport, lang, analyzerOptions: { enableSpacingRules: false },
    }).findings;
    const zh = run('zh');
    const en = run('en');
    expect(zh[79]).toMatchObject({ id: 'F-80', rule: 'focus-ring-clipped', subject: { clippedFocusEdge: 'left' } });
    expect(zh[79].message).not.toBe(en[79].message);
    const retained = (findings: typeof zh) => findings.map(({ message, ...evidence }) => evidence);
    expect(retained(zh)).toEqual(retained(en));
  });

  it('ignores property insertion order when selecting the final wrapped control', () => {
    const tie = control('tie', 100, 800, { wrappedLineCount: 2 });
    const b = { ...tie, testId: 'b' };
    for (const a of [{ testId: 'a', ...tie }, { ...tie, testId: 'a' }]) {
      const atoms = [...wrapped(79), a, b];
      for (const order of [atoms, [...atoms].reverse()]) {
        const result = analyzeDomLayoutRules(order, viewport);
        expect(result.findings[79].subject.testId).toBe('a');
      }
    }
  });

  it('normalizes nested evidence when all explicit atom keys tie', () => {
    const tie = control('tie', 100, 800, { wrappedLineCount: 2 });
    const a = { left: 101, top: 802, right: 130, bottom: 820 };
    const b = { ...a, left: 102 };
    const reordered = { top: a.top, bottom: a.bottom, right: a.right, left: a.left };
    for (const bounds of [[a, b], [b, reordered]]) {
      const atoms = [...wrapped(79), ...bounds.map(contentBounds => ({ ...tie, contentBounds }))];
      expect(analyzeDomLayoutRules(atoms, viewport).findings[79].subject.contentBounds).toEqual(a);
    }
  });

  it('breaks overlay ties before the upstream maxAtoms cutoff', () => {
    const tie = control('tie', 100, 800, { wrappedLineCount: 2 });
    const atoms = [...wrapped(79), { ...tie, fixedOverlayGroupId: 'b' }, { ...tie, fixedOverlayGroupId: 'a' }];
    for (const order of [atoms, [...atoms].reverse()]) {
      const result = analyzeAtomsAndOptical({
        atoms: order, viewport, analyzerOptions: { maxAtoms: 80, enableSpacingRules: false },
      });
      expect(result.coverage?.atoms.truncated).toBe(1);
      expect(result.findings.find(f => f.subject.id === 'tie')?.subject.fixedOverlayGroupId).toBe('a');
    }
  });

  it('does not claim omissions at exactly 200 spacing findings', () => {
    const fields = Array.from({ length: 201 }, (_, i) => control(String(i), 150, 20 + i * 20, {
      regionId: String(i), subKind: 'field', rect: makeBoxRect(150, 20 + i * 20, 1650, 28 + i * 20),
    }));
    const screen = { width: 1800, height: 4320 };
    const full = analyzeSpacingAndGeometry(fields.slice(0, 200), screen);
    expect(full.findings).toHaveLength(200);
    expect(full.truncation).toBeUndefined();
    expect(analyzeSpacingAndGeometry(fields, screen).truncation?.findings?.limit).toBe(200);
  });

  it('uses inclusive nav tolerances and excludes all occurrences of the same ID', () => {
    const item = (id: string, y: number, h: number) => control(id, 0, y, {
      inNavContainer: true, wrappedLineCount: 2, rect: makeBoxRect(0, y, 32, y + h),
    });
    const controls = [item('a', 10, 22), item('b', 14, 24), item('c', 18.01, 24),
      item('d', 18, 26.01), item('same', 50, 22), item('same', 51, 22)];
    const result = analyzeDomLayoutRules(controls, viewport);
    expect(result.findings.map(f => f.subject.id).sort()).toEqual(['c', 'd', 'same', 'same']);
  });

  it('counts all 5,000 isolated two-line navigation items without scanning every peer', () => {
    const controls = Array.from({ length: 5000 }, (_, i) =>
      control(String(i), 10, i * 6, { inNavContainer: true, wrappedLineCount: 2 }));
    const run = () => analyzeDomLayoutRules(controls, wide);
    expect(run().truncation?.findings).toMatchObject({
      attempted: 5000, retained: 80, droppedByRule: { 'control-unexpected-wrap': 4920 },
    });
    const samples = Array.from({ length: 5 }, () => run().analysisTimeMs);
    console.info('navigation 5k', samples);
    expect(median(samples)).toBeLessThan(50);
  });

  it('keeps page overflow ahead of 90 wraps and counts the 11 omitted wraps', () => {
    const result = analyzeAtomsAndOptical({ atoms: wrapped(90), viewport, pageMeta });
    expect(result.findings.find(f => f.rule === 'horizontal-page-overflow')?.deltaPx).toBe(50);
    expect(result.findings.filter(f => f.rule === 'control-unexpected-wrap')).toHaveLength(79);
    expect(result.coverage?.geometry).toMatchObject({
      truncated: true, truncation: { dom: { findings: {
        limit: 80, attempted: 91, retained: 80, droppedByRule: { 'control-unexpected-wrap': 11 },
      } } },
    });
  });

  it('reserves table and occlusion checks ahead of repeated local findings', () => {
    const rect = atoms[0].rect;
    const result = analyzeDomLayoutRules(wrapped(90), viewport, {
      tableColumnDrifts: [{
        tableSelector: 'table', tableLabel: 'table', columnIndex: 0, headerLabel: 'name',
        headerRect: rect, cellRect: rect, leftDeltaPx: 4, rightDeltaPx: 0,
      }],
      occludedControls: [{
        occluderSelector: 'nav', occluderLabel: 'nav', occluderRect: rect,
        occludedSelector: 'button', occludedLabel: 'button', occludedRect: rect,
        overlapRect: rect, overlapDepthPx: 5, reason: 'sticky-header',
      }],
    });
    expect(result.findings.slice(0, 2).map(f => f.rule).sort()).toEqual(['element-overlap', 'table-header-cell-misalign']);
  });

  it('preserves page signals at the 300/301 global boundary and reports only actual merge loss', () => {
    const base = analyzeRailGrid([], viewport);
    const local = analyzeDomLayoutRules(wrapped(1), viewport).findings[0];
    const full = mergeAdditionalFindings(base, Array.from({ length: 300 }, () => local));
    expect(full.perf.truncation).toBeUndefined();
    const result = mergeAdditionalFindings(full, analyzeDomLayoutRules([], viewport, pageMeta).findings);
    expect(result.perf.truncation?.findings).toEqual({ limit: 300, attempted: 301, retained: 300 });
    expect(result.findings.some(f => f.rule === 'horizontal-page-overflow')).toBe(true);

    const cards = Array.from({ length: 26 }, (_, i) => {
      const y = i % 2 ? 104 : 100;
      return control(String(i), i * 60, y, {
        kind: 'card', subKind: 'card', rect: makeBoxRect(i * 60, y, i * 60 + 48, y + 80),
      });
    });
    const analysis = analyzeAtomsAndOptical({ atoms: cards, viewport, pageMeta, analyzerOptions: { enableSpacingRules: false } });
    expect(analysis.coverage?.geometry.truncation).toMatchObject({
      rails: { findings: { attempted: 338, retained: 300 } }, mergedFindingsDropped: 1,
    });
  });

  it('reports skipped grid measurements and separately capped atom inputs', () => {
    const grid = Array.from({ length: 400 }, (_, i) => control(String(i), (i % 20) * 60, Math.floor(i / 20) * 40));
    const result = analyzeAtomsAndOptical({
      atoms: grid, viewport, analyzerOptions: { maxAtoms: 390, gridStepPx: 4 }, spacingOptions: { maxAtoms: 380 },
    });
    const stages = result.coverage?.geometry.truncation;
    expect(stages?.rails?.atoms).toMatchObject({ total: 400, retained: 390 });
    expect(stages?.spacing?.atoms).toMatchObject({ total: 390, retained: 380 });
    expect(stages?.spacing?.candidates?.gridSkipped).toBeGreaterThan(0);
    expect(result.perf.gridItemsChecked).toBe(250);
  });

  it('retains individual spacing and rail counts through later merges', () => {
    const row = Array.from({ length: 65 }, (_, i) => control(String(i), i * 60, 0));
    expect(analyzeSpacingAndGeometry(row.slice(0, 64), wide).truncation).toBeUndefined();
    const result = analyzeAtomsAndOptical({ atoms: row, viewport: wide });
    expect(result.coverage?.geometry.truncation?.spacing?.candidates).toMatchObject({ limit: 64, truncatedQueries: 1 });
    const dense = wrapped(120).map(a => ({ ...a, rect: atoms[0].rect }));
    const combined = analyzeAtomsAndOptical({ atoms: dense, viewport, pageMeta });
    const stages = combined.coverage?.geometry.truncation;
    expect(stages?.rails?.candidates?.truncatedQueries).toBeGreaterThan(0);
    expect(stages?.spacing?.findings?.retained).toBe(200);
    expect(stages?.dom?.findings?.attempted).toBe(121);
  });
});

describe('spatial access accounting and deterministic ties', () => {
  it('counts every rejected predicate call without consuming the result budget', () => {
    const index = buildSpatialIndex(Array.from({ length: 5000 }, (_, i) =>
      ({ minX: 0, maxX: 10, minY: 0, maxY: 10, orderKey: i, value: i })));
    let calls = 0;
    const result = index.queryRectWithStats(0, 0, 10, 10, 97, () => { calls++; return false; });
    expect(calls).toBe(5000);
    expect(result).toMatchObject({ examined: 5000, predicateCalls: calls, values: [], truncated: false });
    expect(result.nodesVisited).toBeGreaterThan(1);
    const capped = index.queryRectWithStats(0, 0, 10, 10, 97, i => i % 2 === 0);
    expect(capped.values).toHaveLength(97);
    expect(capped.examined).toBeGreaterThan(97);
    expect(capped.truncated).toBe(true);
  });

  it.each([8, 16, 32, 64])('chooses the same nearest key with node capacity %i', capacity => {
    const index = buildSpatialIndex(Array.from({ length: 32 }, (_, i) => ({
      minX: 3 * i, maxX: 3 * i + 1, minY: 50, maxY: 70, value: i,
      orderKey: i === 31 ? 'a' : 'z' + String(i).padStart(2, '0'),
    })), capacity);
    expect(index.queryNearestInDirection(makeBoxRect(0, 0, 100, 20), 'bottom', () => true))
      .toEqual({ item: 31, gap: 30 });
  });

  it('retains and orders the same atoms and findings in English and Swedish processes', () => {
    const pair = ['ä', 'z'].map(id => control(id, 10, 20, { wrappedLineCount: 2 }));
    const script = `
      import { analyzeAtomsAndOptical } from './src/core/pipeline.ts';
      import { buildSpatialIndex } from './src/core/spatial-index.ts';
      const atoms = ${JSON.stringify(pair)};
      const run = maxAtoms => analyzeAtomsAndOptical({ atoms, viewport: ${JSON.stringify(viewport)}, analyzerOptions: { maxAtoms } });
      const index = buildSpatialIndex(atoms.map(({ id }) => ({ minX: 0, maxX: 1, minY: 0, maxY: 1, value: id, orderKey: id })));
      console.log(JSON.stringify([run(1).decisions[0].atomId, run(2).findings.map(f => f.subject.id),
        run(2).xRails, index.queryRect(0, 0, 1, 1)]));
    `;
    const run = (locale: string) => execFileSync(process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { encoding: 'utf8', env: { ...process.env, LANG: locale, LC_ALL: locale } });
    const english = run('en_US.UTF-8');
    expect(run('sv_SE.UTF-8')).toBe(english);
    const [first, findings, , hits] = JSON.parse(english);
    expect(first).toBe('z');
    expect(findings.slice(0, 2)).toEqual(['z', 'ä']);
    expect(hits).toEqual(['z', 'ä']);
  });
});

// Exhaustive reference implementation for small, seeded form layouts.
function naiveForm(atoms: VisualAtom[]) {
  const sorted = [...atoms].sort(compareVisualAtoms);
  const groups = new Map<string, { label: VisualAtom; field: VisualAtom; gap: number }[]>();
  const result: string[] = [];
  for (const label of sorted.filter(a => a.subKind === 'label')) {
    let best: { field: VisualAtom; distance: number; rtl: boolean } | undefined;
    for (const field of sorted) {
      if (field.subKind !== 'field' || field.regionId !== label.regionId || field.id === label.id) continue;
      if ((field.fixedOverlayGroupId ?? '') !== (label.fixedOverlayGroupId ?? '')) continue;
      if (label.associatedControlId !== undefined && label.associatedControlId !== field.id) continue;
      if (field.ancestorAtomIds.includes(label.id) || label.ancestorAtomIds.includes(field.id)) continue;
      const f = field.rect, l = label.rect;
      if (Math.min(f.bottom, l.bottom) - Math.max(f.top, l.top) < Math.min(f.height, l.height) * 0.4) continue;
      const rtl = !!(field.isRtl && label.isRtl);
      const distance = round2(rtl ? l.left - f.right : f.left - l.right);
      if (distance >= 0 && distance <= 64 && (!best || distance < best.distance)) best = { field, distance, rtl };
    }
    if (!best) continue;
    const { field, rtl, distance } = best;
    const dy = round2(label.rect.midY - field.rect.midY);
    if (Math.abs(dy) >= 2.5 && Math.abs(dy) <= 14) result.push(['y', label.id, field.id, dy].join('/'));
    const key = JSON.stringify([label.regionId, label.fixedOverlayGroupId ?? '', rtl]);
    const rows = groups.get(key) ?? [];
    const gap = rtl || label.textRightPx === undefined ? distance : round2(field.rect.left - label.textRightPx);
    rows.push({ label, field, gap });
    groups.set(key, rows);
  }
  for (const rows of groups.values()) {
    if (rows.length < 3) continue;
    const typical = round2(median(rows.map(row => row.gap)));
    for (const { label, field, gap } of rows) {
      const dx = round2(gap - typical);
      if (Math.abs(dx) >= 2.5 && Math.abs(dx) <= 16) result.push(['spacing', field.id, label.id, dx].join('/'));
    }
  }
  return result.sort();
}

function indexedForm(atoms: VisualAtom[]) {
  return analyzeSpacingAndGeometry(atoms, wide, { maxAtoms: 5000 }).findings
    .filter(f => f.rule === 'form-label-control-misalign')
    .map(f => [f.axis, f.subject.id, f.anchor.id, f.deltaPx].join('/')).sort();
}

describe('indexed form matching', () => {
  it('matches exhaustive search for explicit, implicit, mixed-direction, ancestor and cross-layer cases', () => {
    let seed = 42;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor(seed / 2 ** 32 * n);
    };
    for (let sample = 0; sample < 12; sample++) {
      const atoms: VisualAtom[] = [];
      for (let row = 0; row < 30; row++) {
        const y = 50 + row * 80;
        const isRtl = !!random(2);
        const id = 'f' + row;
        const label = control('l' + row, 250, y, {
          subKind: 'label', isRtl, textRightPx: 276 + random(7),
          associatedControlId: [undefined, undefined, id, 'missing'][random(4)],
          ancestorAtomIds: random(8) ? [] : [id],
        });
        atoms.push(label);
        for (let i = 0; i < 3; i++) {
          const rtl = random(4) ? isRtl : !isRtl;
          const gap = [64.004, 64.006, -0.004, 12, 12, 16, 22, 5][random(8)];
          const x = rtl && isRtl ? 218 - gap : 282 + gap;
          atoms.push(control(i ? id + '-' + i : id, x, y + 3 + random(12), {
            isRtl: rtl, subKind: 'field', regionId: random(5) ? 'main' : 'other',
            fixedOverlayGroupId: random(5) ? undefined : 'overlay',
            ancestorAtomIds: random(8) ? [] : [label.id],
          }));
        }
      }
      expect(indexedForm(atoms.reverse())).toEqual(naiveForm(atoms));
    }
  });

  it('resolves repeated IDs in canonical order and rejects missing or ineligible references', () => {
    const atoms = [
      control('l', 0, 100, { subKind: 'label', associatedControlId: 'f' }),
      control('f', 40, 1000, { subKind: 'field' }),
      control('f', 42, 105, { subKind: 'field' }),
      control('f', 40, 101, { subKind: 'field', fixedOverlayGroupId: 'other' }),
      control('missing', 0, 105, { subKind: 'label', associatedControlId: 'absent' }),
    ];
    expect(indexedForm(atoms)).toEqual(['y/l/f/-5']);
  });

  it('deduplicates instance pairs without collapsing repeated IDs across regions or layers', () => {
    const atoms = ['main', 'other', 'main'].flatMap((regionId, i) => {
      const group = { regionId, fixedOverlayGroupId: i === 2 ? 'overlay' : undefined };
      return [
        control('l', 20, 100 + 60 * i, { ...group, subKind: 'label', associatedControlId: 'f' }),
        control('f', 70, 105 + 60 * i, { ...group, subKind: 'field' }),
      ];
    });
    const findings = analyzeSpacingAndGeometry(atoms, viewport).findings.filter(f => f.rule === 'form-label-control-misalign');
    expect(findings.map(f => [f.subject.regionId, f.anchor.fixedOverlayGroupId, f.deltaPx])).toEqual([
      ['main', undefined, -5], ['main', 'overlay', -5], ['other', undefined, -5],
    ]);
  });

  it.each([false, true])('competes across directions before spending the label budget, explicit = %s', explicit => {
    const label = control('l', 100, 100, {
      subKind: 'label', isRtl: true, associatedControlId: explicit ? 'f' : undefined,
    });
    const field = (x: number, y: number, extra: Partial<VisualAtom> = {}) =>
      control('f', x, y, { subKind: 'field', ...extra });
    const run = (decoy: VisualAtom, top: number, count = 95) => analyzeSpacingAndGeometry([
      label, ...Array.from({ length: count }, () => ({ ...decoy })),
      field(142, 105), field(64, top, { isRtl: true, selector: '#near' }),
    ], viewport);
    const centered = run(field(135, 80), 100);
    expect(centered.findings.filter(f => f.rule === 'form-label-control-misalign')).toEqual([]);
    expect(centered.truncation?.candidates?.form).toMatchObject({ examined: 1, truncatedQueries: 0 });

    // All decoys now survive the vertical bounds. The 96th check must go to the nearer RTL edge.
    const ancestor = field(135, 100, { ancestorAtomIds: ['l'] });
    const shifted = run(ancestor, 106);
    expect(shifted.findings.filter(f => f.rule === 'form-label-control-misalign')).toMatchObject([
      { anchor: { selector: '#near' }, deltaPx: -6 },
    ]);
    expect(shifted.truncation?.candidates?.form).toMatchObject({ examined: 96, truncatedQueries: 0 });
    const exhausted = run(ancestor, 106, 96);
    expect(exhausted.truncation?.candidates?.form).toMatchObject({ examined: 96, truncatedQueries: 1 });
    expect(exhausted.findings.filter(f => f.rule === 'form-label-control-misalign')).toEqual([]);
  });

  it('prunes the two disjoint rows even when all 2,500 field edges alternate by 0.01', () => {
    const labels = Array.from({ length: 2500 }, () =>
      control('l', 20, 100, { subKind: 'label', associatedControlId: 'f', ancestorAtomIds: ['form'] }));
    const fields = Array.from({ length: 2500 }, (_, j) =>
      control('f', 80 + j / 100, j % 2 ? 140 : 60, { subKind: 'field', ancestorAtomIds: ['form'] }));
    const result = analyzeSpacingAndGeometry([...labels, ...fields], viewport, { maxAtoms: 5000 });
    expect(result.truncation?.candidates?.form).toMatchObject({ examined: 0, truncatedQueries: 0 });
    // Only the root and two row bounds per label, formerly 2,500 × 4,999 visits.
    expect(result.truncation?.candidates?.formNodes).toMatchObject({ examined: 7500, truncatedQueries: 0 });
    expect(result.findings.filter(f => f.rule === 'form-label-control-misalign')).toEqual([]);
  });

  it('reports a node-only stop and never treats an unproven field as a match', () => {
    const label = control('l', 20, 100, { subKind: 'label', associatedControlId: 'f' });
    // Internal edge bounds straddle the search interval but neither leaf is in range.
    const fields = Array.from({ length: 512 }, (_, j) =>
      control('f', j % 2 ? 200 : 5, 100 + j / 100, { subKind: 'field', ancestorAtomIds: ['form'] }));
    const possible = control('f', 65, 105, { subKind: 'field', ancestorAtomIds: ['form'] });
    const result = analyzeSpacingAndGeometry([label, ...fields, possible], viewport);
    expect(result.truncation?.candidates?.formNodes).toEqual({ limit: 512, examined: 512, truncatedQueries: 1 });
    expect(result.truncation?.candidates?.form).toMatchObject({ examined: 0, truncatedQueries: 1 });
    expect(result.findings.filter(f => f.rule === 'form-label-control-misalign')).toEqual([]);
  });

  it('visits the canonical equal-gap winner even when it is last by vertical position', () => {
    const label = control('label', 10, 100, { subKind: 'label' });
    const fields = Array.from({ length: 150 }, (_, i) => {
      const top = 115 - i / 100;
      return control(String(i).padStart(3, '0'), 60, top, {
        subKind: 'field', ancestorAtomIds: ['form'], rect: makeBoxRect(60, top, 92, top + 1),
      });
    });
    const result = analyzeSpacingAndGeometry([label, ...fields], viewport);
    expect(result.findings.find(f => f.rule === 'form-label-control-misalign')?.anchor.id).toBe('000');
    expect(result.truncation?.candidates?.form).toMatchObject({ examined: 1, truncatedQueries: 0 });
  });

  it.each([false, true])('discloses actual exhaustion of a label search with duplicate IDs = %s', duplicate => {
    const label = control('label', 10, 100, { subKind: 'label', associatedControlId: duplicate ? 'f' : undefined });
    const fields = Array.from({ length: 97 }, (_, i) => control(duplicate ? 'f' : String(i), 60 + i / 10, 100, {
      subKind: 'field', ancestorAtomIds: ['label'], rect: makeBoxRect(60 + i / 10, 100, 90 + i / 10, 101),
    }));
    const run = (n: number) => analyzeSpacingAndGeometry([label, ...fields.slice(0, n)], viewport);
    expect(run(96).truncation?.candidates?.form?.truncatedQueries ?? 0).toBe(0);
    expect(run(97).truncation?.candidates?.form).toEqual({ limit: 96, examined: 96, truncatedQueries: 1 });
  });

  it.each([false, true])('prunes equal-gap branches for 5,000 stacked controls, duplicate explicit IDs = %s', duplicate => {
    // One taller label forces a verifiable misalignment without triggering collision saturation.
    const atoms = Array.from({ length: 5000 }, (_, i) => {
      const label = i % 2 === 0;
      const id = (label ? 'l' : 'f') + (duplicate ? '' : String(i));
      const x = label ? 20 : 80;
      return control(id, x, 100, {
        subKind: label ? 'label' : 'field', selector: '#' + i, ancestorAtomIds: ['form'],
        rect: makeBoxRect(x, 100, x + 32, i === 4998 ? 111 : 101),
        ...(duplicate && label ? { associatedControlId: 'f' } : {}),
      });
    });
    const measure = () => {
      const result = analyzeSpacingAndGeometry(atoms, viewport, { maxAtoms: 5000 });
      // Check the exact amount of work, independent of concurrent browser tests.
      expect(result.truncation?.candidates?.form).toEqual({ limit: 96, examined: 2500, truncatedQueries: 0 });
      expect(result.findings.filter(f => f.rule === 'form-label-control-misalign')).toMatchObject([
        { subject: { selector: '#4998' }, anchor: { selector: '#1' }, deltaPx: 5 },
      ]);
      return result.analysisTimeMs;
    };
    measure();
    const samples = Array.from({ length: 5 }, measure);
    console.info('stacked form 5k', duplicate ? 'duplicate' : 'implicit', samples, 'median', median(samples));
  });

  it.each([true, false])('keeps 5,000 atoms below 50ms with explicit association = %s', explicit => {
    const atoms = Array.from({ length: 5000 }, (_, i) => control(String(i), (i % 100) * 68, Math.floor(i / 100) * 52, {
      subKind: i % 2 ? 'field' : 'label',
      ...(explicit && !(i % 2) ? { associatedControlId: String(i + 1) } : {}),
    }));
    const measure = () => {
      const start = performance.now();
      const result = analyzeSpacingAndGeometry(atoms, wide, { maxAtoms: 5000 });
      const ms = performance.now() - start;
      expect(result.findings).toHaveLength(0);
      return ms;
    };
    measure();
    const samples = Array.from({ length: 5 }, measure);
    console.info('form 5k', explicit ? 'explicit' : 'implicit', samples.map(round2));
    expect(median(samples)).toBeLessThan(50);
  });
});
