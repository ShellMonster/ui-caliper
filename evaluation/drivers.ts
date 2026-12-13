import { performance } from 'node:perf_hooks';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
  analyzeAtomsAndOptical,
  analyzeOpenPage,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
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
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Driver Registry (extensible for future macOS driver)
// ---------------------------------------------------------------------------

export function createDefaultDriverRegistry(
  overrides: readonly PlatformEvaluationDriver[] = [],
): Map<EvaluationPlatform, PlatformEvaluationDriver> {
  const registry = new Map<EvaluationPlatform, PlatformEvaluationDriver>([
    ['web', createWebEvaluationDriver()],
    ['android', createAndroidEvaluationDriver()],
    ['ios', createIosEvaluationDriver()],
  ]);
  for (const driver of overrides) {
    registry.set(driver.platform, driver);
  }
  return registry;
}
