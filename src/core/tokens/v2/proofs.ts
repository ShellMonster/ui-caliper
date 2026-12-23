import { compareCanonicalStrings } from '../../order.js';
import type { PassedSpecProof } from '../../types/l2/tokens.js';

export interface PassedProofCandidate {
  readonly viewKey: string;
  readonly scopeId: string;
  readonly ruleId: string;
  readonly atomIds: readonly string[];
  readonly fact: PassedSpecProof['fact'];
  readonly value: number | string;
  readonly verified: boolean;
  readonly ambiguous?: boolean;
  readonly truncated?: boolean;
}

/**
 * Builds canonical, deduplicated `PassedSpecProof` records ONLY from verified,
 * non-ambiguous, non-truncated passed L2 evaluations.
 * Failed, skipped, ambiguous, or truncated candidates emit ZERO proofs.
 */
export function buildPassedSpecProofs(
  candidates: readonly PassedProofCandidate[],
): readonly PassedSpecProof[] {
  const dedup = new Map<string, PassedSpecProof>();

  for (const item of candidates) {
    if (!item.verified || item.ambiguous || item.truncated) continue;
    if (!item.viewKey || !item.scopeId || !item.ruleId) continue;
    if (item.atomIds.length === 0) continue;

    const sortedAtoms = [...new Set(item.atomIds)].sort(compareCanonicalStrings);
    const key = [
      item.viewKey,
      item.scopeId,
      item.ruleId,
      item.fact,
      String(item.value),
      sortedAtoms.join(','),
    ].join('\0');

    if (!dedup.has(key)) {
      dedup.set(key, {
        viewKey: item.viewKey,
        scopeId: item.scopeId,
        ruleId: item.ruleId,
        atomIds: sortedAtoms,
        state: 'passed',
        fact: item.fact,
        value: item.value,
      });
    }
  }

  return [...dedup.values()].sort(
    (a, b) =>
      compareCanonicalStrings(a.viewKey, b.viewKey) ||
      compareCanonicalStrings(a.scopeId, b.scopeId) ||
      compareCanonicalStrings(a.ruleId, b.ruleId) ||
      compareCanonicalStrings(a.fact, b.fact) ||
      compareCanonicalStrings(String(a.value), String(b.value)) ||
      compareCanonicalStrings(a.atomIds.join(','), b.atomIds.join(',')),
  );
}
