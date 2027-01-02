import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileDtcgToLayoutSpecV2 } from '../../../src/core/tokens/v2/compile.js';
import { MAX_DTCG_DEPTH, parseDtcgTokens } from '../../../src/core/tokens/v2/dtcg.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import { findNearestToken, matchTokenValue, prepareSortedScale } from '../../../src/core/tokens/v2/nearest.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { TokenViolation } from '../../../src/core/types/l2/tokens.js';
import { importTokens } from '../../../src/interfaces/tokens/import.js';

describe('L2 #064 designTokens — nearest tie-breaking, knife-edge tolerance, scheme isolation & brandColors', () => {
  it('breaks equidistant ties strictly toward the smaller token and preserves unrounded failing deltas', () => {
    const scale = prepareSortedScale([16, 8, 8, 24]);
    expect(scale).toEqual([8, 16, 24]);

    const tie = findNearestToken(scale, 12);
    expect(tie.nearest).toBe(8);
    expect(tie.delta).toBe(4);

    const passMatch = matchTokenValue(scale, 8.5, 0.5);
    expect(passMatch.passed).toBe(true);
    const failMatch = matchTokenValue(scale, 8.504, 0.5);
    expect(failMatch.passed).toBe(false);
    expect(failMatch.delta).toBeGreaterThan(0.5);
    expect(failMatch.delta).toBe(0.504);
  });

  it('evaluates all 4 metrics, enforces light/dark scheme isolation, and normalizes 6/8-digit brandColors', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      designTokens: [
        {
          id: 'tokens-light',
          platform: 'web',
          scope: 'all',
          scheme: 'light',
          unit: 'px',
          tolerance: 0.5,
          values: {
            spacing: [8, 16, 24],
            borderRadius: [4, 8, 12],
            fontSize: [14, 16, 24],
            controlHeight: [32, 40],
          },
          brandColors: ['#2563EB', '#10b981cc'],
        },
        {
          id: 'tokens-dark',
          platform: 'web',
          scope: 'all',
          scheme: 'dark',
          unit: 'px',
          tolerance: 0.5,
          values: { spacing: [12, 20] },
          brandColors: ['#93c5fd'],
        },
      ],
    };

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'light',
      viewKey: 'v1',
      scopeId: 'all',
      samples: [
        { metric: 'spacing', value: 8.504, atomId: 'sp-fail' },
        { metric: 'borderRadius', value: 8.4, atomId: 'br-pass' },
        { metric: 'fontSize', value: 16, atomId: 'fs-pass' },
        { metric: 'controlHeight', value: 36, atomId: 'ch-fail' },
      ],
      brandColorSamples: [
        { color: '#2563eb', atomId: 'c-pass-6' },
        { color: '#10B981CC', atomId: 'c-pass-8' },
        { color: '#ff0000', atomId: 'c-fail' },
        { color: 'not-a-hex', atomId: 'c-invalid' },
      ],
    });

    expect(res.evaluatedSampleCount).toBe(7);
    const tokenViolations = res.violations.filter(
      (v): v is TokenViolation => v.basis === 'project-token-spec',
    );
    expect(tokenViolations).toHaveLength(3);
    expect(tokenViolations.every((v) => v.ruleId === 'tokens-light')).toBe(true);

    const spFail = tokenViolations.find((v) => v.metric === 'spacing');
    expect(spFail).toMatchObject({ atomIds: ['sp-fail'], nearest: 8, measured: 8.504, delta: 0.504 });
    const chFail = tokenViolations.find((v) => v.metric === 'controlHeight');
    expect(chFail).toMatchObject({ atomIds: ['ch-fail'], nearest: 32, delta: 4 });
    const colorFail = tokenViolations.find((v) => v.metric === 'brandColor');
    expect(colorFail).toMatchObject({ atomIds: ['c-fail'], measured: '#ff0000' });

    expect(res.specSkips).toContainEqual({
      ruleId: 'tokens-light',
      metric: 'brandColor',
      reason: 'unparseable-color-sample',
    });

    expect(res.passedProofs.map((p) => `${p.fact}:${p.atomIds[0]}:${p.value}`).sort()).toEqual([
      'borderRadius:br-pass:8',
      'brandColor:c-pass-6:#2563eb',
      'brandColor:c-pass-8:#10b981cc',
      'fontSize:fs-pass:16',
    ]);

    const truncRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'light',
      viewKey: 'v1',
      scopeId: 'all',
      tokenTruncated: true,
      samples: [{ metric: 'fontSize', value: 16, atomId: 'fs-pass' }],
    });
    expect(truncRes.violations).toEqual([]);
    expect(truncRes.passedProofs).toEqual([]);
    expect(truncRes.specSkips).toContainEqual({
      ruleId: 'tokens-light',
      metric: 'designTokens',
      reason: 'candidates-truncated',
    });
  });
});

describe('L2 #076 dtcg-tokens-import — DTCG 2025.10 typography, 32-hop limit, cycles & O_NOFOLLOW I/O', () => {
  it('compiles composite $type: typography with remBase & pxToUnitScale and rejects missing scales/invalid units', () => {
    const dtcg = {
      type: {
        $type: 'typography',
        body: { $value: { fontSize: { value: 1, unit: 'rem' }, fontWeight: 400, lineHeight: 1.5 } },
        title: { $value: { fontSize: { value: 24, unit: 'px' }, fontWeight: 700, lineHeight: 1.2 } },
      },
      brand: {
        $type: 'color',
        primary: { $value: { colorSpace: 'srgb', components: [0.145, 0.388, 0.922], alpha: 1 } },
      },
    };
    const mapping = {
      version: 1 as const,
      remBase: 16,
      sets: [
        {
          id: 'web-typo',
          platform: 'web' as const,
          scope: 'all',
          unit: 'px' as const,
          tolerance: 0.5,
          metrics: { fontSize: ['type.*'] },
          brandColors: ['brand.primary'],
        },
        {
          id: 'ios-typo',
          platform: 'ios' as const,
          scope: 'all',
          unit: 'pt' as const,
          tolerance: 0.5,
          pxToUnitScale: 0.75,
          metrics: { fontSize: ['type.*'] },
        },
      ],
    };

    const compiled = compileDtcgToLayoutSpecV2(dtcg, mapping);
    expect(compiled.formatVersion).toBe('2025.10');
    expect(compiled.matchedTokenCount).toBe(3);
    expect(compiled.spec.designTokens![0].values.fontSize).toEqual([16, 24]);
    expect(compiled.spec.designTokens![1].values.fontSize).toEqual([12, 18]);

    expect(() => compileDtcgToLayoutSpecV2(dtcg, { ...mapping, remBase: undefined })).toThrow(RangeError);
    expect(() =>
      compileDtcgToLayoutSpecV2(dtcg, {
        ...mapping,
        sets: [{ ...mapping.sets[1], pxToUnitScale: undefined }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseDtcgTokens({ bad: { $type: 'dimension', $value: { value: 10, unit: 'em' } } }),
    ).toThrow(/Unsupported DTCG dimension unit/);
  });

  it('allows exact 32-hop alias chain and rejects 33-hop chains and alias cycles', () => {
    const buildChain = (hops: number): Record<string, unknown> => {
      const chain: Record<string, unknown> = {
        $type: 'dimension',
        n0: { $value: { value: 16, unit: 'px' } },
      };
      for (let i = 1; i <= hops; i++) {
        chain[`n${i}`] = { $value: `{chain.n${i - 1}}` };
      }
      return { chain };
    };

    // Independent literals (avoid R-07 self-referencing MAX_DTCG_DEPTH) + explicit constant contract
    expect(MAX_DTCG_DEPTH).toBe(32);
    const ok32 = parseDtcgTokens(buildChain(32));
    expect(ok32.tokens['chain.n32']).toMatchObject({
      type: 'dimension',
      value: 16,
      unit: 'px',
    });

    expect(() => parseDtcgTokens(buildChain(33))).toThrow(RangeError);

    expect(() =>
      parseDtcgTokens({
        cyc: {
          $type: 'dimension',
          a: { $value: '{cyc.b}' },
          b: { $value: '{cyc.a}' },
        },
      }),
    ).toThrow(RangeError);
  });

  it('enforces O_NOFOLLOW symlink rejection and input overwrite protection in importTokens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-l2-dtcg-'));
    try {
      const tokensPath = join(dir, 'design.tokens.json');
      const mappingPath = join(dir, 'mapping.json');
      const outPath = join(dir, 'spec.v2.json');
      writeFileSync(
        tokensPath,
        JSON.stringify({ space: { sm: { $type: 'dimension', $value: { value: 8, unit: 'px' } } } }),
      );
      writeFileSync(
        mappingPath,
        JSON.stringify({
          version: 1,
          sets: [
            {
              id: 'sp',
              platform: 'web',
              scope: 'all',
              unit: 'px',
              tolerance: 0.5,
              metrics: { spacing: ['space.*'] },
            },
          ],
        }),
      );

      const ok = await importTokens({ tokensPath, mappingPath, outPath });
      expect(ok.spec.version).toBe(2);
      expect(JSON.parse(readFileSync(outPath, 'utf8')).designTokens[0].values.spacing).toEqual([8]);

      await expect(importTokens({ tokensPath, mappingPath, outPath: tokensPath })).rejects.toThrow();

      const symIn = join(dir, 'sym-tokens.json');
      symlinkSync(tokensPath, symIn);
      await expect(
        importTokens({ tokensPath: symIn, mappingPath, outPath: join(dir, 'out2.json') }),
      ).rejects.toThrow(/symlink/i);

      const symOut = join(dir, 'sym-out.json');
      symlinkSync(outPath, symOut);
      await expect(importTokens({ tokensPath, mappingPath, outPath: symOut })).rejects.toThrow(/symlink/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
