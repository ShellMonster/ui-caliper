import { median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import {
  buildTypographyPeerKey,
  isCjkUppercaseOpticalCompensation,
  isStrongBindPairRole,
} from '../../typography-roles.js';
import type { VisualAtom } from '../../types/atom.js';
import type { ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { TypographySample, TypographySemanticRole, TypographyUnit } from '../../types/typography.js';
import {
  formatSigned,
  pushVerdict,
  sampleToVisualAtom,
  TYPOGRAPHY_FLOAT_EPS,
  TYPOGRAPHY_SUBPIXEL_EPS,
} from './shared.js';

const MIN_MICRO_DRIFT = 0.75;
const MAX_MICRO_DRIFT = 4.0;
const MAX_STRONG_SINGLE_OUTLIER_DRIFT = 6.0;
const MIN_MICRO_RATIO = 1.05;
const MAX_MICRO_RATIO = 1.35;
const MIN_SELECTED_ENLARGE_RATIO = 1.12;
const PAIR_MAX_DRIFT = 2.0;
const PAIR_MAX_RATIO = 1.2;
const ERROR_DRIFT_THRESHOLD = 2.0;

/**
 * Unstructured fallback text roles (`caption-meta` and `body-prose`) legitimately carry
 * intentional font-size hierarchies within the same container (lead paragraphs, badges,
 * metadata, KPIs, dates). They remain covered by L1 readability, L2 `typographyRoles`,
 * and L3 `type-scale-sprawl`, while L0 `peer-font-size-drift` focuses strictly on
 * high-certainty structured peer roles.
 */
const L0_PEER_DRIFT_EXCLUDED_ROLES: ReadonlySet<TypographySemanticRole> = new Set([
  'excluded-decorative',
  'caption-meta',
  'body-prose',
]);

function compareSampleOrder(a: TypographySample, b: TypographySample): number {
  return (
    a.rect.top - b.rect.top ||
    a.rect.left - b.rect.left ||
    (a.sampleId < b.sampleId ? -1 : a.sampleId > b.sampleId ? 1 : 0)
  );
}

/**
 * Evaluates L0 `peer-font-size-drift` across same-container, same-overlay, same-role,
 * same-surface-parity groups with consensus voting, unique active enlargement exemption,
 * and CJK/uppercase-ASCII optical compensation exemption.
 */
export function evaluatePeerFontSizeDrift(params: {
  readonly samples: readonly TypographySample[];
  readonly atomById: ReadonlyMap<string, VisualAtom>;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly scopeId: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}): LayoutFinding[] {
  const { samples, atomById, unit, lang, scopeId, probeVerdictsOut } = params;
  const findings: LayoutFinding[] = [];
  const groups = new Map<string, TypographySample[]>();

  for (const s of samples) {
    if (L0_PEER_DRIFT_EXCLUDED_ROLES.has(s.role)) continue;
    if (s.ambiguousMixedStyle || s.isDisabled) continue;
    if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) continue;
    if (!s.groupContainerId) continue;
    // Separate placeholder fields from real-value fields; separate list slots.
    const placeholderTag = s.role === 'field-value' ? (s.isPlaceholder ? '|ph' : '|val') : '';
    const slotTag = s.role === 'list-primary' ? `|slot:${s.slotIndex ?? 0}` : '';
    const key = `${buildTypographyPeerKey(s)}${placeholderTag}${slotTag}`;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }

  let seq = 0;
  for (const key of [...groups.keys()].sort()) {
    const members = groups.get(key)!.sort(compareSampleOrder);
    const n = members.length;
    if (n < 2) continue;

    // Strong-bind pair group (N === 2)
    if (n === 2) {
      const [a, b] = members;
      if (!isStrongBindPairRole(a.role)) continue;
      const diff = round2(Math.abs(a.fontSize - b.fontSize));
      const minF = Math.min(a.fontSize, b.fontSize);
      const maxF = Math.max(a.fontSize, b.fontSize);
      const ratio = maxF / minF;
      if (diff <= TYPOGRAPHY_SUBPIXEL_EPS + TYPOGRAPHY_FLOAT_EPS) {
        pushVerdict(probeVerdictsOut, a, scopeId, 'peer-font-size-drift', 'passed', 'pair-match');
        pushVerdict(probeVerdictsOut, b, scopeId, 'peer-font-size-drift', 'passed', 'pair-match');
        continue;
      }
      if (isCjkUppercaseOpticalCompensation(a, b)) {
        pushVerdict(probeVerdictsOut, a, scopeId, 'peer-font-size-drift', 'passed', 'cjk-optical-comp');
        pushVerdict(probeVerdictsOut, b, scopeId, 'peer-font-size-drift', 'passed', 'cjk-optical-comp');
        continue;
      }
      const uniqueSelectedLarger =
        a.isSelected !== b.isSelected &&
        ((a.isSelected && a.fontSize > b.fontSize) || (b.isSelected && b.fontSize > a.fontSize)) &&
        ratio >= MIN_SELECTED_ENLARGE_RATIO - TYPOGRAPHY_FLOAT_EPS;
      if (uniqueSelectedLarger) {
        pushVerdict(probeVerdictsOut, a, scopeId, 'peer-font-size-drift', 'passed', 'active-enlarged');
        pushVerdict(probeVerdictsOut, b, scopeId, 'peer-font-size-drift', 'passed', 'active-enlarged');
        continue;
      }
      // Pure micro-drift window for N === 2: intentional jump (>= 2.5u and ratio >= 1.20) passes.
      if (
        diff >= MIN_MICRO_DRIFT - TYPOGRAPHY_FLOAT_EPS &&
        diff <= PAIR_MAX_DRIFT + TYPOGRAPHY_FLOAT_EPS &&
        ratio < PAIR_MAX_RATIO
      ) {
        const subjectSample = a.fontSize < b.fontSize ? a : b;
        const anchorSample = subjectSample === a ? b : a;
        const signedDelta = round2(subjectSample.fontSize - anchorSample.fontSize);
        const severity = diff >= ERROR_DRIFT_THRESHOLD - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn';
        seq++;
        findings.push({
          id: `TY-${seq}`,
          rule: 'peer-font-size-drift',
          axis: 'size',
          severity,
          subject: sampleToVisualAtom(subjectSample, atomById),
          anchor: sampleToVisualAtom(anchorSample, atomById),
          deltaPx: signedDelta,
          crossRegion: false,
          witnessId: subjectSample.sampleId,
          message: pickLang(
            lang,
            `同组 ${subjectSample.role} 字号不一致：${subjectSample.label} 为 ${subjectSample.fontSize}${unit}，对照项 ${anchorSample.label} 为 ${anchorSample.fontSize}${unit}（${formatSigned(signedDelta)}${unit}）`,
            `Peer ${subjectSample.role} font-size drift: "${subjectSample.label}" is ${subjectSample.fontSize}${unit} vs "${anchorSample.label}" ${anchorSample.fontSize}${unit} (${formatSigned(signedDelta)}${unit})`,
          ),
          evidence: { measurement: 'geometry', limitations: [] },
          typographyMetrics: {
            measuredFontSize: subjectSample.fontSize,
            expectedFontSize: anchorSample.fontSize,
            role: subjectSample.role,
            sampleId: subjectSample.sampleId,
            unit,
          },
        });
        pushVerdict(probeVerdictsOut, subjectSample, scopeId, 'peer-font-size-drift', 'failed', 'pair-drift');
        pushVerdict(probeVerdictsOut, anchorSample, scopeId, 'peer-font-size-drift', 'passed', 'pair-anchor');
      } else {
        pushVerdict(probeVerdictsOut, a, scopeId, 'peer-font-size-drift', 'passed', 'outside-micro-window');
        pushVerdict(probeVerdictsOut, b, scopeId, 'peer-font-size-drift', 'passed', 'outside-micro-window');
      }
      continue;
    }

    // Multi-member consensus group (N >= 3)
    const medF = round2(median(members.map((m) => m.fontSize)));
    if (medF <= 0) continue;
    const consensusMembers = members.filter(
      (m) => Math.abs(m.fontSize - medF) <= TYPOGRAPHY_SUBPIXEL_EPS + TYPOGRAPHY_FLOAT_EPS,
    );
    const c = consensusMembers.length;
    const outlierCount = n - c;
    const maxAllowedOutliers = Math.max(1, Math.floor(0.2 * n));
    const minConsensusMet = n === 3 ? c >= 2 : c / n >= 0.75 - TYPOGRAPHY_FLOAT_EPS;
    if (!minConsensusMet || outlierCount > maxAllowedOutliers) {
      continue;
    }
    if (outlierCount === 0) {
      for (const m of members) {
        pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'passed', 'consensus');
      }
      continue;
    }

    const anchorSample = consensusMembers[0];
    const selectedCount = members.filter((m) => m.isSelected === true).length;
    const isStrongSingleOutlier = n >= 4 && c === n - 1;

    for (const m of members) {
      const rawDelta = round2(m.fontSize - medF);
      const absDelta = Math.abs(rawDelta);
      if (absDelta <= TYPOGRAPHY_SUBPIXEL_EPS + TYPOGRAPHY_FLOAT_EPS) {
        pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'passed', 'consensus');
        continue;
      }

      const ratio = Math.max(m.fontSize, medF) / Math.min(m.fontSize, medF);
      const inMicroWindow =
        absDelta >= MIN_MICRO_DRIFT - TYPOGRAPHY_FLOAT_EPS &&
        absDelta <= MAX_MICRO_DRIFT + TYPOGRAPHY_FLOAT_EPS &&
        ratio >= MIN_MICRO_RATIO - TYPOGRAPHY_FLOAT_EPS &&
        ratio <= MAX_MICRO_RATIO + TYPOGRAPHY_FLOAT_EPS;
      const inStrongSingleWindow =
        isStrongSingleOutlier &&
        absDelta >= MIN_MICRO_DRIFT - TYPOGRAPHY_FLOAT_EPS &&
        absDelta <= MAX_STRONG_SINGLE_OUTLIER_DRIFT + TYPOGRAPHY_FLOAT_EPS;

      if (!inMicroWindow && !inStrongSingleWindow) {
        pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'passed', 'outside-drift-window');
        continue;
      }

      // Unique selected enlarged exemption (NEVER exempts smaller outliers like 11.5pt < 13.5pt!)
      if (
        selectedCount === 1 &&
        m.isSelected === true &&
        rawDelta > 0 &&
        ratio >= MIN_SELECTED_ENLARGE_RATIO - TYPOGRAPHY_FLOAT_EPS
      ) {
        pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'passed', 'active-enlarged');
        continue;
      }

      // CJK vs pure uppercase ASCII optical compensation exemption
      if (isCjkUppercaseOpticalCompensation(m, anchorSample)) {
        pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'passed', 'cjk-optical-comp');
        continue;
      }

      const severity = absDelta >= ERROR_DRIFT_THRESHOLD - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn';
      seq++;
      findings.push({
        id: `TY-${seq}`,
        rule: 'peer-font-size-drift',
        axis: 'size',
        severity,
        subject: sampleToVisualAtom(m, atomById),
        anchor: sampleToVisualAtom(anchorSample, atomById),
        deltaPx: rawDelta,
        crossRegion: false,
        witnessId: m.sampleId,
        message: pickLang(
          lang,
          `同组 ${m.role} 字号偏离共识（${c}/${n} 项为 ${medF}${unit}）：${m.label} 实测 ${m.fontSize}${unit}（${formatSigned(rawDelta)}${unit}）`,
          `Peer ${m.role} font-size drift (${c}/${n} peers at ${medF}${unit}): "${m.label}" is ${m.fontSize}${unit} (${formatSigned(rawDelta)}${unit})`,
        ),
        evidence: { measurement: 'geometry', limitations: [] },
        typographyMetrics: {
          measuredFontSize: m.fontSize,
          expectedFontSize: medF,
          role: m.role,
          sampleId: m.sampleId,
          unit,
        },
      });
      pushVerdict(probeVerdictsOut, m, scopeId, 'peer-font-size-drift', 'failed', 'consensus-drift');
    }
  }

  return findings;
}
