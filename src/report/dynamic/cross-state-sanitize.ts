import type {
  ThemeSwitchClassification,
  ThemeSwitchComparison,
  ThemeSwitchSkipReason,
  ThemeSwitchTargetFinding,
} from '../../core/dynamic/theme-regression.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { BoxRect } from '../../core/types/bounds.js';

const VALID_THEME_SKIP_REASONS = new Set<string>([
  'dark-scheme-unsupported',
  'restoration-failed',
  'insufficient-targets',
  'invalid-input',
  'probe-failed',
]);

const VALID_THEME_CLASSIFICATIONS = new Set<string>([
  'live-switch-only-regression',
  'dark-theme-inherent-failure',
  'live-switch-unverified-regression',
  'frozen-light-surface',
  'ambiguous',
]);

const VALID_ATOM_KINDS = new Set<string>(['control', 'heading', 'card', 'table']);

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function readOwn<T>(obj: unknown, key: string, path = key): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property "${path}" is not allowed`);
  }
  return desc.value as T;
}

export function readOwnArrayItem<T>(arr: readonly unknown[], idx: number, path: string): T {
  const desc = Object.getOwnPropertyDescriptor(arr, String(idx));
  if (!desc) {
    throw new TypeError(`Missing or inherited array element at ${path}[${idx}]`);
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor array element at ${path}[${idx}] is not allowed`);
  }
  return desc.value as T;
}

function readFiniteNum(obj: Record<string, unknown>, key: string, path: string): number {
  const v = readOwn<unknown>(obj, key, `${path}.${key}`);
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new RangeError(`${path}.${key} must be a finite number`);
  }
  return v;
}

function readOptionalFiniteNum(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): number | undefined {
  const v = readOwn<unknown>(obj, key, `${path}.${key}`);
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new RangeError(`${path}.${key} must be a finite number`);
  }
  return v;
}

function readOptionalUnitInterval(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): number | undefined {
  const v = readOptionalFiniteNum(obj, key, path);
  if (v !== undefined && (v < 0 || v > 1)) {
    throw new RangeError(`${path}.${key} must be in [0, 1]`);
  }
  return v;
}

function readOptionalRgb(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): readonly [number, number, number] | undefined {
  const v = readOwn<unknown>(obj, key, `${path}.${key}`);
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`${path}.${key} must be an RGB triplet`);
  }
  const r = readOwnArrayItem<unknown>(v, 0, `${path}.${key}`);
  const g = readOwnArrayItem<unknown>(v, 1, `${path}.${key}`);
  const b = readOwnArrayItem<unknown>(v, 2, `${path}.${key}`);
  if (
    typeof r !== 'number' || !Number.isFinite(r) || r < 0 || r > 255 ||
    typeof g !== 'number' || !Number.isFinite(g) || g < 0 || g > 255 ||
    typeof b !== 'number' || !Number.isFinite(b) || b < 0 || b > 255
  ) {
    throw new RangeError(`${path}.${key} channels must be finite numbers in [0, 255]`);
  }
  return [r, g, b];
}

export function readOwnBoxRect(raw: unknown, path: string): BoxRect {
  if (!isPlainObject(raw)) {
    throw new TypeError(`${path} must be a plain BoxRect object`);
  }
  const left = readFiniteNum(raw, 'left', path);
  const top = readFiniteNum(raw, 'top', path);
  const right = readFiniteNum(raw, 'right', path);
  const bottom = readFiniteNum(raw, 'bottom', path);
  const width = readFiniteNum(raw, 'width', path);
  const height = readFiniteNum(raw, 'height', path);
  if (width < 0 || height < 0) {
    throw new RangeError(`${path} width and height must be non-negative`);
  }
  const midX = readOptionalFiniteNum(raw, 'midX', path) ?? (left + right) / 2;
  const midY = readOptionalFiniteNum(raw, 'midY', path) ?? (top + bottom) / 2;
  return { left, top, right, bottom, width, height, midX, midY };
}

export function readViewViewport(
  view: unknown,
  path: string,
): { readonly width: number; readonly height: number } {
  const vp = readOwn<unknown>(view, 'viewport', `${path}.viewport`);
  if (!isPlainObject(vp)) {
    throw new TypeError(`${path}.viewport must be a plain object`);
  }
  const width = readFiniteNum(vp, 'width', `${path}.viewport`);
  const height = readFiniteNum(vp, 'height', `${path}.viewport`);
  if (width <= 0 || height <= 0) {
    throw new RangeError(`${path}.viewport width and height must be positive finite numbers`);
  }
  return { width, height };
}

export function sanitizeVisualAtom(raw: unknown, path: string): VisualAtom | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    throw new TypeError(`${path} must be a plain object`);
  }
  const id = readOwn<unknown>(raw, 'id', `${path}.id`);
  if (typeof id !== 'string' || !id) {
    throw new TypeError(`${path}.id must be a non-empty string`);
  }
  const rawKind = readOwn<unknown>(raw, 'kind', `${path}.kind`);
  const kind: VisualAtom['kind'] =
    typeof rawKind === 'string' && VALID_ATOM_KINDS.has(rawKind)
      ? (rawKind as VisualAtom['kind'])
      : 'control';
  const rawTag = readOwn<unknown>(raw, 'tag', `${path}.tag`);
  const rawLabel = readOwn<unknown>(raw, 'label', `${path}.label`);
  const rawSelector = readOwn<unknown>(raw, 'selector', `${path}.selector`);
  const rawTestId = readOwn<unknown>(raw, 'testId', `${path}.testId`);
  const rawDomNodeId = readOwn<unknown>(raw, 'domNodeId', `${path}.domNodeId`);
  const rawRegionId = readOwn<unknown>(raw, 'regionId', `${path}.regionId`);
  const inNavContainer = readOwn<unknown>(raw, 'inNavContainer', `${path}.inNavContainer`);
  const inPageHeader = readOwn<unknown>(raw, 'inPageHeader', `${path}.inPageHeader`);
  const rect = readOwnBoxRect(readOwn<unknown>(raw, 'rect', `${path}.rect`), `${path}.rect`);

  return {
    id,
    kind,
    tag: typeof rawTag === 'string' && rawTag ? rawTag : kind,
    label: typeof rawLabel === 'string' ? rawLabel : '',
    selector: typeof rawSelector === 'string' && rawSelector ? rawSelector : id,
    ...(typeof rawTestId === 'string' && rawTestId ? { testId: rawTestId } : {}),
    ...(typeof rawDomNodeId === 'string' && rawDomNodeId ? { domNodeId: rawDomNodeId } : {}),
    regionId: typeof rawRegionId === 'string' && rawRegionId ? rawRegionId : 'main',
    ancestorAtomIds: [],
    ...(inNavContainer === true ? { inNavContainer: true } : {}),
    ...(inPageHeader === true ? { inPageHeader: true } : {}),
    rect,
  };
}

function sanitizeThemeTargetFinding(raw: unknown, path: string): ThemeSwitchTargetFinding {
  if (!isPlainObject(raw)) throw new RangeError(`${path} must be a plain object`);
  const stableKey = readOwn<unknown>(raw, 'stableKey', `${path}.stableKey`);
  const selector = readOwn<unknown>(raw, 'selector', `${path}.selector`);
  const label = readOwn<unknown>(raw, 'label', `${path}.label`);
  const classification = readOwn<unknown>(raw, 'classification', `${path}.classification`);
  const message = readOwn<unknown>(raw, 'message', `${path}.message`);
  if (typeof stableKey !== 'string' || !stableKey.trim()) {
    throw new RangeError(`${path}.stableKey must be a non-empty string`);
  }
  if (typeof selector !== 'string' || !selector.trim()) {
    throw new RangeError(`${path}.selector must be a non-empty string`);
  }
  if (label !== undefined && typeof label !== 'string') {
    throw new RangeError(`${path}.label must be a string`);
  }
  if (typeof classification !== 'string' || !VALID_THEME_CLASSIFICATIONS.has(classification)) {
    throw new RangeError(`${path}.classification is invalid`);
  }
  if (typeof message !== 'string') {
    throw new RangeError(`${path}.message must be a string`);
  }
  const contrastThreshold = readOptionalFiniteNum(raw, 'contrastThreshold', path);
  const lightContrastRatio = readOptionalFiniteNum(raw, 'lightContrastRatio', path);
  const liveDarkContrastRatio = readOptionalFiniteNum(raw, 'liveDarkContrastRatio', path);
  const coldDarkContrastRatio = readOptionalFiniteNum(raw, 'coldDarkContrastRatio', path);
  const restoredLightContrastRatio = readOptionalFiniteNum(raw, 'restoredLightContrastRatio', path);
  const contrastDrop = readOptionalFiniteNum(raw, 'contrastDrop', path);
  const bgRgbLight = readOptionalRgb(raw, 'bgRgbLight', path);
  const bgRgbLiveDark = readOptionalRgb(raw, 'bgRgbLiveDark', path);
  const bgRgbColdDark = readOptionalRgb(raw, 'bgRgbColdDark', path);
  const bgRgbDelta = readOptionalFiniteNum(raw, 'bgRgbDelta', path);
  return {
    stableKey,
    selector,
    ...(label !== undefined ? { label } : {}),
    classification: classification as ThemeSwitchClassification,
    ...(lightContrastRatio !== undefined ? { lightContrastRatio } : {}),
    ...(liveDarkContrastRatio !== undefined ? { liveDarkContrastRatio } : {}),
    ...(coldDarkContrastRatio !== undefined ? { coldDarkContrastRatio } : {}),
    ...(restoredLightContrastRatio !== undefined ? { restoredLightContrastRatio } : {}),
    ...(contrastThreshold !== undefined ? { contrastThreshold } : {}),
    ...(contrastDrop !== undefined ? { contrastDrop } : {}),
    ...(bgRgbLight ? { bgRgbLight } : {}),
    ...(bgRgbLiveDark ? { bgRgbLiveDark } : {}),
    ...(bgRgbColdDark ? { bgRgbColdDark } : {}),
    ...(bgRgbDelta !== undefined ? { bgRgbDelta } : {}),
    message,
  };
}

/**
 * Strictly validates and reconstructs an offline `ThemeSwitchComparison`:
 * - Enforces `affectsScore: false` and `affectsGate: false`.
 * - Preserves valid optional `canvasLuminanceColdDark` and `canvasLuminanceRestoredLight`.
 * - Recomputes `summary` directly from validated arrays and rejects forged counts.
 */
export function sanitizeOfflineThemeSwitch(raw: unknown): ThemeSwitchComparison {
  if (!isPlainObject(raw)) {
    throw new RangeError('after.analysis.comparisons.themeSwitch must be a plain object');
  }
  const affectsScore = readOwn<unknown>(raw, 'affectsScore', 'themeSwitch.affectsScore');
  const affectsGate = readOwn<unknown>(raw, 'affectsGate', 'themeSwitch.affectsGate');
  if (affectsScore !== undefined && affectsScore !== false) {
    throw new RangeError('themeSwitch.affectsScore must be false');
  }
  if (affectsGate !== undefined && affectsGate !== false) {
    throw new RangeError('themeSwitch.affectsGate must be false');
  }
  const state = readOwn<unknown>(raw, 'state', 'themeSwitch.state');
  if (state !== 'measured' && state !== 'skipped') {
    throw new RangeError('themeSwitch.state must be "measured" or "skipped"');
  }
  const skipReason = readOwn<unknown>(raw, 'skipReason', 'themeSwitch.skipReason');
  if (
    skipReason !== undefined &&
    (typeof skipReason !== 'string' || !VALID_THEME_SKIP_REASONS.has(skipReason))
  ) {
    throw new RangeError('themeSwitch.skipReason is invalid');
  }
  const canvasLuminanceLight = readFiniteNum(raw, 'canvasLuminanceLight', 'themeSwitch');
  const canvasLuminanceLiveDark = readFiniteNum(raw, 'canvasLuminanceLiveDark', 'themeSwitch');
  const canvasLuminanceDelta = readFiniteNum(raw, 'canvasLuminanceDelta', 'themeSwitch');
  const canvasLuminanceColdDark = readOptionalUnitInterval(
    raw,
    'canvasLuminanceColdDark',
    'themeSwitch',
  );
  const canvasLuminanceRestoredLight = readOptionalUnitInterval(
    raw,
    'canvasLuminanceRestoredLight',
    'themeSwitch',
  );
  const evaluatedTargets = readFiniteNum(raw, 'evaluatedTargets', 'themeSwitch');
  if (!Number.isInteger(evaluatedTargets) || evaluatedTargets < 0) {
    throw new RangeError('themeSwitch.evaluatedTargets must be a non-negative integer');
  }

  const rawAmbig = readOwn<unknown>(raw, 'ambiguousKeys', 'themeSwitch.ambiguousKeys');
  if (!Array.isArray(rawAmbig)) {
    throw new RangeError('themeSwitch.ambiguousKeys must be an array');
  }
  const ambiguousKeys: string[] = [];
  for (let i = 0; i < rawAmbig.length; i++) {
    const k = readOwnArrayItem<unknown>(rawAmbig, i, 'themeSwitch.ambiguousKeys');
    if (typeof k !== 'string') throw new RangeError(`themeSwitch.ambiguousKeys[${i}] must be a string`);
    ambiguousKeys.push(k);
  }

  const rawRegs = readOwn<unknown>(raw, 'regressions', 'themeSwitch.regressions');
  if (!Array.isArray(rawRegs)) {
    throw new RangeError('themeSwitch.regressions must be an array');
  }
  const regressions: ThemeSwitchTargetFinding[] = [];
  for (let i = 0; i < rawRegs.length; i++) {
    regressions.push(
      sanitizeThemeTargetFinding(
        readOwnArrayItem<unknown>(rawRegs, i, 'themeSwitch.regressions'),
        `themeSwitch.regressions[${i}]`,
      ),
    );
  }

  const rawFrozen = readOwn<unknown>(raw, 'frozenSurfaces', 'themeSwitch.frozenSurfaces');
  if (!Array.isArray(rawFrozen)) {
    throw new RangeError('themeSwitch.frozenSurfaces must be an array');
  }
  const frozenSurfaces: ThemeSwitchTargetFinding[] = [];
  for (let i = 0; i < rawFrozen.length; i++) {
    frozenSurfaces.push(
      sanitizeThemeTargetFinding(
        readOwnArrayItem<unknown>(rawFrozen, i, 'themeSwitch.frozenSurfaces'),
        `themeSwitch.frozenSurfaces[${i}]`,
      ),
    );
  }

  const recomputedSummary = {
    liveSwitchOnlyCount: regressions.filter((r) => r.classification === 'live-switch-only-regression').length,
    darkThemeInherentCount: regressions.filter((r) => r.classification === 'dark-theme-inherent-failure').length,
    unverifiedRegressionCount: regressions.filter((r) => r.classification === 'live-switch-unverified-regression').length,
    frozenSurfaceCount: frozenSurfaces.length,
    ambiguousCount: ambiguousKeys.length,
  };

  const rawSummary = readOwn<unknown>(raw, 'summary', 'themeSwitch.summary');
  if (!isPlainObject(rawSummary)) {
    throw new RangeError('themeSwitch.summary must be a plain object');
  }
  for (const [k, expected] of Object.entries(recomputedSummary)) {
    const provided = readFiniteNum(rawSummary, k, 'themeSwitch.summary');
    if (!Number.isInteger(provided) || provided !== expected) {
      throw new RangeError(
        `themeSwitch.summary.${k} (${provided}) does not match validated payload (${expected})`,
      );
    }
  }

  const message = readOwn<unknown>(raw, 'message', 'themeSwitch.message');
  if (typeof message !== 'string') {
    throw new RangeError('themeSwitch.message must be a string');
  }
  return {
    affectsScore: false,
    affectsGate: false,
    state,
    ...(skipReason ? { skipReason: skipReason as ThemeSwitchSkipReason } : {}),
    canvasLuminanceLight,
    canvasLuminanceLiveDark,
    canvasLuminanceDelta,
    ...(canvasLuminanceColdDark !== undefined ? { canvasLuminanceColdDark } : {}),
    ...(canvasLuminanceRestoredLight !== undefined ? { canvasLuminanceRestoredLight } : {}),
    evaluatedTargets,
    ambiguousKeys,
    regressions,
    frozenSurfaces,
    summary: recomputedSummary,
    message,
  };
}
