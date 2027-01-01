import { execFileSync } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
} from '../../../src/interfaces/mcp/diff/read.js';
import {
  MCP_DIFF_TOOL_SCHEMA,
  parseMcpDiffParams,
} from '../../../src/interfaces/mcp/diff/schema.js';
import { McpInvalidParamsError } from '../../../src/interfaces/mcp/protocol.js';
import {
  diffExtendedScanViews,
  paginateDiffChanges,
  type ViewProvenance,
} from '../../../src/report/dynamic/diff.js';
import { makeBoxRect, makeFrozenAtom, makeFrozenPaintRef } from '../../support/step-b-fixtures.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-track2-diff-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeProvenance(overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-hash-1',
    detectorVersion: '0.8.3-b2',
    planKey: 'plan-1',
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

function makeView(options: {
  url?: string;
  findings?: LayoutFinding[];
  provenance?: ViewProvenance;
  probedAtomIds?: string[];
  contrastPassedAtomIds?: string[];
  probeVerdicts?: ProbeVerdict[];
}): ScanView {
  const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
    selector: '#submit-btn',
    testId: 'submit-btn',
    label: 'button "Submit"',
  });
  return {
    url: options.url ?? 'https://app.test/',
    title: 'App',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
    scannedAt: '2026-12-23T00:00:00.000Z',
    provenance: options.provenance,
    probeVerdicts: options.probeVerdicts,
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: [
        {
          atomId: btn.id,
          label: btn.label,
          kind: btn.kind,
          selector: btn.selector,
          testId: btn.testId,
          rect: btn.rect,
          edges: {
            left: { edge: 'left', coord: 100, status: 'aligned', railId: 'XL-1', deltaPx: 0 },
            right: { edge: 'right', coord: 220, status: 'aligned', railId: 'XR-1', deltaPx: 0 },
            top: { edge: 'top', coord: 100, status: 'aligned', railId: 'YT-1', deltaPx: 0 },
            bottom: { edge: 'bottom', coord: 136, status: 'aligned', railId: 'YB-1', deltaPx: 0 },
            midY: { edge: 'midY', coord: 118, status: 'aligned', railId: 'YM-1', deltaPx: 0 },
          },
        },
      ],
      findings: options.findings ?? [],
      metrics: {
        totalAtoms: 1,
        totalXRails: 2,
        totalYRails: 3,
        strongXRails: 2,
        strongYRails: 3,
        alignedEdgeCount: 5,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: (options.findings ?? []).length,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: {
        atomsExtracted: 1,
        xRailCount: 2,
        yRailCount: 3,
        analysisTimeMs: 1,
      },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 1, retained: 1, truncated: 0 },
        bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesApplicable: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: {
          applicable: false,
          status: 'not-applicable',
        },
        optical: {
          executed: true,
          eligible: 1,
          evaluable: 1,
          evaluated: 1,
          insufficientEvidence: 0,
          skippedOccluded: 0,
          skippedTruncated: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: options.probedAtomIds ?? ['A-1'],
          contrastPassedAtomIds: options.contrastPassedAtomIds ?? [],
        },
      },
    },
  };
}

describe('MCP layout_probe_diff — schema & security boundaries', () => {
  it('enforces exact contract schema and rejects dangerous/disallowed scan parameters', () => {
    expect(MCP_DIFF_TOOL_SCHEMA.name).toBe('layout_probe_diff');
    expect(MCP_DIFF_TOOL_SCHEMA.inputSchema.required).toEqual(['beforeReportJsonPath']);
    expect(MCP_DIFF_TOOL_SCHEMA.inputSchema.oneOf).toHaveLength(2);

    const ok = parseMcpDiffParams({
      beforeReportJsonPath: '/tmp/before.json',
      scan: { urls: ['http://127.0.0.1:4173/'], viewports: ['13inch'] },
      maxChanges: 50,
      changeOffset: 10,
      statusFilter: ['new', 'resolved'],
      lang: 'en',
    });
    expect(ok.maxChanges).toBe(50);
    expect(ok.changeOffset).toBe(10);
    expect(ok.statusFilter).toEqual(['new', 'resolved']);

    // Must reject cdpUrl, storageState, sameConfiguration bypass, and scripts
    for (const bad of [
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'], cdpUrl: 'http://127.0.0.1:9222' } },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'], storageState: '/tmp/auth.json' } },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'] }, sameConfiguration: true },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'], maxFindings: 10 } },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: [] } },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'] }, maxChanges: 0 },
      { beforeReportJsonPath: '/tmp/a.json', scan: { urls: ['http://127.0.0.1/'] }, changeOffset: -1 },
    ]) {
      expect(() => parseMcpDiffParams(bad)).toThrow(McpInvalidParamsError);
    }
  });

  it('rejects symlinks, directory escapes, oversized files, summary-only payloads, and baseline overwrite', () => {
    const dir = createTempDir();
    const outsideDir = createTempDir();

    const validPath = join(dir, 'before.json');
    writeFileSync(validPath, JSON.stringify([makeView({ provenance: makeProvenance() })]));

    // Symlink rejected
    const linkPath = join(dir, 'before-link.json');
    symlinkSync(validPath, linkPath);
    expect(() => readBeforeReportFile(linkPath, { allowedRootDir: dir })).toThrow(
      McpInvalidParamsError,
    );

    // Path outside allowedRootDir rejected
    const outsidePath = join(outsideDir, 'outside.json');
    writeFileSync(outsidePath, JSON.stringify([makeView({ provenance: makeProvenance() })]));
    expect(() => readBeforeReportFile(outsidePath, { allowedRootDir: dir })).toThrow(
      McpInvalidParamsError,
    );

    // Oversized file rejected
    expect(() => readBeforeReportFile(validPath, { maxBytes: 1024 })).toThrow(
      McpInvalidParamsError,
    );

    // Summary-only / paginated payload rejected
    const summaryPath = join(dir, 'summary.json');
    writeFileSync(summaryPath, JSON.stringify({ views: [], truncated: true }));
    expect(() => readBeforeReportFile(summaryPath)).toThrow(McpInvalidParamsError);

    // Output overwrite protection (same path, symlink target, and hardlink inode)
    const pinned = readBeforeReportFile(validPath, { allowedRootDir: dir });
    const outDir = join(dir, 'out');
    const symlinkOutDir = join(dir, 'sym-out');
    mkdirSync(symlinkOutDir);
    symlinkSync(validPath, join(symlinkOutDir, 'report.json'));
    expect(() =>
      assertOutputDoesNotOverwriteBaseline(symlinkOutDir, pinned, { allowedRootDir: dir }),
    ).toThrow(McpInvalidParamsError);

    const hardlinkDir = join(dir, 'hardlink-out');
    mkdirSync(hardlinkDir);
    linkSync(validPath, join(hardlinkDir, 'report.json'));
    expect(() =>
      assertOutputDoesNotOverwriteBaseline(hardlinkDir, pinned, { allowedRootDir: dir }),
    ).toThrow(McpInvalidParamsError);
    expect(() =>
      assertOutputDoesNotOverwriteBaseline(outDir, pinned, { allowedRootDir: dir }),
    ).not.toThrow();

    // Default authorized root confinement (omitting allowedRootDir confines to process.cwd() -> rejects /tmp)
    expect(() => readBeforeReportFile(validPath)).toThrow(McpInvalidParamsError);

    // Round 2 Blocker 1: non-existent outDir "alias/new" under symlink parent alias -> outsideDir MUST be rejected!
    const aliasLink = join(dir, 'alias');
    symlinkSync(outsideDir, aliasLink);
    expect(() =>
      assertOutputDoesNotOverwriteBaseline(join(aliasLink, 'new'), pinned, { allowedRootDir: dir }),
    ).toThrow(McpInvalidParamsError);
  });

  it('rejects mkfifo named pipes immediately without hanging and rejects findings=[null] before launching scan', async () => {
    const dir = createTempDir();

    // 1. Real mkfifo named pipe must fail immediately (< 500ms, zero hang!)
    const fifoPath = join(dir, 'pipe.json');
    execFileSync('mkfifo', [fifoPath]);
    const t0 = performance.now();
    expect(() => readBeforeReportFile(fifoPath, { allowedRootDir: dir })).toThrow(
      McpInvalidParamsError,
    );
    expect(performance.now() - t0).toBeLessThan(500);

    // 2. findings: [null] must be rejected BEFORE any scan runner is invoked
    const badFindingsPath = join(dir, 'bad-findings.json');
    const badView = makeView({ provenance: makeProvenance() }) as unknown as {
      analysis: { findings: unknown[] };
    };
    badView.analysis.findings = [null];
    writeFileSync(badFindingsPath, JSON.stringify([badView]));

    let scanLaunched = false;
    await expect(
      handleDiff(
        99,
        {
          beforeReportJsonPath: badFindingsPath,
          scan: { urls: ['http://127.0.0.1:4173/'] },
        },
        {
          readOptions: { allowedRootDir: dir },
          runWebScan: async () => {
            scanLaunched = true;
            return { results: [] };
          },
        },
      ),
    ).rejects.toThrow(McpInvalidParamsError);
    expect(scanLaunched).toBe(false);
  });

  it('preserves and forwards scan.guidelines and scan.layoutSpec and passes protectedInputPaths', async () => {
    const dir = createTempDir();
    const beforePath = join(dir, 'before.json');
    const prov = makeProvenance();
    writeFileSync(beforePath, JSON.stringify([makeView({ provenance: prov })]));

    const outDir = join(dir, 'fresh-out');
    let capturedOpts: Record<string, unknown> | undefined;
    await handleDiff(
      7,
      {
        beforeReportJsonPath: beforePath,
        scan: {
          urls: ['https://app.test/'],
          outDir,
          guidelines: 'web-wcag',
          layoutSpec: {
            version: 2,
            rules: [
              {
                id: 'desktop-margin',
                platform: 'web',
                scope: 'main',
                reference: 'viewport',
                pageMargin: { unit: 'px', startMin: 16 },
              },
            ],
          },
        },
      },
      {
        readOptions: { allowedRootDir: dir },
        runWebScan: async (opts) => {
          capturedOpts = opts as unknown as Record<string, unknown>;
          return { results: [makeView({ provenance: prov })] };
        },
      },
    );

    const analyzerOpts = capturedOpts?.analyzerOptions as
      | { guidelines?: string; layoutSpec?: { version: number; rules: unknown[] } }
      | undefined;
    expect(analyzerOpts?.guidelines).toBe('web-wcag');
    expect(analyzerOpts?.layoutSpec?.version).toBe(2);
    expect(analyzerOpts?.layoutSpec?.rules).toHaveLength(1);
    expect(Array.isArray(capturedOpts?.protectedInputPaths)).toBe(true);
    expect((capturedOpts?.protectedInputPaths as unknown[]).length).toBe(1);

    // Ensure baseline file content is untouched
    expect(readFileSync(beforePath, 'utf8')).toContain('cfg-hash-1');
  });
});

describe('MCP layout_probe_diff — strict comparability, pixel proof & pagination', () => {
  it('marks legacy reports without provenance as non-comparable and unverified', () => {
    const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
      selector: '#submit-btn',
      testId: 'submit-btn',
    });
    const finding: LayoutFinding = {
      id: 'R-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: btn,
      anchor: btn,
      deltaPx: 6,
      crossRegion: false,
      message: 'Drift',
    };
    const before = [makeView({ findings: [finding] })]; // no provenance
    const after = [makeView({ findings: [] })];
    const diff = diffExtendedScanViews(before, after);
    expect(diff.comparable).toBe(false);
    expect(diff.reasons).toContain('missing-configuration-provenance');
    expect(diff.changes[0].status).toBe('unverified');
  });

  it('requires contrastPassedAtomIds or passed ProbeVerdict before marking low-contrast-text resolved', () => {
    const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
      selector: '#submit-btn',
      testId: 'submit-btn',
    });
    const contrastFinding: LayoutFinding = {
      id: 'OPT-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: btn,
      anchor: btn,
      deltaPx: -2.1,
      crossRegion: false,
      message: 'Low contrast',
    };
    const prov = makeProvenance();
    const before = [makeView({ findings: [contrastFinding], provenance: prov, probedAtomIds: ['A-1'] })];

    // Absence of contrastPassedAtomIds -> unverified!
    const afterNoPass = [makeView({ findings: [], provenance: prov, probedAtomIds: ['A-1'], contrastPassedAtomIds: [] })];
    expect(diffExtendedScanViews(before, afterNoPass).changes[0].status).toBe('unverified');

    // Present contrastPassedAtomIds -> resolved!
    const afterWithPass = [makeView({ findings: [], provenance: prov, probedAtomIds: ['A-1'], contrastPassedAtomIds: ['A-1'] })];
    const resolvedDiff = diffExtendedScanViews(before, afterWithPass);
    expect(resolvedDiff.comparable).toBe(true);
    expect(resolvedDiff.changes[0].status).toBe('resolved');

    // Witness-backed action link verified via ProbeVerdict (no atomId, stable #id selector)
    const ref = makeFrozenPaintRef('W-action-1', makeBoxRect(10, 10, 60, 20), {
      selector: '#del-action',
    });
    const actionFinding: LayoutFinding = {
      id: 'OPT2-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: makeFrozenAtom('W-action-1', ref.rect, { selector: '#del-action' }),
      anchor: makeFrozenAtom('W-action-1', ref.rect, { selector: '#del-action' }),
      deltaPx: -2.5,
      crossRegion: false,
      witnessId: 'W-action-1',
      message: 'Low contrast link',
    };
    const beforeW = [
      makeView({
        findings: [actionFinding],
        provenance: prov,
        probeVerdicts: [{ subject: ref, rule: 'low-contrast-text', state: 'failed' }],
      }),
    ];
    const afterW = [
      makeView({
        findings: [],
        provenance: prov,
        probeVerdicts: [{ subject: ref, rule: 'low-contrast-text', state: 'passed' }],
      }),
    ];
    expect(diffExtendedScanViews(beforeW, afterW).changes[0].status).toBe('resolved');
  });

  it('executes handleDiff using ONLY explicit scan.urls (never auto-navigating before-report URLs) and paginates accurately', async () => {
    const dir = createTempDir();
    const beforePath = join(dir, 'before.json');
    const prov = makeProvenance();
    const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
      selector: '#submit-btn',
      testId: 'submit-btn',
    });
    const f1: LayoutFinding = {
      id: 'F-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: btn,
      anchor: btn,
      deltaPx: 4,
      crossRegion: false,
      message: 'Drift 1',
    };
    const f2: LayoutFinding = {
      id: 'F-2',
      rule: 'y-rail-row-misalign',
      axis: 'y',
      severity: 'warn',
      subject: btn,
      anchor: btn,
      deltaPx: 5,
      crossRegion: false,
      message: 'Drift 2',
    };
    const beforeViews = [makeView({ url: 'https://evil-untrusted-before.test/', findings: [f1, f2], provenance: prov })];
    writeFileSync(beforePath, JSON.stringify(beforeViews));

    let capturedUrls: string[] = [];
    const response = await handleDiff(
      42,
      {
        beforeReportJsonPath: beforePath,
        scan: { urls: ['https://explicit-target.test/'], viewports: ['13inch'] },
        maxChanges: 1,
        changeOffset: 0,
      },
      {
        readOptions: { allowedRootDir: dir },
        runWebScan: async (opts) => {
          capturedUrls = [...opts.urls];
          return {
            results: [makeView({ url: 'https://evil-untrusted-before.test/', findings: [f2], provenance: prov })],
            reportJsonPath: join(dir, 'after', 'report.json'),
          };
        },
      },
    );

    // Must ONLY pass explicit scan.urls to runner
    expect(capturedUrls).toEqual(['https://explicit-target.test/']);

    const rpc = response as { jsonrpc: string; id: number; result: { content: Array<{ text: string }>; isError: boolean } };
    expect(rpc.jsonrpc).toBe('2.0');
    expect(rpc.id).toBe(42);
    expect(rpc.result.isError).toBe(false);

    const payload = JSON.parse(rpc.result.content[0].text);
    expect(payload.comparable).toBe(true);
    expect(payload.summary).toEqual({
      total: 2,
      new: 0,
      persisting: 1,
      resolved: 1,
      unverified: 0,
      ambiguous: 0,
    });
    expect(payload.changes).toHaveLength(1);
    expect(payload.truncated).toBe(true);
    expect(payload.nextChangeOffset).toBe(1);
    expect(payload.reportPaths.beforeReportJsonPath).toContain('before.json');

    // Also verify statusFilter keeps full summary intact
    const filtered = paginateDiffChanges(
      diffExtendedScanViews(beforeViews, [makeView({ url: 'https://evil-untrusted-before.test/', findings: [f2], provenance: prov })]),
      { statusFilter: ['resolved'] },
    );
    expect(filtered.summary.total).toBe(2);
    expect(filtered.changes).toHaveLength(1);
    expect(filtered.changes[0].status).toBe('resolved');
  });

  it('prevents cross-frame #pay false resolved, enforces full comparability matrix, and blocks resolved on unmatched slots', () => {
    const prov = makeProvenance();

    // 1. Cross-frame #pay: failed in frame:left, passed in frame:right -> MUST be unverified (NOT resolved!)
    const leftRef = makeFrozenPaintRef('W-pay-left', makeBoxRect(10, 10, 60, 20), {
      scope: 'frame:left',
      selector: '#pay',
    });
    const rightRef = makeFrozenPaintRef('W-pay-right', makeBoxRect(400, 10, 60, 20), {
      scope: 'frame:right',
      selector: '#pay',
    });
    const payFinding: LayoutFinding = {
      id: 'OPT2-pay',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: makeFrozenAtom('W-pay-left', leftRef.rect, { selector: '#pay' }),
      anchor: makeFrozenAtom('W-pay-left', leftRef.rect, { selector: '#pay' }),
      deltaPx: -2.0,
      crossRegion: false,
      witnessId: 'W-pay-left',
      message: 'Low contrast #pay',
    };
    const crossFrameDiff = diffExtendedScanViews(
      [
        makeView({
          findings: [payFinding],
          provenance: prov,
          probeVerdicts: [{ subject: leftRef, rule: 'low-contrast-text', state: 'failed' }],
        }),
      ],
      [
        makeView({
          findings: [],
          provenance: prov,
          probeVerdicts: [{ subject: rightRef, rule: 'low-contrast-text', state: 'passed' }],
        }),
      ],
    );
    expect(crossFrameDiff.changes).toHaveLength(1);
    expect(crossFrameDiff.changes[0].status).toBe('unverified');

    // 2. Comparability matrix: mutating ONLY motion, effective, step, planKey, planned=3, or schema=999 -> comparable=false & 0 resolved
    const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
      selector: '#submit-btn',
      testId: 'submit-btn',
    });
    const drift: LayoutFinding = {
      id: 'R-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: btn,
      anchor: btn,
      deltaPx: 5,
      crossRegion: false,
      message: 'Drift',
    };
    const mutations: Array<{ name: string; afterProv: ViewProvenance }> = [
      { name: 'motion', afterProv: makeProvenance({ key: { ...prov.key, motion: 'reduce' } }) },
      { name: 'effective', afterProv: makeProvenance({ key: { ...prov.key, effective: 'https://app.test/other' } }) },
      { name: 'step', afterProv: makeProvenance({ key: { ...prov.key, step: 2 } }) },
      { name: 'planKey', afterProv: makeProvenance({ planKey: 'plan-other' }) },
      { name: 'planned=3', afterProv: makeProvenance({ planned: 3 }) },
      {
        name: 'schema=999',
        afterProv: { ...prov, reportSchemaVersion: 999 as unknown as 2 },
      },
    ];
    for (const m of mutations) {
      const res = diffExtendedScanViews(
        [makeView({ findings: [drift], provenance: prov })],
        [makeView({ findings: [], provenance: m.afterProv })],
      );
      expect(res.comparable, `mutation ${m.name} must be incomparable`).toBe(false);
      expect(res.summary.resolved, `mutation ${m.name} must not emit resolved`).toBe(0);
      expect(res.changes[0].status, `mutation ${m.name} must mark unverified`).toBe('unverified');
    }

    // 3. Unmatched / missing slot in after: slot 2 missing -> slot 1 must NOT leak false `resolved`!
    const prov2 = makeProvenance({ planned: 2 });
    const slot2Prov = makeProvenance({
      planned: 2,
      ordinal: 1,
      key: { ...prov.key, ordinal: 1, requested: 'https://app.test/page2', effective: 'https://app.test/page2' },
    });
    const unmatchedDiff = diffExtendedScanViews(
      [
        makeView({ url: 'https://app.test/', findings: [drift], provenance: prov2 }),
        makeView({ url: 'https://app.test/page2', findings: [], provenance: slot2Prov }),
      ],
      [makeView({ url: 'https://app.test/', findings: [], provenance: prov2 })],
    );
    expect(unmatchedDiff.comparable).toBe(false);
    expect(unmatchedDiff.reasons).toContain('slot-missing-in-after');
    expect(unmatchedDiff.summary.resolved).toBe(0);
    expect(unmatchedDiff.changes[0].status).toBe('unverified');
  });

  it('Round 2 Blocker 2: rejects invalid provenance/coverage before scan, blocks scrollX/complete/ordinal bypass, prevents positional selector label collision, and supports multi-step 0/1 plans', async () => {
    const dir = createTempDir();
    const prov = makeProvenance();

    // 1. provenance: {} or deleted coverage.atoms rejected BEFORE scan launch
    for (const [label, mutate] of [
      [
        'empty-provenance',
        (v: Record<string, unknown>) => {
          v.provenance = {};
        },
      ],
      [
        'missing-coverage-atoms',
        (v: Record<string, unknown>) => {
          delete ((v.analysis as Record<string, unknown>).coverage as Record<string, unknown>).atoms;
        },
      ],
    ] as const) {
      const p = join(dir, `${label}.json`);
      const v = JSON.parse(JSON.stringify(makeView({ provenance: prov })));
      mutate(v);
      writeFileSync(p, JSON.stringify([v]));
      let launched = false;
      await expect(
        handleDiff(
          1,
          { beforeReportJsonPath: p, scan: { urls: ['https://app.test/'] } },
          {
            readOptions: { allowedRootDir: dir },
            runWebScan: async () => {
              launched = true;
              return { results: [] };
            },
          },
        ),
      ).rejects.toThrow(McpInvalidParamsError);
      expect(launched, `${label} must not launch scan`).toBe(false);
    }

    // 2. Deleted key.scrollX, string complete:"false", or changed ordinal:7 MUST return comparable=false and 0 resolved
    const btn = makeFrozenAtom('A-1', makeBoxRect(100, 100, 120, 36), {
      selector: '#submit-btn',
      testId: 'submit-btn',
    });
    const drift: LayoutFinding = {
      id: 'R-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: btn,
      anchor: btn,
      deltaPx: 5,
      crossRegion: false,
      message: 'Drift',
    };
    const deletedScrollX = JSON.parse(JSON.stringify(prov));
    delete deletedScrollX.key.scrollX;
    const stringComplete = { ...prov, complete: 'false' as unknown as boolean };
    const changedOrdinal = { ...prov, ordinal: 7, key: { ...prov.key, ordinal: 7 } };

    for (const [name, badProv] of [
      ['deleted-scrollX', deletedScrollX],
      ['string-complete', stringComplete],
      ['changed-ordinal', changedOrdinal],
    ] as const) {
      const res = diffExtendedScanViews(
        [makeView({ findings: [drift], provenance: badProv })],
        [makeView({ findings: [], provenance: prov })],
      );
      expect(res.comparable, `${name} must be incomparable`).toBe(false);
      expect(res.summary.resolved, `${name} must emit 0 resolved`).toBe(0);
    }

    // 3. Positional selector button:nth-of-type(1) "Pay" (failed) vs "Cancel" (passed) -> unverified (NOT resolved!)
    const posRef = makeFrozenPaintRef('W-pos-1', makeBoxRect(10, 10, 80, 24), {
      selector: 'button:nth-of-type(1)',
    });
    const payAtom = makeFrozenAtom('A-pos', posRef.rect, {
      selector: 'button:nth-of-type(1)',
      label: 'button "Pay"',
    });
    const posFinding: LayoutFinding = {
      id: 'OPT2-pos',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: payAtom,
      anchor: payAtom,
      deltaPx: -2.0,
      crossRegion: false,
      witnessId: 'W-pos-1',
      message: 'Low contrast Pay',
    };
    const beforePos = makeView({
      findings: [posFinding],
      provenance: prov,
      probeVerdicts: [{ subject: posRef, rule: 'low-contrast-text', state: 'failed' }],
    });
    const afterPos = makeView({
      findings: [],
      provenance: prov,
      probeVerdicts: [{ subject: posRef, rule: 'low-contrast-text', state: 'passed' }],
    });
    // Replace decisions with positional selector bearing different labels ("Pay" vs "Cancel")
    (beforePos.analysis.decisions as unknown[])[0] = {
      ...beforePos.analysis.decisions[0],
      testId: undefined,
      selector: 'button:nth-of-type(1)',
      label: 'button "Pay"',
    };
    (afterPos.analysis.decisions as unknown[])[0] = {
      ...afterPos.analysis.decisions[0],
      testId: undefined,
      selector: 'button:nth-of-type(1)',
      label: 'button "Cancel"',
    };
    const posDiff = diffExtendedScanViews([beforePos], [afterPos]);
    expect(posDiff.changes[0].status).toBe('unverified');
    expect(posDiff.changes[0].reason).toBe('target-identity-mismatch');

    // 4. Two valid plans BOTH containing step 0 and step 1 must NOT trigger duplicate-slot!
    const step0Prov = makeProvenance({ planned: 2, ordinal: 0, key: { ...prov.key, ordinal: 0, step: 0 } });
    const step1Prov = makeProvenance({ planned: 2, ordinal: 1, key: { ...prov.key, ordinal: 1, step: 1 } });
    const multiStepDiff = diffExtendedScanViews(
      [makeView({ provenance: step0Prov }), makeView({ provenance: step1Prov })],
      [makeView({ provenance: step0Prov }), makeView({ provenance: step1Prov })],
    );
    expect(multiStepDiff.comparable).toBe(true);
    expect(multiStepDiff.reasons).toEqual([]);
  });
});
