import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeOpenPage, scanUrls } from '../../../src/adapters/web/browser.js';
import { groupPlannedObservations, planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { MAX_WIRE_EXTRA_BYTES } from '../../../src/adapters/web/extractor/wire/limits.js';
import { extractView } from '../../../src/adapters/web/scan/measure.js';
import { importTokens } from '../../../src/interfaces/tokens/import.js';
import { writeNativeReports, writeScanReportFiles } from '../../../src/runtime/report-writer.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import { diffExtendedScanViews } from '../../../src/report/dynamic/diff.js';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { violations } from '../../support/architecture.js';
import { makeFrozenPageContext } from '../../support/step-b-fixtures.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function makeCard(
  id: string,
  left: number,
  top: number,
  padTop: number,
  padBottom: number,
  regionId: string,
): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag: 'div',
    label: `card ${id}`,
    selector: `#${id}`,
    regionId,
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: makeBoxRect(left, top, 100, 100),
    contentBounds: {
      left: left + 8,
      top: top + padTop,
      right: left + 92,
      bottom: top + 100 - padBottom,
    },
  };
}

function makeButtonAtom(id: string, selector: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: 'Pay now',
    selector,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: false,
    rect: makeBoxRect(40, 40, 130, 24),
  };
}

function makeProv(overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    detectorVersion: '0.8.4',
    configurationKey: '{"extendedChecks":true}',
    planKey: 'web:13inch:1280x800',
    planned: 2,
    ordinal: 1,
    complete: true,
    urlFingerprint: 'fp-1',
    sessionFingerprint: 'sess-1',
    key: {
      ordinal: 1,
      requested: 'http://127.0.0.1/p1',
      effective: 'http://127.0.0.1/p1',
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
  url: string;
  findings: LayoutFinding[];
  provenance: ViewProvenance;
  probedOpticalAtomIds?: string[];
  contrastPassedAtomIds?: string[];
}): ScanView {
  const atom = makeButtonAtom('A-1', '#pay');
  const analysis = analyzeAtomsAndOptical({
    atoms: [atom],
    viewport: { width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
    checkPillOptical: false,
  });
  return {
    url: opts.url,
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
          probedOpticalAtomIds: opts.probedOpticalAtomIds ?? ['A-1'],
          contrastPassedAtomIds: opts.contrastPassedAtomIds ?? ['A-1'],
        },
      },
    },
    provenance: opts.provenance,
    scannedAt: new Date().toISOString(),
  };
}

describe('Round 3 Micro-Sweep Node Regressions (#1, #2, #4, #5, #9, #10, #12)', () => {
  it('#1 withdraws card-padding-inconsistent bottom error when 64 left peers truncate stretch lookup', () => {
    const atoms: VisualAtom[] = [
      makeCard('card-A', 7300, 100, 8, 16, 'r0'),
      makeCard('card-B', 10, 102, 8, 8, 'r1'),
    ];
    for (let i = 0; i < 64; i++) {
      atoms.push(makeCard(`card-L${i}`, 120 + 108 * i, 103, 8, 8, i % 2 === 0 ? 'r0' : 'r1'));
    }

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 7600, height: 800 },
      platform: 'web',
      unit: 'px',
      checkPillOptical: false,
    });
    expect(res.coverage?.geometry.truncated).toBe(true);
    const cardAInconsistent = res.findings.filter(
      (f) =>
        f.subject.id === 'card-A' &&
        (f.rule === 'card-padding-inconsistent' || f.rule === 'card-padding-vertical-asymmetry'),
    );
    expect(cardAInconsistent).toEqual([]);
  });

  it('#2 preserves 2 APCA references for identical #pay selectors across 2 distinct same-origin iframe scopes', () => {
    const img = createPixelImage(400, 100, [255, 255, 255, 255]);
    // Paint #bbb text strokes inside two side-by-side iframe button rects: (20,20,130,24) and (220,20,130,24)
    for (const bx of [20, 220]) {
      for (let y = 26; y < 38; y++) {
        for (let x = bx + 8; x < bx + 120; x += 2) {
          const off = (y * img.width + x) * 4;
          img.data[off] = 0xbb;
          img.data[off + 1] = 0xbb;
          img.data[off + 2] = 0xbb;
          img.data[off + 3] = 255;
        }
      }
    }

    const r1 = makeBoxRect(20, 20, 150, 44);
    const r2 = makeBoxRect(220, 20, 350, 44);
    const res = runOpticalV2(
      {
        screenshot: img,
        context: makeFrozenPageContext({
          frameId: 'main',
          scopes: [
            { id: 'doc:0', kind: 'document', compareGroup: 'doc', transform: [1, 0, 0, 1, 0, 0], clip: makeBoxRect(0, 0, 400, 100) },
            { id: 'frame:1', kind: 'frame', parent: 'doc:0', compareGroup: 'f1', transform: [1, 0, 0, 1, 0, 0], clip: makeBoxRect(0, 0, 200, 100) },
            { id: 'frame:2', kind: 'frame', parent: 'doc:0', compareGroup: 'f2', transform: [1, 0, 0, 1, 0, 0], clip: makeBoxRect(200, 0, 200, 100) },
          ],
          witnesses: {
            state: 'measured',
            truncated: false,
            data: [
              {
                kind: 'action',
                frameId: 'main',
                subject: { id: 'W-1', scope: 'frame:1', container: 'body', selector: '#pay', rect: r1 },
                lines: [r1],
                size: 14,
                weight: 400,
                wall: false,
                enabled: true,
              },
              {
                kind: 'action',
                frameId: 'main',
                subject: { id: 'W-2', scope: 'frame:2', container: 'body', selector: '#pay', rect: r2 },
                lines: [r2],
                size: 14,
                weight: 400,
                wall: false,
                enabled: true,
              },
            ],
          },
          masks: { state: 'measured', truncated: false, data: [] },
        }),
        options: { enableApca: true, enableActionText: true, enableHalo: false, enableIconCentroid: false },
      },
    );

    expect(res.apcaReferences).toHaveLength(2);
  });

  it('#4 aligns whole-plan comparability between diffScanFindings and diffExtendedScanViews when a 2-URL plan drops or fails slot 2', () => {
    const atom = makeButtonAtom('A-1', '#pay');
    const finding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: atom,
      anchor: atom,
      deltaPx: -2.2,
      crossRegion: false,
      message: 'Low contrast',
      evidence: { measurement: 'pixels', limitations: [] },
    };

    const p1 = makeProv({ ordinal: 1, planned: 2 });
    const p2 = makeProv({
      ordinal: 2,
      planned: 2,
      urlFingerprint: 'fp-2',
      key: { ...p1.key, ordinal: 2, requested: 'http://127.0.0.1/p2', effective: 'http://127.0.0.1/p2' },
    });

    const before = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [finding], provenance: p1, contrastPassedAtomIds: [] }),
      makeV2View({ url: 'http://127.0.0.1/p2', findings: [], provenance: p2 }),
    ];

    // Case A: page 2 missing (e.g. 503 aborted slot) while page 1 is fixed
    const afterMissingSlot2 = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [], provenance: p1, contrastPassedAtomIds: ['A-1'] }),
    ];
    expect(diffScanFindings(before, afterMissingSlot2, { sameConfiguration: true })[0].status).toBe('unverified');
    expect(diffExtendedScanViews(before, afterMissingSlot2).changes[0].status).toBe('unverified');

    // Case B: page 2 present with complete: false -> target-group isolation allows healthy page 1 to resolve in diffScanFindings
    // while keeping strict whole-plan incomparable in diffExtendedScanViews (and page 2's own findings stay unverified).
    const beforeWithP2Finding = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [finding], provenance: p1, contrastPassedAtomIds: [] }),
      makeV2View({ url: 'http://127.0.0.1/p2', findings: [finding], provenance: p2, contrastPassedAtomIds: [] }),
    ];
    const afterIncompleteSlot2 = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [], provenance: p1, contrastPassedAtomIds: ['A-1'] }),
      makeV2View({ url: 'http://127.0.0.1/p2', findings: [], provenance: { ...p2, complete: false } }),
    ];
    const sdkIsolated = diffScanFindings(beforeWithP2Finding, afterIncompleteSlot2, { sameConfiguration: true });
    expect(sdkIsolated.find((c) => c.url === 'http://127.0.0.1/p1')?.status).toBe('resolved');
    expect(sdkIsolated.find((c) => c.url === 'http://127.0.0.1/p2')?.status).toBe('unverified');
    expect(diffExtendedScanViews(before, afterIncompleteSlot2).changes[0].status).toBe('unverified');
  });

  it('#5 rejects native-only --screenshot <file> on caliper scan CLI', () => {
    const cliPath = join(REPO_ROOT, 'dist', 'interfaces', 'cli.js');
    let failed = false;
    let stderr = '';
    try {
      execFileSync(process.execPath, [cliPath, 'scan', 'http://127.0.0.1:1/', '--screenshot', '/tmp/a.png'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      failed = true;
      stderr = String((err as { stderr?: string }).stderr ?? '');
    }
    expect(failed).toBe(true);
    expect(stderr).toMatch(/--screenshot.*not supported by caliper scan/i);
  });

  it('#9 enforces 2 MiB extra budget BEFORE structural checks and blocks malformed coverage in craft-only extractView', async () => {
    const hugePad = 'x'.repeat(MAX_WIRE_EXTRA_BYTES + 256);
    // Oversized malformed workspace (missing frameId!) must still fail with RangeError budget error first
    const oversizedMalformed = {
      viewport: { width: 1280, height: 800 },
      atoms: [],
      workspace: { bad: hugePad },
    };
    expect(() => decodeDomExtractResult(oversizedMalformed)).toThrow(/exceeds limit/i);

    const fakePageOversized = {
      evaluate: async () => oversizedMalformed,
    } as unknown as Parameters<typeof extractView>[0];
    await expect(
      extractView(fakePageOversized, undefined, 'off', { advisories: 'craft' }),
    ).rejects.toThrow(/exceeds limit/i);

    // Unknown field in coverage must NOT be swallowed by craft fallback
    const unknownCoverageField = {
      frameId: 'main',
      viewport: { width: 1280, height: 800 },
      atoms: [],
      stats: {
        domNodesVisited: 1,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        extractTimeMs: 1,
        budgetReached: false,
        stopReason: 'complete',
        candidatesSampled: 0,
        probedOpticalAtomIds: [],
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 1,
        textNodesScanned: 0,
        clipScanned: 0,
      },
      scopes: [
        {
          id: 'doc:0',
          kind: 'document',
          compareGroup: 'doc:0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: makeBoxRect(0, 0, 1280, 800),
        },
      ],
      witnesses: [],
      budgets: { coverCandidates: 0, coverRays: 0, tokenRangeProbes: 0, truncated: false, truncatedChannels: [] },
      coverage: { rogueField: true },
    };
    const fakePageBadCov = {
      evaluate: async () => unknownCoverageField,
    } as unknown as Parameters<typeof extractView>[0];
    await expect(
      extractView(fakePageBadCov, undefined, 'off', { advisories: 'craft' }),
    ).rejects.toThrow(/Unknown.*field/i);
  });

  it('#10 enforces uniform options validation across scanUrls (enhanced concurrency), planCoverage (cdpUrl/mobileEmulation), and analyzeOpenPage', async () => {
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        coverageMode: 'enhanced',
        concurrency: 5,
      }),
    ).rejects.toThrow(/concurrency/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:1/'],
        cdpUrl: '',
      }),
    ).toThrow(/cdpUrl/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:1/'],
        mobileEmulation: 'true' as unknown as boolean,
      }),
    ).toThrow(/mobileEmulation must be a boolean/i);

    const fakePage = {} as Parameters<typeof analyzeOpenPage>[0];
    await expect(
      analyzeOpenPage(
        fakePage,
        { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
        { coverageMode: 'invalid' as 'enhanced' },
      ),
    ).rejects.toThrow(/coverageMode/i);
  });

  it('#12 hardened AST SSOT guard catches bracket JSON.stringify, destructured stringify, quoted O_NOFOLLOW, parenthesized arrows, and new RegExp(/devtools/)', () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'caliper-r3-ast-'));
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
        join(fakeRoot, 'src/core/evade.ts'),
        [
          'export const semanticTarget = (() => "x");',
          'export const re = new RegExp(/\\/devtools\\/browser\\//);',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'src/runtime/evade-fs.ts'),
        'import { constants } from "node:fs"; export const { "O_NOFOLLOW": nf } = constants;\n',
      );
      writeFileSync(
        join(fakeRoot, 'src/adapters/web/extractor/wire/decode.ts'),
        [
          'export const a = (x: unknown) => JSON["stringify"](x);',
          'const { stringify } = JSON; export const b = (x: unknown) => stringify(x);',
        ].join('\n'),
      );

      const found = violations(fakeRoot);
      expect(found.some((v) => v.includes('semanticTarget must live in report/diff-core.ts'))).toBe(true);
      expect(found.some((v) => v.includes('DevTools URL redaction regex'))).toBe(true);
      expect(found.some((v) => v.includes('O_NOFOLLOW fd I/O'))).toBe(true);
      expect(found.some((v) => v.includes('assertWirePayloadByteBudget'))).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });

  it('B1 unit: groupPlannedObservations preserves duplicate URL/viewport instances and per-fold layerSlots', () => {
    const dupUrlPlan = planCoverage({
      urls: ['http://127.0.0.1/tall', 'http://127.0.0.1/tall'],
      viewports: [{ id: 'sq', label: '600x600', width: 600, height: 600 }],
      coverageMode: 'enhanced',
      folds: 1,
    });
    const dupUrlGroups = groupPlannedObservations(dupUrlPlan);
    expect(dupUrlGroups).toHaveLength(2);
    expect(dupUrlGroups.map((g) => g.folds.map((f) => f.fold))).toEqual([[0], [0]]);

    const dupVpPlan = planCoverage({
      urls: ['http://127.0.0.1/tall'],
      viewports: [
        { id: 'sq', label: '600x600', width: 600, height: 600 },
        { id: 'sq', label: '600x600', width: 600, height: 600 },
      ],
      coverageMode: 'enhanced',
      folds: 1,
    });
    const dupVpGroups = groupPlannedObservations(dupVpPlan);
    expect(dupVpGroups).toHaveLength(2);
    expect(dupVpGroups.map((g) => g.folds.map((f) => f.fold))).toEqual([[0], [0]]);

    const layerBudgetPlan = planCoverage({
      urls: ['http://127.0.0.1/menu'],
      viewports: [{ id: 'desk', label: '1280x800', width: 1280, height: 800 }],
      coverageMode: 'enhanced',
      folds: 2,
      exploreLayers: true,
      maxLayersPerPage: 2, // base + 1 child layer
      maxObservations: 3,
    });
    const layerGroups = groupPlannedObservations(layerBudgetPlan);
    expect(layerGroups).toHaveLength(1);
    expect(layerGroups[0].folds.map((f) => f.layerSlots)).toEqual([2, 1]);
  });

  it('B2: whitespace-only after.probeVerdicts[0].subject.scope on page 2 yields identical unverified in both diffScanFindings and diffExtendedScanViews', () => {
    const atom = makeButtonAtom('A-1', '#pay');
    const finding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: atom,
      anchor: atom,
      deltaPx: -2.2,
      crossRegion: false,
      message: 'Low contrast',
      evidence: { measurement: 'pixels', limitations: [] },
    };
    const p1 = makeProv({ ordinal: 1, planned: 2 });
    const p2 = makeProv({
      ordinal: 2,
      planned: 2,
      urlFingerprint: 'fp-2',
      key: { ...p1.key, ordinal: 2, requested: 'http://127.0.0.1/p2', effective: 'http://127.0.0.1/p2' },
    });
    const before = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [finding], provenance: p1, contrastPassedAtomIds: [] }),
      makeV2View({ url: 'http://127.0.0.1/p2', findings: [], provenance: p2 }),
    ];
    const malformedAfterPage2 = {
      ...makeV2View({ url: 'http://127.0.0.1/p2', findings: [], provenance: p2 }),
      probeVerdicts: [
        {
          rule: 'low-contrast-text' as const,
          state: 'passed' as const,
          subject: { id: 'W-1', scope: '   ', container: 'body', selector: '#x', rect: makeBoxRect(0, 0, 10, 10) },
        },
      ],
    };
    const after = [
      makeV2View({ url: 'http://127.0.0.1/p1', findings: [], provenance: p1, contrastPassedAtomIds: ['A-1'] }),
      malformedAfterPage2,
    ];
    const sdkDiff = diffScanFindings(before, after, { sameConfiguration: true });
    const mcpDiff = diffExtendedScanViews(before, after);
    expect(sdkDiff[0].status).toBe('unverified');
    expect(sdkDiff.filter((c) => c.status === 'resolved')).toHaveLength(0);
    expect(mcpDiff.comparable).toBe(false);
    expect(mcpDiff.reasons).toContain('after-malformed-probe-verdicts');
    expect(mcpDiff.changes[0].status).toBe('unverified');
    expect(mcpDiff.summary.resolved).toBe(0);
  });

  it('B3: rejects empty readySelector uniformly across standard and enhanced scanUrls', async () => {
    await expect(
      scanUrls({ urls: ['http://127.0.0.1:1/'], readySelector: '' }),
    ).rejects.toThrow(/readySelector/i);
    await expect(
      scanUrls({ urls: ['http://127.0.0.1:1/'], coverageMode: 'enhanced', readySelector: '   ' }),
    ).rejects.toThrow(/readySelector/i);
    await expect(
      scanUrls({ urls: ['http://127.0.0.1:1/'], coverageMode: 'standard', readySelector: '' }),
    ).rejects.toThrow(/readySelector/i);
  });

  it('B4: hardened AST SSOT guards catch literal new RegExp(/devtools/), MAX_DIRECT_CHILD_SCAN/MAX_COVER_LINES, and sensitive query regex duplication', () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'caliper-b4-ast-'));
    try {
      mkdirSync(join(fakeRoot, 'src/core'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src/adapters/web/extractor/wire'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src/adapters/web/extractor/page/coverage'), { recursive: true });
      writeFileSync(join(fakeRoot, 'AGENTS.md'), '# ok\n');
      writeFileSync(
        join(fakeRoot, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { moduleResolution: 'NodeNext', module: 'NodeNext', target: 'ES2022' } }),
      );
      writeFileSync(join(fakeRoot, 'src/index.ts'), 'export const ok = 1;\n');
      writeFileSync(
        join(fakeRoot, 'src/adapters/web/extractor/wire/limits.ts'),
        'export const MAX_DIRECT_CHILD_SCAN = 256;\nexport const MAX_COVER_LINES = 12;\n',
      );
      writeFileSync(
        join(fakeRoot, 'src/core/dup-regex.ts'),
        [
          'export const r1 = new RegExp(/devtools/);',
          'export const r2 = /([?&](?:access_token|id_token|secret)=)[^&]+/gi;',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'src/adapters/web/extractor/page/coverage/dup-limits.ts'),
        [
          'const MAX_DIRECT_CHILD_SCAN = 256;',
          'const MAX_COVER_LINES = 12;',
          'export const sum = MAX_DIRECT_CHILD_SCAN + MAX_COVER_LINES;',
        ].join('\n'),
      );

      const found = violations(fakeRoot);
      expect(found.some((v) => v.includes('DevTools URL redaction regex'))).toBe(true);
      expect(found.some((v) => v.includes('sensitive query redaction regex'))).toBe(true);
      expect(found.some((v) => v.includes('wire limit MAX_DIRECT_CHILD_SCAN'))).toBe(true);
      expect(found.some((v) => v.includes('wire limit MAX_COVER_LINES'))).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });

  it('Round 4 #4 & #5: structural sensitive-query AST guard catches verbatim url-sanitize copy & token/api_key regex; importTokens rejects .. symlink traversal outside cwd', async () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'caliper-r4-ast-'));
    try {
      mkdirSync(join(fakeRoot, 'src/core'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src/runtime'), { recursive: true });
      writeFileSync(join(fakeRoot, 'AGENTS.md'), '# ok\n');
      writeFileSync(
        join(fakeRoot, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { moduleResolution: 'NodeNext', module: 'NodeNext', target: 'ES2022' } }),
      );
      writeFileSync(join(fakeRoot, 'src/index.ts'), 'export const ok = 1;\n');
      // Verbatim copy of url-sanitize.ts:14 under an unrelated identifier name
      writeFileSync(
        join(fakeRoot, 'src/runtime/copy.ts'),
        `export const queryRedactor = /([?&][^=&\\s'"\`#<>]*?(?:token|key|auth|secret|session|password|sig|jwt|code|state|nonce)[^=&\\s'"\`#<>]*=)[^&\\s'"\`#<>)]+/gi;\n`,
      );
      writeFileSync(
        join(fakeRoot, 'src/core/short-copy.ts'),
        `export const r = /([?&](?:token|api_key)=)[^&]+/;\n`,
      );
      const found = violations(fakeRoot);
      expect(found.some((v) => v.startsWith('runtime/copy.ts') && v.includes('sensitive query redaction regex'))).toBe(true);
      expect(found.some((v) => v.startsWith('core/short-copy.ts') && v.includes('sensitive query redaction regex'))).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }

    // #5: Reject rawOutPath traversing a symlink via `..` even when outPath is outside cwd
    const dir = mkdtempSync(join(tmpdir(), 'caliper-r4-sym-'));
    try {
      const realSub = join(dir, 'real-sub');
      const otherDir = join(dir, 'other');
      mkdirSync(realSub, { recursive: true });
      mkdirSync(otherDir, { recursive: true });
      const symLink = join(dir, 'sym-link');
      symlinkSync(realSub, symLink);

      const tokensPath = join(dir, 'tokens.json');
      const mappingPath = join(dir, 'mapping.json');
      writeFileSync(
        tokensPath,
        JSON.stringify({ space: { $type: 'dimension', sm: { $value: { value: 8, unit: 'px' } } } }),
      );
      writeFileSync(
        mappingPath,
        JSON.stringify({
          version: 1,
          sets: [{ id: 's', platform: 'web', scope: 'page', unit: 'px', tolerance: 1, metrics: { spacing: ['space.*'] } }],
        }),
      );

      // Relative path outside cwd that steps through sym-link then `..` (constructed without path.join collapsing `..`)
      const relViaSym = `${relative(process.cwd(), symLink)}/../other/out.json`;
      await expect(importTokens({ tokensPath, mappingPath, outPath: relViaSym })).rejects.toThrow(/symlink/i);
      // Direct symlink ancestor outside cwd is also rejected
      await expect(
        importTokens({ tokensPath, mappingPath, outPath: join(symLink, 'nested', 'out.json') }),
      ).rejects.toThrow(/symlink/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Round 5: raw uncollapsed path walker rejects ENOENT+..+symlink chains across scanUrls (legacy & enhanced), writeNativeReports, writeScanReportFiles, and importTokens while allowing legitimate outside-cwd paths', async () => {
    const rootTmp = mkdtempSync(join(tmpdir(), 'caliper-r5-rawpath-'));
    const origCwd = process.cwd();
    try {
      const workDir = join(rootTmp, 'work');
      const siblingDir = join(rootTmp, 'sibling');
      const filesDir = join(siblingDir, 'files');
      const targetDir = join(rootTmp, 'target-dir');
      mkdirSync(workDir, { recursive: true });
      mkdirSync(filesDir, { recursive: true });
      mkdirSync(targetDir, { recursive: true });

      // Symlink inside sibling AND symlink inside workDir
      symlinkSync(targetDir, join(siblingDir, 'link'));
      symlinkSync(targetDir, join(workDir, 'link'));

      const tokensPath = join(workDir, 'tokens.json');
      const mappingPath = join(workDir, 'mapping.json');
      writeFileSync(
        tokensPath,
        JSON.stringify({ space: { $type: 'dimension', sm: { $value: { value: 8, unit: 'px' } } } }),
      );
      writeFileSync(
        mappingPath,
        JSON.stringify({
          version: 1,
          sets: [{ id: 's', platform: 'web', scope: 'page', unit: 'px', tolerance: 1, metrics: { spacing: ['space.*'] } }],
        }),
      );

      process.chdir(workDir);

      // 1) outDir="../sibling/link/../files/out" rejected in legacy scanUrls, enhanced scanUrls, writeNativeReports, and writeScanReportFiles
      const rawOutDirViaLink = '../sibling/link/../files/out';
      await expect(
        scanUrls({ urls: ['http://127.0.0.1:1/'], outDir: rawOutDirViaLink }),
      ).rejects.toThrow(/symlink/i);
      await expect(
        scanUrls({ urls: ['http://127.0.0.1:1/'], coverageMode: 'enhanced', outDir: rawOutDirViaLink }),
      ).rejects.toThrow(/symlink/i);

      const nativeRes = await writeNativeReports([], rawOutDirViaLink, undefined, undefined, []);
      expect(nativeRes.reportJsonPath).toBeUndefined();
      expect(nativeRes.reportHtmlPath).toBeUndefined();
      expect(nativeRes.reportWriteErrors?.some((e) => /symlink/i.test(e))).toBe(true);
      expect(existsSync(join(filesDir, 'out', 'report.json'))).toBe(false);

      const webRes = await writeScanReportFiles([], rawOutDirViaLink);
      expect(webRes.reportJsonPath).toBeUndefined();
      expect(webRes.errors.some((e) => /symlink/i.test(e))).toBe(true);

      // 2) outPath="../sibling/missing/../link/../files/later.json" (ENOENT before .. then symlink) rejected in importTokens
      await expect(
        importTokens({
          tokensPath: 'tokens.json',
          mappingPath: 'mapping.json',
          outPath: '../sibling/missing/../link/../files/later.json',
        }),
      ).rejects.toThrow(/symlink/i);
      expect(existsSync(join(filesDir, 'later.json'))).toBe(false);

      // 3) tokensPath="link/../tokens.json" and mappingPath="link/../mapping.json" rejected in importTokens
      await expect(
        importTokens({
          tokensPath: 'link/../tokens.json',
          mappingPath: 'mapping.json',
          outPath: '../sibling/files/should-not-exist-1.json',
        }),
      ).rejects.toThrow(/symlink/i);
      await expect(
        importTokens({
          tokensPath: 'tokens.json',
          mappingPath: 'link/../mapping.json',
          outPath: '../sibling/files/should-not-exist-2.json',
        }),
      ).rejects.toThrow(/symlink/i);

      // 4) Legitimate symlink-free outside-cwd paths "../sibling/files/out" and "../sibling/files/spec.json" SUCCEED!
      const okNative = await writeNativeReports([], '../sibling/files/out', undefined, undefined, []);
      expect(okNative.reportWriteErrors).toBeUndefined();
      expect(okNative.reportJsonPath).toBeDefined();
      expect(existsSync(join(filesDir, 'out', 'report.json'))).toBe(true);

      const okTokens = await importTokens({
        tokensPath: 'tokens.json',
        mappingPath: 'mapping.json',
        outPath: '../sibling/files/spec.json',
      });
      expect(JSON.parse(readFileSync(okTokens.outPath, 'utf8')).version).toBe(2);

      // 5) POSIX literal backslash filenames (never treated as path separator on POSIX)
      if (process.platform !== 'win32') {
        // (a) Symlink literally named "alias\part" -> "../sibling/alias\part/../files/out" MUST be rejected
        symlinkSync(targetDir, join(siblingDir, 'alias\\part'));
        const viaBackslashSymlink = '../sibling/alias\\part/../files/out-bs';
        await expect(
          scanUrls({ urls: ['http://127.0.0.1:1/'], outDir: viaBackslashSymlink }),
        ).rejects.toThrow(/symlink/i);
        await expect(
          scanUrls({ urls: ['http://127.0.0.1:1/'], coverageMode: 'enhanced', outDir: viaBackslashSymlink }),
        ).rejects.toThrow(/symlink/i);
        const bsNative = await writeNativeReports([], viaBackslashSymlink, undefined, undefined, []);
        expect(bsNative.reportJsonPath).toBeUndefined();
        expect(bsNative.reportWriteErrors?.some((e) => /symlink/i.test(e))).toBe(true);
        await expect(
          importTokens({
            tokensPath: 'tokens.json',
            mappingPath: 'mapping.json',
            outPath: '../sibling/alias\\part/../files/bs-spec.json',
          }),
        ).rejects.toThrow(/symlink/i);

        // (b) Ordinary dir literally named "link\reports" alongside symlink "link" -> writing SUCCEEDS
        mkdirSync(join(siblingDir, 'link\\reports'), { recursive: true });
        const okBsNative = await writeNativeReports([], '../sibling/link\\reports/out', undefined, undefined, []);
        expect(okBsNative.reportWriteErrors).toBeUndefined();
        expect(okBsNative.reportJsonPath).toBeDefined();
        expect(existsSync(join(siblingDir, 'link\\reports', 'out', 'report.json'))).toBe(true);

        const okBsTokens = await importTokens({
          tokensPath: 'tokens.json',
          mappingPath: 'mapping.json',
          outPath: '../sibling/link\\reports/spec.json',
        });
        expect(JSON.parse(readFileSync(okBsTokens.outPath, 'utf8')).version).toBe(2);
      }
    } finally {
      process.chdir(origCwd);
      rmSync(rootTmp, { recursive: true, force: true });
    }
  });
});
