import { isOpticalControlCandidate } from '../evidence/eligibility.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import {
  evaluateCardSurfaceBoundaries,
  FLAG_ELIGIBLE,
  FLAG_EVALUABLE,
  FLAG_EVALUATED,
} from './card-surface.js';
import { reportedContrastRatio } from './contrast-wcag.js';
import { validateIconTextHint } from './icon-contact.js';
import { measurePillOpticalDetails } from './measure-pill.js';
import { evaluatePeerOpticalFindings } from './peers.js';
import {
  normalizePillOpticalOptions,
  type PillOpticalExecutionStats,
  type PillOpticalMeasurement,
  type PillOpticalOptions,
  type PillOpticalResult,
} from './primitives.js';
import { evaluateSinglePillFindings } from './single.js';

export type {
  PillOpticalExecutionStats,
  PillOpticalMeasurement,
  PillOpticalOptions,
  PillOpticalResult,
};

/**
 * Pure platform-agnostic optical centering, icon-text alignment, input field text drift,
 * and pixel-level text clipping/overflow analyzer for pills, chips, buttons, and input fields.
 */
export function analyzePillOpticalAlignment(
  atoms: readonly VisualAtom[],
  screenshot: PixelImage,
  scaleFactor = 1,
  unit: CoordUnit = 'px',
  userOptions: PillOpticalOptions = {},
): PillOpticalResult {
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    scaleFactor > 10
  ) {
    throw new RangeError(
      `scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`,
    );
  }

  const opts = normalizePillOpticalOptions(userOptions);
  const atomFlags = new Uint8Array(atoms.length);

  const candidates: Array<{ readonly atom: VisualAtom; readonly index: number }> = [];
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (isOpticalControlCandidate(atom)) {
      atomFlags[i] |= FLAG_ELIGIBLE;
      if (candidates.length < opts.maxPillsChecked) {
        atomFlags[i] |= FLAG_EVALUABLE;
        candidates.push({ atom, index: i });
      } else {
        validateIconTextHint(atom.iconTextHint);
      }
    } else {
      validateIconTextHint(atom.iconTextHint);
    }
  }

  const measurements: PillOpticalMeasurement[] = [];
  const contrastPassedAtomIds: string[] = [];
  const findings: LayoutFinding[] = [];
  const asymmetricAtomIds = new Set<string>();
  const clippedOverflowAtomIds = new Set<string>();

  for (const { atom, index } of candidates) {
    const detail = measurePillOpticalDetails(atom, screenshot, scaleFactor, unit, {
      bgDiffThreshold: opts.bgDiffThreshold,
      inkDiffThreshold: opts.inkDiffThreshold,
    });
    if (!detail) continue;
    const measured = detail.metrics;
    const contrast =
      measured.contrastRatio === undefined
        ? undefined
        : {
            raw: measured.contrastRatio,
            reported: reportedContrastRatio(measured.contrastRatio),
          };
    const metrics = contrast ? { ...measured, contrastRatio: contrast.reported } : measured;
    atomFlags[index] |= FLAG_EVALUATED;
    measurements.push({
      atom,
      metrics,
      measuredFgRgb: detail.measuredFgRgb,
      measuredBgRgb: detail.measuredBgRgb,
    });

    evaluateSinglePillFindings({
      atom,
      metrics,
      contrast,
      measuredFgRgb: detail.measuredFgRgb,
      measuredBgRgb: detail.measuredBgRgb,
      bgUniformSolid: detail.bgUniformSolid,
      unit,
      opts,
      findings,
      contrastPassedAtomIds,
      asymmetricAtomIds,
      clippedOverflowAtomIds,
    });
  }

  evaluatePeerOpticalFindings(measurements, asymmetricAtomIds, unit, opts, findings);

  if (opts.checkSurfaceBoundary) {
    evaluateCardSurfaceBoundaries(
      atoms,
      screenshot,
      scaleFactor,
      unit,
      opts.lang,
      atomFlags,
      findings,
    );
  }

  let eligible = 0;
  let evaluable = 0;
  let evaluated = 0;
  let insufficientEvidence = 0;
  let skippedTruncated = 0;
  for (let i = 0; i < atomFlags.length; i++) {
    const f = atomFlags[i];
    if ((f & FLAG_ELIGIBLE) === 0) continue;
    eligible++;
    if ((f & FLAG_EVALUATED) !== 0) {
      evaluable++;
      evaluated++;
    } else if ((f & FLAG_EVALUABLE) !== 0) {
      evaluable++;
      insufficientEvidence++;
    } else {
      skippedTruncated++;
    }
  }

  return {
    measurements,
    contrastPassedAtomIds,
    findings,
    execution: {
      eligible,
      evaluable,
      evaluated,
      insufficientEvidence,
      skippedTruncated,
    },
  };
}
