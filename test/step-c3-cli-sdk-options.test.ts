import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCrossViewConsistency,
  buildHtmlReport,
  buildOverlayDto,
  diffScanFindings,
  handleMcpJsonRpc,
  parseDtcgTokens,
  parseInputSpec,
  type CrossViewObservation,
  type LayoutSpecV2Document,
  type ScanView,
  type VisualAtom,
} from '../src/index.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { parseConfigFile, parseScanRequest } from '../src/interfaces/request-schema.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');
const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

function runCli(args: readonly string[], cwd: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, ['--import', TSX_IMPORT, CLI_ENTRY, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? 1,
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? ''),
    };
  }
}

function makeAtom(id: string, left: number, top: number, w = 100, h = 36): VisualAtom {
  return {
    id,
    kind: 'control',
    tag: 'button',
    label: `Btn ${id}`,
    selector: `#${id}`,
    testId: id,
    regionId: 'main',
    directParentId: 'bar',
    ancestorAtomIds: [],
    fontSizePx: 14,
    rect: {
      left,
      top,
      right: left + w,
      bottom: top + h,
      width: w,
      height: h,
      midX: left + w / 2,
      midY: top + h / 2,
    },
  };
}

describe('Step C3: CLI option precedence, --no-* negation, mutual exclusions & SDK APIs', () => {
  it('enforces explicit CLI > caliper.config.json > default precedence and --no-* overrides', async () => {
    const cfg = parseConfigFile({
      coverageMode: 'enhanced',
      opticalV2: true,
      focusProbe: true,
      rootCause: true,
      mobileEmulation: true,
      extendedChecks: true,
      advisories: 'ai-slop',
      surface: 'marketing-landing',
      waitMs: 0,
    });
    expect(cfg.waitMs).toBe(0);

    // Inherit config values when CLI omits flags
    const inherited = await parseCliScanArgs('scan', ['http://127.0.0.1:4173'], cfg);
    expect(inherited.webOptions.coverageMode).toBe('enhanced');
    expect(inherited.webOptions.opticalV2).toBe(true);
    expect(inherited.webOptions.focusProbe).toBe(true);
    expect(inherited.webOptions.rootCause).toBe(true);
    expect(inherited.webOptions.mobileEmulation).toBe(true);
    expect(inherited.waitAfterLoadMs).toBe(0);
    expect(inherited.analyzerOptions?.advisories).toBe('ai-slop');

    // Explicit --no-* overrides config true cleanly
    const overridden = await parseCliScanArgs(
      'scan',
      [
        '--no-optical-v2',
        '--no-focus-probe',
        '--no-root-cause',
        '--no-mobile-emulation',
        '--no-extended-checks',
        '--advisories',
        'off',
        'http://127.0.0.1:4173',
      ],
      cfg,
    );
    expect(overridden.webOptions.opticalV2).toBe(false);
    expect(overridden.webOptions.focusProbe).toBe(false);
    expect(overridden.webOptions.rootCause).toBe(false);
    expect(overridden.webOptions.mobileEmulation).toBe(false);
    expect(overridden.webOptions.extendedChecks).toBe(false);
    expect(overridden.analyzerOptions?.advisories).toBeUndefined();

    // Conflicting CLI flags in the same invocation throw RangeError
    await expect(
      parseCliScanArgs('scan', ['--optical-v2', '--no-optical-v2', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/Conflicting flags/);
    await expect(
      parseCliScanArgs('scan', ['--root-cause', '--no-root-cause', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/Conflicting flags/);
    await expect(
      parseCliScanArgs('scan', ['--mobile-emulation', '--no-mobile-emulation', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/Conflicting flags/);
  });

  it('auto-enters enhanced mode on --folds > 1 or --full-page and rejects mutual exclusions', async () => {
    const byFolds = await parseCliScanArgs('scan', ['--folds', '3', 'http://127.0.0.1'], {});
    expect(byFolds.webOptions.coverageMode).toBe('enhanced');
    expect(byFolds.webOptions.folds).toBe(3);

    const byFullPage = await parseCliScanArgs('scan', ['--full-page', 'http://127.0.0.1'], {});
    expect(byFullPage.webOptions.coverageMode).toBe('enhanced');
    expect(byFullPage.webOptions.fullPage).toBe(true);

    // --folds and --full-page are mutually exclusive
    await expect(
      parseCliScanArgs('scan', ['--folds', '2', '--full-page', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/mutually exclusive/i);

    // --cdp-url rejects mutating/multi-fold/sweep options
    await expect(
      parseCliScanArgs('scan', ['--cdp-url', 'http://127.0.0.1:9222', '--folds', '2', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/cdpUrl/i);
    await expect(
      parseCliScanArgs('scan', ['--cdp-url', 'http://127.0.0.1:9222', '--focus-probe', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/cdpUrl/i);
    await expect(
      parseCliScanArgs('scan', ['--cdp-url', 'http://127.0.0.1:9222', '--storage-state', 'state.json', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/cdpUrl/i);

    // --responsive-sweep rejects --folds > 1 and --explore-layers
    await expect(
      parseCliScanArgs('scan', ['--responsive-sweep', '--folds', '2', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/responsiveSweep/i);
    await expect(
      parseCliScanArgs('scan', ['--responsive-sweep', '--explore-layers', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/responsiveSweep/i);

    // budgetMs validated in [1000, 120000]
    expect(() => parseScanRequest({ budgetMs: 500 })).toThrow(/budgetMs/);
    expect(parseScanRequest({ budgetMs: 15000 }).budgetMs).toBe(15000);
  });

  it('registers layout_probe_diff in MCP tools/list while keeping legacy tools and rejecting privileged params', async () => {
    const listRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = ((listRes?.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
    expect(tools).toEqual([
      'layout_probe_scan',
      'layout_probe_mobile_scan',
      'layout_probe_macos_scan',
      'layout_probe_doctor',
      'layout_probe_diff',
    ]);

    // layout_probe_diff rejects cdpUrl / storageState / consentMode / sameConfiguration
    for (const [k, v] of [
      ['cdpUrl', 'http://127.0.0.1:9222'],
      ['storageState', '/tmp/s.json'],
      ['consentMode', 'dismiss'],
    ] as const) {
      const res = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'layout_probe_diff',
          arguments: {
            beforeReportJsonPath: 'nonexistent.json',
            scan: { urls: ['http://127.0.0.1:4173'], [k]: v },
          },
        },
      });
      expect((res?.error as { code: number }).code).toBe(-32602);
    }
  });

  it('evaluates LayoutSpecV2 tokens + ai-slop advisories with strict L0 isolation in core pipeline', () => {
    const atoms = [makeAtom('a1', 24, 40, 100, 36), makeAtom('a2', 136, 40, 100, 36)];
    const v2Spec: LayoutSpecV2Document = {
      version: 2,
      rules: [],
      designTokens: [
        {
          id: 'brand-tokens',
          platform: 'web',
          scope: '*',
          unit: 'px',
          tolerance: 0,
          values: { controlHeight: [36, 44], fontSize: [14, 16] },
          brandColors: ['#6366f1'],
        },
      ],
    };
    const parsed = parseInputSpec(v2Spec);
    expect(parsed.version).toBe(2);

    const dtcg = parseDtcgTokens({
      brand: {
        primary: {
          $type: 'color',
          $value: { colorSpace: 'srgb', components: [0.388, 0.4, 0.945], hex: '#6366f1' },
        },
      },
      space: {
        md: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
      },
    });
    expect(dtcg.tokens['brand.primary'].type).toBe('color');
    expect(dtcg.tokens['space.md'].type).toBe('dimension');

    const off = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { advisories: 'off' },
    });
    const on = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: {
        layoutSpec: v2Spec,
        advisories: 'ai-slop',
        surface: 'marketing-landing',
      },
      styleFacts: {
        gradientCount: 3,
        gradientSurfaceAtomIds: ['hero', 'cta', 'card'],
        gradientTextCount: 1,
        gradientTextAtomIds: ['h1'],
        stackedGradientButtonCount: 2,
        stackedGradientButtonAtomIds: ['b1', 'b2'],
        blurOrbCount: 2,
        blurOrbAtomIds: ['orb1', 'orb2'],
        restingGlowCount: 2,
        restingGlowAtomIds: ['g1', 'g2'],
        restingGlowColors: ['#6366f1', '#6366f1'],
        nestedCardChains: [{ depth: 3, atomIds: ['c1', 'c2', 'c3'], isWorkspaceCanvasShell: false }],
        iconCardGroups: [{ groupId: 'grid', cardCount: 4, isMediaOrCatalog: false, atomIds: ['i1', 'i2', 'i3', 'i4'] }],
        eyebrowPillCount: 1,
        eyebrowPillAtomIds: ['pill'],
        infinitePingDotCount: 1,
        infinitePingDotAtomIds: ['dot'],
        heroSlots: {
          detected: true,
          centeredEyebrow: true,
          centeredHeadline: true,
          centeredSubtitle: true,
          centeredCtaGroup: true,
          centeredPreviewMedia: false,
          atomIds: ['h1'],
        },
        structuralEmojiCount: 4,
        structuralEmojiAtomIds: ['e1', 'e2', 'e3', 'e4'],
        h1FontSizePx: 48,
        bodyFontSizePx: 16,
        centeredLongProseCount: 2,
        centeredLongProseAtomIds: ['p1', 'p2'],
        radiusSamples: [
          { atomId: 'r1', radiusPx: 12 },
          { atomId: 'r2', radiusPx: 12 },
        ],
        concentricPairs: [],
        colorSamples: [{ atomId: 'hero', hex: '#6366f1', weight: 100 }],
        truncated: false,
        nodesVisited: 40,
      },
      viewKey: 'v1',
      scopeId: 'doc:0',
    });

    // Ironclad L3 isolation: findings, metrics, gridScore, overlay DTO identical
    expect(on.findings).toStrictEqual(off.findings);
    expect(on.metrics).toStrictEqual(off.metrics);
    expect(on.decisions).toStrictEqual(off.decisions);
    expect(buildOverlayDto(on)).toStrictEqual(buildOverlayDto(off));
    expect(on.advisories?.mode).toBe('ai-slop');
    expect(on.advisories?.state).toBe('measured');
    expect(on.advisories?.excludedBySpec.length).toBeGreaterThan(0);
    expect(on.specViolations).toEqual([]);
  });

  it('Combo 6 (Node): marks legacy 0.8.1 report diff without provenance as unverified, never false resolved', () => {
    const atomA = makeAtom('btn-save', 40, 40, 100, 36);
    const atomB = makeAtom('btn-apply', 40, 100, 100, 36);
    const atomC = makeAtom('btn-cancel', 44, 160, 100, 36);
    const beforeAnalysis = analyzeAtomsAndOptical({
      atoms: [atomA, atomB, atomC],
      viewport: { width: 1280, height: 800 },
    });
    const afterAnalysis = analyzeAtomsAndOptical({
      atoms: [atomA, atomB, makeAtom('btn-cancel', 40, 160, 100, 36)],
      viewport: { width: 1280, height: 800 },
    });
    expect(beforeAnalysis.findings.length).toBeGreaterThan(0);
    expect(afterAnalysis.findings.length).toBe(0);

    const legacyBefore: ScanView = {
      url: 'http://127.0.0.1:4173/',
      title: 'Legacy 0.8.1',
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
      analysis: beforeAnalysis,
      scannedAt: '2026-01-01T00:00:00.000Z',
    };
    const rescanAfter: ScanView = {
      ...legacyBefore,
      analysis: afterAnalysis,
      scannedAt: '2026-12-23T00:00:00.000Z',
    };

    // Legacy diffScanFindings without sameConfiguration: true -> unverified
    const legacyDiff = diffScanFindings([legacyBefore], [rescanAfter], { sameConfiguration: false });
    expect(legacyDiff.every((c) => c.status === 'unverified')).toBe(true);
    expect(legacyDiff.some((c) => c.status === 'resolved')).toBe(false);

    // Strict diffExtendedScanViews without provenance -> comparable: false, unverified, never resolved
    const strictDiff = diffExtendedScanViews([legacyBefore], [rescanAfter]);
    expect(strictDiff.comparable).toBe(false);
    expect(strictDiff.reasons).toContain('missing-configuration-provenance');
    expect(strictDiff.summary.resolved).toBe(0);
    expect(strictDiff.summary.unverified).toBeGreaterThan(0);

    // HTML report renders both legacy and extended views cleanly
    const html = buildHtmlReport([legacyBefore], { lang: 'en' });
    expect(html).toContain('Legacy 0.8.1');
  });

  it('Combo 8 (CLI): runs caliper tokens import and caliper consistency subprocesses end-to-end', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-c3-cli-'));
    try {
      // 1. caliper tokens import
      const tokensPath = join(tmp, 'design.tokens.json');
      const mappingPath = join(tmp, 'mapping.json');
      const specOutPath = join(tmp, 'layout-spec.v2.json');
      writeFileSync(
        tokensPath,
        JSON.stringify({
          brand: {
            accent: {
              $type: 'color',
              $value: { colorSpace: 'srgb', components: [0.39, 0.4, 0.95], hex: '#6366f1' },
            },
          },
          space: {
            sm: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
            md: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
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
              scope: '*',
              unit: 'px',
              tolerance: 0,
              metrics: { spacing: ['space.'] },
              brandColors: ['brand.accent'],
            },
          ],
        }),
      );

      const tokRes = runCli(
        ['tokens', 'import', tokensPath, '--mapping', mappingPath, '--out', specOutPath, '--json'],
        tmp,
      );
      expect(tokRes.status, tokRes.stderr).toBe(0);
      const tokJson = JSON.parse(tokRes.stdout);
      expect(tokJson.version).toBe(2);
      expect(tokJson.designTokenSetCount).toBe(1);
      expect(existsSync(specOutPath)).toBe(true);
      const compiledSpec = parseInputSpec(JSON.parse(readFileSync(specOutPath, 'utf8')));
      expect(compiledSpec.version).toBe(2);

      // 2. caliper consistency across multi-view drawer reports (10 footer-end + 1 outlier footer-start)
      const obsList: CrossViewObservation[] = [];
      for (let i = 0; i < 11; i++) {
        obsList.push({
          viewId: `view-${i}`,
          pageKey: `http://127.0.0.1/page-${i}`,
          surfaceKey: `drawer-${i}`,
          templateKey: `tpl-${i}`,
          platform: 'web',
          viewportWidth: 1440,
          direction: 'ltr',
          archetype: 'drawer-form',
          logicalSlot: i === 10 ? 'footer-start' : 'footer-end',
          primaryLogicalSide: i === 10 ? 'start' : 'end',
          complete: true,
          atomIds: [`btn-${i}`],
        });
      }
      const rep1 = join(tmp, 'report-a.json');
      const rep2 = join(tmp, 'report-b.json');
      writeFileSync(
        rep1,
        JSON.stringify([{ url: 'http://127.0.0.1/a', consistencyObservations: obsList.slice(0, 6) }]),
      );
      writeFileSync(
        rep2,
        JSON.stringify([{ url: 'http://127.0.0.1/b', consistencyObservations: obsList.slice(6) }]),
      );

      const outDir = join(tmp, 'consistency-out');
      mkdirSync(outDir, { recursive: true });
      const consRes = runCli(
        ['consistency', rep1, rep2, '--out', outDir, '--lang', 'en', '--json'],
        tmp,
      );
      expect(consRes.status, consRes.stderr).toBe(0);
      const consJson = JSON.parse(consRes.stdout);
      expect(consJson.summary.affectsScore).toBe(false);
      expect(consJson.summary.affectsGate).toBe(false);
      expect(consJson.result.advisories.length).toBeGreaterThanOrEqual(1);
      expect(consJson.result.advisories[0].outlierValue).toBe('start');
      expect(existsSync(join(outDir, 'consistency-report.json'))).toBe(true);
      expect(existsSync(join(outDir, 'consistency-report.html'))).toBe(true);
      const consHtml = readFileSync(join(outDir, 'consistency-report.html'), 'utf8');
      expect(consHtml).toContain('Cross-View');
      expect(consHtml).toContain('drawer-10');

      // Direct SDK analyzeCrossViewConsistency matches CLI result
      const direct = analyzeCrossViewConsistency(obsList, { lang: 'en' });
      expect(direct.advisories.length).toBe(consJson.result.advisories.length);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
