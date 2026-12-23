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
  });

  it.each([79, 80, 81])('reports the DOM cap separately from known drops at %i', n => {
    const result = analyzeDomLayoutRules(wrapped(n), viewport);
    expect(result.truncated).toBe(n >= 80);
    expect(result.findings).toHaveLength(Math.min(n, 80));
    if (n >= 80) expect(result.truncation?.findings).toMatchObject({ attempted: n, retained: 80 });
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
    expect(result.findings.slice(0, 2).map(f => f.rule)).toEqual(['table-header-cell-misalign', 'element-overlap']);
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
