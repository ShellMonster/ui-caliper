import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

export type MakeAtomInput = Partial<VisualAtom> & {
  readonly id: string;
  readonly rect: BoxRect;
};

/**
 * Minimal stateless `VisualAtom` builder.
 * Requires explicit `id` and `rect`; leaves optional facts (`hasDistinctSurface`,
 * `isPillCandidate`, `fontSizePx`, `hitRect`, `visualRect`, `visibleRect`, etc.)
 * unset by default so tests never fabricate unmeasured evidence.
 */
export function makeAtom(input: MakeAtomInput): VisualAtom {
  const { id, rect, ...overrides } = input;
  const kind = overrides.kind ?? 'control';
  const subKind =
    overrides.subKind ?? (kind === 'card' ? 'card' : kind === 'heading' ? 'heading' : 'button');
  const tag = overrides.tag ?? (kind === 'card' ? 'div' : kind === 'heading' ? 'h2' : 'button');
  const label = overrides.label ?? `${subKind} "${id}"`;
  const selector = overrides.selector ?? `#${id}`;
  const regionId = overrides.regionId ?? 'main';
  const ancestorAtomIds = overrides.ancestorAtomIds ?? [];

  return {
    id,
    kind,
    subKind,
    tag,
    label,
    selector,
    regionId,
    ancestorAtomIds,
    rect,
    ...overrides,
  };
}
