import { describe, expect, it } from 'vitest';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { computeGridScore } from '../../../src/core/rails/score.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { PageScanResult } from '../../../src/core/types/scan.js';

function atom(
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
    text: overrides.text,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    inCardHeader: overrides.inCardHeader ?? false,
    isPillCandidate: overrides.isPillCandidate,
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

describe('Wild spacing regressions (W2/W3/M10/M11/workspace chrome)', () => {
  it('W2.2/W2.6/W3.3/W3.4/W3.5: suppresses cross-td gap, flat divider sections, sticky-col overlap, tablist heading & form column center FP while preserving TP1 & TP7', () => {
    const crossTdAtoms: VisualAtom[] = [
      atom('c1-b1', 40, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-1' }),
      atom('c2-b1', 150, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-2' }),
      atom('c3-b1', 280, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-3' }),
      atom('c4-b1', 440, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
      atom('c4-b2', 498, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
      atom('c4-b3', 564, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
    ];
    const tdGapFindings = analyzeSpacingAndGeometry(crossTdAtoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'sibling-gap-inconsistent',
    );
    expect(tdGapFindings).toHaveLength(1);
    expect(tdGapFindings[0].subject.id).toBe('c4-b3');

    const sectionAtoms: VisualAtom[] = [
      atom('outer-card', 40, 40, 900, 420, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, regionId: 'main' }),
      atom('flat-top', 41, 41, 898, 120, { kind: 'card', subKind: 'card', hasDistinctSurface: false, borderRadiusPx: 0, ancestorAtomIds: ['outer-card'], regionId: 'outer-card' }),
      atom('flat-bot', 41, 161, 898, 120, { kind: 'card', subKind: 'card', hasDistinctSurface: false, borderRadiusPx: 0, ancestorAtomIds: ['outer-card'], regionId: 'outer-card' }),
      atom('summary-strip-tp7', 41, 281, 898, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, ancestorAtomIds: ['outer-card'], regionId: 'outer-card' }),
    ];
    const collapsed = analyzeSpacingAndGeometry(sectionAtoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'block-gap-collapsed',
    );
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0].subject.id).toBe('summary-strip-tp7');
    expect(collapsed[0].anchor.id).toBe('flat-bot');

    const threeCards: VisualAtom[] = [
      atom('rep-1', 40, 40, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }),
      atom('rep-2', 40, 164, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }),
      atom('rep-3', 40, 276, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }),
    ];
    expect(
      analyzeSpacingAndGeometry(threeCards, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'sibling-gap-inconsistent',
      ),
    ).toHaveLength(1);

    const overlapAtoms: VisualAtom[] = [
      atom('scrolled-pill', 980, 240, 64, 24, { subKind: 'pill', regionId: 'tr-1', inTableBodyCell: true, inStickyTableCell: false }),
      atom('sticky-action', 1020, 240, 72, 24, { subKind: 'button', regionId: 'tr-1', inTableBodyCell: true, inStickyTableCell: true }),
      atom('topbar-mock-tp1', 1100, 16, 92, 24, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
      atom('topbar-acct-tp1', 1179.5, 16, 80, 24, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
    ];
    const ovFindings = analyzeSpacingAndGeometry(overlapAtoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'element-overlap',
    );
    expect(ovFindings).toHaveLength(1);
    expect([ovFindings[0].subject.id, ovFindings[0].anchor.id].sort()).toEqual(['topbar-acct-tp1', 'topbar-mock-tp1']);

    const headingTestAtoms: VisualAtom[] = [
      atom('top-card', 40, 40, 600, 80, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('h2-with-tabs', 40, 144, 240, 28, { kind: 'heading', subKind: 'heading', tag: 'h2', regionId: 'main', visualBelowGapPx: 16 }),
      atom('tab-section-below', 40, 270, 600, 120, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('h2-inverted', 40, 400, 240, 28, { kind: 'heading', subKind: 'heading', tag: 'h2', regionId: 'main' }),
      atom('lower-card', 40, 456, 600, 100, { kind: 'card', subKind: 'card', regionId: 'main' }),
    ];
    const hFindings = analyzeSpacingAndGeometry(headingTestAtoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'heading-proximity-violation',
    );
    expect(hFindings).toHaveLength(1);
    expect(hFindings[0].subject.id).toBe('h2-inverted');

    const centerTestAtoms: VisualAtom[] = [
      atom('form-card', 100, 40, 700, 220, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('form-lbl-1', 140, 70, 180, 32, { subKind: 'label', tag: 'label', ancestorAtomIds: ['form-card'], regionId: 'form-card' }),
      atom('form-sel-1', 339, 70, 200, 32, { subKind: 'field', ancestorAtomIds: ['form-card'], regionId: 'form-card' }),
      atom('form-sel-2', 339, 120, 200, 32, { subKind: 'field', ancestorAtomIds: ['form-card'], regionId: 'form-card' }),
      atom('cta-card', 100, 300, 500, 120, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('cta-drifted', 298, 344, 120, 32, { subKind: 'button', ancestorAtomIds: ['cta-card'], regionId: 'cta-card' }),
    ];
    const cFindings = analyzeSpacingAndGeometry(centerTestAtoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'container-center-drift',
    );
    expect(cFindings).toHaveLength(1);
    expect(cFindings[0].subject.id).toBe('cta-drifted');
  });

  it('M10 & M11 regressions: two label-less left-shifted peers still fire container-center-drift, and standalone single-sided rounded cards still fire block-gap-collapsed', () => {
    const m10Atoms: VisualAtom[] = [
      atom('plain-card', 100, 40, 600, 200, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'main' }),
      atom('ctrl-a', 256, 70, 260, 32, { subKind: 'button', ancestorAtomIds: ['plain-card'], regionId: 'plain-card' }),
      atom('ctrl-b', 256, 124, 228, 32, { subKind: 'button', ancestorAtomIds: ['plain-card'], regionId: 'plain-card' }),
    ];
    const m10Drifts = analyzeSpacingAndGeometry(m10Atoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'container-center-drift',
    );
    expect(m10Drifts).toHaveLength(1);
    expect(m10Drifts[0].subject.id).toBe('ctrl-a');

    const m10ThreeButtons: VisualAtom[] = [
      atom('btn-col-card', 40, 40, 420, 220, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
      atom('btn-col-1', 150, 70, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
      atom('btn-col-2', 150, 114, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
      atom('btn-col-3', 150, 158, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
    ];
    expect(
      analyzeSpacingAndGeometry(m10ThreeButtons, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'container-center-drift',
      ),
    ).toHaveLength(0);

    const m11Standalone: VisualAtom[] = [
      atom('top-round-only', 40, 40, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 8, bottomBorderRadiusPx: 0, directParentId: 'par-1' }),
      atom('independent-below', 40, 120, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 8, bottomBorderRadiusPx: 8, directParentId: 'par-1' }),
    ];
    expect(
      analyzeSpacingAndGeometry(m11Standalone, { width: 1280, height: 800 }).findings.filter((f) => f.rule === 'block-gap-collapsed'),
    ).toHaveLength(1);

    const m11DiffParent: VisualAtom[] = [
      atom('diff-par-top', 40, 40, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 8, bottomBorderRadiusPx: 0, directParentId: 'par-a' }),
      atom('diff-par-bot', 40, 120, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 0, bottomBorderRadiusPx: 8, directParentId: 'par-b' }),
    ];
    expect(
      analyzeSpacingAndGeometry(m11DiffParent, { width: 1280, height: 800 }).findings.filter((f) => f.rule === 'block-gap-collapsed'),
    ).toHaveLength(1);

    const m11ValidAccordion: VisualAtom[] = [
      atom('acc-top', 40, 40, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 8, bottomBorderRadiusPx: 0, directParentId: 'par-acc' }),
      atom('acc-bot', 40, 120, 400, 80, { kind: 'card', subKind: 'card', hasDistinctSurface: true, borderRadiusPx: 8, topBorderRadiusPx: 0, bottomBorderRadiusPx: 8, directParentId: 'par-acc' }),
    ];
    expect(
      analyzeSpacingAndGeometry(m11ValidAccordion, { width: 1280, height: 800 }).findings.filter((f) => f.rule === 'block-gap-collapsed'),
    ).toHaveLength(0);
  });

  it('exempts frameless desktop top <header> chrome adjacent to <main> inset workspace canvas while still catching stuck content cards inside <main>', () => {
    const atoms: VisualAtom[] = [
      atom('hdr-cmd', 460, 2, 320, 26, { kind: 'control', subKind: 'button', regionId: 'reg-header', inPageHeader: true }),
      atom('hdr-bell', 1150, 2, 26, 26, { kind: 'control', subKind: 'button', regionId: 'reg-header', inPageHeader: true }),
      atom('workspace-canvas', 228, 30.5, 1046, 763.5, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'reg-main', hasDistinctSurface: true, borderRadiusPx: 8, isMainWorkspaceCanvas: true }),
      atom('inner-card-1', 250, 60, 960, 120, { kind: 'card', subKind: 'card', tag: 'section', regionId: 'reg-main', ancestorAtomIds: ['workspace-canvas'], hasDistinctSurface: true, borderRadiusPx: 8 }),
      atom('inner-card-2', 250, 181, 960, 140, { kind: 'card', subKind: 'card', tag: 'section', regionId: 'reg-main', ancestorAtomIds: ['workspace-canvas'], hasDistinctSurface: true, borderRadiusPx: 8 }),
    ];

    const collapsed = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'block-gap-collapsed',
    );
    expect(collapsed.some((f) => f.anchor.id === 'hdr-cmd' || f.anchor.id === 'hdr-bell')).toBe(false);
    expect(collapsed.some((f) => f.anchor.id === 'inner-card-1' && f.subject.id === 'inner-card-2')).toBe(true);
  });

  it('still flags block-gap-collapsed when a top header button sticks at 0px to an ordinary large card without <main> or isMainWorkspaceCanvas semantics', () => {
    const atoms: VisualAtom[] = [
      atom('hdr-btn', 120, 0, 180, 30, { kind: 'control', subKind: 'button', tag: 'button', regionId: 'reg-header', inPageHeader: true }),
      atom('ordinary-large-card', 100, 30, 700, 470, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'reg-content', hasDistinctSurface: true, borderRadiusPx: 8 }),
    ];

    const collapsed = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }).findings.filter(
      (f) => f.rule === 'block-gap-collapsed',
    );
    expect(collapsed.some((f) => f.anchor.id === 'hdr-btn' && f.subject.id === 'ordinary-large-card')).toBe(true);
  });
});

describe('layout peer boundaries', () => {
  const viewport = { width: 1280, height: 800 };

  it('splits header/list groups and wrap lines but keeps actual stack outliers', () => {
    const stack = [20, 76, 116, 156].map((y, i) => atom(String(i), 100, y, 100, 32, { controlGroupId: 'list' }));
    const gaps = (items: VisualAtom[]) =>
      analyzeSpacingAndGeometry(items, viewport).findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gaps(stack)).toHaveLength(1);
    expect(gaps([{ ...stack[0], controlGroupId: 'header' }, ...stack.slice(1)])).toHaveLength(0);
    expect(gaps(stack.map((a) => ({ ...a, wrapAxis: 'vertical' })))).toHaveLength(0);
  });

  it('keeps grid checks inside a wrapped container and respects visible dividers', () => {
    const pair = [20, 63].map((y) => atom('btn' + y, 100, y, 100, 32, { controlGroupId: 'wrap', wrapAxis: 'vertical' }));
    const grid = (items: VisualAtom[], separators: VisualAtom['rect'][] = []) =>
      analyzeSpacingAndGeometry(items, viewport, { gridStepPx: 8, separators }).findings.filter(
        (f) => f.rule === 'spacing-off-grid',
      );
    expect(grid(pair)).toHaveLength(1);
    expect(grid(pair, [atom('line', 100, 58, 100, 1).rect])).toHaveLength(0);
    expect(grid([pair[0], { ...pair[1], controlGroupId: 'other' }])).toHaveLength(0);
  });

  it('separates passive cards and reports a uniform four-side padding change once', () => {
    const cards = [16, 16, 28].map((pad, i) => {
      const x = i * 320 + 20;
      return atom('card' + i, x, 40, 300, 160, {
        kind: 'card',
        subKind: 'card',
        contentBounds: atom('content', x + pad, 40 + pad, 300 - 2 * pad, 160 - 2 * pad).rect,
      });
    });
    const controls = cards.map((c) => atom('action' + c.id, c.rect.left + 40, 90, 80, 32, { ancestorAtomIds: [c.id] }));
    const check = (count: number) =>
      analyzeSpacingAndGeometry([...cards, ...controls.slice(0, count)], viewport).findings.filter(
        (f) => f.rule === 'card-padding-inconsistent',
      );
    expect(check(2)).toHaveLength(0);
    expect(check(3)).toHaveLength(1);
    expect(check(3)[0].deltaPx).toBe(12);
  });

  it('keeps both padding subjects when horizontal and vertical outliers anchor each other', () => {
    const scan = (firstInset: number): PageScanResult => {
      const cards = [[firstInset, 16], [16, 28], [16, 16]].map(([h, v], i) => {
        const x = 20 + 320 * i;
        return atom('ABC'[i], x, 40, 300, 160, {
          kind: 'card',
          subKind: 'card',
          contentBounds: atom('body', x + h, 40 + v, 300 - 2 * h, 160 - 2 * v).rect,
        });
      });
      const atoms = [...cards, ...[20, 140, 260].map((x) => atom('action' + x, x, 340, 100, 32))];
      return {
        url: 'https://example.test',
        title: '',
        scannedAt: '',
        viewport: { ...viewport, id: 'desktop', label: 'Desktop' },
        analysis: analyzeAtomsAndOptical({ atoms, viewport }),
      };
    };
    const before = scan(16);
    const after = scan(28);
    expect(
      after.analysis.findings
        .filter((f) => f.rule === 'card-padding-inconsistent')
        .map((f) => [f.subject.id, f.anchor.id, f.deltaPx]),
    ).toEqual([['A', 'B', 12], ['B', 'A', 12]]);
    const diffEntry = diffScanFindings([before], [after], { sameConfiguration: true }).find(
      (c) => c.before?.rule === 'card-padding-inconsistent' && c.before.subject.id === 'B',
    );
    expect(diffEntry).toBeDefined();
    expect(diffEntry!.status).toBe('persisting');
  });

  it('preserves input/button height errors and discounts only repeated peers', () => {
    const field = atom('field', 30, 30, 160, 32, { subKind: 'field', controlTag: 'input' });
    const button = atom('action', 198, 34, 80, 24, { controlGroupId: 'actions' });
    const height = (left: VisualAtom) =>
      analyzeRailGrid([left, button], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent');
    expect(height({ ...field, subKind: 'segmented' })).toHaveLength(0);
    expect(height(field)).toHaveLength(1);
    const f = { ...height(field)[0], subject: button, severity: 'error' as const };
    const metrics = { totalAtoms: 10, railCoverageRatio: 1, offRailRatio: 0 };
    expect(computeGridScore(metrics, [f, f, f])).toBe(89.5);
    expect(computeGridScore(metrics, [f, { ...f, subject: { ...button, controlGroupId: 'other' } }])).toBe(88);
    const peer = { ...f, subject: { ...button, id: 'peer' } };
    expect(computeGridScore(metrics, [f, peer])).toBe(91);
    expect(computeGridScore(metrics, [f, { ...peer, severity: 'warn' }])).toBe(91.5);
    expect(computeGridScore(metrics, [f, { ...peer, subject: { ...peer.subject, fixedOverlayGroupId: 'modal' } }])).toBe(88);
  });
});
