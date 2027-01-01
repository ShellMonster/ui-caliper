import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshot } from '../src/adapters/android/offline.js';
import { applyBenjaminiHochberg } from '../src/core/advisories/bh-consensus.js';
import { analyzeCrossViewConsistency } from '../src/core/advisories/consistency.js';
import {
  analyzeCrossViewTypographyConsistency,
  buildCrossViewTypographyObservations,
  clusterDominantFontSize,
} from '../src/core/advisories/consistency-typography.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type {
  CrossViewActionBarObservation,
  CrossViewTypographyObservation,
} from '../src/core/advisories/types.js';
import { makeBoxRect } from '../src/core/geometry.js';
import {
  CORE_FINDING_RULES,
  EXTENDED_ONLY_FINDING_RULES,
  FINDING_RULES,
  RULE_CATALOG,
} from '../src/core/rule-catalog.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';

function makeTypoObs(
  i: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    viewId: `tv-${i}`,
    pageKey: `/page-${i}`,
    surfaceKey: 'base',
    templateKey: `tpl-${i}`,
    appKey: 'https://app.example',
    platform: 'web',
    unit: 'px',
    viewportWidth: 1280,
    viewportBucket: 'xl',
    containerWidth: 1280,
    containerWidthBucket: 'xl',
    colorScheme: 'light',
    fontScaleBucket: '1.00',
    script: 'latin',
    layer: 'base',
    role: 'button-solid',
    slot: 'primary',
    state: 'default',
    dominantFontSize: 14,
    dominantShare: 1,
    sampleCount: 4,
    isSplit: false,
    complete: true,
    sampleIds: [`T-${i}`],
    ...overrides,
  };
}

function makeActionBar(
  i: number,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    viewId: `ab-${i}`,
    pageKey: `/p-${i}`,
    surfaceKey: `s-${i}`,
    templateKey: `tpl-ab-${i}`,
    appKey: 'https://app.example',
    platform: 'web',
    viewportWidth: 1440,
    direction: 'ltr',
    archetype: 'drawer-form',
    logicalSlot: 'footer-end',
    primaryLogicalSide: 'indistinguishable',
    ...overrides,
  };
}

describe('PR 3 Round-2 Blind-Review Regressions (Node: #5, #6, #7, #8)', () => {
  it('#5: Android root package wins over 3 embedded com.vendor.shared child nodes across 12 distinct apps', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr3-r2-android-'));
    try {
      const makeXml = (rootPkg: string, fontSizeSp: number) =>
        `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" class="android.widget.FrameLayout" package="${rootPkg}" bounds="[0,0][1080,2400]">
    <node index="0" text="Submit" class="android.widget.Button" package="${rootPkg}" clickable="true" enabled="true" font-size="${fontSizeSp}" bounds="[48,200][360,332]" />
    <node index="1" text="" class="android.widget.LinearLayout" package="com.vendor.shared" bounds="[48,400][1032,700]">
      <node index="0" text="Banner 1" class="android.widget.TextView" package="com.vendor.shared" bounds="[64,420][400,480]" />
      <node index="1" text="Banner 2" class="android.widget.TextView" package="com.vendor.shared" bounds="[64,500][400,560]" />
      <node index="2" text="Banner 3" class="android.widget.TextView" package="com.vendor.shared" bounds="[64,580][400,640]" />
    </node>
  </node>
</hierarchy>`;

      const allObs = [];
      for (let i = 0; i < 12; i++) {
        const xmlPath = join(dir, `app-${i}.xml`);
        writeFileSync(xmlPath, makeXml(`com.vendor.app${i}`, i < 11 ? 14 : 16));
        const snap = await loadAndroidDumpSnapshot({ treePath: xmlPath, density: 3 });
        expect(snap.appId).toBe(`com.vendor.app${i}`);
        expect(snap.deviceInfo?.packageName).toBe(`com.vendor.app${i}`);
        const res = await analyzeCaptureSnapshot(snap);
        allObs.push(...(res.consistencyObservations ?? []));
      }

      const distinctApps = new Set(allObs.map((o) => o.appKey));
      expect(distinctApps.size).toBe(12);
      expect(distinctApps.has('com.vendor.shared')).toBe(false);
      expect(analyzeCrossViewConsistency(allObs, { lang: 'en' }).typographyAdvisories ?? []).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('#6a: array-index getters on observations / typographySamples / BH buckets trigger 0 getter calls', () => {
    let obsIndexHits = 0;
    const obsArr: CrossViewTypographyObservation[] = [makeTypoObs(1)];
    Object.defineProperty(obsArr, '0', {
      enumerable: true,
      configurable: true,
      get() {
        obsIndexHits++;
        return makeTypoObs(1);
      },
    });
    expect(analyzeCrossViewConsistency(obsArr).advisories).toHaveLength(0);
    expect(analyzeCrossViewTypographyConsistency(obsArr).advisories).toHaveLength(0);
    expect(obsIndexHits).toBe(0);

    let sampleIndexHits = 0;
    const sampleArr: TypographySample[] = [
      {
        sampleId: 'S-1',
        source: 'css-computed',
        unit: 'px',
        fontSize: 14,
        rect: makeBoxRect(0, 0, 100, 40),
        selector: '#s1',
        label: 'OK',
        role: 'button-solid',
        script: 'latin',
      },
    ];
    Object.defineProperty(sampleArr, '0', {
      enumerable: true,
      configurable: true,
      get() {
        sampleIndexHits++;
        return sampleArr[0];
      },
    });
    const built = buildCrossViewTypographyObservations({
      viewId: 'v-1',
      pageKey: 'https://app.example/p',
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      typographySamples: sampleArr,
    });
    expect(built).toHaveLength(0);
    expect(sampleIndexHits).toBe(0);

    let bhIndexHits = 0;
    const bhArr = [{ bucketKey: 'a', pValue: 0.01 }];
    Object.defineProperty(bhArr, '0', {
      enumerable: true,
      configurable: true,
      get() {
        bhIndexHits++;
        return { bucketKey: 'a', pValue: 0.01 };
      },
    });
    expect(() => applyBenjaminiHochberg(bhArr, 0.05)).toThrow(TypeError);
    expect(bhIndexHits).toBe(0);
  });

  it('#6b: rejects NaN / Infinity / out-of-range numeric gating options across all SDK entrypoints', () => {
    const eleven = Array.from({ length: 11 }, (_, i) =>
      makeTypoObs(i + 1, { dominantFontSize: i < 10 ? 14 : 16 }),
    );
    const badOptionSets = [
      { typographyMinTemplates: Number.NaN },
      { typographyMinTemplates: Number.POSITIVE_INFINITY },
      { typographyMinTemplates: 1 },
      { typographyMinDistinctPages: Number.NaN },
      { minConsensusRatio: Number.NaN },
      { minConsensusRatio: 1 },
      { maxOutlierClusterCount: Number.NaN },
      { alpha: Number.NaN },
      { alpha: 0 },
      { minTypographyDelta: Number.NaN },
      { minTypographyDelta: 0 },
      { minTemplates: Number.NaN },
      { minDistinctPages: Number.NaN },
    ];
    for (const opts of badOptionSets) {
      expect(() => analyzeCrossViewTypographyConsistency(eleven, opts)).toThrow(RangeError);
      expect(() => analyzeCrossViewConsistency(eleven, opts)).toThrow(RangeError);
    }
    expect(() => applyBenjaminiHochberg([{ bucketKey: 'a', pValue: 0.01 }], Number.NaN)).toThrow(
      RangeError,
    );
  });

  it('#7: pipe characters in appKey/slot never cause cross-bucket collisions or order-dependent attribution', () => {
    // Under naive `|` join:
    //   appKey="a|b", slot="c"  vs  appKey="a", slot="b|c"
    // or crafted multi-field pipe injection could collide. Structured JSON keys must keep them disjoint!
    const bucketA = Array.from({ length: 11 }, (_, i) =>
      makeTypoObs(i + 1, {
        appKey: 'app|extra',
        slot: 'primary',
        dominantFontSize: 14,
      }),
    );
    const bucketB = makeTypoObs(12, {
      appKey: 'app',
      slot: 'extra|primary',
      dominantFontSize: 16,
    });
    const pairCrafted = [
      ...Array.from({ length: 11 }, (_, i) =>
        makeTypoObs(100 + i, {
          appKey: 'x|web|px|xl|xl|light|1.00|latin|base|button-solid|s',
          slot: 'p',
          dominantFontSize: 14,
        }),
      ),
      makeTypoObs(200, {
        appKey: 'x',
        slot: 'web|px|xl|xl|light|1.00|latin|base|button-solid|s|p',
        dominantFontSize: 16,
      }),
    ];

    for (const stream of [[...bucketA, bucketB], pairCrafted]) {
      const fwd = analyzeCrossViewTypographyConsistency(stream, { lang: 'en' });
      const rev = analyzeCrossViewTypographyConsistency([...stream].reverse(), { lang: 'en' });
      expect(fwd.advisories).toHaveLength(0);
      expect(rev.advisories).toHaveLength(0);
      expect(fwd.buckets).toHaveLength(2);
      expect(rev.buckets).toHaveLength(2);
      expect(fwd).toEqual(rev);
    }

    // Same guarantee for action-bar buckets containing `|` in appKey
    const abStream = [
      ...Array.from({ length: 9 }, (_, i) =>
        makeActionBar(i + 1, { appKey: 'org|team', logicalSlot: 'footer-end' }),
      ),
      makeActionBar(10, { appKey: 'org|team|web', logicalSlot: 'inline-form-start' }),
    ];
    const abFwd = analyzeCrossViewConsistency(abStream, { lang: 'en' });
    const abRev = analyzeCrossViewConsistency([...abStream].reverse(), { lang: 'en' });
    expect(abFwd.advisories).toHaveLength(0);
    expect(abFwd).toEqual(abRev);
  });

  it('#8: rule-catalog SSOT matches 50 total rules (46 core + 4 extended)', () => {
    expect(CORE_FINDING_RULES.length).toBe(46);
    expect(EXTENDED_ONLY_FINDING_RULES.length).toBe(4);
    expect(FINDING_RULES.length).toBe(CORE_FINDING_RULES.length + EXTENDED_ONLY_FINDING_RULES.length);
    expect(Object.keys(RULE_CATALOG).length).toBe(FINDING_RULES.length);
  });

  it('#3 R3: ancestorAtomIds index getters and sizes array index getters trigger 0 getter calls', () => {
    let ancIdxHits = 0;
    const ancestorAtomIds: string[] = ['CARD-1'];
    Object.defineProperty(ancestorAtomIds, '0', {
      enumerable: true,
      configurable: true,
      get() {
        ancIdxHits++;
        return 'CARD-1';
      },
    });
    const cardAtom = {
      id: 'CARD-1',
      kind: 'card',
      rect: makeBoxRect(0, 0, 250, 200),
      selector: '#card',
      label: 'Card',
      ancestorAtomIds: [],
    } as unknown as VisualAtom;
    const btnAtom = {
      id: 'BTN-1',
      kind: 'control',
      rect: makeBoxRect(16, 16, 120, 56),
      selector: '#btn',
      label: 'OK',
      ancestorAtomIds,
    } as unknown as VisualAtom;

    const obs = buildCrossViewTypographyObservations({
      viewId: 'v-anc',
      pageKey: 'https://app.example/anc',
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      atoms: [cardAtom, btnAtom],
      typographySamples: [
        {
          sampleId: 'TS-1',
          atomId: 'BTN-1',
          source: 'css-computed',
          unit: 'px',
          fontSize: 14,
          rect: makeBoxRect(16, 16, 120, 56),
          selector: '#btn',
          label: 'OK',
          role: 'button-solid',
          script: 'latin',
        },
      ],
    });
    expect(ancIdxHits).toBe(0);
    expect(obs).toHaveLength(1);
    expect(obs[0].containerWidth).toBe(1280);

    let sizeIdxHits = 0;
    const sizes = [14];
    Object.defineProperty(sizes, '0', {
      enumerable: true,
      configurable: true,
      get() {
        sizeIdxHits++;
        return 14;
      },
    });
    const res = clusterDominantFontSize(sizes);
    expect(sizeIdxHits).toBe(0);
    expect(res.sampleCount).toBe(0);
  });
});
