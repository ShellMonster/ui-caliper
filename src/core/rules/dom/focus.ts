import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import { makeSyntheticAtom, type DomCandidate } from './page.js';

const RECOMMENDED_FOCUS_CLEARANCE = 3;

export function collectClippedFocusForControl(
  atom: VisualAtom,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  // Static geometry can establish clearance, but not where the focus indicator is painted.
  if ((atom.subKind !== 'button' && atom.subKind !== 'field') || !atom.clippedFocusEdge) {
    return;
  }
  const edge = atom.clippedFocusEdge;
  const edgeZh =
    edge === 'top' ? '顶部' : edge === 'bottom' ? '底部' : edge === 'left' ? '左侧' : '右侧';
  const container = atom.clippedFocusContainerRect;
  let clearance: number | undefined;
  if (container && Number.isFinite(container[edge]) && Number.isFinite(atom.rect[edge])) {
    const inset =
      edge === 'left' || edge === 'top'
        ? atom.rect[edge] - container[edge]
        : container[edge] - atom.rect[edge];
    clearance = round2(inset);
  }
  const anchor =
    container && clearance !== undefined
      ? makeSyntheticAtom(
          `${atom.id}-clip-anc`,
          'container',
          'clipping ancestor',
          `${atom.selector}:parent`,
          container,
        )
      : atom;
  const gap =
    clearance === undefined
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
