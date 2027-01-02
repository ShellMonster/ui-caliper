import { describe, expect, it } from 'vitest';
import {
  assertNonOverlappingWidthRanges,
  assertRecordKeys,
  validateLayoutSpecRules,
  validatePageMarginConfig,
} from '../../../src/core/spec-validation.js';
import {
  canonicalizeScope,
  matchesCanonicalScopeToken,
  normalizeHexColor,
  parseLayoutSpec,
  scopesCanOverlap,
} from '../../../src/core/tokens/v2/validate.js';
import {
  validateDarkSurfaceSlotConvention,
  validateEdgeToEdgeSurfaceConvention,
  validateEqualWidthGroupConvention,
  validateMaxTextLinesConvention,
  validateSiblingSpacingConvention,
} from '../../../src/core/tokens/v2/validate-conventions.js';

function makeValidRule(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rule-1',
    platform: 'web',
    scope: 'main',
    reference: 'viewport',
    pageMargin: { unit: 'px', exact: 24, tolerance: 2 },
    ...overrides,
  };
}

describe('spec-validation & tokens/v2/validate: prototype/symbol/getter/sparse zero-tolerance defense', () => {
  it('rejects non-plain objects, Symbol keys, prototype keys, getters, sparse arrays, and unknown fields across parseLayoutSpec and validateLayoutSpecRules', () => {
    // 1. Prototype-inherited object (Object.create(proto)).
    const protoSpec = Object.create({ version: 2, rules: [makeValidRule()] });
    expect(() => parseLayoutSpec(protoSpec)).toThrow(TypeError);
    expect(() => assertRecordKeys(protoSpec, 'spec', ['version', 'rules'])).toThrow(/must be a plain object/);

    // 2. Symbol key on root and nested objects.
    const symSpec: Record<string | symbol, unknown> = { version: 2, rules: [makeValidRule()] };
    symSpec[Symbol('sneaky')] = true;
    expect(() => parseLayoutSpec(symSpec)).toThrow(TypeError);
    expect(() => parseLayoutSpec(symSpec)).toThrow(/must not contain symbol keys/);

    // 3. Own prototype-pollution keys (__proto__, constructor, prototype).
    for (const badKey of ['__proto__', 'constructor', 'prototype']) {
      const poisoned = Object.defineProperty(
        { version: 2, rules: [makeValidRule()] },
        badKey,
        { value: {}, enumerable: true, configurable: true },
      );
      expect(() => parseLayoutSpec(poisoned)).toThrow(TypeError);
      expect(() => parseLayoutSpec(poisoned)).toThrow(/Forbidden prototype key/);
    }

    // 4. Accessor getter property on spec root, rule, and array element.
    const getterSpec: Record<string, unknown> = { version: 2 };
    Object.defineProperty(getterSpec, 'rules', {
      enumerable: true,
      get: () => [makeValidRule()],
    });
    expect(() => parseLayoutSpec(getterSpec)).toThrow(TypeError);
    expect(() => parseLayoutSpec(getterSpec)).toThrow(/Accessor property/);

    const getterRule = makeValidRule();
    Object.defineProperty(getterRule, 'id', { enumerable: true, get: () => 'r1' });
    expect(() => validateLayoutSpecRules([getterRule], 'rules')).toThrow(/Accessor property/);

    // 5. Sparse array in designTokens values & conventions arrays.
    const sparseNums = new Array<number>(3);
    sparseNums[0] = 8;
    sparseNums[2] = 16;
    expect(() =>
      parseLayoutSpec({
        version: 2,
        designTokens: [
          {
            id: 'tok-sparse',
            platform: 'web',
            scope: 'main',
            unit: 'px',
            tolerance: 1,
            values: { spacing: sparseNums },
          },
        ],
      }),
    ).toThrow(RangeError);

    expect(() =>
      validateSiblingSpacingConvention({ allowedGaps: sparseNums }, 'conv.siblingSpacing[0]'),
    ).toThrow(/Missing or inherited array element/);

    // 6. Unknown extra fields rejected at root, rule, and pageMargin levels.
    expect(() =>
      parseLayoutSpec({ version: 2, rules: [makeValidRule()], extraRoot: 1 }),
    ).toThrow(/Unknown field/);
    expect(() =>
      validateLayoutSpecRules([makeValidRule({ bogusProp: 123 })], 'rules'),
    ).toThrow(/Unknown field/);
    expect(() =>
      validatePageMarginConfig({ unit: 'px', exact: 16, unknownEdge: 4 }, 'web', 'pm'),
    ).toThrow(/Unknown field/);
  });

  it('enforces scope canonicalization, width range non-overlap, pageMargin exclusivity, platform unit binding, and hex normalization', () => {
    // Scope canonicalization & overlap rules: bare vs typed prefixes.
    const allScope = canonicalizeScope('*');
    const bareMain = canonicalizeScope('main');
    const typedTestId = canonicalizeScope('testId:main');
    const objTestId = canonicalizeScope({ testId: 'main' });
    const typedRegion = canonicalizeScope({ regionId: 'main' });
    const typedOther = canonicalizeScope({ testId: 'bar:main' });

    expect(typedTestId.key).toBe(objTestId.key);
    expect(scopesCanOverlap(allScope, typedTestId)).toBe(true);
    expect(scopesCanOverlap(bareMain, typedTestId)).toBe(true);
    expect(scopesCanOverlap(typedTestId, typedRegion)).toBe(false);
    // Bare "main" must NEVER loose-suffix match "bar:main".
    expect(scopesCanOverlap(bareMain, typedOther)).toBe(false);

    expect(matchesCanonicalScopeToken(bareMain, 'testId:main')).toBe(true);
    expect(matchesCanonicalScopeToken(typedTestId, 'testId:main')).toBe(true);
    expect(matchesCanonicalScopeToken(typedTestId, 'regionId:main')).toBe(false);
    expect(matchesCanonicalScopeToken(bareMain, 'testId:bar:main')).toBe(false);

    // Adjacent width ranges [0, 768) and [768, 1440) are valid; [0, 768.1) and [768, 1440) overlap -> RangeError.
    expect(() =>
      validateLayoutSpecRules(
        [
          makeValidRule({ id: 'r-sm', width: { min: 0, maxExclusive: 768 } }),
          makeValidRule({ id: 'r-lg', width: { min: 768, maxExclusive: 1440 } }),
        ],
        'rules',
      ),
    ).not.toThrow();

    expect(() =>
      validateLayoutSpecRules(
        [
          makeValidRule({ id: 'r-sm', width: { min: 0, maxExclusive: 768.1 } }),
          makeValidRule({ id: 'r-lg', width: { min: 768, maxExclusive: 1440 } }),
        ],
        'rules',
      ),
    ).toThrow(RangeError);
    expect(() =>
      assertNonOverlappingWidthRanges(
        new Map([
          [
            'k',
            [
              { min: 0, max: 768.1, path: 'rules[0]' },
              { min: 768, max: 1440, path: 'rules[1]' },
            ],
          ],
        ]),
      ),
    ).toThrow(/overlaps/);

    // pageMargin: exact vs startMin/startMax exclusivity & min > max rejection.
    expect(() =>
      validatePageMarginConfig({ unit: 'px', exact: 16, startMin: 12 }, 'web', 'pm'),
    ).toThrow(/requires either exact or min\/max bounds/);
    expect(() =>
      validatePageMarginConfig({ unit: 'px' }, 'web', 'pm'),
    ).toThrow(/requires either exact or min\/max bounds/);
    expect(() =>
      validatePageMarginConfig({ unit: 'px', startMin: 24, startMax: 16 }, 'web', 'pm'),
    ).toThrow(/startMin must not exceed startMax/);
    expect(() =>
      validatePageMarginConfig({ unit: 'px', endMin: 32, endMax: 16 }, 'web', 'pm'),
    ).toThrow(/endMin must not exceed endMax/);

    // Four-platform unit binding (web->px, android->dp, ios/macos->pt).
    const unitMatrix = [
      ['web', 'px', 'dp'],
      ['android', 'dp', 'px'],
      ['ios', 'pt', 'px'],
      ['macos', 'pt', 'dp'],
    ] as const;
    for (const [platform, goodUnit, badUnit] of unitMatrix) {
      expect(() =>
        validatePageMarginConfig({ unit: goodUnit, exact: 16 }, platform, 'pm'),
      ).not.toThrow();
      expect(() =>
        validatePageMarginConfig({ unit: badUnit, exact: 16 }, platform, 'pm'),
      ).toThrow(new RegExp(`unit must be ${goodUnit} for ${platform}`));
    }

    // Hex normalization: 3/4/6/8 digits (opaque collapses to 6 digits, non-opaque preserves 8 digits).
    expect(normalizeHexColor('#AbC')).toBe('#aabbcc');
    expect(normalizeHexColor('#AbCf')).toBe('#aabbcc');
    expect(normalizeHexColor('#AbC8')).toBe('#aabbcc88');
    expect(normalizeHexColor('#112233')).toBe('#112233');
    expect(normalizeHexColor('#112233FF')).toBe('#112233');
    expect(normalizeHexColor('#11223300')).toBe('#11223300');
    expect(() => normalizeHexColor('#12345')).toThrow(RangeError);
    expect(() => normalizeHexColor(123456)).toThrow(TypeError);
  });

  it('rejects inverted min>max bounds and invalid parameters across all 10 site convention types', () => {
    // 1 & 2. drawerActions / modalActions minGap > maxGap.
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: {
          drawerActions: { slot: 'footer-end', minGapPx: 24, maxGapPx: 12 },
        },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: {
          modalActions: { slot: 'footer-end', minGapPx: 20, maxGapPx: 8 },
        },
      }),
    ).toThrow(RangeError);

    // 3. formLabels invalid layout / colon policy.
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { formLabels: { layout: 'diagonal' as never } },
      }),
    ).toThrow(RangeError);

    // 4. typographyRoles invalid min/max line-height or font size.
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: {
          typographyRoles: [
            { role: 'body-prose', minLineHeightRatio: 2.0, maxLineHeightRatio: 1.2 },
          ],
        },
      }),
    ).toThrow(RangeError);

    // 5. controlHeights minVisualHeight > maxVisualHeight.
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: {
          controlHeights: [{ role: 'button', minVisualHeight: 48, maxVisualHeight: 32 }],
        },
      }),
    ).toThrow(RangeError);

    // 6. siblingSpacing minGap > maxGap and missing expectations.
    expect(() =>
      validateSiblingSpacingConvention({ minGap: 24, maxGap: 8 }, 'conv.siblingSpacing[0]'),
    ).toThrow(/minGap must not exceed maxGap/);
    expect(() =>
      validateSiblingSpacingConvention({ axis: 'vertical' }, 'conv.siblingSpacing[0]'),
    ).toThrow(/must specify at least one/);

    // 7. maxTextLines bounds [1, 20].
    expect(() =>
      validateMaxTextLinesConvention({ maxLines: 0 }, 'conv.maxTextLines[0]'),
    ).toThrow(/integer in \[1, 20\]/);
    expect(() =>
      validateMaxTextLinesConvention({ maxLines: 21 }, 'conv.maxTextLines[0]'),
    ).toThrow(/integer in \[1, 20\]/);
    expect(validateMaxTextLinesConvention({ maxLines: 3, role: 'card-title' }, 'm').maxLines).toBe(3);

    // 8. edgeToEdgeSurfaces duplicate edge & empty edges.
    expect(() =>
      validateEdgeToEdgeSurfaceConvention({ scope: 'hero', edges: ['top', 'top'] }, 'e'),
    ).toThrow(/duplicate edge/);
    expect(() =>
      validateEdgeToEdgeSurfaceConvention({ scope: 'hero', edges: [] }, 'e'),
    ).toThrow(/non-empty array/);

    // 9. darkSurfaceSlots luminance [0.05, 0.9], whitePatchRatio (0, 1], missing criteria.
    expect(() =>
      validateDarkSurfaceSlotConvention({ scope: 'panel', maxLuminance: 0.04 }, 'd'),
    ).toThrow(/in \[0\.05, 0\.9\]/);
    expect(() =>
      validateDarkSurfaceSlotConvention({ scope: 'panel', maxWhitePatchRatio: 0 }, 'd'),
    ).toThrow(/in \(0, 1\]/);
    expect(() =>
      validateDarkSurfaceSlotConvention({ scope: 'panel' }, 'd'),
    ).toThrow(/must specify forbidLightBackground/);

    // 10. equalWidthGroups minGroupSize [2, 32] and invalid role.
    expect(() =>
      validateEqualWidthGroupConvention({ minGroupSize: 1 }, 'eq'),
    ).toThrow(/integer in \[2, 32\]/);
    expect(() =>
      validateEqualWidthGroupConvention({ role: 'not-a-role' }, 'eq'),
    ).toThrow(/must be one of/);
    expect(validateEqualWidthGroupConvention({ role: 'button-solid', minGroupSize: 2, tolerance: 2 }, 'eq').minGroupSize).toBe(2);
  });
});
