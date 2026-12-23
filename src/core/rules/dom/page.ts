import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { PageDomMeta } from '../../types/signals.js';

export type DomCandidate = Omit<LayoutFinding, 'id'> & {
  dedupeKey?: string;
  /** Raw inputs otherwise present only in the translated diagnosis. */
  details?: readonly (string | number)[];
};

export function makeSyntheticAtom(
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

export function collectHorizontalPageOverflow(
  viewport: { readonly width: number; readonly height: number },
  pageMeta: PageDomMeta | undefined,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (
    pageMeta?.horizontalOverflowPx === undefined ||
    !Number.isFinite(pageMeta.horizontalOverflowPx) ||
    pageMeta.horizontalOverflowPx <= 1.5
  ) {
    return;
  }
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

export function collectOccludedControls(
  pageMeta: PageDomMeta | undefined,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (!pageMeta?.occludedControls || pageMeta.occludedControls.length === 0) return;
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
