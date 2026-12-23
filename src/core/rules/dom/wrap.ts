import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { DomCandidate } from './page.js';

// Count peers in the exact ±4 top / ±2 height rectangle. A sliding top window
// and a Fenwick tree over observed heights avoid scanning dense adjacent rows.
export function uniformNavItems(atoms: readonly VisualAtom[]): Set<VisualAtom> {
  const groups = new Map<VisualAtom['subKind'], VisualAtom[]>();
  for (const atom of atoms) {
    if (
      atom.kind !== 'control' ||
      !(atom.inNavContainer || atom.inPageHeader) ||
      Math.round(atom.wrappedLineCount ?? 0) !== 2
    ) {
      continue;
    }
    const group = groups.get(atom.subKind) ?? [];
    group.push(atom);
    groups.set(atom.subKind, group);
  }

  const uniform = new Set<VisualAtom>();
  const countNeighbors = (row: VisualAtom[], record: (atom: VisualAtom, count: number) => void) => {
    row.sort((a, b) => a.rect.top - b.rect.top);
    const heights = [...new Set(row.map((a) => a.rect.height))].sort((a, b) => a - b);
    const ranks = new Map(heights.map((h, i) => [h, i + 1]));
    const tree = new Int32Array(heights.length + 1);
    const add = (atom: VisualAtom, delta: number) => {
      for (let i = ranks.get(atom.rect.height)!; i < tree.length; i += i & -i) tree[i] += delta;
    };
    const prefix = (height: number, upper: boolean) => {
      let lo = 0;
      let hi = heights.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (upper ? heights[mid] - height <= 2 : height - heights[mid] > 2) lo = mid + 1;
        else hi = mid;
      }
      let total = 0;
      for (let i = lo; i > 0; i -= i & -i) total += tree[i];
      return total;
    };
    let first = 0;
    let end = 0;
    for (const atom of row) {
      const { top, height } = atom.rect;
      while (end < row.length && row[end].rect.top - top <= 4) add(row[end++], 1);
      while (first < end && top - row[first].rect.top > 4) add(row[first++], -1);
      record(atom, prefix(height, true) - prefix(height, false));
    }
  };
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const byId = new Map<string, VisualAtom[]>();
    const sameId = new Map<VisualAtom, number>();
    for (const atom of group) {
      const peers = byId.get(atom.id) ?? [];
      peers.push(atom);
      byId.set(atom.id, peers);
    }
    for (const peers of byId.values()) {
      if (peers.length > 1) countNeighbors(peers, (a, n) => sameId.set(a, n));
    }
    countNeighbors(group, (a, n) => {
      if (n > (sameId.get(a) ?? 1)) uniform.add(a);
    });
  }
  return uniform;
}

export function collectUnexpectedWrapForControl(
  atom: VisualAtom,
  uniformNav: ReadonlySet<VisualAtom>,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (
    atom.wrappedLineCount === undefined ||
    !Number.isFinite(atom.wrappedLineCount) ||
    atom.wrappedLineCount <= 1 ||
    (atom.text?.length ?? 0) > 32
  ) {
    return;
  }
  const lines = Math.round(atom.wrappedLineCount);
  // W4-8: Exempt uniform 2-line equal-height navigation/header button rows (e.g. French DSFR
  // multi-word top navigation) while strictly preserving single-button or 3+ line wraps.
  if (uniformNav.has(atom)) return;
  push({
    rule: 'control-unexpected-wrap',
    axis: 'size',
    severity: 'error',
    subject: atom,
    anchor: atom,
    deltaPx: lines - 1,
    crossRegion: false,
    message: pickLang(
      lang,
      `单行控件文字意外折行：${atom.label} 被折成了 ${lines} 行（建议加宽容器或设置 white-space: nowrap）`,
      `Unexpected text wrap in control: ${atom.label} wrapped onto ${lines} lines (consider widening or white-space: nowrap)`,
    ),
    spacingMetrics: {
      kind: 'wrap',
      measuredPx: lines,
      expectedPx: 1,
      highlightRect: atom.rect,
      unit,
    },
  });
}
