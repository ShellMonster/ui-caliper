import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileDtcgToLayoutSpecV2 } from '../../../src/core/tokens/v2/compile.js';
import { parseDtcgTokens } from '../../../src/core/tokens/v2/dtcg.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import { findNearestToken, matchTokenValue, prepareSortedScale } from '../../../src/core/tokens/v2/nearest.js';
import { buildPassedSpecProofs } from '../../../src/core/tokens/v2/proofs.js';
import type { LayoutSpecV2Document } from '../../../src/core/tokens/v2/types.js';
import { parseInputSpec, validateLayoutSpecV2 } from '../../../src/core/tokens/v2/validate.js';
import { importTokens } from '../../../src/interfaces/tokens/import.js';

describe('L2 LayoutSpecV2 Validation & Nearest Matcher', () => {
  it('validates LayoutSpecV2 with designTokens and single-view conventions', () => {
    const spec: LayoutSpecV2Document = {
      version: 2,
      rules: [
        {
          id: 'web-desktop-margin',
          platform: 'web',
          scope: 'main',
          reference: 'viewport',
          width: { min: 1024 },
          pageMargin: { unit: 'px', exact: 24, tolerance: 2 },
        },
      ],
      designTokens: [
        {
          id: 'web-tokens',
          platform: 'web',
          scope: 'page',
          unit: 'px',
          tolerance: 1,
          values: {
            spacing: [4, 8, 12, 16, 24],
            borderRadius: [4, 6, 8],
            fontSize: [12, 14, 16, 20],
            controlHeight: [32, 36, 40],
          },
          brandColors: ['#4753db', '#0f172a'],
        },
      ],
      conventions: {
        drawerActions: {
          id: 'drawer-footer',
          platform: 'web',
          slot: 'footer-right',
          primarySide: 'right',
          minGapPx: 8,
          tolerance: 0.5,
          unit: 'px',
        },
        modalActions: {
          slot: ['footer-end', 'footer-between'],
          primarySide: 'end',
          minGapPx: 8,
        },
        formLabels: {
          layout: 'horizontal-end',
          colon: 'required',
        },
      },
    };
    expect(() => validateLayoutSpecV2(spec)).not.toThrow();
    expect(parseInputSpec(spec)).toEqual(spec);
  });

  it('rejects unit mismatches, negatives, non-finite numbers, prototype keys, and exceeding caps', () => {
    // Unit mismatch: android requires dp
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'bad-unit',
            platform: 'android',
            scope: 'page',
            unit: 'px',
            tolerance: 1,
            values: { spacing: [8, 16] },
          },
        ],
      }),
    ).toThrow(/unit must be dp/);

    // Negative / NaN
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'neg',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 1,
            values: { spacing: [-4, 8] },
          },
        ],
      }),
    ).toThrow(/non-negative/);

    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'nan',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: Number.NaN,
            values: { spacing: [8] },
          },
        ],
      }),
    ).toThrow(/non-negative/);

    // Prototype key injection via JSON.parse
    const protoPolluted = JSON.parse('{"version":2,"rules":[],"designTokens":[],"__proto__":{"polluted":true}}');
    expect(() => validateLayoutSpecV2(protoPolluted)).toThrow(/Forbidden prototype key/);

    // > 256 values per metric
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'too-many-values',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 1,
            values: { spacing: Array.from({ length: 257 }, (_, i) => i) },
          },
        ],
      }),
    ).toThrow(/256/);

    // > 8,192 total numeric token values
    const sets = Array.from({ length: 33 }, (_, i) => ({
      id: `set-${i}`,
      platform: 'web' as const,
      scope: 'page',
      unit: 'px' as const,
      tolerance: 1,
      values: { spacing: Array.from({ length: 250 }, (_, j) => j) },
    }));
    expect(() => validateLayoutSpecV2({ version: 2, rules: [], designTokens: sets })).toThrow(/8192|8,192/);
  });

  it('binary-searches nearest token with smaller tie-break and strict |delta| > tolerance', () => {
    const scale = prepareSortedScale([16, 4, 8, 24, 8]);
    expect(scale).toEqual([4, 8, 16, 24]);

    // Tie between 8 and 16 -> 12 must pick smaller value 8, delta = +4
    expect(findNearestToken(scale, 12)).toEqual({ nearest: 8, delta: 4, absDelta: 4 });
    // Strict tolerance boundary: |delta| === tolerance passes; |delta| > tolerance fails
    expect(matchTokenValue(scale, 9, 1)).toEqual({ nearest: 8, delta: 1, absDelta: 1, passed: true });
    expect(matchTokenValue(scale, 9.01, 1).passed).toBe(false);
    // Negative delta
    expect(matchTokenValue(scale, 14, 1)).toEqual({ nearest: 16, delta: -2, absDelta: 2, passed: false });
  });
});

describe('W3C DTCG 2025.10 Compiler', () => {
  it('resolves inherited $type, $root, {alias}, local JSON Pointer $ref, and explicit remBase/platform scale', () => {
    const dtcg = {
      spacing: {
        $type: 'dimension',
        $root: { $value: { value: 8, unit: 'px' } },
        sm: { $value: '{spacing}' },
        md: { $value: { value: 1, unit: 'rem' } },
        lg: { $ref: '#/spacing/md/$value' },
      },
      brand: {
        $type: 'color',
        primary: {
          $value: { colorSpace: 'srgb', components: [0.2784, 0.3255, 0.8588], hex: '#4753DB' },
        },
        cta: { $value: '{brand.primary}' },
      },
    };

    const parsed = parseDtcgTokens(dtcg);
    expect(parsed.formatVersion).toBe('2025.10');
    expect(parsed.tokens['spacing.sm']).toMatchObject({ type: 'dimension', value: 8, unit: 'px' });
    expect(parsed.tokens['spacing.lg']).toMatchObject({ type: 'dimension', value: 1, unit: 'rem' });
    expect(parsed.tokens['brand.cta']).toMatchObject({ type: 'color', hex: '#4753db' });

    const mapping = {
      version: 1,
      remBase: 16,
      sets: [
        {
          id: 'web-main',
          platform: 'web',
          scope: 'page',
          unit: 'px',
          tolerance: 1,
          metrics: { spacing: ['spacing.*'] },
          brandColors: ['brand.cta'],
        },
        {
          id: 'android-main',
          platform: 'android',
          scope: 'page',
          unit: 'dp',
          tolerance: 1,
          pxToUnitScale: 1,
          metrics: { spacing: ['spacing.*'] },
        },
      ],
    };

    const compiled = compileDtcgToLayoutSpecV2(dtcg, mapping);
    expect(compiled.spec.version).toBe(2);
    expect(compiled.spec.designTokens[0].values.spacing).toEqual([8, 16]);
    expect(compiled.spec.designTokens[0].brandColors).toEqual(['#4753db']);
    expect(compiled.spec.designTokens[1].unit).toBe('dp');
    expect(compiled.spec.designTokens[1].values.spacing).toEqual([8, 16]);
  });

  it('rejects cycles (3-color DFS), $extends, composite types, external $ref, missing remBase, and implicit px->dp', () => {
    // Cycle
    expect(() =>
      parseDtcgTokens({
        a: { $type: 'dimension', $value: '{b}' },
        b: { $type: 'dimension', $value: '{a}' },
      }),
    ).toThrow(/Circular DTCG reference/);

    // $extends
    expect(() =>
      parseDtcgTokens({
        base: { $extends: '{other}', x: { $type: 'dimension', $value: { value: 8, unit: 'px' } } },
      }),
    ).toThrow(/\$extends/);

    // Composite type
    expect(() =>
      parseDtcgTokens({
        cardShadow: { $type: 'shadow', $value: {} },
      }),
    ).toThrow(/Unsupported DTCG token \$type/);

    // External $ref
    expect(() =>
      parseDtcgTokens({
        bad: { $type: 'dimension', $ref: 'https://example.com/tokens.json#/a' },
      }),
    ).toThrow(/External or non-local/);

    // Unknown dimension unit
    expect(() =>
      parseDtcgTokens({
        badUnit: { $type: 'dimension', $value: { value: 2, unit: 'vw' } },
      }),
    ).toThrow(/Unsupported DTCG dimension unit/);

    // Missing explicit remBase (never guesses 16)
    expect(() =>
      compileDtcgToLayoutSpecV2(
        { sp: { $type: 'dimension', md: { $value: { value: 1, unit: 'rem' } } } },
        {
          version: 1,
          sets: [
            { id: 'w', platform: 'web', scope: 'page', unit: 'px', tolerance: 1, metrics: { spacing: ['sp.*'] } },
          ],
        },
      ),
    ).toThrow(/remBase/);

    // Missing explicit pxToUnitScale for Android dp (never auto-converts px to dp)
    expect(() =>
      compileDtcgToLayoutSpecV2(
        { sp: { $type: 'dimension', md: { $value: { value: 8, unit: 'px' } } } },
        {
          version: 1,
          sets: [
            { id: 'a', platform: 'android', scope: 'page', unit: 'dp', tolerance: 1, metrics: { spacing: ['sp.*'] } },
          ],
        },
      ),
    ).toThrow(/pxToUnitScale/);
  });
});

describe('L2 evaluateTokensV2 (Discrete Tokens, Conventions & PassedProofs)', () => {
  const baseSpec: LayoutSpecV2Document = {
    version: 2,
    rules: [],
    designTokens: [
      {
        id: 'web-tokens',
        platform: 'web',
        scope: 'page',
        unit: 'px',
        tolerance: 1,
        values: {
          spacing: [4, 8, 16, 24],
          borderRadius: [6, 12],
        },
        brandColors: ['#4753db'],
      },
    ],
    conventions: {
      drawerActions: {
        id: 'drawer-actions',
        slot: 'footer-end',
        primarySide: 'end',
        minGapPx: 8,
        tolerance: 0.5,
      },
      formLabels: {
        id: 'form-labels',
        layout: 'horizontal-end',
        colon: 'required',
      },
    },
  };

  it('detects drawer inline-form-left & 0px gap violations, supports RTL, and emits PassedProofs only for verified passes', () => {
    const res = evaluateTokensV2({
      spec: baseSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1440,
      direction: 'ltr',
      viewKey: 'view-1',
      scopeId: 'doc:0',
      samples: [
        { metric: 'spacing', value: 8, atomId: 'A-1' },
        { metric: 'spacing', value: 11, atomId: 'A-2' }, // nearest 8, delta +3 > 1 -> violation
        { metric: 'borderRadius', value: 12, atomId: 'A-card-pass' }, // passed -> emits proof
        { metric: 'borderRadius', value: 15, atomId: 'A-card-fail' }, // failed -> 0 proof
      ],
      brandColorSamples: [
        { color: '#4753DB', atomId: 'A-brand-ok' }, // passed -> emits proof
        { color: '#ff00aa', atomId: 'A-brand-bad' }, // failed -> 0 proof
      ],
      actionBars: [
        {
          containerKind: 'drawer',
          containerId: '#member-drawer',
          direction: 'ltr',
          physicalSlot: 'inline-form-left',
          primaryPhysicalSide: 'right',
          gapPx: 0,
          atomIds: ['A-cancel', 'A-submit'],
        },
      ],
      formLabels: [
        {
          containerId: '#member-form',
          layout: 'horizontal-neutral', // equal-width labels -> must NOT false-positive against horizontal-end
          colonRatio: 1,
          pairCount: 4,
          atomIds: ['L-1', 'L-2', 'L-3', 'L-4'],
        },
      ],
    });

    // Token violations: A-2 spacing, A-card-fail borderRadius, A-brand-bad brandColor
    const tokenViolations = res.violations.filter((v) => v.basis === 'project-token-spec');
    expect(tokenViolations).toHaveLength(3);

    // Convention violations: drawer slot (inline-form-start vs footer-end) + minGap (0 vs 8)
    const convViolations = res.violations.filter((v) => v.basis === 'project-convention-spec');
    expect(convViolations.map((v) => v.metric)).toEqual(['slot', 'minGap']);
    expect(convViolations[0]).toMatchObject({ measured: 'inline-form-start', expected: 'footer-end' });
    expect(convViolations[1]).toMatchObject({ measured: 0, expected: 8, delta: -8 });

    // PassedProofs strictly exclude failed items!
    expect(res.passedProofs).toHaveLength(2);
    expect(res.passedProofs.map((p) => `${p.fact}:${p.atomIds.join(',')}:${p.value}`)).toEqual([
      'borderRadius:A-card-pass:12',
      'brandColor:A-brand-ok:#4753db',
    ]);

    // RTL check: in RTL, physical footer-left === logical footer-end, physical left === logical end
    const rtlRes = evaluateTokensV2({
      spec: baseSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1440,
      direction: 'rtl',
      viewKey: 'view-rtl',
      scopeId: 'doc:0',
      actionBars: [
        {
          containerKind: 'drawer',
          containerId: '#rtl-drawer',
          direction: 'rtl',
          physicalSlot: 'footer-left',
          primaryPhysicalSide: 'left',
          gapPx: 8,
          atomIds: ['A-submit', 'A-cancel'],
        },
      ],
    });
    expect(rtlRes.violations).toEqual([]);

    // Truncated input emits 0 proofs and records specSkips
    const truncRes = evaluateTokensV2({
      spec: baseSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1440,
      viewKey: 'view-trunc',
      scopeId: 'doc:0',
      samples: [{ metric: 'borderRadius', value: 12, atomId: 'A-1' }],
      brandColorSamples: [{ color: '#4753db', atomId: 'A-2' }],
      truncated: true,
    });
    expect(truncRes.passedProofs).toEqual([]);
    expect(truncRes.specSkips.length).toBeGreaterThan(0);

    // Proof builder directly drops unverified / ambiguous / truncated candidates
    expect(
      buildPassedSpecProofs([
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-1'], fact: 'brandColor', value: '#4753db', verified: false },
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-2'], fact: 'brandColor', value: '#4753db', verified: true, ambiguous: true },
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-3'], fact: 'brandColor', value: '#4753db', verified: true, truncated: true },
      ]),
    ).toEqual([]);
  });
});

describe('CLI/API importTokens with fd/inode Input Protection', () => {
  it('compiles DTCG to LayoutSpecV2 on disk and refuses to overwrite input via path, symlink, or hardlink', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-b3-tokens-'));
    try {
      const tokensPath = join(dir, 'design.tokens.json');
      const mappingPath = join(dir, 'mapping.json');
      const outPath = join(dir, 'spec.v2.json');

      await writeFile(
        tokensPath,
        JSON.stringify({
          space: { $type: 'dimension', sm: { $value: { value: 8, unit: 'px' } } },
          brand: { $type: 'color', primary: { $value: { colorSpace: 'srgb', components: [0.2, 0.3, 0.9] } } },
        }),
      );
      await writeFile(
        mappingPath,
        JSON.stringify({
          version: 1,
          sets: [
            {
              id: 'web-core',
              platform: 'web',
              scope: 'page',
              unit: 'px',
              tolerance: 1,
              metrics: { spacing: ['space.*'] },
              brandColors: ['brand.primary'],
            },
          ],
        }),
      );

      const imported = await importTokens({ tokensPath, mappingPath, outPath });
      expect(imported.outPath).toBe(outPath);
      const written = JSON.parse(await readFile(outPath, 'utf8'));
      expect(written.version).toBe(2);
      expect(written.designTokens[0].values.spacing).toEqual([8]);

      // Direct overwrite of input rejected
      await expect(importTokens({ tokensPath, mappingPath, outPath: tokensPath })).rejects.toThrow(
        /conflicts with scan input/,
      );

      // Symlink pointing to input rejected
      const symOut = join(dir, 'sym-out.json');
      await symlink(mappingPath, symOut);
      await expect(importTokens({ tokensPath, mappingPath, outPath: symOut })).rejects.toThrow(
        /conflicts with scan input/,
      );

      // Hardlink pointing to input rejected
      const hardOut = join(dir, 'hard-out.json');
      await link(tokensPath, hardOut);
      await expect(importTokens({ tokensPath, mappingPath, outPath: hardOut })).rejects.toThrow(
        /conflicts with scan input/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
