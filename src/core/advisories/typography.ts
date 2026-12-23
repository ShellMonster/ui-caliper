import { round2 } from '../geometry.js';
import type { AiSlopSignal, AiSlopSignalId, SurfaceKind } from '../types/l3/advisory.js';
import type { SpecExemptionProof, StandardsStyleFacts } from './types.js';

export const S9_MIN_HEADLINE_BODY_SCALE = 2.1;
export const S10_MUSHY_MIN_PX = 10;
export const S10_MUSHY_MAX_PX = 16;
export const S10_MUSHY_RATIO_THRESHOLD = 0.85;
export const S10_NON_CONCENTRIC_ERROR_PX = 6;
export const S10_MIN_NON_CONCENTRIC_PAIRS = 2;
export const S10_MIN_RADIUS_SAMPLES = 3;

export interface TypographySignalEvalResult {
  readonly signals: readonly AiSlopSignal[];
  readonly skips: readonly Readonly<{ id: AiSlopSignalId; reason: string }>[];
  readonly excludedBySpec: readonly Readonly<{ id: AiSlopSignalId; ruleId: string; count: number }>[];
  readonly evaluatedCount: number;
}

/**
 * Evaluates AI-slop typography & geometry-taste signals (`S8`, `S9`, `S10`):
 * - `S8`: `>= 3` structural UI Emoji icons (excluding UGC/chat/editor).
 * - `S9`: Flat headline/body scale `< 2.1` or `>= 3` centered long prose blocks (disabled on `app-workspace`).
 * - `S10`: Mushy `[10, 16]px` radii ratio `>= 0.85` AND `>= 2` non-concentric nested corner pairs (`E >= 6px`).
 *   CRITICAL (§6.4): L2 `borderRadius` proofs may ONLY exempt clean radius samples that do NOT
 *   participate in a non-concentric corner defect (`errorPx >= 6px`), and can NEVER suppress
 *   unrelated non-concentric nested corner pairs!
 */
export function evaluateTypographySignals(
  styles: StandardsStyleFacts,
  surface: SurfaceKind,
  passedProofs?: readonly SpecExemptionProof[],
): TypographySignalEvalResult {
  const signals: AiSlopSignal[] = [];
  const skips: { id: AiSlopSignalId; reason: string }[] = [];
  const excludedCounts = new Map<string, { id: AiSlopSignalId; ruleId: string; count: number }>();
  let evaluatedCount = 0;

  // --- S8: >= 3 structural UI Emoji slots ---
  evaluatedCount++;
  if (styles.structuralEmojiCount >= 3) {
    signals.push({
      id: 'S8',
      dimension: 'type',
      actual: styles.structuralEmojiCount,
      threshold: 3,
      sampleSize: styles.structuralEmojiCount,
      atomIds: styles.structuralEmojiAtomIds.slice(0, 8),
    });
  }

  // --- S9: flat type scale < 2.1 or >= 3 centered long prose (disabled on app-workspace!) ---
  if (surface === 'app-workspace') {
    skips.push({ id: 'S9', reason: 'surface-not-applicable' });
  } else {
    evaluatedCount++;
    const hasScale =
      typeof styles.h1FontSizePx === 'number' &&
      Number.isFinite(styles.h1FontSizePx) &&
      typeof styles.bodyFontSizePx === 'number' &&
      Number.isFinite(styles.bodyFontSizePx) &&
      styles.bodyFontSizePx > 0;
    const scaleRatio = hasScale ? styles.h1FontSizePx! / styles.bodyFontSizePx! : undefined;
    const flatScale = scaleRatio !== undefined && scaleRatio < S9_MIN_HEADLINE_BODY_SCALE;
    const centeredProse = styles.centeredLongProseCount >= 3;

    if (flatScale || centeredProse) {
      signals.push({
        id: 'S9',
        dimension: 'type',
        actual: flatScale ? round2(scaleRatio!) : styles.centeredLongProseCount,
        threshold: flatScale ? S9_MIN_HEADLINE_BODY_SCALE : 3,
        sampleSize: Math.max(1, styles.centeredLongProseCount),
        atomIds: styles.centeredLongProseAtomIds.slice(0, 8),
      });
    }
  }

  // --- S10: mushy [10,16]px radii >= 0.85 + >= 2 non-concentric nested corners (error >= 6px) ---
  evaluatedCount++;
  const badConcentricPairs = styles.concentricPairs.filter(
    (pair) => pair.errorPx >= S10_NON_CONCENTRIC_ERROR_PX,
  );

  // Build strict atom-scoped radius exemption map matching BOTH atomId AND proved value.
  const exemptRadiusByAtom = new Map<string, { readonly ruleId: string; readonly value: number }>();
  if (passedProofs) {
    for (const proof of passedProofs) {
      if (proof.state !== 'passed' || proof.fact !== 'borderRadius') continue;
      if (typeof proof.value !== 'number' || !Number.isFinite(proof.value)) continue;
      for (const atomId of proof.atomIds) {
        exemptRadiusByAtom.set(atomId, { ruleId: proof.ruleId, value: proof.value });
      }
    }
  }

  // Non-concentric nested corners are structural defects that radius-size proofs CANNOT mask!
  const nonConcentricAtomIds = new Set<string>();
  for (const pair of badConcentricPairs) {
    nonConcentricAtomIds.add(pair.outerAtomId);
    nonConcentricAtomIds.add(pair.innerAtomId);
  }

  const remainingRadiusSamples = [];
  for (const sample of styles.radiusSamples) {
    const exemption = exemptRadiusByAtom.get(sample.atomId);
    const matchesProvedRadius =
      exemption !== undefined && Math.abs(sample.radiusPx - exemption.value) <= 1;
    // Only exempt clean radius samples that are NOT part of a non-concentric defect pair.
    if (matchesProvedRadius && !nonConcentricAtomIds.has(sample.atomId)) {
      const k = `S10:${exemption.ruleId}`;
      const prev = excludedCounts.get(k);
      if (prev) prev.count++;
      else excludedCounts.set(k, { id: 'S10', ruleId: exemption.ruleId, count: 1 });
      continue;
    }
    remainingRadiusSamples.push(sample);
  }

  const mushyTotal = styles.radiusSamples.filter(
    (s) => s.radiusPx >= S10_MUSHY_MIN_PX && s.radiusPx <= S10_MUSHY_MAX_PX,
  ).length;
  const rawMushyRatio =
    styles.radiusSamples.length >= S10_MIN_RADIUS_SAMPLES
      ? mushyTotal / styles.radiusSamples.length
      : 0;

  if (badConcentricPairs.length >= S10_MIN_NON_CONCENTRIC_PAIRS && rawMushyRatio >= S10_MUSHY_RATIO_THRESHOLD) {
    // Non-concentric nested corners >= 2 with mushy radii cannot be masked by radius-scale proofs.
    const effectiveSamples =
      remainingRadiusSamples.length >= S10_MIN_RADIUS_SAMPLES
        ? remainingRadiusSamples
        : styles.radiusSamples;
    const mushyCount = effectiveSamples.filter(
      (s) => s.radiusPx >= S10_MUSHY_MIN_PX && s.radiusPx <= S10_MUSHY_MAX_PX,
    ).length;
    const mushyRatio = mushyCount / effectiveSamples.length;
    if (mushyRatio >= S10_MUSHY_RATIO_THRESHOLD) {
      const atomIds = [
        ...new Set(badConcentricPairs.flatMap((p) => [p.outerAtomId, p.innerAtomId])),
      ].slice(0, 8);
      signals.push({
        id: 'S10',
        dimension: 'type',
        actual: round2(mushyRatio),
        threshold: S10_MUSHY_RATIO_THRESHOLD,
        sampleSize: effectiveSamples.length,
        atomIds,
      });
    }
  } else if (
    styles.radiusSamples.length > 0 &&
    remainingRadiusSamples.length === 0 &&
    badConcentricPairs.length < S10_MIN_NON_CONCENTRIC_PAIRS
  ) {
    skips.push({ id: 'S10', reason: 'all-samples-exempted-by-spec' });
  }

  return {
    signals,
    skips,
    excludedBySpec: [...excludedCounts.values()],
    evaluatedCount,
  };
}
