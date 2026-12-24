import type { Page } from 'playwright';
import { assertNoUnsupportedDeferredOptions } from '../../core/evidence/confidence.js';
import { VIEWPORT_PRESETS } from '../../core/geometry.js';
import { validateExtendedWebRequestOptions } from '../../core/options-validation.js';
import type { ViewportPreset } from '../../core/types/base.js';
import type { InputSpecDocument } from '../../core/tokens/v2/types.js';
import type { ExtendedScanView, ScanView } from '../../core/types/scan.js';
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
import { launchScanBrowser } from './scan/lease.js';
import { extractView, measureView } from './scan/measure.js';
import { runWebScan } from './scan/runner.js';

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

export async function scanUrls(
  options: ExtendedScanRequest &
    (
      | { readonly extendedChecks: true }
      | { readonly coverageMode: 'enhanced' }
      | { readonly opticalV2: true }
      | { readonly focusProbe: true }
      | { readonly responsiveSweep: true }
      | { readonly rootCause: true }
      | { readonly folds: number }
      | { readonly fullPage: true }
      | { readonly colorScheme: 'light' | 'dark' | 'both' }
      | {
          readonly analyzerOptions: {
            readonly advisories: 'ai-slop' | 'all' | 'ai-slop,craft' | 'craft,ai-slop';
          };
        }
      | { readonly analyzerOptions: { readonly layoutSpec: InputSpecDocument } }
    ),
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
  results: ScanView[] | ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  return runWebScan(options);
}
