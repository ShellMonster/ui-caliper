import {
  MAX_TYPOGRAPHY_SAMPLES,
  promoteSoleMainH2PageTitle,
  readOwnDataPropOrThrow,
  sanitizeTypographySamples,
  typographySampleFromAtom,
} from '../../typography-roles.js';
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
  readonly viewportHeight?: number;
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
    platform,
    unit,
    lang,
    viewportWidth,
    viewportHeight,
    scopeId = 'doc:0',
    probeVerdictsOut,
  } = input;
  const rawTypographySamples = readOwnDataPropOrThrow<readonly TypographySample[] | undefined>(
    input,
    'typographySamples',
    'input.typographySamples',
  );
  const rawTypographyTruncated = readOwnDataPropOrThrow<boolean | undefined>(
    input,
    'typographyTruncated',
    'input.typographyTruncated',
  );
  const typographyTruncated = rawTypographyTruncated ?? false;

  let samples: readonly TypographySample[];
  let samplesCollected: number;
  let truncated: boolean;
  let explicitlyProvided = false;
  if (rawTypographySamples !== undefined) {
    explicitlyProvided = true;
    const sanitized = sanitizeTypographySamples(
      rawTypographySamples,
      'typographySamples',
      MAX_TYPOGRAPHY_SAMPLES,
    );
    samples = sanitized.samples;
    samplesCollected = sanitized.samplesCollected;
    truncated = typographyTruncated || sanitized.truncated;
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
    promoteSoleMainH2PageTitle(derived, viewportHeight);
    samplesCollected = derived.length;
    truncated = typographyTruncated || samplesCollected > MAX_TYPOGRAPHY_SAMPLES;
    samples =
      samplesCollected > MAX_TYPOGRAPHY_SAMPLES
        ? derived.slice(0, MAX_TYPOGRAPHY_SAMPLES)
        : derived;
  }

  if (samplesCollected === 0) {
    const columnHeightVerdicts = probeVerdictsOut ? [] : undefined;
    const columnFindings =
      viewportWidth !== undefined && viewportWidth > 0
        ? evaluateColumnControlHeightInconsistent({
            retainedAtoms,
            containerWidth: viewportWidth,
            viewportHeight,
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
          viewportHeight,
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
