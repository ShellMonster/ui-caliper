import { describe, expect, it } from 'vitest';
import { checkPerformance } from './performance.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { buildSparseRails } from '../src/core/rails/cluster.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { PageScanResult } from '../src/core/types/scan.js';

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    ...overrides,
    id,
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `button "${id}"`,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    inCardHeader: overrides.inCardHeader ?? false,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

describe('buildSparseRails', () => {
  it('clusters edges within maxDiameter without smearing drift chains into one rail', () => {
    const rails = buildSparseRails(
      [
        { atomId: 'a', atomLabel: 'a', atomKind: 'control', edge: 'left', coord: 100, regionId: 'r1' },
        { atomId: 'b', atomLabel: 'b', atomKind: 'control', edge: 'left', coord: 101, regionId: 'r1' },
        { atomId: 'c', atomLabel: 'c', atomKind: 'control', edge: 'left', coord: 102.4, regionId: 'r1' },
        { atomId: 'd', atomLabel: 'd', atomKind: 'control', edge: 'left', coord: 104, regionId: 'r1' },
      ],
      'x',
      'left',
      1.5,
      'XL',
    );
    expect(rails.length).toBeGreaterThanOrEqual(2);
    expect(rails[0].maxCoord - rails[0].minCoord).toBeLessThanOrEqual(3);
  });
});

describe('analyzeRailGrid - 3-state evaluation, cross-region precision & edge independence', () => {
  it('keeps findings and retained atoms deterministic when discovery order changes', () => {
    const atoms = [
      makeAtom('field-3-drifted', 205, 220, 300, 32, { subKind: 'field', tag: 'input' }),
      makeAtom('field-1', 200, 100, 300, 32, { subKind: 'field', tag: 'input' }),
      makeAtom('field-2', 200, 160, 300, 32, { subKind: 'field', tag: 'input' }),
    ];
    const summarize = (analysis: ReturnType<typeof analyzeRailGrid>) => ({
      atoms: analysis.decisions.map((decision) => decision.atomId),
      findings: analysis.findings.map((finding) => ({
        id: finding.id,
        rule: finding.rule,
        subject: finding.subject.id,
        anchor: finding.anchor.id,
        deltaPx: finding.deltaPx,
      })),
    });

    expect(summarize(analyzeRailGrid(atoms, { width: 1280, height: 800 }))).toEqual(
      summarize(analyzeRailGrid([...atoms].reverse(), { width: 1280, height: 800 })),
    );
  });

  it('reports atom truncation and keeps the retained set independent of discovery order', () => {
    const atoms = [
      makeAtom('c', 300, 100, 100, 32),
      makeAtom('a', 100, 100, 100, 32),
      makeAtom('b', 200, 100, 100, 32),
    ];
    const first = analyzeRailGrid(atoms, { width: 1280, height: 800 }, { maxAtoms: 2 });
    const second = analyzeRailGrid([...atoms].reverse(), { width: 1280, height: 800 }, { maxAtoms: 2 });

    expect(first.perf.truncation?.atoms).toEqual({ limit: 2, total: 3, retained: 2 });
    expect(second.perf.truncation?.atoms).toEqual(first.perf.truncation?.atoms);
    expect(first.decisions.map((decision) => decision.atomId)).toEqual(['a', 'b']);
    expect(second.decisions.map((decision) => decision.atomId)).toEqual(['a', 'b']);
  });

  it('classifies aligned edges, near-miss off_rail drift, and intentional new_rail independently', () => {
    const atoms: VisualAtom[] = [
      makeAtom('field-1', 200, 100, 300, 32, { subKind: 'field', tag: 'input' }),
      makeAtom('field-2', 200, 160, 300, 32, { subKind: 'field', tag: 'input' }),
      makeAtom('field-3-drifted', 205, 220, 300, 32, { subKind: 'field', tag: 'input' }),
      makeAtom('field-4-new-col', 620, 100, 260, 32, { subKind: 'field', tag: 'input' }),
    ];

    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const d1 = res.decisions.find((d) => d.atomId === 'field-1')!;
    const d3 = res.decisions.find((d) => d.atomId === 'field-3-drifted')!;
    const d4 = res.decisions.find((d) => d.atomId === 'field-4-new-col')!;

    expect(d1.edges.left?.status).toBe('aligned');
    expect(d3.edges.left?.status).toBe('off_rail');
    expect(d3.edges.left?.deltaPx).toBe(5);
    expect(d4.edges.left?.status).toBe('new_rail');

    const leftDrift = res.findings.filter((f) => f.rule === 'x-rail-left-drift');
    expect(leftDrift).toHaveLength(1);
    expect(leftDrift[0].subject.id).toBe('field-3-drifted');
    expect(leftDrift[0].deltaPx).toBe(5);
  });

  it('catches cross-card right-edge drift across distinct regions while ignoring mixed-subKind 11px padding steps', () => {
    const atoms: VisualAtom[] = [
      // Strong multi-region button right rail at right=1100
      makeAtom('btn-save-1', 980, 120, 120, 32, { regionId: 'card-1', subKind: 'button' }),
      makeAtom('btn-save-2', 980, 260, 120, 32, { regionId: 'card-2', subKind: 'button' }),
      // Card 3 right-aligned button drifted 4px left -> MUST be caught
      makeAtom('btn-save-3', 996, 400, 100, 32, { regionId: 'card-3', subKind: 'button' }),
      // Unrelated top-bar button vs card search input separated by 11.75px across regions -> MUST NOT false-flag
      makeAtom('topbar-btn', 400, 20, 100, 32, { regionId: 'header', subKind: 'button' }),
      makeAtom('card-search', 411.75, 160, 200, 32, { regionId: 'card-1', subKind: 'field' }),
    ];

    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const rightDrifts = res.findings.filter((f) => f.rule === 'x-rail-right-drift');
    expect(rightDrifts).toHaveLength(1);
    expect(rightDrifts[0].subject.id).toBe('btn-save-3');
    expect(rightDrifts[0].crossRegion).toBe(true);
    expect(rightDrifts[0].deltaPx).toBe(-4);
    expect(res.findings.some((f) => f.subject.id === 'topbar-btn' || f.subject.id === 'card-search')).toBe(
      false,
    );
  });

  it('records independent target rails and deltas for bottom (YB-*) and midY (YM-*)', () => {
    const atoms: VisualAtom[] = [
      // Subject is 28px tall (top=280, bottom=308, midY=294), Anchor is 32px tall (top=288, bottom=320, midY=304)
      // bottomDiff = -12px, midYDiff = -10px -> distinct deltas & distinct rail prefixes!
      makeAtom('search-box', 100, 280, 300, 28, { subKind: 'field' }),
      makeAtom('apply-btn', 416, 288, 120, 32, { subKind: 'button' }),
    ];

    const res = analyzeRailGrid(atoms, { width: 1440, height: 900 });
    const dSubject = res.decisions.find((d) => d.atomId === 'search-box')!;
    const dAnchor = res.decisions.find((d) => d.atomId === 'apply-btn')!;
    const offAtom = dSubject.edges.bottom?.status === 'off_rail' ? dSubject : dAnchor;

    expect(offAtom.edges.bottom?.targetRailId).toMatch(/^YB-/);
    expect(offAtom.edges.midY?.targetRailId).toMatch(/^YM-/);
    expect(Math.abs(offAtom.edges.bottom?.deltaPx ?? 0)).toBe(12);
    expect(Math.abs(offAtom.edges.midY?.deltaPx ?? 0)).toBe(10);
  });

  it('uses unified ancestor exclusion on both X and Y axes and penalizes chaotic zero-alignment pages', () => {
    // Ancestor card and child button sharing top=100 must NOT count each other as aligned peers
    const nested: VisualAtom[] = [
      makeAtom('card-1', 200, 100, 600, 200, { kind: 'card', subKind: 'card', tag: 'div' }),
      makeAtom('btn-inside', 212, 100, 120, 32, {
        kind: 'control',
        subKind: 'button',
        ancestorAtomIds: ['card-1'],
      }),
    ];
    const nestedRes = analyzeRailGrid(nested, { width: 1280, height: 800 });
    expect(nestedRes.findings).toHaveLength(0);
    expect(nestedRes.decisions.find((d) => d.atomId === 'btn-inside')?.edges.top?.status).toBe('new_rail');

    // Chaotic page with 8 scattered controls sharing zero rails should NOT falsely score 100
    const scattered: VisualAtom[] = Array.from({ length: 8 }, (_, i) =>
      makeAtom(`s-${i}`, 50 + i * 137, 50 + i * 79, 90 + i * 13, 32, { regionId: `r-${i}` }),
    );
    const chaoticRes = analyzeRailGrid(scattered, { width: 1920, height: 1080 });
    expect(chaoticRes.metrics.railCoverageRatio).toBe(0);
    expect(chaoticRes.metrics.gridScore).toBeLessThan(95);
  });

  it('rejects invalid non-finite or out-of-range AnalyzerOptions and builds minimal OverlayDto', () => {
    const atoms = [makeAtom('a', 100, 100, 100, 32)];
    expect(() => analyzeRailGrid(atoms, { width: 1280, height: 800 }, { maxAtoms: Number.NaN })).toThrow(
      RangeError,
    );
    expect(() =>
      analyzeRailGrid(atoms, { width: 1280, height: 800 }, { maxAtoms: Number.POSITIVE_INFINITY }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRailGrid(atoms, { width: 1280, height: 800 }, { alignTolerancePx: -2 }),
    ).toThrow(RangeError);

    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const dto = buildOverlayDto(res);
    expect('decisions' in dto).toBe(false);
    expect(dto.metrics.gridScore).toBe(res.metrics.gridScore);
  });

  it('scales cleanly for 2,000 grid atoms AND 1,200 densely overlapping atoms (< 80ms)', ({ task }) => {
    const gridAtoms: VisualAtom[] = [];
    for (let row = 0; row < 250; row++) {
      for (let col = 0; col < 8; col++) {
        gridAtoms.push(
          makeAtom(`cell-${row}-${col}`, 40 + col * 150, 40 + row * 40, 136, 32, {
            regionId: `row-${row}`,
            subKind: col === 7 ? 'button' : 'field',
          }),
        );
      }
    }
    const budgetMs = process.env.CI ? 250 : 80;
    const gridRes = analyzeRailGrid(gridAtoms, { width: 1920, height: 1080 }, { maxAtoms: 2000 });
    checkPerformance(task, 'rails.grid', gridRes, budgetMs);

    // Worst-case stress test: 1,200 cards overlapping vertically in the same region (would blow up O(N^2) without window cap)
    const overlapping: VisualAtom[] = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`ov-${i}`, 40 + (i % 20) * 50, 40 + Math.floor(i / 20) * 2, 180, 400, {
        kind: 'card',
        subKind: 'card',
        regionId: 'single-region',
      }),
    );
    const ovRes = analyzeRailGrid(overlapping, { width: 1920, height: 1080 }, { maxAtoms: 1200 });
    checkPerformance(task, 'rails.dense', ovRes, budgetMs);
  });

  it('escapes HTML and whitelists malicious runtime severity in buildHtmlReport', () => {
    const subject = makeAtom('sub', 100, 100, 100, 32, {
      label: '<img src=x onerror=alert(1)>',
      selector: 'button"><script>alert(1)</script>',
    });
    const anchor = makeAtom('anc', 220, 105, 100, 32);
    const fakeResult: PageScanResult = {
      url: 'http://127.0.0.1/?q=<script>',
      title: '<b>Title</b>',
      viewport: { id: '13inch', label: '13"', width: 1280, height: 800 },
      scannedAt: '2026-11-29T00:00:00Z',
      analysis: {
        viewport: { width: 1280, height: 800 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [
          {
            id: 'F-1',
            rule: 'y-rail-row-misalign',
            axis: 'y',
            severity: 'error" onclick="alert(1)' as 'error',
            subject,
            anchor,
            deltaPx: -5,
            crossRegion: false,
            message: '<svg onload=alert(1)>',
          },
        ],
        metrics: {
          totalAtoms: 2,
          totalXRails: 2,
          totalYRails: 2,
          strongXRails: 0,
          strongYRails: 0,
          alignedEdgeCount: 0,
          offRailEdgeCount: 1,
          newRailEdgeCount: 7,
          railCoverageRatio: 0,
          offRailRatio: 0.13,
          findingCount: 1,
          crossRegionFindingCount: 0,
          gridScore: 80,
        },
        perf: { atomsExtracted: 2, xRailCount: 2, yRailCount: 2, analysisTimeMs: 0.5 },
      },
    };
    const html = buildHtmlReport([fakeResult]);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('onclick="alert(1)"');
    expect(html).toContain('class="tag warn"');
  });

  it('exempts centered variable-width table pills from X-edge drift and isolates icon/pill triggers from wide search bars in row-height checks', () => {
    const atoms: VisualAtom[] = [
      // Topbar: 32px icon-button + 32px compact Web pill + 38px wide search bar
      makeAtom('icon-theme', 900, 14, 32, 32, {
        subKind: 'button',
        controlTag: 'icon-button',
        regionId: 'header',
      }),
      makeAtom('pill-signin', 950, 14, 62, 32, {
        subKind: 'pill',
        controlTag: 'pill',
        regionId: 'header',
      }),
      makeAtom('btn-search', 1030, 11, 220, 38, {
        subKind: 'button',
        controlTag: 'button',
        regionId: 'header',
      }),
      // Centered variable-width status pills sharing exact midX = 636
      makeAtom('p1', 604, 160, 64, 24, { subKind: 'pill', regionId: 'row-1' }),
      makeAtom('p2', 597, 204, 78, 24, { subKind: 'pill', regionId: 'row-2' }),
      makeAtom('p3', 604, 248, 64, 24, { subKind: 'pill', regionId: 'row-3' }),
    ];
    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    expect(res.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
    expect(
      res.findings.filter((f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift'),
    ).toHaveLength(0);
  });

  it('W2.1/W3.1/W3.2: suppresses circular avatar/distant topbar height FP, right-aligned label FP, table-cell/pill X-rail FP, and stacked table cell Y-rail FP while preserving TP3 & TP6', () => {
    // 1. W2.1: Topbar 24px button vs 34x34 circular avatar button (same midY) + distant 420px right button -> 0 row-height FP;
    //    adjacent rectangular 24px vs 32px buttons -> MUST still fire row-height-inconsistent.
    const topbarAtoms: VisualAtom[] = [
      makeAtom('env-btn', 240, 18, 88, 24, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
      makeAtom('avatar-btn', 360, 13, 34, 34, {
        subKind: 'button',
        controlTag: 'icon-button',
        isCircularControl: true,
        regionId: 'topbar',
        inNavContainer: true,
      }),
      makeAtom('far-right-btn', 780, 14, 96, 32, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
      // Adjacent rectangular toolbar buttons (gap=12px, 24px vs 32px) -> genuine height mismatch
      makeAtom('adj-sm', 40, 120, 80, 24, { subKind: 'button', regionId: 'toolbar' }),
      makeAtom('adj-md', 132, 116, 80, 32, { subKind: 'button', regionId: 'toolbar' }),
    ];
    const topbarRes = analyzeRailGrid(topbarAtoms, { width: 1280, height: 800 });
    const heightFindings = topbarRes.findings.filter((f) => f.rule === 'row-height-inconsistent');
    expect(heightFindings).toHaveLength(1);
    expect(heightFindings[0].subject.id).toBe('adj-md');

    // 2. W3.1: Right-aligned form labels (right edge aligned at 180, left differs by 5px) -> 0 x-rail-left-drift
    const labelAtoms: VisualAtom[] = [
      makeAtom('lbl-1', 120, 100, 60, 24, {
        subKind: 'label',
        tag: 'label',
        isRightAlignedText: true,
        regionId: 'form-1',
      }),
      makeAtom('lbl-2', 125, 148, 55, 24, {
        subKind: 'label',
        tag: 'label',
        isRightAlignedText: true,
        regionId: 'form-1',
      }),
    ];
    const labelRes = analyzeRailGrid(labelAtoms, { width: 1280, height: 800 });
    expect(labelRes.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

    // 3. W3.1: Toolbar buttons outside <td> vs inTableBodyCell buttons -> 0 x-rail-left-drift;
    //    indented pill inside multi-select vs field -> 0 x-rail-left-drift;
    //    TP6: two rows of 160px left-aligned picker buttons drifting +7px -> MUST hit x-rail-left-drift!
    const xGuardAtoms: VisualAtom[] = [
      // Table body cell buttons forming a rail at x=200
      makeAtom('td-btn-1', 200, 300, 80, 28, { subKind: 'button', regionId: 'tr-1', inTableBodyCell: true }),
      makeAtom('td-btn-2', 200, 350, 80, 28, { subKind: 'button', regionId: 'tr-2', inTableBodyCell: true }),
      // Non-table toolbar button at x=205 (5px off table rail) -> must NOT match inTableBodyCell rail
      makeAtom('toolbar-refresh', 205, 220, 88, 32, { subKind: 'button', regionId: 'toolbar' }),
      // Multi-select field (x=400) and indented 4px tag pill (x=404) in same region -> must NOT pair pill vs field
      makeAtom('ms-field', 400, 100, 220, 32, { subKind: 'field', regionId: 'filter-card' }),
      makeAtom('ms-tag', 404, 148, 72, 22, { subKind: 'pill', regionId: 'filter-card' }),
      // TP6 regression: two rows of 160px left-aligned picker buttons drifting +7px
      makeAtom('picker-r1', 700, 100, 160, 32, {
        subKind: 'button',
        isLeftAlignedContent: true,
        regionId: 'filter-card',
      }),
      makeAtom('picker-r2-tp6', 707, 148, 160, 32, {
        subKind: 'button',
        isLeftAlignedContent: true,
        regionId: 'filter-card',
      }),
    ];
    const xGuardRes = analyzeRailGrid(xGuardAtoms, { width: 1280, height: 800 });
    const xLeftDrifts = xGuardRes.findings.filter((f) => f.rule === 'x-rail-left-drift');
    expect(xLeftDrifts.map((f) => f.subject.id)).toEqual(['picker-r2-tp6']);
    expect(xLeftDrifts[0].deltaPx).toBe(7);

    // 4. W3.2: Vertically stacked Name+ID primary cell (`isVerticallyStackedInCell: true`) vs single-line pill -> 0 y-rail FP;
    //    TP3: Horizontal inline-flex Switch top-aligned (+11.39px off midY, `isVerticallyStackedInCell: false`) -> MUST hit!
    const tableRowAtoms: VisualAtom[] = [
      // Row 1: stacked Name button in cell-1 vs centered status pill in cell-2
      makeAtom('r1-name-btn', 40, 200, 120, 22, {
        subKind: 'button',
        regionId: 'tr-1',
        inTableBodyCell: true,
        tableCellId: 'cell-1-1',
        isVerticallyStackedInCell: true,
      }),
      makeAtom('r1-pill', 260, 210, 64, 22, {
        subKind: 'pill',
        regionId: 'tr-1',
        inTableBodyCell: true,
        tableCellId: 'cell-1-2',
      }),
      // Row 2 (TP3): horizontal Switch top-aligned in cell-2-1 vs centered Edit button in cell-2-2 (midY diff = 11.39px)
      makeAtom('r2-switch-tp3', 40, 280, 44, 22, {
        subKind: 'button',
        controlTag: 'switch',
        regionId: 'tr-2',
        inTableBodyCell: true,
        tableCellId: 'cell-2-1',
        isVerticallyStackedInCell: false,
      }),
      makeAtom('r2-edit-btn', 260, 291.39, 52, 22, {
        subKind: 'button',
        regionId: 'tr-2',
        inTableBodyCell: true,
        tableCellId: 'cell-2-2',
      }),
    ];
    const rowRes = analyzeRailGrid(tableRowAtoms, { width: 1280, height: 800 });
    const yMisaligns = rowRes.findings.filter((f) => f.rule === 'y-rail-row-misalign');
    expect(yMisaligns).toHaveLength(1);
    expect([yMisaligns[0].subject.id, yMisaligns[0].anchor.id].sort()).toEqual([
      'r2-edit-btn',
      'r2-switch-tp3',
    ]);
  });

  it('exempts right-aligned numeric/financial columns from x-rail-left-drift while still flagging right-edge drift and left-aligned form drift', () => {
    const atoms: VisualAtom[] = [
      // 1. Positive: Right-aligned attendance rate pills ("100.00%" vs "97.10%"), right edge strictly aligned at 1240
      makeAtom('rate-1', 1170.63, 200, 69.43, 20, {
        subKind: 'pill',
        tag: 'span',
        label: 'span "100.00%"',
        regionId: 'row-1',
        inTableBodyCell: true,
        isRightAlignedText: true,
      }),
      makeAtom('rate-2', 1178.36, 240, 61.7, 20, {
        subKind: 'pill',
        tag: 'span',
        label: 'span "97.10%"',
        regionId: 'row-2',
        inTableBodyCell: true,
        isRightAlignedText: true,
      }),
      makeAtom('rate-3', 1170.63, 280, 69.43, 20, {
        subKind: 'pill',
        tag: 'span',
        label: 'span "100.00%"',
        regionId: 'row-3',
        inTableBodyCell: true,
        isRightAlignedText: true,
      }),
      // 2. Negative A: Right-aligned numeric pill whose RIGHT edge drifts -5px off 1240 -> MUST still flag x-rail-right-drift!
      makeAtom('rate-4-bad-right', 1173.36, 320, 61.7, 20, {
        subKind: 'pill',
        tag: 'span',
        label: 'span "98.50%"',
        regionId: 'row-4',
        inTableBodyCell: true,
        isRightAlignedText: true,
      }),
      // 3. Negative B: Left-aligned stacked form inputs where field 3 drifts -4.5px left -> MUST still flag x-rail-left-drift!
      makeAtom('fld-a', 400, 420, 220, 32, { subKind: 'field', tag: 'input', regionId: 'form-1' }),
      makeAtom('fld-b', 400, 464, 220, 32, { subKind: 'field', tag: 'input', regionId: 'form-1' }),
      makeAtom('fld-c-drifted', 395.5, 508, 220, 32, {
        subKind: 'field',
        tag: 'input',
        regionId: 'form-1',
      }),
    ];

    const res = analyzeRailGrid(atoms, { width: 1440, height: 900 });
    const leftDrifts = res.findings.filter((f) => f.rule === 'x-rail-left-drift');
    const rightDrifts = res.findings.filter((f) => f.rule === 'x-rail-right-drift');

    // Right-aligned "97.10%" (aligned at right=1240.06) MUST NOT false-fire x-rail-left-drift
    expect(leftDrifts.some((f) => f.subject.id === 'rate-2')).toBe(false);
    // Genuine left-drifted form field STILL fires x-rail-left-drift (-4.5px)
    expect(leftDrifts.some((f) => f.subject.id === 'fld-c-drifted' && f.deltaPx === -4.5)).toBe(true);
    // Genuine right-drifted numeric pill STILL fires x-rail-right-drift (-5px)
    expect(rightDrifts.some((f) => f.subject.id === 'rate-4-bad-right')).toBe(true);
  });

  it('still flags x-rail-left-drift when table-body pills share right=150 coincidentally without explicit right-alignment semantics', () => {
    const atoms: VisualAtom[] = [
      makeAtom('tb-pill-1', 100, 100, 50, 22, {
        subKind: 'pill',
        tag: 'span',
        regionId: 'row-1',
        inTableBodyCell: true,
        isRightAlignedText: false,
      }),
      makeAtom('tb-pill-drifted', 95, 144, 55, 22, {
        subKind: 'pill',
        tag: 'span',
        regionId: 'row-2',
        inTableBodyCell: true,
        isRightAlignedText: false,
      }),
      makeAtom('tb-pill-3', 100, 188, 50, 22, {
        subKind: 'pill',
        tag: 'span',
        regionId: 'row-3',
        inTableBodyCell: true,
        isRightAlignedText: false,
      }),
    ];

    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const leftDrifts = res.findings.filter((f) => f.rule === 'x-rail-left-drift');
    expect(
      leftDrifts.some((f) => f.subject.id === 'tb-pill-drifted' && f.deltaPx === -5),
    ).toBe(true);
  });
});

describe('rail candidate diagnostics', () => {
  const viewport = { width: 1920, height: 1080 };

  it('counts capacity evictions separately from geometric expiry on distinct rails', () => {
    // All five edge coordinates differ by more than the 3px rail diameter.
    const atoms = Array.from({ length: 65 }, (_, i) => makeAtom(String(i), i * 16, i * 4, 1100, 400));
    expect(analyzeRailGrid(atoms.slice(0, 64), viewport).perf.truncation).toBeUndefined();

    const candidates = analyzeRailGrid(atoms, viewport).perf.truncation?.candidates;
    expect(candidates?.activeWindow).toEqual({ limit: 64, truncatedQueries: 1, examined: 2080 });
    expect(candidates?.railMembers).toEqual({ limit: 48, truncatedQueries: 0, examined: 325 });
    expect(candidates).toMatchObject({ limit: 64, truncatedQueries: 1, examined: 2405 });

    // At the 65th insertion the first item has already expired.
    atoms[0] = makeAtom('0', 0, 0, 1100, 255);
    expect(analyzeRailGrid(atoms, viewport).perf.truncation).toBeUndefined();
  });

  it('counts actual member visits, including early success and exhausted peer searches', () => {
    const atoms = Array.from({ length: 49 }, (_, i) => makeAtom(String(i).padStart(2, '0'), 40, i * 16, 80, 12));
    expect(analyzeRailGrid(atoms, viewport).perf.truncation).toBeUndefined();

    // Only the final atom must exhaust both 48-member X scans. Each Y rail is a singleton.
    atoms[48] = { ...atoms[48], ancestorAtomIds: atoms.slice(0, 48).map((atom) => atom.id) };
    const candidates = analyzeRailGrid(atoms, viewport).perf.truncation?.candidates;
    expect(candidates?.railMembers).toEqual({ limit: 48, truncatedQueries: 2, examined: 341 });
    expect(candidates?.activeWindow).toEqual({ limit: 64, truncatedQueries: 0, examined: 0 });
    expect(candidates?.limit).toBe(48);
  });

  it('includes the bounded X anchor search and its compatible-member count on each edge', () => {
    const atoms = Array.from({ length: 50 }, (_, i) => makeAtom(String(i), i === 49 ? 45 : 40, i * 16, 80, 12));
    const candidates = analyzeRailGrid(atoms, viewport).perf.truncation?.candidates;
    expect(candidates?.railMembers).toEqual({ limit: 48, truncatedQueries: 4, examined: 444 });
  });

  it('preserves rail and spacing counts when both stages truncate', () => {
    const atoms = Array.from({ length: 120 }, (_, i) => makeAtom(String(i), 100, 100, 100, 32));
    const rail = analyzeRailGrid(atoms, viewport).perf.truncation!.candidates!;
    const spacing = analyzeSpacingAndGeometry(atoms, viewport).truncation!.candidates!;
    const merged = analyzeAtomsAndOptical({ atoms, viewport }).perf.truncation?.candidates;
    expect(rail.activeWindow?.truncatedQueries).toBe(56);
    expect(spacing.truncatedQueries).toBeGreaterThan(0);
    expect(merged).toEqual({
      ...rail,
      spacing,
      limit: Math.max(rail.limit, spacing.limit),
      examined: rail.examined + spacing.examined,
      truncatedQueries: rail.truncatedQueries + spacing.truncatedQueries,
    });
  });

  it('keeps counting both card drift rules beyond the retained finding limit', () => {
    const atoms = Array.from({ length: 26 }, (_, i) =>
      makeAtom(String(i), i * 60, i % 2 ? 104 : 100, 48, 80, { kind: 'card', subKind: 'card' }),
    );
    const analysis = analyzeRailGrid(atoms, viewport);
    // Every pair across the two groups contributes both a top and a bottom drift.
    expect(analysis.perf.truncation?.findings).toEqual({ limit: 300, attempted: 13 * 13 * 2, retained: 300 });
    expect(analysis.findings).toEqual(analyzeRailGrid([...atoms].reverse(), viewport).findings);
  });
});
