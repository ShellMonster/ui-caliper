import type { VisualAtom } from './types/atom.js';

/** Stable UTF-16 ordering, independent of the host locale and ICU version. */
export function compareCanonicalStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareVisualAtoms(a: VisualAtom, b: VisualAtom): number {
  return (
    compareCanonicalStrings(a.id, b.id) ||
    compareCanonicalStrings(a.regionId, b.regionId) ||
    compareCanonicalStrings(a.kind, b.kind) ||
    compareCanonicalStrings(a.subKind ?? '', b.subKind ?? '') ||
    a.rect.top - b.rect.top ||
    a.rect.left - b.rect.left ||
    a.rect.width - b.rect.width ||
    a.rect.height - b.rect.height ||
    compareCanonicalStrings(a.label, b.label) ||
    compareCanonicalStrings(a.selector, b.selector) ||
    compareCanonicalStrings(a.fixedOverlayGroupId ?? '', b.fixedOverlayGroupId ?? '') ||
    compareCanonicalStrings(a.testId ?? '', b.testId ?? '') ||
    compareCanonicalStrings(a.clippedFocusEdge ?? '', b.clippedFocusEdge ?? '')
  );
}

export function retainCanonicalAtoms(
  rawAtoms: readonly VisualAtom[],
  maxAtoms: number,
): VisualAtom[] {
  let alreadyCanonical = true;
  for (let index = 1; index < rawAtoms.length; index++) {
    if (compareVisualAtoms(rawAtoms[index - 1], rawAtoms[index]) > 0) {
      alreadyCanonical = false;
      break;
    }
  }
  if (alreadyCanonical) return rawAtoms.slice(0, maxAtoms);
  return [...rawAtoms].sort(compareVisualAtoms).slice(0, maxAtoms);
}
