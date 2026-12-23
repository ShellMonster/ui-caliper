import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { PageDomMeta } from '../../types/signals.js';
import { makeSyntheticAtom, type DomCandidate } from './page.js';

export function collectContainerOverflows(
  pageMeta: PageDomMeta | undefined,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (!pageMeta?.containerOverflows || pageMeta.containerOverflows.length === 0) return;
  for (const sig of pageMeta.containerOverflows) {
    if (!Number.isFinite(sig.overflowPx) || sig.overflowPx <= 1.5) continue;
    const dedupeKey = JSON.stringify([
      sig.kind,
      sig.containerSelector,
      sig.offenderSelector,
      sig.direction,
    ]);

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
