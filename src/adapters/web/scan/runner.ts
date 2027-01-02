import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { BrowserContext } from 'playwright';
import { mergeDynamicComparisonResults } from '../../../core/dynamic/compare.js';
import type { ThemeStateSnapshot } from '../../../core/dynamic/theme-regression.js';
import { normalizeReportLang, pickLang } from '../../../core/i18n.js';
import { validatePopoverLayerRuleOptions } from '../../../core/layer-rules.js';
import {
  assertNoUnsupportedDeferredOptions,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  validateExtendedWebRequestOptions,
} from '../../../core/options-validation.js';
import { MAX_PNG_PIXELS } from '../../../core/png-codec.js';
import {
  sanitizeRouteUrlForProvenance,
  sanitizeUrlForDisplay,
} from '../../../core/url-sanitize.js';
import type { LayerAttempt, ScanView } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { sanitizeArtifactSlug } from '../../../runtime/node-pipeline.js';
import type { ProtectedInput } from '../../../runtime/report-writer.js';
import { assertNoSymlinkPathPrefix } from '../../../runtime/safe-fs.js';
import { runCoverageOnPage } from '../coverage/dispatch.js';
import {
  groupPlannedObservations,
  planCoverage,
  type PlannedTargetGroup,
} from '../coverage/plan.js';
import { restoreAnimationShield } from '../coverage/quiescence.js';
import {
  computeSessionPartitionFingerprint,
  loadProtectedStorageState,
  summarizeLocalStorageInitDigests,
  summarizeStorageStateKeys,
  type LoadedStorageState,
} from '../coverage/session.js';
import {
  dispatchDynamicProbes,
  validateDynamicDispatchPlan,
} from '../dynamic/dispatch.js';
import type { FocusProbeTarget } from '../dynamic/focus.js';
import {
  buildThemeStateSnapshotFromFrame,
  refineThemeSwitchWithColdDark,
  type ThemeSwitchProbeRunResult,
} from '../dynamic/theme-switch.js';
import type { DomExtractOptions } from '../extractor/wire/types.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { DiscoveredInitialOverlay } from '../layer-probe/types.js';
import { collectDynamic } from '../programs/collectDynamic.js';
import {
  createTargetDeadline,
  newTimings,
  validateLayerOptions,
  validateViewport,
  type OpenPageOptions,
  type ScanTargetOptions,
} from './budget.js';
import { runReadOnlyCdpPlan } from './cdp-runner.js';
import {
  buildZeroAtomDiagnosticHint,
  detectAuthRedirect,
  documentFailure,
  type MainDocument,
} from './document.js';
import { explorePageLayers } from './layers.js';
import {
  acquireTargetPage,
  createSessionPool,
  launchScanBrowser,
  parseTargetOrigin,
  sessionPoolKey,
} from './lease.js';
import { buildViewProvenance, computeUrlFingerprint, measureView } from './measure.js';
import {
  buildFailedScanView,
  createProtectedOutputTracker,
  finalizePlanProvenance,
  persistWebScanReports,
} from './persist.js';
import { extractBaseWithHydrationGuard, loadBaselinePage, verifyMainDocument } from './ready.js';

function selectFocusProbeTargets(
  atoms: readonly {
    readonly id: string;
    readonly kind: string;
    readonly selector: string;
    readonly inPageHeader?: boolean;
    readonly isDisabled?: boolean;
    readonly rect: FocusProbeTarget['targetRect'];
  }[],
): FocusProbeTarget[] {
  const out: FocusProbeTarget[] = [];
  const seen = new Set<string>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' || atom.isDisabled) continue;
    if (!atom.selector || seen.has(atom.selector)) continue;
    seen.add(atom.selector);
    const landmark: FocusProbeTarget['landmark'] | undefined = atom.inPageHeader
      ? 'header-nav'
      : undefined;
    out.push({
      selector: atom.selector,
      targetRect: atom.rect,
      ...(landmark ? { landmark } : {}),
    });
  }
  return out;
}

export async function runWebScan(options: ScanTargetOptions): Promise<{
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
  const navTimeoutMs = options.budgetMs ?? options.timeoutMs ?? DEFAULT_WEB_NAV_TIMEOUT_MS;
  validateExtendedWebRequestOptions({
    ...options,
    waitAfterLoadMs: waitMs,
    timeoutMs: options.timeoutMs ?? DEFAULT_WEB_NAV_TIMEOUT_MS,
    advisories: options.analyzerOptions?.advisories,
    surface: options.analyzerOptions?.surface,
  });

  const explicitViewports =
    options.viewports && options.viewports.length > 0 ? options.viewports : undefined;
  if (explicitViewports) {
    for (const vp of explicitViewports) validateViewport(vp);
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
  const desiredChildLayers = multiLayerEnabled ? maxLayersPerPage : 0;
  const totalSlotsPerFold = 1 + desiredChildLayers;

  const plan = planCoverage({
    urls: options.urls,
    viewports: explicitViewports,
    coverageMode: options.coverageMode,
    folds: options.folds,
    fullPage: options.fullPage,
    colorScheme: options.colorScheme,
    cdpUrl: options.cdpUrl,
    storageState: options.storageState,
    sharedSession: options.sharedSession,
    consentMode: options.consentMode,
    allowServiceWorkers: options.allowServiceWorkers,
    mobileEmulation: options.mobileEmulation,
    exploreLayers: multiLayerEnabled,
    maxLayersPerPage: multiLayerEnabled ? Math.min(32, totalSlotsPerFold) : undefined,
    focusProbe: options.focusProbe,
    responsiveSweep: options.responsiveSweep,
    themeSwitchProbe: options.themeSwitchProbe,
    maxObservations: options.maxObservations,
  });

  validateDynamicDispatchPlan({
    focusProbe: options.focusProbe,
    responsiveSweep: options.responsiveSweep,
    themeSwitchProbe: options.themeSwitchProbe,
    folds: plan.folds,
    exploreLayers: options.exploreLayers,
    cdpUrl: options.cdpUrl,
  });

  if (options.outDir) {
    await assertNoSymlinkPathPrefix(options.outDir, 'output directory');
  }
  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const protectedInputs: ProtectedInput[] = [...(options.protectedInputPaths ?? [])];

  if (plan.cdpUrl) {
    const cdpRes = await runReadOnlyCdpPlan(options, plan, navTimeoutMs, outDir, protectedInputs);
    return {
      results: [...cdpRes.results] as unknown as ScanView[],
      reportJsonPath: cdpRes.reportJsonPath,
      reportHtmlPath: cdpRes.reportHtmlPath,
      reportWriteErrors: cdpRes.reportWriteErrors,
    };
  }

  let loadedStorage: LoadedStorageState | undefined;
  if (plan.storageState) {
    loadedStorage = await loadProtectedStorageState(plan.storageState);
    protectedInputs.push(loadedStorage.protectedInput);
  }

  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const tracker = await createProtectedOutputTracker(outDir, protectedInputs);
  const checkOutputPath = tracker.checkOutputPath;
  const shotsDir = outDir ? resolve(outDir, 'screenshots') : undefined;
  const cropsDir = shotsDir ? resolve(shotsDir, 'crops') : undefined;
  const concurrency = options.concurrency === undefined ? 1 : options.concurrency;
  const shared = options.sharedSession ?? !!options.localStorageInit;
  const storageStateKeys = loadedStorage ? summarizeStorageStateKeys(loadedStorage.state) : undefined;
  const localStorageInitKeys = summarizeLocalStorageInitDigests(options.localStorageInit);

  const groups = groupPlannedObservations(plan);
  const totalPlannedObservations = plan.observations.length;
  const results: ScanView[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;

  const browser = await launchScanBrowser(options.checkPillOptical);
  try {
    const pool = createSessionPool();
    const scanId = randomUUID();
    const themeSwitchLightRuns = new Map<
      string,
      { readonly groupIdx: number; readonly run: ThemeSwitchProbeRunResult }
    >();
    const themeSwitchColdDarkSnapshots = new Map<string, ThemeStateSnapshot>();

    const scanGroup = async (group: PlannedTargetGroup, groupIdx: number): Promise<ScanView[]> => {
      const { url, viewport: vp, mobileEmulation: mobile, folds: plannedFoldEntries } = group;
      const scheme = options.colorScheme !== undefined ? group.scheme : undefined;
      const themePairKey = `${group.urlIndex}:${group.viewportIndex}:${vp.width}x${vp.height}:${mobile ? 'm' : 'd'}`;
      const plannedFolds = plannedFoldEntries.length;
      const fold0ChildLayers = Math.max(0, (plannedFoldEntries[0]?.layerSlots ?? 1) - 1);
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
      let groupIncomplete = false;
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
            allowServiceWorkers: options.allowServiceWorkers,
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

        const baseLayer: LayerMeta | undefined = multiLayerEnabled
          ? {
              id: 'layer-0',
              kind: 'base',
              label: pickLang(resolvedLang, '主页面', 'Base Page'),
              index: 0,
            }
          : undefined;
        let initialOverlays: DiscoveredInitialOverlay[] = [];
        let knownLayerSurfaceSelectors = new Set<string>();
        const baseExtractOptions: DomExtractOptions = {
          ...options.extractOptions,
          excludeOverlays: multiLayerEnabled ? true : options.extractOptions?.excludeOverlays,
        };
        const slugUrl = `${sanitizeArtifactSlug(sanitizeUrlForDisplay(url))}_${computeUrlFingerprint(url, url).slice(0, 8)}`;
        const slugVp = sanitizeArtifactSlug(vp.id);
        const runEnhancedHooks = plan.coverageMode === 'enhanced';

        const runRes = await runCoverageOnPage(
          page,
          plan,
          {
            beforeFolds: async () => {
              deadline.setPhase('extraction');
              initialOverlays =
                multiLayerEnabled && fold0ChildLayers > 0
                  ? await evalLayerProbe(page, {
                      op: 'discover-initial-overlays',
                      maxOverlays: fold0ChildLayers,
                    })
                  : [];
              knownLayerSurfaceSelectors = new Set<string>(
                multiLayerEnabled
                  ? ['[data-lrp-overlay-shell]', ...initialOverlays.map((overlay) => overlay.selector)]
                  : [],
              );
            },
            observe: async ({ fold, consent }) => {
              const { foldIndex, scrollX, scrollY } = fold;
              const plannedEntry = plannedFoldEntries[foldIndex];
              const foldLayerSlots = plannedEntry?.layerSlots ?? 1;
              const maxChildLayers = Math.max(0, foldLayerSlots - 1);
              const foldOrd = (plannedEntry?.ordinal ?? groupIdx) + 1;
              const hydration = await extractBaseWithHydrationGuard({
                page,
                main,
                options: { ...options, coverageMode: plan.coverageMode },
                baseExtractOptions,
                multiLayerEnabled,
                maxLayersPerPage: maxChildLayers,
                initialOverlays,
                knownLayerSurfaceSelectors,
                timings,
              });
              const extracted = hydration.extracted;
              initialOverlays = hydration.initialOverlays;

              verifyMainDocument(main, options.allowHttpErrorStatus);
              deadline.setPhase('analysis');

              const shouldRunDynamicProbes =
                foldIndex === 0 &&
                (options.focusProbe === true ||
                  options.responsiveSweep === true ||
                  (options.themeSwitchProbe === true && scheme !== 'dark'));

              const filePrefix =
                options.colorScheme === undefined && plannedFolds === 1
                  ? `${slugVp}_${foldOrd}_${slugUrl}_${scanId}`
                  : `${slugVp}_${scheme ?? 'def'}_f${foldIndex}_${foldOrd}_${slugUrl}_${scanId}`;
              const viewOptions = (prefix: string): OpenPageOptions => ({
                ...options,
                captureScreenshots: captureMode,
                coverageMode: plan.coverageMode,
                screenshotPath:
                  shotsDir && captureMode !== 'never' ? resolve(shotsDir, `${prefix}.png`) : undefined,
                cropsDir: captureCropsEnabled ? cropsDir : undefined,
                cropFilePrefix: prefix,
              });
              const layerBudgetTruncated =
                foldIndex === 0 && multiLayerEnabled && maxChildLayers < desiredChildLayers;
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
                allowServiceWorkers: options.allowServiceWorkers,
                mobileEmulation: mobile,
                storageStateKeys,
                localStorageInitKeys,
                planKey: `web:${vp.id}:${vp.width}x${vp.height}:${scheme ?? 'no-preference'}:f${plannedFolds}`,
                requestedUrl: url,
                httpStatus: main.httpStatus,
                redirectedFrom: authRedirect?.redirectedFrom,
                complete: !plan.truncated && !layerBudgetTruncated,
                enableComparisons:
                  runEnhancedHooks ||
                  options.focusProbe === true ||
                  options.responsiveSweep === true ||
                  options.themeSwitchProbe === true,
                ...(options.focusProbe === true ? { focusProbeEnabled: true } : {}),
                ...(options.responsiveSweep === true ? { responsiveSweepEnabled: true } : {}),
                ...(options.themeSwitchProbe === true ? { themeSwitchProbeEnabled: true } : {}),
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
                  ordinal: foldOrd,
                  planned: totalPlannedObservations,
                  hasConsentWall: consent.detected && !consent.dismissed,
                  extraOpticalOcclusions: consent.isolationRects,
                  ...(options.themeSwitchProbe === true &&
                  options.colorScheme === 'both' &&
                  scheme === 'dark' &&
                  foldIndex === 0
                    ? {
                        onBaselineDecodedFrame: (decoded, effectiveScale) => {
                          themeSwitchColdDarkSnapshots.set(
                            themePairKey,
                            buildThemeStateSnapshotFromFrame({
                              scheme: 'dark',
                              unit: 'px',
                              atoms: extracted.atoms,
                              decodedScreenshot: decoded,
                              scaleFactor: effectiveScale,
                              lang: resolvedLang,
                            }),
                          );
                        },
                      }
                    : {}),
                  ...(shouldRunDynamicProbes
                    ? {
                        runAfterBaselineCapture: async () => {
                          const dynamicRes = await dispatchDynamicProbes(page, {
                            focusProbe: options.focusProbe === true,
                            responsiveSweep: options.responsiveSweep === true,
                            themeSwitchProbe: options.themeSwitchProbe === true && scheme !== 'dark',
                            folds: plan.folds,
                            exploreLayers: options.exploreLayers,
                            cdpUrl: options.cdpUrl,
                            lang: resolvedLang,
                            collectDynamicFn: collectDynamic,
                            ...(options.focusProbe === true
                              ? {
                                  focusOptions: {
                                    targets: selectFocusProbeTargets(extracted.atoms),
                                    viewport: extracted.viewport,
                                    scaleFactor: 2,
                                    occlusionMasks: extracted.opticalOcclusions,
                                  },
                                }
                              : {}),
                            ...(options.themeSwitchProbe === true && scheme !== 'dark'
                              ? {
                                  themeSwitchOptions: {
                                    scaleFactor: 2,
                                    initialScheme: scheme ?? 'light',
                                    viewport: extracted.viewport,
                                    ...(options.colorScheme === 'both' &&
                                    themeSwitchColdDarkSnapshots.has(themePairKey)
                                      ? { coldDarkSnapshot: themeSwitchColdDarkSnapshots.get(themePairKey) }
                                      : {}),
                                  },
                                }
                              : {}),
                            ...(options.responsiveSweep === true
                              ? {
                                  sweepOptions: {
                                    height: vp.height,
                                    analyzerOptions: options.analyzerOptions,
                                  },
                                }
                              : {}),
                          });
                          if (
                            options.colorScheme === 'both' &&
                            scheme === 'light' &&
                            dynamicRes.themeSwitch
                          ) {
                            themeSwitchLightRuns.set(themePairKey, {
                              groupIdx,
                              run: dynamicRes.themeSwitch,
                            });
                          }
                          return {
                            focusEvaluations: dynamicRes.focus?.evaluations,
                            focusReferences: dynamicRes.focus?.referenceItems,
                            responsiveSweep: dynamicRes.sweep?.analysis,
                            themeSwitch: dynamicRes.themeSwitch?.comparison,
                          };
                        },
                      }
                    : {}),
                },
              );
              if (!deadline.isExpired() && !page.isClosed()) {
                verifyMainDocument(main, options.allowHttpErrorStatus);
              }
              const extractionDiagnosticHint =
                extracted.atoms.length === 0
                  ? buildZeroAtomDiagnosticHint(
                      main,
                      options.allowServiceWorkers === true,
                      resolvedLang,
                    )
                  : undefined;
              const redactedBase: ScanView = {
                ...base,
                url: sanitizeRouteUrlForProvenance(main.url),
                httpStatus: main.httpStatus,
                ...authRedirect,
                ...(extractionDiagnosticHint ? { extractionDiagnosticHint } : {}),
              };
              targetResults.push(redactedBase);

              if (
                foldIndex === 0 &&
                multiLayerEnabled &&
                maxChildLayers > 0 &&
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
                  maxLayersPerPage: maxChildLayers,
                  layerInteractions,
                  initialOverlays,
                  knownLayerSurfaceSelectors,
                  filePrefix,
                  viewOptions,
                  buildLayerEnhancedMeta: () => ({
                    ...sharedEnhancedFields,
                    ordinal: foldOrd,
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
            },
          },
          {
            plannedFolds,
            runQuiescence: runEnhancedHooks,
            runConsent: runEnhancedHooks || plan.consentMode === 'dismiss',
            runSpaRecovery: runEnhancedHooks,
            maxWaitMs: Math.min(3500, deadline.budget.remaining()),
            animationShield: false,
            consentTimeoutMs: Math.min(1200, deadline.budget.remaining()),
            onAnimationShieldToken: (token) => {
              animShieldToken = token;
            },
          },
        );

        const earlyFoldAbort =
          runRes.folds.stopReason === 'scroll-snap-detected' ||
          runRes.folds.stopReason === 'no-scroll-progress' ||
          runRes.folds.stopReason === 'insufficient-net-viewport' ||
          runRes.folds.stopReason === 'infinite-scroll-cap';
        if (earlyFoldAbort) {
          groupIncomplete = true;
        }

        if (
          runEnhancedHooks &&
          (runRes.recovery.status !== 'restored' || runRes.recovery.sessionInvalidated)
        ) {
          pool.sessions.delete(poolKey);
        }
      } catch (err) {
        if (shared) pool.sessions.delete(poolKey);
        const failure = current && documentFailure(current, options.allowHttpErrorStatus);
        const rawEffUrl = current?.url ?? url;
        const failedOrd = (plannedFoldEntries[0]?.ordinal ?? groupIdx) + 1;
        const failedSessionFp = await computeSessionPartitionFingerprint({
          rawPageUrl: rawEffUrl,
          storageStateKeys,
          localStorageInitKeys,
        });
        const failedProvenance = buildViewProvenance(
          {
            ...options,
            captureScreenshots: captureMode,
            coverageMode: plan.coverageMode,
          },
          options.extendedChecks === true,
          options.analyzerOptions?.advisories ?? 'off',
          options.checkPillOptical ?? true,
          multiLayerEnabled,
          {
            ordinal: failedOrd,
            requested: sanitizeRouteUrlForProvenance(url),
            effective: sanitizeRouteUrlForProvenance(rawEffUrl),
            platform: 'web',
            profile: vp.id,
            width: vp.width,
            height: vp.height,
            scheme: scheme ?? 'no-preference',
            motion: 'no-preference',
            step: 0,
            fold: 0,
            scrollX: 0,
            scrollY: 0,
            layerPath: ['base'],
          },
          false,
          computeUrlFingerprint(url, rawEffUrl),
          failedSessionFp,
          {
            coverageMode: plan.coverageMode,
            totalFolds: plannedFolds,
            colorScheme: scheme,
            requestedColorScheme: options.colorScheme,
            consentMode: plan.consentMode,
            mobileEmulation: mobile,
            planKey: `web:${vp.id}:${vp.width}x${vp.height}:${scheme ?? 'no-preference'}:f${plannedFolds}`,
            ordinal: failedOrd,
            planned: totalPlannedObservations,
            ...(options.focusProbe === true ? { focusProbeEnabled: true } : {}),
            ...(options.responsiveSweep === true ? { responsiveSweepEnabled: true } : {}),
            ...(options.themeSwitchProbe === true ? { themeSwitchProbeEnabled: true } : {}),
            complete: false,
          },
        );
        targetResults.push(
          buildFailedScanView({
            url,
            currentUrl: current?.url,
            httpStatus: current?.httpStatus,
            viewport: vp,
            phase: deadline.getPhase(),
            timings,
            err: deadline.isExpired() ? deadline.budget.signal.reason : err,
            failure,
            provenance: failedProvenance,
          }),
        );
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
        const hadIncompleteLayers =
          initialFailures.length > 0 || attempts.some((a) => a.status !== 'succeeded');
        if (hadIncompleteLayers || groupIncomplete) {
          for (let i = 0; i < targetResults.length; i++) {
            const tv = targetResults[i];
            if (tv.provenance && tv.provenance.complete) {
              targetResults[i] = { ...tv, provenance: { ...tv.provenance, complete: false } };
            }
          }
        }
        if (deadline.isExpired()) pool.sessions.delete(poolKey);
        if (!shared || !pool.sessions.has(poolKey)) await context?.close().catch(() => {});
        timings.totalMs = performance.now() - started;
      }
      return targetResults;
    };

    // Sliding pixel-quota scheduler: bounds simultaneous DPR=2 frame area and concurrency
    // while immediately backfilling freed slots and preserving deterministic planned slot order.
    const resultsByGroup: ScanView[][] = new Array(groups.length);
    const effectiveConcurrency = shared ? 1 : Math.max(1, concurrency);
    if (groups.length > 0) {
      let nextIdx = 0;
      let inFlightCount = 0;
      let inFlightPixels = 0;
      let completed = 0;
      await new Promise<void>((resolveAll, rejectAll) => {
        let settled = false;
        const pump = () => {
          if (settled) return;
          if (completed === groups.length) {
            settled = true;
            resolveAll();
            return;
          }
          while (nextIdx < groups.length && inFlightCount < effectiveConcurrency) {
            const groupIdx = nextIdx;
            const group = groups[groupIdx];
            const cost = group.viewport.width * group.viewport.height * 4;
            if (inFlightCount > 0 && inFlightPixels + cost > MAX_PNG_PIXELS) {
              break;
            }
            nextIdx++;
            inFlightCount++;
            inFlightPixels += cost;
            void scanGroup(group, groupIdx).then(
              (groupViews) => {
                resultsByGroup[groupIdx] = groupViews;
                inFlightCount--;
                inFlightPixels -= cost;
                completed++;
                pump();
              },
              (err) => {
                if (!settled) {
                  settled = true;
                  rejectAll(err);
                }
              },
            );
          }
        };
        pump();
      });
    }
    if (options.themeSwitchProbe === true && options.colorScheme === 'both') {
      for (const [pairKey, entry] of themeSwitchLightRuns) {
        const coldDark = themeSwitchColdDarkSnapshots.get(pairKey);
        const lightViews = resultsByGroup[entry.groupIdx];
        const base = lightViews?.[0];
        const refined = coldDark ? refineThemeSwitchWithColdDark(entry.run, coldDark, resolvedLang) : undefined;
        if (refined && base?.analysis) {
          const merged = mergeDynamicComparisonResults(base.analysis.comparisons, { themeSwitch: refined });
          lightViews[0] = { ...base, analysis: { ...base.analysis, ...(merged ? { comparisons: merged } : {}) } };
        }
      }
    }

    for (const groupViews of resultsByGroup) {
      if (groupViews) results.push(...groupViews);
    }

    finalizePlanProvenance(results, plan.truncated);
  } finally {
    try {
      await browser?.close();
    } catch {
      // Ignore close error so report persistence still executes
    } finally {
      ({ reportJsonPath, reportHtmlPath, reportWriteErrors } = await persistWebScanReports(
        results,
        outDir,
        resolvedLang,
        tracker,
      ));
    }
  }

  return {
    results,
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
