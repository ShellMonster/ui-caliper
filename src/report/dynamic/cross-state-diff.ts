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
import {
  isPlainObject,
  readOwn,
  readOwnArrayItem,
  readOwnBoxRect,
  readViewViewport,
  sanitizeOfflineThemeSwitch,
  sanitizeVisualAtom,
} from './cross-state-sanitize.js';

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

const VALID_SCENARIOS = new Set<string>(['disclosure', 'keyboard', 'general']);
const VALID_ROLES = new Set<string>(['disclosure-toggle', 'chrome-action', 'declared-anchor']);
const VALID_EDGES = new Set<string>(['start', 'end', 'center', 'left', 'right']);
const ALLOWED_CROSS_STATE_OPTION_KEYS = new Set<string>([
  'lang',
  'scenario',
  'direction',
  'keyboardBefore',
  'keyboardAfter',
  'anchors',
  'landmarkKeys',
  'restoredView',
  'themeSnapshots',
]);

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

function pickFirstView(
  input: ScanView | PageScanResult | readonly (ScanView | PageScanResult)[],
  label: string,
): ScanView | PageScanResult {
  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new RangeError(`compareCrossStateViews requires at least one view in ${label}`);
    }
    const first = readOwnArrayItem<unknown>(input, 0, label);
    if (!isPlainObject(first)) {
      throw new TypeError(`${label}[0] must be a plain object`);
    }
    return first as unknown as ScanView | PageScanResult;
  }
  if (!isPlainObject(input)) {
    throw new TypeError(`${label} must be a plain object or non-empty array of views`);
  }
  return input as ScanView | PageScanResult;
}

function collectAtomsFromView(view: ScanView | PageScanResult, path: string): readonly VisualAtom[] {
  const byId = new Map<string, VisualAtom>();
  const analysis = readOwn<Record<string, unknown>>(view, 'analysis', `${path}.analysis`);
  const rawFindings = analysis
    ? readOwn<unknown>(analysis, 'findings', `${path}.analysis.findings`)
    : undefined;
  if (Array.isArray(rawFindings)) {
    for (let i = 0; i < rawFindings.length; i++) {
      const f = readOwnArrayItem<unknown>(rawFindings, i, `${path}.analysis.findings`);
      if (!isPlainObject(f)) throw new TypeError(`${path}.analysis.findings[${i}] must be a plain object`);
      const subject = sanitizeVisualAtom(
        readOwn<unknown>(f, 'subject', `${path}.findings[${i}].subject`),
        `${path}.findings[${i}].subject`,
      );
      const anchor = sanitizeVisualAtom(
        readOwn<unknown>(f, 'anchor', `${path}.findings[${i}].anchor`),
        `${path}.findings[${i}].anchor`,
      );
      if (subject && !byId.has(subject.id)) byId.set(subject.id, subject);
      if (anchor && !byId.has(anchor.id)) byId.set(anchor.id, anchor);
    }
  }
  const rawDecisions = analysis
    ? readOwn<unknown>(analysis, 'decisions', `${path}.analysis.decisions`)
    : undefined;
  if (Array.isArray(rawDecisions)) {
    for (let i = 0; i < rawDecisions.length; i++) {
      const d = readOwnArrayItem<unknown>(rawDecisions, i, `${path}.analysis.decisions`);
      if (!isPlainObject(d)) throw new TypeError(`${path}.analysis.decisions[${i}] must be a plain object`);
      const atomId = readOwn<unknown>(d, 'atomId', `${path}.decisions[${i}].atomId`);
      if (typeof atomId === 'string' && atomId && !byId.has(atomId)) {
        const rawKind = readOwn<unknown>(d, 'kind', `${path}.decisions[${i}].kind`);
        const kind: VisualAtom['kind'] =
          rawKind === 'control' || rawKind === 'heading' || rawKind === 'card' || rawKind === 'table'
            ? rawKind
            : 'control';
        const label = readOwn<unknown>(d, 'label', `${path}.decisions[${i}].label`);
        const selector = readOwn<unknown>(d, 'selector', `${path}.decisions[${i}].selector`);
        const testId = readOwn<unknown>(d, 'testId', `${path}.decisions[${i}].testId`);
        const rawRect = readOwn<unknown>(d, 'rect', `${path}.decisions[${i}].rect`);
        if (rawRect !== undefined) {
          const rect = readOwnBoxRect(rawRect, `${path}.decisions[${i}].rect`);
          byId.set(atomId, {
            id: atomId,
            kind,
            tag: kind,
            label: typeof label === 'string' ? label : '',
            selector: typeof selector === 'string' && selector ? selector : atomId,
            ...(typeof testId === 'string' && testId ? { testId } : {}),
            regionId: 'main',
            ancestorAtomIds: [],
            rect,
          });
        }
      }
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
  raw: unknown,
): Map<string, CrossStateAnchorDeclaration> | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new TypeError('options.anchors must be an array');
  }
  if (raw.length > MAX_ANCHOR_STABILITY_TARGETS) {
    throw new RangeError(
      `options.anchors must contain at most ${MAX_ANCHOR_STABILITY_TARGETS} entries`,
    );
  }
  const map = new Map<string, CrossStateAnchorDeclaration>();
  for (let i = 0; i < raw.length; i++) {
    const entry = readOwnArrayItem<unknown>(raw, i, 'options.anchors');
    if (typeof entry === 'string') {
      const k = entry.trim();
      if (!k) throw new RangeError(`options.anchors[${i}] must be a non-empty string`);
      map.set(k, { stableKey: k });
    } else if (isPlainObject(entry)) {
      for (const prop of Object.getOwnPropertyNames(entry)) {
        readOwn<unknown>(entry, prop, `options.anchors[${i}].${prop}`);
        if (prop !== 'stableKey' && prop !== 'roleKind' && prop !== 'anchorEdge') {
          throw new TypeError(`Unknown field options.anchors[${i}].${prop}`);
        }
      }
      const k = readOwn<unknown>(entry, 'stableKey', `options.anchors[${i}].stableKey`);
      if (typeof k !== 'string' || !k.trim()) {
        throw new RangeError(`options.anchors[${i}].stableKey must be a non-empty string`);
      }
      const roleKind = readOwn<unknown>(entry, 'roleKind', `options.anchors[${i}].roleKind`);
      if (roleKind !== undefined && (typeof roleKind !== 'string' || !VALID_ROLES.has(roleKind))) {
        throw new RangeError(`options.anchors[${i}].roleKind is invalid`);
      }
      const anchorEdge = readOwn<unknown>(entry, 'anchorEdge', `options.anchors[${i}].anchorEdge`);
      if (anchorEdge !== undefined && (typeof anchorEdge !== 'string' || !VALID_EDGES.has(anchorEdge))) {
        throw new RangeError(`options.anchors[${i}].anchorEdge is invalid`);
      }
      map.set(k.trim(), {
        stableKey: k.trim(),
        ...(roleKind !== undefined ? { roleKind: roleKind as AnchorTargetRole } : {}),
        ...(anchorEdge !== undefined ? { anchorEdge: anchorEdge as AnchorEdgeMode } : {}),
      });
    } else {
      throw new TypeError(
        `options.anchors[${i}] must be a non-empty string or plain declaration object`,
      );
    }
  }
  return map.size > 0 ? map : undefined;
}

function normalizeLandmarkKeys(raw: unknown): Set<string> | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new TypeError('options.landmarkKeys must be an array');
  }
  if (raw.length > MAX_ANCHOR_LANDMARKS) {
    throw new RangeError(`options.landmarkKeys must contain at most ${MAX_ANCHOR_LANDMARKS} entries`);
  }
  const set = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const entry = readOwnArrayItem<unknown>(raw, i, 'options.landmarkKeys');
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new RangeError(`options.landmarkKeys[${i}] must be a non-empty string`);
    }
    set.add(entry.trim());
  }
  return set.size > 0 ? set : undefined;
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
  const vpA = readViewViewport(before, 'before');
  const vpB = readViewViewport(after, 'after');
  const vpP = restored ? readViewViewport(restored, 'restoredView') : undefined;
  const atomsA = collectAtomsFromView(before, 'before');
  const atomsB = collectAtomsFromView(after, 'after');
  const atomsP = restored ? collectAtomsFromView(restored, 'restoredView') : undefined;
  const unit: CoordUnit =
    readOwn<CoordUnit>(before, 'unit', 'before.unit') ??
    readOwn<CoordUnit>(after, 'unit', 'after.unit') ??
    'px';
  const dir: LayoutDirection = options.direction ?? 'ltr';

  const declaredAnchors = normalizeAnchorDeclarations(options.anchors);
  const declaredLandmarks = normalizeLandmarkKeys(options.landmarkKeys);

  const anchorSet = new Set<string>();
  const toAnchorSnap = (
    atom: VisualAtom,
    key: string,
    decl: CrossStateAnchorDeclaration | undefined,
    vh: number,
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
      let aCount = 0;
      for (const atom of atomsA) {
        if (matchesDeclaredKey(atom, key)) {
          anchorsA.push(toAnchorSnap(atom, key, decl, vpA.height));
          if (++aCount >= 2) break;
        }
      }
      let bCount = 0;
      for (const atom of atomsB) {
        if (matchesDeclaredKey(atom, key)) {
          anchorsB.push(toAnchorSnap(atom, key, decl, vpB.height));
          if (++bCount >= 2) break;
        }
      }
      if (atomsP && vpP) {
        let pCount = 0;
        for (const atom of atomsP) {
          if (matchesDeclaredKey(atom, key)) {
            anchorsP.push(toAnchorSnap(atom, key, decl, vpP.height));
            if (++pCount >= 2) break;
          }
        }
      }
    }
  } else {
    // Auto-select up to 16 distinct keys; always push 2 entries for any duplicated key so
    // `compareAnchorStability` marks it `ambiguous` regardless of position or input ordering.
    const byKeyA = new Map<string, VisualAtom[]>();
    for (const a of atomsA) {
      const k = stableKeyOfAtom(a);
      const list = byKeyA.get(k);
      if (list) list.push(a);
      else byKeyA.set(k, [a]);
    }
    const byKeyB = new Map<string, VisualAtom[]>();
    for (const b of atomsB) {
      const k = stableKeyOfAtom(b);
      const list = byKeyB.get(k);
      if (list) list.push(b);
      else byKeyB.set(k, [b]);
    }
    let selectedKeyCount = 0;
    for (const [k, listA] of byKeyA) {
      if (selectedKeyCount >= MAX_ANCHOR_STABILITY_TARGETS) break;
      if (!listA.some((a) => a.kind === 'control')) continue;
      const listB = byKeyB.get(k);
      if (!listB || listB.length === 0) continue;
      const isDuplicate = listA.length > 1 || listB.length > 1;
      const firstA = listA[0];
      const firstB = listB[0];
      const moved =
        Math.abs(firstB.rect.left - firstA.rect.left) > 4 ||
        Math.abs(firstB.rect.top - firstA.rect.top) > 4;
      if (isDuplicate || moved || isChromeAtom(firstA, vpA.height)) {
        selectedKeyCount++;
        anchorSet.add(k);
        const addA = isDuplicate ? Math.min(2, listA.length) : 1;
        const addB = isDuplicate ? Math.min(2, listB.length) : 1;
        for (let i = 0; i < addA; i++) {
          anchorsA.push(toAnchorSnap(listA[i], k, undefined, vpA.height));
        }
        for (let i = 0; i < addB; i++) {
          anchorsB.push(toAnchorSnap(listB[i], k, undefined, vpB.height));
        }
        if (atomsP && vpP) {
          let pCount = 0;
          for (const p of atomsP) {
            if (stableKeyOfAtom(p) === k) {
              anchorsP.push(toAnchorSnap(p, k, undefined, vpP.height));
              if (++pCount >= 2) break;
            }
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
      if (
        atom.kind === 'heading' ||
        atom.kind === 'card' ||
        atom.kind === 'table' ||
        atom.inPageHeader ||
        atom.inNavContainer
      ) {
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
    viewport: vpA,
    direction: dir,
    unit,
    keyboardVisible: options.keyboardBefore,
    landmarks: buildLandmarks(atomsA),
    anchors: anchorsA,
  };
  const stateB: AnchorStateSnapshot = {
    viewport: vpB,
    direction: dir,
    unit,
    keyboardVisible: options.keyboardAfter,
    landmarks: buildLandmarks(atomsB),
    anchors: anchorsB,
  };
  const stateAPrime: AnchorStateSnapshot | undefined =
    restored && vpP
      ? {
          viewport: vpP,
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
  rawOptions: CrossStateDiffOptions = {},
): CrossStateViewDiffResult {
  if (!isPlainObject(rawOptions)) {
    throw new TypeError('options must be a plain object');
  }
  for (const key of Object.getOwnPropertyNames(rawOptions)) {
    readOwn<unknown>(rawOptions, key, `options.${key}`);
    if (!ALLOWED_CROSS_STATE_OPTION_KEYS.has(key)) {
      throw new TypeError(`Unknown field options.${key}`);
    }
  }
  const rawLang = readOwn<unknown>(rawOptions, 'lang', 'options.lang');
  if (rawLang !== undefined && rawLang !== 'zh' && rawLang !== 'en') {
    throw new RangeError('options.lang must be "zh" or "en"');
  }
  const rawScenario = readOwn<unknown>(rawOptions, 'scenario', 'options.scenario');
  if (rawScenario !== undefined && (typeof rawScenario !== 'string' || !VALID_SCENARIOS.has(rawScenario))) {
    throw new RangeError('options.scenario must be "disclosure", "keyboard", or "general"');
  }
  const rawDirection = readOwn<unknown>(rawOptions, 'direction', 'options.direction');
  if (rawDirection !== undefined && rawDirection !== 'ltr' && rawDirection !== 'rtl') {
    throw new RangeError('options.direction must be "ltr" or "rtl"');
  }
  const rawKbBefore = readOwn<unknown>(rawOptions, 'keyboardBefore', 'options.keyboardBefore');
  if (rawKbBefore !== undefined && typeof rawKbBefore !== 'boolean') {
    throw new TypeError('options.keyboardBefore must be a boolean');
  }
  const rawKbAfter = readOwn<unknown>(rawOptions, 'keyboardAfter', 'options.keyboardAfter');
  if (rawKbAfter !== undefined && typeof rawKbAfter !== 'boolean') {
    throw new TypeError('options.keyboardAfter must be a boolean');
  }
  const rawAnchors = readOwn<unknown>(rawOptions, 'anchors', 'options.anchors');
  const rawLandmarkKeys = readOwn<unknown>(rawOptions, 'landmarkKeys', 'options.landmarkKeys');
  const rawRestoredView = readOwn<unknown>(rawOptions, 'restoredView', 'options.restoredView');
  if (rawRestoredView !== undefined && !isPlainObject(rawRestoredView)) {
    throw new TypeError('options.restoredView must be a plain object');
  }
  const rawThemeSnapshots = readOwn<unknown>(rawOptions, 'themeSnapshots', 'options.themeSnapshots');
  let cleanThemeSnapshots: CrossStateDiffOptions['themeSnapshots'];
  if (rawThemeSnapshots !== undefined) {
    if (!isPlainObject(rawThemeSnapshots)) {
      throw new TypeError('options.themeSnapshots must be a plain object');
    }
    cleanThemeSnapshots = {
      coldLight: readOwn<ThemeStateSnapshot>(rawThemeSnapshots, 'coldLight', 'options.themeSnapshots.coldLight')!,
      liveDark: readOwn<ThemeStateSnapshot>(rawThemeSnapshots, 'liveDark', 'options.themeSnapshots.liveDark')!,
      restoredLight: readOwn<ThemeStateSnapshot>(rawThemeSnapshots, 'restoredLight', 'options.themeSnapshots.restoredLight'),
      coldDark: readOwn<ThemeStateSnapshot>(rawThemeSnapshots, 'coldDark', 'options.themeSnapshots.coldDark'),
    };
  }

  const options: CrossStateDiffOptions = {
    ...(rawLang !== undefined ? { lang: rawLang } : {}),
    ...(rawScenario !== undefined ? { scenario: rawScenario as AnchorScenario } : {}),
    ...(rawDirection !== undefined ? { direction: rawDirection } : {}),
    ...(rawKbBefore !== undefined ? { keyboardBefore: rawKbBefore } : {}),
    ...(rawKbAfter !== undefined ? { keyboardAfter: rawKbAfter } : {}),
    ...(rawAnchors !== undefined ? { anchors: rawAnchors as CrossStateDiffOptions['anchors'] } : {}),
    ...(rawLandmarkKeys !== undefined ? { landmarkKeys: rawLandmarkKeys as readonly string[] } : {}),
    ...(rawRestoredView !== undefined ? { restoredView: rawRestoredView as unknown as ScanView | PageScanResult } : {}),
    ...(cleanThemeSnapshots !== undefined ? { themeSnapshots: cleanThemeSnapshots } : {}),
  };

  const before = pickFirstView(beforeInput, 'before');
  const after = pickFirstView(afterInput, 'after');
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';
  const beforePlatform: PlatformKind = readOwn<PlatformKind>(before, 'platform', 'before.platform') ?? 'web';
  const afterPlatform: PlatformKind = readOwn<PlatformKind>(after, 'platform', 'after.platform') ?? 'web';
  const unit: CoordUnit =
    readOwn<CoordUnit>(before, 'unit', 'before.unit') ??
    readOwn<CoordUnit>(after, 'unit', 'after.unit') ??
    'px';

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

  let themeSwitch: ThemeSwitchComparison | undefined;
  if (options.themeSnapshots) {
    themeSwitch = compareThemeSwitch({
      ...options.themeSnapshots,
      lang,
    });
  } else {
    const afterAnalysis = readOwn<Record<string, unknown>>(after, 'analysis', 'after.analysis');
    const afterComparisons = afterAnalysis
      ? readOwn<Record<string, unknown>>(afterAnalysis, 'comparisons', 'after.analysis.comparisons')
      : undefined;
    const rawOfflineThemeSwitch = afterComparisons
      ? readOwn<unknown>(afterComparisons, 'themeSwitch', 'after.analysis.comparisons.themeSwitch')
      : undefined;
    if (rawOfflineThemeSwitch !== undefined) {
      themeSwitch = sanitizeOfflineThemeSwitch(rawOfflineThemeSwitch);
    }
  }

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
