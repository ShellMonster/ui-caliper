import type { Page } from 'playwright';
import { VIEWPORT_PRESETS } from '../../core/geometry.js';
import {
  assertNoUnsupportedDeferredOptions,
  validateExtendedWebRequestOptions,
} from '../../core/options-validation.js';
import type { ViewportPreset } from '../../core/types/base.js';
import type { ScanView } from '../../core/types/scan.js';
import {
  newTimings,
  timed,
  validateViewport,
  type LayerInteractionStep,
  type OpenPageOptions,
  type ScanTargetOptions,
} from './scan/budget.js';
import { detectAuthRedirect } from './scan/document.js';
import { launchScanBrowser } from './scan/lease.js';
import { extractView, measureView } from './scan/measure.js';
import { runWebScan } from './scan/runner.js';

export { VIEWPORT_PRESETS, detectAuthRedirect, launchScanBrowser };
export type { LayerInteractionStep, ScanTargetOptions };

export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: OpenPageOptions = {},
): Promise<ScanView> {
  assertNoUnsupportedDeferredOptions(options, 'analyzeOpenPage options');
  assertNoUnsupportedDeferredOptions(options.analyzerOptions, 'analyzeOpenPage analyzerOptions');
  assertNoUnsupportedDeferredOptions(options.extractOptions, 'analyzeOpenPage extractOptions');
  validateViewport(viewport);
  validateExtendedWebRequestOptions({
    coverageMode: options.coverageMode,
    opticalV2: options.opticalV2,
    rootCause: options.rootCause,
    extendedChecks: options.extendedChecks,
    isolateWatermarks: options.isolateWatermarks,
    advisories: options.analyzerOptions?.advisories,
    surface: options.analyzerOptions?.surface,
  });
  const start = performance.now();
  const timings = newTimings();
  const dpr = await page.evaluate(() => window.devicePixelRatio || 1);
  const extracted = await timed(timings, 'extractionMs', () =>
    extractView(page, options.extractOptions, options.analyzerOptions?.guidelines, {
      extendedChecks: options.extendedChecks,
      coverageMode: options.coverageMode,
      advisories: options.analyzerOptions?.advisories,
      layoutSpecVersion: options.analyzerOptions?.layoutSpec?.version,
      rootCause: options.rootCause,
      opticalV2: options.opticalV2,
    }),
  );
  const view = await measureView(page, viewport, extracted, options, timings, dpr);
  timings.totalMs = performance.now() - start;
  return view;
}

export async function scanUrls(options: ScanTargetOptions): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  return runWebScan(options);
}
