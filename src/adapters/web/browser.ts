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
  type LayerInteractionStep,
  type OpenPageOptions,
  type ScanTargetOptions,
} from './scan/budget.js';
import { detectAuthRedirect } from './scan/document.js';
import { launchScanBrowser } from './scan/lease.js';
import { extractView, measureView } from './scan/measure.js';

export { VIEWPORT_PRESETS, detectAuthRedirect, launchScanBrowser };
export type { LayerInteractionStep, ScanTargetOptions };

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
      advisories: options.analyzerOptions?.advisories,
    }),
  );
  const view = await measureView(page, viewport, extracted, options, timings, dpr);
  timings.totalMs = performance.now() - start;
  return view;
}

export async function scanUrls(
  options: ScanTargetOptions & { readonly extendedChecks: true },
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
export async function scanUrls(options: ScanTargetOptions): Promise<{
  results: ScanView[] | ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  return runScanBatch(options);
}
