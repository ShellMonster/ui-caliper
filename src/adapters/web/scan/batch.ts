import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { BrowserContext } from 'playwright';
import { assertNoUnsupportedDeferredOptions } from '../../../core/evidence/confidence.js';
import { VIEWPORT_PRESETS } from '../../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../../core/i18n.js';
import { validatePopoverLayerRuleOptions } from '../../../core/layer-rules.js';
import { MAX_PNG_PIXELS } from '../../../core/png-codec.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { LayerAttempt, ScanView } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { sanitizeArtifactSlug } from '../../../runtime/node-pipeline.js';
import {
  protectNativeInputs,
  writeNativeReports,
  writeScanReportFiles,
} from '../../../runtime/report-writer.js';
import { resolveMobileEmulationForPreset } from '../coverage/plan.js';
import {
  redactEndpointUrl,
  redactSecretsInText,
  summarizeLocalStorageInitDigests,
} from '../coverage/session.js';
import type { DomExtractOptions } from '../extractor/wire/types.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { DiscoveredInitialOverlay } from '../layer-probe/types.js';
import {
  createTargetDeadline,
  errorText,
  newTimings,
  validateLayerOptions,
  validateViewport,
  type ExtendedScanRequest,
  type OpenPageOptions,
} from './budget.js';
import { detectAuthRedirect, documentFailure, type MainDocument } from './document.js';
import { hasEnhancedOr084Options, runEnhancedScanPlan } from './enhanced-runner.js';
import { explorePageLayers } from './layers.js';
import {
  acquireTargetPage,
  createSessionPool,
  launchScanBrowser,
  parseTargetOrigin,
  sessionPoolKey,
} from './lease.js';
import { createEmptyAnalysis, measureView } from './measure.js';
import { extractBaseWithHydrationGuard, loadBaselinePage, verifyMainDocument } from './ready.js';

export async function runScanBatch(options: ExtendedScanRequest): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  assertNoUnsupportedDeferredOptions(options, 'scanUrls options');
  assertNoUnsupportedDeferredOptions(options.analyzerOptions, 'scanUrls analyzerOptions');
  assertNoUnsupportedDeferredOptions(options.extractOptions, 'scanUrls extractOptions');
  if (!options.urls || options.urls.length === 0) {
    throw new RangeError('scanUrls requires at least one URL');
  }
  const waitMs = options.waitAfterLoadMs ?? 0;
  if (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0 || waitMs > 60_000) {
    throw new RangeError(
      `waitAfterLoadMs must be a finite number in [0, 60000], got ${String(waitMs)}`,
    );
  }
  const navTimeoutMs = options.timeoutMs ?? 25_000;
  if (
    typeof navTimeoutMs !== 'number' ||
    !Number.isFinite(navTimeoutMs) ||
    navTimeoutMs < 1_000 ||
    navTimeoutMs > 120_000
  ) {
    throw new RangeError(
      `timeoutMs must be a finite number in [1000, 120000], got ${String(navTimeoutMs)}`,
    );
  }
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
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
  const rawAdvisories = options.analyzerOptions?.advisories as unknown;
  if (
    rawAdvisories !== undefined &&
    rawAdvisories !== 'off' &&
    rawAdvisories !== 'craft' &&
    rawAdvisories !== 'ai-slop'
  ) {
    throw new RangeError(
      `advisories must be "off", "craft", or "ai-slop", got ${typeof rawAdvisories === 'string' ? `"${rawAdvisories}"` : String(rawAdvisories)}`,
    );
  }
  const rawSurface = options.analyzerOptions?.surface as unknown;
  if (
    rawSurface !== undefined &&
    rawSurface !== 'auto' &&
    rawSurface !== 'app-workspace' &&
    rawSurface !== 'marketing-landing'
  ) {
    throw new RangeError(
      `surface must be "auto", "app-workspace", or "marketing-landing", got ${typeof rawSurface === 'string' ? `"${rawSurface}"` : String(rawSurface)}`,
    );
  }

  if (hasEnhancedOr084Options(options)) {
    const planRes = await runEnhancedScanPlan(options);
    return {
      results: [...planRes.results] as unknown as ScanView[],
      reportJsonPath: planRes.reportJsonPath,
      reportHtmlPath: planRes.reportHtmlPath,
      reportWriteErrors: planRes.reportWriteErrors,
    };
  }
  const maxLayersPerPage = validateLayerOptions({
    exploreLayers: options.exploreLayers,
    maxLayersPerPage: options.maxLayersPerPage,
    layerInteractions: options.layerInteractions,
  });
  validatePopoverLayerRuleOptions(options.analyzerOptions?.popoverRules);

  const exploreLayers = options.exploreLayers ?? false;
  const layerInteractions = options.layerInteractions ?? [];
  const multiLayerEnabled = exploreLayers || layerInteractions.length > 0;

  const viewports =
    options.viewports && options.viewports.length > 0
      ? options.viewports
      : [VIEWPORT_PRESETS['13inch'], VIEWPORT_PRESETS['27inch-1080p']];
  for (const vp of viewports) validateViewport(vp);

  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const protectedErrors: string[] = [];
  const protect =
    outDir && options.protectedInputPaths?.length
      ? await protectNativeInputs(options.protectedInputPaths)
      : undefined;
  const checkOutputPath: typeof protect =
    protect &&
    (async (path, file) => {
      try {
        await protect(path, file);
      } catch (err) {
        protectedErrors.push(errorText(err));
        throw err;
      }
    });
  const shotsDir = outDir ? resolve(outDir, 'screenshots') : undefined;
  const cropsDir = shotsDir ? resolve(shotsDir, 'crops') : undefined;
  const concurrency = options.concurrency === undefined ? 1 : options.concurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
    throw new RangeError('concurrency must be an integer in [1, 4]');
  }
  for (const key of [
    'allowHttpErrorStatus',
    'waitForFonts',
    'sharedSession',
    'mobileEmulation',
  ] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new TypeError(`${key} must be a boolean`);
    }
  }
  if (
    options.readySelector !== undefined &&
    (typeof options.readySelector !== 'string' || !options.readySelector.trim())
  ) {
    throw new TypeError('readySelector must be a non-empty string');
  }
  if (options.waitForReady !== undefined && typeof options.waitForReady !== 'function') {
    throw new TypeError('waitForReady must be a function');
  }
  const shared = options.sharedSession ?? !!options.localStorageInit;
  const results: ScanView[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;

  const browser = await launchScanBrowser(options.checkPillOptical);
  try {
    const pool = createSessionPool();
    const scanId = randomUUID();
    const plannedBaseViews = viewports.length * options.urls.length;

    const scanTarget = async (vp: ViewportPreset, url: string, ordinal: number) => {
      const targetResults: ScanView[] = [];
      const attempts: LayerAttempt[] = [];
      const initialFailures: LayerAttempt[] = [];
      const timings = newTimings();
      const started = performance.now();
      const mobile = resolveMobileEmulationForPreset(vp, 'legacy', options.mobileEmulation);
      const targetOrigin = parseTargetOrigin(url);
      const localOriginKey =
        options.localStorageInit && Object.keys(options.localStorageInit).length > 0
          ? targetOrigin
          : undefined;
      const poolKey = sessionPoolKey(mobile, undefined, localOriginKey);
      let context: BrowserContext | undefined;
      let current: MainDocument | undefined;
      const deadline = createTargetDeadline(navTimeoutMs, started, checkOutputPath);
      deadline.bindCloseOnExpire(() => {
        if (context) void context.close().catch(() => {});
      });

      try {
        const lease = await acquireTargetPage(
          browser,
          pool,
          vp,
          mobile,
          shared,
          options.localStorageInit,
          deadline.budget,
          (ctx) => {
            context = ctx;
          },
          { targetOrigin },
        );
        const { page, main } = lease;
        const doLoadBaseline = () =>
          loadBaselinePage({
            page,
            url,
            main,
            options,
            waitMs,
            timings,
            deadline,
            setCurrentDocument: (doc) => {
              current = doc;
            },
          });

        await doLoadBaseline();
        deadline.setPhase('extraction');
        const baseLayer: LayerMeta | undefined = multiLayerEnabled
          ? {
              id: 'layer-0',
              kind: 'base',
              label: pickLang(resolvedLang, '主页面', 'Base Page'),
              index: 0,
            }
          : undefined;

        let initialOverlays: DiscoveredInitialOverlay[] = multiLayerEnabled
          ? await evalLayerProbe(page, {
              op: 'discover-initial-overlays',
              maxOverlays: maxLayersPerPage,
            })
          : [];
        const knownLayerSurfaceSelectors = new Set<string>(
          multiLayerEnabled
            ? ['[data-lrp-overlay-shell]', ...initialOverlays.map((overlay) => overlay.selector)]
            : [],
        );

        const baseExtractOptions: DomExtractOptions = {
          ...options.extractOptions,
          excludeOverlays: multiLayerEnabled ? true : options.extractOptions?.excludeOverlays,
        };
        const hydration = await extractBaseWithHydrationGuard({
          page,
          main,
          options,
          baseExtractOptions,
          multiLayerEnabled,
          maxLayersPerPage,
          initialOverlays,
          knownLayerSurfaceSelectors,
          timings,
        });
        const extracted = hydration.extracted;
        initialOverlays = hydration.initialOverlays;

        verifyMainDocument(main, options.allowHttpErrorStatus);
        deadline.setPhase('analysis');
        const filePrefix = `${sanitizeArtifactSlug(vp.id)}_${ordinal}_${sanitizeArtifactSlug(redactEndpointUrl(url))}_${scanId}`;
        const viewOptions = (prefix: string): OpenPageOptions => ({
          ...options,
          screenshotPath:
            shotsDir && captureMode !== 'never' ? resolve(shotsDir, `${prefix}.png`) : undefined,
          cropsDir: captureCropsEnabled ? cropsDir : undefined,
          cropFilePrefix: prefix,
        });
        const localStorageInitKeys = summarizeLocalStorageInitDigests(options.localStorageInit);
        const baseEnhancedMeta =
          options.extendedChecks === true ||
          options.analyzerOptions?.advisories === 'craft' ||
          options.analyzerOptions?.advisories === 'ai-slop' ||
          options.analyzerOptions?.layoutSpec?.version === 2
            ? {
                mobileEmulation: mobile,
                requestedUrl: url,
                localStorageInitKeys,
                ordinal,
                planned: plannedBaseViews,
              }
            : undefined;
        const base = await measureView(
          page,
          vp,
          extracted,
          viewOptions(filePrefix),
          timings,
          2,
          baseLayer,
          multiLayerEnabled
            ? { knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors) }
            : undefined,
          deadline.budget,
          baseEnhancedMeta,
        );
        if (!deadline.isExpired() && !page.isClosed()) {
          verifyMainDocument(main, options.allowHttpErrorStatus);
        }
        const authRedirect = detectAuthRedirect(url, main.url, resolvedLang);
        const safeMainUrl =
          baseEnhancedMeta !== undefined ? redactEndpointUrl(main.url) : main.url;
        const recordedBase = {
          ...base,
          url: safeMainUrl,
          httpStatus: main.httpStatus,
          ...authRedirect,
        };
        targetResults.push(recordedBase);
        if (deadline.isExpired()) return targetResults;
        deadline.setPhase('layers');

        if (multiLayerEnabled) {
          await explorePageLayers({
            page,
            vp,
            main,
            base: recordedBase,
            options,
            exploreLayers,
            maxLayersPerPage,
            layerInteractions,
            initialOverlays,
            knownLayerSurfaceSelectors,
            filePrefix,
            viewOptions,
            buildLayerEnhancedMeta: baseEnhancedMeta ? () => baseEnhancedMeta : undefined,
            timings,
            deadline,
            loadBaselinePage: doLoadBaseline,
            results: targetResults,
            attempts,
            initialFailures,
          });
        }
      } catch (err) {
        if (shared) pool.sessions.delete(poolKey);
        const message = redactSecretsInText(
          errorText(deadline.isExpired() ? deadline.budget.signal.reason : err),
        );
        const failure = current && documentFailure(current, options.allowHttpErrorStatus);
        const safeFailure = failure ? redactSecretsInText(failure) : undefined;
        targetResults.push({
          url: redactEndpointUrl(current?.url ?? url),
          title: '',
          platform: 'web',
          unit: 'px',
          viewport: vp,
          phase: deadline.getPhase(),
          httpStatus: current?.httpStatus,
          timings,
          analysis: createEmptyAnalysis(vp),
          error: safeFailure && !message.includes(safeFailure) ? `${safeFailure}. ${message}` : message,
          scannedAt: new Date().toISOString(),
        });
      } finally {
        deadline.dispose();
        for (const { label, triggerSelector } of layerInteractions.slice(attempts.length)) {
          attempts.push({
            label,
            triggerSelector,
            status: 'skipped',
            error: 'Scan stopped before interaction',
          });
        }
        if (initialFailures.length || attempts.length) {
          targetResults[0] = {
            ...targetResults[0],
            layerAttempts: [...initialFailures, ...attempts],
          };
        }
        if (deadline.isExpired()) pool.sessions.delete(poolKey);
        if (!shared || !pool.sessions.has(poolKey)) await context?.close().catch(() => {});
        timings.totalMs = performance.now() - started;
      }
      return targetResults;
    };

    // Bound simultaneous DPR=2 frame area as well as page count. Oversized views run alone.
    let batch: Promise<ScanView[]>[] = [];
    let pixels = 0;
    let ordinal = 0;
    const flush = async () => {
      for (const views of await Promise.all(batch)) results.push(...views);
      batch = [];
      pixels = 0;
    };
    for (const vp of viewports) {
      const cost = vp.width * vp.height * 4;
      for (const url of options.urls) {
        if (
          batch.length &&
          (shared || batch.length >= concurrency || pixels + cost > MAX_PNG_PIXELS)
        ) {
          await flush();
        }
        batch.push(scanTarget(vp, url, ++ordinal));
        pixels += cost;
      }
    }
    await flush();
    if (results.length > 0 && results.some((v) => v.provenance)) {
      const hasAnyErrorOrIncompleteLayer = results.some(
        (v) =>
          Boolean(v.error) ||
          Boolean(v.layerAttempts?.some((a) => a.status !== 'succeeded')),
      );
      for (let i = 0; i < results.length; i++) {
        const v = results[i];
        if (!v.provenance) continue;
        results[i] = {
          ...v,
          provenance: {
            ...v.provenance,
            ordinal: i + 1,
            planned: results.length,
            complete: hasAnyErrorOrIncompleteLayer ? false : v.provenance.complete,
            key: { ...v.provenance.key, ordinal: i + 1 },
          },
        };
      }
    }
  } finally {
    // Nested cleanup: browser.close() errors MUST NEVER prevent report persistence
    try {
      await browser?.close();
    } catch {
      // Ignore close error so report persistence still executes
    } finally {
      if (outDir && results.length > 0) {
        const lang = options.lang ?? options.analyzerOptions?.lang;
        if (protect) {
          ({ reportJsonPath, reportHtmlPath, reportWriteErrors } = await writeNativeReports(
            results,
            outDir,
            lang,
            protect,
            protectedErrors,
          ));
        } else {
          const written = await writeScanReportFiles(results, outDir, { lang });
          reportJsonPath = written.reportJsonPath;
          reportHtmlPath = written.reportHtmlPath;
          if (written.errors.length > 0) reportWriteErrors = written.errors;
        }
      }
    }
  }

  return {
    results,
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
