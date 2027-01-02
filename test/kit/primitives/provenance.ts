import type { ViewProvenance } from '../../../src/core/types/scan.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';

export type MakeProvenanceOverrides = Partial<Omit<ViewProvenance, 'key'>> & {
  readonly key?: Partial<ViewProvenance['key']>;
};

/**
 * Minimal stateless v2 `ViewProvenance` builder.
 * Always defaults `detectorVersion` to `UI_CALIPER_VERSION` (SSOT) unless
 * explicitly overridden to test cross-version mismatch behavior.
 */
export function makeProvenance(
  overrides: MakeProvenanceOverrides = {},
  keyOverrides: Partial<ViewProvenance['key']> = {},
): ViewProvenance {
  const { key: inlineKey, ...rest } = overrides;
  const mergedKey = { ...inlineKey, ...keyOverrides };
  const ordinal = rest.ordinal ?? mergedKey.ordinal ?? 0;
  const requested = mergedKey.requested ?? 'https://example.test/app';
  const effective = mergedKey.effective ?? requested;
  const width = mergedKey.width ?? 1280;
  const height = mergedKey.height ?? 800;
  const profile = mergedKey.profile ?? 'desktop';
  const scheme = mergedKey.scheme ?? 'light';
  const fold = mergedKey.fold ?? 0;

  return {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey: 'cfg-default',
    planKey: `web:${profile}:${width}x${height}:${scheme}:f1`,
    planned: 1,
    ordinal,
    complete: true,
    urlFingerprint: `fp:${requested}`,
    sessionFingerprint: 'sess:test',
    ...rest,
    key: {
      ordinal,
      requested,
      effective,
      platform: 'web',
      profile,
      width,
      height,
      scheme,
      motion: 'no-preference',
      step: 0,
      fold,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
      ...mergedKey,
    },
  };
}
