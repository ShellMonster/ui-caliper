import { describe, expect, it } from 'vitest';
import {
  ADDED_FINDING_RULES_083,
  EXTENDED_FINDING_RULES,
  EXTENDED_RULE_CATALOG,
  FINDING_RULES,
  RULE_CATALOG,
  analyzeAtomsAndOptical,
  buildHtmlReport,
  createPixelImage,
  diffScanFindings,
  handleMcpJsonRpc,
  type BoxRect,
  type ProbeVerdict,
  type ScanView,
  type VisualAtom,
  type Witness,
} from '../src/index.js';
import type { ExtractedPageContext } from '../src/core/types/observation.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { computePixelDemand, needsCleanPixelCapture } from '../src/adapters/web/scan/images.js';
import { parseConfigFile, parseScanRequest } from '../src/interfaces/request-schema.js';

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

function makeAtom(id: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: box(20, 20, 100, 36),
    ...overrides,
  };
}

function makeMinimalStats() {
  return {
    domNodesVisited: 5,
    prunedSubtrees: 0,
    tableRowsSampled: 0,
    virtualItemsSampled: 0,
    extractTimeMs: 1.2,
    budgetReached: false,
    stopReason: 'complete' as const,
    candidatesSampled: 0,
    probedOpticalAtomIds: [] as string[],
    supplementalNodesVisited: 0,
    supplementalBudgetReached: false,
    signalNodesIndexed: 2,
    textNodesScanned: 0,
    clipScanned: 0,
  };
}

function makeMinimalCoreCapture(overrides: Record<string, unknown> = {}) {
  return {
    frameId: 'frame:0',
    viewport: { width: 1280, height: 800 },
    atoms: [],
    stats: makeMinimalStats(),
    ...overrides,
  };
}

function makeMinimalExtendedPayload(overrides: Record<string, unknown> = {}) {
  return {
    ...makeMinimalCoreCapture(),
    scopes: [
      {
        id: 'doc:0',
        kind: 'document',
        compareGroup: 'doc:0',
        transform: [1, 0, 0, 1, 0, 0],
        clip: box(0, 0, 1280, 800),
      },
    ],
    witnesses: [],
    coverage: {
      buttonCorners: [],
      recallFacts: [],
      modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
      frameSkips: [],
    },
    budgets: {
      coverCandidates: 0,
      coverRays: 0,
      tokenRangeProbes: 0,
      truncated: false,
      truncatedChannels: [],
    },
    ...overrides,
  };
}

describe('Step C1 — Extended Rule Catalog, Wire v2, PixelDemand, Dedup & Diff', () => {
  it('keeps legacy FINDING_RULES / RULE_CATALOG frozen at 42 while deriving 46-rule EXTENDED catalog', () => {
    expect(FINDING_RULES).toHaveLength(42);
    expect(Object.keys(RULE_CATALOG)).toHaveLength(42);
    expect(ADDED_FINDING_RULES_083).toEqual([
      'sibling-text-occluded',
      'empty-chart-canvas',
      'token-mid-break',
      'sticky-column-mid-clip',
    ]);
    expect(EXTENDED_FINDING_RULES).toHaveLength(46);
    expect(Object.keys(EXTENDED_RULE_CATALOG)).toHaveLength(46);

    for (const rule of FINDING_RULES) {
      expect(EXTENDED_RULE_CATALOG[rule].introducedIn).toBe('0.8.1');
    }
    for (const rule of ADDED_FINDING_RULES_083) {
      const desc = EXTENDED_RULE_CATALOG[rule];
      expect(desc.introducedIn).toBe('0.8.3');
      expect(desc.applicablePlatforms).toEqual(['web']);
      expect(desc.label?.zh).toBeTruthy();
      expect(desc.label?.en).toBeTruthy();
      expect(desc.remediation?.zh).toBeTruthy();
      expect(desc.remediation?.en).toBeTruthy();
    }
    expect(EXTENDED_RULE_CATALOG['empty-chart-canvas'].deltaKind).toBe('ratio');
    expect(EXTENDED_RULE_CATALOG['sibling-text-occluded'].spacingMeasuredUnitKind).toBe('area-unit');
  });

  it('strictly decodes unified flat DomExtractResult (core + extended) and rejects unknown keys, legacy wireVersion, and getters', () => {
    const core = makeMinimalCoreCapture();
    expect(decodeDomExtractResult(core).frameId).toBe('frame:0');
    expect(decodeDomExtractResult(JSON.stringify(core)).scopes).toBeUndefined();

    const valid = makeMinimalExtendedPayload();
    const fromObj = decodeDomExtractResult(valid);
    expect(fromObj.frameId).toBe('frame:0');
    expect(fromObj.scopes).toHaveLength(1);

    const fromJson = decodeDomExtractResult(JSON.stringify(valid));
    expect(fromJson.frameId).toBe('frame:0');

    // Legacy wireVersion / capture / facts keys MUST be rejected by closed top-level schema
    expect(() => decodeDomExtractResult(makeMinimalExtendedPayload({ wireVersion: 2 }))).toThrow(/Unknown DOM extraction field/);
    expect(() => decodeDomExtractResult(makeMinimalExtendedPayload({ capture: core }))).toThrow(/Unknown DOM extraction field/);
    expect(() => decodeDomExtractResult(makeMinimalExtendedPayload({ facts: [] }))).toThrow(/Unknown DOM extraction field/);

    // Reject unknown top-level keys, accessor getters, and invalid workspace
    expect(() => decodeDomExtractResult(makeMinimalExtendedPayload({ strayKey: 1 }))).toThrow();
    expect(() =>
      decodeDomExtractResult(
        makeMinimalExtendedPayload({
          workspace: { invalidField: true },
        }),
      ),
    ).toThrow();

    const withGetter = makeMinimalExtendedPayload();
    Object.defineProperty(withGetter, 'workspace', {
      enumerable: true,
      get() {
        throw new Error('getter invoked');
      },
    });
    expect(() => decodeDomExtractResult(withGetter)).toThrow(/Accessor property/);
  });

  it('computes PixelDemand so extended action/chart request pixels while craft alone does not', () => {
    // Craft-only / no atoms => ZERO pixel capture requested
    const craftOnly = computePixelDemand({
      atoms: [],
      checkPillOptical: true,
      extendedChecks: false,
      witnesses: [],
    });
    expect(needsCleanPixelCapture(craftOnly)).toBe(false);

    // Extended checks with borderless action witness and zero atoms => requests pixels!
    const actionWitness: Witness = {
      kind: 'action',
      frameId: 'frame:0',
      subject: { id: 'W-a1', scope: 'doc:0', container: 'main', selector: '#pay', rect: box(10, 10, 80, 24) },
      lines: [box(12, 14, 70, 16)],
      size: 14,
      weight: 400,
      wall: false,
      enabled: true,
    };
    const actionDemand = computePixelDemand({
      atoms: [],
      checkPillOptical: true,
      extendedChecks: true,
      witnesses: [actionWitness],
    });
    expect(actionDemand.pill).toBe(false);
    expect(actionDemand.action).toBe(true);
    expect(needsCleanPixelCapture(actionDemand)).toBe(true);

    // Extended checks with non-empty-state plot witness => requests pixels!
    const plotWitness: Witness = {
      kind: 'plot',
      frameId: 'frame:0',
      subject: { id: 'W-p1', scope: 'doc:0', container: 'main', selector: '#chart', rect: box(20, 20, 320, 160) },
      plot: box(20, 20, 320, 160),
      ticks: 3,
      legend: false,
      axis: 'dom',
      empty: 'no',
      exclude: [],
    };
    const chartDemand = computePixelDemand({
      atoms: [],
      checkPillOptical: true,
      extendedChecks: true,
      witnesses: [plotWitness],
    });
    expect(chartDemand.chart).toBe(true);
    expect(needsCleanPixelCapture(chartDemand)).toBe(true);

    // Explicit empty-state plot does not demand pixels; disabled optical never demands pixels
    expect(
      needsCleanPixelCapture(
        computePixelDemand({
          atoms: [],
          checkPillOptical: true,
          extendedChecks: true,
          witnesses: [{ ...plotWitness, empty: 'yes' }],
        }),
      ),
    ).toBe(false);
    expect(
      needsCleanPixelCapture(
        computePixelDemand({
          atoms: [makeAtom('b1')],
          checkPillOptical: false,
          extendedChecks: true,
          witnesses: [actionWitness, plotWitness],
        }),
      ),
    ).toBe(false);
  });

  it('deduplicates sibling-text-occluded vs element-overlap and token-mid-break vs control-unexpected-wrap without inserting culled subjects into atoms/decisions', () => {
    const tagRect = box(20, 20, 48, 20);
    const imgRect = box(10, 10, 300, 180);
    const dateBtnRect = box(20, 240, 72, 48);

    const atoms: VisualAtom[] = [
      makeAtom('tag-dup', { kind: 'heading', subKind: 'heading', tag: 'span', selector: '#tag', rect: tagRect }),
      makeAtom('img-front', { kind: 'card', subKind: 'card', tag: 'img', selector: '#thumb', rect: imgRect }),
      makeAtom('date-btn', {
        selector: '#date-btn',
        rect: dateBtnRect,
        wrappedLineCount: 2,
      }),
    ];

    const witnesses: Witness[] = [
      {
        kind: 'cover',
        frameId: 'frame:0',
        subject: { id: 'W-cover-s-1', scope: 'doc:0', container: '#card', selector: '#tag', rect: tagRect },
        front: { id: 'W-cover-f-1', scope: 'doc:0', container: '#card', selector: '#thumb', rect: imgRect },
        lines: [tagRect],
        overlap: tagRect,
        rays: 5,
        sameFront: 5,
        opaque: 'solid',
      },
      {
        kind: 'break',
        frameId: 'frame:0',
        subject: { id: 'W-break-1', scope: 'doc:0', container: '#card', selector: '#date-btn', rect: dateBtnRect },
        token: 'date',
        length: 10,
        offset: 8,
        lines: [box(24, 244, 60, 18), box(24, 266, 20, 18)],
      },
    ];

    const ctx: ExtractedPageContext = {
      key: {
        ordinal: 1,
        requested: 'http://127.0.0.1/',
        effective: 'http://127.0.0.1/',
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
      generation: 1,
      frameId: 'frame:0',
      unit: 'px',
      scaleFactor: 1,
      scopes: [
        {
          id: 'doc:0',
          kind: 'document',
          compareGroup: 'doc:0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: box(0, 0, 1280, 800),
        },
      ],
      atoms,
      targets: { state: 'not-run', reason: 'guidelines-off' },
      masks: { state: 'measured', data: [], truncated: false },
      witnesses: { state: 'measured', data: witnesses, truncated: false },
      styles: { state: 'not-run', reason: 'not-requested' },
      workspace: { state: 'not-run', reason: 'advisories-off' },
      stats: {},
    };

    const verdicts: ProbeVerdict[] = [];
    const whiteImg = createPixelImage(1280, 800, [255, 255, 255, 255]);
    const analysis = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
      lang: 'en',
      decodedScreenshot: whiteImg,
      extendedChecks: true,
      extendedContext: ctx,
      probeVerdictsOut: verdicts,
    });

    const rules = analysis.findings.map((f) => f.rule as string);
    expect(rules).toContain('sibling-text-occluded');
    expect(rules).not.toContain('element-overlap');
    expect(rules).toContain('token-mid-break');
    expect(rules).not.toContain('control-unexpected-wrap');
    // Atoms & decisions remain strictly untouched (no culled PaintRef reinserted!)
    expect(analysis.metrics.totalAtoms).toBe(atoms.length);
    expect(analysis.decisions.map((d) => d.atomId)).not.toContain('W-cover-s-1');
    expect(verdicts.some((v) => v.rule === 'sibling-text-occluded' && v.state === 'failed')).toBe(true);
  });

  it('supports diffScanFindings resolution via probeVerdicts on stable IDs and guards positional selectors', () => {
    const baseAtoms: VisualAtom[] = Array.from({ length: 6 }, (_, i) =>
      makeAtom(`nav-${i}`, { rect: box(20 + i * 110, 20, 96, 36) }),
    );
    const baseAnalysis = analyzeAtomsAndOptical({
      atoms: baseAtoms,
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
      decodedScreenshot: createPixelImage(1280, 800, [255, 255, 255, 255]),
      checkPillOptical: false,
    });

    const makeView = (selector: string, failed: boolean, configKey = '{"extendedChecks":true}'): ScanView => {
      const ref = {
        id: 'W-action-1',
        scope: 'doc:0',
        container: 'main',
        selector,
        rect: box(20, 120, 80, 24),
      };
      const finding = {
        id: 'F-1',
        rule: 'low-contrast-text' as const,
        axis: 'optical' as const,
        severity: 'error' as const,
        subject: makeAtom('W-action-1', { selector, rect: ref.rect, hasDistinctSurface: false }),
        anchor: makeAtom('W-action-1', { selector, rect: ref.rect, hasDistinctSurface: false }),
        deltaPx: -2.58,
        crossRegion: false,
        message: 'Low contrast',
        witnessId: ref.id,
        evidence: { measurement: 'pixels' as const, limitations: [] },
      };
      return {
        url: 'http://127.0.0.1/pay',
        title: 'Pay',
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
        analysis: {
          ...baseAnalysis,
          findings: failed ? [finding] : [],
          metrics: { ...baseAnalysis.metrics, findingCount: failed ? 1 : 0 },
          coverage: {
            ...baseAnalysis.coverage!,
            extractionConfidence: 'normal',
            optical: { ...baseAnalysis.coverage!.optical, executed: true, disabledReason: undefined },
          },
        },
        provenance: {
          reportSchemaVersion: 2,
          detectorVersion: '0.8.3',
          configurationKey: configKey,
          planKey: 'web:13inch:1280x800',
          planned: 1,
          ordinal: 1,
          complete: true,
          key: {
            ordinal: 1,
            requested: 'http://127.0.0.1/pay',
            effective: 'http://127.0.0.1/pay',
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
        probeVerdicts: [
          {
            subject: ref,
            rule: 'low-contrast-text',
            state: failed ? 'failed' : 'passed',
          },
        ],
        scannedAt: new Date().toISOString(),
      };
    };

    // Stable #id selector with failed -> passed verdict => resolved!
    const resolved = diffScanFindings([makeView('#pay-now', true)], [makeView('#pay-now', false)], {
      sameConfiguration: true,
    });
    expect(resolved).toHaveLength(1);
    expect(resolved[0].status).toBe('resolved');

    // Positional selector on atom-less target MUST stay unverified
    const positional = diffScanFindings(
      [makeView('a:nth-of-type(1)', true)],
      [makeView('a:nth-of-type(1)', false)],
      { sameConfiguration: true },
    );
    expect(positional).toHaveLength(1);
    expect(positional[0].status).toBe('unverified');

    // Configuration mismatch MUST stay unverified
    const mismatch = diffScanFindings(
      [makeView('#pay-now', true, '{"extendedChecks":true}')],
      [makeView('#pay-now', false, '{"extendedChecks":false}')],
      { sameConfiguration: true },
    );
    expect(mismatch[0].status).toBe('unverified');
  });

  it('validates 0.8.3/0.8.4 options strictly across request-schema and MCP (accepts craft/ai-slop on web, rejects invalid and non-web usage)', async () => {
    expect(parseScanRequest({ extendedChecks: true, advisories: 'craft', surface: 'auto' })).toMatchObject({
      extendedChecks: true,
      advisories: 'craft',
      surface: 'auto',
    });
    expect(parseScanRequest({ advisories: 'ai-slop' })).toMatchObject({
      advisories: 'ai-slop',
    });
    expect(parseConfigFile({ extendedChecks: true, advisories: 'ai-slop', surface: 'app-workspace' })).toMatchObject({
      extendedChecks: true,
      advisories: 'ai-slop',
      surface: 'app-workspace',
    });

    expect(() => parseScanRequest({ advisories: 'invalid-mode' })).toThrow(/off.*craft.*ai-slop/i);
    expect(() => parseConfigFile({ advisories: 'invalid-mode' })).toThrow(/off.*craft.*ai-slop/i);
    expect(() => parseScanRequest({ surface: 'invalid' })).toThrow(/auto.*app-workspace/i);
    expect(() => parseScanRequest({ extendedChecks: 'yes' })).toThrow(/boolean/i);

    // MCP rejects web-only keys on mobile & macOS tools, and rejects invalid advisory value on web tool
    const badMobile = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'ios', extendedChecks: true },
      },
    });
    expect((badMobile as { error?: { code: number } }).error?.code).toBe(-32602);

    const badMac = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'layout_probe_macos_scan',
        arguments: { advisories: 'craft' },
      },
    });
    expect((badMac as { error?: { code: number } }).error?.code).toBe(-32602);

    const badAdvisory = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: { urls: ['http://127.0.0.1:1/'], advisories: 'invalid-mode' },
      },
    });
    expect((badAdvisory as { error?: { code: number } }).error?.code).toBe(-32602);
  });

  it('renders bilingual zh/en HTML reports for 0.8.3 rules and L3 advisories with full XSS escaping', () => {
    const xss = '<script>alert("xss")</script>';
    const baseAnalysis = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
    });
    const view: ScanView = {
      url: `http://127.0.0.1/?q=${xss}`,
      title: `Title ${xss}`,
      platform: 'web',
      unit: 'px',
      viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
      analysis: {
        ...baseAnalysis,
        advisories: {
          version: 1,
          surface: 'app-workspace',
          state: 'measured',
          mode: 'craft',
          coverage: { eligible: 3, evaluated: 3, skipped: 0, truncated: 0 },
          ruleSkips: [],
          excludedBySpec: [],
          items: [
            {
              id: 'desktop-primary-nav-ellipsis',
              autoFix: false,
              affectsScore: false,
              affectsGate: false,
              level: 'advisory',
              action: 'design-taste-review',
              message: `Nav truncated ${xss}`,
              atomIds: [xss],
            },
          ],
        },
      },
      scannedAt: new Date().toISOString(),
    };

    const htmlZh = buildHtmlReport([view], { lang: 'zh' });
    const htmlEn = buildHtmlReport([view], { lang: 'en' });
    expect(htmlZh).toContain('L3 设计建议');
    expect(htmlEn).toContain('L3 Design Advisories');
    expect(htmlZh).not.toContain('<script>alert(');
    expect(htmlEn).not.toContain('<script>alert(');
    expect(htmlZh).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });
});
