import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
} from '../../../src/interfaces/mcp/diff/read.js';
import { parseMcpDiffParams } from '../../../src/interfaces/mcp/diff/schema.js';
import { McpInvalidParamsError } from '../../../src/interfaces/mcp/protocol.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeProvenance(url: string, overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey: 'cfg-w4-5',
    urlFingerprint: `fp:${url}`,
    sessionFingerprint: 'sess-w4-5',
    planKey: 'web:13inch:1440x900:light:f1',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: url,
      effective: url,
      platform: 'web',
      profile: '13inch',
      width: 1440,
      height: 900,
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

function makeFullView(options: {
  readonly url?: string;
  readonly findings?: readonly LayoutFinding[];
  readonly provenance?: ViewProvenance;
} = {}): ScanView {
  const url = options.url ?? 'http://127.0.0.1:4173/orders';
  const findings = options.findings ?? [];
  const btnRect = box(24, 80, 120, 32);
  const anchorRect = box(20, 140, 120, 32);
  return {
    url,
    title: 'Orders',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
    provenance: options.provenance ?? makeProvenance(url),
    analysis: {
      viewport: { width: 1440, height: 900 },
      xRails: [],
      yRails: [],
      decisions: [
        {
          atomId: 'a1',
          kind: 'control',
          selector: '#save-btn',
          testId: 'save-btn',
          label: 'Save',
          rect: btnRect,
          edges: {
            left: { edge: 'left', coord: 24, status: 'aligned', railId: 'XL-1', deltaPx: 0 },
            right: { edge: 'right', coord: 144, status: 'aligned', railId: 'XR-1', deltaPx: 0 },
            top: { edge: 'top', coord: 80, status: 'aligned', railId: 'YT-1', deltaPx: 0 },
            bottom: { edge: 'bottom', coord: 112, status: 'aligned', railId: 'YB-1', deltaPx: 0 },
            midY: { edge: 'midY', coord: 96, status: 'aligned', railId: 'YM-1', deltaPx: 0 },
          },
        },
        {
          atomId: 'a2',
          kind: 'control',
          selector: '#cancel-btn',
          testId: 'cancel-btn',
          label: 'Cancel',
          rect: anchorRect,
          edges: {
            left: { edge: 'left', coord: 20, status: 'aligned', railId: 'XL-1', deltaPx: 0 },
            right: { edge: 'right', coord: 140, status: 'aligned', railId: 'XR-1', deltaPx: 0 },
            top: { edge: 'top', coord: 140, status: 'aligned', railId: 'YT-2', deltaPx: 0 },
            bottom: { edge: 'bottom', coord: 172, status: 'aligned', railId: 'YB-2', deltaPx: 0 },
            midY: { edge: 'midY', coord: 156, status: 'aligned', railId: 'YM-2', deltaPx: 0 },
          },
        },
      ],
      findings,
      metrics: {
        totalAtoms: 2,
        totalXRails: 1,
        totalYRails: 2,
        strongXRails: 1,
        strongYRails: 2,
        alignedEdgeCount: 10,
        offRailEdgeCount: findings.length,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: findings.length > 0 ? 92 : 100,
      },
      perf: { atomsExtracted: 2, extractTimeMs: 4, analysisTimeMs: 2, xRailCount: 1, yRailCount: 2 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 2, retained: 2, truncated: 0 },
        bounds: { withVisualRect: 2, withHitRect: 2, withVisibleRect: 2 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: true,
          eligible: 2,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: 2,
          evaluated: 2,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: ['a1', 'a2'],
          contrastPassedAtomIds: ['a1', 'a2'],
        },
      },
    },
    scannedAt: '2027-01-02T00:00:00.000Z',
  };
}

function makeDriftFinding(id: string): LayoutFinding {
  return {
    id,
    rule: 'x-rail-left-drift',
    axis: 'x',
    severity: 'error',
    deltaPx: 4,
    crossRegion: false,
    message: 'Save drifted 4px from Cancel',
    subject: {
      id: 'a1',
      kind: 'control',
      tag: 'button',
      selector: '#save-btn',
      testId: 'save-btn',
      label: 'Save',
      rect: box(24, 80, 120, 32),
      regionId: 'main',
      ancestorAtomIds: [],
    },
    anchor: {
      id: 'a2',
      kind: 'control',
      tag: 'button',
      selector: '#cancel-btn',
      testId: 'cancel-btn',
      label: 'Cancel',
      rect: box(20, 140, 120, 32),
      regionId: 'main',
      ancestorAtomIds: [],
    },
  };
}

describe('parseMcpDiffParams: full mode, anchor, landmark, pagination, accessor, and allowlist matrix', () => {
  it('enforces regression vs cross-state parameter rules, anchor/landmark caps, and statusFilter dedup', () => {
    // Unknown top-level key & bypass attempt sameConfiguration
    expect(() =>
      parseMcpDiffParams({
        beforeReportJsonPath: './b.json',
        scan: { urls: ['http://127.0.0.1:4173'] },
        sameConfiguration: true,
      }),
    ).toThrow(/Unsupported or disallowed parameter "sameConfiguration"/i);

    // Invalid mode
    expect(() =>
      parseMcpDiffParams({
        mode: 'fuzzy',
        beforeReportJsonPath: './b.json',
        scan: { urls: ['http://127.0.0.1:4173'] },
      }),
    ).toThrow(/mode must be "regression" or "cross-state"/i);

    // Cross-state-only keys blocked in regression mode
    for (const key of [
      'afterReportJsonPath',
      'scenario',
      'direction',
      'keyboardBefore',
      'keyboardAfter',
      'anchors',
      'landmarkKeys',
    ]) {
      expect(() =>
        parseMcpDiffParams({
          mode: 'regression',
          beforeReportJsonPath: './b.json',
          scan: { urls: ['http://127.0.0.1:4173'] },
          [key]: key.startsWith('keyboard') ? true : key === 'anchors' || key === 'landmarkKeys' ? [] : 'x',
        }),
      ).toThrow(new RegExp(`Parameter "${key}" is only allowed when mode is "cross-state"`));
    }

    // Cross-state requires XOR(afterReportJsonPath, scan)
    expect(() =>
      parseMcpDiffParams({ mode: 'cross-state', beforeReportJsonPath: './b.json' }),
    ).toThrow(/requires either afterReportJsonPath or scan/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        scan: { urls: ['http://127.0.0.1:4173'] },
      }),
    ).toThrow(/not both/i);

    // Accessor getters blocked on top-level and inside scan
    const topGetter: Record<string, unknown> = {
      beforeReportJsonPath: './b.json',
      scan: { urls: ['http://127.0.0.1:4173'] },
    };
    Object.defineProperty(topGetter, 'lang', { get: () => 'en', enumerable: true });
    expect(() => parseMcpDiffParams(topGetter)).toThrow(/Accessor property "lang"/i);

    const scanGetter: Record<string, unknown> = { urls: ['http://127.0.0.1:4173'] };
    Object.defineProperty(scanGetter, 'lang', { get: () => 'en', enumerable: true });
    expect(() =>
      parseMcpDiffParams({ beforeReportJsonPath: './b.json', scan: scanGetter }),
    ).toThrow(/Accessor property "lang"/i);

    // Disallowed scan keys (pagination / cdpUrl / storageState / consentMode)
    for (const badScanKey of ['maxFindings', 'findingOffset', 'cdpUrl', 'storageState', 'consentMode']) {
      expect(() =>
        parseMcpDiffParams({
          beforeReportJsonPath: './b.json',
          scan: { urls: ['http://127.0.0.1:4173'], [badScanKey]: 'x' },
        }),
      ).toThrow(new RegExp(`scan\\.${badScanKey}`));
    }

    // Cross-state valid anchors (string & structured), landmarkKeys, scenario, direction, keyboards, dedup statusFilter
    const parsedCross = parseMcpDiffParams({
      mode: 'cross-state',
      beforeReportJsonPath: './b.json',
      afterReportJsonPath: './a.json',
      scenario: 'keyboard',
      direction: 'rtl',
      keyboardBefore: false,
      keyboardAfter: true,
      anchors: [
        '  #submit  ',
        { stableKey: 'test:nav-toggle', roleKind: 'disclosure-toggle', anchorEdge: 'start' },
      ],
      landmarkKeys: ['  main-header  '],
      maxChanges: 1,
      changeOffset: 0,
      statusFilter: ['resolved', 'new', 'resolved'],
      lang: 'en',
    });
    expect(parsedCross.mode).toBe('cross-state');
    expect(parsedCross.scenario).toBe('keyboard');
    expect(parsedCross.direction).toBe('rtl');
    expect(parsedCross.keyboardBefore).toBe(false);
    expect(parsedCross.keyboardAfter).toBe(true);
    expect(parsedCross.anchors).toEqual([
      '#submit',
      { stableKey: 'test:nav-toggle', roleKind: 'disclosure-toggle', anchorEdge: 'start' },
    ]);
    expect(parsedCross.landmarkKeys).toEqual(['main-header']);
    expect(parsedCross.statusFilter).toEqual(['resolved', 'new']);

    // Cross-state invalid field boundaries (17 anchors, 33 landmarks, bad roleKind/anchorEdge/unknown field/bad maxChanges)
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        anchors: Array.from({ length: 17 }, (_, i) => `k${i}`),
      }),
    ).toThrow(/at most 16/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        anchors: [{ stableKey: 'k', extra: 1 }],
      }),
    ).toThrow(/Unknown field anchors\[0\]\.extra/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        anchors: [{ stableKey: 'k', roleKind: 'invalid' }],
      }),
    ).toThrow(/roleKind is invalid/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        anchors: [{ stableKey: 'k', anchorEdge: 'top' }],
      }),
    ).toThrow(/anchorEdge is invalid/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        landmarkKeys: Array.from({ length: 33 }, (_, i) => `l${i}`),
      }),
    ).toThrow(/at most 32/i);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        maxChanges: 10_001,
      }),
    ).toThrow(McpInvalidParamsError);
    expect(() =>
      parseMcpDiffParams({
        mode: 'cross-state',
        beforeReportJsonPath: './b.json',
        afterReportJsonPath: './a.json',
        statusFilter: ['fixed'],
      }),
    ).toThrow(/statusFilter\[0\]/i);
  });
});

describe('MCP diff readBeforeReportFile & handleDiff end-to-end execution and baseline protection', () => {
  it('rejects malformed baseline reports, root escape, and hardlink/symlink baseline overwrite traps', () => {
    const root = makeTempDir('caliper-diff-root-');
    const outside = makeTempDir('caliper-diff-outside-');
    const validView = makeFullView({ findings: [makeDriftFinding('F-1')] });

    const goodPath = join(root, 'before.json');
    writeFileSync(goodPath, JSON.stringify([validView]), 'utf8');
    const pinned = readBeforeReportFile(goodPath, { allowedRootDir: root });
    expect(pinned.views).toHaveLength(1);

    // Compact summary payload rejected
    const summaryPath = join(root, 'summary.json');
    writeFileSync(summaryPath, JSON.stringify({ views: [validView], truncated: false }), 'utf8');
    expect(() => readBeforeReportFile(summaryPath, { allowedRootDir: root })).toThrow(
      /compact summary or paginated payload/i,
    );

    // Empty array rejected
    const emptyPath = join(root, 'empty.json');
    writeFileSync(emptyPath, '[]', 'utf8');
    expect(() => readBeforeReportFile(emptyPath, { allowedRootDir: root })).toThrow(/cannot be empty/i);

    // Unknown rule & mismatched axis rejected
    const badRuleView = makeFullView({
      findings: [{ ...makeDriftFinding('F-bad'), rule: 'made-up-rule' as LayoutFinding['rule'] }],
    });
    const badRulePath = join(root, 'bad-rule.json');
    writeFileSync(badRulePath, JSON.stringify([badRuleView]), 'utf8');
    expect(() => readBeforeReportFile(badRulePath, { allowedRootDir: root })).toThrow(/not a valid L0 finding rule/i);

    const badAxisView = makeFullView({
      findings: [{ ...makeDriftFinding('F-axis'), axis: 'optical' }],
    });
    const badAxisPath = join(root, 'bad-axis.json');
    writeFileSync(badAxisPath, JSON.stringify([badAxisView]), 'utf8');
    expect(() => readBeforeReportFile(badAxisPath, { allowedRootDir: root })).toThrow(/not valid for rule/i);

    // Root escape & symlink baseline rejected
    const outsideReport = join(outside, 'out.json');
    writeFileSync(outsideReport, JSON.stringify([validView]), 'utf8');
    expect(() => readBeforeReportFile(outsideReport, { allowedRootDir: root })).toThrow(McpInvalidParamsError);

    const symBaseline = join(root, 'sym-before.json');
    symlinkSync(goodPath, symBaseline);
    expect(() => readBeforeReportFile(symBaseline, { allowedRootDir: root })).toThrow(McpInvalidParamsError);

    // Hardlink in outDir/report.json aliasing baseline is caught BEFORE scan starts
    const outDir = join(root, 'scan-out');
    mkdirSync(outDir, { recursive: true });
    linkSync(goodPath, join(outDir, 'report.json'));
    expect(() =>
      assertOutputDoesNotOverwriteBaseline(outDir, pinned, { allowedRootDir: root }),
    ).toThrow(/same inode|hardlink/i);
  });

  it('executes handleDiff in regression mode with stubbed runWebScan, forwarding protectedInputPaths, standards, pagination, and reportWriteErrors', async () => {
    const root = makeTempDir('caliper-diff-exec-');
    const beforePath = join(root, 'before.json');
    const afterOutDir = join(root, 'after-out');

    const beforeView = makeFullView({ findings: [makeDriftFinding('F-1')] });
    const afterView = makeFullView({ findings: [] });
    writeFileSync(beforePath, JSON.stringify([beforeView]), 'utf8');

    let capturedProtectedCount = 0;
    let capturedGuidelines: string | undefined;

    const resp = await handleDiff(
      'diff-1',
      {
        mode: 'regression',
        beforeReportJsonPath: beforePath,
        scan: {
          urls: ['http://127.0.0.1:4173/orders'],
          outDir: afterOutDir,
          guidelines: 'web-wcag',
        },
        maxChanges: 1,
        changeOffset: 0,
        statusFilter: ['resolved'],
        lang: 'en',
      },
      {
        readOptions: { allowedRootDir: root },
        runWebScan: async (opts) => {
          capturedProtectedCount = opts.protectedInputPaths?.length ?? 0;
          capturedGuidelines = opts.analyzerOptions?.guidelines;
          return {
            results: [afterView],
            reportJsonPath: join(afterOutDir, 'report.json'),
            reportHtmlPath: join(afterOutDir, 'report.html'),
            reportWriteErrors: ['simulated html write fail'],
          };
        },
      },
    );

    expect(capturedProtectedCount).toBe(1);
    expect(capturedGuidelines).toBe('web-wcag');

    const res = resp.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(res.isError).toBe(true);
    const payload = JSON.parse(res.content[0].text) as {
      readonly comparable: boolean;
      readonly changes: readonly { readonly status: string }[];
      readonly reportWriteErrors: readonly string[];
      readonly reportPaths: { readonly beforeReportJsonPath: string; readonly afterReportJsonPath: string };
    };
    expect(payload.comparable).toBe(true);
    expect(payload.changes).toHaveLength(1);
    expect(payload.changes[0].status).toBe('resolved');
    expect(payload.reportWriteErrors).toEqual(['simulated html write fail']);
    expect(payload.reportPaths.beforeReportJsonPath).toBe(beforePath);
    expect(payload.reportPaths.afterReportJsonPath).toBe(join(afterOutDir, 'report.json'));
  });
});
