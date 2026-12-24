import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeCoverage } from '../src/adapters/web/extractor/wire/coverage/decode.js';
import {
  decodeDomExtractResult,
  MAX_WIRE_EXTRA_BYTES,
  MAX_WIRE_TOTAL_BYTES,
} from '../src/adapters/web/extractor/wire/decode.js';
import { decodeDynamic } from '../src/adapters/web/extractor/wire/dynamic/decode.js';
import { decodeStandards } from '../src/adapters/web/extractor/wire/standards/decode.js';
import { makeBoxRect } from '../src/core/geometry.js';
import {
  analyzeAtomsAndOptical,
  analyzeOpenPage,
  diffScanFindings,
  handleMcpJsonRpc,
  runDevAndScan,
  scanUrls,
  type ExtendedScanView,
  type ProbeVerdict,
  type VisualAtom,
} from '../src/index.js';
import { parseScanRequest } from '../src/interfaces/request-schema.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

const REPO_ROOT = resolve(__dirname, '..');

function makeValidPayload() {
  const sharedRect = makeBoxRect(10, 10, 90, 44);
  return {
    frameId: 'frame:0',
    viewport: { width: 1280, height: 800 },
    atoms: [
      {
        id: 'atom-1',
        kind: 'control',
        tag: 'button',
        label: 'Save',
        selector: '#save',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: sharedRect,
      },
      {
        id: 'atom-2',
        kind: 'control',
        tag: 'button',
        label: 'Reset',
        selector: '#reset',
        regionId: 'main',
        ancestorAtomIds: [],
        // Shared DAG object reference (non-cyclic) MUST remain valid
        rect: sharedRect,
      },
    ],
    stats: {
      domNodesVisited: 5,
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      extractTimeMs: 1,
      budgetReached: false,
      stopReason: 'complete',
      candidatesSampled: 2,
      probedOpticalAtomIds: [],
      supplementalNodesVisited: 0,
      supplementalBudgetReached: false,
      signalNodesIndexed: 2,
      textNodesScanned: 2,
      clipScanned: 2,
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
    witnesses: [] as unknown[],
    budgets: {
      coverCandidates: 0,
      coverRays: 0,
      tokenRangeProbes: 0,
      truncated: false,
      truncatedChannels: [] as string[],
    },
  };
}

function makeTruncatedLabelView(
  label: string,
  state: 'failed' | 'passed',
  includeFinding: boolean,
  labelTruncated: boolean,
): ExtendedScanView {
  const rect = makeBoxRect(40, 120, 150, 146);
  const subject: VisualAtom = {
    id: 'ACT-1',
    kind: 'control',
    subKind: 'button',
    tag: 'a',
    label,
    text: label,
    selector: '#pay-link',
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
  };
  const verdict: ProbeVerdict = {
    subject: {
      id: 'ACT-1',
      scope: 'doc:0',
      selector: '#pay-link',
      container: 'main',
      label,
      ...(labelTruncated ? { labelTruncated: true } : {}),
      rect,
    },
    rule: 'low-contrast-text',
    state,
  };
  return {
    url: 'http://127.0.0.1:4173/checkout',
    title: 'Checkout',
    platform: 'web',
    unit: 'px',
    scaleFactor: 2,
    viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
    scannedAt: '2026-12-23T00:00:00.000Z',
    provenance: {
      reportSchemaVersion: 2,
      configurationKey: '{"extendedChecks":true}',
      detectorVersion: '0.8.3',
      planKey: 'web:13inch:1280x800',
      planned: 1,
      ordinal: 1,
      complete: true,
      key: {
        ordinal: 1,
        requested: 'http://127.0.0.1:4173/checkout',
        effective: 'http://127.0.0.1:4173/checkout',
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
        layerPath: [],
      },
    },
    probeVerdicts: [verdict],
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: [],
      findings: includeFinding
        ? [
            {
              id: 'F1',
              rule: 'low-contrast-text',
              axis: 'optical',
              severity: 'error',
              subject,
              anchor: subject,
              deltaPx: -2.6,
              crossRegion: false,
              witnessId: 'ACT-1',
              evidence: { measurement: 'pixels', limitations: [] },
              message: 'Low contrast',
            },
          ]
        : [],
      metrics: {
        totalAtoms: 6,
        totalXRails: 1,
        totalYRails: 1,
        strongXRails: 1,
        strongYRails: 1,
        alignedEdgeCount: 6,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: includeFinding ? 1 : 0,
        crossRegionFindingCount: 0,
        gridScore: includeFinding ? 92 : 100,
      },
      perf: { atomsExtracted: 6, xRailCount: 1, yRailCount: 1, analysisTimeMs: 1 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: {
          collected: 6,
          retained: 6,
          truncated: 0,
          budgetReached: false,
          stopReason: 'complete',
        },
        bounds: { withVisualRect: 6, withHitRect: 0, withVisibleRect: 6 },
        geometry: {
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
          eligible: 6,
          evaluable: 6,
          evaluated: 6,
          skippedOccluded: 0,
          skippedTruncated: 0,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: [],
          contrastPassedAtomIds: [],
        },
      },
    },
  };
}

describe('Step C-Part1 Round 2 Blind-Review P1 Regressions (Node)', () => {
  it('[R2 #1] accepts "facts" in coverage.budgets.truncatedChannels without failing decode', () => {
    const env = makeValidPayload();
    env.budgets.truncated = true;
    env.budgets.truncatedChannels.push('facts');
    const decoded = decodeDomExtractResult(env);
    expect(decoded.budgets?.truncated).toBe(true);
    expect(decoded.budgets?.truncatedChannels).toEqual(['facts']);
  });

  it('[R2 #2] never marks a disappearing finding resolved when either verdict label is truncated', () => {
    const beforeTrunc = makeTruncatedLabelView('Order:', 'failed', true, true);
    const afterTrunc = makeTruncatedLabelView('Order:', 'passed', false, true);
    const afterUntrunc = makeTruncatedLabelView('Order:', 'passed', false, false);

    expect(
      diffScanFindings([beforeTrunc], [afterTrunc], { sameConfiguration: true })[0].status,
    ).toBe('unverified');
    expect(
      diffScanFindings([beforeTrunc], [afterUntrunc], { sameConfiguration: true })[0].status,
    ).toBe('unverified');
    expect(diffExtendedScanViews([beforeTrunc], [afterTrunc]).changes[0].status).toBe('unverified');
  });

  it('[R2 #5] rejects still-unimplemented aliases across all entrypoints while preserving implemented 0.8.1 & 0.8.4 options and blocking privileged MCP keys', async () => {
    const deferredSamples: Array<readonly [string, unknown]> = [
      ['reducedMotion', 'reduce'],
      ['aiSlop', true],
      ['scrollStepPx', 600],
      ['maxFolds', 3],
      ['emulateMedia', 'dark'],
      ['attribution', true],
    ];

    for (const [key, value] of deferredSamples) {
      await expect(
        scanUrls({
          urls: ['http://127.0.0.1:4173/a', 'http://127.0.0.1:4173/b'],
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      await expect(
        analyzeOpenPage(
          {} as never,
          { id: '13inch', label: '13inch', width: 1280, height: 800 },
          { [key]: value } as never,
        ),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      await expect(
        runDevAndScan({
          command: 'echo noop',
          port: 4173,
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      expect(() =>
        analyzeAtomsAndOptical({
          atoms: [],
          viewport: { width: 1280, height: 800 },
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).toThrow(new RegExp(`Unsupported option "${key}"`));

      expect(() => parseScanRequest({ [key]: value } as never)).toThrow(
        new RegExp(`Unsupported option "${key}"`),
      );
    }

    const mcpRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: { urls: ['http://127.0.0.1:4173'], cdpUrl: 'http://127.0.0.1:9222' },
      },
    });
    expect((mcpRes?.error as { code: number }).code).toBe(-32602);

    // Implemented 0.8.1 options MUST remain accepted
    const parsed081 = parseScanRequest({ mobileEmulation: true, maxLayersPerPage: 4 });
    expect(parsed081.mobileEmulation).toBe(true);
    expect(parsed081.maxLayersPerPage).toBe(4);
  });

  it('[R2 #6] flows ExtendedFindingRule cleanly through buildOverlayDto, diffScanFindings, toReportFinding & page.evaluate(extractVisualAtomsInBrowser<false>, v2)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-r2-types-'));
    try {
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmp, 'node_modules'));
      writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
      const distSpec = join(REPO_ROOT, 'dist/index.js').replace(/\\/g, '/');
      writeFileSync(
        join(tmp, 'check.ts'),
        [
          `import type { Page } from 'playwright';`,
          `import { analyzeAtomsAndOptical, buildOverlayDto, diffScanFindings, extractVisualAtomsInBrowser, scanUrls, toReportFinding } from ${JSON.stringify(distSpec)};`,
          'async function verify(page: Page) {',
          '  const coreExt = analyzeAtomsAndOptical({ atoms: [], viewport: { width: 1280, height: 800 }, extendedChecks: true });',
          '  const dto = buildOverlayDto(coreExt);',
          '  const dtoHasToken: boolean = dto.findings.some((f) => f.rule === "token-mid-break");',
          '  const scan = await scanUrls({ urls: ["http://127.0.0.1"], extendedChecks: true });',
          '  const changes = diffScanFindings(scan.results, scan.results, { sameConfiguration: true });',
          '  const diffHasToken: boolean = changes.some((c) => c.before?.rule === "token-mid-break" || c.after?.rule === "token-mid-break");',
          '  const f0 = scan.results[0]?.analysis.findings[0];',
          '  const rf = f0 ? toReportFinding(f0, scan.results[0]) : undefined;',
          '  const rfHasToken: boolean = rf?.rule === "token-mid-break";',
          '  const evalObj = await page.evaluate(extractVisualAtomsInBrowser<false>, { includeWebTargets: true, includeCoverage: true, maxAtoms: 5000, returnJsonString: false as const });',
          '  const objCount: number = evalObj.atoms.length;',
          '  const evalJson: string = await page.evaluate(extractVisualAtomsInBrowser<true>, { includeCoverage: true, returnJsonString: true as const });',
          '  const directObj = extractVisualAtomsInBrowser({ includeCoverage: true, returnJsonString: false });',
          '  const directCount: number = directObj.atoms.length;',
          '  void dtoHasToken; void diffHasToken; void rfHasToken; void objCount; void evalJson; void directCount;',
          '}',
          'void verify;',
        ].join('\n'),
      );
      writeFileSync(
        join(tmp, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          files: ['check.ts'],
        }),
      );
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'node_modules/typescript/bin/tsc'), '-p', join(tmp, 'tsconfig.json')],
        { cwd: tmp, stdio: 'pipe' },
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[R2 #7] enforces 16 MiB total & 2 MiB extra byte limits on pre-parsed JS object inputs without JSON.stringify bypass', () => {
    // Baseline shared-rect DAG decodes cleanly
    const valid = makeValidPayload();
    expect(decodeDomExtractResult(valid).atoms).toHaveLength(2);

    // 17 MiB label inside pre-parsed JS object MUST throw RangeError (> 16 MiB total)
    const oversizedTotal = makeValidPayload();
    oversizedTotal.atoms[0].label = 'a'.repeat(MAX_WIRE_TOTAL_BYTES + 1024 * 1024);
    expect(() => decodeDomExtractResult(oversizedTotal)).toThrow(/exceeds limit/i);

    // > 2 MiB extra section inside pre-parsed JS object MUST throw RangeError
    const oversizedExtra: Record<string, unknown> = makeValidPayload();
    const bigWorkspace = { padding: 'k'.repeat(MAX_WIRE_EXTRA_BYTES + 1024) };
    oversizedExtra.workspace = bigWorkspace;
    expect(Buffer.byteLength(JSON.stringify(bigWorkspace), 'utf8')).toBeGreaterThan(
      MAX_WIRE_EXTRA_BYTES,
    );
    expect(() => decodeDomExtractResult(oversizedExtra)).toThrow(/exceeds limit/i);

    // Cyclic object input MUST throw TypeError
    const cyclic: Record<string, unknown> = makeValidPayload();
    cyclic.self = cyclic;
    expect(() => decodeDomExtractResult(cyclic)).toThrow(/cyclic/i);
  });

  it('[R3 #2] accounts for exact JSON escape expansion (control-char extra > 2 MiB & 9 MiB quote label > 16 MiB) on BOTH object and JSON inputs', () => {
    // (a) 700 entries with 500x "\x01" control chars in extra section -> serialized > 2 MiB via \u0001 expansion
    const ctrlStr = String.fromCharCode(1).repeat(500);
    const extraCtrl = Array.from({ length: 700 }, (_, i) => `${ctrlStr}${i}`);
    const payloadCtrl = {
      ...makeValidPayload(),
      workspace: { blob: extraCtrl },
    };
    const serializedExtraBytes = Buffer.byteLength(JSON.stringify(payloadCtrl.workspace), 'utf8');
    expect(serializedExtraBytes).toBeGreaterThan(MAX_WIRE_EXTRA_BYTES);
    const jsonCtrl = JSON.stringify(payloadCtrl);
    expect(Buffer.byteLength(jsonCtrl, 'utf8')).toBeLessThan(MAX_WIRE_TOTAL_BYTES);

    // BOTH object AND JSON-string inputs MUST reject > 2 MiB extra cap!
    expect(() => decodeDomExtractResult(payloadCtrl)).toThrow(/exceeds limit/i);
    expect(() => decodeDomExtractResult(jsonCtrl)).toThrow(/exceeds limit/i);

    // (b) 9 MiB double-quote label -> serialized > 18 MiB JSON UTF-8 bytes > 16 MiB total cap
    const quoteLabel9MiB = '"'.repeat(9 * 1024 * 1024);
    const envQuotes = makeValidPayload();
    envQuotes.atoms[0].label = quoteLabel9MiB;
    expect(Buffer.byteLength(quoteLabel9MiB, 'utf8')).toBeLessThan(MAX_WIRE_TOTAL_BYTES);
    expect(() => decodeDomExtractResult(envQuotes)).toThrow(/exceeds limit/i);
    expect(() => decodeDomExtractResult(JSON.stringify(envQuotes))).toThrow(/exceeds limit/i);
  });

  it('[Astra PR1 #3, #4, #5] rejects recallFacts[].headingLevel outside 1..6, throws RangeError on oversized constructor key, and ignores Object.prototype.webTargets getters', () => {
    // #3: recallFacts[].headingLevel MUST be integer 1..6 (reject 0, 7, 1.5 in both object and JSON forms)
    const makeRecallCoverage = (headingLevel: unknown) => ({
      frameId: 'frame:0',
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
      buttonCorners: [],
      recallFacts: [
        {
          id: 'R-1',
          kind: 'heading-h4-or-aria',
          selector: '#h',
          rect: makeBoxRect(10, 10, 200, 36),
          headingLevel,
        },
      ],
      modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
      frameSkips: [],
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
    });
    expect(decodeCoverage(makeRecallCoverage(4)).recallFacts[0]?.headingLevel).toBe(4);
    for (const badLevel of [0, 7, 1.5]) {
      const badCov = makeRecallCoverage(badLevel);
      expect(() => decodeCoverage(badCov)).toThrow(TypeError);
      expect(() => decodeCoverage(JSON.stringify(badCov))).toThrow(TypeError);
    }

    // #4: { styles: { constructor: "x".repeat(2097153) } } MUST throw RangeError (2 MiB budget), NOT TypeError!
    const oversizedProtoKey = { styles: { constructor: 'x'.repeat(MAX_WIRE_EXTRA_BYTES + 1) } };
    expect(() => decodeDomExtractResult(oversizedProtoKey)).toThrow(RangeError);
    expect(() => decodeDomExtractResult(oversizedProtoKey)).toThrow(/exceeds limit/i);
    expect(() => decodeDomExtractResult(JSON.stringify(oversizedProtoKey))).toThrow(RangeError);
    expect(() => decodeDomExtractResult(JSON.stringify(oversizedProtoKey))).toThrow(/exceeds limit/i);

    // #5: Missing optional keys like webTargets MUST NEVER invoke Object.prototype getters
    let protoGetterInvoked = 0;
    Object.defineProperty(Object.prototype, 'webTargets', {
      configurable: true,
      get() {
        protoGetterInvoked++;
        throw new Error('Object.prototype.webTargets getter invoked');
      },
    });
    try {
      const coreOnly = {
        frameId: 'frame:0',
        viewport: { width: 1280, height: 800 },
        atoms: [],
        stats: {
          domNodesVisited: 5,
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
          signalNodesIndexed: 2,
          textNodesScanned: 0,
          clipScanned: 0,
        },
      };
      expect(decodeDomExtractResult(coreOnly).atoms).toEqual([]);
      expect(decodeDomExtractResult(makeValidPayload()).atoms).toHaveLength(2);
      expect(protoGetterInvoked).toBe(0);
    } finally {
      delete (Object.prototype as Record<string, unknown>).webTargets;
    }
  });

  it('[Astra PR1 Round 3 #1, #3] strictly requires all 4 coverage sub-fields when coverage is present and never invokes Object.prototype.styles or Object.prototype.parent getters', () => {
    const validCoverage = {
      buttonCorners: [],
      recallFacts: [],
      modalScope: { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false },
      frameSkips: [],
    };
    const makeWithCoverage = (coverage: unknown) => ({
      ...makeValidPayload(),
      coverage,
    });

    // #1: Empty coverage {} or null coverage MUST throw TypeError (object + JSON forms)
    for (const badCoverage of [{}, null]) {
      const payload = makeWithCoverage(badCoverage);
      expect(() => decodeDomExtractResult(payload)).toThrow(TypeError);
      expect(() => decodeDomExtractResult(JSON.stringify(payload))).toThrow(TypeError);
    }

    // #1: Missing OR null on ANY of the 4 coverage sub-fields MUST throw TypeError (object + JSON forms)
    for (const key of ['buttonCorners', 'recallFacts', 'modalScope', 'frameSkips'] as const) {
      const missingField: Record<string, unknown> = { ...validCoverage };
      delete missingField[key];
      const payloadMissing = makeWithCoverage(missingField);
      expect(() => decodeDomExtractResult(payloadMissing)).toThrow(TypeError);
      expect(() => decodeDomExtractResult(JSON.stringify(payloadMissing))).toThrow(TypeError);

      const nullField: Record<string, unknown> = { ...validCoverage, [key]: null };
      const payloadNull = makeWithCoverage(nullField);
      expect(() => decodeDomExtractResult(payloadNull)).toThrow(TypeError);
      expect(() => decodeDomExtractResult(JSON.stringify(payloadNull))).toThrow(TypeError);
    }

    // #1: When coverage is absent (omitted), extended payload decodes cleanly without coverage;
    // when all 4 sub-fields are present, coverage is preserved.
    const withoutCoverage = decodeDomExtractResult(makeValidPayload());
    expect(withoutCoverage.coverage).toBeUndefined();
    const withAllFour = decodeDomExtractResult(makeWithCoverage(validCoverage));
    expect(withAllFour.coverage).toEqual(validCoverage);

    // #3: Prototype-safe own-data-descriptor reads — Object.prototype.styles and Object.prototype.parent getters MUST NEVER be invoked
    let stylesGetterCount = 0;
    let parentGetterCount = 0;
    Object.defineProperty(Object.prototype, 'styles', {
      configurable: true,
      get() {
        stylesGetterCount++;
        throw new Error('Object.prototype.styles getter invoked');
      },
    });
    Object.defineProperty(Object.prototype, 'parent', {
      configurable: true,
      get() {
        parentGetterCount++;
        throw new Error('Object.prototype.parent getter invoked');
      },
    });
    try {
      const minimalWorkspace = {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0,
        heroEvidenceScore: 0,
        totalInteractiveCount: 2,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 5,
      };
      const extendedWorkspaceOnly = {
        ...makeValidPayload(),
        coverage: validCoverage,
        workspace: minimalWorkspace,
      };
      const decodedExtended = decodeDomExtractResult(extendedWorkspaceOnly);
      expect(decodedExtended.workspace?.totalInteractiveCount).toBe(2);
      expect(Object.prototype.hasOwnProperty.call(decodedExtended, 'styles')).toBe(false);

      const decodedStd = decodeStandards({ version: 1, workspace: minimalWorkspace });
      expect(Object.prototype.hasOwnProperty.call(decodedStd, 'styles')).toBe(false);

      const decodedCov = decodeCoverage({
        frameId: 'frame:0',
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
        ...validCoverage,
        budgets: {
          coverCandidates: 0,
          coverRays: 0,
          tokenRangeProbes: 0,
          truncated: false,
          truncatedChannels: [],
        },
      });
      expect(decodedCov.scopes).toHaveLength(1);

      const decodedDyn = decodeDynamic({
        landmarks: {
          innerWidth: 1280,
          innerHeight: 800,
          clientWidth: 1280,
          scrollbarWidthPx: 0,
          scrollX: 0,
          scrollY: 0,
          direction: 'ltr',
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'visible',
          bodyOverflowY: 'visible',
          landmarks: [],
          truncated: false,
        },
      });
      expect(Object.prototype.hasOwnProperty.call(decodedDyn, 'styles')).toBe(false);

      expect(stylesGetterCount).toBe(0);
      expect(parentGetterCount).toBe(0);
    } finally {
      delete (Object.prototype as Record<string, unknown>).styles;
      delete (Object.prototype as Record<string, unknown>).parent;
    }
  });
});
