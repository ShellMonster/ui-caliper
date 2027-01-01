import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { TypographySample, TypographyUnit } from '../../types/typography.js';
import {
  pushVerdict,
  sampleToVisualAtom,
  TYPOGRAPHY_FLOAT_EPS,
} from './shared.js';

const MIN_SINGLE_LINE_HEIGHT_RATIO = 1.15;
const MIN_MULTI_LINE_HEIGHT_RATIO = 1.05;

function isBoxedSingleLineControl(s: TypographySample): boolean {
  if (s.role === 'button-solid' || s.role === 'segmented-tab') return true;
  if (
    s.role === 'button-ghost' ||
    s.role === 'field-value' ||
    s.role === 'menu-option' ||
    s.role === 'nav-item'
  ) {
    return s.hasDistinctSurface === true;
  }
  return false;
}

/**
 * Evaluates L0 `text-line-box-cramped`:
 * - Multi-line text: measured `lineHeight < 1.05 * fontSize` (checked even if clipped).
 * - Single-line boxed controls: painted height (`visualRect.height` when present and not
 *   parent-clipped, else `rect.height`) `< 1.15 * fontSize`. Plain unboxed text/table cells
 *   such as `16px/18px` `<td>` are NOT flagged by the single-line control box ratio.
 */
export function evaluateTextLineBoxCramped(params: {
  readonly samples: readonly TypographySample[];
  readonly atomById: ReadonlyMap<string, VisualAtom>;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly scopeId: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}): LayoutFinding[] {
  const { samples, atomById, unit, lang, scopeId, probeVerdictsOut } = params;
  const findings: LayoutFinding[] = [];
  let seq = 0;

  for (const s of samples) {
    if (s.role === 'excluded-decorative' || s.ambiguousMixedStyle || s.isDisabled) continue;
    if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) continue;
    if (!Number.isFinite(s.rect.height) || s.rect.height <= 0) continue;
    if (
      s.visibleRect !== undefined &&
      (!Number.isFinite(s.visibleRect.height) || s.visibleRect.height <= 0)
    ) {
      continue;
    }

    const lineCount = s.lineCount ?? 1;
    // Multi-line leading squeeze is always checked when lineHeight is measured, even if self-clipped.
    if (lineCount >= 2 && s.lineHeight !== undefined && Number.isFinite(s.lineHeight) && s.lineHeight > 0) {
      const minRequired = round2(s.fontSize * MIN_MULTI_LINE_HEIGHT_RATIO);
      if (s.lineHeight < s.fontSize * MIN_MULTI_LINE_HEIGHT_RATIO - TYPOGRAPHY_FLOAT_EPS) {
        const delta = round2(s.lineHeight - minRequired);
        const atom = sampleToVisualAtom(s, atomById);
        seq++;
        findings.push({
          id: `LB-${seq}`,
          rule: 'text-line-box-cramped',
          axis: 'size',
          severity: s.lineHeight < s.fontSize * 0.95 - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: delta,
          crossRegion: false,
          witnessId: s.sampleId,
          message: pickLang(
            lang,
            `多行文本行高过紧：${s.label} 字号 ${s.fontSize}${unit}，行高 ${s.lineHeight}${unit}（建议 ≥ ${minRequired}${unit}）`,
            `Cramped multi-line line-height: "${s.label}" font-size ${s.fontSize}${unit} with line-height ${s.lineHeight}${unit} (expected >= ${minRequired}${unit})`,
          ),
          evidence: { measurement: 'geometry', limitations: [] },
          typographyMetrics: {
            measuredFontSize: s.fontSize,
            measuredHeightOrLineHeight: s.lineHeight,
            expectedMinHeightOrLineHeight: minRequired,
            role: s.role,
            sampleId: s.sampleId,
            unit,
          },
        });
        pushVerdict(probeVerdictsOut, s, scopeId, 'text-line-box-cramped', 'failed', 'multiline-cramped');
      } else {
        pushVerdict(probeVerdictsOut, s, scopeId, 'text-line-box-cramped', 'passed', 'line-height-ok');
      }
      continue;
    }

    if (lineCount === 1 && isBoxedSingleLineControl(s)) {
      const paintRect = s.visualRect && s.visualRect.height > 0 ? s.visualRect : s.rect;
      if (!Number.isFinite(paintRect.height) || paintRect.height <= 0) continue;
      // Skip only when a parent scroll/viewport container actually clipped the painted box.
      const isParentClipped =
        s.visibleRect !== undefined &&
        (s.visibleRect.top > paintRect.top + 1 || s.visibleRect.bottom < paintRect.bottom - 1);
      if (isParentClipped) continue;

      const paintHeight = paintRect.height;
      const minRequired = round2(s.fontSize * MIN_SINGLE_LINE_HEIGHT_RATIO);
      if (paintHeight < s.fontSize * MIN_SINGLE_LINE_HEIGHT_RATIO - TYPOGRAPHY_FLOAT_EPS) {
        const delta = round2(paintHeight - minRequired);
        const atom = sampleToVisualAtom(s, atomById);
        seq++;
        findings.push({
          id: `LB-${seq}`,
          rule: 'text-line-box-cramped',
          axis: 'size',
          severity: paintHeight < s.fontSize - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: delta,
          crossRegion: false,
          witnessId: s.sampleId,
          message: pickLang(
            lang,
            `单行控件高度过紧：${s.label} 字号 ${s.fontSize}${unit}，绘制高 ${round2(paintHeight)}${unit}（建议 ≥ ${minRequired}${unit}）`,
            `Cramped single-line control height: "${s.label}" font-size ${s.fontSize}${unit} in ${round2(paintHeight)}${unit} box (expected >= ${minRequired}${unit})`,
          ),
          evidence: { measurement: 'geometry', limitations: [] },
          typographyMetrics: {
            measuredFontSize: s.fontSize,
            measuredHeightOrLineHeight: round2(paintHeight),
            expectedMinHeightOrLineHeight: minRequired,
            role: s.role,
            sampleId: s.sampleId,
            unit,
          },
        });
        pushVerdict(probeVerdictsOut, s, scopeId, 'text-line-box-cramped', 'failed', 'box-height-cramped');
      } else {
        pushVerdict(probeVerdictsOut, s, scopeId, 'text-line-box-cramped', 'passed', 'box-height-ok');
      }
    }
  }

  return findings;
}
