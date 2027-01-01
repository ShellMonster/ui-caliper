import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { TypographySample, TypographySemanticRole, TypographyUnit } from '../../types/typography.js';
import {
  pushVerdict,
  sampleToVisualAtom,
  TYPOGRAPHY_FLOAT_EPS,
} from './shared.js';

const MIN_SINGLE_LINE_HEIGHT_RATIO = 1.15;
const MIN_MULTI_LINE_HEIGHT_RATIO = 1.05;
const MIN_MULTI_LINE_NET_GAP = 0.5;
const DISPLAY_FONT_SIZE_THRESHOLD = 24;
const MIN_DISPLAY_MULTI_LINE_HEIGHT_RATIO = 0.90;
const MIN_DISPLAY_MULTI_LINE_NET_GAP = 1.0;
const TINY_INDICATOR_MAX_SIZE = 16;
const TINY_INDICATOR_MAX_ASPECT = 1.5;
const TINY_INDICATOR_DOT_TEXT_RE = /^[0-9•·○●]$/;

const DISPLAY_HEADING_ROLES: ReadonlySet<TypographySemanticRole> = new Set([
  'page-title',
  'dialog-title',
  'section-heading',
  'card-title',
]);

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

function isTinyIndicatorControl(s: TypographySample, atom: VisualAtom | undefined): boolean {
  const r =
    s.visualRect && s.visualRect.width > 0 && s.visualRect.height > 0 ? s.visualRect : s.rect;
  if (!Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width <= 0 || r.height <= 0) {
    return false;
  }
  if (
    r.width > TINY_INDICATOR_MAX_SIZE + TYPOGRAPHY_FLOAT_EPS ||
    r.height > TINY_INDICATOR_MAX_SIZE + TYPOGRAPHY_FLOAT_EPS
  ) {
    return false;
  }
  const trimmed = s.label.trim();
  if (trimmed.length > 1) return false;
  const minDim = Math.min(r.width, r.height);
  const maxDim = Math.max(r.width, r.height);
  if (maxDim / minDim > TINY_INDICATOR_MAX_ASPECT + TYPOGRAPHY_FLOAT_EPS) {
    return false;
  }
  if (atom) {
    return (
      atom.isCircularControl === true ||
      (atom.borderRadiusPx !== undefined &&
        atom.borderRadiusPx >= minDim * 0.45 - TYPOGRAPHY_FLOAT_EPS)
    );
  }
  return trimmed.length === 0 || TINY_INDICATOR_DOT_TEXT_RE.test(trimmed);
}

/**
 * Evaluates L0 `text-line-box-cramped`:
 * - Multi-line text:
 *   - Display headings (`fontSize >= 24u`): only flags severe overlap (`lineHeight < 0.90 * fontSize`
 *     with net deficit `>= 1.0u`), allowing modern `leading-none` (0.95x–1.05x) display titles.
 *   - Regular text (`fontSize < 24u`): `lineHeight < 1.05 * fontSize` with net deficit `>= 0.5u`
 *     to suppress sub-pixel rounding jitter (e.g. `44px vs 44.1px`).
 * - Single-line boxed controls: painted height (`visualRect.height` when present and not
 *   parent-clipped, else `rect.height`) `< 1.15 * fontSize`, skipping tiny indicator dots
 *   (`<= 16x16` roughly square or circular). Plain unboxed text/table cells are NOT flagged.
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
    const matchedAtom = s.atomId ? atomById.get(s.atomId) : undefined;
    if (isTinyIndicatorControl(s, matchedAtom)) continue;

    const lineCount = s.lineCount ?? 1;
    // Multi-line leading squeeze is always checked when lineHeight is measured, even if self-clipped.
    if (lineCount >= 2 && s.lineHeight !== undefined && Number.isFinite(s.lineHeight) && s.lineHeight > 0) {
      const isDisplayHeading =
        DISPLAY_HEADING_ROLES.has(s.role) &&
        s.fontSize >= DISPLAY_FONT_SIZE_THRESHOLD - TYPOGRAPHY_FLOAT_EPS;
      const requiredRatio = isDisplayHeading
        ? MIN_DISPLAY_MULTI_LINE_HEIGHT_RATIO
        : MIN_MULTI_LINE_HEIGHT_RATIO;
      const minNetGap = isDisplayHeading
        ? MIN_DISPLAY_MULTI_LINE_NET_GAP
        : MIN_MULTI_LINE_NET_GAP;
      const rawRequired = s.fontSize * requiredRatio;
      const minRequired = round2(rawRequired);
      const netDeficit = rawRequired - s.lineHeight;
      if (
        s.lineHeight < rawRequired - TYPOGRAPHY_FLOAT_EPS &&
        netDeficit >= minNetGap - TYPOGRAPHY_FLOAT_EPS
      ) {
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
