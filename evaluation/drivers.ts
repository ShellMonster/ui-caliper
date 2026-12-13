import { performance } from 'node:perf_hooks';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
  buildMacOSSnapshot,
  MACOS_CAPTURE_SCHEMA_VERSION,
  parseMacOSCaptureResponse,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
  type MacOSDisplayMetadata,
} from '../src/adapters/macos/index.js';
import {
  analyzeAtomsAndOptical,
  analyzeOpenPage,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  type BoxRect,
} from '../src/index.js';
import type {
  DriverExecutionResult,
  EvaluationPlatform,
  GroundTruthElement,
  GroundTruthScene,
  PlatformEvaluationDriver,
} from './types.js';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(raw: string): string {
  return escapeXml(raw);
}

interface TreeNode {
  readonly element: GroundTruthElement;
  readonly children: TreeNode[];
}

function buildElementTree(elements: readonly GroundTruthElement[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  for (const el of elements) {
    byId.set(el.id, { element: el, children: [] });
  }
  for (const el of elements) {
    const node = byId.get(el.id)!;
    if (el.parentId && byId.has(el.parentId)) {
      byId.get(el.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

// ---------------------------------------------------------------------------
// Android Native XML Emitter & Driver (uses public parseAndroidUiAutomatorXml)
// ---------------------------------------------------------------------------

function androidClassForRole(role: GroundTruthElement['role']): string {
  switch (role) {
    case 'card':
      return 'androidx.cardview.widget.CardView';
    case 'button':
      return 'android.widget.Button';
    case 'field':
      return 'android.widget.EditText';
    case 'heading':
      return 'android.widget.TextView';
    case 'nav':
      return 'com.google.android.material.bottomnavigation.BottomNavigationView';
    case 'pill':
      return 'com.google.android.material.chip.Chip';
  }
}

export function emitAndroidUiAutomatorXml(scene: GroundTruthScene): string {
  const density = scene.scaleFactor;
  const screenW = Math.round(scene.viewport.width * density);
  const screenH = Math.round(scene.viewport.height * density);
  const roots = buildElementTree(scene.elements);

  const renderNode = (node: TreeNode): string => {
    const el = node.element;
    const cls = androidClassForRole(el.role);
    const l = Math.round(el.rect.x * density);
    const t = Math.round(el.rect.y * density);
    const r = Math.round((el.rect.x + el.rect.width) * density);
    const b = Math.round((el.rect.y + el.rect.height) * density);
    const clickable = el.role === 'button' || el.role === 'field' || el.role === 'pill' ? 'true' : 'false';
    const focusable = clickable;
    const resId = el.role === 'heading' ? `eval:id/heading_${el.id}` : `eval:id/${el.id}`;
    const attrs = [
      `class="${cls}"`,
      `resource-id="${escapeXml(resId)}"`,
      `text="${escapeXml(el.label)}"`,
      `content-desc="${escapeXml(el.label)}"`,
      `clickable="${clickable}"`,
      `focusable="${focusable}"`,
      `enabled="true"`,
      `visible-to-user="true"`,
      `bounds="[${l},${t}][${r},${b}]"`,
    ].join(' ');
    if (node.children.length === 0) {
      return `<node ${attrs} />`;
    }
    const inner = node.children.map(renderNode).join('');
    return `<node ${attrs}>${inner}</node>`;
  };

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<hierarchy rotation="0">` +
    `<node class="android.widget.FrameLayout" resource-id="android:id/content" visible-to-user="true" bounds="[0,0][${screenW},${screenH}]">` +
    roots.map(renderNode).join('') +
    `</node>` +
    `</hierarchy>`
  );
}

export function createAndroidEvaluationDriver(): PlatformEvaluationDriver {
  return {
    platform: 'android',
    unit: 'dp',
    defaultScaleFactor: 3,
    alternateScaleFactors: [2, 2.625],
    supportedInvariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
    async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
      const t0 = performance.now();
      const density = scene.scaleFactor;
      const screenWidthPx = Math.round(scene.viewport.width * density);
      const screenHeightPx = Math.round(scene.viewport.height * density);
      const xml = emitAndroidUiAutomatorXml(scene);
      const parsed = parseAndroidUiAutomatorXml(xml, {
        density,
        screenWidthPx,
        screenHeightPx,
      });
      const analysis = analyzeAtomsAndOptical({
        atoms: parsed.atoms,
        viewport: parsed.viewport,
        platform: 'android',
        unit: 'dp',
        scaleFactor: density,
        analyzerOptions: {
          ...scene.analyzerOptions,
          ...(scene.safeAreaInsets ? { safeAreaInsets: scene.safeAreaInsets } : {}),
          lang: 'en',
        },
        checkPillOptical: false,
      });
      return {
        status: 'ok',
        platform: 'android',
        unit: 'dp',
        scaleFactor: density,
        atoms: parsed.atoms,
        findings: analysis.findings,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        evidenceScope: {
          source: 'synthetic-android-xml',
          geometryOnly: true,
          opticalChecked: false,
          liveDeviceOrWindowCapture: false,
          coordinateSpace: 'viewport-local',
          coverage: analysis.coverage,
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// iOS Accessibility JSON Emitter & Driver (uses public parseIosAccessibilityTree)
// ---------------------------------------------------------------------------

function iosTypeForRole(role: GroundTruthElement['role']): string {
  switch (role) {
    case 'card':
      return 'XCUIElementTypeGroup';
    case 'button':
      return 'XCUIElementTypeButton';
    case 'field':
      return 'XCUIElementTypeTextField';
    case 'heading':
      return 'XCUIElementTypeStaticText';
    case 'nav':
      return 'XCUIElementTypeTabBar';
    case 'pill':
      return 'XCUIElementTypeButton';
  }
}

export function emitIosAccessibilityJson(scene: GroundTruthScene): string {
  const roots = buildElementTree(scene.elements);

  const toIosNode = (node: TreeNode): Record<string, unknown> => {
    const el = node.element;
    const children = node.children.map(toIosNode);
    // iOS parser classifies Group/Cell as card when children.length >= 2.
    // If a synthetic card has only 1 child, append a non-atom static subtitle placeholder
    // only when needed? Our scenarios already give cards >= 2 children, so keep emission pure.
    return {
      type: iosTypeForRole(el.role),
      name: el.id,
      label: el.label,
      isVisible: '1',
      isEnabled: '1',
      rect: {
        x: el.rect.x,
        y: el.rect.y,
        width: el.rect.width,
        height: el.rect.height,
      },
      children,
    };
  };

  const tree = {
    type: 'XCUIElementTypeApplication',
    name: 'EvalApp',
    label: 'EvalApp',
    isVisible: '1',
    isEnabled: '1',
    rect: {
      x: 0,
      y: 0,
      width: scene.viewport.width,
      height: scene.viewport.height,
    },
    children: roots.map(toIosNode),
  };

  return JSON.stringify(tree);
}

export function createIosEvaluationDriver(): PlatformEvaluationDriver {
  return {
    platform: 'ios',
    unit: 'pt',
    defaultScaleFactor: 3,
    alternateScaleFactors: [2],
    supportedInvariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
    async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
      const t0 = performance.now();
      const json = emitIosAccessibilityJson(scene);
      const parsed = parseIosAccessibilityTree(json, {
        screenWidthPt: scene.viewport.width,
        screenHeightPt: scene.viewport.height,
      });
      const analysis = analyzeAtomsAndOptical({
        atoms: parsed.atoms,
        viewport: parsed.viewport,
        platform: 'ios',
        unit: 'pt',
        scaleFactor: scene.scaleFactor,
        analyzerOptions: {
          ...scene.analyzerOptions,
          ...(scene.safeAreaInsets ? { safeAreaInsets: scene.safeAreaInsets } : {}),
          lang: 'en',
        },
        checkPillOptical: false,
      });
      return {
        status: 'ok',
        platform: 'ios',
        unit: 'pt',
        scaleFactor: scene.scaleFactor,
        atoms: parsed.atoms,
        findings: analysis.findings,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        evidenceScope: {
          source: 'synthetic-ios-json',
          geometryOnly: true,
          opticalChecked: false,
          liveDeviceOrWindowCapture: false,
          coordinateSpace: 'viewport-local',
          coverage: analysis.coverage,
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Web HTML Emitter & Playwright Chromium Driver (uses public analyzeOpenPage)
// ---------------------------------------------------------------------------

export function emitWebSceneHtml(scene: GroundTruthScene): string {
  const roots = buildElementTree(scene.elements);
  const byId = new Map(scene.elements.map((el) => [el.id, el] as const));

  const renderNode = (node: TreeNode): string => {
    const el = node.element;
    const parent = el.parentId ? byId.get(el.parentId) : undefined;
    // Position relative to parent if nested, otherwise relative to viewport.
    const relX = parent ? el.rect.x - parent.rect.x : el.rect.x;
    const relY = parent ? el.rect.y - parent.rect.y : el.rect.y;
    const radius = el.style?.borderRadiusPx ?? (el.role === 'card' ? 12 : 6);
    const baseStyle = `position:absolute;left:${relX}px;top:${relY}px;width:${el.rect.width}px;height:${el.rect.height}px;box-sizing:border-box;margin:0;`;

    if (el.role === 'card') {
      const inner = node.children.map(renderNode).join('');
      return `<section data-testid="${escapeHtml(el.id)}" aria-label="${escapeHtml(el.label)}" style="${baseStyle}background:#ffffff;border:0;box-shadow:inset 0 0 0 1px #d0d7de, 0 1px 2px rgba(0,0,0,0.06);border-radius:${radius}px;">${inner}</section>`;
    }
    if (el.role === 'nav') {
      const inner = node.children.map(renderNode).join('');
      return `<nav data-testid="${escapeHtml(el.id)}" aria-label="${escapeHtml(el.label)}" style="${baseStyle}background:#f6f8fa;">${inner}</nav>`;
    }
    if (el.role === 'field') {
      return `<input type="text" data-testid="${escapeHtml(el.id)}" aria-label="${escapeHtml(el.label)}" value="${escapeHtml(el.label)}" style="${baseStyle}padding:0 12px;border:1px solid #8c959f;border-radius:${radius}px;background:#ffffff;font:14px/1 sans-serif;" />`;
    }
    if (el.role === 'heading') {
      return `<h2 data-testid="${escapeHtml(el.id)}" style="${baseStyle}font:600 18px/1.2 sans-serif;color:#1f2328;">${escapeHtml(el.label)}</h2>`;
    }
    return `<button type="button" data-testid="${escapeHtml(el.id)}" style="${baseStyle}border:1px solid #1f2328;border-radius:${radius}px;background:#f6f8fa;color:#1f2328;font:500 14px/1 sans-serif;">${escapeHtml(el.label)}</button>`;
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; width: ${scene.viewport.width}px; height: ${scene.viewport.height}px; background: #f0f2f5; overflow: hidden; }
  main { position: relative; width: ${scene.viewport.width}px; height: ${scene.viewport.height}px; }
</style>
</head>
<body>
<main>${roots.map(renderNode).join('')}</main>
</body>
</html>`;
}

export function createWebEvaluationDriver(): PlatformEvaluationDriver {
  let browser: Browser | undefined;
  const contexts = new Map<number, { context: BrowserContext; page: Page }>();

  const getPageForScale = async (scaleFactor: number, width: number, height: number): Promise<Page> => {
    if (!browser) {
      browser = await chromium.launch({ headless: true });
    }
    let entry = contexts.get(scaleFactor);
    if (!entry) {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: scaleFactor,
      });
      // Allow serialized browser functions to execute cleanly under tsx/esbuild keepNames helpers.
      await context.addInitScript('globalThis.__name = globalThis.__name || ((t) => t);');
      const page = await context.newPage();
      entry = { context, page };
      contexts.set(scaleFactor, entry);
    } else {
      const current = entry.page.viewportSize();
      if (!current || current.width !== width || current.height !== height) {
        await entry.page.setViewportSize({ width, height });
      }
    }
    return entry.page;
  };

  return {
    platform: 'web',
    unit: 'px',
    defaultScaleFactor: 1,
    alternateScaleFactors: [2],
    supportedInvariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
    async setup() {
      if (!browser) {
        browser = await chromium.launch({ headless: true });
      }
    },
    async teardown() {
      for (const { context } of contexts.values()) {
        await context.close().catch(() => {});
      }
      contexts.clear();
      if (browser) {
        await browser.close().catch(() => {});
        browser = undefined;
      }
    },
    async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
      const t0 = performance.now();
      const page = await getPageForScale(scene.scaleFactor, scene.viewport.width, scene.viewport.height);
      const html = emitWebSceneHtml(scene);
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
      const scan = await analyzeOpenPage(
        page,
        {
          id: scene.sceneId,
          label: scene.scenarioId,
          width: scene.viewport.width,
          height: scene.viewport.height,
        },
        {
          checkPillOptical: false,
          isolateWatermarks: false,
          analyzerOptions: {
            ...scene.analyzerOptions,
            lang: 'en',
          },
        },
      );
      // Extract the atoms from decisions/findings? Wait: analyzeOpenPage returns decisions & findings,
      // and we can map decisions back to VisualAtom-like objects or also check extracted atoms directly.
      // Even better: PageScanResult.analysis.decisions has one AtomDecision per extracted atom with
      // { atomId, label, kind, selector, rect }, AND we can resolve testId from selector `[data-testid="..."]`!
      const atoms = scan.analysis.decisions.map((d) => {
        const testIdMatch = /data-testid="([^"]+)"/.exec(d.selector);
        return {
          id: d.atomId,
          kind: d.kind,
          tag: d.kind,
          label: d.label,
          selector: d.selector,
          testId: testIdMatch?.[1],
          regionId: 'web',
          ancestorAtomIds: [],
          rect: d.rect,
        };
      });
      return {
        status: 'ok',
        platform: 'web',
        unit: 'px',
        scaleFactor: scene.scaleFactor,
        atoms,
        findings: scan.analysis.findings,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        evidenceScope: {
          source: 'synthetic-dom-chromium',
          geometryOnly: true,
          opticalChecked: false,
          liveDeviceOrWindowCapture: false,
          coordinateSpace: 'viewport-local',
          coverage: scan.analysis.coverage,
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// macOS AX Protocol 1.0.0 Offline Emitter & Driver
// (uses #28 public parseMacOSCaptureResponse + buildMacOSSnapshot + analyzeAtomsAndOptical)
// ---------------------------------------------------------------------------

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeBoxRect(x: number, y: number, w: number, h: number): BoxRect {
  const left = round2(x);
  const top = round2(y);
  const width = round2(Math.max(0, w));
  const height = round2(Math.max(0, h));
  const right = round2(left + width);
  const bottom = round2(top + height);
  const midX = round2(left + width / 2);
  const midY = round2(top + height / 2);
  return { left, top, right, bottom, width, height, midX, midY };
}

function clipRectToWindow(
  frameLocalPt: BoxRect,
  windowRect: BoxRect,
): { readonly clippedLocalPt: BoxRect; readonly isClippedByWindow: boolean } {
  const left = Math.max(windowRect.left, frameLocalPt.left);
  const top = Math.max(windowRect.top, frameLocalPt.top);
  const right = Math.min(windowRect.right, frameLocalPt.right);
  const bottom = Math.min(windowRect.bottom, frameLocalPt.bottom);
  const clippedLocalPt = makeBoxRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
  const isClippedByWindow =
    frameLocalPt.left < windowRect.left - 0.01 ||
    frameLocalPt.top < windowRect.top - 0.01 ||
    frameLocalPt.right > windowRect.right + 0.01 ||
    frameLocalPt.bottom > windowRect.bottom + 0.01;
  return { clippedLocalPt, isClippedByWindow };
}

function macosRoleSpec(role: GroundTruthElement['role']): {
  readonly role: string;
  readonly subrole: string | null;
  readonly roleCategory: MacOSAXRoleCategory;
  readonly inNavigation: boolean;
} {
  switch (role) {
    case 'card':
      return { role: 'AXGroup', subrole: 'AXCard', roleCategory: 'card', inNavigation: false };
    case 'button':
      return { role: 'AXButton', subrole: null, roleCategory: 'button', inNavigation: false };
    case 'pill':
      return { role: 'AXButton', subrole: 'AXToggle', roleCategory: 'button', inNavigation: false };
    case 'field':
      return { role: 'AXTextField', subrole: null, roleCategory: 'field', inNavigation: false };
    case 'heading':
      return { role: 'AXStaticText', subrole: 'AXHeading', roleCategory: 'heading', inNavigation: false };
    case 'nav':
      return { role: 'AXGroup', subrole: 'AXLandmarkNavigation', roleCategory: 'navigation', inNavigation: true };
  }
}

export interface MacosProtocolEmitOptions {
  /** Override the window's global top-left origin in macOS global pt coordinates (may be negative on secondary displays). */
  readonly globalOriginPt?: { readonly x: number; readonly y: number };
  readonly windowId?: number;
  readonly pid?: number;
}

/**
 * Deterministically resolve a window's macOS global origin in pt.
 * Exercises negative multi-display global coordinates on 1x secondary displays and translated scenes,
 * and positive main-display coordinates on 2x Retina scenes (unless explicitly overridden).
 */
export function resolveMacosGlobalOrigin(
  scene: GroundTruthScene,
  explicitOrigin?: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  if (explicitOrigin) {
    return { x: round2(explicitOrigin.x), y: round2(explicitOrigin.y) };
  }
  if (scene.scaleFactor === 1 || scene.invariant === 'translation') {
    return {
      x: -Math.max(1600, Math.ceil(scene.viewport.width) + 80),
      y: -120,
    };
  }
  return { x: 80, y: 60 };
}

/**
 * Emit a Protocol 1.0.0 `MacOSCaptureResponse` JSON payload purely from a `GroundTruthScene`.
 * Used strictly for offline protocol-parsing evaluation (never invokes live macOS window capture).
 */
export function emitMacosCaptureProtocolJson(
  scene: GroundTruthScene,
  options: MacosProtocolEmitOptions = {},
): string {
  const vw = round2(scene.viewport.width);
  const vh = round2(scene.viewport.height);
  const scaleFactor = scene.scaleFactor;
  const origin = resolveMacosGlobalOrigin(scene, options.globalOriginPt);
  const windowId = options.windowId ?? 9001;
  const pid = options.pid ?? 4242;

  const isNegativeDisplay = origin.x < 0 || origin.y < 0;
  const mainW = Math.max(1512, Math.ceil(Math.max(0, origin.x) + vw + 160));
  const mainH = Math.max(982, Math.ceil(Math.max(0, origin.y) + vh + 120));
  const mainScale = isNegativeDisplay ? 2 : scaleFactor;
  const mainDisplay: MacOSDisplayMetadata = {
    displayId: 1,
    boundsGlobalPt: makeBoxRect(0, 0, mainW, mainH),
    visibleBoundsGlobalPt: makeBoxRect(0, 37, mainW, Math.max(100, mainH - 82)),
    backingScaleFactor: mainScale,
    isMain: true,
    physicalSizePx: {
      width: Math.round(mainW * mainScale),
      height: Math.round(mainH * mainScale),
    },
  };

  const secLeft = Math.min(-1920, Math.floor(origin.x - 80));
  const secTop = Math.min(-240, Math.floor(origin.y - 80));
  const secRight = Math.max(0, Math.ceil(origin.x + vw + 80));
  const secBottom = Math.max(840, Math.ceil(origin.y + vh + 80));
  const secW = secRight - secLeft;
  const secH = secBottom - secTop;
  const secScale = isNegativeDisplay ? scaleFactor : 1;
  const secondaryDisplay: MacOSDisplayMetadata = {
    displayId: 2,
    boundsGlobalPt: makeBoxRect(secLeft, secTop, secW, secH),
    visibleBoundsGlobalPt: makeBoxRect(secLeft, secTop + 25, secW, Math.max(100, secH - 25)),
    backingScaleFactor: secScale,
    isMain: false,
    physicalSizePx: {
      width: Math.round(secW * secScale),
      height: Math.round(secH * secScale),
    },
  };

  const activeDisplay = isNegativeDisplay ? secondaryDisplay : mainDisplay;
  const windowFrameLocalPt = makeBoxRect(0, 0, vw, vh);
  const windowFrameGlobalPt = makeBoxRect(origin.x, origin.y, vw, vh);

  const roots = buildElementTree(scene.elements);
  let nodeCounter = 1;
  let maxDepthReached = 0;

  const toAxNode = (
    treeNode: TreeNode,
    parentNodeId: string,
    depth: number,
    parentInNav: boolean,
  ): MacOSAXNodeSnapshot => {
    nodeCounter += 1;
    if (depth > maxDepthReached) maxDepthReached = depth;
    const el = treeNode.element;
    const spec = macosRoleSpec(el.role);
    const nodeId = `ax-${el.id}`;
    const inNavigation = parentInNav || spec.inNavigation;
    const frameLocalPt = makeBoxRect(el.rect.x, el.rect.y, el.rect.width, el.rect.height);
    const frameGlobalPt = makeBoxRect(
      origin.x + el.rect.x,
      origin.y + el.rect.y,
      el.rect.width,
      el.rect.height,
    );
    const { clippedLocalPt, isClippedByWindow } = clipRectToWindow(frameLocalPt, windowFrameLocalPt);

    return {
      id: nodeId,
      parentId: parentNodeId,
      depth,
      role: spec.role,
      subrole: spec.subrole,
      roleCategory: spec.roleCategory,
      title: el.label,
      label: el.label,
      identifier: el.id,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt,
      frameLocalPt,
      clippedLocalPt,
      isClippedByWindow,
      inTitlebar: false,
      inToolbar: false,
      inNavigation,
      children: treeNode.children.map((child) => toAxNode(child, nodeId, depth + 1, inNavigation)),
    };
  };

  const rootNode: MacOSAXNodeSnapshot = {
    id: 'ax-window',
    parentId: null,
    depth: 0,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title: scene.sceneId,
    label: scene.sceneId,
    identifier: 'eval-window',
    value: null,
    valueRedacted: false,
    enabled: true,
    focused: true,
    selected: null,
    frameGlobalPt: windowFrameGlobalPt,
    frameLocalPt: windowFrameLocalPt,
    clippedLocalPt: windowFrameLocalPt,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children: roots.map((child) => toAxNode(child, 'ax-window', 1, false)),
  };

  const response: MacOSCaptureResponse = {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2026-01-15T10:00:00.000Z',
    permissions: {
      accessibility: true,
      screenRecording: false,
    },
    request: {
      pid,
      bundleId: 'dev.uic.evaluation-synthetic-macos',
      windowId,
      windowTitle: `Eval ${scene.scenarioId}`,
      geometryOnly: true,
      screenshotOutPath: null,
      maxDepth: 24,
      maxNodes: 2000,
      timeoutMs: 10000,
      redactInputValues: true,
    },
    display: activeDisplay,
    displays: [mainDisplay, secondaryDisplay],
    window: {
      windowId,
      pid,
      bundleId: 'dev.uic.evaluation-synthetic-macos',
      appName: 'EvalMacOSApp',
      title: scene.sceneId,
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: windowFrameGlobalPt,
      frameLocalPt: windowFrameLocalPt,
      visibleFrameGlobalPt: windowFrameGlobalPt,
      visibleFrameLocalPt: windowFrameLocalPt,
      isClippedByDisplay: false,
      contentRectLocalPt: windowFrameLocalPt,
      titlebarHeightPt: 0,
      toolbarHeightPt: 0,
      coordinateSpace: {
        globalOriginPt: origin,
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor,
      },
    },
    screenshot: {
      status: 'skipped_geometry_only',
      format: null,
      filePath: null,
      scaleFactor,
      logicalSizePt: { width: vw, height: vh },
      physicalSizePx: null,
      contentRectLocalPt: windowFrameLocalPt,
      failureReason: null,
    },
    root: rootNode,
    stats: {
      nodesVisited: nodeCounter,
      nodesEmitted: nodeCounter,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached,
      truncated: false,
      truncationReason: null,
      elapsedMs: 0,
    },
    warnings: [],
    error: null,
  };

  return JSON.stringify(response);
}

/**
 * Offline macOS evaluation driver backed by #28's Protocol 1.0.0 parser (`parseMacOSCaptureResponse`),
 * snapshot builder (`buildMacOSSnapshot`), and core analyzer (`analyzeAtomsAndOptical`).
 * Never invokes live window capture or fabricates VisualAtoms directly.
 */
export function createMacosEvaluationDriver(
  options: MacosProtocolEmitOptions = {},
): PlatformEvaluationDriver {
  return {
    platform: 'macos',
    unit: 'pt',
    defaultScaleFactor: 2,
    alternateScaleFactors: [1],
    supportedInvariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
    async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
      const t0 = performance.now();
      const globalOriginPt = resolveMacosGlobalOrigin(scene, options.globalOriginPt);
      const protocolJson = emitMacosCaptureProtocolJson(scene, {
        ...options,
        globalOriginPt,
      });
      const parsedResponse = parseMacOSCaptureResponse(protocolJson);
      const snapshot = buildMacOSSnapshot(parsedResponse);
      const analysis = analyzeAtomsAndOptical({
        atoms: snapshot.atoms,
        viewport: snapshot.viewport,
        platform: snapshot.platform,
        unit: snapshot.unit,
        scaleFactor: snapshot.scaleFactor,
        pageMeta: snapshot.pageMeta,
        stats: snapshot.stats,
        analyzerOptions: {
          ...scene.analyzerOptions,
          lang: 'en',
        },
        checkPillOptical: false,
      });
      return {
        status: 'ok',
        platform: 'macos',
        unit: snapshot.unit,
        scaleFactor: snapshot.scaleFactor,
        atoms: snapshot.atoms,
        findings: analysis.findings,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        evidenceScope: {
          source: 'synthetic-macos-ax-protocol',
          geometryOnly: true,
          opticalChecked: false,
          liveDeviceOrWindowCapture: false,
          coordinateSpace: 'window-local-from-global',
          globalOriginPt,
          protocolSchemaVersion: parsedResponse.schemaVersion,
          coverage: analysis.coverage,
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Driver Registry (3-platform default + explicit 4-platform opt-in)
// ---------------------------------------------------------------------------

export function createDefaultDriverRegistry(
  overrides: readonly PlatformEvaluationDriver[] = [],
  options: { readonly includeMacosOffline?: boolean } = {},
): Map<EvaluationPlatform, PlatformEvaluationDriver> {
  const registry = new Map<EvaluationPlatform, PlatformEvaluationDriver>([
    ['web', createWebEvaluationDriver()],
    ['android', createAndroidEvaluationDriver()],
    ['ios', createIosEvaluationDriver()],
  ]);
  if (options.includeMacosOffline) {
    registry.set('macos', createMacosEvaluationDriver());
  }
  for (const driver of overrides) {
    registry.set(driver.platform, driver);
  }
  return registry;
}

export function createFourPlatformDriverRegistry(
  overrides: readonly PlatformEvaluationDriver[] = [],
): Map<EvaluationPlatform, PlatformEvaluationDriver> {
  return createDefaultDriverRegistry(overrides, { includeMacosOffline: true });
}
