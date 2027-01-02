import type { BoxRect } from '../../../src/core/types/bounds.js';
import type {
  TypographySample,
  TypographySemanticRole,
} from '../../../src/core/types/typography.js';

export type MakeTypographySampleInput = Partial<TypographySample> & {
  readonly sampleId: string;
  readonly role: TypographySemanticRole;
  readonly fontSize: number;
  readonly rect: BoxRect;
};

/**
 * Minimal stateless `TypographySample` builder.
 * Requires explicit `sampleId`, `role`, `fontSize`, and `rect`; optional facts
 * (`fontWeight`, `lineHeight`, `lineCount`, `groupContainerId`, `hasDistinctSurface`,
 * `visualRect`, `visibleRect`, etc.) remain unset unless explicitly provided.
 */
export function makeTypographySample(input: MakeTypographySampleInput): TypographySample {
  const { sampleId, role, fontSize, rect, ...overrides } = input;
  return {
    sampleId,
    atomId: overrides.atomId ?? sampleId,
    source: overrides.source ?? 'css-computed',
    unit: overrides.unit ?? 'px',
    fontSize,
    rect,
    selector: overrides.selector ?? `#${sampleId}`,
    label: overrides.label ?? sampleId,
    role,
    script: overrides.script ?? 'latin',
    ...overrides,
  };
}
