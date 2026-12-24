import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectActionWitnesses } from '../src/adapters/web/extractor/page/coverage/action.js';
import { createSharedCoverageBudget } from '../src/adapters/web/extractor/page/coverage/safe-proto.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { UNSUPPORTED_DEFERRED_OPTIONS_084 } from '../src/core/evidence/confidence.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { inspectChartPlotPixels } from '../src/core/pixel-fallback.js';
import {
  analyzeAtomsAndOptical,
  analyzeOpenPage,
  createPixelImage,
  diffScanFindings,
  EXTENDED_FINDING_RULES,
  EXTENDED_RULE_CATALOG,
  FINDING_RULES,
  handleMcpJsonRpc,
  RULE_CATALOG,
  runDevAndScan,
  scanUrls,
  type ExtendedScanView,
  type PixelImage,
  type ProbeVerdict,
  type VisualAtom,
} from '../src/index.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { parseScanRequest } from '../src/interfaces/request-schema.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

const REPO_ROOT = resolve(__dirname, '..');
const CJK_RE = /[\u4e00-\u9fff]/;

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

function makeChartImageWith1CssPxBorder(
  dpr: 1 | 2,
  borderColor: readonly [number, number, number, number] = [0, 0, 0, 255],
  addRedDataAtY1?: 'line' | 'dot',
): PixelImage {
  const img = createPixelImage(400 * dpr, 300 * dpr, [255, 255, 255, 255]);
  const bx = 40 * dpr;
  const by = 40 * dpr;
  const bw = 320 * dpr;
  const bh = 160 * dpr;
  const t = dpr; // 1 CSS px = dpr physical px
  fillRect(img, bx, by, bw, t, borderColor);
  fillRect(img, bx, by + bh - t, bw, t, borderColor);
  fillRect(img, bx, by, t, bh, borderColor);
  fillRect(img, bx + bw - t, by, t, bh, borderColor);

  if (addRedDataAtY1 === 'line') {
    fillRect(img, bx + 40 * dpr, by + 1 * dpr, 200 * dpr, 1 * dpr, [220, 38, 38, 255]);
  } else if (addRedDataAtY1 === 'dot') {
    fillRect(img, bx + 100 * dpr, by + 1 * dpr, 1 * dpr, 1 * dpr, [220, 38, 38, 255]);
  }
  return img;
}

describe('Step C-Part1 Blind-Review P1 Regressions (Node)', () => {
  it('[#1] caches per-parent sibling prose scans in O(N) instead of O(N^2) nextSibling reads', () => {
    let nextSiblingReads = 0;
    const proseText = {
      nodeType: 3,
      nodeValue: 'Words in prose paragraph explaining context',
      nextSibling: null as unknown,
    };
    const parent = {
      nodeType: 1,
      tagName: 'DIV',
      firstChild: proseText as unknown,
      parentElement: null,
      children: [] as unknown[],
      hasAttribute: () => false,
      getAttribute: () => null,
      getRootNode: () => ({ nodeType: 9 }),
    };
    const links: unknown[] = [];
    let prev: { nextSibling: unknown } = proseText;
    for (let i = 0; i < 800; i++) {
      const link: Record<string, unknown> = {
        nodeType: 1,
        tagName: 'A',
        id: `link-${i}`,
        parentElement: parent,
        textContent: 'Read',
        hasAttribute: (name: string) => name === 'href',
        getAttribute: (name: string) => (name === 'href' ? '#item' : null),
        getRootNode: () => ({ nodeType: 9 }),
      };
      let nextRef: unknown = null;
      Object.defineProperty(prev, 'nextSibling', {
        configurable: true,
        get() {
          nextSiblingReads++;
          return nextRef;
        },
        set(v) {
          nextRef = v;
        },
      });
      prev.nextSibling = link;
      prev = link as { nextSibling: unknown };
      links.push(link);
    }
    Object.defineProperty(prev, 'nextSibling', {
      configurable: true,
      get() {
        nextSiblingReads++;
        return null;
      },
    });

    const rect = {
      left: 20,
      top: 20,
      right: 90,
      bottom: 44,
      width: 70,
      height: 24,
      x: 20,
      y: 20,
    } as DOMRect;
    const style = {
      display: 'inline',
      visibility: 'visible',
      opacity: '1',
      pointerEvents: 'auto',
      cursor: 'pointer',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      backgroundImage: 'none',
      borderTopWidth: '0px',
      borderRightWidth: '0px',
      borderBottomWidth: '0px',
      borderLeftWidth: '0px',
      borderTopStyle: 'none',
      borderRightStyle: 'none',
      borderBottomStyle: 'none',
      borderLeftStyle: 'none',
      boxShadow: 'none',
      fontSize: '14px',
      fontWeight: '400',
    } as CSSStyleDeclaration;

    const budget = createSharedCoverageBudget();
    const res = collectActionWitnesses({
      doc: {} as Document,
      vw: 1280,
      vh: 800,
      scopeId: 'doc:0',
      frameId: 'frame:0',
      cache: { getRect: () => rect, getStyle: () => style },
      domIndex: {
        elements: links as Element[],
        textNodes: [],
        iframes: [],
        surfaces: [],
        tables: [],
        nodesVisited: links.length,
        truncated: false,
      },
      budget,
    });

    // All 800 links inside the prose container are skipped in O(1) after the first cached parent scan.
    expect(res.witnesses).toHaveLength(0);
    expect(nextSiblingReads).toBeLessThan(100);
  });

  it('[#3] strictly rejects string capture and non-existent fact.id cross-references in v2 decode', () => {
    const validCapture = {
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
          rect: makeBoxRect(10, 10, 90, 44),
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
        candidatesSampled: 1,
        probedOpticalAtomIds: [],
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 1,
        textNodesScanned: 1,
        clipScanned: 1,
      },
    };
    const basePayload = {
      frameId: 'frame:0',
      ...validCapture,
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
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
    };

    // Valid flat payload decodes cleanly
    expect(decodeDomExtractResult(basePayload).atoms).toHaveLength(1);

    // Legacy nested `capture` or `wireVersion` keys MUST throw
    expect(() =>
      decodeDomExtractResult({
        ...basePayload,
        capture: validCapture,
      }),
    ).toThrow(/Unknown DOM extraction field/i);

    expect(() =>
      decodeDomExtractResult({
        ...basePayload,
        wireVersion: 3,
      }),
    ).toThrow(/Unknown DOM extraction field/i);

    // Non-existent witness scope cross-reference MUST throw
    expect(() =>
      decodeDomExtractResult({
        ...basePayload,
        witnesses: [
          {
            kind: 'action',
            frameId: 'frame:0',
            subject: {
              id: 'W-1',
              scope: 'unknown-scope',
              container: 'main',
              selector: '#a',
              rect: makeBoxRect(10, 10, 80, 32),
            },
            lines: [makeBoxRect(12, 12, 76, 20)],
            size: 14,
            weight: 400,
            wall: false,
            enabled: true,
          },
        ],
      }),
    ).toThrow(/unknown scope/i);
  });

  it('[#4] does not mark borderless #pay-link resolved when text swaps "Pay now" -> "Cancel"', () => {
    const makeView = (
      label: string,
      state: 'failed' | 'passed',
      includeFinding: boolean,
    ): ExtendedScanView => {
      const rect = makeBoxRect(40, 120, 130, 146);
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
            safeArea: {
              applicable: false,
              status: 'not-applicable',
            },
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
    };

    const beforeView = makeView('Pay now', 'failed', true);
    const afterSwappedLabel = makeView('Cancel', 'passed', false);
    const afterSameLabelFixed = makeView('Pay now', 'passed', false);

    // Text swapped "Pay now" -> "Cancel": MUST be unverified (NOT resolved)
    const diffSwapped = diffScanFindings([beforeView], [afterSwappedLabel], {
      sameConfiguration: true,
    });
    expect(diffSwapped).toHaveLength(1);
    expect(diffSwapped[0].status).toBe('unverified');

    const strictSwapped = diffExtendedScanViews([beforeView], [afterSwappedLabel]);
    expect(strictSwapped.changes[0].status).toBe('unverified');
    expect(strictSwapped.changes[0].reason).toBe('target-label-mismatch');

    // Same label "Pay now" fixed: MUST be resolved
    const diffFixed = diffScanFindings([beforeView], [afterSameLabelFixed], {
      sameConfiguration: true,
    });
    expect(diffFixed).toHaveLength(1);
    expect(diffFixed[0].status).toBe('resolved');

    const strictFixed = diffExtendedScanViews([beforeView], [afterSameLabelFixed]);
    expect(strictFixed.changes[0].status).toBe('resolved');
  });

  it('[#5] handles DPR 1 & DPR 2 1-CSS-px chart borders while preserving 1px red data at y=1', () => {
    const plotRect = makeBoxRect(40, 40, 360, 200);
    for (const dpr of [1, 2] as const) {
      // Closed 1 CSS px black border alone -> empty (no credible data ink)
      const borderOnly = inspectChartPlotPixels(
        makeChartImageWith1CssPxBorder(dpr),
        plotRect,
        [],
        dpr,
      );
      expect(borderOnly.hasCredibleDataInk, `dpr=${dpr} border-only`).toBe(false);

      // Border + red line at y=1 -> data ink detected
      const borderPlusLine = inspectChartPlotPixels(
        makeChartImageWith1CssPxBorder(dpr, [0, 0, 0, 255], 'line'),
        plotRect,
        [],
        dpr,
      );
      expect(borderPlusLine.hasCredibleDataInk, `dpr=${dpr} border+line`).toBe(true);

      // Border + 1x1 red dot at y=1 -> data ink detected
      const borderPlusDot = inspectChartPlotPixels(
        makeChartImageWith1CssPxBorder(dpr, [0, 0, 0, 255], 'dot'),
        plotRect,
        [],
        dpr,
      );
      expect(borderPlusDot.hasCredibleDataInk, `dpr=${dpr} border+dot`).toBe(true);
    }
  });

  it('[#6 & #7] compiles strict TS consumers for extendedChecks: true and unified DomExtractResult returnJsonString: false', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-strict-types-'));
    try {
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmp, 'node_modules'));
      writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
      const indexSpec = join(REPO_ROOT, 'dist/index.js').replace(/\\/g, '/');
      writeFileSync(
        join(tmp, 'check.ts'),
        [
          `import { analyzeAtomsAndOptical, analyzeOpenPage, extractVisualAtomsInBrowser, scanUrls, type DomExtractResult } from ${JSON.stringify(indexSpec)};`,
          'const coreRes = analyzeAtomsAndOptical({ atoms: [], viewport: { width: 1280, height: 800 }, extendedChecks: true });',
          'const hasToken = coreRes.findings.some((f) => f.rule === "token-mid-break");',
          'void hasToken;',
          'async function checkWeb() {',
          '  const res = await scanUrls({ urls: ["http://127.0.0.1"], extendedChecks: true });',
          '  const ok = res.results[0]?.analysis.findings.some((f) => f.rule === "token-mid-break" || f.rule === "sibling-text-occluded");',
          '  void ok;',
          '}',
          'void checkWeb; void analyzeOpenPage;',
          'function checkUnified() {',
          '  const res: DomExtractResult = extractVisualAtomsInBrowser({ includeCoverage: true, returnJsonString: false });',
          '  const fid: string = res.frameId;',
          '  const n: number = res.atoms.length;',
          '  const json: string = extractVisualAtomsInBrowser({ includeCoverage: true, returnJsonString: true });',
          '  void fid; void n; void json;',
          '}',
          'void checkUnified;',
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

  it('[#8] supports --no-extended-checks to override caliper.config.json extendedChecks: true', async () => {
    const overridden = await parseCliScanArgs(
      'scan',
      ['--no-extended-checks', 'http://127.0.0.1:4173'],
      { extendedChecks: true },
    );
    expect(overridden.webOptions.extendedChecks).toBe(false);
    expect(overridden.explicitWebOnly083FlagsUsed).toBe(true);

    // Preserves config true when CLI omits flag
    const inherited = await parseCliScanArgs('scan', ['http://127.0.0.1:4173'], {
      extendedChecks: true,
    });
    expect(inherited.webOptions.extendedChecks).toBe(true);

    // Conflicting CLI flags throw RangeError
    await expect(
      parseCliScanArgs('scan', ['--extended-checks', '--no-extended-checks', 'http://127.0.0.1'], {}),
    ).rejects.toThrow(/Conflicting flags/);
  });

  it('[#9] actively rejects unimplemented unknown options across SDK, schema, and privileged options in MCP', async () => {
    for (const key of UNSUPPORTED_DEFERRED_OPTIONS_084) {
      const value = true;

      // scanUrls rejects immediately before launching Chromium
      await expect(
        scanUrls({
          urls: ['http://127.0.0.1:4173'],
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      // analyzeOpenPage rejects immediately
      await expect(
        analyzeOpenPage(
          {} as never,
          { id: '13inch', label: '13inch', width: 1280, height: 800 },
          { [key]: value } as never,
        ),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      // runDevAndScan rejects before spawning dev server
      await expect(
        runDevAndScan({
          command: 'echo noop',
          port: 4173,
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).rejects.toThrow(new RegExp(`Unsupported option "${key}"`));

      // analyzeAtomsAndOptical rejects on top-level and analyzerOptions
      expect(() =>
        analyzeAtomsAndOptical({
          atoms: [],
          viewport: { width: 1280, height: 800 },
          ...({ [key]: value } as Record<string, unknown>),
        }),
      ).toThrow(new RegExp(`Unsupported option "${key}"`));

      // parseScanRequest rejects
      expect(() =>
        parseScanRequest({ [key]: value } as never),
      ).toThrow(new RegExp(`Unsupported option "${key}"`));
    }

    // MCP layout_probe_scan MUST reject privileged keys (cdpUrl, storageState, consentMode) with -32602
    for (const [badKey, badVal] of [
      ['cdpUrl', 'http://127.0.0.1:9222'],
      ['storageState', '/tmp/state.json'],
      ['consentMode', 'dismiss'],
    ] as const) {
      const mcpRes = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: {
          name: 'layout_probe_scan',
          arguments: { urls: ['http://127.0.0.1:4173'], [badKey]: badVal },
        },
      });
      expect(mcpRes?.error).toBeDefined();
      expect((mcpRes?.error as { code: number }).code).toBe(-32602);
    }
  });

  it('[#10] populates complete bilingual label & remediation for all 46 rules in EXTENDED_RULE_CATALOG', () => {
    expect(FINDING_RULES).toHaveLength(42);
    expect(Object.keys(RULE_CATALOG)).toHaveLength(42);
    expect(EXTENDED_FINDING_RULES).toHaveLength(46);
    expect(Object.keys(EXTENDED_RULE_CATALOG)).toHaveLength(46);

    for (const rule of EXTENDED_FINDING_RULES) {
      const desc = EXTENDED_RULE_CATALOG[rule];
      expect(desc, `missing descriptor for ${rule}`).toBeDefined();
      expect(desc.label.en.trim().length, `${rule} label.en`).toBeGreaterThan(2);
      expect(desc.label.zh.trim().length, `${rule} label.zh`).toBeGreaterThan(2);
      expect(desc.remediation.en.trim().length, `${rule} remediation.en`).toBeGreaterThan(10);
      expect(desc.remediation.zh.trim().length, `${rule} remediation.zh`).toBeGreaterThan(6);
      expect(CJK_RE.test(desc.label.zh), `${rule} label.zh must be Chinese`).toBe(true);
      expect(CJK_RE.test(desc.remediation.zh), `${rule} remediation.zh must be Chinese`).toBe(true);
      expect(CJK_RE.test(desc.label.en), `${rule} label.en must not leak Chinese`).toBe(false);
      expect(CJK_RE.test(desc.remediation.en), `${rule} remediation.en must not leak Chinese`).toBe(
        false,
      );
    }
  });
});
