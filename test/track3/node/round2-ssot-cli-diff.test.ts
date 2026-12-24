import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanPlan, scanUrls } from '../../../src/adapters/web/browser.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import { importTokens } from '../../../src/interfaces/tokens/import.js';
import { diffExtendedScanViews } from '../../../src/report/dynamic/diff.js';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { renderTokensV2HtmlSection } from '../../../src/report/standards/tokens.js';
import { violations } from '../../support/architecture.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function makeAtom(id: string, selector: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    selector,
    tag: 'button',
    label: 'Submit',
    rect: makeBoxRect(40, 40, 100, 36),
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
  };
}

function makeProv(overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    detectorVersion: '0.8.4',
    configurationKey: '{"extendedChecks":true}',
    planKey: 'web:13inch:1280x800',
    planned: 1,
    ordinal: 1,
    complete: true,
    urlFingerprint: 'fp-1',
    sessionFingerprint: 'sess-1',
    key: {
      ordinal: 1,
      requested: 'http://127.0.0.1/app',
      effective: 'http://127.0.0.1/app',
      platform: 'web',
      profile: '13inch',
      width: 1280,
      height: 800,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
    ...overrides,
  };
}

function makeV2View(opts: {
  findings: LayoutFinding[];
  provenance?: ViewProvenance;
  probedOpticalAtomIds?: string[];
  contrastPassedAtomIds?: string[];
  probeVerdicts?: ScanView['probeVerdicts'];
}): ScanView {
  const atom = makeAtom('A-1', '#cta');
  const analysis = analyzeAtomsAndOptical({
    atoms: [atom],
    viewport: { width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
    checkPillOptical: false,
  });
  return {
    url: 'http://127.0.0.1/app',
    title: 'App',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
    analysis: {
      ...analysis,
      findings: opts.findings,
      metrics: { ...analysis.metrics, findingCount: opts.findings.length },
      coverage: {
        ...analysis.coverage!,
        extractionConfidence: 'normal',
        optical: {
          ...analysis.coverage!.optical,
          executed: true,
          disabledReason: undefined,
          probedOpticalAtomIds: opts.probedOpticalAtomIds ?? [],
          contrastPassedAtomIds: opts.contrastPassedAtomIds ?? [],
        },
      },
    },
    provenance: opts.provenance,
    probeVerdicts: opts.probeVerdicts,
    scannedAt: new Date().toISOString(),
  };
}

describe('Round 2 Group 3 SSOT, CLI, Safe-FS & AST anti-rot regressions (#12-#16)', () => {
  it('#12A aligns diffScanFindings with diffExtendedScanViews on v2 provenance (complete=false, scrollY, profile, layerPath, planKey)', () => {
    const atom = makeAtom('A-1', '#cta');
    const finding: LayoutFinding = {
      id: 'F-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: atom,
      anchor: atom,
      deltaPx: 4,
      crossRegion: false,
      message: 'Drift',
    };

    const baseProv = makeProv();
    const cases: Array<Partial<ViewProvenance>> = [
      { complete: false },
      { planKey: 'web:13inch:1280x800:dark' },
      { key: { ...baseProv.key, scrollY: 400 } },
      { key: { ...baseProv.key, profile: '27inch-1080p' } },
      { key: { ...baseProv.key, layerPath: ['base', 'modal'] } },
    ];

    for (const mod of cases) {
      const before = [makeV2View({ findings: [finding], provenance: baseProv })];
      const after = [makeV2View({ findings: [], provenance: makeProv(mod) })];
      const sdkDiff = diffScanFindings(before, after, { sameConfiguration: true });
      const mcpDiff = diffExtendedScanViews(before, after);
      expect(sdkDiff[0].status).toBe('unverified');
      expect(mcpDiff.changes[0].status).toBe('unverified');
    }
  });

  it('#12B never allows a same-scope probeVerdict to substitute for missing atom-level optical evidence on T0 low-contrast-text', () => {
    const atom = makeAtom('A-1', '#cta');
    const t0ContrastFinding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: atom,
      anchor: atom,
      deltaPx: -2.1,
      crossRegion: false,
      message: 'Low contrast',
      evidence: { measurement: 'pixels', limitations: [] },
    };
    const ref = {
      id: 'W-1',
      scope: 'doc:0',
      container: 'main',
      selector: '#cta',
      rect: atom.rect,
    };
    const prov = makeProv();
    const before = [
      makeV2View({
        findings: [t0ContrastFinding],
        provenance: prov,
        probedOpticalAtomIds: [],
        contrastPassedAtomIds: [],
        probeVerdicts: [{ subject: ref, rule: 'low-contrast-text', state: 'failed' }],
      }),
    ];
    const after = [
      makeV2View({
        findings: [],
        provenance: prov,
        probedOpticalAtomIds: [],
        contrastPassedAtomIds: [],
        probeVerdicts: [{ subject: ref, rule: 'low-contrast-text', state: 'passed' }],
      }),
    ];
    const sdkDiff = diffScanFindings(before, after, { sameConfiguration: true });
    const mcpDiff = diffExtendedScanViews(before, after);
    expect(sdkDiff[0].status).toBe('unverified');
    expect(mcpDiff.changes[0].status).toBe('unverified');
  });

  it('#13A enforces options-validation SSOT across scanUrls, scanPlan, and direct planCoverage', async () => {
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        coverageMode: 'bogus' as 'enhanced',
      }),
    ).rejects.toThrow(/coverageMode/i);

    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        opticalV2: 'true' as unknown as boolean,
      }),
    ).rejects.toThrow(/opticalV2 must be a boolean/i);

    await expect(
      scanPlan({
        urls: ['http://127.0.0.1:1/'],
        timeoutMs: Number.NaN,
        budgetMs: 10_000,
      }),
    ).rejects.toThrow(/timeoutMs/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:1/'],
        coverageMode: 'invalid' as 'enhanced',
      }),
    ).toThrow(/coverageMode/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:1/'],
        colorScheme: 'neon' as 'light',
      }),
    ).toThrow(/colorScheme/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:1/'],
        consentMode: 'click-all' as 'isolate',
      }),
    ).toThrow(/consentMode/i);
  });

  it('#13B rejects non-web flags (--pid, --window-id, --include-screenshot, --port) on caliper scan CLI', () => {
    const cliPath = join(REPO_ROOT, 'dist', 'interfaces', 'cli.js');
    for (const badFlagArgs of [
      ['scan', 'http://127.0.0.1:1/', '--pid', '1234'],
      ['scan', 'http://127.0.0.1:1/', '--window-id', '42'],
      ['scan', 'http://127.0.0.1:1/', '--include-screenshot'],
      ['scan', 'http://127.0.0.1:1/', '--port', '5173'],
    ]) {
      let failed = false;
      let stderr = '';
      try {
        execFileSync(process.execPath, [cliPath, ...badFlagArgs], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        failed = true;
        stderr = String((err as { stderr?: string }).stderr ?? '');
      }
      expect(failed).toBe(true);
      expect(stderr).toMatch(/not supported by caliper scan/i);
    }
  });

  it('#14 rejects symlink ancestor directory on DTCG importTokens inputs', async () => {
    const base = mkdtempSync(join(tmpdir(), 'caliper-r2-dtcg-'));
    try {
      const realDir = join(base, 'real');
      const linkDir = join(base, 'link');
      mkdirSync(realDir, { recursive: true });
      writeFileSync(join(realDir, 'tokens.json'), JSON.stringify({ sp: { $type: 'dimension', $value: { value: 8, unit: 'px' } } }));
      writeFileSync(join(realDir, 'map.json'), JSON.stringify({ rules: [] }));
      symlinkSync(realDir, linkDir);

      await expect(
        importTokens({
          tokensPath: join(linkDir, 'tokens.json'),
          mappingPath: join(realDir, 'map.json'),
          outPath: join(base, 'out.json'),
        }),
      ).rejects.toThrow(/symlink/i);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('#15 propagates lang to renderTokensV2HtmlSection secondary detail text', () => {
    const htmlZh = renderTokensV2HtmlSection(
      {
        violations: [
          {
            ruleId: 'sp-1',
            basis: 'project-token-spec',
            metric: 'spacing',
            scope: 'global',
            measured: 10,
            nearest: 8,
            delta: 2,
            tolerance: 1,
            unit: 'px',
            atomIds: ['A-1'],
          },
        ],
        specSkips: [],
        passedProofs: [],
        coveredConventions: [],
        evaluatedSampleCount: 1,
      },
      'zh',
    );
    expect(htmlZh).toContain('最近=8px');
  });

  it('#16 AST anti-rot guard catches arrow-fn SSOT dupes, bracket O_NOFOLLOW, new RegExp(/devtools/), and wire/decode.ts JSON.stringify', () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'caliper-r2-ast-'));
    try {
      mkdirSync(join(fakeRoot, 'src/core'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src/runtime'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src/adapters/web/extractor/wire'), { recursive: true });
      writeFileSync(join(fakeRoot, 'AGENTS.md'), '# ok\n');
      writeFileSync(
        join(fakeRoot, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { moduleResolution: 'NodeNext', module: 'NodeNext', target: 'ES2022' } }),
      );
      writeFileSync(join(fakeRoot, 'src/index.ts'), 'export const ok = 1;\n');
      writeFileSync(
        join(fakeRoot, 'src/core/bad.ts'),
        [
          'export const semanticTarget = () => "x";',
          'export const computeClippedUnionArea = function() { return 0; };',
          'export const re = new RegExp("/devtools/browser/");',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'src/runtime/bad-fs.ts'),
        [
          'import { constants } from "node:fs";',
          'export const a = constants["O_NOFOLLOW"];',
          'export const { O_NOFOLLOW } = constants;',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'src/adapters/web/extractor/wire/decode.ts'),
        'export const bad = (x: unknown) => JSON.stringify(x);\n',
      );

      const found = violations(fakeRoot);
      expect(found.some((v) => v.includes('semanticTarget must live in report/diff-core.ts'))).toBe(true);
      expect(found.some((v) => v.includes('computeClippedUnionArea must live in core/geometry.ts'))).toBe(true);
      expect(found.some((v) => v.includes('DevTools URL redaction regex'))).toBe(true);
      expect(found.some((v) => v.includes('O_NOFOLLOW fd I/O'))).toBe(true);
      expect(found.some((v) => v.includes('assertWirePayloadByteBudget'))).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });
});
