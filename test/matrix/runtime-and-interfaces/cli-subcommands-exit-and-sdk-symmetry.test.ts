import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { analyzeCrossViewConsistency } from '../../../src/core/advisories/consistency.js';
import { buildCrossViewTypographyObservations } from '../../../src/core/advisories/consistency-typography.js';
import type { CrossViewTypographyObservation } from '../../../src/core/advisories/types.js';
import type { PlatformKind, CoordUnit } from '../../../src/core/types/base.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { runConsistencySubcommand } from '../../../src/interfaces/cli/consistency-cmd.js';
import { shouldFailCliRun } from '../../../src/interfaces/cli/exit.js';
import { loadOptionalConfig, writeDefaultConfigFile } from '../../../src/interfaces/cli/files.js';
import { runTokensSubcommand } from '../../../src/interfaces/cli/tokens-cmd.js';
import {
  buildCliSummaryJson,
  buildCompactMcpScanPayload,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
  normalizeViewPlatformAndUnit,
} from '../../../src/interfaces/coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  parseConfigFile,
  parseScanRequest,
} from '../../../src/interfaces/request-schema.js';
import { importTokens, MAX_TOKEN_INPUT_BYTES } from '../../../src/interfaces/tokens/import.js';
import { summarizeReportCoverage } from '../../../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../../../src/report/coverage/view.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { box, makeAtom } from '../../properties/harness.js';

function withSandbox<T>(prefix: string, fn: (sandbox: string) => T | Promise<T>): Promise<T> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return Promise.resolve()
    .then(() => fn(sandbox))
    .finally(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });
}

async function captureConsoleLog(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map((a) => String(a)).join(' '));
  });
  try {
    await fn();
    return lines;
  } finally {
    spy.mockRestore();
  }
}

async function makePlatformView(
  platform: PlatformKind,
  unit: CoordUnit,
  withFindings: boolean,
): Promise<ScanView> {
  const g = { directParentId: 'g', controlGroupId: 'g', hasDistinctSurface: true };
  const atoms = withFindings
    ? [
        makeAtom('c1', 24, 32, 120, 48, g),
        makeAtom('c2', 24, 96, 120, 48, g),
        makeAtom('c3', 32, 160, 120, 48, g),
        makeAtom('c4', 36, 224, 120, 48, g),
      ]
    : [
        makeAtom('c1', 24, 32, 120, 48, g),
        makeAtom('c2', 24, 96, 120, 48, g),
      ];
  return analyzeCaptureSnapshot(
    {
      platform,
      unit,
      scaleFactor: 1,
      target: `${platform}://screen`,
      title: `${platform} Screen`,
      viewport: { id: 'main', label: 'main', width: 420, height: 360 },
      atoms,
    },
    {
      analyzerOptions: {
        guidelines: 'auto',
        advisories: 'craft',
        layoutSpec: {
          version: 2,
          designTokens: [
            {
              id: 'spacing-scale',
              platform,
              scope: 'main',
              unit,
              tolerance: 1,
              values: { spacing: [8, 16, 24] },
            },
          ],
        },
      },
      captureScreenshots: 'never',
    },
  );
}

describe('CLI exit policy, init config, tokens import CLI=SDK symmetry, and consistency CLI=SDK symmetry', () => {
  it('enforces the complete 16-row boolean truth table for shouldFailCliRun', () => {
    const bits = [false, true] as const;
    for (const failOnFinding of bits) {
      for (const hasReportWriteErrors of bits) {
        for (const hasFindings of bits) {
          for (const hasErrors of bits) {
            const actual = shouldFailCliRun({
              totalFindings: hasFindings ? 2 : 0,
              totalErrors: hasErrors ? 1 : 0,
              hasReportWriteErrors,
              failOnFinding,
            });
            const expected = hasReportWriteErrors || (failOnFinding && (hasFindings || hasErrors));
            expect(actual).toBe(expected);
          }
        }
      }
    }
    // Report write errors fail even with --no-fail-on-finding.
    expect(
      shouldFailCliRun({
        totalFindings: 0,
        totalErrors: 0,
        hasReportWriteErrors: true,
        failOnFinding: false,
      }),
    ).toBe(true);
  });

  it('guards caliper init overwrite and validates caliper.config.json & request-schema options', async () => {
    await withSandbox('caliper-init-', async (sandbox) => {
      // Missing config returns empty object.
      expect(await loadOptionalConfig(sandbox)).toEqual({});

      const createdPath = await writeDefaultConfigFile(sandbox, false);
      expect(createdPath).toBe(join(sandbox, 'caliper.config.json'));
      expect(existsSync(createdPath)).toBe(true);

      // Second init without --force refuses overwrite.
      await expect(writeDefaultConfigFile(sandbox, false)).rejects.toThrow(/already exists.*--force/);

      // Second init with --force succeeds and reloads cleanly.
      writeFileSync(createdPath, '{"port":9999}');
      await writeDefaultConfigFile(sandbox, true);
      const loaded = await loadOptionalConfig(sandbox);
      expect(loaded.port).toBe(5173);
      expect(loaded.screenshots).toBe('on-finding');

      // Unknown config key and invalid bounds rejected.
      expect(() => parseConfigFile({ unknownField: true })).toThrow(RangeError);
      expect(() => parseConfigFile({ screenshots: 'sometimes' })).toThrow(/must be "always", "on-finding", or "never"/);
      expect(() => parseConfigFile('not-an-object')).toThrow(TypeError);

      // Explicit false/0 overrides defaults cleanly; mutual exclusions rejected.
      const parsedReq = parseScanRequest(
        {
          captureCrops: false,
          checkPillOptical: false,
          waitAfterLoadMs: 0,
          gridStepPx: 8,
          minTouchTargetPx: 44,
          safeAreaTop: 20,
          safeAreaBottom: 16,
          lang: 'en',
          advisories: 'craft',
          surface: 'app-workspace',
        },
        { captureCrops: true, waitAfterLoadMs: 500 },
      );
      expect(parsedReq.captureCrops).toBe(false);
      expect(parsedReq.checkPillOptical).toBe(false);
      expect(parsedReq.waitAfterLoadMs).toBe(0);

      const webAnalyzer = buildAnalyzerOptionsFromInput(parsedReq, { includeMobile: false });
      expect(webAnalyzer?.gridStepPx).toBe(8);
      expect(webAnalyzer?.minTouchTargetPx).toBeUndefined();
      expect(webAnalyzer?.safeAreaInsets).toBeUndefined();

      const mobileAnalyzer = buildAnalyzerOptionsFromInput(parsedReq, { includeMobile: true });
      expect(mobileAnalyzer?.minTouchTargetPx).toBe(44);
      expect(mobileAnalyzer?.safeAreaInsets).toEqual({ top: 20, bottom: 16 });

      expect(() =>
        parseScanRequest({ folds: 3, responsiveSweep: true }),
      ).toThrow(/mutually exclusive|cannot be combined/i);
    });
  });

  it('keeps caliper tokens import CLI and SDK byte-for-byte identical and enforces bounds, args, and symlink blocks', async () => {
    await withSandbox('caliper-tokens-cli-', async (sandbox) => {
      expect(MAX_TOKEN_INPUT_BYTES).toBe(10 * 1024 * 1024);

      const tokensPath = join(sandbox, 'design.tokens.json');
      const mappingPath = join(sandbox, 'mapping.json');
      const sdkOut = join(sandbox, 'sdk-spec.json');
      const cliOut = join(sandbox, 'cli-spec.json');

      writeFileSync(
        tokensPath,
        JSON.stringify({
          spacing: {
            $type: 'dimension',
            sm: { $value: { value: 8, unit: 'px' } },
            md: { $value: { value: 16, unit: 'px' } },
          },
          radius: {
            $type: 'dimension',
            card: { $value: { value: 12, unit: 'px' } },
          },
        }),
      );
      writeFileSync(
        mappingPath,
        JSON.stringify({
          version: 1,
          sets: [
            {
              id: 'web-core',
              platform: 'web',
              scope: 'main',
              unit: 'px',
              tolerance: 1,
              metrics: {
                spacing: ['spacing.*'],
                borderRadius: ['radius.*'],
              },
            },
          ],
        }),
      );

      // SDK bounds & type guards.
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: sdkOut, maxBytes: 65 * 1024 * 1024 }),
      ).rejects.toThrow(RangeError);
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: sdkOut, maxBytes: 0 }),
      ).rejects.toThrow(RangeError);
      await expect(
        importTokens({ tokensPath: '  ', mappingPath, outPath: sdkOut }),
      ).rejects.toThrow(TypeError);

      // Symlink input & symlink output rejected.
      const symTokens = join(sandbox, 'sym.tokens.json');
      symlinkSync(tokensPath, symTokens);
      await expect(
        importTokens({ tokensPath: symTokens, mappingPath, outPath: sdkOut }),
      ).rejects.toThrow(/Refusing symlink/);

      const symOut = join(sandbox, 'sym-out.json');
      symlinkSync(tokensPath, symOut);
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: symOut }),
      ).rejects.toThrow(/symlink|conflicts with/i);

      // CLI arg validation errors.
      await expect(runTokensSubcommand([])).rejects.toThrow(RangeError);
      await expect(runTokensSubcommand(['export'])).rejects.toThrow(RangeError);
      await expect(runTokensSubcommand(['import', tokensPath, '--mapping'])).rejects.toThrow(/Missing value for --mapping/);
      await expect(runTokensSubcommand(['import', tokensPath, '--unknown', 'x'])).rejects.toThrow(/Unknown flag/);
      await expect(
        runTokensSubcommand(['import', tokensPath, 'extra.json', '--mapping', mappingPath, '--out', cliOut]),
      ).rejects.toThrow(/Unexpected positional argument/);

      // SDK vs CLI byte-for-byte parity.
      const sdkRes = await importTokens({ tokensPath, mappingPath, outPath: sdkOut });
      const cliLogs = await captureConsoleLog(() =>
        runTokensSubcommand(['import', tokensPath, '--mapping', mappingPath, '--out', cliOut, '--json']),
      );
      const cliJson = JSON.parse(cliLogs.join('\n'));
      expect(cliJson.version).toBe(2);
      expect(cliJson.matchedTokenCount).toBe(sdkRes.matchedTokenCount);
      expect(cliJson.totalSourceTokens).toBe(sdkRes.totalSourceTokens);
      expect(readFileSync(cliOut, 'utf8')).toBe(readFileSync(sdkOut, 'utf8'));
    });
  });

  it('aggregates four-platform offline consistency reports with CLI=SDK exact equivalence', async () => {
    await withSandbox('caliper-consistency-cli-', async (sandbox) => {
      const makeObs = (
        platform: PlatformKind,
        unit: CoordUnit,
        pageIndex: number,
        fontSize: number,
      ): CrossViewTypographyObservation => {
        const built = buildCrossViewTypographyObservations({
          viewId: `${platform}:v${pageIndex}`,
          pageKey: `${platform}://page-${pageIndex}`,
          surfaceKey: 'main',
          templateKey: `${platform}://tpl-${pageIndex}`,
          appKey: `app-${platform}`,
          platform,
          unit,
          viewportWidth: 1280,
          layerKind: 'base',
          complete: true,
          typographySamples: [
            {
              sampleId: `s-${pageIndex}`,
              atomId: `a-${pageIndex}`,
              source: 'css-computed',
              selector: '[data-testid="body"]',
              label: `Body ${pageIndex}`,
              role: 'body-prose',
              fontSize,
              unit,
              fontWeight: 400,
              lineHeight: fontSize * 1.5,
              script: 'latin',
              rect: box(24, 24, 200, 24),
            },
          ],
        });
        expect(built.length).toBe(1);
        return built[0];
      };

      const platforms: Array<[PlatformKind, CoordUnit]> = [
        ['web', 'px'],
        ['android', 'dp'],
        ['ios', 'pt'],
        ['macos', 'pt'],
      ];
      const allObservations: CrossViewTypographyObservation[] = [];
      const reportFiles: string[] = [];

      for (const [platform, unit] of platforms) {
        const platViews: Array<{ consistencyObservations: CrossViewTypographyObservation[] }> = [];
        for (let i = 0; i < 6; i++) {
          const obs = makeObs(platform, unit, i, i === 5 ? 20 : 14);
          allObservations.push(obs);
          platViews.push({ consistencyObservations: [obs] });
        }
        const f = join(sandbox, `${platform}-report.json`);
        writeFileSync(f, JSON.stringify(platViews));
        reportFiles.push(f);
      }

      const outDir = join(sandbox, 'cons-out');
      const logs = await captureConsoleLog(() =>
        runConsistencySubcommand([
          ...reportFiles,
          '--out',
          outDir,
          '--lang',
          'en',
          '--min-templates',
          '4',
          '--json',
        ]),
      );
      const cliOut = JSON.parse(logs.join('\n'));
      const sdkOut = analyzeCrossViewConsistency(allObservations, {
        lang: 'en',
        minTemplates: 4,
      });

      expect(cliOut.result).toEqual(sdkOut);
      expect(cliOut.result.totals.rawObservations).toBe(24);
      expect(existsSync(join(outDir, 'consistency-report.json'))).toBe(true);
      expect(existsSync(join(outDir, 'consistency-report.html'))).toBe(true);

      // CLI validation errors.
      await expect(runConsistencySubcommand([])).rejects.toThrow(/Usage: caliper consistency/);
      await expect(runConsistencySubcommand([reportFiles[0], '--bogus'])).rejects.toThrow(/Unknown flag/);
      await expect(
        runConsistencySubcommand([reportFiles[0], '--min-consensus', '0.4']),
      ).rejects.toThrow(RangeError);
    });
  });
});

describe('coverage-output: four-platform unit normalization and MCP pagination metric invariance', () => {
  it('preserves completeCoverageClaimed=false, per-platform units, and invariant L0/L1/L2/L3 counts under pagination', async () => {
    const webView = await makePlatformView('web', 'px', true);
    const androidView = await makePlatformView('android', 'dp', true);
    const iosView = await makePlatformView('ios', 'pt', true);
    const macosView = await makePlatformView('macos', 'pt', true);
    const views = [webView, androidView, iosView, macosView];

    const reportCov = summarizeReportCoverage(views, 'en');
    expect(reportCov.completeCoverageClaimed).toBe(false);
    expect(reportCov.totalViews).toBe(4);
    expect(reportCov.viewsWithCoverage).toBe(4);
    expect(views.map((v) => summarizeViewCoverage(v, 'en').unit)).toEqual(['px', 'dp', 'pt', 'pt']);

    const cliJson = buildCliSummaryJson(views, { lang: 'en' });
    expect(cliJson.coverageSummary.completeCoverageClaimed).toBe(false);
    expect(cliJson.views.map((v) => v.unit)).toEqual(['px', 'dp', 'pt', 'pt']);
    expect(cliJson.totalFindings).toBeGreaterThan(2);

    // Formatters emit non-empty coverage lines in both en and zh.
    expect(formatCliReportCoverageLines(views, 'en').length).toBe(2);
    expect(formatCliViewCoverageLines(webView, 'zh').length).toBeGreaterThan(0);

    // Normalize missing unit falls back to platform unit.
    const unnormalized = { ...androidView, unit: undefined as unknown as CoordUnit };
    expect(normalizeViewPlatformAndUnit(unnormalized, 'android').unit).toBe('dp');

    // MCP pagination slices findings WITHOUT altering metrics.findingCount, gridScore, or L1/L2/L3 counts.
    const fullMcp = buildCompactMcpScanPayload(views, { fallbackPlatform: 'web', lang: 'en' });
    const pagedMcp = buildCompactMcpScanPayload(views, {
      fallbackPlatform: 'web',
      lang: 'en',
      findingOffset: 1,
      maxFindings: 2,
    });
    expect(pagedMcp.totalFindings).toBe(fullMcp.totalFindings);
    expect(pagedMcp.truncated).toBe(true);
    expect((pagedMcp.coverageSummary as { completeCoverageClaimed: boolean }).completeCoverageClaimed).toBe(false);

    const pagedViews = pagedMcp.views as Array<{
      findings: unknown[];
      metrics: { findingCount: number; gridScore: number };
      guidelines?: { items: unknown[] };
      specViolations?: unknown[];
      unit: string;
    }>;
    const returnedFindingsCount = pagedViews.reduce((acc, v) => acc + v.findings.length, 0);
    expect(returnedFindingsCount).toBe(2);

    for (let i = 0; i < views.length; i++) {
      const orig = views[i];
      const viewCov = summarizeViewCoverage(orig, 'en');
      expect(pagedViews[i].unit).toBe(viewCov.unit);
      expect(pagedViews[i].metrics.findingCount).toBe(orig.analysis.metrics.findingCount);
      expect(pagedViews[i].metrics.gridScore).toBe(orig.analysis.metrics.gridScore);
      expect(pagedViews[i].guidelines?.items.length).toBe(orig.analysis.guidelines?.items.length);
      expect(pagedViews[i].specViolations?.length).toBe(orig.analysis.specViolations?.length);
    }

    // Ensure box import is used for strong geometric sanity check on viewports.
    expect(box(0, 0, webView.viewport.width, webView.viewport.height).width).toBe(420);
  });
});
