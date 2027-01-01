import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import { isEyebrowHeadingCandidate } from '../../typography-roles.js';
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

const MIN_INVERSION_DELTA = 2.0;
const MIN_INVERSION_RATIO = 1.12;
const MAX_VERTICAL_GAP = 160;
const MAX_EYEBROW_GAP = 16;
const MAX_HEADING_LOOKAHEAD = 8;
const MIN_HORIZONTAL_OVERLAP_RATIO = 0.25;

/**
 * Evaluates L0 `heading-size-inversion` strictly within the same direct card or compact
 * parent container and overlay layer, with bounded local lookahead (O(N log N)) and
 * deterministic Eyebrow/Kicker exemption requiring gap <= 16u.
 */
export function evaluateHeadingSizeInversion(params: {
  readonly samples: readonly TypographySample[];
  readonly atomById: ReadonlyMap<string, VisualAtom>;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly scopeId: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}): LayoutFinding[] {
  const { samples, atomById, unit, lang, scopeId, probeVerdictsOut } = params;
  const findings: LayoutFinding[] = [];
  const byContainer = new Map<string, TypographySample[]>();

  for (const s of samples) {
    if (s.role === 'excluded-decorative' || s.ambiguousMixedStyle || s.isDisabled) continue;
    if (s.headingLevel === undefined) continue;
    if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) continue;
    if (!s.groupContainerId) continue;
    const key = `${s.regionId ?? 'main'}|${s.fixedOverlayGroupId ?? ''}|${s.groupContainerId}`;
    const list = byContainer.get(key);
    if (list) list.push(s);
    else byContainer.set(key, [s]);
  }

  let seq = 0;
  for (const key of [...byContainer.keys()].sort()) {
    const headings = byContainer
      .get(key)!
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    if (headings.length < 2) continue;

    for (let i = 0; i < headings.length; i++) {
      const hi = headings[i];
      let checked = 0;
      let emittedForHi = false;
      let sawOkForHi = false;
      for (let j = i + 1; j < headings.length && checked < MAX_HEADING_LOOKAHEAD; j++) {
        const lo = headings[j];
        const verticalGap = lo.rect.top - hi.rect.bottom;
        if (verticalGap > MAX_VERTICAL_GAP) break;
        if (verticalGap < -4) continue;
        if (hi.headingLevel! >= lo.headingLevel!) continue;

        const overlapX = Math.min(hi.rect.right, lo.rect.right) - Math.max(hi.rect.left, lo.rect.left);
        const minW = Math.min(hi.rect.width, lo.rect.width);
        if (minW <= 0 || overlapX < minW * MIN_HORIZONTAL_OVERLAP_RATIO) continue;

        checked++;
        const diff = round2(lo.fontSize - hi.fontSize);
        const ratio = lo.fontSize / hi.fontSize;
        if (
          diff < MIN_INVERSION_DELTA - TYPOGRAPHY_FLOAT_EPS ||
          ratio < MIN_INVERSION_RATIO - TYPOGRAPHY_FLOAT_EPS
        ) {
          sawOkForHi = true;
          continue;
        }

        const isEyebrow =
          verticalGap <= MAX_EYEBROW_GAP &&
          (hi.lineCount ?? 1) === 1 &&
          hi.label.trim().length <= 24 &&
          (hi.isEyebrowCandidate === true ||
            isEyebrowHeadingCandidate({
              text: hi.label,
              lineCount: hi.lineCount,
              fontWeight: hi.fontWeight,
              textColorRgb: hi.textColorRgb,
              belowTextColorRgb: lo.textColorRgb,
              verticalGap,
            }));
        if (isEyebrow) {
          sawOkForHi = true;
          continue;
        }

        seq++;
        findings.push({
          id: `HI-${seq}`,
          rule: 'heading-size-inversion',
          axis: 'size',
          severity: diff >= 4 - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn',
          subject: sampleToVisualAtom(hi, atomById),
          anchor: sampleToVisualAtom(lo, atomById),
          deltaPx: round2(hi.fontSize - lo.fontSize),
          crossRegion: false,
          witnessId: hi.sampleId,
          message: pickLang(
            lang,
            `同容器标题字号倒挂：h${hi.headingLevel}（${hi.label}，${hi.fontSize}${unit}）小于紧邻下级 h${lo.headingLevel}（${lo.label}，${lo.fontSize}${unit}）`,
            `Heading size inversion: h${hi.headingLevel} ("${hi.label}", ${hi.fontSize}${unit}) is smaller than adjacent lower-rank h${lo.headingLevel} ("${lo.label}", ${lo.fontSize}${unit})`,
          ),
          evidence: { measurement: 'geometry', limitations: [] },
          typographyMetrics: {
            measuredFontSize: hi.fontSize,
            expectedFontSize: lo.fontSize,
            role: hi.role,
            sampleId: hi.sampleId,
            unit,
          },
        });
        pushVerdict(probeVerdictsOut, hi, scopeId, 'heading-size-inversion', 'failed', 'size-inverted');
        emittedForHi = true;
        break;
      }
      if (!emittedForHi && sawOkForHi) {
        pushVerdict(probeVerdictsOut, hi, scopeId, 'heading-size-inversion', 'passed', 'hierarchy-ok');
      }
    }
  }

  return findings;
}
