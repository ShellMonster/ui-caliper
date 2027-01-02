import type { Page } from 'playwright';
import { VIEWPORT_PRESETS } from '../../core/geometry.js';
import {
  assertNoUnsupportedDeferredOptions,
  validateExtendedWebRequestOptions,
} from '../../core/options-validation.js';
import {
  extractDeclaredScopesFromSpec,
  MAX_DECLARED_SCOPES,
} from '../../core/spec-validation.js';
import type { ViewportPreset } from '../../core/types/base.js';
import type { ScanView } from '../../core/types/scan.js';
import type { DomExtractOptions } from './extractor/wire/types.js';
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

function withSpecDeclaredScopes(
  extractOptions: DomExtractOptions | undefined,
  layoutSpec: unknown,
): DomExtractOptions | undefined {
  const fromSpec = extractDeclaredScopesFromSpec(layoutSpec);
  if (fromSpec.length === 0) return extractOptions;
  const merged = new Set<string>(extractOptions?.declaredScopes ?? []);
  for (const tok of fromSpec) {
    if (merged.size >= MAX_DECLARED_SCOPES) break;
    merged.add(tok);
  }
  return {
    ...extractOptions,
    declaredScopes: [...merged],
  };
}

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
  const extractOptions = withSpecDeclaredScopes(
    options.extractOptions,
    options.analyzerOptions?.layoutSpec,
  );
  const extracted = await timed(timings, 'extractionMs', () =>
    extractView(page, extractOptions, options.analyzerOptions?.guidelines, {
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
  const extractOptions = withSpecDeclaredScopes(
    options.extractOptions,
    options.analyzerOptions?.layoutSpec,
  );
  return runWebScan(
    extractOptions === options.extractOptions ? options : { ...options, extractOptions },
  );
}
