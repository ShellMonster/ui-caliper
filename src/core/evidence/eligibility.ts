import type { VisualAtom } from '../types/atom.js';

/** Independent optical budget for `surface-boundary-invisible` card checks per frame. */
export const MAX_SURFACE_CARDS_CHECKED = 60;

/**
 * Mirrors pill-optical card surface-boundary eligibility so runtime coverage counts
 * match the optical engine's independent 60-card budget.
 */
export function isOpticalCardCandidate(atom: VisualAtom): boolean {
  return (
    atom.kind === 'card' &&
    atom.hasDistinctSurface === true &&
    atom.rect.width >= 120 &&
    atom.rect.height >= 60
  );
}

/**
 * Mirrors pill-optical control eligibility so runtime coverage counts match the optical engine.
 */
export function isOpticalControlCandidate(atom: VisualAtom): boolean {
  if (
    atom.isWrappedActionLink ||
    atom.controlTag === 'switch' ||
    atom.controlTag === 'icon-button'
  ) {
    return false;
  }
  if (atom.isPillCandidate) {
    return (
      atom.rect.height >= 14 &&
      atom.rect.height <= 72 &&
      atom.rect.width >= 20 &&
      atom.rect.width <= 420
    );
  }
  if (atom.kind !== 'control') return false;
  if (atom.subKind === 'field') {
    return (
      atom.rect.height >= 18 &&
      atom.rect.height <= 72 &&
      atom.rect.width >= 40 &&
      atom.rect.width <= 960
    );
  }
  if (atom.subKind === 'nav-link') {
    return (
      atom.rect.height >= 12 &&
      atom.rect.height <= 90 &&
      atom.rect.width >= 16 &&
      atom.rect.width <= 260
    );
  }
  if (atom.subKind !== 'button' && atom.subKind !== 'pill') {
    return false;
  }
  return (
    atom.rect.height >= 16 &&
    atom.rect.height <= 64 &&
    atom.rect.width >= 28 &&
    atom.rect.width <= 360
  );
}
