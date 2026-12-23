import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { VIEWPORT_PRESETS } from '../../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../../core/i18n.js';
import { validatePopoverLayerRuleOptions } from '../../../core/layer-rules.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { ExtendedScanView, LayerAttempt, ScanView } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { sanitizeArtifactSlug } from '../../../runtime/node-pipeline.js';
import {
  protectNativeInputs,
  writeNativeReports,
  writeScanReportFiles,
  type ProtectedInput,
} from '../../../runtime/report-writer.js';
import { handleConsentSurface } from '../coverage/consent.js';
import { traversePageFolds } from '../coverage/folds.js';
import {
  planCoverage,
  resolveMobileEmulationForPreset,
  type CoverageExecutionPlan,
} from '../coverage/plan.js';
import { restoreAnimationShield, waitForCoverageQuiescence } from '../coverage/quiescence.js';
import { captureSpaBaseline, createSpaRecoveryStack } from '../coverage/recovery.js';
import {
  acquireReadOnlyCdpLease,
  loadProtectedStorageState,
  redactEndpointUrl,
  redactSecretsInText,
  type LoadedStorageState,
} from '../coverage/session.js';
import { validateDynamicDispatchPlan } from '../dynamic/dispatch.js';
import { runFocusProbe, type FocusProbeTarget } from '../dynamic/focus.js';
import { runResponsiveSweep } from '../dynamic/sweep.js';
import type { DomExtractOptions } from '../extractor/wire/types.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { DiscoveredInitialOverlay } from '../layer-probe/types.js';
import { collectDynamic } from '../programs/collectDynamic.js';
import {
  createTargetDeadline,
  errorText,
  newTimings,
  timed,
  validateLayerOptions,
  validateViewport,
  type ExtendedScanRequest,
  type OpenPageOptions,
  type ScanPlanResult,
} from './budget.js';
import { detectAuthRedirect, documentFailure, type MainDocument } from './document.js';
import { explorePageLayers } from './layers.js';
import {
  acquireTargetPage,
  createSessionPool,
  launchScanBrowser,
  parseTargetOrigin,
  sessionPoolKey,
} from './lease.js';
import { createEmptyAnalysis, extractView, measureView } from './measure.js';
import { extractBaseWithHydrationGuard, loadBaselinePage, verifyMainDocument } from './ready.js';

export function hasEnhancedOr084Options(options: ExtendedScanRequest): boolean {
  return (
    options.coverageMode === 'enhanced' ||
    options.folds !== undefined ||
    options.fullPage === true ||
    options.colorScheme !== undefined ||
    options.cdpUrl !== undefined ||
    options.storageState !== undefined ||
    options.consentMode !== undefined ||
    options.maxObservations !== undefined ||
    options.budgetMs !== undefined ||
    options.opticalV2 === true ||
    options.focusProbe === true ||
    options.responsiveSweep === true ||
    options.rootCause === true
  );
}

function validateEnhancedOptionTypes(options: ExtendedScanRequest): void {
  for (const key of [
    'fullPage',
    'opticalV2',
    'focusProbe',
    'responsiveSweep',
    'rootCause',
  ] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new TypeError(`${key} must be a boolean, got ${typeof options[key]}`);
    }
  }
  if (
    options.coverageMode !== undefined &&
    options.coverageMode !== 'legacy' &&
    options.coverageMode !== 'enhanced'
  ) {
    throw new RangeError(`coverageMode must be "legacy" or "enhanced"`);
  }
  if (
    options.colorScheme !== undefined &&
    options.colorScheme !== 'light' &&
    options.colorScheme !== 'dark' &&
    options.colorScheme !== 'both'
  ) {
    throw new RangeError(`colorScheme must be "light", "dark", or "both"`);
  }
  if (
    options.consentMode !== undefined &&
    options.consentMode !== 'isolate' &&
    options.consentMode !== 'dismiss'
  ) {
    throw new RangeError(`consentMode must be "isolate" or "dismiss"`);
  }
  if (options.budgetMs !== undefined) {
    if (
      typeof options.budgetMs !== 'number' ||
      !Number.isFinite(options.budgetMs) ||
      options.budgetMs < 1_000 ||
      options.budgetMs > 120_000
    ) {
      throw new RangeError(
        `budgetMs must be a finite number in [1000, 120000], got ${String(options.budgetMs)}`,
      );
    }
  }
  if (options.cdpUrl) {
    const extraConflicts: string[] = [];
    if (options.beforeScan) extraConflicts.push('beforeScan');
    if (options.localStorageInit && Object.keys(options.localStorageInit).length > 0) {
      extraConflicts.push('localStorageInit');
    }
    if (options.layerInteractions && options.layerInteractions.length > 0) {
      extraConflicts.push('layerInteractions');
    }
    if (extraConflicts.length > 0) {
      throw new RangeError(
        `cdpUrl is strictly read-only and cannot be combined with: ${extraConflicts.join(', ')}`,
      );
    }
  }
}

function selectFocusProbeTargets(atoms: readonly { readonly id: string; readonly kind: string; readonly selector: string; readonly isDisabled?: boolean; readonly rect: FocusProbeTarget['targetRect'] }[]): FocusProbeTarget[] {
  const out: FocusProbeTarget[] = [];
  const seen = new Set<string>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' || atom.isDisabled) continue;
    if (!atom.selector || seen.has(atom.selector)) continue;
    seen.add(atom.selector);
    out.push({
      selector: atom.selector,
      targetRect: atom.rect,
    });
    if (out.length >= 12) break;
  }
  return out;
}

async function runReadOnlyCdpPlan(
  options: ExtendedScanRequest,
  plan: CoverageExecutionPlan,
  navTimeoutMs: number,
  outDir: string | undefined,
  protectedInputs: readonly ProtectedInput[],
): Promise<ScanPlanResult> {
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const results: ScanView[] = [];
  const protectedErrors: string[] = [];
  const protect =
    outDir && protectedInputs.length > 0
      ? await protectNativeInputs(protectedInputs)
      : undefined;

  let ordinal = 0;
  for (const url of options.urls) {
    ordinal++;
    const timings = newTimings();
    const started = performance.now();
    const deadline = createTargetDeadline(navTimeoutMs, started);
    const lease = await acquireReadOnlyCdpLease({
      cdpUrl: plan.cdpUrl!,
      targetUrlMatch: url,
      timeoutMs: navTimeoutMs,
    });
    try {
      const page: Page = lease.page;
      const pageInfo = await page.evaluate(() => ({
        width: Math.max(200, Math.round(window.innerWidth || 1280)),
        height: Math.max(200, Math.round(window.innerHeight || 800)),
        dpr: Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,
      }));
      const vp: ViewportPreset = {
        id: `${pageInfo.width}x${pageInfo.height}`,
        label: `CDP ${pageInfo.width}×${pageInfo.height}`,
        width: pageInfo.width,
        height: pageInfo.height,
      };
      const extracted = await timed(timings, 'extractionMs', () =>
        extractView(page, options.extractOptions, options.analyzerOptions?.guidelines, {
          extendedChecks: options.extendedChecks,
          coverageMode: plan.coverageMode,
          advisories: options.analyzerOptions?.advisories,
          layoutSpecVersion: options.analyzerOptions?.layoutSpec?.version,
          rootCause: options.rootCause,
          opticalV2: options.opticalV2,
        }),
      );
      const view = await measureView(
        page,
        vp,
        extracted,
        {
          ...options,
          coverageMode: plan.coverageMode,
          isolateWatermarks: false,
          captureScreenshots: 'never',
        },
        timings,
        pageInfo.dpr,
        undefined,
        undefined,
        deadline.budget,
        {
          coverageMode: plan.coverageMode,
          readOnlyCdp: true,
          ordinal,
          planned: options.urls.length,
          planKey: `web:cdp:${vp.width}x${vp.height}`,
          requestedUrl: redactEndpointUrl(url),
          enableComparisons: plan.coverageMode === 'enhanced',
          forceProvenance: true,
        },
      );
      timings.totalMs = performance.now() - started;
      results.push(view);
    } finally {
      deadline.dispose();
      await lease.release();
    }
  }

  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;
  if (outDir && results.length > 0) {
    if (protect) {
      ({ reportJsonPath, reportHtmlPath, reportWriteErrors } = await writeNativeReports(
        results,
        outDir,
        resolvedLang,
        protect,
        protectedErrors,
      ));
    } else {
      const written = await writeScanReportFiles(results, outDir, { lang: resolvedLang });
      reportJsonPath = written.reportJsonPath;
      reportHtmlPath = written.reportHtmlPath;
      if (written.errors.length > 0) reportWriteErrors = written.errors;
    }
  }

  return {
    results: results as unknown as readonly ExtendedScanView[],
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}

export async function runEnhancedScanPlan(options: ExtendedScanRequest): Promise<ScanPlanResult> {
  validateEnhancedOptionTypes(options);

  const explicitViewports =
    options.viewports && options.viewports.length > 0 ? options.viewports : undefined;
  const viewports = explicitViewports ?? [VIEWPORT_PRESETS['13inch'], VIEWPORT_PRESETS['27inch-1080p']];
  for (const vp of viewports) validateViewport(vp);

  const maxLayersPerPage = validateLayerOptions({
    exploreLayers: options.exploreLayers,
    maxLayersPerPage: options.maxLayersPerPage,
    layerInteractions: options.layerInteractions,
  });
  validatePopoverLayerRuleOptions(options.analyzerOptions?.popoverRules);

  const plan = planCoverage({
    urls: options.urls,
    viewports: options.cdpUrl ? explicitViewports : viewports,
    coverageMode: options.coverageMode,
    folds: options.folds,
    fullPage: options.fullPage,
    colorScheme: options.colorScheme,
    cdpUrl: options.cdpUrl,
    storageState: options.storageState,
    sharedSession: options.sharedSession,
    consentMode: options.consentMode,
    mobileEmulation: options.mobileEmulation,
    exploreLayers: options.exploreLayers,
    maxLayersPerPage: options.exploreLayers ? maxLayersPerPage : undefined,
    focusProbe: options.focusProbe,
    responsiveSweep: options.responsiveSweep,
    maxObservations: options.maxObservations,
  });

  validateDynamicDispatchPlan({
    focusProbe: options.focusProbe,
    responsiveSweep: options.responsiveSweep,
    folds: plan.folds,
    exploreLayers: options.exploreLayers,
    cdpUrl: options.cdpUrl,
  });

  const navTimeoutMs = options.budgetMs ?? options.timeoutMs ?? 25_000;
  if (
    typeof navTimeoutMs !== 'number' ||
    !Number.isFinite(navTimeoutMs) ||
    navTimeoutMs < 1_000 ||
    navTimeoutMs > 120_000
  ) {
    throw new RangeError(
      `timeoutMs/budgetMs must be a finite number in [1000, 120000], got ${String(navTimeoutMs)}`,
    );
  }
  const waitMs = options.waitAfterLoadMs ?? 0;
  if (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0 || waitMs > 60_000) {
    throw new RangeError(
      `waitAfterLoadMs must be a finite number in [0, 60000], got ${String(waitMs)}`,
    );
  }

  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const protectedInputs: ProtectedInput[] = [...(options.protectedInputPaths ?? [])];

  if (plan.cdpUrl) {
    return runReadOnlyCdpPlan(options, plan, navTimeoutMs, outDir, protectedInputs);
  }

  let loadedStorage: LoadedStorageState | undefined;
  if (plan.storageState) {
    loadedStorage = await loadProtectedStorageState(plan.storageState);
    protectedInputs.push(loadedStorage.protectedInput);
  }

  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const protectedErrors: string[] = [];
  const protect =
    outDir && protectedInputs.length > 0
      ? await protectNativeInputs(protectedInputs)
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
  const exploreLayers = options.exploreLayers ?? false;
  const layerInteractions = options.layerInteractions ?? [];
  const multiLayerEnabled = exploreLayers || layerInteractions.length > 0;
  const shared = options.sharedSession ?? !!options.localStorageInit;
  const schemesToRun: readonly ('light' | 'dark' | undefined)[] =
    options.colorScheme !== undefined ? plan.schemes : [undefined];

  // Group planned fold slots by (url, scheme, viewport) respecting plan.maxObservations
  interface TargetGroup {
    readonly url: string;
    readonly scheme?: 'light' | 'dark';
    readonly viewport: ViewportPreset;
    readonly mobile: boolean;
    readonly plannedFolds: number;
    readonly grantedLayerSlots: number;
  }
  const groups: TargetGroup[] = [];
  for (const url of options.urls) {
    let usedSlots = 0;
    for (const scheme of schemesToRun) {
      for (const vp of viewports) {
        if (usedSlots >= plan.maxObservations) break;
        const remainingSlots = plan.maxObservations - usedSlots;
        const mobile = resolveMobileEmulationForPreset(
          vp,
          plan.coverageMode,
          options.mobileEmulation,
          Boolean(options.responsiveSweep),
        );
        const requestedLayers = exploreLayers ? maxLayersPerPage : 1;
        const plannedFolds = Math.max(
          1,
          Math.min(plan.folds, Math.floor(remainingSlots / Math.min(requestedLayers, remainingSlots))),
        );
        const grantedLayerSlots = Math.min(requestedLayers, remainingSlots);
        usedSlots += plannedFolds * grantedLayerSlots;
        groups.push({
          url,
          scheme,
          viewport: vp,
          mobile,
          plannedFolds,
          grantedLayerSlots,
        });
      }
    }
  }

  const totalPlannedObservations = groups.reduce((s, g) => s + g.plannedFolds, 0);
  const results: ScanView[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;

  const browser = await launchScanBrowser(options.checkPillOptical);
  try {
    const pool = createSessionPool();
    const scanId = randomUUID();
    let globalOrdinal = 0;

    for (const group of groups) {
      const { url, scheme, viewport: vp, mobile, plannedFolds, grantedLayerSlots } = group;
      const targetOrigin = parseTargetOrigin(url);
      const localOriginKey =
        options.localStorageInit && Object.keys(options.localStorageInit).length > 0
          ? targetOrigin
          : undefined;
      const poolKey = sessionPoolKey(mobile, scheme, localOriginKey);
      const targetResults: ScanView[] = [];
      const attempts: LayerAttempt[] = [];
      const initialFailures: LayerAttempt[] = [];
      const timings = newTimings();
      const started = performance.now();
      let context: BrowserContext | undefined;
      let current: MainDocument | undefined;
      let animShieldToken: string | undefined;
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
          {
            colorScheme: scheme,
            storageState: loadedStorage?.state,
            targetOrigin,
          },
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

        // Enhanced quiescence + consent handling + LIFO SPA recovery stack
        const spaBaseline =
          plan.coverageMode === 'enhanced' ? await captureSpaBaseline(page) : undefined;
        const spaStack = spaBaseline ? createSpaRecoveryStack(spaBaseline, true) : undefined;

        if (plan.coverageMode === 'enhanced') {
          const q = await waitForCoverageQuiescence(page, {
            maxWaitMs: Math.min(3500, deadline.budget.remaining()),
            ownedPage: true,
            animationShield: false,
          });
          if (q.animationShieldToken) {
            animShieldToken = q.animationShieldToken;
            spaStack?.push({
              label: 'restore-animation-shield',
              undo: () => restoreAnimationShield(page, q.animationShieldToken),
            });
          }
        }

        const consent =
          plan.coverageMode === 'enhanced' || plan.consentMode === 'dismiss'
            ? await handleConsentSurface(page, {
                mode: plan.consentMode,
                ownedPage: true,
                timeoutMs: Math.min(1200, deadline.budget.remaining()),
              })
            : undefined;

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
              maxOverlays: grantedLayerSlots,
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

        const runSingleFoldObservation = async (foldIndex: number, scrollX: number, scrollY: number) => {
          const ord = ++globalOrdinal;
          const hydration = await extractBaseWithHydrationGuard({
            page,
            main,
            options: { ...options, coverageMode: plan.coverageMode },
            baseExtractOptions,
            multiLayerEnabled,
            maxLayersPerPage: grantedLayerSlots,
            initialOverlays,
            knownLayerSurfaceSelectors,
            timings,
          });
          const extracted = hydration.extracted;
          initialOverlays = hydration.initialOverlays;

          verifyMainDocument(main, options.allowHttpErrorStatus);
          deadline.setPhase('analysis');

          // Optional focus probe & responsive sweep on fold 0
          let focusResult =
            foldIndex === 0 && options.focusProbe === true
              ? await runFocusProbe(page, {
                  targets: selectFocusProbeTargets(extracted.capture.atoms),
                  viewport: extracted.capture.viewport,
                  scaleFactor: 2,
                  occlusionMasks: extracted.capture.opticalOcclusions,
                  lang: resolvedLang,
                })
              : undefined;

          const sweepResult =
            foldIndex === 0 && options.responsiveSweep === true
              ? await runResponsiveSweep(page, {
                  height: vp.height,
                  analyzerOptions: options.analyzerOptions,
                  lang: resolvedLang,
                  collectDynamicFn: collectDynamic,
                })
              : undefined;

          const filePrefix = `${sanitizeArtifactSlug(vp.id)}_${scheme ?? 'def'}_f${foldIndex}_${ord}_${sanitizeArtifactSlug(redactEndpointUrl(url))}_${scanId}`;
          const viewOptions = (prefix: string): OpenPageOptions => ({
            ...options,
            coverageMode: plan.coverageMode,
            screenshotPath:
              shotsDir && captureMode !== 'never' ? resolve(shotsDir, `${prefix}.png`) : undefined,
            cropsDir: captureCropsEnabled ? cropsDir : undefined,
            cropFilePrefix: prefix,
          });
          const remainingForLayers = Math.max(0, grantedLayerSlots - 1);
          const layerBudgetTruncated =
            multiLayerEnabled &&
            (remainingForLayers < maxLayersPerPage || initialOverlays.length > remainingForLayers);
          const authRedirect = detectAuthRedirect(url, main.url, resolvedLang);
          const sharedEnhancedFields = {
            coverageMode: plan.coverageMode,
            foldIndex,
            totalFolds: plannedFolds,
            scrollX,
            scrollY,
            colorScheme: scheme,
            requestedColorScheme: options.colorScheme,
            consentMode: plan.consentMode,
            mobileEmulation: mobile,
            planKey: `web:${vp.id}:${vp.width}x${vp.height}:${scheme ?? 'no-preference'}:f${plannedFolds}`,
            requestedUrl: url,
            httpStatus: main.httpStatus,
            redirectedFrom: authRedirect?.redirectedFrom,
            complete: !plan.truncated && !layerBudgetTruncated,
            enableComparisons:
              plan.coverageMode === 'enhanced' ||
              options.focusProbe === true ||
              options.responsiveSweep === true,
            forceProvenance: true,
          };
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
            {
              ...sharedEnhancedFields,
              ordinal: ord,
              planned: totalPlannedObservations,
              hasConsentWall: consent?.detected && !consent.dismissed,
              extraOpticalOcclusions: consent?.isolationRects,
              focusEvaluations: focusResult?.evaluations,
              focusReferences: focusResult?.referenceItems,
              responsiveSweep: sweepResult?.analysis,
            },
          );
          if (!deadline.isExpired() && !page.isClosed()) {
            verifyMainDocument(main, options.allowHttpErrorStatus);
          }
          const redactedBase: ScanView = {
            ...base,
            url: redactEndpointUrl(main.url),
            httpStatus: main.httpStatus,
            ...authRedirect,
          };
          targetResults.push(redactedBase);

          if (
            foldIndex === 0 &&
            multiLayerEnabled &&
            remainingForLayers > 0 &&
            !deadline.isExpired()
          ) {
            deadline.setPhase('layers');
            await explorePageLayers({
              page,
              vp,
              main,
              base: redactedBase,
              options: { ...options, coverageMode: plan.coverageMode },
              exploreLayers,
              maxLayersPerPage: remainingForLayers,
              layerInteractions,
              initialOverlays,
              knownLayerSurfaceSelectors,
              filePrefix,
              viewOptions,
              buildLayerEnhancedMeta: () => ({
                ...sharedEnhancedFields,
                ordinal: ++globalOrdinal,
                planned: totalPlannedObservations,
              }),
              timings,
              deadline,
              loadBaselinePage: doLoadBaseline,
              results: targetResults,
              attempts,
              initialFailures,
            });
          }
          focusResult = undefined;
        };

        if (plannedFolds > 1) {
          await traversePageFolds(page, {
            maxFolds: plannedFolds,
            observeFold: async (step) => {
              await runSingleFoldObservation(step.foldIndex, step.scrollX, step.scrollY);
            },
          });
        } else {
          await runSingleFoldObservation(0, 0, 0);
        }

        if (spaStack) {
          const recovery = await spaStack
            .unwindAndVerify(page)
            .catch(() => ({ status: 'failed' as const, mismatches: ['recovery-error'], sessionInvalidated: true }));
          if (recovery.status !== 'restored' || recovery.sessionInvalidated) {
            pool.sessions.delete(poolKey);
          }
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
        if (animShieldToken && context) {
          for (const p of context.pages()) {
            if (!p.isClosed()) await restoreAnimationShield(p, animShieldToken);
          }
        }
        for (const { label, triggerSelector } of layerInteractions.slice(attempts.length)) {
          attempts.push({
            label,
            triggerSelector,
            status: 'skipped',
            error: 'Scan stopped before interaction',
          });
        }
        if ((initialFailures.length || attempts.length) && targetResults[0]) {
          targetResults[0] = {
            ...targetResults[0],
            layerAttempts: [...initialFailures, ...attempts],
          };
        }
        if (deadline.isExpired()) pool.sessions.delete(poolKey);
        if (!shared || !pool.sessions.has(poolKey)) await context?.close().catch(() => {});
        timings.totalMs = performance.now() - started;
      }

      results.push(...targetResults);
    }
  } finally {
    try {
      await browser?.close();
    } catch {
      // Ignore close error so report persistence still executes
    } finally {
      if (outDir && results.length > 0) {
        if (protect) {
          ({ reportJsonPath, reportHtmlPath, reportWriteErrors } = await writeNativeReports(
            results,
            outDir,
            resolvedLang,
            protect,
            protectedErrors,
          ));
        } else {
          const written = await writeScanReportFiles(results, outDir, { lang: resolvedLang });
          reportJsonPath = written.reportJsonPath;
          reportHtmlPath = written.reportHtmlPath;
          if (written.errors.length > 0) reportWriteErrors = written.errors;
        }
      }
    }
  }

  return {
    results: results as unknown as readonly ExtendedScanView[],
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
