import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import { encodeTypographyScopeKey, isEyebrowHeadingCandidate } from '../../typography-roles.js';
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
const MAX_DISPLAY_EYEBROW_GAP = 24;
const MIN_DISPLAY_BELOW_FONT_SIZE = 32;
const MIN_DISPLAY_EYEBROW_RATIO = 2.0;
const MAX_HEADING_CHECKS_PER_HI = 24;
const MAX_HEADING_TOTAL_CHECKS = 4096;
const MIN_HORIZONTAL_OVERLAP_RATIO = 0.25;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareHeadingSampleOrder(a: TypographySample, b: TypographySample): number {
  return (
    a.rect.top - b.rect.top ||
    a.rect.left - b.rect.left ||
    a.rect.bottom - b.rect.bottom ||
    a.rect.right - b.rect.right ||
    (a.headingLevel ?? 0) - (b.headingLevel ?? 0) ||
    a.fontSize - b.fontSize ||
    compareStrings(a.atomId ?? '', b.atomId ?? '') ||
    compareStrings(a.sampleId, b.sampleId) ||
    compareStrings(a.selector, b.selector) ||
    compareStrings(a.label, b.label)
  );
}

function findFirstIndexWithTopGe(sorted: readonly TypographySample[], minTop: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid].rect.top < minTop) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Evaluates L0 `heading-size-inversion` strictly within the same direct card or compact
 * parent container and overlay layer. Partitions by heading level with binary search so
 * same-level headings incur 0 comparisons (O(N log N) overall). If a heading hits the
 * per-heading or total check budget before leaving the 160u vertical window, emits
 * `unverified` (never `passed`) so diff cannot falsely report `resolved`.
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
    const key = encodeTypographyScopeKey(s);
    const list = byContainer.get(key);
    if (list) list.push(s);
    else byContainer.set(key, [s]);
  }

  let seq = 0;
  let totalChecks = 0;
  const emittedSubjectIds = new Set<string>();
  const okAnchors = new Map<string, TypographySample>();
  for (const key of [...byContainer.keys()].sort()) {
    const allHeadings = byContainer
      .get(key)!
      .sort(compareHeadingSampleOrder);
    if (allHeadings.length < 2) continue;

    // Partition by heading level (index 1..6) so same/higher ranks are never scanned.
    const byLevel: TypographySample[][] = [[], [], [], [], [], [], []];
    for (const h of allHeadings) {
      byLevel[h.headingLevel!].push(h);
    }

    for (const hi of allHeadings) {
      const hiRank = hi.headingLevel!;
      if (hiRank >= 6) continue;

      let checkedForHi = 0;
      let emittedForHi = false;
      let sawOkForHi = false;
      let truncatedForHi = false;
      const minLoTop = hi.rect.bottom - 4;

      for (let loRank = hiRank + 1; loRank <= 6 && !emittedForHi; loRank++) {
        const lowerList = byLevel[loRank];
        if (lowerList.length === 0) continue;
        const startIdx = findFirstIndexWithTopGe(lowerList, minLoTop);

        for (let j = startIdx; j < lowerList.length; j++) {
          const lo = lowerList[j];
          const verticalGap = lo.rect.top - hi.rect.bottom;
          if (verticalGap > MAX_VERTICAL_GAP) break;

          if (checkedForHi >= MAX_HEADING_CHECKS_PER_HI || totalChecks >= MAX_HEADING_TOTAL_CHECKS) {
            truncatedForHi = true;
            break;
          }
          checkedForHi++;
          totalChecks++;

          const overlapX = Math.min(hi.rect.right, lo.rect.right) - Math.max(hi.rect.left, lo.rect.left);
          const minW = Math.min(hi.rect.width, lo.rect.width);
          if (minW <= 0 || overlapX < minW * MIN_HORIZONTAL_OVERLAP_RATIO) continue;

          const diff = round2(lo.fontSize - hi.fontSize);
          const ratio = lo.fontSize / hi.fontSize;
          if (
            diff < MIN_INVERSION_DELTA - TYPOGRAPHY_FLOAT_EPS ||
            ratio < MIN_INVERSION_RATIO - TYPOGRAPHY_FLOAT_EPS
          ) {
            sawOkForHi = true;
            if (!okAnchors.has(lo.sampleId)) okAnchors.set(lo.sampleId, lo);
            continue;
          }

          const trimmedHiLabel = hi.label.trim();
          const isShortSingleLineKicker =
            hi.lineCount === 1 && trimmedHiLabel.length > 0 && trimmedHiLabel.length <= 24;
          const isDisplayEyebrow =
            isShortSingleLineKicker &&
            verticalGap >= -4 &&
            verticalGap <= MAX_DISPLAY_EYEBROW_GAP &&
            lo.fontSize >= MIN_DISPLAY_BELOW_FONT_SIZE - TYPOGRAPHY_FLOAT_EPS &&
            ratio >= MIN_DISPLAY_EYEBROW_RATIO - TYPOGRAPHY_FLOAT_EPS;
          const isEyebrow =
            isDisplayEyebrow ||
            (verticalGap <= MAX_EYEBROW_GAP &&
              isShortSingleLineKicker &&
              (hi.isEyebrowCandidate === true ||
                isEyebrowHeadingCandidate({
                  text: hi.label,
                  lineCount: hi.lineCount,
                  fontWeight: hi.fontWeight,
                  textColorRgb: hi.textColorRgb,
                  belowTextColorRgb: lo.textColorRgb,
                  verticalGap,
                })));
          if (isEyebrow) {
            sawOkForHi = true;
            if (!okAnchors.has(lo.sampleId)) okAnchors.set(lo.sampleId, lo);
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
              `同容器标题字号倒挂：h${hiRank}（${hi.label}，${hi.fontSize}${unit}）小于紧邻下级 h${loRank}（${lo.label}，${lo.fontSize}${unit}）`,
              `Heading size inversion: h${hiRank} ("${hi.label}", ${hi.fontSize}${unit}) is smaller than adjacent lower-rank h${loRank} ("${lo.label}", ${lo.fontSize}${unit})`,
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
          emittedSubjectIds.add(hi.sampleId);
          emittedForHi = true;
          break;
        }
        if (truncatedForHi) break;
      }

      if (!emittedForHi) {
        if (truncatedForHi) {
          pushVerdict(probeVerdictsOut, hi, scopeId, 'heading-size-inversion', 'unverified', 'heading-budget-exhausted');
          emittedSubjectIds.add(hi.sampleId);
        } else if (sawOkForHi) {
          pushVerdict(probeVerdictsOut, hi, scopeId, 'heading-size-inversion', 'passed', 'hierarchy-ok');
          emittedSubjectIds.add(hi.sampleId);
        }
      }
    }
  }

  // Emit deduplicated anchor presence verdicts for lower-rank headings verified in non-inverted pairs
  // so diff can distinguish a genuine fix from deleting/replacing the lower heading (`#details -> #other`).
  if (probeVerdictsOut) {
    for (const [sampleId, lo] of okAnchors) {
      if (emittedSubjectIds.has(sampleId)) continue;
      pushVerdict(probeVerdictsOut, lo, scopeId, 'heading-size-inversion', 'passed', 'hierarchy-anchor-ok');
    }
  }

  return findings;
}
