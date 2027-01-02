import { describe, expect, it } from 'vitest';
import {
  compileDtcgToLayoutSpecV2,
  validateTokenMapping,
  type TokenMappingConfig,
} from '../../../src/core/tokens/v2/compile.js';
import { DTCG_FORMAT_VERSION, parseDtcgTokens } from '../../../src/core/tokens/v2/dtcg.js';
import {
  findNearestToken,
  formatMeasuredAgainstNearest,
  matchTokenValue,
  prepareSortedScale,
  roundDeltaForTolerance,
} from '../../../src/core/tokens/v2/nearest.js';
import { buildPassedSpecProofs } from '../../../src/core/tokens/v2/proofs.js';
import { normalizeHexColor, parseLayoutSpec } from '../../../src/core/tokens/v2/validate.js';

describe('L2 DTCG 2025.10 parsing & compilation: 32-hop aliases, composite typography, and explicit unit conversions', () => {
  it('resolves exact 32-hop alias chain cleanly while rejecting 33-hop chains and cycles', () => {
    // Build a valid 32-hop alias chain: step0 -> step1 -> ... -> step32 (dimension 16px)
    const chain32: Record<string, unknown> = {
      step32: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
    };
    for (let i = 31; i >= 0; i--) {
      chain32[`step${i}`] = { $value: `{step${i + 1}}` };
    }
    const parsed32 = parseDtcgTokens(chain32);
    const tok0 = parsed32.tokens['step0'];
    expect(tok0).toBeDefined();
    expect(tok0.type).toBe('dimension');
    if (tok0.type !== 'dimension') throw new Error('Expected dimension token');
    expect(tok0.value).toBe(16);
    expect(tok0.unit).toBe('px');

    // 33-hop chain exceeds MAX_ALIAS_HOPS (32) -> throws RangeError
    const chain33: Record<string, unknown> = {
      ...chain32,
      tooDeep: { $value: '{step0}' },
    };
    expect(() => parseDtcgTokens(chain33)).toThrow(RangeError);

    // Direct alias cycle throws RangeError
    expect(() =>
      parseDtcgTokens({
        a: { $value: '{b}' },
        b: { $value: '{a}' },
      }),
    ).toThrow(RangeError);
  });

  it('compiles composite $type:"typography", $root, .* selectors, and requires explicit remBase & pxToUnitScale', () => {
    const dtcgDoc = {
      spacing: {
        $type: 'dimension',
        $root: { $value: { value: 8, unit: 'px' } },
        md: { $value: { value: 1, unit: 'rem' } },
        lg: { $value: { value: 24, unit: 'px' } },
      },
      type: {
        body: {
          $type: 'typography',
          $value: {
            fontFamily: 'Inter',
            fontSize: { value: 14, unit: 'px' },
            fontWeight: 400,
            lineHeight: 1.5,
          },
        },
        heading: {
          $type: 'typography',
          $value: {
            fontFamily: 'Inter',
            fontSize: { value: 1.5, unit: 'rem' },
            fontWeight: 600,
            lineHeight: 1.25,
          },
        },
      },
      brand: {
        primary: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.086, 0.467, 1] } },
      },
    };

    // Missing remBase when compiling rem tokens MUST throw (never silently assume 16!)
    const missingRemMapping: TokenMappingConfig = {
      version: 1,
      sets: [
        {
          id: 'web-main',
          platform: 'web',
          scope: '*',
          unit: 'px',
          tolerance: 0.5,
          metrics: { spacing: ['spacing.*'] },
        },
      ],
    };
    expect(() => compileDtcgToLayoutSpecV2(dtcgDoc, missingRemMapping)).toThrow(RangeError);

    // Missing pxToUnitScale when compiling CSS px/rem to Android dp MUST throw (never assume 1:1!)
    const missingScaleMapping: TokenMappingConfig = {
      version: 1,
      remBase: 16,
      sets: [
        {
          id: 'android-main',
          platform: 'android',
          scope: '*',
          unit: 'dp',
          tolerance: 0.5,
          metrics: { spacing: ['spacing.*'] },
        },
      ],
    };
    expect(() => compileDtcgToLayoutSpecV2(dtcgDoc, missingScaleMapping)).toThrow(RangeError);

    // Complete explicit mapping for both Web (px) & Android (dp with explicit pxToUnitScale: 1)
    const validMapping: TokenMappingConfig = {
      version: 1,
      remBase: 16,
      sets: [
        {
          id: 'web-tokens',
          platform: 'web',
          scope: '*',
          unit: 'px',
          tolerance: 0.5,
          metrics: {
            spacing: ['spacing', 'spacing.*'],
            fontSize: ['type.body', 'type.heading'],
          },
          brandColors: ['brand.primary'],
        },
        {
          id: 'android-tokens',
          platform: 'android',
          scope: '*',
          unit: 'dp',
          tolerance: 0.5,
          pxToUnitScale: 1,
          metrics: { spacing: ['spacing.'] },
        },
      ],
    };
    const compiled = compileDtcgToLayoutSpecV2(dtcgDoc, validMapping);
    expect(DTCG_FORMAT_VERSION).toBe('2025.10');
    expect(compiled.formatVersion).toBe('2025.10');
    expect(compiled.spec.version).toBe(2);
    expect(compiled.spec.designTokens).toHaveLength(2);
    expect(compiled.spec.designTokens![0].values.spacing).toEqual([8, 16, 24]);
    expect(compiled.spec.designTokens![0].values.fontSize).toEqual([14, 24]);
    expect(compiled.spec.designTokens![0].brandColors).toHaveLength(1);
    expect(compiled.spec.designTokens![1].values.spacing).toEqual([8, 16, 24]);

    // validateTokenMapping rejects bad version, unit mismatch, empty sets, missing metrics/brandColors
    expect(() => validateTokenMapping({ version: 2, sets: validMapping.sets })).toThrow(RangeError);
    expect(() => validateTokenMapping({ version: 1, remBase: 0, sets: validMapping.sets })).toThrow(RangeError);
    expect(() => validateTokenMapping({ version: 1, sets: [] })).toThrow(RangeError);
    expect(() =>
      validateTokenMapping({
        version: 1,
        sets: [{ id: 'bad', platform: 'web', scope: '*', unit: 'dp', tolerance: 0.5, metrics: { spacing: ['a'] } }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      validateTokenMapping({
        version: 1,
        sets: [{ id: 'bad', platform: 'web', scope: '*', unit: 'px', tolerance: 0.5 }],
      }),
    ).toThrow(RangeError);
  });
});

describe('L2 nearest.ts, proofs.ts, and validate.ts: precision, proof honesty, and schema defense', () => {
  it('nearest.ts never rounds failing values into passing intervals, breaks midpoint ties downward, and rejects accessors', () => {
    // roundDeltaForTolerance & formatMeasuredAgainstNearest precision
    expect(roundDeltaForTolerance(0, 0)).toBe(0);
    expect(roundDeltaForTolerance(0.504, 0.5)).toBe(0.504); // MUST NOT round down to 0.5!
    expect(roundDeltaForTolerance(0.004, 0)).toBe(0.004);   // MUST NOT collapse to 0!
    expect(formatMeasuredAgainstNearest(8.504, 8, false, 0.5)).toBe(8.504);
    expect(formatMeasuredAgainstNearest(8.0041, 8.004, false, 0)).toBe(8.0041);
    expect(formatMeasuredAgainstNearest(8.234, 8, true, 0.5)).toBe(8.23);

    // prepareSortedScale deduplicates and rejects accessor elements
    expect(prepareSortedScale([16, 8, 8, 24, 4])).toEqual([4, 8, 16, 24]);
    expect(prepareSortedScale([])).toEqual([]);
    const getterArr = [4, 8];
    Object.defineProperty(getterArr, '1', { get: () => 8, enumerable: true });
    expect(() => prepareSortedScale(getterArr)).toThrow(TypeError);

    // findNearestToken exact midpoint tie picks smaller token (12 between [8, 16] -> 8)
    const scale = [8, 16, 24];
    expect(findNearestToken(scale, 12)).toEqual({ nearest: 8, delta: 4, absDelta: 4 });
    expect(findNearestToken(scale, 4)).toEqual({ nearest: 8, delta: -4, absDelta: 4 });
    expect(findNearestToken(scale, 30)).toEqual({ nearest: 24, delta: 6, absDelta: 6 });
    expect(findNearestToken(scale, 16)).toEqual({ nearest: 16, delta: 0, absDelta: 0 });
    expect(() => findNearestToken([], 8)).toThrow(RangeError);
    expect(() => findNearestToken(scale, Number.NaN)).toThrow(RangeError);

    // matchTokenValue float epsilon & negative tolerance guard
    expect(matchTokenValue(scale, 8.5 + 1e-11, 0.5).passed).toBe(true);
    expect(matchTokenValue(scale, 8.504, 0.5)).toEqual({ nearest: 8, delta: 0.504, absDelta: expect.closeTo(0.504, 6), passed: false });
    expect(() => matchTokenValue(scale, 8, -0.1)).toThrow(RangeError);
  });

  it('buildPassedSpecProofs drops unverified/ambiguous/truncated/empty candidates and deduplicates canonically', () => {
    const proofs = buildPassedSpecProofs([
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r2', atomIds: ['b', 'a', 'b'], fact: 'fontSize', value: 14, verified: true },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r2', atomIds: ['a', 'b'], fact: 'fontSize', value: 14, verified: true }, // dup!
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r1', atomIds: ['c'], fact: 'controlHeight', value: 36, verified: true },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r-unv', atomIds: ['x'], fact: 'fontSize', value: 14, verified: false },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r-amb', atomIds: ['x'], fact: 'fontSize', value: 14, verified: true, ambiguous: true },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r-trc', atomIds: ['x'], fact: 'fontSize', value: 14, verified: true, truncated: true },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r-emp', atomIds: [], fact: 'fontSize', value: 14, verified: true },
      { viewKey: '', scopeId: 's1', ruleId: 'r-nov', atomIds: ['x'], fact: 'fontSize', value: 14, verified: true },
    ]);

    expect(proofs).toEqual([
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r1', atomIds: ['c'], state: 'passed', fact: 'controlHeight', value: 36 },
      { viewKey: 'v1', scopeId: 's1', ruleId: 'r2', atomIds: ['a', 'b'], state: 'passed', fact: 'fontSize', value: 14 },
    ]);
  });

  it('normalizeHexColor and parseLayoutSpec enforce hex forms, duplicate ID rejection, and prototype-pollution defense', () => {
    expect(normalizeHexColor('#AbC')).toBe('#aabbcc');
    expect(normalizeHexColor('#AbCf')).toBe('#aabbcc');
    expect(normalizeHexColor('#AbC8')).toBe('#aabbcc88');
    expect(normalizeHexColor('#112233ff')).toBe('#112233');
    expect(normalizeHexColor('#11223380')).toBe('#11223380');
    expect(() => normalizeHexColor('#12345')).toThrow(RangeError);
    expect(() => normalizeHexColor(123)).toThrow(TypeError);

    // Duplicate designToken IDs throw RangeError
    expect(() =>
      parseLayoutSpec({
        version: 2,
        designTokens: [
          { id: 'dup', platform: 'web', scope: { regionId: 'a' }, unit: 'px', tolerance: 0.5, values: { spacing: [8] } },
          { id: 'dup', platform: 'web', scope: { regionId: 'b' }, unit: 'px', tolerance: 0.5, values: { spacing: [16] } },
        ],
      }),
    ).toThrow(RangeError);

    // Overlapping designToken scopes on same platform & metric throw RangeError
    expect(() =>
      parseLayoutSpec({
        version: 2,
        designTokens: [
          { id: 'set-1', platform: 'web', scope: '*', unit: 'px', tolerance: 0.5, values: { spacing: [8] } },
          { id: 'set-2', platform: 'web', scope: { regionId: 'main' }, unit: 'px', tolerance: 0.5, values: { spacing: [12] } },
        ],
      }),
    ).toThrow(RangeError);

    // Prototype pollution key rejected cleanly
    const polluted = JSON.parse('{"version":2,"__proto__":{"polluted":true}}');
    expect(() => parseLayoutSpec(polluted)).toThrow();

    // Invalid convention parameters rejected by validate-conventions
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { maxTextLines: [{ scope: '*', maxLines: 0 }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { darkSurfaceSlots: [{ scope: '*', maxLuminance: 1.5 }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { equalWidthGroups: [{ scope: '*', minGroupSize: 1 }] },
      }),
    ).toThrow(RangeError);
  });
});
