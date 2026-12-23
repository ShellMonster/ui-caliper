import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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

describe('L2 LayoutSpecV2 Validation, Conflicting Sets & Precision', () => {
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

  it('rejects conflicting identical-scope token sets and drawerActions unit without matching platform', () => {
    // Blocker #4: conflicting identical-scope sets + canonical scope equivalence ("testId:foo" vs { testId: 'foo' })
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'set-str-scope',
            platform: 'web',
            scope: 'testId:foo',
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [12] },
          },
          {
            id: 'set-obj-scope',
            platform: 'web',
            scope: { testId: 'foo' },
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [8] },
          },
        ],
      }),
    ).toThrow(/Conflicting overlapping designTokens/);

    // Blocker #4: two sets targeting same (platform=web, scope=page, borderRadius)
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'set-a',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [12] },
          },
          {
            id: 'set-b',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [8] },
          },
        ],
      }),
    ).toThrow(/Conflicting overlapping designTokens/);

    // Blocker #4: drawerActions unit='pt' without platform is rejected so Web px is never labeled pt
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [],
        conventions: {
          drawerActions: {
            minGapPx: 8,
            unit: 'pt',
          },
        },
      }),
    ).toThrow(/requires an explicit .*platform/);

    // Round 3 Blocker #5: bare "foo" (radius 12) vs { testId: "bar:foo" } (radius 8) have exact parity
    // between validateLayoutSpecV2 and evaluateTokensV2: runtime token 'testId:bar:foo' matches ONLY { testId: 'bar:foo' }!
    const colonScopeSpec: LayoutSpecV2Document = {
      version: 2,
      rules: [],
      designTokens: [
        {
          id: 'bare-foo',
          platform: 'web',
          scope: 'foo',
          unit: 'px',
          tolerance: 0,
          values: { borderRadius: [12] },
        },
        {
          id: 'typed-bar-foo',
          platform: 'web',
          scope: { testId: 'bar:foo' },
          unit: 'px',
          tolerance: 0,
          values: { borderRadius: [8] },
        },
      ],
    };
    expect(() => validateLayoutSpecV2(colonScopeSpec)).not.toThrow();
    const colonEval = evaluateTokensV2({
      spec: colonScopeSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-colon-scope',
      scopeId: 'doc:0',
      samples: [{ metric: 'borderRadius', value: 12, atomId: 'A-1', scopeTokens: ['testId:bar:foo'] }],
    });
    expect(colonEval.passedProofs).toEqual([]);
    expect(colonEval.violations).toHaveLength(1);
    expect(colonEval.violations[0]?.ruleId).toBe('typed-bar-foo');

    // Non-overlapping width ranges on same platform/metric remain valid
    expect(() =>
      validateLayoutSpecV2({
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'mobile-r',
            platform: 'web',
            scope: 'page',
            width: { min: 0, maxExclusive: 768 },
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [8] },
          },
          {
            id: 'desktop-r',
            platform: 'web',
            scope: 'page',
            width: { min: 768 },
            unit: 'px',
            tolerance: 0,
            values: { borderRadius: [12] },
          },
        ],
      }),
    ).not.toThrow();
  });

  it('rejects unit mismatches, negatives, non-finite numbers, prototype keys, and exceeding caps', () => {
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

    const protoPolluted = JSON.parse('{"version":2,"rules":[],"designTokens":[],"__proto__":{"polluted":true}}');
    expect(() => validateLayoutSpecV2(protoPolluted)).toThrow(/Forbidden prototype key/);

    const sets = Array.from({ length: 33 }, (_, i) => ({
      id: `set-${i}`,
      platform: 'web' as const,
      scope: { regionId: `r-${i}` },
      unit: 'px' as const,
      tolerance: 1,
      values: { spacing: Array.from({ length: 250 }, (_, j) => j) },
    }));
    expect(() => validateLayoutSpecV2({ version: 2, rules: [], designTokens: sets })).toThrow(/8192|8,192/);
  });

  it('preserves precision on sub-cent violations (8.004 vs [8] tol 0 never reports measured=8 delta=0)', () => {
    const scale = prepareSortedScale([16, 4, 8, 24, 8]);
    expect(scale).toEqual([4, 8, 16, 24]);
    expect(findNearestToken(scale, 12)).toEqual({ nearest: 8, delta: 4, absDelta: 4 });
    expect(matchTokenValue(scale, 9, 1)).toEqual({ nearest: 8, delta: 1, absDelta: 1, passed: true });

    // Blocker #12 counterexample: allowed [8], measured 8.004, tolerance 0
    const tinyMatch = matchTokenValue([8], 8.004, 0);
    expect(tinyMatch.passed).toBe(false);
    expect(tinyMatch.delta).toBe(0.004);

    const evalRes = evaluateTokensV2({
      spec: {
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'strict-8',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0,
            values: { spacing: [8] },
          },
        ],
      },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-tiny',
      scopeId: 'doc:0',
      samples: [{ metric: 'spacing', value: 8.004, atomId: 'A-1' }],
    });
    expect(evalRes.violations).toHaveLength(1);
    expect(evalRes.violations[0]).toMatchObject({
      measured: 8.004,
      nearest: 8,
      delta: 0.004,
    });

    // Round 2 Blocker #10: allowed [8], measured 8.504, tolerance 0.5 -> MUST report measured=8.504, delta=0.504 (> 0.5)
    const tolMatch = matchTokenValue([8], 8.504, 0.5);
    expect(tolMatch.passed).toBe(false);
    expect(tolMatch.delta).toBe(0.504);

    const tolEvalRes = evaluateTokensV2({
      spec: {
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'tol-half',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0.5,
            values: { spacing: [8] },
          },
        ],
      },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-tol',
      scopeId: 'doc:0',
      samples: [{ metric: 'spacing', value: 8.504, atomId: 'A-1' }],
    });
    expect(tolEvalRes.violations).toHaveLength(1);
    expect(tolEvalRes.violations[0]).toMatchObject({
      measured: 8.504,
      nearest: 8,
      delta: 0.504,
      tolerance: 0.5,
    });

    // Round 3 Blocker #7a: allowed [8.004], measured 8.0041, tolerance 0 -> MUST NOT print measured=8!
    const subMilliEval = evaluateTokensV2({
      spec: {
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'strict-8004',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0,
            values: { spacing: [8.004] },
          },
        ],
      },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-submilli',
      scopeId: 'doc:0',
      samples: [{ metric: 'spacing', value: 8.0041, atomId: 'A-1' }],
    });
    expect(subMilliEval.violations).toHaveLength(1);
    expect(subMilliEval.violations[0]).toMatchObject({
      measured: 8.0041,
      nearest: 8.004,
      delta: 0.0001,
    });
  });
});

describe('W3C DTCG 2025.10 Compiler & Edge-Case Hardening', () => {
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

    const compiled = compileDtcgToLayoutSpecV2(dtcg, {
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
    });
    expect(compiled.spec.designTokens[0].values.spacing).toEqual([8, 16]);
    expect(compiled.spec.designTokens[1].unit).toBe('dp');
  });

  it('rejects 64-hop ascending/descending alias chains, #/a.b misresolution, hybrid $ref+$value, and preserves alpha=0', () => {
    // Round 2 Blocker #5: exact 32-hop symmetry in BOTH ascending AND descending key orders,
    // and 33-hop rejection in BOTH orders!
    const makeHopChain = (hops: number, descending: boolean) => {
      const entries: [string, unknown][] = [
        ['t00', { $type: 'dimension', $value: { value: 8, unit: 'px' } }],
      ];
      for (let i = 1; i <= hops; i++) {
        const prev = `t${String(i - 1).padStart(2, '0')}`;
        const cur = `t${String(i).padStart(2, '0')}`;
        entries.push([cur, { $type: 'dimension', $value: `{${prev}}` }]);
      }
      if (descending) entries.reverse();
      return Object.fromEntries(entries);
    };
    expect(parseDtcgTokens(makeHopChain(32, false)).tokens.t32).toMatchObject({ value: 8, unit: 'px' });
    expect(parseDtcgTokens(makeHopChain(32, true)).tokens.t32).toMatchObject({ value: 8, unit: 'px' });
    expect(() => parseDtcgTokens(makeHopChain(33, false))).toThrow(/chain depth exceeded/);
    expect(() => parseDtcgTokens(makeHopChain(33, true))).toThrow(/chain depth exceeded/);

    // Round 2 Blocker #10: DTCG compile preserves sub-cent 8.004px precision without rounding to 8
    const compiledPrecise = compileDtcgToLayoutSpecV2(
      { sp: { $type: 'dimension', fine: { $value: { value: 8.004, unit: 'px' } } } },
      {
        version: 1,
        sets: [
          { id: 'w', platform: 'web', scope: 'page', unit: 'px', tolerance: 0, metrics: { spacing: ['sp.*'] } },
        ],
      },
    );
    expect(compiledPrecise.spec.designTokens[0].values.spacing).toEqual([8.004]);

    // Blocker #5a: 64-hop chain in ASCENDING key order (t00 -> literal, t01 -> t00, ..., t63 -> t62)
    const ascendingChain: Record<string, unknown> = {
      t00: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
    };
    for (let i = 1; i <= 63; i++) {
      const prev = `t${String(i - 1).padStart(2, '0')}`;
      const cur = `t${String(i).padStart(2, '0')}`;
      ascendingChain[cur] = { $type: 'dimension', $value: `{${prev}}` };
    }
    expect(() => parseDtcgTokens(ascendingChain)).toThrow(/chain depth exceeded/);

    // Blocker #5b: #/a.b MUST NOT misresolve to nested a.b (RFC 6901 single segment "a.b")
    expect(() =>
      parseDtcgTokens({
        a: { b: { $type: 'dimension', $value: { value: 8, unit: 'px' } } },
        badPtr: { $type: 'dimension', $ref: '#/a.b' },
      }),
    ).toThrow(/Unresolved DTCG reference/);

    // Blocker #5c: hybrid local $ref + $value containing external ref MUST be rejected
    expect(() =>
      parseDtcgTokens({
        base: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
        hybrid: {
          $type: 'dimension',
          $ref: '#/base',
          $value: { $ref: 'https://evil.example/tokens.json#/x' },
        },
      }),
    ).toThrow(/cannot combine both "\$ref" and "\$value"/);

    // Blocker #5d: alpha=0 transparent red MUST preserve alpha (#ff000000), never opaque #ff0000
    const parsedAlpha = parseDtcgTokens({
      transparentRed: {
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0 },
      },
      transparentRedWithHex: {
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0, hex: '#ff0000' },
      },
    });
    expect(parsedAlpha.tokens.transparentRed).toMatchObject({ alpha: 0, hex: '#ff000000' });
    expect(parsedAlpha.tokens.transparentRedWithHex).toMatchObject({ alpha: 0, hex: '#ff000000' });

    const compiledAlpha = compileDtcgToLayoutSpecV2(
      {
        brand: {
          $type: 'color',
          ghost: { $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0 } },
        },
      },
      {
        version: 1,
        sets: [
          {
            id: 'web-colors',
            platform: 'web',
            scope: 'page',
            unit: 'px',
            tolerance: 0,
            brandColors: ['brand.ghost'],
          },
        ],
      },
    );
    expect(compiledAlpha.spec.designTokens[0].brandColors).toEqual(['#ff000000']);
  });

  it('rejects cycles, $extends, composite types, external $ref, missing remBase, and implicit px->dp', () => {
    expect(() =>
      parseDtcgTokens({
        a: { $type: 'dimension', $value: '{b}' },
        b: { $type: 'dimension', $value: '{a}' },
      }),
    ).toThrow(/Circular DTCG reference/);

    expect(() =>
      parseDtcgTokens({
        base: { $extends: '{other}', x: { $type: 'dimension', $value: { value: 8, unit: 'px' } } },
      }),
    ).toThrow(/\$extends/);

    expect(() => parseDtcgTokens({ cardShadow: { $type: 'shadow', $value: {} } })).toThrow(/Unsupported DTCG token \$type/);

    expect(() =>
      parseDtcgTokens({ bad: { $type: 'dimension', $ref: 'https://example.com/tokens.json#/a' } }),
    ).toThrow(/External or non-local/);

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
        platform: 'web',
        unit: 'px',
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
        { metric: 'spacing', value: 11, atomId: 'A-2' },
        { metric: 'borderRadius', value: 12, atomId: 'A-card-pass' },
        { metric: 'borderRadius', value: 15, atomId: 'A-card-fail' },
      ],
      brandColorSamples: [
        { color: '#4753DB', atomId: 'A-brand-ok' },
        { color: '#ff00aa', atomId: 'A-brand-bad' },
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
          layout: 'horizontal-neutral',
          colonRatio: 1,
          pairCount: 4,
          atomIds: ['L-1', 'L-2', 'L-3', 'L-4'],
        },
      ],
    });

    expect(res.violations.filter((v) => v.basis === 'project-token-spec')).toHaveLength(3);
    const convViolations = res.violations.filter((v) => v.basis === 'project-convention-spec');
    expect(convViolations.map((v) => v.metric)).toEqual(['slot', 'minGap']);
    expect(res.passedProofs.map((p) => `${p.fact}:${p.atomIds.join(',')}:${p.value}`)).toEqual([
      'borderRadius:A-card-pass:12',
      'brandColor:A-brand-ok:#4753db',
    ]);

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

    expect(
      buildPassedSpecProofs([
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-1'], fact: 'brandColor', value: '#4753db', verified: false },
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-2'], fact: 'brandColor', value: '#4753db', verified: true, ambiguous: true },
        { viewKey: 'v', scopeId: 's', ruleId: 'r', atomIds: ['A-3'], fact: 'brandColor', value: '#4753db', verified: true, truncated: true },
      ]),
    ).toEqual([]);
  });
});

describe('CLI/API importTokens Symlink & Input Protection (Blocker #1)', () => {
  it('blocks symlinks pointing to external files, symlinked output directories, and input overwrites', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-b3-tokens-'));
    try {
      const outDir = join(dir, 'out');
      await mkdir(outDir, { recursive: true });
      const tokensPath = join(dir, 'design.tokens.json');
      const mappingPath = join(dir, 'mapping.json');
      const outPath = join(outDir, 'spec.v2.json');
      const externalFile = join(dir, 'other.txt');
      await writeFile(externalFile, 'EXTERNAL_SENTINEL_DO_NOT_OVERWRITE', 'utf8');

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

      // Legitimate output succeeds
      const imported = await importTokens({ tokensPath, mappingPath, outPath });
      expect(imported.outPath).toBe(outPath);
      expect(JSON.parse(await readFile(outPath, 'utf8')).version).toBe(2);

      // Blocker #1: Symlink out/spec -> ../other.txt MUST be rejected and external file MUST stay intact!
      const externalSymlink = join(outDir, 'spec-link.json');
      await symlink(externalFile, externalSymlink);
      await expect(importTokens({ tokensPath, mappingPath, outPath: externalSymlink })).rejects.toThrow(
        /symlink/i,
      );
      expect(await readFile(externalFile, 'utf8')).toBe('EXTERNAL_SENTINEL_DO_NOT_OVERWRITE');

      // Symlinked output directory pointing to external dir MUST also be rejected
      const externalDir = join(dir, 'ext-dir');
      await mkdir(externalDir, { recursive: true });
      const symDir = join(dir, 'sym-out-dir');
      await symlink(externalDir, symDir);
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: join(symDir, 'escaped.json') }),
      ).rejects.toThrow(/symlink/i);

      // Round 2 Blocker #1: absolute-path symlink ancestor escape `out/alias/nested/spec`
      // where `out/alias -> ../external` and `external/nested/spec` ALREADY exists!
      const externalNestedDir = join(dir, 'external', 'nested');
      await mkdir(externalNestedDir, { recursive: true });
      const externalNestedFile = join(externalNestedDir, 'spec.json');
      await writeFile(externalNestedFile, 'ANCESTOR_ESCAPE_SENTINEL', 'utf8');
      const aliasLink = join(outDir, 'alias');
      await symlink(join(dir, 'external'), aliasLink);
      const escapedAbsOut = join(aliasLink, 'nested', 'spec.json');
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: escapedAbsOut }),
      ).rejects.toThrow(/symlink/i);
      expect(await readFile(externalNestedFile, 'utf8')).toBe('ANCESTOR_ESCAPE_SENTINEL');

      // Direct input overwrite and hardlink pointing to input rejected
      await expect(importTokens({ tokensPath, mappingPath, outPath: tokensPath })).rejects.toThrow(
        /conflicts with scan input/,
      );
      const hardOut = join(outDir, 'hard-out.json');
      await link(tokensPath, hardOut);
      await expect(importTokens({ tokensPath, mappingPath, outPath: hardOut })).rejects.toThrow(
        /conflicts with scan input/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
