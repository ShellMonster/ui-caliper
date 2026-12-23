import { compareCanonicalStrings, compareVisualAtoms } from './order.js';
import { makeBoxRect, round2, validateViewportDimensions } from './geometry.js';
import { normalizeReportLang, pickLang } from './i18n.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, ReportLang } from './types/base.js';
import type { BoxRect } from './types/bounds.js';
import type { LayoutFinding } from './types/l0/finding.js';
import type { TruncationDiagnostics } from './types/l0/metrics.js';
import type { PageDomMeta } from './types/signals.js';

export interface DomRuleOptions {
  readonly unit?: CoordUnit;
  readonly lang?: ReportLang;
}

export interface DomRuleAnalysisResult {
  readonly findings: readonly LayoutFinding[];
  readonly analysisTimeMs: number;
  readonly truncated: boolean;
  readonly truncation?: TruncationDiagnostics;
}

const MAX_DOM_FINDINGS = 80;
const RECOMMENDED_FOCUS_CLEARANCE = 3;

function makeSyntheticAtom(
  id: string,
  tag: string,
  label: string,
  selector: string,
  rect: BoxRect,
): VisualAtom {
  return {
    id,
    kind: 'control',
    tag,
    label,
    selector,
    regionId: 'dom-meta',
    ancestorAtomIds: [],
    rect,
  };
}

type DomCandidate = Omit<LayoutFinding, 'id'> & {
  dedupeKey?: string;
  /** Raw inputs otherwise present only in the translated diagnosis. */
  details?: readonly (string | number)[];
};

// Only fully tied candidates need this key. Preserve array order, but ignore
// insertion order at every object level and never sort by localized prose.
function evidenceKey(candidate: DomCandidate, cache: Map<DomCandidate, string>): string {
  const cached = cache.get(candidate);
  if (cached !== undefined) return cached;
  const { subject, anchor, spacingMetrics, details } = candidate;
  const key = JSON.stringify([subject, anchor, spacingMetrics, details], (_, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compareCanonicalStrings(a, b)));
  });
  cache.set(candidate, key);
  return key;
}

function pagePriority(rule: LayoutFinding['rule']): number {
  if (rule === 'horizontal-page-overflow') return 0;
  if (rule === 'table-header-cell-misalign' || rule === 'element-overlap') return 1;
  return 2;
}

function clipAxisOrder(finding: DomCandidate): number {
  const direction = finding.spacingMetrics?.direction;
  return direction === 'top' || direction === 'bottom' ? 1 : 0;
}

function compareCandidates(a: DomCandidate, b: DomCandidate, cache: Map<DomCandidate, string>): number {
  return pagePriority(a.rule) - pagePriority(b.rule) ||
    compareCanonicalStrings(a.severity, b.severity) ||
    a.subject.rect.top - b.subject.rect.top || a.subject.rect.left - b.subject.rect.left ||
    compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
    compareCanonicalStrings(a.anchor.selector, b.anchor.selector) ||
    compareVisualAtoms(a.subject, b.subject) || compareVisualAtoms(a.anchor, b.anchor) ||
    compareCanonicalStrings(a.rule, b.rule) || clipAxisOrder(a) - clipAxisOrder(b) ||
    Math.abs(b.deltaPx) - Math.abs(a.deltaPx) ||
    a.deltaPx - b.deltaPx || compareCanonicalStrings(a.dedupeKey ?? '', b.dedupeKey ?? '') ||
    compareCanonicalStrings(evidenceKey(a, cache), evidenceKey(b, cache));
}

function numberCandidate({ dedupeKey, details, ...finding }: DomCandidate, index: number): LayoutFinding {
  const id = `DM-${index + 1}`;
  switch (finding.rule) {
    case 'table-header-cell-misalign':
    case 'element-overlap':
    case 'content-clipped-or-overflow':
    case 'image-aspect-distortion': {
      const number = (atom: VisualAtom) => ({ ...atom, id: `${atom.id}-${index}` });
      const subject = number(finding.subject);
      const anchor = finding.subject === finding.anchor ? subject : number(finding.anchor);
      return { ...finding, id, subject, anchor };
    }
    default:
      return { ...finding, id };
  }
}

// Count peers in the exact ±4 top / ±2 height rectangle. A sliding top window
// and a Fenwick tree over observed heights avoid scanning dense adjacent rows.
function uniformNavItems(atoms: readonly VisualAtom[]): Set<VisualAtom> {
  const groups = new Map<VisualAtom['subKind'], VisualAtom[]>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' || !(atom.inNavContainer || atom.inPageHeader) ||
        Math.round(atom.wrappedLineCount ?? 0) !== 2) continue;
    const group = groups.get(atom.subKind) ?? [];
    group.push(atom);
    groups.set(atom.subKind, group);
  }

  const uniform = new Set<VisualAtom>();
  const countNeighbors = (row: VisualAtom[], record: (atom: VisualAtom, count: number) => void) => {
    row.sort((a, b) => a.rect.top - b.rect.top);
    const heights = [...new Set(row.map(a => a.rect.height))].sort((a, b) => a - b);
    const ranks = new Map(heights.map((h, i) => [h, i + 1]));
    const tree = new Int32Array(heights.length + 1);
    const add = (atom: VisualAtom, delta: number) => {
      for (let i = ranks.get(atom.rect.height)!; i < tree.length; i += i & -i) tree[i] += delta;
    };
    const prefix = (height: number, upper: boolean) => {
      let lo = 0, hi = heights.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (upper ? heights[mid] - height <= 2 : height - heights[mid] > 2) lo = mid + 1;
        else hi = mid;
      }
      let total = 0;
      for (let i = lo; i > 0; i -= i & -i) total += tree[i];
      return total;
    };
    let first = 0, end = 0;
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

/**
 * Pure platform-agnostic evaluation of DOM-extracted layout integrity signals:
 *  - `control-unexpected-wrap`
 *  - `horizontal-page-overflow`
 *  - `table-header-cell-misalign`
 *  - `image-aspect-distortion`
 *  - `focus-ring-clipped`
 */
export function analyzeDomLayoutRules(
  atoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  pageMeta?: PageDomMeta,
  options: DomRuleOptions = {},
): DomRuleAnalysisResult {
  validateViewportDimensions(viewport);
  const start = performance.now();
  const unit: CoordUnit = options.unit ?? 'px';
  const lang: ReportLang = normalizeReportLang(options.lang);

  const candidates: DomCandidate[] = [];
  const push = (finding: DomCandidate) => candidates.push(finding);

  // Evaluate page, table and occlusion signals before repeated local defects.
  // `horizontal-page-overflow`: page scrollWidth exceeds viewport width
  if (
    pageMeta?.horizontalOverflowPx !== undefined &&
    Number.isFinite(pageMeta.horizontalOverflowPx) &&
    pageMeta.horizontalOverflowPx > 1.5
  ) {
    const over = round2(pageMeta.horizontalOverflowPx);
    const edgeBand = makeBoxRect(
      Math.max(0, viewport.width - 12),
      0,
      viewport.width,
      Math.min(viewport.height, 240),
    );
    const offenderRect = pageMeta.horizontalOverflowRect ?? edgeBand;
    const subject = makeSyntheticAtom(
      'page-overflow-subject',
      'document',
      pageMeta.horizontalOverflowLabel ?? 'document',
      pageMeta.horizontalOverflowSelector ?? 'html',
      offenderRect,
    );
    const vpAtom = makeSyntheticAtom(
      'page-overflow-viewport',
      'viewport',
      `viewport (${viewport.width}×${viewport.height}${unit})`,
      'viewport',
      makeBoxRect(0, 0, viewport.width, viewport.height),
    );
    push({
      rule: 'horizontal-page-overflow',
      axis: 'spacing',
      severity: 'error',
      subject,
      anchor: vpAtom,
      deltaPx: over,
      crossRegion: false,
      message: pickLang(
        lang,
        `页面发生意外横向溢出滚动：scrollWidth 超出视口宽度 ${over}${unit}${pageMeta.horizontalOverflowLabel ? `（最远越界元素: ${pageMeta.horizontalOverflowLabel}）` : ''}`,
        `Horizontal page overflow detected: scrollWidth exceeds viewport by ${over}${unit}${pageMeta.horizontalOverflowLabel ? ` (furthest offender: ${pageMeta.horizontalOverflowLabel})` : ''}`,
      ),
      spacingMetrics: {
        kind: 'overflow',
        direction: 'right',
        measuredPx: over,
        expectedPx: 0,
        highlightRect: offenderRect,
        unit,
      },
    });
  }

  // `table-header-cell-misalign`: table <th> column edge diverges from first visible <td>
  if (pageMeta?.tableColumnDrifts && pageMeta.tableColumnDrifts.length > 0) {
    for (const drift of pageMeta.tableColumnDrifts) {
      const absL = Math.abs(drift.leftDeltaPx);
      const absR = Math.abs(drift.rightDeltaPx);
      const maxDelta = Math.max(absL, absR);
      if (!Number.isFinite(maxDelta) || maxDelta < 2) continue;

      const signed = absL >= absR ? round2(drift.leftDeltaPx) : round2(drift.rightDeltaPx);
      const edgeName = absL >= absR ? 'left' : 'right';
      const headerAtom = makeSyntheticAtom(
        `tbl-th-${drift.columnIndex}`,
        'th',
        `th "${drift.headerLabel}"`,
        `${drift.tableSelector} th:nth-child(${drift.columnIndex + 1})`,
        drift.headerRect,
      );
      const cellAtom = makeSyntheticAtom(
        `tbl-td-${drift.columnIndex}`,
        'td',
        `td col#${drift.columnIndex + 1}`,
        `${drift.tableSelector} td:nth-child(${drift.columnIndex + 1})`,
        drift.cellRect,
      );
      push({
        rule: 'table-header-cell-misalign',
        details: [drift.tableLabel, drift.leftDeltaPx, drift.rightDeltaPx],
        axis: 'x',
        severity: maxDelta >= 4 ? 'error' : 'warn',
        subject: cellAtom,
        anchor: headerAtom,
        deltaPx: signed,
        crossRegion: false,
        message: pickLang(
          lang,
          `表格列头与数据格错位：${drift.tableLabel} 第 ${drift.columnIndex + 1} 列 ("${drift.headerLabel}") ${edgeName === 'left' ? '左' : '右'}边缘偏差 ${signed > 0 ? `+${signed}` : signed}${unit}`,
          `Table header/cell misalignment: ${drift.tableLabel} col #${drift.columnIndex + 1} ("${drift.headerLabel}") ${edgeName} edge drifts ${signed > 0 ? `+${signed}` : signed}${unit}`,
        ),
        spacingMetrics: {
          kind: 'gap',
          direction: 'horizontal',
          measuredPx: round2(maxDelta),
          expectedPx: 0,
          highlightRect: drift.cellRect,
          secondaryRect: drift.headerRect,
          unit,
        },
      });
    }
  }

  // `element-overlap` (2D ray-cast verified occlusion by sticky headers, fixed overlays, or stacking contexts)
  if (pageMeta?.occludedControls && pageMeta.occludedControls.length > 0) {
    for (const occ of pageMeta.occludedControls) {
      if (!Number.isFinite(occ.overlapDepthPx) || occ.overlapDepthPx < 2) continue;
      const key = JSON.stringify(['occlusion', occ.occluderSelector, occ.occludedSelector]);

      const occluderAtom = makeSyntheticAtom(
        'occ-top',
        'overlay',
        occ.occluderLabel,
        occ.occluderSelector,
        occ.occluderRect,
      );
      const occludedAtom = makeSyntheticAtom(
        'occ-sub',
        'control',
        occ.occludedLabel,
        occ.occludedSelector,
        occ.occludedRect,
      );
      const depth = round2(occ.overlapDepthPx);
      const reasonZh =
        occ.reason === 'sticky-header'
          ? '吸顶栏遮挡'
          : occ.reason === 'fixed-overlay'
            ? '固定定位浮层遮挡'
            : '层叠上下文遮挡';
      const reasonEn =
        occ.reason === 'sticky-header'
          ? 'sticky header occlusion'
          : occ.reason === 'fixed-overlay'
            ? 'fixed bar occlusion'
            : 'stacking-context occlusion';
      push({
        rule: 'element-overlap',
        details: [occ.reason],
        dedupeKey: key,
        axis: 'spacing',
        severity: 'error',
        subject: occludedAtom,
        anchor: occluderAtom,
        deltaPx: depth,
        crossRegion: true,
        message: pickLang(
          lang,
          `元素被${reasonZh}：${occ.occluderLabel} 遮盖了 ${occ.occludedLabel}（重叠深度 ${depth}${unit}）`,
          `Element occluded (${reasonEn}): ${occ.occluderLabel} covers ${occ.occludedLabel} by ${depth}${unit}`,
        ),
        evidence: {
          measurement: 'geometry',
          limitations: [],
        },
        spacingMetrics: {
          kind: 'overlap',
          measuredPx: round2(occ.overlapRect.width * occ.overlapRect.height),
          expectedPx: 0,
          highlightRect: occ.overlapRect,
          secondaryRect: occ.occluderRect,
          unit,
        },
      });
    }
  }

  // `image-aspect-distortion`: broken images or distorted natural-vs-rendered aspect ratios
  if (pageMeta?.distortedImages && pageMeta.distortedImages.length > 0) {
    for (const img of pageMeta.distortedImages) {
      if (!img.broken && !(Number.isFinite(img.aspectRatioFactor) && img.aspectRatioFactor >= 1.18)) continue;
      const imgAtom = makeSyntheticAtom(
        'img-distort',
        'img',
        img.label,
        img.selector,
        img.rect,
      );
      if (img.broken) {
        push({
          rule: 'image-aspect-distortion',
          details: [img.naturalWidth, img.naturalHeight, img.renderedWidth, img.renderedHeight],
          axis: 'optical',
          severity: 'error',
          subject: imgAtom,
          anchor: imgAtom,
          deltaPx: 0,
          crossRegion: false,
          message: pickLang(
            lang,
            `图片加载失败或裂图：${img.label} 原始尺寸为 0×0（渲染区域 ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit}）`,
            `Broken image detected: ${img.label} has natural size 0×0 (rendered box ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit})`,
          ),
          spacingMetrics: {
            kind: 'media',
            measuredPx: 0,
            expectedPx: 1,
            highlightRect: img.rect,
            unit,
          },
        });
      } else {
        const factor = round2(img.aspectRatioFactor);
        push({
          rule: 'image-aspect-distortion',
          details: [img.naturalWidth, img.naturalHeight, img.renderedWidth, img.renderedHeight],
          axis: 'optical',
          severity: factor >= 1.35 ? 'error' : 'warn',
          subject: imgAtom,
          anchor: imgAtom,
          deltaPx: round2((factor - 1) * 100),
          crossRegion: false,
          message: pickLang(
            lang,
            `图片比例拉伸变形：${img.label} 原图 ${img.naturalWidth}×${img.naturalHeight}，渲染 ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit}（宽高比失真 ${factor}×，建议设置 object-fit: cover/contain）`,
            `Distorted image aspect ratio: ${img.label} natural ${img.naturalWidth}×${img.naturalHeight} rendered at ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit} (${factor}× distortion; consider object-fit: cover/contain)`,
          ),
          spacingMetrics: {
            kind: 'media',
            measuredPx: factor,
            expectedPx: 1,
            highlightRect: img.rect,
            unit,
          },
        });
      }
    }
  }

  // `content-clipped-or-overflow` (DOM text protrusion, table row protrusion, and silent hard-clipping)
  if (pageMeta?.containerOverflows && pageMeta.containerOverflows.length > 0) {
    for (const sig of pageMeta.containerOverflows) {
      if (!Number.isFinite(sig.overflowPx) || sig.overflowPx <= 1.5) continue;
      const dedupeKey = JSON.stringify([sig.kind, sig.containerSelector, sig.offenderSelector, sig.direction]);

      const over = round2(sig.overflowPx);
      const dirZh =
        sig.direction === 'right'
          ? '右侧'
          : sig.direction === 'bottom'
            ? '底部'
            : sig.direction === 'left'
              ? '左侧'
              : '顶部';

      let highlightRect: BoxRect;
      if (sig.kind === 'silent-clip') {
        const { left, top, right, bottom } = sig.offenderRect;
        highlightRect = makeBoxRect(
          sig.direction === 'right' ? Math.max(left, right - 8) : left,
          sig.direction === 'bottom' ? Math.max(top, bottom - 8) : top,
          sig.direction === 'left' ? Math.min(right, left + 8) : right,
          sig.direction === 'top' ? Math.min(bottom, top + 8) : bottom,
        );
      } else if (sig.direction === 'right') {
        highlightRect = makeBoxRect(
          sig.containerRect.right,
          sig.offenderRect.top,
          Math.max(sig.containerRect.right + 4, sig.offenderRect.right),
          sig.offenderRect.bottom,
        );
      } else if (sig.direction === 'bottom') {
        highlightRect = makeBoxRect(
          sig.offenderRect.left,
          sig.containerRect.bottom,
          sig.offenderRect.right,
          Math.max(sig.containerRect.bottom + 4, sig.offenderRect.bottom),
        );
      } else if (sig.direction === 'left') {
        highlightRect = makeBoxRect(
          Math.min(sig.offenderRect.left, sig.containerRect.left - 4),
          sig.offenderRect.top,
          sig.containerRect.left,
          sig.offenderRect.bottom,
        );
      } else {
        highlightRect = makeBoxRect(
          sig.offenderRect.left,
          Math.min(sig.offenderRect.top, sig.containerRect.top - 4),
          sig.offenderRect.right,
          sig.containerRect.top,
        );
      }

      const containerAtom = makeSyntheticAtom(
        'ov-container',
        'container',
        sig.containerLabel,
        sig.containerSelector,
        sig.containerRect,
      );
      const offenderAtom = makeSyntheticAtom(
        'ov-offender',
        sig.kind === 'row-protrusion' ? 'tr' : 'text',
        sig.offenderLabel,
        sig.offenderSelector,
        sig.offenderRect,
      );

      let message: string;
      if (sig.kind === 'text-protrusion') {
        message = pickLang(
          lang,
          `文字伸出容器外：${sig.offenderLabel} 超出 ${sig.containerLabel} ${dirZh} ${over}${unit}（建议换行 break-words 或加宽容器）`,
          `Text protrudes outside container: ${sig.offenderLabel} extends ${over}${unit} past ${sig.containerLabel} (${sig.direction}; consider word wrapping or widening container)`,
        );
      } else if (sig.kind === 'row-protrusion') {
        message = pickLang(
          lang,
          `表格/列表行伸出容器外：${sig.offenderLabel} 超出 ${sig.containerLabel} ${dirZh} ${over}${unit}`,
          `Table/list row protrudes outside container: ${sig.offenderLabel} extends ${over}${unit} past ${sig.containerLabel} (${sig.direction})`,
        );
      } else {
        message = pickLang(
          lang,
          `容器内容被静默硬裁切（无省略号/滚动）：${sig.offenderLabel} 在 ${sig.containerLabel} ${dirZh}被裁掉 ${over}${unit}（建议设置 text-overflow: ellipsis、换行或 overflow: auto）`,
          `Content silently clipped without ellipsis or scroll: ${sig.offenderLabel} is clipped by ${over}${unit} on ${sig.direction} inside ${sig.containerLabel}`,
        );
      }

      push({
        rule: 'content-clipped-or-overflow',
        dedupeKey,
        axis: 'spacing',
        severity: sig.kind === 'silent-clip' && over < 12 ? 'warn' : 'error',
        subject: offenderAtom,
        anchor: containerAtom,
        deltaPx: over,
        crossRegion: false,
        message,
        evidence: {
          measurement: 'geometry',
          limitations: ['unverified-clipping'],
        },
        spacingMetrics: {
          kind: 'overflow',
          direction: sig.direction,
          measuredPx: over,
          expectedPx: 0,
          highlightRect,
          secondaryRect: sig.containerRect,
          unit,
        },
      });
    }
  }

  // `control-unexpected-wrap`: short single-line controls/pills unexpectedly wrapped to 2+ lines
  const uniformNav = uniformNavItems(atoms);
  for (const atom of atoms) {
    if (atom.kind !== 'control') continue;
    if (
      atom.wrappedLineCount !== undefined &&
      Number.isFinite(atom.wrappedLineCount) &&
      atom.wrappedLineCount > 1 &&
      (atom.text?.length ?? 0) <= 32
    ) {
      const lines = Math.round(atom.wrappedLineCount);
      // W4-8: Exempt uniform 2-line equal-height navigation/header button rows (e.g. French DSFR
      // multi-word top navigation) while strictly preserving single-button or 3+ line wraps.
      if (!uniformNav.has(atom)) {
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
    }

    // Static geometry can establish clearance, but not where the focus indicator is painted.
    if (
      (atom.subKind === 'button' || atom.subKind === 'field') &&
      atom.clippedFocusEdge
    ) {
      const edge = atom.clippedFocusEdge;
      const edgeZh =
        edge === 'top' ? '顶部' : edge === 'bottom' ? '底部' : edge === 'left' ? '左侧' : '右侧';
      const container = atom.clippedFocusContainerRect;
      let clearance: number | undefined;
      if (container && Number.isFinite(container[edge]) && Number.isFinite(atom.rect[edge])) {
        const inset = edge === 'left' || edge === 'top'
          ? atom.rect[edge] - container[edge]
          : container[edge] - atom.rect[edge];
        clearance = round2(inset);
      }
      const anchor = container && clearance !== undefined
        ? makeSyntheticAtom(
            `${atom.id}-clip-anc`,
            'container',
            'clipping ancestor',
            `${atom.selector}:parent`,
            container,
          )
        : atom;
      const gap = clearance === undefined
        ? pickLang(lang, '净距未知', 'clearance unknown')
        : pickLang(
            lang,
            `与裁切容器的净距为 ${clearance}${unit}（建议留出 ${RECOMMENDED_FOCUS_CLEARANCE}${unit}）`,
            `clearance to the clipping ancestor is ${clearance}${unit} (recommended ${RECOMMENDED_FOCUS_CLEARANCE}${unit})`,
          );
      push({
        rule: 'focus-ring-clipped',
        axis: 'spacing',
        severity: 'warn',
        subject: atom,
        anchor,
        // LayoutFinding requires a numeric delta. Absent metrics mark an unknown clearance.
        deltaPx: clearance === undefined ? 0 : round2(clearance - RECOMMENDED_FOCUS_CLEARANCE),
        crossRegion: false,
        message: pickLang(
          lang,
          `${atom.label} ${edgeZh}${gap}。静态几何仅提示焦点环裁切风险。请用键盘聚焦，检查焦点环是否完整，包括内描边或由外壳代绘的情况。`,
          `Focus ring clipping risk from static geometry. For ${atom.label}, ${edge} ${gap}. Clipping is unconfirmed. Use the keyboard to check the full focus ring, including inset or wrapper-drawn outlines.`,
        ),
        spacingMetrics: {
          kind: 'focus-clip',
          direction: edge,
          ...(clearance !== undefined && {
            measuredPx: clearance,
            expectedPx: RECOMMENDED_FOCUS_CLEARANCE,
            secondaryRect: container,
          }),
          highlightRect: atom.rect,
          unit,
        },
      });
    }
  }

  const seen = new Set<string>();
  const findings: LayoutFinding[] = [];
  const droppedByRule: Partial<Record<LayoutFinding['rule'], number>> = {};
  let attempted = 0;
  const keys = new Map<DomCandidate, string>();
  for (const candidate of candidates.sort((a, b) => compareCandidates(a, b, keys))) {
    if (candidate.dedupeKey) {
      if (seen.has(candidate.dedupeKey)) continue;
      seen.add(candidate.dedupeKey);
    }
    attempted++;
    if (findings.length < MAX_DOM_FINDINGS) findings.push(numberCandidate(candidate, findings.length));
    else droppedByRule[candidate.rule] = (droppedByRule[candidate.rule] ?? 0) + 1;
  }
  const truncated = attempted > findings.length;
  return {
    truncated,
    ...(truncated ? {
      truncation: {
        findings: { limit: MAX_DOM_FINDINGS, attempted, retained: findings.length, droppedByRule },
      },
    } : {}),
    findings,
    analysisTimeMs: round2(performance.now() - start),
  };
}
