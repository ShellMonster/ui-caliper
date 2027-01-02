import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { parseIosLayersWithRelations } from '../../../src/adapters/ios/layers.js';
import { buildMacOSSnapshot, parseMacOSCaptureResponse } from '../../../src/adapters/macos/index.js';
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
 * Compiles a `SceneSpec` (including optional overlay layers) into an offline Web wire payload
 * and parses it through the real Node-side wire decoder (`decodeDomExtractResult`).
 */
function parseWebOfflineWire(
  scene: SceneSpec,
  layerIndex?: number,
): { readonly atoms: readonly VisualAtom[] } {
  const rawAtoms: Array<Record<string, unknown>> = [];
  let seq = 1;

  const visit = (nodes: readonly SceneElement[], regionId: string, ancestors: readonly string[], inNav: boolean, ovId?: string) => {
    for (const el of nodes) {
      const nextNav = inNav || el.kind === 'nav' || el.kind === 'header' || el.kind === 'toolbar';
      const nextRegion = el.kind === 'aside' ? 'aside' : el.kind === 'nav' ? 'nav' : regionId;
      let atomId: string | undefined;
      if (el.kind === 'button' || el.kind === 'icon-button' || el.kind === 'field' || el.kind === 'segmented' || el.kind === 'heading' || el.kind === 'card') {
        atomId = `W-${seq++}`;
        const kind = el.kind === 'card' ? 'card' : el.kind === 'heading' ? 'heading' : 'control';
        const subKind = el.kind === 'field' ? 'field' : el.kind === 'segmented' ? 'segmented' : el.kind === 'card' ? 'card' : el.kind === 'heading' ? 'heading' : 'button';
        rawAtoms.push({
          id: atomId, kind, subKind,
          tag: el.kind === 'field' ? 'input' : el.kind === 'heading' ? 'h2' : 'button',
          label: el.text ?? el.label ?? el.id,
          ...(el.text ? { text: el.text } : {}),
          selector: `#${el.id}`, testId: el.id, regionId: nextRegion, ancestorAtomIds: [...ancestors],
          rect: rectToBoxRect(el.rect),
          ...(nextNav ? { inNavContainer: true } : {}),
          ...(ovId ? { fixedOverlayGroupId: ovId } : {}),
          ...(el.cornerDismiss ? { isCornerDismissButton: true } : {}),
          ...(el.kind === 'icon-button' ? { controlTag: 'icon-button' } : {}),
          ...(el.kind === 'card' || el.kind === 'button' || el.kind === 'field' || el.kind === 'segmented' ? { hasDistinctSurface: true } : {}),
        });
      }
      const nextAnc = atomId ? [...ancestors, atomId] : ancestors;
      if (el.children) visit(el.children, nextRegion, nextAnc, nextNav, ovId);
    }
  };

  if (layerIndex !== undefined && scene.layers?.[layerIndex]) {
    const layer = scene.layers[layerIndex];
    visit(layer.children, `layer-${layer.id}`, [], false, `ov-${layer.id}`);
  } else {
    visit(scene.elements, 'main', [], false);
  }

  const wirePayload = {
    frameId: `web-offline-${scene.id}${layerIndex !== undefined ? `-L${layerIndex}` : ''}`,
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

  return { atoms: decodeDomExtractResult(JSON.stringify(wirePayload)).atoms };
}

interface PlatformParityRun {
  readonly platform: 'web' | 'android' | 'ios' | 'macos';
  readonly scaleFactor: number;
  readonly atoms: readonly VisualAtom[];
  readonly findings: readonly LayoutFinding[];
}

function runAllFourPlatforms(scene: SceneSpec): readonly PlatformParityRun[] {
  const compiled = compileSceneAllPlatforms(scene, { androidDensity: ANDROID_DENSITY });

  const webParsed = parseWebOfflineWire(scene);
  const webAnalysis = analyzeAtomsAndOptical({
    atoms: webParsed.atoms,
    viewport: scene.viewport,
    platform: 'web',
    scaleFactor: 1,
    checkPillOptical: false,
  });

  const andParsed = parseAndroidUiAutomatorXml(compiled.androidXml, {
    density: ANDROID_DENSITY,
    screenWidthPx: Math.round(scene.viewport.width * ANDROID_DENSITY),
    screenHeightPx: Math.round(scene.viewport.height * ANDROID_DENSITY),
  });
  const andAnalysis = analyzeAtomsAndOptical({
    atoms: andParsed.atoms,
    viewport: andParsed.viewport,
    platform: 'android',
    scaleFactor: ANDROID_DENSITY,
    checkPillOptical: false,
  });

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

  const macSnap = buildMacOSSnapshot(parseMacOSCaptureResponse(compiled.macosJson));
  const macAnalysis = analyzeAtomsAndOptical({
    atoms: macSnap.atoms,
    viewport: macSnap.viewport,
    platform: 'macos',
    scaleFactor: MACOS_SCALE,
    checkPillOptical: false,
  });

  return [
    { platform: 'web', scaleFactor: 1, atoms: webParsed.atoms, findings: webAnalysis.findings },
    { platform: 'android', scaleFactor: ANDROID_DENSITY, atoms: andParsed.atoms, findings: andAnalysis.findings },
    { platform: 'ios', scaleFactor: IOS_SCALE, atoms: iosParsed.atoms, findings: iosAnalysis.findings },
    { platform: 'macos', scaleFactor: MACOS_SCALE, atoms: macSnap.atoms, findings: macAnalysis.findings },
  ];
}

function assertRoleMapParity(
  runs: readonly PlatformParityRun[],
  expectedRoles: Readonly<Record<string, { readonly kind: VisualAtom['kind']; readonly subKind?: VisualAtom['subKind'] }>>,
): void {
  const expectedIds = Object.keys(expectedRoles).sort();
  for (const run of runs) {
    const byId = new Map(run.atoms.map((a) => [normalizeEntityId(a), a]));
    expect([...byId.keys()].sort()).toEqual(expectedIds);
    for (const id of expectedIds) {
      const atom = byId.get(id)!;
      expect(atom.kind).toBe(expectedRoles[id].kind);
      if (expectedRoles[id].subKind !== undefined) {
        expect(atom.subKind).toBe(expectedRoles[id].subKind);
      }
    }
  }
}

function assertFourPlatformFindingParity(
  runs: readonly PlatformParityRun[],
  expected: {
    readonly rule: LayoutFinding['rule'];
    readonly subjectId: string;
    readonly anchorId?: string;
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
  const webAnchor = normalizeEntityId(webHit!.anchor);
  if (expected.anchorId !== undefined) {
    expect(webAnchor).toBe(expected.anchorId);
  }

  for (const run of runs.slice(1)) {
    const hit = run.findings.find(
      (f) => f.rule === expected.rule && normalizeEntityId(f.subject) === expected.subjectId,
    );
    expect(hit).toBeDefined();
    expect(hit!.axis).toBe(webHit!.axis);
    expect(normalizeEntityId(hit!.subject)).toBe(normalizeEntityId(webHit!.subject));
    // Anchor entity isomorphism across all 4 platforms
    expect(normalizeEntityId(hit!.anchor)).toBe(webAnchor);
    const quantBound = 0.5 / run.scaleFactor + 0.05;
    expect(Math.abs(hit!.deltaPx - webHit!.deltaPx)).toBeLessThanOrEqual(quantBound);
  }
}

describe('Four-platform protocol parity (Web Wire / Android 2.625x XML / iOS 3x WDA JSON / macOS 2x Snapshot JSON)', () => {
  it('Scene 1: sidebar + main card grid detects isomorphic x-rail-left-drift (subject, anchor, axis, delta) and inNavContainer across all 4 platforms', () => {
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
        { id: 'main_btn_1', kind: 'button', text: 'Card Action 1', rect: { x: 240, y: 60, width: 180, height: 48 } },
        { id: 'main_btn_2', kind: 'button', text: 'Card Action 2', rect: { x: 246, y: 120, width: 180, height: 48 } },
        { id: 'main_btn_3', kind: 'button', text: 'Card Action 3', rect: { x: 240, y: 180, width: 180, height: 48 } },
        { id: 'main_btn_4', kind: 'button', text: 'Card Action 4', rect: { x: 240, y: 240, width: 180, height: 48 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    assertRoleMapParity(runs, {
      nav_home: { kind: 'control', subKind: 'button' },
      nav_reports: { kind: 'control', subKind: 'button' },
      main_btn_1: { kind: 'control', subKind: 'button' },
      main_btn_2: { kind: 'control', subKind: 'button' },
      main_btn_3: { kind: 'control', subKind: 'button' },
      main_btn_4: { kind: 'control', subKind: 'button' },
    });
    for (const run of runs) {
      expect(run.atoms.find((a) => normalizeEntityId(a) === 'nav_home')!.inNavContainer).toBe(true);
    }

    assertFourPlatformFindingParity(runs, {
      rule: 'x-rail-left-drift',
      subjectId: 'main_btn_2',
      anchorId: 'main_btn_1',
      axis: 'x',
      expectedDelta: 6,
    });
  });

  it('Scene 2: horizontal aligned form detects isomorphic field column drift (subject + anchor) across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-horizontal-form',
      title: 'Horizontal Form',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'field_name', kind: 'field', text: 'Name', rect: { x: 160, y: 80, width: 260, height: 48 } },
        { id: 'field_email', kind: 'field', text: 'Email', rect: { x: 168, y: 140, width: 260, height: 48 } },
        { id: 'field_role', kind: 'field', text: 'Role', rect: { x: 160, y: 200, width: 260, height: 48 } },
        { id: 'field_team', kind: 'field', text: 'Team', rect: { x: 160, y: 260, width: 260, height: 48 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    assertRoleMapParity(runs, {
      field_name: { kind: 'control', subKind: 'field' },
      field_email: { kind: 'control', subKind: 'field' },
      field_role: { kind: 'control', subKind: 'field' },
      field_team: { kind: 'control', subKind: 'field' },
    });

    assertFourPlatformFindingParity(runs, {
      rule: 'x-rail-left-drift',
      subjectId: 'field_email',
      anchorId: 'field_name',
      axis: 'x',
      expectedDelta: 8,
    });
  });

  it('Scene 3: segmented control vs footer bar preserves segmented role and detects isomorphic row-height-inconsistent', () => {
    const scene: SceneSpec = {
      id: 'parity-segmented-footer',
      title: 'Segmented and Footer Bar',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'seg_mode', kind: 'segmented', text: 'Day | Week', rect: { x: 40, y: 60, width: 240, height: 40 } },
        { id: 'footer_cancel', kind: 'button', text: 'Cancel', rect: { x: 40, y: 240, width: 120, height: 48 } },
        { id: 'footer_save', kind: 'button', text: 'Save', rect: { x: 176, y: 240, width: 120, height: 58 } },
        { id: 'footer_apply', kind: 'button', text: 'Apply', rect: { x: 332, y: 240, width: 120, height: 48 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    assertRoleMapParity(runs, {
      seg_mode: { kind: 'control', subKind: 'segmented' },
      footer_cancel: { kind: 'control', subKind: 'button' },
      footer_save: { kind: 'control', subKind: 'button' },
      footer_apply: { kind: 'control', subKind: 'button' },
    });

    assertFourPlatformFindingParity(runs, {
      rule: 'row-height-inconsistent',
      subjectId: 'footer_save',
      anchorId: 'footer_cancel',
      axis: 'size',
      expectedDelta: 10,
    });
  });

  it('Scene 4: anchored menu overlay runs real Web/Android/iOS/macOS parsers for trigger & overlay isolation and aligns popover-anchor-misalign across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-popover-menu',
      title: 'Anchored Popover Menu',
      viewport: { width: 420, height: 800 },
      scaleFactor: 2,
      elements: [
        { id: 'trigger_btn', kind: 'button', text: 'Actions', rect: { x: 40, y: 120, width: 120, height: 48 } },
      ],
      layers: [
        {
          id: 'menu_layer',
          kind: 'popover',
          rect: { x: 52, y: 172, width: 200, height: 140 },
          anchorId: 'trigger_btn',
          children: [
            { id: 'menu_edit', kind: 'button', text: 'Edit', rect: { x: 60, y: 184, width: 184, height: 48 } },
            { id: 'menu_copy', kind: 'button', text: 'Copy', rect: { x: 60, y: 240, width: 184, height: 48 } },
          ],
        },
      ],
    };

    const compiled = compileSceneAllPlatforms(scene, { androidDensity: ANDROID_DENSITY });

    // 1. Web Wire real parser (base trigger + overlay layer atoms)
    const webBase = parseWebOfflineWire(scene);
    const webOverlay = parseWebOfflineWire(scene, 0);
    const webTrigger = webBase.atoms.find((a) => normalizeEntityId(a) === 'trigger_btn');
    expect(webTrigger).toBeDefined();
    expect(webOverlay.atoms.map(normalizeEntityId).sort()).toEqual(['menu_copy', 'menu_edit']);
    expect(webOverlay.atoms.every((a) => typeof a.fixedOverlayGroupId === 'string')).toBe(true);

    // 2. Android real layer parser
    const andLayers = parseAndroidLayersFromXml(compiled.androidXml, {
      density: ANDROID_DENSITY,
      screenWidthPx: Math.round(scene.viewport.width * ANDROID_DENSITY),
      screenHeightPx: Math.round(scene.viewport.height * ANDROID_DENSITY),
    });
    expect(andLayers.length).toBe(2);
    const andTrigger = andLayers[0].atoms.find((a) => normalizeEntityId(a) === 'trigger_btn');
    const andSurface = andLayers[1].layer.anchor?.surfaceRect;
    expect(andTrigger).toBeDefined();
    expect(andSurface).toBeDefined();
    expect(andLayers[1].atoms.map(normalizeEntityId).sort()).toEqual(['menu_copy', 'menu_edit']);

    // 3. iOS real layer parser
    const iosLayers = parseIosLayersWithRelations(compiled.iosJson, {
      screenWidthPt: scene.viewport.width,
      screenHeightPt: scene.viewport.height,
    }).layers;
    expect(iosLayers.length).toBe(2);
    const iosTrigger = iosLayers[0].atoms.find((a) => normalizeEntityId(a) === 'trigger_btn');
    const iosSurface = iosLayers[1].layer.anchor?.surfaceRect;
    expect(iosTrigger).toBeDefined();
    expect(iosSurface).toBeDefined();
    expect(iosLayers[1].atoms.map(normalizeEntityId).sort()).toEqual(['menu_copy', 'menu_edit']);

    // 4. macOS real snapshot parser + AXPopover fixedOverlayGroupId isolation verification
    const macResp = parseMacOSCaptureResponse(compiled.macosJson);
    const macSnap = buildMacOSSnapshot(macResp);
    const macTrigger = macSnap.atoms.find((a) => normalizeEntityId(a) === 'trigger_btn');
    const macMenuEdit = macSnap.atoms.find((a) => normalizeEntityId(a) === 'menu_edit');
    const macMenuCopy = macSnap.atoms.find((a) => normalizeEntityId(a) === 'menu_copy');
    const macPopoverNode = macResp.root?.children.find((c) => c.role === 'AXPopover');
    expect(macTrigger).toBeDefined();
    expect(macMenuEdit).toBeDefined();
    expect(macMenuCopy).toBeDefined();
    expect(macPopoverNode).toBeDefined();
    expect(macTrigger!.fixedOverlayGroupId).toBeUndefined();
    expect(typeof macMenuEdit!.fixedOverlayGroupId).toBe('string');
    expect(macMenuEdit!.fixedOverlayGroupId).toBe(macMenuCopy!.fixedOverlayGroupId);
    expect(
      analyzeAtomsAndOptical({
        atoms: macSnap.atoms,
        viewport: macSnap.viewport,
        platform: 'macos',
        scaleFactor: MACOS_SCALE,
        checkPillOptical: false,
      }).findings.filter((f) => f.rule === 'element-overlap'),
    ).toEqual([]);

    // Feed each platform's REAL parsed triggerRect + surfaceRect into analyzeLayerAnchorRules
    const webSurface = rectToBoxRect(scene.layers![0].rect);
    const anchorChecks = [
      { platform: 'web', scale: 1, trigger: webTrigger!.rect, surface: webSurface },
      { platform: 'android', scale: ANDROID_DENSITY, trigger: andTrigger!.rect, surface: andSurface! },
      { platform: 'ios', scale: IOS_SCALE, trigger: iosTrigger!.rect, surface: iosSurface! },
      { platform: 'macos', scale: MACOS_SCALE, trigger: macTrigger!.rect, surface: macPopoverNode!.clippedLocalPt },
    ] as const;

    const deltas = anchorChecks.map((entry) => {
      const f = analyzeLayerAnchorRules(
        { id: 'layer-1', kind: 'popover', label: 'Menu', index: 1, anchor: { triggerRect: entry.trigger, surfaceRect: entry.surface } },
        scene.viewport,
      ).findings.find((item) => item.rule === 'popover-anchor-misalign');
      expect(f).toBeDefined();
      return { platform: entry.platform, scale: entry.scale, deltaPx: f!.deltaPx };
    });

    const webDelta = deltas[0].deltaPx;
    expect(webDelta).toBe(12);
    for (const d of deltas.slice(1)) {
      expect(Math.abs(d.deltaPx - webDelta)).toBeLessThanOrEqual(0.5 / d.scale + 0.05);
    }
  });

  it('Scene 5: dual cards with corner dismiss button lock isCornerDismissButton, exempt card-padding-inconsistent, and match y-rail-row-misalign across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-card-dismiss',
      title: 'Dual Cards with Corner Dismiss',
      viewport: { width: 960, height: 600 },
      scaleFactor: 2,
      elements: [
        {
          id: 'promo_card',
          kind: 'card',
          rect: { x: 40, y: 60, width: 420, height: 220 },
          children: [
            { id: 'dismiss_btn', kind: 'icon-button', text: 'Close', cornerDismiss: true, rect: { x: 424, y: 68, width: 28, height: 28 } },
            { id: 'cta_a', kind: 'button', text: 'Start', rect: { x: 64, y: 180, width: 100, height: 48 } },
            { id: 'cta_b', kind: 'button', text: 'Learn', rect: { x: 184, y: 188, width: 100, height: 48 } },
            { id: 'cta_c', kind: 'button', text: 'Skip', rect: { x: 304, y: 180, width: 100, height: 48 } },
          ],
        },
        {
          id: 'peer_card',
          kind: 'card',
          rect: { x: 492, y: 60, width: 420, height: 220 },
          children: [
            { id: 'peer_cta_a', kind: 'button', text: 'View', rect: { x: 516, y: 180, width: 100, height: 48 } },
            { id: 'peer_cta_b', kind: 'button', text: 'More', rect: { x: 636, y: 180, width: 100, height: 48 } },
            { id: 'peer_cta_c', kind: 'button', text: 'Help', rect: { x: 756, y: 180, width: 100, height: 48 } },
          ],
        },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    assertRoleMapParity(runs, {
      promo_card: { kind: 'card', subKind: 'card' },
      dismiss_btn: { kind: 'control', subKind: 'button' },
      cta_a: { kind: 'control', subKind: 'button' },
      cta_b: { kind: 'control', subKind: 'button' },
      cta_c: { kind: 'control', subKind: 'button' },
      peer_card: { kind: 'card', subKind: 'card' },
      peer_cta_a: { kind: 'control', subKind: 'button' },
      peer_cta_b: { kind: 'control', subKind: 'button' },
      peer_cta_c: { kind: 'control', subKind: 'button' },
    });

    // Lock Web Wire decoded isCornerDismissButton === true & isFloatingTool === undefined + zero card-padding-inconsistent FP
    const webDismiss = runs[0].atoms.find((a) => normalizeEntityId(a) === 'dismiss_btn');
    expect(webDismiss!.isCornerDismissButton).toBe(true);
    expect(webDismiss!.isFloatingTool).toBeUndefined();
    expect(runs[0].findings.filter((f) => f.rule === 'card-padding-inconsistent')).toEqual([]);

    assertFourPlatformFindingParity(runs, {
      rule: 'y-rail-row-misalign',
      subjectId: 'cta_b',
      anchorId: 'cta_a',
      axis: 'y',
      expectedDelta: 8,
    });
  });

  it('Scene 6: multi-level heading card extracts heading roles and detects isomorphic sibling-gap-inconsistent (subject + anchor) across all 4 platforms', () => {
    const scene: SceneSpec = {
      id: 'parity-headings-gaps',
      title: 'Multi-level Heading Card',
      viewport: { width: 800, height: 600 },
      scaleFactor: 2,
      elements: [
        { id: 'page_h1', kind: 'heading', text: 'Overview', rect: { x: 40, y: 40, width: 220, height: 32 }, typography: { fontSize: 24, fontWeight: 700 } },
        { id: 'row_btn_1', kind: 'button', text: 'Alpha', rect: { x: 40, y: 120, width: 100, height: 48 } },
        { id: 'row_btn_2', kind: 'button', text: 'Beta', rect: { x: 156, y: 120, width: 100, height: 48 } },
        { id: 'row_btn_3', kind: 'button', text: 'Gamma', rect: { x: 272, y: 120, width: 100, height: 48 } },
        { id: 'row_btn_4', kind: 'button', text: 'Delta', rect: { x: 404, y: 120, width: 100, height: 48 } },
      ],
    };

    const runs = runAllFourPlatforms(scene);
    assertRoleMapParity(runs, {
      page_h1: { kind: 'heading' },
      row_btn_1: { kind: 'control', subKind: 'button' },
      row_btn_2: { kind: 'control', subKind: 'button' },
      row_btn_3: { kind: 'control', subKind: 'button' },
      row_btn_4: { kind: 'control', subKind: 'button' },
    });

    assertFourPlatformFindingParity(runs, {
      rule: 'sibling-gap-inconsistent',
      subjectId: 'row_btn_4',
      anchorId: 'row_btn_3',
      axis: 'spacing',
      expectedDelta: 16,
    });
  });
});
