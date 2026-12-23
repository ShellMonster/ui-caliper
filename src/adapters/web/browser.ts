import type { Page } from 'playwright';
import { assertNoUnsupportedDeferredOptions } from '../../core/evidence/confidence.js';
import { VIEWPORT_PRESETS } from '../../core/geometry.js';
import type { ViewportPreset } from '../../core/types/base.js';
import type { ExtendedScanView, ScanView } from '../../core/types/scan.js';
import { runScanBatch } from './scan/batch.js';
import {
  newTimings,
  timed,
  validateViewport,
  type ExtendedScanRequest,
  type LayerInteractionStep,
  type OpenPageOptions,
  type ScanPlanResult,
  type ScanTargetOptions,
} from './scan/budget.js';
import { detectAuthRedirect } from './scan/document.js';
import { runEnhancedScanPlan } from './scan/enhanced-runner.js';
import { launchScanBrowser } from './scan/lease.js';
import { extractView, measureView } from './scan/measure.js';

export { VIEWPORT_PRESETS, detectAuthRedirect, launchScanBrowser };
export type { ExtendedScanRequest, LayerInteractionStep, ScanPlanResult, ScanTargetOptions };

export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: OpenPageOptions & { readonly extendedChecks: true },
): Promise<ExtendedScanView>;
export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options?: OpenPageOptions,
): Promise<ScanView>;
export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: OpenPageOptions = {},
): Promise<ScanView | ExtendedScanView> {
  assertNoUnsupportedDeferredOptions(options, 'analyzeOpenPage options');
  assertNoUnsupportedDeferredOptions(options.analyzerOptions, 'analyzeOpenPage analyzerOptions');
  assertNoUnsupportedDeferredOptions(options.extractOptions, 'analyzeOpenPage extractOptions');
  validateViewport(viewport);
  if (options.isolateWatermarks !== undefined && typeof options.isolateWatermarks !== 'boolean') {
    throw new TypeError(
      `isolateWatermarks must be a boolean, got ${typeof options.isolateWatermarks}`,
    );
  }
  if (options.extendedChecks !== undefined && typeof options.extendedChecks !== 'boolean') {
    throw new TypeError(
      `extendedChecks must be a boolean, got ${typeof options.extendedChecks}`,
    );
  }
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

export async function scanUrls(
  options: ExtendedScanRequest & { readonly extendedChecks: true },
): Promise<{
  results: ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}>;
export async function scanUrls(options: ScanTargetOptions): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}>;
export async function scanUrls(options: ExtendedScanRequest): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}>;
export async function scanUrls(options: ExtendedScanRequest): Promise<{
  results: ScanView[] | ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  return runScanBatch(options);
}

/**
 * 0.8.4 unified scan plan entrypoint supporting enhanced coverage runtime (folds, color schemes,
 * consent, storageState, read-only CDP borrow), Optical v2, dynamic probes, CSS root-cause
 * attribution, LayoutSpecV2, and L3 advisories (`craft` | `ai-slop`).
 */
export async function scanPlan(request: ExtendedScanRequest): Promise<ScanPlanResult> {
  assertNoUnsupportedDeferredOptions(request, 'scanPlan request');
  assertNoUnsupportedDeferredOptions(request.analyzerOptions, 'scanPlan analyzerOptions');
  assertNoUnsupportedDeferredOptions(request.extractOptions, 'scanPlan extractOptions');
  return runEnhancedScanPlan(request);
}
