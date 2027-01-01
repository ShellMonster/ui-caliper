import { MAX_TYPOGRAPHY_SAMPLES, typographySampleFromAtom } from '../../typography-roles.js';
import type { VisualAtom } from '../../types/atom.js';
import type { PlatformKind, ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type {
  TypographyCoverage,
  TypographySample,
  TypographySemanticRole,
  TypographyUnit,
} from '../../types/typography.js';
import { evaluateColumnControlHeightInconsistent } from './column-height.js';
import { evaluateHeadingSizeInversion } from './heading-inversion.js';
import { evaluateTextLineBoxCramped } from './line-box.js';
import { evaluatePeerFontSizeDrift } from './peer-drift.js';

export interface AnalyzeTypographyInput {
  readonly retainedAtoms: readonly VisualAtom[];
  readonly typographySamples?: readonly TypographySample[];
  readonly typographyTruncated?: boolean;
  readonly platform: PlatformKind;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly viewportWidth?: number;
  readonly scopeId?: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}

export interface AnalyzeTypographyResult {
  readonly samples: readonly TypographySample[];
  readonly findings: readonly LayoutFinding[];
  readonly coverage: TypographyCoverage;
}

/**
 * Resolves effective typography samples (preferring sidecar `typographySamples`,
 * falling back to `VisualAtom` records carrying measured `fontSizePx`),
 * executes the 3 core L0 typography rules, and produces truthful `TypographyCoverage`.
 */
export function analyzeTypographyRules(input: AnalyzeTypographyInput): AnalyzeTypographyResult {
  const {
    retainedAtoms,
    typographySamples,
    typographyTruncated = false,
    platform,
    unit,
    lang,
    viewportWidth,
    scopeId = 'doc:0',
    probeVerdictsOut,
  } = input;

  let rawSamples: readonly TypographySample[];
  let explicitlyProvided = false;
  if (typographySamples !== undefined) {
    explicitlyProvided = true;
    rawSamples = typographySamples;
  } else {
    const source: TypographySample['source'] =
      platform === 'web'
        ? 'css-computed'
        : platform === 'macos'
          ? 'ax-attributed'
          : 'native-bridge';
    const derived: TypographySample[] = [];
    for (const atom of retainedAtoms) {
      const sample = typographySampleFromAtom(atom, unit, source);
      if (sample) derived.push(sample);
    }
    rawSamples = derived;
  }

  if (rawSamples.length === 0) {
    const columnHeightVerdicts = probeVerdictsOut ? [] : undefined;
    const columnFindings =
      viewportWidth !== undefined && viewportWidth > 0
        ? evaluateColumnControlHeightInconsistent({
            retainedAtoms,
            containerWidth: viewportWidth,
            unit,
            lang,
            scopeId,
            probeVerdictsOut: columnHeightVerdicts,
          })
        : [];
    if (probeVerdictsOut && columnHeightVerdicts?.length) {
      probeVerdictsOut.push(...columnHeightVerdicts);
    }
    return {
      samples: [],
      findings: columnFindings,
      coverage: {
        state: 'not-run',
        disabledReason: explicitlyProvided ? 'no-visible-text' : 'missing-typography-telemetry',
        samplesCollected: 0,
        samplesRetained: 0,
        truncated: typographyTruncated,
        rolesCovered: [],
      },
    };
  }

  const samplesCollected = rawSamples.length;
  const truncated = typographyTruncated || samplesCollected > MAX_TYPOGRAPHY_SAMPLES;
  const samples =
    samplesCollected > MAX_TYPOGRAPHY_SAMPLES
      ? rawSamples.slice(0, MAX_TYPOGRAPHY_SAMPLES)
      : rawSamples;

  const roleSet = new Set<TypographySemanticRole>();
  for (const s of samples) {
    if (s.role !== 'excluded-decorative') roleSet.add(s.role);
  }
  const rolesCovered = [...roleSet].sort();

  const atomById = new Map<string, VisualAtom>();
  for (const atom of retainedAtoms) atomById.set(atom.id, atom);

  const peerVerdicts = probeVerdictsOut ? [] : undefined;
  const inversionVerdicts = probeVerdictsOut ? [] : undefined;
  const crampedVerdicts = probeVerdictsOut ? [] : undefined;
  const columnHeightVerdicts = probeVerdictsOut ? [] : undefined;

  const peerFindings = evaluatePeerFontSizeDrift({
    samples,
    atomById,
    unit,
    lang,
    scopeId,
    probeVerdictsOut: peerVerdicts,
  });
  const inversionFindings = evaluateHeadingSizeInversion({
    samples,
    atomById,
    unit,
    lang,
    scopeId,
    probeVerdictsOut: inversionVerdicts,
  });
  const crampedFindings = evaluateTextLineBoxCramped({
    samples,
    atomById,
    unit,
    lang,
    scopeId,
    probeVerdictsOut: crampedVerdicts,
  });
  const columnFindings =
    viewportWidth !== undefined && viewportWidth > 0
      ? evaluateColumnControlHeightInconsistent({
          retainedAtoms,
          containerWidth: viewportWidth,
          unit,
          lang,
          scopeId,
          probeVerdictsOut: columnHeightVerdicts,
        })
      : [];

  if (probeVerdictsOut) {
    if (peerVerdicts?.length) probeVerdictsOut.push(...peerVerdicts);
    if (inversionVerdicts?.length) probeVerdictsOut.push(...inversionVerdicts);
    if (crampedVerdicts?.length) probeVerdictsOut.push(...crampedVerdicts);
    if (columnHeightVerdicts?.length) probeVerdictsOut.push(...columnHeightVerdicts);
  }

  return {
    samples,
    findings: [...peerFindings, ...inversionFindings, ...crampedFindings, ...columnFindings],
    coverage: {
      state: 'measured',
      samplesCollected,
      samplesRetained: samples.length,
      truncated,
      rolesCovered,
    },
  };
}
