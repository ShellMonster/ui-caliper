import {
  compareAnchorStability,
  MAX_ANCHOR_LANDMARKS,
  MAX_ANCHOR_STABILITY_TARGETS,
  type AnchorEdgeMode,
  type AnchorLandmark,
  type AnchorScenario,
  type AnchorStabilityComparison,
  type AnchorStateSnapshot,
  type AnchorTargetRole,
  type AnchorTargetSnapshot,
} from '../../core/dynamic/anchor-stability.js';
import {
  compareThemeSwitch,
  type ThemeStateSnapshot,
  type ThemeSwitchComparison,
} from '../../core/dynamic/theme-regression.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { CoordUnit, LayoutDirection, PlatformKind, ReportLang } from '../../core/types/base.js';
import type { PageScanResult, ScanView } from '../../core/types/scan.js';

export interface CrossStateAnchorDeclaration {
  readonly stableKey: string;
  readonly roleKind?: AnchorTargetRole;
  readonly anchorEdge?: AnchorEdgeMode;
}

export interface CrossStateDiffOptions {
  readonly lang?: ReportLang;
  readonly scenario?: AnchorScenario;
  readonly direction?: LayoutDirection;
  readonly keyboardBefore?: boolean;
  readonly keyboardAfter?: boolean;
  /** Optional explicit anchor keys or anchor edge/role declarations (<= 16). */
  readonly anchors?: readonly (string | CrossStateAnchorDeclaration)[];
  /** Optional explicit stationary landmark stable keys (<= 32). */
  readonly landmarkKeys?: readonly string[];
  /** Optional restoration view A' to verify reversibility. */
  readonly restoredView?: ScanView | PageScanResult;
  /** Optional explicit theme state snapshots for paired light/dark comparison. */
  readonly themeSnapshots?: Readonly<{
    readonly coldLight: ThemeStateSnapshot;
    readonly liveDark: ThemeStateSnapshot;
    readonly restoredLight?: ThemeStateSnapshot;
    readonly coldDark?: ThemeStateSnapshot;
  }>;
}

export interface CrossStateViewDiffResult {
  readonly mode: 'cross-state';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly beforePlatform: PlatformKind;
  readonly afterPlatform: PlatformKind;
  readonly unit: CoordUnit;
  readonly anchorStability: AnchorStabilityComparison;
  readonly themeSwitch?: ThemeSwitchComparison;
  readonly summary: Readonly<{
    readonly anchorDriftCount: number;
    readonly ambiguousAnchorCount: number;
    readonly themeRegressionCount: number;
    readonly frozenSurfaceCount: number;
  }>;
}

function readOwn<T>(obj: unknown, key: string): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    return undefined;
  }
  return desc.value as T;
}

function stableKeyOfAtom(atom: VisualAtom): string {
  if (atom.domNodeId) return `dom:${atom.domNodeId}`;
  if (atom.testId) return `testId:${atom.testId}`;
  return `sel:${atom.selector}`;
}

function matchesDeclaredKey(atom: VisualAtom, key: string): boolean {
  const canonical = stableKeyOfAtom(atom);
  if (canonical === key) return true;
  if (atom.domNodeId && atom.domNodeId === key) return true;
  if (atom.testId && (atom.testId === key || `testId:${atom.testId}` === key)) return true;
  if (atom.selector === key || `sel:${atom.selector}` === key) return true;
  if (atom.id === key) return true;
  return false;
}

function pickFirstView(input: ScanView | PageScanResult | readonly (ScanView | PageScanResult)[]): ScanView | PageScanResult {
  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new RangeError('compareCrossStateViews requires at least one view in before/after');
    }
    return input[0];
  }
  return input as ScanView | PageScanResult;
}

function collectAtomsFromView(view: ScanView | PageScanResult): readonly VisualAtom[] {
  const byId = new Map<string, VisualAtom>();
  const findings = view.analysis?.findings ?? [];
  for (const f of findings) {
    if (f.subject && !byId.has(f.subject.id)) byId.set(f.subject.id, f.subject);
    if (f.anchor && !byId.has(f.anchor.id)) byId.set(f.anchor.id, f.anchor);
  }
  const decisions = view.analysis?.decisions ?? [];
  for (const d of decisions) {
    if (d.atomId && !byId.has(d.atomId)) {
      byId.set(d.atomId, {
        id: d.atomId,
        kind: d.kind,
        tag: d.kind,
        label: d.label,
        selector: d.selector,
        ...(d.testId ? { testId: d.testId } : {}),
        regionId: 'main',
        ancestorAtomIds: [],
        rect: d.rect,
      });
    }
  }
  return [...byId.values()];
}

function isChromeAtom(atom: VisualAtom, viewportHeight: number): boolean {
  if (atom.inNavContainer || atom.inPageHeader) return true;
  if (atom.kind === 'control' && atom.rect.top <= 96) return true;
  if (atom.kind === 'control' && atom.rect.bottom >= viewportHeight - 96) return true;
  return false;
}

function normalizeAnchorDeclarations(
  raw: CrossStateDiffOptions['anchors'],
): Map<string, CrossStateAnchorDeclaration> | undefined {
  if (!raw || raw.length === 0) return undefined;
  const map = new Map<string, CrossStateAnchorDeclaration>();
  for (const entry of raw.slice(0, MAX_ANCHOR_STABILITY_TARGETS)) {
    if (typeof entry === 'string') {
      const k = entry.trim();
      if (k) map.set(k, { stableKey: k });
    } else if (entry && typeof entry === 'object') {
      const k = readOwn<unknown>(entry, 'stableKey');
      if (typeof k === 'string' && k.trim()) {
        map.set(k.trim(), {
          stableKey: k.trim(),
          roleKind: readOwn<AnchorTargetRole>(entry, 'roleKind'),
          anchorEdge: readOwn<AnchorEdgeMode>(entry, 'anchorEdge'),
        });
      }
    }
  }
  return map.size > 0 ? map : undefined;
}

function buildStateSnapshotsFromViews(
  before: ScanView | PageScanResult,
  after: ScanView | PageScanResult,
  restored: (ScanView | PageScanResult) | undefined,
  options: CrossStateDiffOptions,
): {
  readonly stateA: AnchorStateSnapshot;
  readonly stateB: AnchorStateSnapshot;
  readonly stateAPrime?: AnchorStateSnapshot;
} {
  const atomsA = collectAtomsFromView(before);
  const atomsB = collectAtomsFromView(after);
  const atomsP = restored ? collectAtomsFromView(restored) : undefined;
  const unit: CoordUnit = before.unit ?? after.unit ?? 'px';
  const dir: LayoutDirection = options.direction ?? 'ltr';

  const declaredAnchors = normalizeAnchorDeclarations(options.anchors);
  const declaredLandmarks =
    options.landmarkKeys && options.landmarkKeys.length > 0
      ? new Set(options.landmarkKeys.map((k) => k.trim()).filter(Boolean).slice(0, MAX_ANCHOR_LANDMARKS))
      : undefined;

  const anchorSet = new Set<string>();
  const toAnchorSnap = (
    atom: VisualAtom,
    key: string,
    decl?: CrossStateAnchorDeclaration,
    vh = before.viewport.height,
  ): AnchorTargetSnapshot => ({
    stableKey: key,
    atomId: atom.id,
    selector: atom.selector,
    ...(atom.label ? { label: atom.label } : {}),
    roleKind:
      decl?.roleKind ??
      (options.scenario === 'keyboard' || isChromeAtom(atom, vh)
        ? 'chrome-action'
        : options.scenario === 'disclosure'
          ? 'disclosure-toggle'
          : 'declared-anchor'),
    ...(decl?.anchorEdge ? { anchorEdge: decl.anchorEdge } : {}),
    rect: atom.rect,
  });

  const anchorsA: AnchorTargetSnapshot[] = [];
  const anchorsB: AnchorTargetSnapshot[] = [];
  const anchorsP: AnchorTargetSnapshot[] = [];

  if (declaredAnchors) {
    for (const [key, decl] of declaredAnchors) {
      anchorSet.add(key);
      for (const atom of atomsA) {
        if (matchesDeclaredKey(atom, key)) anchorsA.push(toAnchorSnap(atom, key, decl, before.viewport.height));
      }
      for (const atom of atomsB) {
        if (matchesDeclaredKey(atom, key)) anchorsB.push(toAnchorSnap(atom, key, decl, after.viewport.height));
      }
      if (atomsP) {
        for (const atom of atomsP) {
          if (matchesDeclaredKey(atom, key)) anchorsP.push(toAnchorSnap(atom, key, decl, restored!.viewport.height));
        }
      }
    }
  } else {
    // Auto-select up to 16 matched controls with stable identity that are chrome actions or moved across states.
    const byKeyB = new Map<string, VisualAtom>();
    for (const b of atomsB) {
      const k = stableKeyOfAtom(b);
      if (!byKeyB.has(k)) byKeyB.set(k, b);
    }
    const candidates: Array<{ readonly key: string; readonly a: VisualAtom; readonly b: VisualAtom }> = [];
    for (const a of atomsA) {
      if (a.kind !== 'control') continue;
      const k = stableKeyOfAtom(a);
      const b = byKeyB.get(k);
      if (!b) continue;
      const moved =
        Math.abs(b.rect.left - a.rect.left) > 4 ||
        Math.abs(b.rect.top - a.rect.top) > 4;
      if (moved || isChromeAtom(a, before.viewport.height)) {
        candidates.push({ key: k, a, b });
      }
      if (candidates.length >= MAX_ANCHOR_STABILITY_TARGETS) break;
    }
    for (const c of candidates) {
      anchorSet.add(c.key);
      anchorsA.push(toAnchorSnap(c.a, c.key, undefined, before.viewport.height));
      anchorsB.push(toAnchorSnap(c.b, c.key, undefined, after.viewport.height));
      if (atomsP) {
        for (const p of atomsP) {
          if (stableKeyOfAtom(p) === c.key) {
            anchorsP.push(toAnchorSnap(p, c.key, undefined, restored!.viewport.height));
          }
        }
      }
    }
  }

  const buildLandmarks = (atoms: readonly VisualAtom[]): AnchorLandmark[] => {
    const out: AnchorLandmark[] = [];
    if (declaredLandmarks) {
      for (const atom of atoms) {
        for (const k of declaredLandmarks) {
          if (matchesDeclaredKey(atom, k)) {
            out.push({ id: k, rect: atom.rect });
            break;
          }
        }
        if (out.length >= MAX_ANCHOR_LANDMARKS) break;
      }
      return out;
    }
    for (const atom of atoms) {
      const k = stableKeyOfAtom(atom);
      if (anchorSet.has(k)) continue;
      if (atom.kind === 'heading' || atom.kind === 'card' || atom.kind === 'table' || atom.inPageHeader || atom.inNavContainer) {
        out.push({ id: k, rect: atom.rect });
      }
      if (out.length >= MAX_ANCHOR_LANDMARKS) break;
    }
    if (out.length < 2) {
      for (const atom of atoms) {
        const k = stableKeyOfAtom(atom);
        if (anchorSet.has(k) || out.some((l) => l.id === k)) continue;
        out.push({ id: k, rect: atom.rect });
        if (out.length >= MAX_ANCHOR_LANDMARKS) break;
      }
    }
    return out;
  };

  const stateA: AnchorStateSnapshot = {
    viewport: { width: before.viewport.width, height: before.viewport.height },
    direction: dir,
    unit,
    keyboardVisible: options.keyboardBefore,
    landmarks: buildLandmarks(atomsA),
    anchors: anchorsA,
  };
  const stateB: AnchorStateSnapshot = {
    viewport: { width: after.viewport.width, height: after.viewport.height },
    direction: dir,
    unit,
    keyboardVisible: options.keyboardAfter,
    landmarks: buildLandmarks(atomsB),
    anchors: anchorsB,
  };
  const stateAPrime: AnchorStateSnapshot | undefined = restored
    ? {
        viewport: { width: restored.viewport.width, height: restored.viewport.height },
        direction: dir,
        unit,
        keyboardVisible: options.keyboardBefore,
        landmarks: buildLandmarks(atomsP ?? []),
        anchors: anchorsP,
      }
    : undefined;

  return { stateA, stateB, ...(stateAPrime ? { stateAPrime } : {}) };
}

/**
 * Independent cross-state view comparator (strictly decoupled from regression `diff-core.ts`).
 * Compares explicit paired state snapshots (Web / Android / iOS / macOS) for:
 * - Cross-state anchor coordinate invariance (`anchorStability`)
 * - Optional paired theme-switch regression (`themeSwitch`)
 * Never mutates or relaxes historical regression diff comparability or scheme-lock invariants.
 */
export function compareCrossStateViews(
  beforeInput: ScanView | PageScanResult | readonly (ScanView | PageScanResult)[],
  afterInput: ScanView | PageScanResult | readonly (ScanView | PageScanResult)[],
  options: CrossStateDiffOptions = {},
): CrossStateViewDiffResult {
  const before = pickFirstView(beforeInput);
  const after = pickFirstView(afterInput);
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';
  const beforePlatform: PlatformKind = before.platform ?? 'web';
  const afterPlatform: PlatformKind = after.platform ?? 'web';
  const unit: CoordUnit = before.unit ?? after.unit ?? 'px';

  const { stateA, stateB, stateAPrime } = buildStateSnapshotsFromViews(
    before,
    after,
    options.restoredView,
    options,
  );
  const anchorStability = compareAnchorStability({
    stateA,
    stateB,
    stateAPrime,
    scenario: options.scenario,
    lang,
  });

  const themeSwitch: ThemeSwitchComparison | undefined = options.themeSnapshots
    ? compareThemeSwitch({
        ...options.themeSnapshots,
        lang,
      })
    : after.analysis?.comparisons?.themeSwitch;

  return {
    mode: 'cross-state',
    affectsScore: false,
    affectsGate: false,
    beforePlatform,
    afterPlatform,
    unit,
    anchorStability,
    ...(themeSwitch ? { themeSwitch } : {}),
    summary: {
      anchorDriftCount: anchorStability.drifts.length,
      ambiguousAnchorCount: anchorStability.ambiguousKeys.length,
      themeRegressionCount: themeSwitch?.regressions.length ?? 0,
      frozenSurfaceCount: themeSwitch?.frozenSurfaces.length ?? 0,
    },
  };
}
