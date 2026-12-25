import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planCoverage } from '../src/adapters/web/coverage/plan.js';
import { buildViewProvenance } from '../src/adapters/web/scan/measure.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import { encodePng, type PixelImage } from '../src/core/png-codec.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import { placeRedlineBadge, type PlacedBadgeRect } from '../src/core/redline-badge-layout.js';
import { UI_CALIPER_VERSION } from '../src/core/version.js';
import type { CssRootCauseHint } from '../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';
import type { ScanView, ViewProvenance } from '../src/core/types/scan.js';
import { buildCompactMcpScanPayload } from '../src/interfaces/coverage-output.js';
import { readBeforeReportFile } from '../src/interfaces/mcp/diff/read.js';
import { McpInvalidParamsError } from '../src/interfaces/mcp/protocol.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';
import { sameTarget } from '../src/report/diff-core.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';
import { diffScanFindings, summarizeFinding } from '../src/report/finding-evidence.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { makeBoxRect, makeFrozenAtom } from './support/step-b-fixtures.js';

const CLI_DIST = resolve(process.cwd(), 'dist/interfaces/cli.js');
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-v092-pr3-node-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeBaseProvenance(overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-v092-pr3',
    detectorVersion: '0.9.1',
    planKey: 'web:13inch:1280x800',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: 'https://app.test/',
      effective: 'https://app.test/',
      platform: 'web',
      profile: '13inch',
      width: 1280,
      height: 800,
      scheme: 'no-preference',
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

function makeView(opts: {
  findings?: LayoutFinding[];
  provenance?: ViewProvenance;
  decisions?: ScanView['analysis']['decisions'];
  probedAtomIds?: string[];
  contrastPassedAtomIds?: string[];
  media?: NonNullable<ScanView['analysis']['coverage']>['media'];
  geometryOverride?: Record<string, unknown>;
  colorScheme?: 'light' | 'dark';
  foldIndex?: number;
  totalFolds?: number;
  layer?: ScanView['layer'];
  viewport?: ScanView['viewport'];
  screenshotPath?: string;
  crops?: ScanView['crops'];
} = {}): ScanView {
  const findings = opts.findings ?? [];
  const defaultAtom = makeFrozenAtom('A-1', makeBoxRect(40, 40, 140, 36), {
    selector: 'button:nth-of-type(1)',
    label: 'button "Send confirmation to account 12345"',
  });
  const decisions = opts.decisions ?? [
    {
      atomId: defaultAtom.id,
      selector: defaultAtom.selector,
      kind: defaultAtom.kind,
      label: defaultAtom.label,
      regionId: defaultAtom.regionId,
      rect: defaultAtom.rect,
      edges: {},
    },
  ];
  const viewport = opts.viewport ?? { id: '13inch', label: '13-inch', width: 1280, height: 800 };
  return {
    url: 'https://app.test/',
    title: 'Test',
    scannedAt: '2026-12-25T00:00:00.000Z',
    platform: 'web',
    unit: 'px',
    viewport,
    ...(opts.colorScheme ? { colorScheme: opts.colorScheme } : {}),
    ...(opts.foldIndex !== undefined ? { foldIndex: opts.foldIndex } : {}),
    ...(opts.totalFolds !== undefined ? { totalFolds: opts.totalFolds } : {}),
    ...(opts.layer ? { layer: opts.layer } : {}),
    ...(opts.screenshotPath ? { screenshotPath: opts.screenshotPath } : {}),
    ...(opts.crops ? { crops: opts.crops } : {}),
    provenance: opts.provenance ?? makeBaseProvenance(),
    analysis: {
      viewport: { width: viewport.width, height: viewport.height },
      xRails: [],
      yRails: [],
      decisions,
      findings,
      metrics: {
        totalAtoms: decisions.length,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: { atomsExtracted: decisions.length, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: decisions.length, retained: decisions.length, truncated: 0 },
        bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
        geometry: (opts.geometryOverride as NonNullable<ScanView['analysis']['coverage']>['geometry']) ?? {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesApplicable: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: true,
          eligible: decisions.length,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: decisions.length,
          evaluated: decisions.length,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: opts.probedAtomIds ?? ['A-1'],
          contrastPassedAtomIds: opts.contrastPassedAtomIds ?? [],
        },
        ...(opts.media ? { media: opts.media } : {}),
      },
    },
  };
}

function makeFinding(overrides: Partial<LayoutFinding> = {}): LayoutFinding {
  const atom = makeFrozenAtom('A-1', makeBoxRect(40, 40, 140, 36), {
    selector: 'button:nth-of-type(1)',
    label: 'button "Send confirmation to account 12345"',
  });
  return {
    id: 'OPT-1',
    rule: 'low-contrast-text',
    axis: 'optical',
    severity: 'error',
    subject: atom,
    anchor: atom,
    deltaPx: 2.1,
    crossRegion: false,
    message: 'Low contrast text',
    ...overrides,
  };
}

describe('v0.9.2 PR 3 Node Regressions (Diff, CLI, MCP, Reports, Redline)', () => {
  it('[P1-1] configurationKey includes effective L0 analyzer & optical threshold overrides and rejects cross-threshold diff', () => {
    const key = makeBaseProvenance().key;
    const baseProv = buildViewProvenance({}, false, 'off', true, false, key, true, 'url-fp', 'sess-fp');
    const explicitDefaultsProv = buildViewProvenance(
      {
        analyzerOptions: {
          direction: 'ltr',
          alignTolerancePx: 1.5,
          nearMissMinPx: 2,
          heightNearMissMinPx: 2.5,
          heightNearMissMaxPx: 10,
          enableSpacingRules: true,
          enableDomRules: true,
        },
        pillOpticalOptions: { checkContrast: true, minAsymmetry: 1.5 },
      },
      false,
      'off',
      true,
      false,
      key,
      true,
      'url-fp',
      'sess-fp',
    );
    expect(explicitDefaultsProv.configurationKey).toBe(baseProv.configurationKey);
    expect(explicitDefaultsProv.effectiveConfig?.l0Thresholds).toBeUndefined();

    const customHeightProv = buildViewProvenance(
      { analyzerOptions: { heightNearMissMinPx: 1 } },
      false,
      'off',
      true,
      false,
      key,
      true,
      'url-fp',
      'sess-fp',
    );
    expect(customHeightProv.configurationKey).not.toBe(baseProv.configurationKey);
    expect(customHeightProv.effectiveConfig?.l0Thresholds?.heightNearMissMinPx).toBe(1);

    const customOpticalProv = buildViewProvenance(
      { pillOpticalOptions: { checkContrast: false } },
      false,
      'off',
      true,
      false,
      key,
      true,
      'url-fp',
      'sess-fp',
    );
    expect(customOpticalProv.configurationKey).not.toBe(baseProv.configurationKey);

    const beforeView = makeView({ findings: [makeFinding()], provenance: customHeightProv });
    const afterView = makeView({ findings: [], provenance: baseProv, contrastPassedAtomIds: ['A-1'] });
    const ext = diffExtendedScanViews([beforeView], [afterView]);
    expect(ext.comparable).toBe(false);
    expect(ext.reasons).toContain('configuration-mismatch');
    expect(ext.summary.resolved).toBe(0);
    expect(ext.summary.unverified).toBe(1);
    const sdk = diffScanFindings([beforeView], [afterView], { sameConfiguration: true });
    expect(sdk.every((c) => c.status === 'unverified')).toBe(true);
  });

  it('[P1-3] sameTarget and diff reject …#trunc labels and differing hashed suffixes on positional selectors', () => {
    const baseDec = makeView().analysis.decisions[0];
    expect(
      sameTarget(
        { ...baseDec, label: 'button "Send confirmation to acc…#trunc"' },
        { ...baseDec, label: 'button "Send confirmation to acc…#trunc"' },
      ),
    ).toBe(false);
    expect(
      sameTarget(
        { ...baseDec, label: 'button "Send confirmation…#11111111"' },
        { ...baseDec, label: 'button "Send confirmation…#22222222"' },
      ),
    ).toBe(false);
    expect(
      sameTarget(
        { ...baseDec, label: 'button "Send confirmation…#11111111"' },
        { ...baseDec, label: 'button "Send confirmation…#11111111"' },
      ),
    ).toBe(true);

    const beforeTrunc = makeView({
      findings: [
        makeFinding({
          subject: makeFrozenAtom('A-1', makeBoxRect(40, 40, 140, 36), {
            selector: 'button:nth-of-type(1)',
            label: 'button "Long label…#trunc"',
          }),
        }),
      ],
      decisions: [{ ...baseDec, label: 'button "Long label…#trunc"' }],
    });
    const afterTrunc = makeView({
      findings: [],
      decisions: [{ ...baseDec, label: 'button "Long label…#trunc"' }],
      contrastPassedAtomIds: ['A-1'],
    });
    expect(diffScanFindings([beforeTrunc], [afterTrunc], { sameConfiguration: true })[0]?.status).toBe(
      'unverified',
    );
  });

  it('[P1-5] readBeforeReportFile rejects non-L0 rules, invalid rule-axis pairs, and inconsistent BoxRect geometry', () => {
    const dir = createTempDir();
    const writeReport = (name: string, views: unknown) => {
      const p = join(dir, name);
      writeFileSync(p, JSON.stringify(views), 'utf8');
      return p;
    };

    const l1Path = writeReport('l1.json', [
      makeView({ findings: [makeFinding({ rule: 'web-target-size-minimum' as LayoutFinding['rule'] })] }),
    ]);
    expect(() => readBeforeReportFile(l1Path, { allowedRootDir: dir })).toThrow(McpInvalidParamsError);

    const badAxisPath = writeReport('bad-axis.json', [
      makeView({ findings: [makeFinding({ rule: 'element-crowded', axis: 'optical' })] }),
    ]);
    expect(() => readBeforeReportFile(badAxisPath, { allowedRootDir: dir })).toThrow(McpInvalidParamsError);

    const brokenAtom = makeFrozenAtom('A-1', makeBoxRect(40, 40, 100, 36), { selector: '#ok' });
    const badRectPath = writeReport('bad-rect.json', [
      makeView({
        findings: [
          makeFinding({
            subject: { ...brokenAtom, rect: { ...brokenAtom.rect, midX: brokenAtom.rect.midX + 1111 } },
          }),
        ],
      }),
    ]);
    expect(() => readBeforeReportFile(badRectPath, { allowedRootDir: dir })).toThrow(McpInvalidParamsError);

    const validMultiAxisPath = writeReport('valid-multi-axis.json', [
      makeView({
        findings: [
          makeFinding({ id: 'F-1', rule: 'content-clipped-or-overflow', axis: 'optical' }),
          makeFinding({ id: 'F-2', rule: 'form-label-control-misalign', axis: 'y' }),
          makeFinding({ id: 'F-3', rule: 'popover-anchor-misalign', axis: 'y' }),
        ],
      }),
    ]);
    expect(readBeforeReportFile(validMultiAxisPath, { allowedRootDir: dir }).views[0].analysis.findings).toHaveLength(3);
  });

  it('[P2-1] planCoverage preserves explicit viewport order identically to omitted defaults', () => {
    const omitted = planCoverage({ urls: ['https://app.test/'], maxObservations: 1 });
    const explicitDefault = planCoverage({
      urls: ['https://app.test/'],
      viewports: [
        { id: '13inch', label: '13-inch', width: 1280, height: 800 },
        { id: '27inch-1080p', label: '27-inch', width: 1920, height: 1080 },
      ],
      maxObservations: 1,
    });
    expect(explicitDefault.observations.map((s) => s.viewport.id)).toEqual(omitted.observations.map((s) => s.viewport.id));
    expect(explicitDefault.observations[0].viewport.id).toBe('13inch');

    const customOrder = planCoverage({
      urls: ['https://app.test/'],
      viewports: [
        { id: '640x480', label: '640x480', width: 640, height: 480 },
        { id: '1920x1080', label: '1920x1080', width: 1920, height: 1080 },
      ],
      maxObservations: 2,
    });
    expect(customOrder.observations.map((s) => `${s.ordinal}:${s.viewport.id}`)).toEqual(['0:640x480', '1:1920x1080']);
  });

  it('[P2-2] reordered coverage.geometry keys remain comparable with zero coverage-mismatch', () => {
    const cta = makeFrozenAtom('A-1', makeBoxRect(40, 40, 120, 36), { selector: '#cta' });
    const f = makeFinding({ subject: cta, anchor: cta });
    const dec = [
      { atomId: 'A-1', selector: '#cta', kind: 'control' as const, label: 'button "CTA"', regionId: 'main', rect: cta.rect, edges: {} },
    ];
    const before = makeView({
      findings: [f],
      decisions: dec,
      geometryOverride: {
        railsExecuted: true,
        spacingExecuted: true,
        domRulesApplicable: true,
        domRulesExecuted: true,
        mobileRulesApplicable: false,
        truncated: false,
      },
    });
    const after = makeView({
      findings: [f],
      decisions: dec,
      geometryOverride: {
        truncated: false,
        mobileRulesApplicable: false,
        domRulesExecuted: true,
        domRulesApplicable: true,
        spacingExecuted: true,
        railsExecuted: true,
      },
    });
    const diff = diffExtendedScanViews([before], [after]);
    expect(diff.comparable).toBe(true);
    expect(diff.reasons).toEqual([]);
    expect(diff.summary.persisting).toBe(1);
  });

  it('[P2-3] synthetic DOM (horizontal-page-overflow, image-aspect-distortion) & popover rules diff accurately', () => {
    const wideA = makeFrozenAtom('dom-overflow-0', makeBoxRect(0, 0, 1400, 40), {
      selector: '#wide-a',
      regionId: 'dom-meta',
      label: 'div#wide-a',
    });
    const wideB = makeFrozenAtom('dom-overflow-0', makeBoxRect(0, 0, 1380, 40), {
      selector: '#wide-b',
      regionId: 'dom-meta',
      label: 'div#wide-b',
    });
    const vpAtom = makeFrozenAtom('viewport', makeBoxRect(0, 0, 1280, 800), {
      selector: 'viewport',
      regionId: 'dom-meta',
      label: 'viewport',
    });
    const overflowA = makeFinding({
      id: 'DM-1',
      rule: 'horizontal-page-overflow',
      axis: 'spacing',
      subject: wideA,
      anchor: vpAtom,
      deltaPx: 120,
    });
    const overflowB = { ...overflowA, subject: wideB, deltaPx: 100 };

    expect(
      diffScanFindings([makeView({ findings: [overflowA] })], [makeView({ findings: [overflowB] })], {
        sameConfiguration: true,
      })[0]?.status,
    ).toBe('persisting');
    expect(
      diffScanFindings([makeView({ findings: [overflowA] })], [makeView({ findings: [] })], {
        sameConfiguration: true,
      })[0]?.status,
    ).toBe('resolved');

    const imgAtom = makeFrozenAtom('img-distort-0', makeBoxRect(20, 20, 200, 100), {
      selector: '#hero-img',
      regionId: 'dom-meta',
      label: 'img "Hero"',
    });
    const imgFinding = makeFinding({
      id: 'DM-2',
      rule: 'image-aspect-distortion',
      axis: 'optical',
      subject: imgAtom,
      anchor: imgAtom,
      deltaPx: 0,
    });
    expect(
      diffScanFindings([makeView({ findings: [imgFinding] })], [makeView({ findings: [imgFinding] })], {
        sameConfiguration: true,
      })[0]?.status,
    ).toBe('persisting');
    expect(
      diffScanFindings(
        [makeView({ findings: [imgFinding] })],
        [makeView({ findings: [], media: { healthyImages: [{ selector: '#hero-img', label: 'img "Hero"' }] } })],
        { sameConfiguration: true },
      )[0]?.status,
    ).toBe('resolved');
    expect(
      diffScanFindings([makeView({ findings: [imgFinding] })], [makeView({ findings: [] })], {
        sameConfiguration: true,
      })[0]?.status,
    ).toBe('unverified');
    expect(
      diffScanFindings(
        [makeView({ findings: [imgFinding] })],
        [
          makeView({
            findings: [],
            media: { healthyImages: [{ selector: '#hero-img', label: 'img "Hero"' }], imagesTruncated: true },
          }),
        ],
        { sameConfiguration: true },
      )[0]?.status,
    ).toBe('unverified');

    const popLayer: ScanView['layer'] = {
      id: 'layer-1',
      kind: 'popover',
      label: 'Menu',
      index: 1,
    };
    const popProv = makeBaseProvenance({
      key: { ...makeBaseProvenance().key, layerPath: ['base', 'layer-1'] },
    });
    const popFinding = makeFinding({
      id: 'LY-1',
      rule: 'popover-viewport-overflow',
      axis: 'spacing',
      subject: makeFrozenAtom('pop-1', makeBoxRect(1100, 40, 240, 120), { selector: '#menu', regionId: 'overlay' }),
      anchor: vpAtom,
    });
    expect(
      diffScanFindings(
        [makeView({ findings: [popFinding], layer: popLayer, provenance: popProv })],
        [makeView({ findings: [], layer: popLayer, provenance: popProv })],
        { sameConfiguration: true },
      )[0]?.status,
    ).toBe('resolved');
  });

  it('[P2-4] FindingChange emits colorScheme and foldIndex to distinguish colorScheme:both and multi-fold changes', () => {
    const cta = makeFrozenAtom('A-1', makeBoxRect(40, 40, 120, 36), { selector: '#cta' });
    const f = makeFinding({ subject: cta, anchor: cta });
    const dec = [
      { atomId: 'A-1', selector: '#cta', kind: 'control' as const, label: 'button "CTA"', regionId: 'main', rect: cta.rect, edges: {} },
    ];
    const lightProv = makeBaseProvenance({
      planned: 2,
      ordinal: 0,
      key: { ...makeBaseProvenance().key, ordinal: 0, scheme: 'light', fold: 0 },
    });
    const darkProv = makeBaseProvenance({
      planned: 2,
      ordinal: 1,
      key: { ...makeBaseProvenance().key, ordinal: 1, scheme: 'dark', fold: 1 },
    });
    const before = [
      makeView({ findings: [f], decisions: dec, provenance: lightProv, colorScheme: 'light', foldIndex: 0, totalFolds: 2 }),
      makeView({ findings: [f], decisions: dec, provenance: darkProv, colorScheme: 'dark', foldIndex: 1, totalFolds: 2 }),
    ];
    const after = [
      makeView({ findings: [f], decisions: dec, provenance: lightProv, colorScheme: 'light', foldIndex: 0, totalFolds: 2 }),
      makeView({ findings: [], decisions: dec, provenance: darkProv, colorScheme: 'dark', foldIndex: 1, totalFolds: 2, contrastPassedAtomIds: ['A-1'] }),
    ];
    const sdkChanges = diffScanFindings(before, after, { sameConfiguration: true });
    expect(sdkChanges.map((c) => `${c.colorScheme}:f${c.foldIndex}:${c.status}`).sort()).toEqual([
      'dark:f1:resolved',
      'light:f0:persisting',
    ]);
    const mcpDiff = diffExtendedScanViews(before, after);
    expect(mcpDiff.changes.map((c) => `${c.colorScheme}:f${c.foldIndex}:${c.status}`).sort()).toEqual([
      'dark:f1:resolved',
      'light:f0:persisting',
    ]);
  });

  it('[P2-5] CLI lazy-loads subcommands without importing playwright on --version, --help, or invalid args', () => {
    expect(execFileSync(process.execPath, [CLI_DIST, '--version'], { encoding: 'utf8' }).trim()).toBe(UI_CALIPER_VERSION);
    expect(execFileSync(process.execPath, [CLI_DIST, '--help'], { encoding: 'utf8' })).toContain('Usage:');

    const dir = createTempDir();
    const hookPath = join(dir, 'deny-pw.mjs');
    writeFileSync(
      hookPath,
      `export async function resolve(specifier, context, next) {
         if (specifier === 'playwright' || specifier.startsWith('playwright/')) {
           throw new Error('Playwright must not be imported during fast CLI exit');
         }
         return next(specifier, context);
       }`,
      'utf8',
    );
    const out = execFileSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,import { register } from 'node:module'; register(${JSON.stringify(`file://${hookPath}`)});`,
        CLI_DIST,
        '--version',
      ],
      { encoding: 'utf8' },
    );
    expect(out.trim()).toBe(UI_CALIPER_VERSION);
  });

  it('[P2-6] caliper mobile and macos reject web, dev, and cross-platform flags instead of silently ignoring them', () => {
    const runFail = (args: string[]) => {
      try {
        execFileSync(process.execPath, [CLI_DIST, ...args], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { ok: true, stderr: '' };
      } catch (err) {
        const e = err as { stderr?: string };
        return { ok: false, stderr: String(e.stderr ?? '') };
      }
    };

    for (const args of [
      ['mobile', '--viewports', '13inch'],
      ['mobile', '--pid', '123'],
      ['mobile', '--port', '3000'],
      ['mobile', '--mobile-emulation'],
      ['mobile', 'https://example.com'],
      ['macos', '--viewports', '13inch'],
      ['macos', '--ready-selector', '#app'],
      ['macos', '--port', '3000'],
      ['macos', '--density', '3'],
      ['macos', 'https://example.com'],
    ]) {
      const res = runFail(args);
      expect(res.ok, `Expected failure for: ${args.join(' ')}`).toBe(false);
      expect(res.stderr).toMatch(/not supported|unexpected positional/i);
    }
  });

  it('[P2-7] MCP layout_probe_scan and layout_probe_diff reject string viewports and null numeric/lang options with -32602', async () => {
    const dir = createTempDir();
    const reportPath = join(dir, 'before.json');
    writeFileSync(reportPath, JSON.stringify([makeView()]), 'utf8');

    const badPayloads: Array<Record<string, unknown>> = [
      { urls: ['https://app.test/'], viewports: '640x480' },
      { urls: ['https://app.test/'], timeoutMs: null },
      { urls: ['https://app.test/'], waitAfterLoadMs: null },
      { urls: ['https://app.test/'], maxLayersPerPage: null },
      { urls: ['https://app.test/'], lang: null },
    ];

    for (const args of badPayloads) {
      const scanResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'layout_probe_scan', arguments: args },
      });
      expect((scanResp as { error?: { code?: number } })?.error?.code).toBe(-32602);

      const diffResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'layout_probe_diff', arguments: { beforeReportJsonPath: reportPath, scan: args } },
      });
      expect((diffResp as { error?: { code?: number } })?.error?.code).toBe(-32602);
    }
  });

  it('[P2-8] summarizeFinding and compact MCP payload preserve rootCause when present and omit when absent', () => {
    const rc: CssRootCauseHint = {
      patternId: 'missing-object-fit',
      culpritSelector: '#hero',
      confidence: 'supported',
      properties: [{ selector: '#hero', property: 'objectFit', computedValue: 'fill' }],
      summary: 'Image stretches without object-fit',
      suggestedCssFix: 'Add object-fit: cover',
      autoFix: false,
    };
    const withRc = makeFinding({ rootCause: rc });
    const withoutRc = makeFinding();
    const view = makeView({ findings: [withRc, withoutRc] });

    expect(summarizeFinding(withRc, view).rootCause).toEqual(rc);
    expect('rootCause' in summarizeFinding(withoutRc, view)).toBe(false);

    const payload = buildCompactMcpScanPayload([view], { fallbackPlatform: 'web' });
    const firstView = (payload.views as Array<{ findings: Array<{ rootCause?: unknown }> }>)[0];
    expect(firstView.findings[0].rootCause).toEqual(rc);
    expect('rootCause' in firstView.findings[1]).toBe(false);
  });

  it('[P2-9] summarizeViewCoverage splits spacing-off vs dom-off warnings without contradiction in en & zh', () => {
    const spacingOffDomOn = makeView({
      geometryOverride: {
        railsExecuted: true,
        spacingExecuted: false,
        domRulesApplicable: true,
        domRulesExecuted: true,
        mobileRulesApplicable: false,
        truncated: false,
      },
    });
    const enSum = summarizeViewCoverage(spacingOffDomOn, 'en');
    expect(enSum.notes.some((n) => n.text.includes('Spacing layout rules were not executed'))).toBe(true);
    expect(enSum.notes.some((n) => n.text.includes('DOM'))).toBe(false);

    const zhSum = summarizeViewCoverage(spacingOffDomOn, 'zh');
    expect(zhSum.notes.some((n) => n.text.includes('间距布局规则未执行'))).toBe(true);
    expect(zhSum.notes.some((n) => n.text.includes('DOM'))).toBe(false);

    const bothOff = makeView({
      geometryOverride: {
        railsExecuted: true,
        spacingExecuted: false,
        domRulesApplicable: true,
        domRulesExecuted: false,
        mobileRulesApplicable: false,
        truncated: false,
      },
    });
    expect(
      summarizeViewCoverage(bothOff, 'en').notes.some((n) =>
        n.text.includes('Spacing and DOM layout rules were not executed'),
      ),
    ).toBe(true);
  });

  it('[P2-10] buildHtmlReport URL-encodes #, %, and spaces in overview, crop, and zoom image URLs', () => {
    const dir = createTempDir();
    const shotsDir = join(dir, 'screenshots');
    const cropsDir = join(shotsDir, 'crops');
    mkdirSync(cropsDir, { recursive: true });
    const overviewPath = join(shotsDir, 'view#1 50%.png');
    const cropPath = join(cropsDir, 'crop#1 50%.png');
    const finding = makeFinding({ id: 'F-1', cropScreenshotPath: cropPath });
    const view = makeView({
      findings: [finding],
      screenshotPath: overviewPath,
      crops: [
        {
          id: 'CROP-1',
          findingIds: ['F-1'],
          rules: ['low-contrast-text'],
          severity: 'error',
          screenshotPath: cropPath,
          clip: { x: 0, y: 0, width: 200, height: 120 },
          summary: 'Crop 1',
        },
      ],
    });
    const html = buildHtmlReport([view], { lang: 'en' });
    expect(html).toContain('screenshots/view%231%2050%25.png');
    expect(html).toContain('screenshots/crops/crop%231%2050%25.png');
    expect(html).not.toContain('src="screenshots/view#1');
    expect(html).not.toContain('data-zoom-src="screenshots/crops/crop#1');
  });

  it('[P2-11 & P2-12] offscreen redline avoids HUD overlap on bottom-right findings and spreads 6 badges without overlap in shallow focusClip', () => {
    const width = 640;
    const height = 480;
    const data = new Uint8ClampedArray(width * height * 4);
    data.fill(255);
    const img: PixelImage = { width, height, data };
    const subj = makeFrozenAtom('A-1', makeBoxRect(500, 472, 30, 8), { selector: '#br' });
    const f = makeFinding({
      id: 'R-1',
      rule: 'viewport-edge-flush',
      axis: 'spacing',
      severity: 'error',
      subject: subj,
      anchor: subj,
      deltaPx: 0,
    });
    const view = makeView({
      findings: [f],
      viewport: { id: '640x480', label: '640x480', width, height },
    });
    const dto = buildOverlayDto(view.analysis, undefined, 'px');
    const painted = drawRedlineOnPixelImage(img, dto, { scaleFactor: 1, showGlobalRails: false, showHud: true });

    let redOutsideHud = 0;
    for (let y = 380; y < 444; y++) {
      for (let x = 350; x < 640; x++) {
        const idx = (y * width + x) * 4;
        if (painted.data[idx] > 200 && painted.data[idx + 1] < 70 && painted.data[idx + 2] < 70) redOutsideHud++;
      }
    }
    expect(redOutsideHud).toBeGreaterThan(200);
    expect(encodePng(painted).byteLength).toBeGreaterThan(1000);

    const placed: PlacedBadgeRect[] = [];
    for (let i = 0; i < 6; i++) {
      const box = placeRedlineBadge({
        anchorX: 6,
        anchorTop: 15,
        anchorBottom: 25,
        badgeW: 78,
        badgeH: 16,
        minX: 2,
        maxX: 640 - 78 - 2,
        minY: 2,
        maxY: 40 - 16 - 2,
        gap: 4,
        placed,
      });
      expect(box.x).toBeGreaterThanOrEqual(2);
      expect(box.x + box.w).toBeLessThanOrEqual(638);
      expect(box.y).toBeGreaterThanOrEqual(2);
      expect(box.y + box.h).toBeLessThanOrEqual(38);
      for (const prev of placed) {
        const overlaps = !(
          box.x + box.w <= prev.x ||
          box.x >= prev.x + prev.w ||
          box.y + box.h <= prev.y ||
          box.y >= prev.y + prev.h
        );
        expect(overlaps, `Badge ${i} overlapped an earlier badge`).toBe(false);
      }
      placed.push(box);
    }
    expect(Math.max(...placed.map((p) => p.x + p.w))).toBeGreaterThan(200);
  });
});
