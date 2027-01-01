import { relativeLuminance, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import {
  minimumContrastForFont,
  reportedContrastRatio,
} from '../optical/contrast-wcag.js';
import { compareCanonicalStrings } from '../order.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit, ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';

export const MAX_THEME_SWITCH_TARGETS = 32;
export const MIN_THEME_CANVAS_LUMINANCE_DROP = 0.25;
export const MAX_DARK_CANVAS_LUMINANCE = 0.3;
export const MAX_RESTORATION_LUMINANCE_DRIFT = 0.2;
export const MIN_CONTRAST_REGRESSION_DROP = 1.2;
export const FROZEN_LIGHT_SURFACE_MIN_LUMINANCE = 0.7;
export const FROZEN_SURFACE_MAX_RGB_DELTA = 15;

/**
 * Single source of truth for cross-context & live-switch stable target identity.
 * Ensures cold light (`A`), live dark (`B`), restored light (`A'`), and independent
 * cold dark (`C`) produce identical keys for the same element regardless of whether
 * a per-page `sweepSessionId` (`domNodeId`) was attached.
 */
export function resolveThemeTargetStableKey(
  atom: Readonly<{
    readonly testId?: string;
    readonly selector?: string;
    readonly domNodeId?: string;
  }>,
): string {
  if (typeof atom.testId === 'string' && atom.testId.trim().length > 0) {
    return `testId:${atom.testId.trim()}`;
  }
  if (typeof atom.selector === 'string' && atom.selector.trim().length > 0) {
    return `sel:${atom.selector.trim()}`;
  }
  if (typeof atom.domNodeId === 'string' && atom.domNodeId.trim().length > 0) {
    return `dom:${atom.domNodeId.trim()}`;
  }
  return 'sel:unknown';
}

export type RgbTriplet = readonly [number, number, number];

export interface ThemeStateTargetSummary {
  readonly stableKey: string;
  readonly atomId: string;
  readonly selector: string;
  readonly label?: string;
  readonly kind: 'control' | 'heading' | 'card' | 'table';
  readonly subKind?: VisualAtom['subKind'];
  readonly role?: string;
  readonly rect: BoxRect;
  readonly isDisabled?: boolean;
  readonly isGraphicControl?: boolean;
  readonly fontSizePx?: number;
  readonly fontWeight?: number;
  /** Unrounded measured WCAG contrast ratio when available. */
  readonly contrastRatio?: number;
  /** Applicable WCAG contrast threshold (4.5 normal, 3.0 large/graphic). */
  readonly contrastThreshold?: number;
  /** Explicit pass witness (e.g. from `contrastPassedAtomIds`). */
  readonly contrastPassed?: boolean;
  /** Explicit fail witness (e.g. from `low-contrast-text` finding). */
  readonly contrastFailed?: boolean;
  /** Measured background RGB `[r, g, b]` in 0..255. */
  readonly bgRgb?: RgbTriplet;
  /** Measured foreground RGB `[r, g, b]` in 0..255. */
  readonly fgRgb?: RgbTriplet;
}

export interface ThemeStateSnapshot {
  readonly scheme: 'light' | 'dark';
  readonly unit: CoordUnit;
  readonly canvasLuminance: number;
  readonly targets: readonly ThemeStateTargetSummary[];
  readonly truncated?: boolean;
}

export interface ThemeSwitchRegressionInput {
  /** A: cold-start light baseline */
  readonly coldLight: ThemeStateSnapshot;
  /** B: same-page live-switched dark frame */
  readonly liveDark: ThemeStateSnapshot;
  /** A': restored light frame after live switch (verifies reversibility) */
  readonly restoredLight?: ThemeStateSnapshot;
  /** C: independent cold-start dark baseline (separates live-switch-only vs dark-theme-inherent) */
  readonly coldDark?: ThemeStateSnapshot;
  readonly lang?: ReportLang;
}

export type ThemeSwitchClassification =
  | 'live-switch-only-regression'
  | 'dark-theme-inherent-failure'
  | 'live-switch-unverified-regression'
  | 'frozen-light-surface'
  | 'ambiguous';

export interface ThemeSwitchTargetFinding {
  readonly stableKey: string;
  readonly selector: string;
  readonly label?: string;
  readonly classification: ThemeSwitchClassification;
  readonly lightContrastRatio?: number;
  readonly liveDarkContrastRatio?: number;
  readonly coldDarkContrastRatio?: number;
  readonly restoredLightContrastRatio?: number;
  readonly contrastThreshold?: number;
  readonly contrastDrop?: number;
  readonly bgRgbLight?: RgbTriplet;
  readonly bgRgbLiveDark?: RgbTriplet;
  readonly bgRgbColdDark?: RgbTriplet;
  readonly bgRgbDelta?: number;
  readonly message: string;
}

export type ThemeSwitchSkipReason =
  | 'dark-scheme-unsupported'
  | 'restoration-failed'
  | 'insufficient-targets'
  | 'invalid-input'
  | 'probe-failed';

export interface ThemeSwitchComparison {
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly state: 'measured' | 'skipped';
  readonly skipReason?: ThemeSwitchSkipReason;
  readonly canvasLuminanceLight: number;
  readonly canvasLuminanceLiveDark: number;
  readonly canvasLuminanceDelta: number;
  readonly canvasLuminanceColdDark?: number;
  readonly canvasLuminanceRestoredLight?: number;
  readonly evaluatedTargets: number;
  readonly ambiguousKeys: readonly string[];
  readonly regressions: readonly ThemeSwitchTargetFinding[];
  readonly frozenSurfaces: readonly ThemeSwitchTargetFinding[];
  readonly summary: Readonly<{
    readonly liveSwitchOnlyCount: number;
    readonly darkThemeInherentCount: number;
    readonly unverifiedRegressionCount: number;
    readonly frozenSurfaceCount: number;
    readonly ambiguousCount: number;
  }>;
  readonly message: string;
}

function readOwn<T>(obj: unknown, key: string, path = key): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property "${path}" is not allowed`);
  }
  return desc.value as T;
}

function readOwnArrayItem<T>(arr: readonly unknown[], index: number, path: string): T {
  const desc = Object.getOwnPropertyDescriptor(arr, String(index));
  if (!desc) {
    throw new TypeError(`Missing or inherited array element at ${path}[${index}]`);
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor array element at ${path}[${index}] is not allowed`);
  }
  return desc.value as T;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isValidRgb(v: unknown): v is RgbTriplet {
  if (!Array.isArray(v) || v.length !== 3) return false;
  for (let i = 0; i < 3; i++) {
    const ch = readOwn<unknown>(v, String(i));
    if (typeof ch !== 'number' || !Number.isFinite(ch) || ch < 0 || ch > 255) return false;
  }
  return true;
}

function isValidBoxRect(v: unknown): v is BoxRect {
  if (!isPlainObject(v)) return false;
  const left = readOwn<unknown>(v, 'left');
  const top = readOwn<unknown>(v, 'top');
  const right = readOwn<unknown>(v, 'right');
  const bottom = readOwn<unknown>(v, 'bottom');
  const width = readOwn<unknown>(v, 'width');
  const height = readOwn<unknown>(v, 'height');
  return (
    typeof left === 'number' &&
    Number.isFinite(left) &&
    typeof top === 'number' &&
    Number.isFinite(top) &&
    typeof right === 'number' &&
    Number.isFinite(right) &&
    typeof bottom === 'number' &&
    Number.isFinite(bottom) &&
    typeof width === 'number' &&
    Number.isFinite(width) &&
    width >= 0 &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height >= 0
  );
}

function validateSnapshot(snap: unknown, name: string): ThemeStateSnapshot {
  if (!isPlainObject(snap)) {
    throw new TypeError(`${name} must be a plain object`);
  }
  const scheme = readOwn<unknown>(snap, 'scheme');
  if (scheme !== 'light' && scheme !== 'dark') {
    throw new RangeError(`${name}.scheme must be "light" or "dark"`);
  }
  const unit = readOwn<unknown>(snap, 'unit');
  if (unit !== 'px' && unit !== 'pt' && unit !== 'dp') {
    throw new RangeError(`${name}.unit must be "px", "pt", or "dp"`);
  }
  const canvasLuminance = readOwn<unknown>(snap, 'canvasLuminance');
  if (
    typeof canvasLuminance !== 'number' ||
    !Number.isFinite(canvasLuminance) ||
    canvasLuminance < 0 ||
    canvasLuminance > 1
  ) {
    throw new RangeError(`${name}.canvasLuminance must be a finite number in [0, 1]`);
  }
  const rawTargets = readOwn<unknown>(snap, 'targets', `${name}.targets`);
  if (!Array.isArray(rawTargets)) {
    throw new TypeError(`${name}.targets must be an array`);
  }
  const limit = Math.min(rawTargets.length, MAX_THEME_SWITCH_TARGETS);
  const targets: ThemeStateTargetSummary[] = [];
  for (let i = 0; i < limit; i++) {
    const raw = readOwnArrayItem<unknown>(rawTargets, i, `${name}.targets`);
    if (!isPlainObject(raw)) {
      throw new TypeError(`${name}.targets[${i}] must be a plain object`);
    }
    const stableKey = readOwn<unknown>(raw, 'stableKey');
    const atomId = readOwn<unknown>(raw, 'atomId');
    const selector = readOwn<unknown>(raw, 'selector');
    const kind = readOwn<unknown>(raw, 'kind');
    const rect = readOwn<unknown>(raw, 'rect');
    if (typeof stableKey !== 'string' || !stableKey.trim()) {
      throw new TypeError(`${name}.targets[${i}].stableKey must be a non-empty string`);
    }
    if (typeof atomId !== 'string' || !atomId.trim()) {
      throw new TypeError(`${name}.targets[${i}].atomId must be a non-empty string`);
    }
    if (typeof selector !== 'string' || !selector.trim()) {
      throw new TypeError(`${name}.targets[${i}].selector must be a non-empty string`);
    }
    if (kind !== 'control' && kind !== 'heading' && kind !== 'card' && kind !== 'table') {
      throw new RangeError(`${name}.targets[${i}].kind is invalid`);
    }
    if (!isValidBoxRect(rect)) {
      throw new TypeError(`${name}.targets[${i}].rect must be a valid BoxRect`);
    }
    const contrastRatio = readOwn<unknown>(raw, 'contrastRatio');
    if (
      contrastRatio !== undefined &&
      (typeof contrastRatio !== 'number' || !Number.isFinite(contrastRatio) || contrastRatio < 1 || contrastRatio > 21.1)
    ) {
      throw new RangeError(`${name}.targets[${i}].contrastRatio must be in [1, 21]`);
    }
    const contrastThreshold = readOwn<unknown>(raw, 'contrastThreshold');
    if (
      contrastThreshold !== undefined &&
      (typeof contrastThreshold !== 'number' || !Number.isFinite(contrastThreshold) || contrastThreshold < 1 || contrastThreshold > 21)
    ) {
      throw new RangeError(`${name}.targets[${i}].contrastThreshold must be in [1, 21]`);
    }
    const bgRgb = readOwn<unknown>(raw, 'bgRgb');
    if (bgRgb !== undefined && !isValidRgb(bgRgb)) {
      throw new RangeError(`${name}.targets[${i}].bgRgb must be [r, g, b] in [0, 255]`);
    }
    const fgRgb = readOwn<unknown>(raw, 'fgRgb');
    if (fgRgb !== undefined && !isValidRgb(fgRgb)) {
      throw new RangeError(`${name}.targets[${i}].fgRgb must be [r, g, b] in [0, 255]`);
    }
    const fontSizePx = readOwn<unknown>(raw, 'fontSizePx');
    if (fontSizePx !== undefined && (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx <= 0)) {
      throw new RangeError(`${name}.targets[${i}].fontSizePx must be a positive finite number`);
    }
    const fontWeight = readOwn<unknown>(raw, 'fontWeight');
    if (fontWeight !== undefined && (typeof fontWeight !== 'number' || !Number.isFinite(fontWeight) || fontWeight <= 0)) {
      throw new RangeError(`${name}.targets[${i}].fontWeight must be a positive finite number`);
    }
    targets.push({
      stableKey: stableKey.trim(),
      atomId: atomId.trim(),
      selector: selector.trim(),
      label: typeof readOwn<unknown>(raw, 'label') === 'string' ? readOwn<string>(raw, 'label') : undefined,
      kind,
      subKind: readOwn<VisualAtom['subKind']>(raw, 'subKind'),
      role: typeof readOwn<unknown>(raw, 'role') === 'string' ? readOwn<string>(raw, 'role') : undefined,
      rect,
      isDisabled: readOwn<unknown>(raw, 'isDisabled') === true,
      isGraphicControl: readOwn<unknown>(raw, 'isGraphicControl') === true,
      fontSizePx: fontSizePx as number | undefined,
      fontWeight: fontWeight as number | undefined,
      contrastRatio: contrastRatio as number | undefined,
      contrastThreshold: contrastThreshold as number | undefined,
      contrastPassed: readOwn<unknown>(raw, 'contrastPassed') === true ? true : readOwn<unknown>(raw, 'contrastPassed') === false ? false : undefined,
      contrastFailed: readOwn<unknown>(raw, 'contrastFailed') === true ? true : readOwn<unknown>(raw, 'contrastFailed') === false ? false : undefined,
      bgRgb: bgRgb ? ([bgRgb[0], bgRgb[1], bgRgb[2]] as const) : undefined,
      fgRgb: fgRgb ? ([fgRgb[0], fgRgb[1], fgRgb[2]] as const) : undefined,
    });
  }
  return {
    scheme,
    unit,
    canvasLuminance,
    targets,
    truncated: readOwn<unknown>(snap, 'truncated') === true || rawTargets.length > MAX_THEME_SWITCH_TARGETS,
  };
}

function indexByStableKey(
  targets: readonly ThemeStateTargetSummary[],
): { readonly byKey: Map<string, ThemeStateTargetSummary>; readonly duplicates: Set<string> } {
  const byKey = new Map<string, ThemeStateTargetSummary>();
  const duplicates = new Set<string>();
  for (const t of targets) {
    if (duplicates.has(t.stableKey)) continue;
    if (byKey.has(t.stableKey)) {
      byKey.delete(t.stableKey);
      duplicates.add(t.stableKey);
    } else {
      byKey.set(t.stableKey, t);
    }
  }
  return { byKey, duplicates };
}

function rgbDistance(a: RgbTriplet, b: RgbTriplet): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function resolveThreshold(a: ThemeStateTargetSummary, b: ThemeStateTargetSummary, unit: CoordUnit): number {
  if (b.contrastThreshold !== undefined) return b.contrastThreshold;
  if (a.contrastThreshold !== undefined) return a.contrastThreshold;
  return minimumContrastForFont(
    a.fontSizePx ?? b.fontSizePx ?? 14,
    a.fontWeight ?? b.fontWeight ?? 400,
    unit,
    a.isGraphicControl === true || b.isGraphicControl === true,
  );
}

function evaluateStateContrastPass(t: ThemeStateTargetSummary, threshold: number): boolean | undefined {
  if (t.contrastFailed === true) return false;
  if (t.contrastPassed === true) {
    if (t.contrastRatio !== undefined && t.contrastRatio < threshold) return false;
    return true;
  }
  if (t.contrastRatio !== undefined) {
    return t.contrastRatio >= threshold;
  }
  return undefined;
}

/**
 * Pure four-platform comparator for live light↔dark theme switching (`A / B / A' + optional C`).
 * - Verifies actual canvas darkening before comparing (otherwise `skipped: 'dark-scheme-unsupported'`).
 * - Uses unrounded WCAG thresholds (preserving large-text 3.0 vs normal-text 4.5).
 * - Separates live-switch-only regressions from dark-theme-inherent failures using cold-dark control `C`
 *   and restoration frame `A'`.
 * - Reports frozen light surfaces as descriptive evidence without asserting implementation root cause.
 */
export function compareThemeSwitch(input: ThemeSwitchRegressionInput): ThemeSwitchComparison {
  if (!isPlainObject(input)) {
    throw new TypeError('compareThemeSwitch input must be a plain object');
  }
  const lang: ReportLang = readOwn<unknown>(input, 'lang') === 'en' ? 'en' : 'zh';
  const coldLight = validateSnapshot(readOwn<unknown>(input, 'coldLight'), 'coldLight');
  const liveDark = validateSnapshot(readOwn<unknown>(input, 'liveDark'), 'liveDark');
  const rawRestored = readOwn<unknown>(input, 'restoredLight');
  const restoredLight = rawRestored !== undefined ? validateSnapshot(rawRestored, 'restoredLight') : undefined;
  const rawColdDark = readOwn<unknown>(input, 'coldDark');
  const coldDark = rawColdDark !== undefined ? validateSnapshot(rawColdDark, 'coldDark') : undefined;

  const canvasDelta = round2(coldLight.canvasLuminance - liveDark.canvasLuminance);
  const baseFields = {
    affectsScore: false as const,
    affectsGate: false as const,
    canvasLuminanceLight: round2(coldLight.canvasLuminance),
    canvasLuminanceLiveDark: round2(liveDark.canvasLuminance),
    canvasLuminanceDelta: canvasDelta,
    ...(coldDark !== undefined ? { canvasLuminanceColdDark: round2(coldDark.canvasLuminance) } : {}),
    ...(restoredLight !== undefined
      ? { canvasLuminanceRestoredLight: round2(restoredLight.canvasLuminance) }
      : {}),
  };

  if (
    canvasDelta < MIN_THEME_CANVAS_LUMINANCE_DROP ||
    liveDark.canvasLuminance > MAX_DARK_CANVAS_LUMINANCE
  ) {
    return {
      ...baseFields,
      state: 'skipped',
      skipReason: 'dark-scheme-unsupported',
      evaluatedTargets: 0,
      ambiguousKeys: [],
      regressions: [],
      frozenSurfaces: [],
      summary: {
        liveSwitchOnlyCount: 0,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 0,
        ambiguousCount: 0,
      },
      message: pickLang(
        lang,
        `目标帧主画布未明显变暗（浅色亮度 ${round2(coldLight.canvasLuminance)} → 热切后 ${round2(liveDark.canvasLuminance)}），跳过深色热切肤对照。`,
        `Main canvas did not darken noticeably (light luminance ${round2(coldLight.canvasLuminance)} -> live dark ${round2(liveDark.canvasLuminance)}); skipping theme-switch comparison.`,
      ),
    };
  }

  if (
    restoredLight &&
    Math.abs(restoredLight.canvasLuminance - coldLight.canvasLuminance) > MAX_RESTORATION_LUMINANCE_DRIFT
  ) {
    return {
      ...baseFields,
      state: 'skipped',
      skipReason: 'restoration-failed',
      evaluatedTargets: 0,
      ambiguousKeys: [],
      regressions: [],
      frozenSurfaces: [],
      summary: {
        liveSwitchOnlyCount: 0,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 0,
        ambiguousCount: 0,
      },
      message: pickLang(
        lang,
        `恢复浅色后主画布亮度未还原（基线 ${round2(coldLight.canvasLuminance)} vs 复原 ${round2(restoredLight.canvasLuminance)}），放弃本次热切对比。`,
        `Canvas luminance did not restore to light baseline (${round2(coldLight.canvasLuminance)} vs restored ${round2(restoredLight.canvasLuminance)}); discarding theme-switch comparison.`,
      ),
    };
  }

  const idxA = indexByStableKey(coldLight.targets);
  const idxB = indexByStableKey(liveDark.targets);
  const idxAPrime = restoredLight ? indexByStableKey(restoredLight.targets) : undefined;
  const idxC = coldDark ? indexByStableKey(coldDark.targets) : undefined;

  const ambiguousSet = new Set<string>([
    ...idxA.duplicates,
    ...idxB.duplicates,
    ...(idxAPrime?.duplicates ?? []),
    ...(idxC?.duplicates ?? []),
  ]);

  const regressions: ThemeSwitchTargetFinding[] = [];
  const frozenSurfaces: ThemeSwitchTargetFinding[] = [];
  let evaluatedTargets = 0;

  const sortedKeys = [...idxA.byKey.keys()].sort(compareCanonicalStrings);
  for (const key of sortedKeys) {
    if (ambiguousSet.has(key)) continue;
    const tA = idxA.byKey.get(key)!;
    const tB = idxB.byKey.get(key);
    if (!tB || tA.isDisabled || tB.isDisabled) continue;

    evaluatedTargets++;
    const tAPrime = idxAPrime?.byKey.get(key);
    const tC = idxC?.byKey.get(key);

    const threshold = resolveThreshold(tA, tB, coldLight.unit);
    const aPass = evaluateStateContrastPass(tA, threshold);
    const bPass = evaluateStateContrastPass(tB, threshold);
    const aPrimePass = tAPrime ? evaluateStateContrastPass(tAPrime, threshold) : undefined;
    const cPass = tC ? evaluateStateContrastPass(tC, threshold) : undefined;

    const rawDrop =
      tA.contrastRatio !== undefined && tB.contrastRatio !== undefined
        ? tA.contrastRatio - tB.contrastRatio
        : undefined;

    if (
      aPass === true &&
      bPass === false &&
      (rawDrop === undefined || rawDrop >= MIN_CONTRAST_REGRESSION_DROP)
    ) {
      let classification: ThemeSwitchClassification | undefined;
      if (cPass === false) {
        classification = 'dark-theme-inherent-failure';
      } else if (aPrimePass === false) {
        classification = undefined;
      } else if (cPass === true) {
        classification = 'live-switch-only-regression';
      } else {
        classification = 'live-switch-unverified-regression';
      }

      if (classification) {
        const repA = tA.contrastRatio !== undefined ? reportedContrastRatio(tA.contrastRatio) : undefined;
        const repB = tB.contrastRatio !== undefined ? reportedContrastRatio(tB.contrastRatio) : undefined;
        const repC = tC?.contrastRatio !== undefined ? reportedContrastRatio(tC.contrastRatio) : undefined;
        const repAPrime = tAPrime?.contrastRatio !== undefined ? reportedContrastRatio(tAPrime.contrastRatio) : undefined;
        const bgDelta = tA.bgRgb && tB.bgRgb ? round2(rgbDistance(tA.bgRgb, tB.bgRgb)) : undefined;
        const targetName = tA.label ? `${tA.selector} (${tA.label})` : tA.selector;
        const msg =
          classification === 'live-switch-only-regression'
            ? pickLang(
                lang,
                `热切深色独有对比度回退：${targetName} 浅色通过（${repA ?? 'pass'}:1），同页热切深色跌至 ${repB ?? 'fail'}:1（阈值 ${threshold}:1${repC !== undefined ? `，独立冷深 ${repC}:1` : ''}），恢复浅色后通过。`,
                `Live theme-switch contrast regression on ${targetName}: passed in light (${repA ?? 'pass'}:1), dropped to ${repB ?? 'fail'}:1 after live dark switch (threshold ${threshold}:1${repC !== undefined ? `, cold dark ${repC}:1` : ''}), and recovered on light restore.`,
              )
            : classification === 'dark-theme-inherent-failure'
              ? pickLang(
                  lang,
                  `深色主题自身对比度不足：${targetName} 在同页热切深色（${repB ?? 'fail'}:1）与独立冷启深色（${repC ?? 'fail'}:1）均低于阈值 ${threshold}:1。`,
                  `Dark-theme inherent contrast failure on ${targetName}: failed in both live dark (${repB ?? 'fail'}:1) and cold dark (${repC ?? 'fail'}:1) below threshold ${threshold}:1.`,
                )
              : pickLang(
                  lang,
                  `热切深色对比度回退（待冷深/复原复核）：${targetName} 浅色通过（${repA ?? 'pass'}:1），热切深色跌至 ${repB ?? 'fail'}:1（阈值 ${threshold}:1）。`,
                  `Unverified live dark contrast regression on ${targetName}: passed in light (${repA ?? 'pass'}:1), dropped to ${repB ?? 'fail'}:1 (threshold ${threshold}:1; no cold-dark or restore control).`,
                );
        regressions.push({
          stableKey: key,
          selector: tA.selector,
          ...(tA.label ? { label: tA.label } : {}),
          classification,
          ...(repA !== undefined ? { lightContrastRatio: repA } : {}),
          ...(repB !== undefined ? { liveDarkContrastRatio: repB } : {}),
          ...(repC !== undefined ? { coldDarkContrastRatio: repC } : {}),
          ...(repAPrime !== undefined ? { restoredLightContrastRatio: repAPrime } : {}),
          contrastThreshold: threshold,
          ...(rawDrop !== undefined ? { contrastDrop: round2(rawDrop) } : {}),
          ...(tA.bgRgb ? { bgRgbLight: tA.bgRgb } : {}),
          ...(tB.bgRgb ? { bgRgbLiveDark: tB.bgRgb } : {}),
          ...(tC?.bgRgb ? { bgRgbColdDark: tC.bgRgb } : {}),
          ...(bgDelta !== undefined ? { bgRgbDelta: bgDelta } : {}),
          message: msg,
        });
      }
    }

    // Descriptive frozen light surface observation (never claims root cause).
    if (tA.bgRgb && tB.bgRgb) {
      const lightBgLum = relativeLuminance(tA.bgRgb[0], tA.bgRgb[1], tA.bgRgb[2]);
      const liveDarkBgDelta = round2(rgbDistance(tA.bgRgb, tB.bgRgb));
      const isIntentionalColdDarkLightIsland =
        tC?.bgRgb !== undefined &&
        relativeLuminance(tC.bgRgb[0], tC.bgRgb[1], tC.bgRgb[2]) >=
          FROZEN_LIGHT_SURFACE_MIN_LUMINANCE &&
        rgbDistance(tB.bgRgb, tC.bgRgb) <= FROZEN_SURFACE_MAX_RGB_DELTA;
      const coldDarkConfirmedDarker =
        tC?.bgRgb !== undefined &&
        relativeLuminance(tC.bgRgb[0], tC.bgRgb[1], tC.bgRgb[2]) <= MAX_DARK_CANVAS_LUMINANCE;
      if (
        lightBgLum >= FROZEN_LIGHT_SURFACE_MIN_LUMINANCE &&
        liveDarkBgDelta <= FROZEN_SURFACE_MAX_RGB_DELTA &&
        !isIntentionalColdDarkLightIsland &&
        (coldDarkConfirmedDarker || bPass === false || tB.rect.width >= 120)
      ) {
        const targetName = tA.label ? `${tA.selector} (${tA.label})` : tA.selector;
        frozenSurfaces.push({
          stableKey: key,
          selector: tA.selector,
          ...(tA.label ? { label: tA.label } : {}),
          classification: 'frozen-light-surface',
          bgRgbLight: tA.bgRgb,
          bgRgbLiveDark: tB.bgRgb,
          ...(tC?.bgRgb ? { bgRgbColdDark: tC.bgRgb } : {}),
          bgRgbDelta: liveDarkBgDelta,
          message: pickLang(
            lang,
            `热切深色后底板保持浅色未变：${targetName} 浅色背景 rgb(${tA.bgRgb.join(',')}) 与热切深色背景 rgb(${tB.bgRgb.join(',')}) 色差仅 ${liveDarkBgDelta}${tC?.bgRgb ? `（独立冷深背景 rgb(${tC.bgRgb.join(',')})）` : ''}。`,
            `Surface background remained light after live dark switch on ${targetName}: light rgb(${tA.bgRgb.join(',')}) vs live dark rgb(${tB.bgRgb.join(',')}) (delta ${liveDarkBgDelta}${tC?.bgRgb ? `, cold dark rgb(${tC.bgRgb.join(',')})` : ''}).`,
          ),
        });
      }
    }
  }

  const ambiguousKeys = [...ambiguousSet].sort(compareCanonicalStrings);
  if (evaluatedTargets === 0 && ambiguousKeys.length === 0) {
    return {
      ...baseFields,
      state: 'skipped',
      skipReason: 'insufficient-targets',
      evaluatedTargets: 0,
      ambiguousKeys: [],
      regressions: [],
      frozenSurfaces: [],
      summary: {
        liveSwitchOnlyCount: 0,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 0,
        ambiguousCount: 0,
      },
      message: pickLang(
        lang,
        '未找到可稳定跨浅/深态配对的对比度目标。',
        'No stably matched targets found across light and live-dark states.',
      ),
    };
  }

  const liveSwitchOnlyCount = regressions.filter((r) => r.classification === 'live-switch-only-regression').length;
  const darkThemeInherentCount = regressions.filter((r) => r.classification === 'dark-theme-inherent-failure').length;
  const unverifiedRegressionCount = regressions.filter((r) => r.classification === 'live-switch-unverified-regression').length;

  const summary = {
    liveSwitchOnlyCount,
    darkThemeInherentCount,
    unverifiedRegressionCount,
    frozenSurfaceCount: frozenSurfaces.length,
    ambiguousCount: ambiguousKeys.length,
  };

  return {
    ...baseFields,
    state: 'measured',
    evaluatedTargets,
    ambiguousKeys,
    regressions,
    frozenSurfaces,
    summary,
    message: pickLang(
      lang,
      `浅↔深热切对照评估 ${evaluatedTargets} 个稳定目标：热切独有回退 ${liveSwitchOnlyCount} 项、深色自身不足 ${darkThemeInherentCount} 项、保持浅底板 ${frozenSurfaces.length} 项${ambiguousKeys.length > 0 ? `、歧义跳过 ${ambiguousKeys.length} 项` : ''}。`,
      `Theme-switch probe evaluated ${evaluatedTargets} matched targets: ${liveSwitchOnlyCount} live-switch-only regression(s), ${darkThemeInherentCount} dark-theme-inherent failure(s), ${frozenSurfaces.length} frozen light surface(s)${ambiguousKeys.length > 0 ? `, ${ambiguousKeys.length} ambiguous` : ''}.`,
    ),
  };
}
