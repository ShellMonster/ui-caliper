import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { parseIosLayersWithRelations } from '../../../src/adapters/ios/layers.js';
import {
  buildMacOSSnapshot,
  parseMacOSCaptureResponse,
} from '../../../src/adapters/macos/index.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { analyzeLayerAnchorRules } from '../../../src/core/layer-rules.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import {
  compileSceneAllPlatforms,
  rectToBoxRect,
  type SceneElement,
  type SceneSpec,
} from '../../kit/scene-dsl/index.js';

const ANDROID_DENSITY = 2.625;
const IOS_SCALE = 3;
const MACOS_SCALE = 2;

function normalizeEntityId(atom: { readonly testId?: string; readonly selector: string; readonly id: string }): string {
  const raw = atom.testId ?? atom.selector ?? atom.id;
  return raw
    .replace(/^[^/]+:id\/(?:title_)?/, '')
    .replace(/^#/, '')
    .replace(/^AX\w+#/, '')
    .replace(/^pill-/, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

/**
 * Compiles a `SceneSpec` into an offline Web wire payload and passes it through the real
 * Node-side wire decoder (`decodeDomExtractResult`) so Web participates via its real parser boundary.
 */
function parseWebOfflineWire(scene: SceneSpec): { readonly atoms: readonly VisualAtom[] } {
  const rawAtoms: Array<Record<string, unknown>> = [];
  let seq = 1;

  const visit = (
    nodes: readonly SceneElement[],
    regionId: string,
    ancestors: readonly string[],
    inNav: boolean,
  ) => {
    for (const el of nodes) {
      const nextNav = inNav || el.kind === 'nav' || el.kind === 'header' || el.kind === 'toolbar';
      const nextRegion = el.kind === 'aside' ? 'aside' : el.kind === 'nav' ? 'nav' : regionId;
      let atomId: string | undefined;

      if (
        el.kind === 'button' ||
        el.kind === 'icon-button' ||
        el.kind === 'field' ||
        el.kind === 'segmented' ||
        el.kind === 'heading' ||
        el.kind === 'card'
      ) {
        atomId = `W-${seq++}`;
        const kind =
          el.kind === 'card' ? 'card' : el.kind === 'heading' ? 'heading' : 'control';
        const subKind =
          el.kind === 'field'
            ? 'field'
            : el.kind === 'segmented'
              ? 'segmented'
              : el.kind === 'card'
                ? 'card'
                : el.kind === 'heading'
                  ? 'heading'
                  : 'button';
        rawAtoms.push({
          id: atomId,
          kind,
          subKind,
          tag: el.kind === 'field' ? 'input' : el.kind === 'heading' ? 'h2' : 'button',
          label: el.text ?? el.label ?? el.id,
          ...(el.text ? { text: el.text } : {}),
          selector: `#${el.id}`,
          testId: el.id,
          regionId: nextRegion,
          ancestorAtomIds: [...ancestors],
          rect: rectToBoxRect(el.rect),
          ...(nextNav ? { inNavContainer: true } : {}),
          ...(el.cornerDismiss ? { isCornerDismissButton: true } : {}),
          ...(el.kind === 'icon-button' ? { controlTag: 'icon-button' } : {}),
          ...(el.kind === 'card' || el.kind === 'button' || el.kind === 'field' || el.kind === 'segmented'
            ? { hasDistinctSurface: true }
            : {}),
        });
      }

      const nextAnc = atomId ? [...ancestors, atomId] : ancestors;
      if (el.children) visit(el.children, nextRegion, nextAnc, nextNav);
    }
  };

  visit(scene.elements, 'main', [], false);

  const wirePayload = {
    frameId: `web-offline-${scene.id}`,
    viewport: { width: scene.viewport.width, height: scene.viewport.height },
    atoms: rawAtoms,
    stats: {
      domNodesVisited: Math.max(20, rawAtoms.length * 3),
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      extractTimeMs: 1.0,
      budgetReached: false,
      stopReason: 'complete',
      candidatesSampled: rawAtoms.length,
      supplementalNodesVisited: 0,
      signalNodesIndexed: Math.max(rawAtoms.length, 4),
      textNodesScanned: rawAtoms.length,
      clipScanned: rawAtoms.length,
      supplementalBudgetReached: false,
      probedOpticalAtomIds: [],
    },
  };

  const decoded = decodeDomExtractResult(JSON.stringify(wirePayload));
  return { atoms: decoded.atoms };
}

interface PlatformParityRun {
  readonly platform: 'web' | 'android' | 'ios' | 'macos';
  readonly scaleFactor: number;
  readonly atoms: readonly VisualAtom[];
  readonly findings: readonly LayoutFinding[];
}

function runAllFourPlatforms(scene: SceneSpec): readonly PlatformParityRun[] {
  const compiled = compileSceneAllPlatforms(scene, { androidDensity: ANDROID_DENSITY });

  // 1. Web offline wire decoder
  const webParsed = parseWebOfflineWire(scene);
  const webAnalysis = analyzeAtomsAndOptical({
    atoms: webParsed.atoms,
    viewport: scene.viewport,
    platform: 'web',
    scaleFactor: 1,
    checkPillOptical: false,
  });

  // 2. Android UIAutomator XML (2.625x fractional density)
  const andScreenW = Math.round(scene.viewport.width * ANDROID_DENSITY);
  const andScreenH = Math.round(scene.viewport.height * ANDROID_DENSITY);
  const andParsed = parseAndroidUiAutomatorXml(compiled.androidXml, {
    density: ANDROID_DENSITY,
    screenWidthPx: andScreenW,
    screenHeightPx: andScreenH,
  });
  const andAnalysis = analyzeAtomsAndOptical({
    atoms: andParsed.atoms,
    viewport: andParsed.viewport,
    platform: 'android',
    scaleFactor: ANDROID_DENSITY,
    checkPillOptical: false,
  });

  // 3. iOS WDA JSON (3x)
  const iosParsed = parseIosAccessibilityTree(compiled.iosJson, {
    screenWidthPt: scene.viewport.width,
    screenHeightPt: scene.viewport.height,
    scaleFactor: IOS_SCALE,
  });
  const iosAnalysis = analyzeAtomsAndOptical({
    atoms: iosParsed.atoms,
    viewport: iosParsed.viewport,
    platform: 'ios',
    scaleFactor: IOS_SCALE,
    checkPillOptical: false,
  });

  // 4. macOS Protocol 1.0.0 Snapshot JSON (2x)
  const macResp = parseMacOSCaptureResponse(compiled.macosJson);
  const macSnap = buildMacOSSnapshot(macResp);
  const macAnalysis = analyzeAtomsAndOptical({
    atoms: macSnap.atoms,
    viewport: macSnap.viewport,
    platform: 'macos',
    scaleFactor: MACOS_SCALE,
    checkPillOptical: false,
  });

  return [
    { platform: 'web', scaleFactor: 1, atoms: webParsed.atoms, findings: webAnalysis.findings },
    {
      platform: 'android',
      scaleFactor: ANDROID_DENSITY,
      atoms: andParsed.atoms,
      findings: andAnalysis.findings,
    },
    { platform: 'ios', scaleFactor: IOS_SCALE, atoms: iosParsed.atoms, findings: iosAnalysis.findings },
    { platform: 'macos', scaleFactor: MACOS_SCALE, atoms: macSnap.atoms, findings: macAnalysis.findings },
  ];
}

function assertFourPlatformFindingParity(
  runs: readonly PlatformParityRun[],
  expected: {
    readonly rule: LayoutFinding['rule'];
    readonly subjectId: string;
    readonly axis: LayoutFinding['axis'];
    readonly expectedDelta: number;
  },
): void {
  const webRun = runs[0];
  const webHit = webRun.findings.find(
    (f) => f.rule === expected.rule && normalizeEntityId(f.subject) === expected.subjectId,
  );
  expect(webHit).toBeDefined();
  expect(webHit!.axis).toBe(expected.axis);
  expect(Math.abs(webHit!.deltaPx - expected.expectedDelta)).toBeLessThanOrEqual(0.5);

  for (const run of runs.slice(1)) {
    const hit = run.findings.find(
      (f) => f.rule === expected.rule && normalizeEntityId(f.subject) === expected.subjectId,
    );
    expect(hit).toBeDefined();
    expect(hit!.axis).toBe(webHit!.axis);
    expect(normalizeEntityId(hit!.subject)).toBe(normalizeEntityId(webHit!.subject));
    // Quantization bound: <= 0.5 / scaleFactor + 0.05 (allow 2-edge rounding up to 1 / scaleFactor + 0.05)
    const quantBound = 0.5 / run.scaleFactor + 0.05;
    expect(Math.abs(hit!.deltaPx - webHit!.deltaPx)).toBeLessThanOrEqual(quantBound);
  }
}

describe('Four-platform protocol parity (Web Wire / Android 2.625x XML / iOS 3x WDA JSON / macOS 2x Snapshot JSON)', () => {
  it('Scene 1: sidebar + main card grid detects isomorphic x-rail-left-drift across all 4 platforms within half-pixel quantization bound', () => {
    const scene: SceneSpec = {
      id: 'parity-sidebar-grid',
      title: 'Sidebar and Main Card Grid',
      viewport: { width: 960, height: 640 },
      scaleFactor: 2,
      elements: [
        {
          id: 'sidebar_nav',
          kind: 'nav',
          rect: { x: 0, y: 0, width: 200, height: 640 },
          children: [
            { id: 'nav_home', kind: 'button', text: 'Home', rect: { x: 16, y: 48, width: 168, height: 40 } },
            { id: 'nav_reports', kind: 'button', text: 'Reports', rect: { x: 16, y: 100, width: 168, height: 40 } },
          ],
        },
        { id: 'main_btn_1', kind: 'button', text: 'Card Action 1', rect: { x: 240, y: 60, width: 180, height: 44 } },
        { id: 'main_btn_2', kind: 'button', text: 'Card Action 2', rect: { x: 246, y: 120, width: 180, height: 44 } }, // +6 drift
        { id: 'main_btn_3', kind: 'button', text: 'Card Action 3', rect: { x: 240, y: 180, width: 180, height: 44 } },
        { id: 'main_btn_4', kind: 'button', text: 'Card Action 4', rect: { x: 240, y: 240, width: 180, height: 44 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    for (const run of runs) {
      const navHome = run.atoms.find((a) => normalizeEntityId(a) === 'nav_home');
      expect(navHome).toBeDefined();
      expect(navHome!.inNavContainer).toBe(true);
      expect(run.atoms.length).toBe(6);
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'x-rail-left-drift',
      subjectId: 'main_btn_2',
      axis: 'x',
      expectedDelta: 6,
    });
  });

  it('Scene 2: horizontal aligned form detects isomorphic field column drift across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-horizontal-form',
      title: 'Horizontal Form',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'field_name', kind: 'field', text: 'Name', rect: { x: 160, y: 80, width: 260, height: 44 } },
        { id: 'field_email', kind: 'field', text: 'Email', rect: { x: 168, y: 140, width: 260, height: 44 } }, // +8 drift
        { id: 'field_role', kind: 'field', text: 'Role', rect: { x: 160, y: 200, width: 260, height: 44 } },
        { id: 'field_team', kind: 'field', text: 'Team', rect: { x: 160, y: 260, width: 260, height: 44 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    for (const run of runs) {
      const fields = run.atoms.filter((a) => a.subKind === 'field');
      expect(fields.length).toBe(4);
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'x-rail-left-drift',
      subjectId: 'field_email',
      axis: 'x',
      expectedDelta: 8,
    });
  });

  it('Scene 3: segmented control vs dual-button footer preserves segmented role and detects isomorphic row-height-inconsistent', () => {
    const scene: SceneSpec = {
      id: 'parity-segmented-footer',
      title: 'Segmented and Footer Bar',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'seg_mode', kind: 'segmented', text: 'Day | Week', rect: { x: 40, y: 60, width: 240, height: 40 } },
        { id: 'footer_cancel', kind: 'button', text: 'Cancel', rect: { x: 40, y: 240, width: 120, height: 44 } },
        { id: 'footer_save', kind: 'button', text: 'Save', rect: { x: 180, y: 240, width: 120, height: 54 } }, // +10 height drift
        { id: 'footer_apply', kind: 'button', text: 'Apply', rect: { x: 320, y: 240, width: 120, height: 44 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    for (const run of runs) {
      const seg = run.atoms.find((a) => normalizeEntityId(a) === 'seg_mode');
      expect(seg).toBeDefined();
      expect(seg!.subKind).toBe('segmented');
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'row-height-inconsistent',
      subjectId: 'footer_save',
      axis: 'size',
      expectedDelta: 10,
    });
  });

  it('Scene 4: anchored menu overlay isolates base vs popover layers and fires identical popover-anchor-misalign across platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-popover-menu',
      title: 'Anchored Popover Menu',
      viewport: { width: 420, height: 800 },
      scaleFactor: 2,
      elements: [
        { id: 'trigger_btn', kind: 'button', text: 'Actions', rect: { x: 40, y: 120, width: 120, height: 44 } },
      ],
      layers: [
        {
          id: 'menu_layer',
          kind: 'popover',
          rect: { x: 52, y: 168, width: 200, height: 140 }, // +12 misaligned vs trigger left=40
          anchorId: 'trigger_btn',
          children: [
            { id: 'menu_edit', kind: 'button', text: 'Edit', rect: { x: 60, y: 180, width: 184, height: 44 } },
            { id: 'menu_copy', kind: 'button', text: 'Copy', rect: { x: 60, y: 232, width: 184, height: 44 } },
          ],
        },
      ],
    };

    const compiled = compileSceneAllPlatforms(scene, { androidDensity: ANDROID_DENSITY });
    const andLayers = parseAndroidLayersFromXml(compiled.androidXml, {
      density: ANDROID_DENSITY,
      screenWidthPx: Math.round(scene.viewport.width * ANDROID_DENSITY),
      screenHeightPx: Math.round(scene.viewport.height * ANDROID_DENSITY),
    });
    const iosLayers = parseIosLayersWithRelations(compiled.iosJson, {
      screenWidthPt: scene.viewport.width,
      screenHeightPt: scene.viewport.height,
    }).layers;

    expect(andLayers.length).toBe(2);
    expect(iosLayers.length).toBe(2);

    const triggerRect = rectToBoxRect({ x: 40, y: 120, width: 120, height: 44 });
    const andSurface = andLayers[1].layer.anchor?.surfaceRect;
    const iosSurface = iosLayers[1].layer.anchor?.surfaceRect;
    expect(andSurface).toBeDefined();
    expect(iosSurface).toBeDefined();

    const andAnchorFindings = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'popover',
        label: 'Menu',
        index: 1,
        anchor: {
          triggerRect,
          surfaceRect: andSurface!,
        },
      },
      scene.viewport,
    );
    const iosAnchorFindings = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'popover',
        label: 'Menu',
        index: 1,
        anchor: {
          triggerRect,
          surfaceRect: iosSurface!,
        },
      },
      scene.viewport,
    );

    const andMis = andAnchorFindings.findings.find((f) => f.rule === 'popover-anchor-misalign');
    const iosMis = iosAnchorFindings.findings.find((f) => f.rule === 'popover-anchor-misalign');
    expect(andMis).toBeDefined();
    expect(iosMis).toBeDefined();
    expect(Math.abs(andMis!.deltaPx - iosMis!.deltaPx)).toBeLessThanOrEqual(
      0.5 / ANDROID_DENSITY + 0.05,
    );

    // Web & macOS layer anchor rules against the same geometry must match within quantization bound
    const webMacMis = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'popover',
        label: 'Menu',
        index: 1,
        anchor: {
          triggerRect,
          surfaceRect: rectToBoxRect({ x: 52, y: 168, width: 200, height: 140 }),
        },
      },
      scene.viewport,
    ).findings.find((f) => f.rule === 'popover-anchor-misalign');
    expect(webMacMis).toBeDefined();
    expect(Math.abs(andMis!.deltaPx - webMacMis!.deltaPx)).toBeLessThanOrEqual(
      0.5 / ANDROID_DENSITY + 0.05,
    );
    expect(Math.abs(iosMis!.deltaPx - webMacMis!.deltaPx)).toBeLessThanOrEqual(
      0.5 / IOS_SCALE + 0.05,
    );
  });

  it('Scene 5: card with corner dismiss button keeps consistent sibling alignment and preserves button role across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-card-dismiss',
      title: 'Card with Corner Dismiss',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        {
          id: 'promo_card',
          kind: 'card',
          rect: { x: 40, y: 60, width: 440, height: 220 },
          children: [
            { id: 'dismiss_btn', kind: 'icon-button', text: 'Close', cornerDismiss: true, rect: { x: 440, y: 72, width: 28, height: 28 } },
            { id: 'cta_a', kind: 'button', text: 'Start', rect: { x: 64, y: 180, width: 100, height: 48 } },
            { id: 'cta_b', kind: 'button', text: 'Learn', rect: { x: 184, y: 188, width: 100, height: 48 } }, // +8 Y drift
            { id: 'cta_c', kind: 'button', text: 'Skip', rect: { x: 304, y: 180, width: 100, height: 48 } },
          ],
        },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    for (const run of runs) {
      const dismiss = run.atoms.find((a) => normalizeEntityId(a) === 'dismiss_btn');
      expect(dismiss).toBeDefined();
      expect(dismiss!.kind).toBe('control');
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'y-rail-row-misalign',
      subjectId: 'cta_b',
      axis: 'y',
      expectedDelta: 8,
    });
  });

  it('Scene 6: multi-level heading card extracts heading roles and detects isomorphic sibling-gap-inconsistent across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-headings-gaps',
      title: 'Multi-level Heading Card',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'page_h1', kind: 'heading', text: 'Overview', rect: { x: 40, y: 40, width: 220, height: 32 }, typography: { fontSize: 24, fontWeight: 700 } },
        { id: 'row_btn_1', kind: 'button', text: 'Alpha', rect: { x: 40, y: 120, width: 100, height: 44 } },
        { id: 'row_btn_2', kind: 'button', text: 'Beta', rect: { x: 156, y: 120, width: 100, height: 44 } }, // gap = 16
        { id: 'row_btn_3', kind: 'button', text: 'Gamma', rect: { x: 272, y: 120, width: 100, height: 44 } }, // gap = 16
        { id: 'row_btn_4', kind: 'button', text: 'Delta', rect: { x: 404, y: 120, width: 100, height: 44 } }, // gap = 32 (+16 outlier)
      ],
    };

    const runs = runAllFourPlatforms(scene);
    for (const run of runs) {
      const heading = run.atoms.find((a) => normalizeEntityId(a) === 'page_h1');
      expect(heading).toBeDefined();
      expect(heading!.kind).toBe('heading');
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'sibling-gap-inconsistent',
      subjectId: 'row_btn_4',
      axis: 'spacing',
      expectedDelta: 16,
    });
  });
});
