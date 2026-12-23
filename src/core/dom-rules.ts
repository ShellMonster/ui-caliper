import { makeBoxRect, round2, validateViewportDimensions } from './geometry.js';
import { normalizeReportLang, pickLang } from './i18n.js';
import type {
  BoxRect,
  CoordUnit,
  LayoutFinding,
  PageDomMeta,
  ReportLang,
  TruncationDiagnostics,
  VisualAtom,
} from './types.js';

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

  const findings: LayoutFinding[] = [];
  let attempted = 0;
  const droppedByRule: Partial<Record<LayoutFinding['rule'], number>> = {};
  // Count confirmed signals even when full, without formatting discarded diagnostics.
  const reserve = (rule: LayoutFinding['rule']) => {
    attempted++;
    if (findings.length < MAX_DOM_FINDINGS) return true;
    droppedByRule[rule] = (droppedByRule[rule] ?? 0) + 1;
    return false;
  };
  const push = (finding: Omit<LayoutFinding, 'id'>) => {
    findings.push({ id: `DM-${findings.length + 1}`, ...finding });
  };

  // Evaluate page, table and occlusion signals before repeated local defects.
  // `horizontal-page-overflow`: page scrollWidth exceeds viewport width
  if (
    pageMeta?.horizontalOverflowPx !== undefined &&
    Number.isFinite(pageMeta.horizontalOverflowPx) &&
    pageMeta.horizontalOverflowPx > 1.5 && reserve('horizontal-page-overflow')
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

      if (!reserve('table-header-cell-misalign')) continue;
      const signed = absL >= absR ? round2(drift.leftDeltaPx) : round2(drift.rightDeltaPx);
      const edgeName = absL >= absR ? 'left' : 'right';
      const headerAtom = makeSyntheticAtom(
        `tbl-th-${drift.columnIndex}-${findings.length}`,
        'th',
        `th "${drift.headerLabel}"`,
        `${drift.tableSelector} th:nth-child(${drift.columnIndex + 1})`,
        drift.headerRect,
      );
      const cellAtom = makeSyntheticAtom(
        `tbl-td-${drift.columnIndex}-${findings.length}`,
        'td',
        `td col#${drift.columnIndex + 1}`,
        `${drift.tableSelector} td:nth-child(${drift.columnIndex + 1})`,
        drift.cellRect,
      );
      push({
        rule: 'table-header-cell-misalign',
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
    const seenOcc = new Set<string>();
    for (const occ of pageMeta.occludedControls) {
      if (!Number.isFinite(occ.overlapDepthPx) || occ.overlapDepthPx < 2) continue;
      const key = `${occ.occluderSelector}|${occ.occludedSelector}`;
      if (seenOcc.has(key)) continue;
      seenOcc.add(key);

      if (!reserve('element-overlap')) continue;
      const occluderAtom = makeSyntheticAtom(
        `occ-top-${findings.length}`,
        'overlay',
        occ.occluderLabel,
        occ.occluderSelector,
        occ.occluderRect,
      );
      const occludedAtom = makeSyntheticAtom(
        `occ-sub-${findings.length}`,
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
      if (!reserve('image-aspect-distortion')) continue;
      const imgAtom = makeSyntheticAtom(
        `img-distort-${findings.length}`,
        'img',
        img.label,
        img.selector,
        img.rect,
      );
      if (img.broken) {
        push({
          rule: 'image-aspect-distortion',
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
    const seenOverflowKeys = new Set<string>();
    for (const sig of pageMeta.containerOverflows) {
      if (!Number.isFinite(sig.overflowPx) || sig.overflowPx <= 1.5) continue;
      const dedupeKey = `${sig.kind}|${sig.containerSelector}|${sig.offenderSelector}|${sig.direction}`;
      if (seenOverflowKeys.has(dedupeKey)) continue;
      seenOverflowKeys.add(dedupeKey);

      if (!reserve('content-clipped-or-overflow')) continue;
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
        `ov-container-${findings.length}`,
        'container',
        sig.containerLabel,
        sig.containerSelector,
        sig.containerRect,
      );
      const offenderAtom = makeSyntheticAtom(
        `ov-offender-${findings.length}`,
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
      const isUniformTwoLineNavRow =
        lines === 2 &&
        (atom.inNavContainer === true || atom.inPageHeader === true) &&
        atoms.some(
          (peer) =>
            peer.id !== atom.id &&
            peer.kind === 'control' &&
            peer.subKind === atom.subKind &&
            (peer.inNavContainer === true || peer.inPageHeader === true) &&
            peer.wrappedLineCount !== undefined &&
            Math.round(peer.wrappedLineCount) === 2 &&
            Math.abs(peer.rect.top - atom.rect.top) <= 4 &&
            Math.abs(peer.rect.height - atom.rect.height) <= 2,
        );
      if (!isUniformTwoLineNavRow && reserve('control-unexpected-wrap')) {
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
      atom.clippedFocusEdge && reserve('focus-ring-clipped')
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

  const truncated = findings.length >= MAX_DOM_FINDINGS;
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
