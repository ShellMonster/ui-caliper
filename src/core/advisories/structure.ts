import type { AiSlopSignal, AiSlopSignalId, SurfaceKind } from '../types/l3/advisory.js';
import type { StandardsStyleFacts } from './types.js';

export interface StructureSignalEvalResult {
  readonly signals: readonly AiSlopSignal[];
  readonly skips: readonly Readonly<{ id: AiSlopSignalId; reason: string }>[];
  readonly evaluatedCount: number;
}

/**
 * Evaluates AI-slop structure dimension signals (`S4`, `S5`, `S6`, `S7`):
 * - `S4`: `>= 2` instances of `>= 3`-level nested cards (excluding workspace canvas shell).
 * - `S5`: `>= 3` isomorphic icon feature cards (excluding media/product catalogs).
 * - `S6`: Eyebrow pill + infinite ping dot (or >= 2 of either).
 * - `S7`: `>= 4/5` stock centered hero slots (disabled on `app-workspace`).
 */
export function evaluateStructureSignals(
  styles: StandardsStyleFacts,
  surface: SurfaceKind,
): StructureSignalEvalResult {
  const signals: AiSlopSignal[] = [];
  const skips: { id: AiSlopSignalId; reason: string }[] = [];
  let evaluatedCount = 0;

  // --- S4: >= 3-level nested cards (excluding workspace canvas shell) ---
  evaluatedCount++;
  const eligibleChains = styles.nestedCardChains.filter(
    (chain) => !chain.isWorkspaceCanvasShell && chain.depth >= 3,
  );
  if (eligibleChains.length >= 2) {
    const atomIds = eligibleChains.flatMap((c) => c.atomIds).slice(0, 8);
    signals.push({
      id: 'S4',
      dimension: 'structure',
      actual: eligibleChains.length,
      threshold: 2,
      sampleSize: styles.nestedCardChains.length,
      atomIds,
    });
  }

  // --- S5: >= 3 isomorphic icon cards (excluding media/product catalogs) ---
  evaluatedCount++;
  const eligibleIconGroups = styles.iconCardGroups.filter(
    (g) => !g.isMediaOrCatalog && g.cardCount >= 3,
  );
  if (eligibleIconGroups.length > 0) {
    let maxGroup = eligibleIconGroups[0];
    for (let i = 1; i < eligibleIconGroups.length; i++) {
      if (eligibleIconGroups[i].cardCount > maxGroup.cardCount) {
        maxGroup = eligibleIconGroups[i];
      }
    }
    signals.push({
      id: 'S5',
      dimension: 'structure',
      actual: maxGroup.cardCount,
      threshold: 3,
      sampleSize: maxGroup.cardCount,
      atomIds: maxGroup.atomIds.slice(0, 8),
    });
  }

  // --- S6: eyebrow pills / infinite ping dots ---
  evaluatedCount++;
  const hasCombinedEyebrowPing =
    styles.eyebrowPillCount >= 1 && styles.infinitePingDotCount >= 1;
  const hasRepeatedEyebrowOrPing =
    styles.eyebrowPillCount >= 2 || styles.infinitePingDotCount >= 2;
  if (hasCombinedEyebrowPing || hasRepeatedEyebrowOrPing) {
    const actual = styles.eyebrowPillCount + styles.infinitePingDotCount;
    signals.push({
      id: 'S6',
      dimension: 'structure',
      actual,
      threshold: 2,
      sampleSize: actual,
      atomIds: [
        ...styles.eyebrowPillAtomIds.slice(0, 4),
        ...styles.infinitePingDotAtomIds.slice(0, 4),
      ],
    });
  }

  // --- S7: >= 4/5 stock centered hero slots (marketing-landing only) ---
  if (surface === 'app-workspace') {
    skips.push({ id: 'S7', reason: 'surface-not-applicable' });
  } else {
    evaluatedCount++;
    const h = styles.heroSlots;
    if (h.detected) {
      const slotHits =
        Number(h.centeredEyebrow) +
        Number(h.centeredHeadline) +
        Number(h.centeredSubtitle) +
        Number(h.centeredCtaGroup) +
        Number(h.centeredPreviewMedia);
      if (slotHits >= 4) {
        signals.push({
          id: 'S7',
          dimension: 'structure',
          actual: slotHits,
          threshold: 4,
          sampleSize: 5,
          atomIds: h.atomIds.slice(0, 8),
        });
      }
    }
  }

  return { signals, skips, evaluatedCount };
}
