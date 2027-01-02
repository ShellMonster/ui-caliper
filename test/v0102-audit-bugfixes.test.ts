import { describe, expect, it } from 'vitest';
import {
  extractMacOSAtoms,
  MACOS_CAPTURE_SCHEMA_VERSION,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
} from '../src/adapters/macos/index.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, type PixelImage } from '../src/core/png-codec.js';
import { analyzeTypographyRules } from '../src/core/rules/typography/run.js';
import {
  buildTypographyPeerKey,
  classifyTextScript,
  encodeTypographyScopeKey,
  isCompleteTypographyCoverage,
  validateTypographyCoverageShape,
} from '../src/core/typography-roles.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { UI_CALIPER_VERSION } from '../src/core/version.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

const box = (x: number, y: number, w: number, h: number) => makeBoxRect(x, y, x + w, y + h);

function makeBaseAtoms(): VisualAtom[] {
  return Array.from({ length: 8 }, (_, i) => ({
    id: `base-btn-${i}`,
    kind: 'control' as const,
    subKind: 'button' as const,
    tag: 'button',
    label: `Nav ${i}`,
    text: `Nav ${i}`,
    selector: `#base-btn-${i}`,
    regionId: 'nav',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: box(20 + i * 140, 700, 100, 40),
  }));
}

function makeSample(
  overrides: Partial<TypographySample> & { readonly sampleId: string; readonly fontSize: number },
): TypographySample {
  const label = overrides.label ?? `Item ${overrides.sampleId}`;
  return {
    source: 'css-computed',
    unit: 'px',
    rect: box(20, 20, 240, 32),
    selector: `#${overrides.sampleId}`,
    label,
    regionId: 'r',
    groupContainerId: 'card',
    role: 'section-heading',
    script: classifyTextScript(label),
    lineCount: 1,
    ...overrides,
  };
}

function makeComparableView(
  analysis: ReturnType<typeof analyzeAtomsAndOptical>,
  probeVerdicts: readonly ProbeVerdict[],
): ScanView {
  return {
    url: 'https://example.test/audit', title: 'Audit', platform: 'web', unit: 'px', scaleFactor: 1,
    viewport: { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
    analysis, probeVerdicts, scannedAt: '2027-01-02T00:00:00.000Z',
    provenance: {
      reportSchemaVersion: 2, detectorVersion: UI_CALIPER_VERSION, configurationKey: 'cfg:audit',
      planKey: 'plan:audit', planned: 1, ordinal: 0, complete: true, urlFingerprint: 'fp:audit', sessionFingerprint: 'sess:audit',
      key: {
        ordinal: 0, requested: 'https://example.test/audit', effective: 'https://example.test/audit',
        platform: 'web', profile: 'desktop', width: 1280, height: 800, scheme: 'light',
        motion: 'no-preference', step: 0, fold: 0, scrollX: 0, scrollY: 0, layerPath: ['base'],
      },
    },
  };
}

function makeMacNode(
  id: string,
  role: string,
  roleCategory: MacOSAXRoleCategory,
  rect: ReturnType<typeof box>,
  extra: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  return {
    id, parentId: 'ax-root', depth: 1, role, subrole: null, roleCategory,
    title: null, label: null, identifier: id, value: null, valueRedacted: false,
    enabled: true, focused: false, selected: null,
    frameGlobalPt: rect, frameLocalPt: rect, clippedLocalPt: rect,
    isClippedByWindow: false, inTitlebar: false, inToolbar: false, inNavigation: false,
    children: [], ...extra,
  };
}

function wrapMacResponse(children: readonly MacOSAXNodeSnapshot[]): MacOSCaptureResponse {
  const winRect = box(0, 0, 800, 600);
  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION, platform: 'macos', unit: 'pt', status: 'ok',
    capturedAt: '2027-01-02T00:00:00.000Z',
    permissions: { accessibility: true, screenRecording: true },
    request: {
      pid: 100, bundleId: 'com.test.audit', windowId: 1, windowTitle: 'Audit Window',
      geometryOnly: false, screenshotOutPath: null, maxDepth: 24, maxNodes: 2000, timeoutMs: 5000, redactInputValues: true,
    },
    display: null, displays: [],
    window: {
      windowId: 1, pid: 100, bundleId: 'com.test.audit', appName: 'AuditApp', title: 'Audit Window',
      role: 'AXWindow', subrole: 'AXStandardWindow', isMain: true, isFocused: true,
      frameGlobalPt: winRect, frameLocalPt: winRect, visibleFrameGlobalPt: winRect, visibleFrameLocalPt: winRect,
      isClippedByDisplay: false, contentRectLocalPt: winRect, titlebarHeightPt: 0, toolbarHeightPt: 0,
      coordinateSpace: { globalOriginPt: { x: 0, y: 0 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 1 },
    },
    screenshot: {
      status: 'captured', format: 'png', filePath: null, scaleFactor: 1,
      logicalSizePt: { width: 800, height: 600 }, physicalSizePx: { width: 800, height: 600 },
      contentRectLocalPt: winRect, failureReason: null,
    },
    root: makeMacNode('ax-root', 'AXWindow', 'window', winRect, { parentId: null, depth: 0, title: 'Audit Window', children }),
    stats: {
      nodesVisited: 10, nodesEmitted: 10, prunedHiddenCount: 0, prunedOffscreenCount: 0,
      prunedDepthCount: 0, prunedNodeCapCount: 0, redactedValueCount: 0, maxDepthReached: 4,
      truncated: false, truncationReason: null, elapsedMs: 1,
    },
    warnings: [], error: null,
  };
}

function renderWeakInkButtonImage(btnX: number, btnY: number, btnW: number, btnH: number): PixelImage {
  // Window rgb(245,245,245), button surface rgb(200,200,200), weak ink rgb(190,190,190) -> 1.11:1
  const img = createPixelImage(800, 600, [245, 245, 245, 255]);
  const fill = (x: number, y: number, w: number, h: number, rgba: readonly [number, number, number, number]) => {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) {
        const idx = (py * img.width + px) * 4;
        img.data[idx] = rgba[0];
        img.data[idx + 1] = rgba[1];
        img.data[idx + 2] = rgba[2];
        img.data[idx + 3] = rgba[3];
      }
    }
  };
  fill(btnX, btnY, btnW, btnH, [200, 200, 200, 255]);
  fill(btnX + 7, btnY + 9, 16, 12, [190, 190, 190, 255]);
  return img;
}

describe('v0.10.2 audit bugfixes (5 real production bugs)', () => {
  describe('Bug #1 (P0): pipe-delimiter cross-scope key collisions in typography & diff', () => {
    it('isolates ("r","menu","x|card") vs ("r","menu|x","card") across heading-inversion, peer-drift, and delimiter renames', () => {
      const scopeA = { regionId: 'r', fixedOverlayGroupId: 'menu', groupContainerId: 'x|card' };
      const scopeB = { regionId: 'r', fixedOverlayGroupId: 'menu|x', groupContainerId: 'card' };
      expect(encodeTypographyScopeKey(scopeA)).not.toBe(encodeTypographyScopeKey(scopeB));

      const h2 = makeSample({ sampleId: 'h2-a', headingLevel: 2, fontSize: 16, rect: box(20, 20, 220, 24), ...scopeA, label: 'Section Alpha Overview' });
      const h3Other = makeSample({ sampleId: 'h3-b', headingLevel: 3, fontSize: 24, rect: box(20, 56, 220, 30), ...scopeB, label: 'Other Scope Heading' });
      const headingRes = analyzeTypographyRules({ retainedAtoms: [], typographySamples: [h2, h3Other], platform: 'web', unit: 'px', lang: 'en' });
      expect(headingRes.findings.filter((f) => f.rule === 'heading-size-inversion')).toEqual([]);

      // Control: same exact ("r", "menu", "x|card") scope detects inversion with exact subject/anchor/delta
      const h3Same = { ...h3Other, sampleId: 'h3-a', selector: '#h3-a', ...scopeA };
      const sameHeading = analyzeTypographyRules({ retainedAtoms: [], typographySamples: [h2, h3Same], platform: 'web', unit: 'px', lang: 'en' });
      const inv = sameHeading.findings.filter((f) => f.rule === 'heading-size-inversion');
      expect(inv).toHaveLength(1);
      expect({ rule: inv[0]!.rule, subject: inv[0]!.subject.selector, anchor: inv[0]!.anchor.selector, deltaPx: inv[0]!.deltaPx }).toEqual({
        rule: 'heading-size-inversion',
        subject: '#h2-a',
        anchor: '#h3-a',
        deltaPx: -8,
      });

      // Peer drift + delimiter bijection invariance (|, :, \0)
      const btnA = makeSample({ sampleId: 'btn-a', role: 'button-solid', hasDistinctSurface: true, fontSize: 14, ...scopeA, label: 'Save' });
      const btnB = makeSample({ sampleId: 'btn-b', role: 'button-solid', hasDistinctSurface: true, fontSize: 16, ...scopeB, label: 'Cancel' });
      expect(buildTypographyPeerKey(btnA)).not.toBe(buildTypographyPeerKey(btnB));
      expect(buildTypographyPeerKey({ ...btnA, fixedOverlayGroupId: 'a\0b', groupContainerId: 'c:h2|solid' }))
        .not.toBe(buildTypographyPeerKey({ ...btnA, fixedOverlayGroupId: 'a', groupContainerId: 'b\0c:h2|solid' }));

      const peerCross = analyzeTypographyRules({ retainedAtoms: [], typographySamples: [btnA, btnB], platform: 'web', unit: 'px', lang: 'en' });
      expect(peerCross.findings.filter((f) => f.rule === 'peer-font-size-drift')).toEqual([]);

      // Bijection renaming of IDs containing |, :, \0 preserves exact finding output
      const renamedScope = { regionId: 'r:1\0x', fixedOverlayGroupId: 'ov|a:b', groupContainerId: 'g|c\0d' };
      const renamedRes = analyzeTypographyRules({
        retainedAtoms: [],
        typographySamples: [{ ...h2, ...renamedScope }, { ...h3Same, ...renamedScope }],
        platform: 'web',
        unit: 'px',
        lang: 'en',
      });
      expect(renamedRes.findings.map((f) => ({ rule: f.rule, subject: f.subject.selector, anchor: f.anchor.selector, deltaPx: f.deltaPx }))).toEqual([
        { rule: 'heading-size-inversion', subject: '#h2-a', anchor: '#h3-a', deltaPx: -8 },
      ]);
    });

    it('prevents false resolved in diffScanFindings when a target moves from ("r","menu","x|card") to ("r","menu|x","card")', () => {
      const scopeA = { regionId: 'r', fixedOverlayGroupId: 'menu', groupContainerId: 'x|card' };
      const scopeB = { regionId: 'r', fixedOverlayGroupId: 'menu|x', groupContainerId: 'card' };

      const baseAtoms = makeBaseAtoms();
      const beforeVerdicts: ProbeVerdict[] = [];
      const h2Before = makeSample({ sampleId: 'h2-main', headingLevel: 2, fontSize: 16, rect: box(20, 20, 220, 24), ...scopeA, label: 'Order Summary Section' });
      const h3Before = makeSample({ sampleId: 'h3-sub', headingLevel: 3, fontSize: 24, rect: box(20, 56, 220, 30), ...scopeA, label: 'Line Items Detail' });
      const beforeAnalysis = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [h2Before, h3Before],
        probeVerdictsOut: beforeVerdicts,
      });
      expect(beforeAnalysis.coverage?.extractionConfidence).toBe('normal');
      expect(beforeAnalysis.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(1);

      const movedVerdicts: ProbeVerdict[] = [];
      const movedAnalysis = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [
          h2Before,
          makeSample({ sampleId: 'h3-clean-a', headingLevel: 3, fontSize: 14, rect: box(20, 56, 220, 22), ...scopeA, label: 'Small Subhead' }),
          makeSample({ sampleId: 'h2-big-b', headingLevel: 2, fontSize: 28, rect: box(400, 20, 220, 34), ...scopeB, label: 'Other Card Main Heading' }),
          { ...h3Before, rect: box(400, 64, 220, 30), ...scopeB },
        ],
        probeVerdictsOut: movedVerdicts,
      });
      const movedDiff = diffScanFindings([makeComparableView(beforeAnalysis, beforeVerdicts)], [makeComparableView(movedAnalysis, movedVerdicts)], { sameConfiguration: true });
      expect(movedDiff.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('unverified');

      // Control: genuine in-place fix in scopeA resolves cleanly
      const fixedVerdicts: ProbeVerdict[] = [];
      const fixedAnalysis = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [{ ...h2Before, fontSize: 28 }, h3Before],
        probeVerdictsOut: fixedVerdicts,
      });
      const fixedDiff = diffScanFindings([makeComparableView(beforeAnalysis, beforeVerdicts)], [makeComparableView(fixedAnalysis, fixedVerdicts)], { sameConfiguration: true });
      expect(fixedDiff.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('resolved');

      // Peer-drift cross-card move between colliding scopes must also stay unverified (while in-place fix resolves)
      const peerBeforeVerdicts: ProbeVerdict[] = [];
      const p1 = makeSample({ sampleId: 'p1', role: 'button-solid', hasDistinctSurface: true, fontSize: 14, ...scopeA, label: 'Apply' });
      const p2 = makeSample({ sampleId: 'p2', role: 'button-solid', hasDistinctSurface: true, fontSize: 14, ...scopeA, label: 'Reset' });
      const p3 = makeSample({ sampleId: 'p3', role: 'button-solid', hasDistinctSurface: true, fontSize: 16, ...scopeA, label: 'Export' });
      const peerBefore = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [p1, p2, p3],
        probeVerdictsOut: peerBeforeVerdicts,
      });
      expect(peerBefore.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(1);

      const peerMovedVerdicts: ProbeVerdict[] = [];
      const peerMoved = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [
          p1,
          p2,
          { ...p3, ...scopeB },
          makeSample({ sampleId: 'p4', role: 'button-solid', hasDistinctSurface: true, fontSize: 16, ...scopeB, label: 'Share' }),
        ],
        probeVerdictsOut: peerMovedVerdicts,
      });
      const peerMovedDiff = diffScanFindings([makeComparableView(peerBefore, peerBeforeVerdicts)], [makeComparableView(peerMoved, peerMovedVerdicts)], { sameConfiguration: true });
      expect(peerMovedDiff.find((c) => c.before?.rule === 'peer-font-size-drift')?.status).toBe('unverified');

      const peerFixedVerdicts: ProbeVerdict[] = [];
      const peerFixed = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [p1, p2, { ...p3, fontSize: 14 }],
        probeVerdictsOut: peerFixedVerdicts,
      });
      const peerFixedDiff = diffScanFindings([makeComparableView(peerBefore, peerBeforeVerdicts)], [makeComparableView(peerFixed, peerFixedVerdicts)], { sameConfiguration: true });
      expect(peerFixedDiff.find((c) => c.before?.rule === 'peer-font-size-drift')?.status).toBe('resolved');
    });
  });

  describe('Bug #2 (P1): heading-inversion deterministic ordering on identical-rect candidates', () => {
    it('produces identical anchor and deltaPx across all 6 input permutations of identical-rect h3 candidates', () => {
      const h2 = makeSample({ sampleId: 'h2', headingLevel: 2, fontSize: 16, rect: box(20, 20, 240, 24), label: 'Primary Heading Title' });
      const h3a = makeSample({ sampleId: 'a', headingLevel: 3, fontSize: 22, rect: box(20, 56, 240, 30), label: 'Subheading A' });
      const h3b = makeSample({ sampleId: 'b', headingLevel: 3, fontSize: 25, rect: box(20, 56, 240, 30), label: 'Subheading B' });
      const perms = [
        [h2, h3a, h3b],
        [h2, h3b, h3a],
        [h3a, h2, h3b],
        [h3b, h2, h3a],
        [h3a, h3b, h2],
        [h3b, h3a, h2],
      ] as const;

      const signatures = perms.map((samples) => {
        const res = analyzeTypographyRules({ retainedAtoms: [], typographySamples: samples, platform: 'web', unit: 'px', lang: 'en' });
        const inv = res.findings.filter((f) => f.rule === 'heading-size-inversion');
        expect(inv).toHaveLength(1);
        return { rule: inv[0]!.rule, subject: inv[0]!.subject.id, anchor: inv[0]!.anchor.id, deltaPx: inv[0]!.deltaPx };
      });
      const expected = { rule: 'heading-size-inversion', subject: 'h2', anchor: 'a', deltaPx: -6 };
      for (const sig of signatures) expect(sig).toEqual(expected);
    });
  });

  describe('Bug #3 (P1): strict own data descriptors on typographySamples & dense rolesCovered', () => {
    it('rejects getters on fontSize, rect.top, and array index 1 (plus sparse arrays) with zero getter hits', () => {
      const h2 = makeSample({ sampleId: 'h2', headingLevel: 2, fontSize: 16, rect: box(20, 20, 240, 24), label: 'Heading Two' });
      const h3Base = makeSample({ sampleId: 'h3', headingLevel: 3, fontSize: 24, rect: box(20, 56, 240, 30), label: 'Heading Three' });

      let fontSizeHits = 0;
      const h3FontGetter = { ...h3Base };
      Object.defineProperty(h3FontGetter, 'fontSize', {
        enumerable: true,
        configurable: true,
        get() { fontSizeHits += 1; return 24; },
      });
      expect(() => analyzeTypographyRules({ retainedAtoms: [], typographySamples: [h2, h3FontGetter], platform: 'web', unit: 'px', lang: 'en' })).toThrow(TypeError);
      expect(() => analyzeAtomsAndOptical({ atoms: [], viewport: { width: 1280, height: 800 }, platform: 'web', unit: 'px', typographySamples: [h2, h3FontGetter] })).toThrow(TypeError);
      expect(fontSizeHits).toBe(0);

      let rectTopHits = 0;
      const rectWithGetter = { ...box(20, 56, 240, 30) };
      Object.defineProperty(rectWithGetter, 'top', {
        enumerable: true,
        configurable: true,
        get() { rectTopHits += 1; return 56; },
      });
      expect(() =>
        analyzeAtomsAndOptical({ atoms: [], viewport: { width: 1280, height: 800 }, platform: 'web', unit: 'px', typographySamples: [h2, { ...h3Base, rect: rectWithGetter }] }),
      ).toThrow(TypeError);
      expect(rectTopHits).toBe(0);

      let indexHits = 0;
      const arrWithGetter: TypographySample[] = [h2];
      Object.defineProperty(arrWithGetter, '1', {
        enumerable: true,
        configurable: true,
        get() { indexHits += 1; return h3Base; },
      });
      expect(() => analyzeTypographyRules({ retainedAtoms: [], typographySamples: arrWithGetter, platform: 'web', unit: 'px', lang: 'en' })).toThrow(TypeError);
      expect(() => analyzeAtomsAndOptical({ atoms: [], viewport: { width: 1280, height: 800 }, platform: 'web', unit: 'px', typographySamples: arrWithGetter })).toThrow(TypeError);
      expect(indexHits).toBe(0);

      const sparseSamples = new Array<TypographySample>(2);
      sparseSamples[0] = h2;
      expect(() => analyzeTypographyRules({ retainedAtoms: [], typographySamples: sparseSamples, platform: 'web', unit: 'px', lang: 'en' })).toThrow(TypeError);
    });

    it('rejects sparse rolesCovered (new Array(1)) and getter-backed rolesCovered so diff stays unverified', () => {
      const sparseCoverage = {
        state: 'measured' as const,
        samplesCollected: 1,
        samplesRetained: 1,
        truncated: false,
        rolesCovered: new Array<string>(1),
      };
      expect(validateTypographyCoverageShape(sparseCoverage)).not.toBeNull();
      expect(isCompleteTypographyCoverage(sparseCoverage)).toBe(false);

      let roleGetterHits = 0;
      const getterRoles: string[] = [];
      Object.defineProperty(getterRoles, '0', {
        enumerable: true,
        configurable: true,
        get() { roleGetterHits += 1; return 'section-heading'; },
      });
      expect(validateTypographyCoverageShape({ ...sparseCoverage, rolesCovered: getterRoles })).not.toBeNull();
      expect(isCompleteTypographyCoverage({ ...sparseCoverage, rolesCovered: getterRoles })).toBe(false);
      expect(roleGetterHits).toBe(0);

      const baseAtoms = makeBaseAtoms();
      const beforeVerdicts: ProbeVerdict[] = [];
      const h2 = makeSample({ sampleId: 'h2-sp', headingLevel: 2, fontSize: 16, rect: box(20, 20, 220, 24), label: 'Main Heading' });
      const h3 = makeSample({ sampleId: 'h3-sp', headingLevel: 3, fontSize: 24, rect: box(20, 56, 220, 30), label: 'Sub Heading' });
      const beforeAnalysis = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [h2, h3],
        probeVerdictsOut: beforeVerdicts,
      });
      const afterVerdicts: ProbeVerdict[] = [];
      const afterAnalysis = analyzeAtomsAndOptical({
        atoms: baseAtoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
        typographySamples: [{ ...h2, fontSize: 28 }, h3],
        probeVerdictsOut: afterVerdicts,
      });
      // Control: untampered dense rolesCovered resolves
      const okChanges = diffScanFindings([makeComparableView(beforeAnalysis, beforeVerdicts)], [makeComparableView(afterAnalysis, afterVerdicts)], { sameConfiguration: true });
      expect(okChanges.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('resolved');

      const tamperedAfter = {
        ...afterAnalysis,
        coverage: {
          ...afterAnalysis.coverage!,
          typography: { ...afterAnalysis.coverage!.typography!, rolesCovered: new Array(1) as unknown as readonly TypographySample['role'][] },
        },
      };
      const changes = diffScanFindings([makeComparableView(beforeAnalysis, beforeVerdicts)], [makeComparableView(tamperedAfter, afterVerdicts)], { sameConfiguration: true });
      expect(changes.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('unverified');
    });
  });

  describe('Bug #4 (P1): macOS nameless icon+text button weak ink (1.11:1) parity & 4 negative controls', () => {
    it('detects 1.11:1 weak ink on nameless AXButton with AXImage + visible AXStaticText identically to titled parent', () => {
      const btnRect = box(40, 40, 30, 30);
      const img = renderWeakInkButtonImage(40, 40, 30, 30);

      const namelessBtn = makeMacNode('ax-btn-nameless', 'AXButton', 'button', btnRect, {
        title: null,
        label: null,
        children: [
          makeMacNode('ax-img', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-btn-nameless', depth: 2 }),
          makeMacNode('ax-txt', 'AXStaticText', 'text', box(54, 48, 12, 14), { parentId: 'ax-btn-nameless', depth: 2, title: 'Go' }),
        ],
      });
      const titledBtn = makeMacNode('ax-btn-titled', 'AXButton', 'button', btnRect, {
        title: 'Go',
        label: null,
        children: [
          makeMacNode('ax-img-t', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-btn-titled', depth: 2 }),
          makeMacNode('ax-txt-t', 'AXStaticText', 'text', box(54, 48, 12, 14), { parentId: 'ax-btn-titled', depth: 2, title: 'Go' }),
        ],
      });

      const extNameless = extractMacOSAtoms(wrapMacResponse([namelessBtn]));
      const extTitled = extractMacOSAtoms(wrapMacResponse([titledBtn]));
      const nlAtom = extNameless.atoms.find((a) => a.id === 'macos-ax-btn-nameless')!;
      const tlAtom = extTitled.atoms.find((a) => a.id === 'macos-ax-btn-titled')!;
      expect(nlAtom.text).toBe('Go');
      expect(tlAtom.text).toBe('Go');
      expect(nlAtom.controlTag).toBe('button');
      expect(nlAtom.isGraphicControl).toBeUndefined();

      const anNameless = analyzeAtomsAndOptical({ atoms: extNameless.atoms, viewport: { width: 800, height: 600 }, platform: 'macos', unit: 'pt', scaleFactor: 1, decodedScreenshot: img });
      const anTitled = analyzeAtomsAndOptical({ atoms: extTitled.atoms, viewport: { width: 800, height: 600 }, platform: 'macos', unit: 'pt', scaleFactor: 1, decodedScreenshot: img });
      const nlContrast = anNameless.findings.filter((f) => f.rule === 'low-contrast-text');
      const tlContrast = anTitled.findings.filter((f) => f.rule === 'low-contrast-text');
      expect(nlContrast).toHaveLength(1);
      expect(tlContrast).toHaveLength(1);
      expect(nlContrast[0]!.subject.id).toBe('macos-ax-btn-nameless');
      expect(nlContrast[0]!.opticalMetrics?.contrastRatio).toBeCloseTo(1.11, 1);
      expect(nlContrast[0]!.opticalMetrics?.contrastRatio).toBe(tlContrast[0]!.opticalMetrics?.contrastRatio);
      expect(anNameless.coverage?.optical.insufficientEvidence).toBe(0);
    });

    it('preserves all 4 negative controls: pure icon/AXDescription, hidden text, redacted field, and truncated budget', () => {
      const btnRect = box(40, 40, 30, 30);

      // 1. Pure icon button & AXDescription-only AXStaticText
      const pureIcon = makeMacNode('ax-pure-icon', 'AXButton', 'button', btnRect, {
        title: null,
        label: 'Close',
        children: [makeMacNode('ax-pi-img', 'AXImage', 'image', box(48, 48, 14, 14), { parentId: 'ax-pure-icon', depth: 2 })],
      });
      const piAtom = extractMacOSAtoms(wrapMacResponse([pureIcon])).atoms.find((a) => a.id === 'macos-ax-pure-icon')!;
      expect(piAtom.controlTag).toBe('icon-button');
      expect(piAtom.isGraphicControl).toBe(true);
      expect(piAtom.text).toBeUndefined();

      const descOnlyChild = makeMacNode('ax-desc-child', 'AXButton', 'button', btnRect, {
        children: [
          makeMacNode('ax-dc-img', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-desc-child', depth: 2 }),
          makeMacNode('ax-dc-txt', 'AXStaticText', 'text', box(54, 48, 12, 14), { parentId: 'ax-desc-child', depth: 2, label: 'ScreenReaderOnly' }),
        ],
      });
      const dcAtom = extractMacOSAtoms(wrapMacResponse([descOnlyChild])).atoms.find((a) => a.id === 'macos-ax-desc-child')!;
      expect(dcAtom.text).toBeUndefined();
      expect(dcAtom.controlTag).toBe('icon-button');

      // 2. Hidden text: opaque-sibling occluded & off-button
      const hiddenOcc = makeMacNode('ax-hidden-occ', 'AXButton', 'button', btnRect, {
        children: [
          makeMacNode('ax-ho-txt', 'AXStaticText', 'text', box(44, 46, 20, 16), { parentId: 'ax-hidden-occ', depth: 2, title: 'Hidden' }),
          makeMacNode('ax-ho-cover', 'AXImage', 'image', btnRect, { parentId: 'ax-hidden-occ', depth: 2, isOpaque: true }),
        ],
      });
      expect(extractMacOSAtoms(wrapMacResponse([hiddenOcc])).atoms.find((a) => a.id === 'macos-ax-hidden-occ')!.text).toBeUndefined();

      const hiddenOff = makeMacNode('ax-hidden-off', 'AXButton', 'button', btnRect, {
        children: [
          makeMacNode('ax-hof-img', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-hidden-off', depth: 2 }),
          makeMacNode('ax-hof-txt', 'AXStaticText', 'text', box(400, 400, 20, 14), { parentId: 'ax-hidden-off', depth: 2, title: 'OffButton' }),
        ],
      });
      expect(extractMacOSAtoms(wrapMacResponse([hiddenOff])).atoms.find((a) => a.id === 'macos-ax-hidden-off')!.text).toBeUndefined();

      // 3. Redacted editable field / redacted text inside button
      const redactedBtn = makeMacNode('ax-redacted-btn', 'AXButton', 'button', btnRect, {
        children: [
          makeMacNode('ax-rb-img', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-redacted-btn', depth: 2 }),
          makeMacNode('ax-rb-sec', 'AXSecureTextField', 'field', box(54, 48, 12, 14), { parentId: 'ax-redacted-btn', depth: 2, value: 'secret-pw' }),
          makeMacNode('ax-rb-txt', 'AXStaticText', 'text', box(54, 48, 12, 14), { parentId: 'ax-redacted-btn', depth: 2, title: 'otp-1234', valueRedacted: true }),
        ],
      });
      expect(extractMacOSAtoms(wrapMacResponse([redactedBtn])).atoms.find((a) => a.id === 'macos-ax-redacted-btn')!.text).toBeUndefined();

      // 4. Budget-truncated subtree (> 128 nodes before AXStaticText)
      const manyGroups = Array.from({ length: 135 }, (_, i) =>
        makeMacNode(`ax-g-${i}`, 'AXGroup', 'container', btnRect, { parentId: 'ax-trunc-btn', depth: 2 }),
      );
      const truncBtn = makeMacNode('ax-trunc-btn', 'AXButton', 'button', btnRect, {
        children: [
          makeMacNode('ax-tb-img', 'AXImage', 'image', box(44, 49, 10, 10), { parentId: 'ax-trunc-btn', depth: 2 }),
          ...manyGroups,
          makeMacNode('ax-tb-txt', 'AXStaticText', 'text', box(54, 48, 12, 14), { parentId: 'ax-trunc-btn', depth: 2, title: 'Go' }),
        ],
      });
      const truncAtom = extractMacOSAtoms(wrapMacResponse([truncBtn])).atoms.find((a) => a.id === 'macos-ax-trunc-btn')!;
      expect(truncAtom.text).toBeUndefined();
      expect(truncAtom.isGraphicControl).toBeUndefined();
    });
  });

  describe('Bug #5 (P1): macOS AXSheet / AXPopover overlay cross-layer element-overlap isolation', () => {
    it('isolates AXSheet and AXPopover controls from base window while still detecting intra-overlay overlaps', () => {
      for (const overlayRole of ['AXSheet', 'AXPopover'] as const) {
        const baseBtn = makeMacNode('ax-base-btn', 'AXButton', 'button', box(120, 120, 140, 40), { title: 'Base Action' });
        const ovOk = makeMacNode('ax-ov-ok', 'AXButton', 'button', box(120, 120, 140, 40), { parentId: 'ax-overlay', depth: 2, title: 'Overlay Confirm' });
        const ovCancel = makeMacNode('ax-ov-cancel', 'AXButton', 'button', box(280, 120, 140, 40), { parentId: 'ax-overlay', depth: 2, title: 'Overlay Cancel' });
        const overlay = makeMacNode('ax-overlay', overlayRole, 'overlay', box(100, 100, 340, 120), { children: [ovOk, ovCancel] });

        const cleanExt = extractMacOSAtoms(wrapMacResponse([baseBtn, overlay]));
        const baseAtom = cleanExt.atoms.find((a) => a.id === 'macos-ax-base-btn')!;
        const ovOkAtom = cleanExt.atoms.find((a) => a.id === 'macos-ax-ov-ok')!;
        const ovCancelAtom = cleanExt.atoms.find((a) => a.id === 'macos-ax-ov-cancel')!;
        expect(baseAtom.fixedOverlayGroupId).toBeUndefined();
        expect(ovOkAtom.fixedOverlayGroupId).toBe('macos-overlay-ax-overlay');
        expect(ovCancelAtom.fixedOverlayGroupId).toBe('macos-overlay-ax-overlay');

        const cleanAnalysis = analyzeAtomsAndOptical({ atoms: cleanExt.atoms, viewport: { width: 800, height: 600 }, platform: 'macos', unit: 'pt', checkPillOptical: false });
        expect(cleanAnalysis.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

        const intraCancel = makeMacNode('ax-ov-cancel', 'AXButton', 'button', box(248, 120, 140, 40), { parentId: 'ax-overlay', depth: 2, title: 'Overlay Cancel' });
        const intraOverlay = makeMacNode('ax-overlay', overlayRole, 'overlay', box(100, 100, 340, 120), { children: [ovOk, intraCancel] });
        const intraExt = extractMacOSAtoms(wrapMacResponse([baseBtn, intraOverlay]));
        const intraAnalysis = analyzeAtomsAndOptical({ atoms: intraExt.atoms, viewport: { width: 800, height: 600 }, platform: 'macos', unit: 'pt', checkPillOptical: false });
        const overlaps = intraAnalysis.findings.filter((f) => f.rule === 'element-overlap');
        expect(overlaps).toHaveLength(1);
        expect([overlaps[0]!.subject.id, overlaps[0]!.anchor.id].sort()).toEqual(['macos-ax-ov-cancel', 'macos-ax-ov-ok']);
        expect(overlaps[0]!.deltaPx).toBe(12);
      }
    });
  });
});
