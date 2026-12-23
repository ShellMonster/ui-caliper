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
  const limit = Math.max(0, Math.floor(maxAtoms));
  if (limit === 0 || rawAtoms.length === 0) return [];

  let alreadyCanonical = true;
  for (let index = 1; index < rawAtoms.length; index++) {
    if (compareVisualAtoms(rawAtoms[index - 1], rawAtoms[index]) > 0) {
      alreadyCanonical = false;
      break;
    }
  }
  if (alreadyCanonical) return rawAtoms.slice(0, limit);

  // When discarding the majority of a large unsorted input, select the exact top `limit`
  // atoms via a bounded max-heap in O(N log K) rather than sorting all N atoms.
  // Original index tie-breaking preserves exact ES2019 stable sort equivalence.
  if (rawAtoms.length > limit * 2) {
    type IndexedAtom = { readonly atom: VisualAtom; readonly index: number };
    const isGreater = (a: IndexedAtom, b: IndexedAtom): boolean => {
      const cmp = compareVisualAtoms(a.atom, b.atom);
      return cmp > 0 || (cmp === 0 && a.index > b.index);
    };

    const heap: IndexedAtom[] = new Array(limit);
    for (let i = 0; i < limit; i++) {
      heap[i] = { atom: rawAtoms[i], index: i };
    }
    const siftDown = (start: number): void => {
      let i = start;
      const item = heap[i];
      while (2 * i + 1 < limit) {
        let child = 2 * i + 1;
        if (child + 1 < limit && isGreater(heap[child + 1], heap[child])) child++;
        if (!isGreater(heap[child], item)) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = item;
    };
    for (let i = (limit >>> 1) - 1; i >= 0; i--) {
      siftDown(i);
    }

    for (let i = limit; i < rawAtoms.length; i++) {
      const candidate: IndexedAtom = { atom: rawAtoms[i], index: i };
      if (isGreater(heap[0], candidate)) {
        heap[0] = candidate;
        siftDown(0);
      }
    }

    heap.sort((a, b) => compareVisualAtoms(a.atom, b.atom) || a.index - b.index);
    return heap.map((entry) => entry.atom);
  }

  return [...rawAtoms].sort(compareVisualAtoms).slice(0, limit);
}
