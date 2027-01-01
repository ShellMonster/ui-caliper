import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import {
  compareThemeSwitch,
  MAX_THEME_SWITCH_TARGETS,
  resolveThemeTargetStableKey,
  type ThemeStateSnapshot,
  type ThemeStateTargetSummary,
  type ThemeSwitchComparison,
} from '../../../core/dynamic/theme-regression.js';
import { median, relativeLuminance, round2, wcagContrastRatio } from '../../../core/geometry.js';
import { pickLang } from '../../../core/i18n.js';
import { analyzePillOpticalAlignment } from '../../../core/optical/analyze.js';
import { minimumContrastRatio } from '../../../core/optical/contrast-wcag.js';
import { decodePng, type PixelImage } from '../../../core/png-codec.js';
import type { VisualAtom } from '../../../core/types/atom.js';
import type { CoordUnit, ReportLang } from '../../../core/types/base.js';
import { decodeDomExtractResult } from '../extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../programs/extractVisualAtomsInBrowser.js';

export interface RunThemeSwitchProbeOptions {
  readonly lang?: ReportLang;
  readonly scaleFactor?: number;
  readonly settleMs?: number;
  readonly timeoutMs?: number;
  /** Initial emulated color scheme to restore in `finally`. Default: `'light'`. */
  readonly initialScheme?: 'light' | 'dark' | 'no-preference' | null;
  /** Optional independent cold-start dark snapshot `C` for separating live-switch-only vs inherent dark bugs. */
  readonly coldDarkSnapshot?: ThemeStateSnapshot;
  /** Optional viewport dimensions fallback when screenshot buffer cannot be decoded. */
  readonly viewport?: { readonly width: number; readonly height: number };
}

export interface ThemeSwitchProbeRunResult {
  readonly comparison: ThemeSwitchComparison;
  readonly coldLightSnapshot?: ThemeStateSnapshot;
  readonly liveDarkSnapshot?: ThemeStateSnapshot;
  readonly restoredLightSnapshot?: ThemeStateSnapshot;
}

/**
 * Estimates dominant canvas relative luminance using a bounded 16×16 uniform pixel grid (256 samples).
 */
export function sampleCanvasLuminance(image: PixelImage): number {
  const { width, height, data } = image;
  if (width <= 0 || height <= 0) return 0;
  const cols = Math.min(16, width);
  const rows = Math.min(16, height);
  const values: number[] = [];
  for (let r = 0; r < rows; r++) {
    const py = Math.min(height - 1, Math.floor(((r + 0.5) * height) / rows));
    for (let c = 0; c < cols; c++) {
      const px = Math.min(width - 1, Math.floor(((c + 0.5) * width) / cols));
      const idx = (py * width + px) * 4;
      values.push(relativeLuminance(data[idx], data[idx + 1], data[idx + 2]));
    }
  }
  return round2(median(values));
}

/**
 * Builds a bounded `ThemeStateSnapshot` (<= 32 targets) from an extracted frame and its decoded PNG.
 * Reusable by both live Web probes and offline/native snapshot callers.
 */
export function buildThemeStateSnapshotFromFrame(params: {
  readonly scheme: 'light' | 'dark';
  readonly unit: CoordUnit;
  readonly atoms: readonly VisualAtom[];
  readonly decodedScreenshot: PixelImage;
  readonly scaleFactor: number;
  readonly lang?: ReportLang;
}): ThemeStateSnapshot {
  const { scheme, unit, atoms, decodedScreenshot, scaleFactor, lang = 'zh' } = params;
  const canvasLuminance = sampleCanvasLuminance(decodedScreenshot);

  const opticalCandidates = atoms
    .filter((a) => (a.kind === 'control' || a.kind === 'heading') && !a.isDisabled && a.rect.width >= 12 && a.rect.height >= 12)
    .slice(0, MAX_THEME_SWITCH_TARGETS);

  const optical = analyzePillOpticalAlignment(
    opticalCandidates,
    decodedScreenshot,
    scaleFactor,
    unit,
    {
      lang,
      checkContrast: true,
      checkSurfaceBoundary: false,
      maxPillsChecked: MAX_THEME_SWITCH_TARGETS,
    },
  );

  const passedSet = new Set(optical.contrastPassedAtomIds);
  const failedMap = new Map<string, number>();
  for (const f of optical.findings) {
    if (f.rule === 'low-contrast-text' && f.opticalMetrics?.contrastRatio !== undefined) {
      failedMap.set(f.subject.id, f.opticalMetrics.contrastRatio);
    }
  }
  const measurementByAtomId = new Map(optical.measurements.map((m) => [m.atom.id, m]));

  const targets: ThemeStateTargetSummary[] = [];
  for (const atom of opticalCandidates) {
    const meas = measurementByAtomId.get(atom.id);
    const threshold = minimumContrastRatio(atom, unit);
    const rawRatio =
      meas?.measuredFgRgb && meas?.measuredBgRgb
        ? wcagContrastRatio(meas.measuredFgRgb, meas.measuredBgRgb)
        : meas?.metrics.contrastRatio ?? failedMap.get(atom.id);
    const contrastPassed = passedSet.has(atom.id);
    const contrastFailed = failedMap.has(atom.id);
    targets.push({
      stableKey: resolveThemeTargetStableKey(atom),
      atomId: atom.id,
      selector: atom.selector,
      ...(atom.label ? { label: atom.label } : {}),
      kind: atom.kind,
      ...(atom.subKind ? { subKind: atom.subKind } : {}),
      ...(atom.role ? { role: atom.role } : {}),
      rect: atom.rect,
      ...(atom.isDisabled ? { isDisabled: true } : {}),
      ...(atom.isGraphicControl ? { isGraphicControl: true } : {}),
      ...(atom.fontSizePx !== undefined ? { fontSizePx: atom.fontSizePx } : {}),
      ...(atom.fontWeight !== undefined ? { fontWeight: atom.fontWeight } : {}),
      ...(rawRatio !== undefined && Number.isFinite(rawRatio) && rawRatio >= 1
        ? { contrastRatio: rawRatio }
        : {}),
      contrastThreshold: threshold,
      ...(contrastPassed ? { contrastPassed: true } : {}),
      ...(contrastFailed ? { contrastFailed: true } : {}),
      ...(meas?.measuredBgRgb ? { bgRgb: meas.measuredBgRgb } : {}),
      ...(meas?.measuredFgRgb ? { fgRgb: meas.measuredFgRgb } : {}),
    });
  }

  return {
    scheme,
    unit,
    canvasLuminance,
    targets,
    truncated: atoms.filter((a) => (a.kind === 'control' || a.kind === 'heading') && !a.isDisabled).length > MAX_THEME_SWITCH_TARGETS,
  };
}

async function waitForThemeSettle(page: Page, settleMs: number): Promise<void> {
  await page.evaluate(
    (ms: number) =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (ms > 0) {
              setTimeout(resolve, ms);
            } else {
              resolve();
            }
          });
        });
      }),
    settleMs,
  );
}

async function captureThemeState(
  page: Page,
  scheme: 'light' | 'dark',
  sweepSessionId: string,
  scaleFactor: number,
  lang: ReportLang,
  timeoutMs: number,
): Promise<ThemeStateSnapshot> {
  const rawExtract = await page.evaluate(extractVisualAtomsInBrowser<true>, {
    viewportOnly: true,
    sweepSessionId,
    returnJsonString: true as const,
  });
  const extracted = decodeDomExtractResult(rawExtract);
  const pngBuffer = await page.screenshot({ type: 'png', timeout: timeoutMs });
  let decoded: PixelImage | undefined = decodePng(pngBuffer);
  const effectiveScale =
    extracted.viewport.width > 0
      ? Math.max(0.5, Math.min(10, decoded.width / extracted.viewport.width))
      : scaleFactor;
  try {
    return buildThemeStateSnapshotFromFrame({
      scheme,
      unit: 'px',
      atoms: extracted.atoms,
      decodedScreenshot: decoded,
      scaleFactor: effectiveScale,
      lang,
    });
  } finally {
    decoded = undefined;
  }
}

/**
 * Runs an isolated same-page live theme switch (`A(light) -> B(live dark) -> A'(restored light)`)
 * on an owned Playwright Page AFTER baseline capture finishes.
 * Strictly restores media emulation in `finally` and verifies restoration; discards the comparison
 * cleanly on timeout or restoration failure.
 */
export async function runThemeSwitchProbe(
  page: Page,
  options: RunThemeSwitchProbeOptions = {},
): Promise<ThemeSwitchProbeRunResult> {
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';
  const scaleFactor =
    typeof options.scaleFactor === 'number' && Number.isFinite(options.scaleFactor) && options.scaleFactor > 0
      ? options.scaleFactor
      : 2;
  const settleMs =
    typeof options.settleMs === 'number' && Number.isFinite(options.settleMs)
      ? Math.max(0, Math.min(1_500, options.settleMs))
      : 160;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.max(1_000, Math.min(30_000, options.timeoutMs))
      : 10_000;
  const restoreScheme = options.initialScheme ?? 'light';
  const sweepSessionId = `theme-switch:${randomUUID()}`;

  let coldLightSnapshot: ThemeStateSnapshot | undefined;
  let liveDarkSnapshot: ThemeStateSnapshot | undefined;
  let restoredLightSnapshot: ThemeStateSnapshot | undefined;
  let probeError: unknown;
  let restoredOk = false;

  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await waitForThemeSettle(page, Math.min(settleMs, 80));
    coldLightSnapshot = await captureThemeState(
      page,
      'light',
      sweepSessionId,
      scaleFactor,
      lang,
      timeoutMs,
    );

    await page.emulateMedia({ colorScheme: 'dark' });
    await waitForThemeSettle(page, settleMs);
    liveDarkSnapshot = await captureThemeState(
      page,
      'dark',
      sweepSessionId,
      scaleFactor,
      lang,
      timeoutMs,
    );

    await page.emulateMedia({ colorScheme: 'light' });
    await waitForThemeSettle(page, settleMs);
    restoredLightSnapshot = await captureThemeState(
      page,
      'light',
      sweepSessionId,
      scaleFactor,
      lang,
      timeoutMs,
    );
    restoredOk = true;
  } catch (err) {
    probeError = err;
  } finally {
    if (!page.isClosed()) {
      try {
        await page.emulateMedia({ colorScheme: restoreScheme });
        const verified = await page
          .evaluate(
            (expected: string | null) => {
              if (expected === 'dark') return window.matchMedia('(prefers-color-scheme: dark)').matches;
              if (expected === 'light') return window.matchMedia('(prefers-color-scheme: light)').matches;
              return true;
            },
            restoreScheme,
          )
          .catch(() => false);
        if (!verified) restoredOk = false;
      } catch {
        restoredOk = false;
      }
    } else {
      restoredOk = false;
    }
  }

  if (probeError || !coldLightSnapshot || !liveDarkSnapshot || !restoredOk) {
    return {
      comparison: {
        affectsScore: false,
        affectsGate: false,
        state: 'skipped',
        skipReason: !restoredOk ? 'restoration-failed' : 'probe-failed',
        canvasLuminanceLight: coldLightSnapshot?.canvasLuminance ?? 0,
        canvasLuminanceLiveDark: liveDarkSnapshot?.canvasLuminance ?? 0,
        canvasLuminanceDelta:
          coldLightSnapshot && liveDarkSnapshot
            ? round2(coldLightSnapshot.canvasLuminance - liveDarkSnapshot.canvasLuminance)
            : 0,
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
          !restoredOk
            ? '热切肤探针恢复配色校验失败，已丢弃本次比较。'
            : '热切肤探针执行失败或超时，已丢弃本次比较。',
          !restoredOk
            ? 'Theme-switch probe failed to verify color-scheme restoration; comparison discarded.'
            : 'Theme-switch probe failed or timed out; comparison discarded.',
        ),
      },
    };
  }

  const comparison = compareThemeSwitch({
    coldLight: coldLightSnapshot,
    liveDark: liveDarkSnapshot,
    restoredLight: restoredLightSnapshot,
    coldDark: options.coldDarkSnapshot,
    lang,
  });

  return {
    comparison,
    coldLightSnapshot,
    liveDarkSnapshot,
    restoredLightSnapshot,
  };
}

/**
 * Re-evaluates a light-scheme theme-switch probe run with its paired cold-start dark snapshot `C`
 * (from `colorScheme: 'both'`) and returns the refined comparison.
 */
export function refineThemeSwitchWithColdDark(
  run: ThemeSwitchProbeRunResult,
  coldDark: ThemeStateSnapshot,
  lang: ReportLang,
): ThemeSwitchComparison | undefined {
  if (!run.coldLightSnapshot || !run.liveDarkSnapshot) return undefined;
  return compareThemeSwitch({
    coldLight: run.coldLightSnapshot,
    liveDark: run.liveDarkSnapshot,
    restoredLight: run.restoredLightSnapshot,
    coldDark,
    lang,
  });
}
