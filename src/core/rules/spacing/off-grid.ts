import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { SpacingEvalSession } from './context.js';

/**
 * Rule 11: `spacing-off-grid` (Optional strict spacing rhythm check)
 */
export function checkSpacingOffGrid(session: SpacingEvalSession): void {
  const { gridStepPx, lang, unit } = session;
  if (gridStepPx === undefined) return;

  for (const item of session.getRecordedGridItems()) {
    const nearest = round2(Math.round(item.value / gridStepPx) * gridStepPx);
    const delta = round2(item.value - nearest);
    if (Math.abs(delta) > 1) {
      session.pushFinding(
        'spacing-off-grid',
        'spacing',
        'warn',
        item.subject,
        item.anchor,
        delta,
        pickLang(
          lang,
          `间距偏离 ${gridStepPx}${unit} 网格节奏：${item.desc} 实测 ${item.value}${unit}，最近合法网格值 ${nearest}${unit}（偏离 ${delta > 0 ? `+${delta}` : delta}${unit}）`,
          `Spacing off ${gridStepPx}${unit} grid: ${item.kind}(${item.direction}) measured ${item.value}${unit} vs nearest grid step ${nearest}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
        ),
        {
          kind: item.kind,
          direction: item.direction,
          measuredPx: item.value,
          expectedPx: nearest,
          highlightRect: item.highlightRect,
          unit,
        },
        `grid-${item.kind}-${item.direction}`,
      );
    }
  }
}
