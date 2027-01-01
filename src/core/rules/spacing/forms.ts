import { makeBoxRect, median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import {
  MAX_FORM_CANDIDATES,
  MAX_FORM_NODES,
  verticalOverlap,
  type SpacingEvalSession,
} from './context.js';

// A field's facing edge is projected onto the positive search direction.
// Subtree bounds allow equal-distance branches to be skipped only when they
// cannot improve the canonical tie-break, even after rounding the gap.
interface FieldRange {
  minEdge: number;
  maxEdge: number;
  top: number;
  bottom: number;
  minHeight: number;
  firstRank: number;
  field?: VisualAtom;
  left?: FieldRange;
  right?: FieldRange;
}

function indexFieldEdges(
  fields: VisualAtom[],
  rtl: boolean,
  ranks: ReadonlyMap<VisualAtom, number>,
): FieldRange {
  const edge = (field: VisualAtom) => (rtl ? -field.rect.right : field.rect.left);
  fields.sort((a, b) => a.rect.top - b.rect.top || edge(a) - edge(b));
  function build(start: number, end: number): FieldRange {
    if (end - start === 1) {
      const field = fields[start];
      const { top, bottom } = field.rect;
      return {
        minEdge: edge(field),
        maxEdge: edge(field),
        top,
        bottom,
        minHeight: field.rect.height,
        firstRank: ranks.get(field)!,
        field,
      };
    }
    const mid = (start + end) >>> 1;
    const left = build(start, mid);
    const right = build(mid, end);
    return {
      minEdge: Math.min(left.minEdge, right.minEdge),
      maxEdge: Math.max(left.maxEdge, right.maxEdge),
      minHeight: Math.min(left.minHeight, right.minHeight),
      top: Math.min(left.top, right.top),
      bottom: Math.max(left.bottom, right.bottom),
      firstRank: Math.min(left.firstRank, right.firstRank),
      left,
      right,
    };
  }
  return build(0, fields.length);
}

interface FormSearch {
  examined: number;
  nodesVisited: number;
  stoppedBy?: 'nodes' | 'candidates';
  best?: { field: VisualAtom; boxGapX: number; isRtl: boolean };
}

function hasAncestorId(
  atom: VisualAtom,
  targetId: string,
  cache: Map<readonly string[], ReadonlySet<string>>,
): boolean {
  const ids = atom.ancestorAtomIds;
  if (ids.length === 0) return false;
  if (ids.length <= 4) return ids.includes(targetId);
  let set = cache.get(ids);
  if (!set) {
    set = new Set(ids);
    cache.set(ids, set);
  }
  return set.has(targetId);
}

function considerField(
  label: VisualAtom,
  field: VisualAtom,
  ancestorCache: Map<readonly string[], ReadonlySet<string>>,
  search: FormSearch,
) {
  if (search.examined >= MAX_FORM_CANDIDATES) {
    search.stoppedBy = 'candidates';
    return;
  }
  search.examined++;
  if (
    field.regionId !== label.regionId ||
    field.id === label.id ||
    (field.fixedOverlayGroupId ?? '') !== (label.fixedOverlayGroupId ?? '') ||
    (field.formId ?? '') !== (label.formId ?? '') ||
    hasAncestorId(label, field.id, ancestorCache) ||
    hasAncestorId(field, label.id, ancestorCache)
  ) {
    return;
  }
  const minH = Math.min(label.rect.height, field.rect.height);
  if (minH <= 0 || verticalOverlap(label, field) < minH * 0.4) return;
  const isRtl = label.isRtl === true && field.isRtl === true;
  const boxGapX = round2(
    isRtl ? label.rect.left - field.rect.right : field.rect.left - label.rect.right,
  );
  if (boxGapX < 0 || boxGapX > 64) return;
  search.best = { field, boxGapX, isRtl };
}

interface PendingRange {
  node: FieldRange;
  origin: number;
  gap: number;
}

function precedes(a: PendingRange, b: PendingRange): boolean {
  return a.gap < b.gap || (a.gap === b.gap && a.node.firstRank < b.node.firstRank);
}

// Both directions share one min-heap. A leaf's key is exact, while every
// ancestor key is a lower bound on (rounded gap, canonical rank). Thus the
// first eligible leaf is globally optimal, including mixed-direction ties.
function searchFieldEdges(
  label: VisualAtom,
  ltr: FieldRange | undefined,
  rtl: FieldRange | undefined,
  ancestorCache: Map<readonly string[], ReadonlySet<string>>,
  search: FormSearch,
): void {
  const pending: PendingRange[] = [];
  const enqueue = (node: FieldRange, origin: number) => {
    if (search.nodesVisited >= MAX_FORM_NODES) {
      search.stoppedBy = 'nodes';
      return;
    }
    search.nodesVisited++;
    const maxOverlap = Math.min(node.bottom, label.rect.bottom) - Math.max(node.top, label.rect.top);
    if (
      maxOverlap < Math.min(node.minHeight, label.rect.height) * 0.4 ||
      round2(node.maxEdge - origin) < 0
    ) {
      return;
    }
    const gap = Math.max(0, round2(node.minEdge - origin));
    if (gap > 64) return;
    const entry = { node, origin, gap };
    let i = pending.length;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (!precedes(entry, pending[parent])) break;
      pending[i] = pending[parent];
      i = parent;
    }
    pending[i] = entry;
  };

  if (ltr) enqueue(ltr, label.rect.right);
  if (rtl) enqueue(rtl, label.isRtl === true ? -label.rect.left : label.rect.right);
  while (pending.length && !search.stoppedBy && !search.best) {
    const { node, origin } = pending[0];
    const last = pending.pop()!;
    if (pending.length) {
      let i = 0;
      while (2 * i + 1 < pending.length) {
        let child = 2 * i + 1;
        if (child + 1 < pending.length && precedes(pending[child + 1], pending[child])) child++;
        if (!precedes(pending[child], last)) break;
        pending[i] = pending[child];
        i = child;
      }
      pending[i] = last;
    }
    if (node.field) considerField(label, node.field, ancestorCache, search);
    else {
      enqueue(node.left!, origin);
      enqueue(node.right!, origin);
    }
  }
}

/**
 * Rule 7f (P1): `form-label-control-misalign`
 * Form <label> beside an input field: checks vertical centerline alignment
 * AND horizontal gap consistency across stacked label-field rows.
 */
export function checkFormLabelControlMisalign(
  session: SpacingEvalSession,
  fieldAtoms: readonly VisualAtom[],
): void {
  const { canonicalAtoms, canonicalIndex, lang, unit } = session;
  const ancestorCache = new Map<readonly string[], ReadonlySet<string>>();
  const labelAtoms = canonicalAtoms.filter((a) => a.subKind === 'label');
  if (labelAtoms.length === 0) return;

  const matchedLabelIds = new Set<string>();
  const runFieldLoop = fieldAtoms.length > 0;

  interface LabelFieldPair {
    readonly label: VisualAtom;
    readonly field: VisualAtom;
    readonly gapX: number;
  }
  const pairsByRegion = new Map<string, LabelFieldPair[]>();

  if (runFieldLoop) {
  const groupKeyFor = (atom: VisualAtom, rtl: boolean) =>
    JSON.stringify([atom.regionId, atom.fixedOverlayGroupId ?? '', rtl]);
  const fieldsById = new Map<string, VisualAtom>();
  const repeatedIds = new Set<string>();
  for (const field of fieldAtoms) {
    if (fieldsById.has(field.id)) repeatedIds.add(field.id);
    fieldsById.set(field.id, field);
  }

  const bucketKey = (atom: VisualAtom, id: string | undefined, rtl: boolean, leftward: boolean) =>
    JSON.stringify([atom.regionId, atom.fixedOverlayGroupId ?? '', id, rtl, leftward]);
  const buckets = new Map<string, { fields: VisualAtom[]; leftward: boolean }>();
  for (const label of labelAtoms) {
    const id = label.associatedControlId;
    if (id !== undefined && !repeatedIds.has(id)) continue;
    for (const rtl of [false, true]) {
      const leftward = rtl && label.isRtl === true;
      const key = bucketKey(label, id, rtl, leftward);
      if (!buckets.has(key)) buckets.set(key, { fields: [], leftward });
    }
  }
  const indexes = new Map<string, FieldRange>();
  if (buckets.size) {
    for (const field of fieldAtoms) {
      const rtl = field.isRtl === true;
      for (const leftward of rtl ? [false, true] : [false]) {
        buckets.get(bucketKey(field, undefined, rtl, leftward))?.fields.push(field);
        if (repeatedIds.has(field.id)) {
          buckets.get(bucketKey(field, field.id, rtl, leftward))?.fields.push(field);
        }
      }
    }
    for (const [key, bucket] of buckets) {
      if (bucket.fields.length) {
        indexes.set(key, indexFieldEdges(bucket.fields, bucket.leftward, canonicalIndex));
      }
    }
  }

  for (const lbl of labelAtoms) {
    if (session.isFindingsFull()) break;
    const search: FormSearch = { examined: 0, nodesVisited: 0 };
    const id = lbl.associatedControlId;
    if (id !== undefined && !repeatedIds.has(id)) {
      const field = fieldsById.get(id);
      if (field) considerField(lbl, field, ancestorCache, search);
    } else {
      const ltr = indexes.get(bucketKey(lbl, id, false, false));
      const rtl = indexes.get(bucketKey(lbl, id, true, lbl.isRtl === true));
      searchFieldEdges(lbl, ltr, rtl, ancestorCache, search);
    }
    session.consumeFormSearchStats(search.examined, search.nodesVisited, search.stoppedBy);
    if (search.stoppedBy) {
      // An unproven pair must not affect either the centerline or the group median.
      continue;
    }
    const bestField = search.best;
    if (!bestField) continue;
    matchedLabelIds.add(lbl.id);
    const gapX =
      !bestField.isRtl && lbl.textRightPx !== undefined
        ? round2(bestField.field.rect.left - lbl.textRightPx)
        : bestField.boxGapX;

    const groupKey = groupKeyFor(lbl, bestField.isRtl);
    const list = pairsByRegion.get(groupKey) ?? [];
    list.push({ label: lbl, field: bestField.field, gapX });
    pairsByRegion.set(groupKey, list);

    const midYDelta = round2(lbl.rect.midY - bestField.field.rect.midY);
    const absMidY = Math.abs(midYDelta);
    const isSwitchControl =
      bestField.field.controlTag === 'switch' || bestField.field.role === 'switch';
    const maxMidY = isSwitchControl ? 18 : 14;
    if (absMidY >= 2.5 && absMidY <= maxMidY) {
      session.pushFinding(
        'form-label-control-misalign',
        'y',
        absMidY >= 5 ? 'error' : 'warn',
        lbl,
        bestField.field,
        midYDelta,
        pickLang(
          lang,
          `表单标签与输入框垂直未居中对齐：${lbl.label} 与 ${bestField.field.label} 垂直中线偏差 ${midYDelta > 0 ? `+${midYDelta}` : midYDelta}${unit}`,
          `Form label/field vertical misalignment: ${lbl.label} center drifts ${midYDelta > 0 ? `+${midYDelta}` : midYDelta}${unit} from ${bestField.field.label}`,
        ),
        {
          kind: 'gap',
          direction: 'vertical',
          measuredPx: absMidY,
          expectedPx: 0,
          highlightRect: lbl.rect,
          secondaryRect: bestField.field.rect,
          unit,
        },
        'form-midy',
      );
    }
  }

  for (const [, pairs] of pairsByRegion) {
    if (pairs.length < 3) continue;
    const medGap = round2(median(pairs.map((p) => p.gapX)));
    for (const pair of pairs) {
      const delta = round2(pair.gapX - medGap);
      const absDelta = Math.abs(delta);
      if (absDelta >= 2.5 && absDelta <= 16) {
        session.pushFinding(
          'form-label-control-misalign',
          'spacing',
          absDelta >= 6 ? 'error' : 'warn',
          pair.field,
          pair.label,
          delta,
          pickLang(
            lang,
            `表单标签与控件水平间距不统一：${pair.label.label} ↔ ${pair.field.label} 间距 ${pair.gapX}${unit}，偏离同组中位间距 ${medGap}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
            `Inconsistent form label-to-field gap: ${pair.label.label} ↔ ${pair.field.label} is ${pair.gapX}${unit} vs group median ${medGap}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
          ),
          {
            kind: 'gap',
            direction: 'horizontal',
            measuredPx: pair.gapX,
            expectedPx: medGap,
            highlightRect: makeBoxRect(
              Math.min(pair.label.rect.right, pair.field.rect.right),
              Math.min(pair.label.rect.top, pair.field.rect.top),
              Math.max(pair.label.rect.left, pair.field.rect.left),
              Math.max(pair.label.rect.bottom, pair.field.rect.bottom),
            ),
            unit,
          },
          'form-gap',
        );
      }
    }
  }
  }

  // Key-value row first-line alignment extension:
  // Catches single-line left label (e.g. 20pt top-aligned) beside a tall chip/button (e.g. 48dp centered)
  // or multi-line static value when first-line midY/baseline diverges significantly.
  const kvRightAtoms = canonicalAtoms.filter(
    (a) =>
      a.subKind === 'button' ||
      a.subKind === 'pill' ||
      a.controlTag === 'chip' ||
      (a.subKind === 'label' && (a.lineCount ?? a.wrappedLineCount ?? 1) >= 2) ||
      (a.kind === 'heading' && (a.lineCount ?? a.wrappedLineCount ?? 1) >= 2),
  );
  if (kvRightAtoms.length === 0) return;

  const MAX_KV_ACTIVE = 128;
  const kvBucketKey = (a: VisualAtom) => `${a.regionId}|${a.fixedOverlayGroupId ?? ''}|${a.formId ?? ''}`;
  const lblBuckets = new Map<string, VisualAtom[]>();
  const rhsBuckets = new Map<string, VisualAtom[]>();
  for (const lbl of labelAtoms) {
    if (matchedLabelIds.has(lbl.id)) continue;
    if ((lbl.lineCount ?? lbl.wrappedLineCount ?? 1) > 1 || lbl.rect.height > 36) continue;
    const k = kvBucketKey(lbl);
    const list = lblBuckets.get(k);
    if (list) list.push(lbl);
    else lblBuckets.set(k, [lbl]);
  }
  for (const rhs of kvRightAtoms) {
    const k = kvBucketKey(rhs);
    if (!lblBuckets.has(k)) continue;
    const list = rhsBuckets.get(k);
    if (list) list.push(rhs);
    else rhsBuckets.set(k, [rhs]);
  }

  for (const [k, bucketLabels] of lblBuckets) {
    if (session.isFindingsFull()) break;
    const bucketRhs = rhsBuckets.get(k);
    if (!bucketRhs || bucketRhs.length === 0) continue;
    bucketLabels.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    bucketRhs.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

    const active: VisualAtom[] = [];
    let nextRhsIdx = 0;
    for (const lbl of bucketLabels) {
      if (session.isFindingsFull()) break;
      // Prune expired right-hand candidates first so they never consume active quota.
      let writeIdx = 0;
      for (let i = 0; i < active.length; i++) {
        if (active[i].rect.bottom >= lbl.rect.top) {
          active[writeIdx++] = active[i];
        }
      }
      active.length = writeIdx;

      while (
        nextRhsIdx < bucketRhs.length &&
        bucketRhs[nextRhsIdx].rect.top <= lbl.rect.bottom &&
        active.length < MAX_KV_ACTIVE
      ) {
        const candidate = bucketRhs[nextRhsIdx++];
        if (candidate.rect.bottom < lbl.rect.top) continue;
        active.push(candidate);
      }

      let best: VisualAtom | undefined;
      let bestGapX = Number.POSITIVE_INFINITY;
      for (let i = 0; i < active.length; i++) {
        const rhs = active[i];
        if (
          rhs.id === lbl.id ||
          hasAncestorId(lbl, rhs.id, ancestorCache) ||
          hasAncestorId(rhs, lbl.id, ancestorCache)
        ) {
          continue;
        }
        const isRtl = lbl.isRtl === true && rhs.isRtl === true;
        const gapX = round2(isRtl ? lbl.rect.left - rhs.rect.right : rhs.rect.left - lbl.rect.right);
        if (gapX < 0 || gapX > 64) continue;
        const minH = Math.min(lbl.rect.height, rhs.rect.height);
        if (minH <= 0 || verticalOverlap(lbl, rhs) < minH * 0.4) continue;
        const isTallChipOrBtn =
          (rhs.subKind === 'button' || rhs.subKind === 'pill' || rhs.controlTag === 'chip') &&
          rhs.rect.height >= lbl.rect.height + 12;
        const isMultiLineStatic = (rhs.lineCount ?? rhs.wrappedLineCount ?? 1) >= 2;
        const hasBothLineRects =
          Boolean(lbl.textLineRects?.length) && Boolean(rhs.textLineRects?.length);
        // Multi-line static right values MUST carry real first-line rects; never compare full-box midY.
        if (isMultiLineStatic && !hasBothLineRects) continue;
        if (!isTallChipOrBtn && !hasBothLineRects) continue;
        if (gapX < bestGapX) {
          bestGapX = gapX;
          best = rhs;
        }
      }
      if (!best) continue;

      const lhsLineY = lbl.textLineRects?.[0]?.midY ?? lbl.rect.midY;
      const rhsLineY = best.textLineRects?.[0]?.midY ?? best.rect.midY;
      const delta = round2(lhsLineY - rhsLineY);
      const absDelta = Math.abs(delta);
      const hasExplicitLineEvidence =
        Boolean(lbl.textLineRects?.length) && Boolean(best.textLineRects?.length);
      const isTopAlignedVsTallCentered =
        !hasExplicitLineEvidence &&
        (best.subKind === 'button' || best.subKind === 'pill' || best.controlTag === 'chip') &&
        (best.lineCount ?? best.wrappedLineCount ?? 1) <= 1 &&
        best.rect.height >= lbl.rect.height + 12 &&
        lbl.rect.top <= best.rect.top + 8 &&
        lbl.rect.bottom <= best.rect.bottom - 6;
      if (!hasExplicitLineEvidence && !isTopAlignedVsTallCentered) continue;
      if (absDelta >= 4 && absDelta <= 28) {
        session.pushFinding(
          'form-label-control-misalign',
          'y',
          absDelta >= 8 ? 'error' : 'warn',
          lbl,
          best,
          delta,
          pickLang(
            lang,
            `键值行首行未对齐：${lbl.label} 与 ${best.label} 首行中线偏差 ${delta > 0 ? `+${delta}` : delta}${unit}`,
            `Key-value row first-line misalignment: ${lbl.label} first line drifts ${delta > 0 ? `+${delta}` : delta}${unit} from ${best.label}`,
          ),
          {
            kind: 'gap',
            direction: 'vertical',
            measuredPx: absDelta,
            expectedPx: 0,
            highlightRect: lbl.rect,
            secondaryRect: best.rect,
            unit,
          },
          'kv-first-line',
        );
      }
    }
  }
}
