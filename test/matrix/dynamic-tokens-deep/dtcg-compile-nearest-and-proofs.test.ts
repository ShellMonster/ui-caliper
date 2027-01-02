import { describe, expect, it } from 'vitest';
import { compileDtcgToLayoutSpecV2, validateTokenMapping } from '../../../src/core/tokens/v2/compile.js';
import {
  parseDtcgTokens,
} from '../../../src/core/tokens/v2/dtcg.js';
import {
  findNearestToken,
  formatMeasuredAgainstNearest,
  matchTokenValue,
  prepareSortedScale,
  roundDeltaForTolerance,
  roundPreservingNonZero,
} from '../../../src/core/tokens/v2/nearest.js';
import { buildPassedSpecProofs, type PassedProofCandidate } from '../../../src/core/tokens/v2/proofs.js';

describe('core/tokens/v2/dtcg & compile: 2025.10 depth/token caps, cycles, JSON Pointer escapes, sRGB, and typography', () => {
  it('enforces exact MAX_DTCG_DEPTH (32 vs 33) for nesting, alias hops, and JSON Pointer segments, plus 3-node cycles and MAX_DTCG_TOKENS', () => {
    // 1. Nesting depth: literal 32 succeeds, 33 rejects (never import MAX_DTCG_DEPTH to compute expected!).
    const buildNested = (depth: number): Record<string, unknown> => {
      let cur: Record<string, unknown> = { $type: 'dimension', $value: { value: 8, unit: 'px' } };
      for (let i = depth; i >= 1; i--) {
        cur = { [`g${i}`]: cur };
      }
      return cur;
    };
    const nest32 = parseDtcgTokens(buildNested(32));
    expect(nest32.stats.tokenCount).toBe(1);
    expect(() => parseDtcgTokens(buildNested(33))).toThrow(RangeError);
    expect(() => parseDtcgTokens(buildNested(33))).toThrow(/nesting depth exceeded/);

    // 2. Alias hop chain: 32 hops succeeds (both {alias} and $ref), 33 hops rejects.
    const buildChain = (hops: number, useRef: boolean): Record<string, unknown> => {
      const doc: Record<string, unknown> = {
        $type: 'dimension',
        n0: { $value: { value: 16, unit: 'px' } },
      };
      for (let i = 1; i <= hops; i++) {
        doc[`n${i}`] = useRef ? { $ref: `#/n${i - 1}` } : { $value: `{n${i - 1}}` };
      }
      return doc;
    };
    const chain32Alias = parseDtcgTokens(buildChain(32, false));
    expect(chain32Alias.tokens['n32']).toEqual({
      path: 'n32',
      type: 'dimension',
      value: 16,
      unit: 'px',
    });
    expect(() => parseDtcgTokens(buildChain(33, false))).toThrow(/reference chain depth exceeded/);

    const chain32Ref = parseDtcgTokens(buildChain(32, true));
    expect(chain32Ref.tokens['n32'].type).toBe('dimension');
    expect(() => parseDtcgTokens(buildChain(33, true))).toThrow(/reference chain depth exceeded/);

    // JSON Pointer segment depth: 32 segments succeeds, 33 segments rejects.
    const deep32Doc = buildNested(32);
    const segs32 = Array.from({ length: 32 }, (_, i) => `g${i + 1}`).join('/');
    deep32Doc.ptrOk = { $ref: `#/${segs32}` };
    expect(parseDtcgTokens(deep32Doc).tokens.ptrOk).toEqual({ path: 'ptrOk', type: 'dimension', value: 8, unit: 'px' });
    const deep33PtrDoc = buildNested(32);
    deep33PtrDoc.ptrTooDeep = { $ref: `#/${segs32}/g33` };
    expect(() => parseDtcgTokens(deep33PtrDoc)).toThrow(/Invalid JSON Pointer \$ref/);

    // 3. 3-node cycle A -> B -> C -> A rejected.
    expect(() =>
      parseDtcgTokens({
        $type: 'dimension',
        a: { $value: '{b}' },
        b: { $value: '{c}' },
        c: { $value: '{a}' },
      }),
    ).toThrow(/Circular DTCG reference detected/);

    // 4. Diamond DAG resolves deterministically via memoization without explosion.
    const diamond = parseDtcgTokens({
      $type: 'dimension',
      base: { $value: { value: 4, unit: 'px' } },
      left: { $value: '{base}' },
      right: { $ref: '#/base' },
      top: { $value: '{left}' },
    });
    expect(diamond.tokens.top).toEqual({ path: 'top', type: 'dimension', value: 4, unit: 'px' });
    expect(diamond.stats.expansions).toBeLessThanOrEqual(4);

    // 5. MAX_DTCG_TOKENS boundary: literal 4,096 succeeds, 4,097 throws RangeError.
    const makeMany = (count: number): Record<string, unknown> => {
      const doc: Record<string, unknown> = { $type: 'dimension' };
      for (let i = 0; i < count; i++) {
        doc[`t${i}`] = { $value: { value: 0, unit: 'px' } }; // value: 0 also kills `< 0` -> `<= 0`
      }
      return doc;
    };
    const exactMax = parseDtcgTokens(makeMany(4096));
    expect(exactMax.stats.tokenCount).toBe(4096);
    expect(() => parseDtcgTokens(makeMany(4097))).toThrow(/token count exceeded/);
  });

  it('validates $extends refusal, $root placement, RFC 6901 escapes, sRGB color bounds, typography composites, and unit compilation', () => {
    // 1. $extends rejected; top-level $root rejected; nested group $root resolves via group path.
    expect(() =>
      parseDtcgTokens({ $extends: '#/base', a: { $type: 'dimension', $value: { value: 4, unit: 'px' } } }),
    ).toThrow(/Unsupported DTCG "\$extends"/);
    expect(() =>
      parseDtcgTokens({ $root: { $type: 'dimension', $value: { value: 4, unit: 'px' } } }),
    ).toThrow(/only valid inside a named group/);

    const groupRootDoc = parseDtcgTokens({
      brand: {
        $type: 'color',
        $root: { $value: { colorSpace: 'srgb', components: [0, 0, 1], alpha: 1 } },
        muted: { $value: '{brand}' },
      },
    });
    expect(groupRootDoc.tokens['brand.muted']).toMatchObject({ type: 'color', hex: '#0000ff', alpha: 1 });

    // 2. JSON Pointer ~0 (~) and ~1 (/) escapes succeed; ~2 and malformed %ZZ reject.
    const escapedDoc = parseDtcgTokens({
      'a/b~c': { $type: 'dimension', $value: { value: 12, unit: 'px' } },
      alias: { $ref: '#/a~1b~0c' },
    });
    expect(escapedDoc.tokens.alias).toEqual({ path: 'alias', type: 'dimension', value: 12, unit: 'px' });
    expect(() =>
      parseDtcgTokens({ a: { $type: 'dimension', $value: { value: 1, unit: 'px' } }, b: { $ref: '#/a~2' } }),
    ).toThrow(/Invalid tilde escape/);
    expect(() =>
      parseDtcgTokens({ a: { $type: 'dimension', $value: { value: 1, unit: 'px' } }, b: { $ref: '#/a%ZZ' } }),
    ).toThrow(/Malformed percent-encoding/);

    // 3. sRGB component [0,1] & alpha [0,1] boundaries + hex tolerance (±1 byte passes, ±2 fails).
    const colorDoc = parseDtcgTokens({
      $type: 'color',
      opaque: { $value: { colorSpace: 'srgb', components: [0, 1, 0], alpha: 1, hex: '#00ff00' } },
      transparent: { $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0 } },
      semiHexTol1: { $value: { colorSpace: 'srgb', components: [0.5, 0.5, 0.5], alpha: 0.5, hex: '#81818181' } }, // ±1 across R/G/B/A passes
    });
    expect(colorDoc.tokens.opaque).toMatchObject({ hex: '#00ff00', alpha: 1 });
    expect(colorDoc.tokens.transparent).toMatchObject({ hex: '#ff000000', alpha: 0 });
    expect(colorDoc.tokens.semiHexTol1).toMatchObject({ hex: '#81818180', alpha: 0.5 });

    // Contradicting R, G, B, or A by ±2 bytes all throw RangeError (kills all 4 channel checks).
    for (const [comps, hex, alpha] of [
      [[0.5, 0, 0], '#820000', 1],
      [[0, 0.5, 0], '#008200', 1],
      [[0, 0, 0.5], '#000082', 1],
      [[0.5, 0, 0], '#80000082', 0.5],
    ] as const) {
      expect(() =>
        parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: comps, alpha, hex } } }),
      ).toThrow(/contradicting hex/);
    }

    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [-0.01, 0, 0] } } }),
    ).toThrow(RangeError);
    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [1.01, 0, 0] } } }),
    ).toThrow(RangeError);
    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [0, 0, 0], alpha: -0.01 } } }),
    ).toThrow(RangeError);
    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 1.01 } } }),
    ).toThrow(RangeError);
    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [0.5, 0, 0], hex: '#820000' } } }),
    ).toThrow(/contradicting hex/);
    expect(() =>
      parseDtcgTokens({ $type: 'color', bad: { $value: { colorSpace: 'srgb', components: [0.5, 0, 0], alpha: 0.5, hex: '#80000082' } } }),
    ).toThrow(/contradicting hex alpha/);
    expect(() =>
      parseDtcgTokens({ $type: 'dimension', neg: { $value: { value: -1, unit: 'px' } } }),
    ).toThrow(RangeError);

    // 4. Composite typography token: fontWeight [100, 1000] / normal / bold, lineHeight ratio (0, 10] & dimension > 0.
    const typoDoc = parseDtcgTokens({
      fs: { $type: 'dimension', $value: { value: 1, unit: 'rem' } },
      typo: {
        $type: 'typography',
        thin: { $value: { fontSize: '{fs}', fontWeight: 100, lineHeight: 10, fontFamily: ['Inter', 'sans-serif'] } },
        heavy: { $value: { fontSize: { value: 24, unit: 'px' }, fontWeight: 1000, lineHeight: { value: 32, unit: 'px' } } },
        named: { $value: { fontSize: { value: 16, unit: 'px' }, fontWeight: 'bold', lineHeight: 1.5 } },
      },
    });
    expect(typoDoc.tokens['typo.thin']).toMatchObject({ type: 'typography', fontSize: { value: 1, unit: 'rem' }, fontWeight: 100, lineHeight: 10 });
    expect(typoDoc.tokens['typo.heavy']).toMatchObject({ fontWeight: 1000, lineHeight: { value: 32, unit: 'px' } });
    expect(typoDoc.tokens['typo.named']).toMatchObject({ fontWeight: 700, lineHeight: 1.5 });
    expect(() =>
      parseDtcgTokens({ bad: { $type: 'typography', $value: { fontSize: { value: 16, unit: 'px' }, fontFamily: [''] } } }),
    ).toThrow(TypeError);

    for (const badTypo of [
      { fontSize: { value: 0, unit: 'px' } },
      { fontSize: { value: 16, unit: 'px' }, fontWeight: 99 },
      { fontSize: { value: 16, unit: 'px' }, fontWeight: 1001 },
      { fontSize: { value: 16, unit: 'px' }, lineHeight: 0 },
      { fontSize: { value: 16, unit: 'px' }, lineHeight: 10.1 },
      { fontSize: { value: 16, unit: 'px' }, lineHeight: { value: 0, unit: 'px' } },
    ]) {
      expect(() =>
        parseDtcgTokens({ bad: { $type: 'typography', $value: badTypo } }),
      ).toThrow(RangeError);
    }

    // 5. compileDtcgToLayoutSpecV2: remBase x pxToUnitScale conversion for iOS pt & 0-match error.
    const compiled = compileDtcgToLayoutSpecV2(
      {
        fs: { $type: 'dimension', $value: { value: 1, unit: 'rem' } },
        typo: { $type: 'typography', body: { $value: { fontSize: '{fs}', fontWeight: 'normal', lineHeight: 1.5 } } },
      },
      {
        version: 1,
        remBase: 16,
        sets: [
          {
            id: 'ios-type',
            platform: 'ios',
            scope: 'main',
            unit: 'pt',
            tolerance: 0.5,
            pxToUnitScale: 0.75,
            metrics: { fontSize: ['typo.*'] },
          },
        ],
      },
    );
    expect(compiled.spec.designTokens![0].values.fontSize).toEqual([12]); // 1rem * 16px * 0.75 = 12pt

    // 0 matched tokens throws deterministic RangeError; invalid mapping rejected by validateTokenMapping.
    expect(() =>
      compileDtcgToLayoutSpecV2(
        { sp: { $type: 'dimension', sm: { $value: { value: 8, unit: 'px' } } } },
        {
          version: 1,
          sets: [
            { id: 'none', platform: 'web', scope: 'main', unit: 'px', tolerance: 1, metrics: { spacing: ['missing.*'] } },
          ],
        },
      ),
    ).toThrow(/matched 0 dimension tokens/);

    expect(() => validateTokenMapping({ version: 2, sets: [] })).toThrow(RangeError);
  });
});

describe('core/tokens/v2/nearest & proofs: IEEE-754 noise protection, tie-breaking, and anti-spoofing proofs', () => {
  it('protects against IEEE-754 subtraction noise, preserves non-zero failing deltas, breaks ties to smaller token, and blocks getters', () => {
    // 1. IEEE-754 noise: 16.1 - 16.0 = 0.10000000000000142 MUST PASS with tolerance 0.1!
    const ieeeMatch = matchTokenValue([8, 16, 24], 16.1, 0.1);
    expect(ieeeMatch.passed).toBe(true);
    expect(ieeeMatch.nearest).toBe(16);

    // Non-noise deviation (16.05 vs 16 with tolerance 0) MUST FAIL (kills FLOAT_NOISE_EPSILON -> 0.1!).
    const tinyFail = matchTokenValue([8, 16, 24], 16.05, 0);
    expect(tinyFail.passed).toBe(false);
    expect(tinyFail.delta).toBe(0.05);

    // Exact bounds & middle hit + equidistant tie selects smaller token (12 between 8 and 16 -> 8).
    expect(findNearestToken([8, 16, 24], 8)).toEqual({ nearest: 8, delta: 0, absDelta: 0 });
    expect(findNearestToken([8, 16, 24], 24)).toEqual({ nearest: 24, delta: 0, absDelta: 0 });
    expect(findNearestToken([8, 16, 24], 16)).toEqual({ nearest: 16, delta: 0, absDelta: 0 });
    expect(findNearestToken([8, 16, 24], 4)).toEqual({ nearest: 8, delta: -4, absDelta: 4 });
    expect(findNearestToken([8, 16, 24], 30)).toEqual({ nearest: 24, delta: 6, absDelta: 6 });
    expect(findNearestToken([8, 16, 24], 12)).toEqual({ nearest: 8, delta: 4, absDelta: 4 });
    expect(findNearestToken([8, 16, 24], 12.01).nearest).toBe(16);

    // roundDeltaForTolerance / roundPreservingNonZero / formatMeasuredAgainstNearest knife-edges:
    expect(roundDeltaForTolerance(0, 0)).toBe(0);
    expect(roundDeltaForTolerance(0.004, 0.5)).toBe(0.004); // kills `rounded === 0` continue removal when !fails!
    expect(roundPreservingNonZero(0.0004, 0)).toBe(0.0004);
    expect(roundDeltaForTolerance(0.504, 0.5)).toBe(0.504);
    expect(roundDeltaForTolerance(0.5, 0.5)).toBe(0.5);
    expect(formatMeasuredAgainstNearest(8.504, 8, false, 0.5)).toBe(8.504);
    expect(formatMeasuredAgainstNearest(8.500001, 8, false, 0.5)).toBe(8.500001); // kills `Math.abs(diff) <= tolerance`!
    expect(formatMeasuredAgainstNearest(8.0041, 8.004, false, 0)).toBe(8.0041);
    expect(formatMeasuredAgainstNearest(8.004, 8, true, 0.5)).toBe(8);
    expect(findNearestToken([0, 8], 4 + 5e-10).nearest).toBe(0);
    expect(matchTokenValue([0], 1e-9, 0).delta).toBe(0);
    expect(matchTokenValue([0], 1e-9, 0).passed).toBe(true);
    expect(matchTokenValue([0], 0.5 + 1e-9, 0.5).passed).toBe(true);

    // prepareSortedScale deduplicates, sorts, handles empty array, and rejects getter-polluted arrays.
    expect(prepareSortedScale([])).toEqual([]);
    expect(prepareSortedScale([24, 8, 16, 8])).toEqual([8, 16, 24]);
    const poisonedScale = [8, 16];
    Object.defineProperty(poisonedScale, '0', { enumerable: true, get: () => 8 });
    expect(() => prepareSortedScale(poisonedScale)).toThrow(TypeError);
    expect(() => findNearestToken([], 8)).toThrow(RangeError);
    expect(() => matchTokenValue([8], 8, -0.1)).toThrow(RangeError);
  });

  it('refuses to mint PassedSpecProof on unverified/ambiguous/truncated/empty candidates and blocks delimiter collision spoofing', () => {
    const validBase: PassedProofCandidate = {
      viewKey: 'view-1',
      scopeId: 'scope-a',
      ruleId: 'rule-1',
      atomIds: ['b', 'a', 'a'],
      fact: 'fontSize',
      value: 16,
      verified: true,
    };

    const rejectedCases: PassedProofCandidate[] = [
      { ...validBase, verified: false },
      { ...validBase, ambiguous: true },
      { ...validBase, truncated: true },
      { ...validBase, viewKey: '' },
      { ...validBase, scopeId: '' },
      { ...validBase, ruleId: '' },
      { ...validBase, atomIds: [] },
    ];
    expect(buildPassedSpecProofs(rejectedCases)).toEqual([]);

    // Delimiter collision attempt: scopeId containing '|' or ',' MUST NOT collide with distinct view/scope/rule tuples.
    const proofs = buildPassedSpecProofs([
      { ...validBase, viewKey: 'v1', scopeId: 'a|b', ruleId: 'c' },
      { ...validBase, viewKey: 'v1', scopeId: 'a', ruleId: 'b|c' },
      { ...validBase, viewKey: 'v1', scopeId: 'a,b', ruleId: 'c' },
      { ...validBase, viewKey: 'v1', scopeId: 'a', ruleId: 'b,c' },
      // Duplicate of first entry with reversed/repeated atomIds deduplicates cleanly.
      { ...validBase, viewKey: 'v1', scopeId: 'a|b', ruleId: 'c', atomIds: ['a', 'b'] },
    ]);
    expect(proofs.length).toBe(4);
    expect(proofs[0].atomIds).toEqual(['a', 'b']);
    expect(proofs.every((p) => p.state === 'passed')).toBe(true);
  });
});
