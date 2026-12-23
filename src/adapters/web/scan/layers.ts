import type { JSHandle, Page } from 'playwright';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { LayerAttempt, ScanView, WebScanTimings } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { DiscoveredInitialOverlay, TabProbe } from '../layer-probe/types.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';
import {
  errorText,
  newTimings,
  timed,
  type ExtendedScanRequest,
  type LayerInteractionStep,
  type OpenPageOptions,
  type TargetDeadlineController,
} from './budget.js';
import type { MainDocument } from './document.js';
import { extractView, measureView, type MeasureEnhancedMeta } from './measure.js';
import {
  layerStateMismatch,
  restoreLayerAndVerify,
  type LayerState,
  type ResolvedLayerTask,
} from './recovery.js';

export interface ExplorePageLayersInput {
  readonly page: Page;
  readonly vp: ViewportPreset;
  readonly main: MainDocument;
  readonly base: ScanView;
  readonly options: ExtendedScanRequest;
  readonly exploreLayers: boolean;
  readonly maxLayersPerPage: number;
  readonly layerInteractions: readonly LayerInteractionStep[];
  readonly initialOverlays: readonly DiscoveredInitialOverlay[];
  readonly knownLayerSurfaceSelectors: Set<string>;
  readonly filePrefix: string;
  readonly viewOptions: (prefix: string) => OpenPageOptions;
  readonly buildLayerEnhancedMeta?: (layerMeta: LayerMeta) => MeasureEnhancedMeta | undefined;
  readonly timings: WebScanTimings;
  readonly deadline: TargetDeadlineController;
  readonly loadBaselinePage: () => Promise<void>;
  readonly results: ScanView[];
  readonly attempts: LayerAttempt[];
  readonly initialFailures: LayerAttempt[];
}

export async function explorePageLayers(input: ExplorePageLayersInput): Promise<void> {
  const {
    page,
    vp,
    main,
    base,
    options,
    exploreLayers,
    maxLayersPerPage,
    layerInteractions,
    initialOverlays,
    knownLayerSurfaceSelectors,
    filePrefix,
    viewOptions,
    buildLayerEnhancedMeta,
    timings,
    deadline,
    loadBaselinePage,
    results,
    attempts,
    initialFailures,
  } = input;
  const { budget } = deadline;
  const MAX_NESTING_DEPTH = 3;
  let layerIndex = 1;
  let exploredLayers = 0;
  let triggerBatchSeq = 0;
  const visitedTriggerKeys = new Set<string>();

  const explicit = layerInteractions.flatMap((step) =>
    step.surfaceSelector ? [step.surfaceSelector] : [],
  );
  const readState = (probe?: JSHandle<TabProbe>, tabTrigger?: string): Promise<LayerState> =>
    evalLayerProbe(page, {
      op: 'read-state',
      explicit,
      probe,
      tabTrigger,
    });

  const baseline = await readState();
  let baselineVerified = true;
  const reloadAndVerify = async () => {
    budget.remaining();
    timings.reloadCount++;
    await loadBaselinePage();
    deadline.setPhase('layers');
    const restored = await readState();
    const reason = layerStateMismatch(restored, baseline);
    if (reason) throw new Error(reason + ' after reload');
    if (baseline.ambiguous || restored.ambiguous) {
      throw new Error('Ambiguous tab identity after reload');
    }
    await evalLayerProbe(page, {
      op: 'discover-initial-overlays',
      maxOverlays: maxLayersPerPage,
    });
  };

  const analyzeAndRecordLayer = async (
    surfaceSelector: string,
    layerMeta: LayerMeta,
  ): Promise<void> => {
    const start = performance.now();
    const layerTimings = newTimings();
    const layerExtract = await timed(layerTimings, 'extractionMs', () =>
      extractView(
        page,
        {
          ...options.extractOptions,
          rootSelector: surfaceSelector,
          excludeOverlays: true,
          includeOverlayOptions: layerMeta.kind !== 'tab-panel',
        },
        options.analyzerOptions?.guidelines,
        {
          extendedChecks: options.extendedChecks,
          coverageMode: options.coverageMode,
          advisories: options.analyzerOptions?.advisories,
          layoutSpecVersion: options.analyzerOptions?.layoutSpec?.version,
          rootCause: options.rootCause,
          opticalV2: options.opticalV2,
        },
      ),
    );
    const view = await measureView(
      page,
      vp,
      layerExtract,
      viewOptions(`${filePrefix}_${layerMeta.id}`),
      layerTimings,
      2,
      layerMeta,
      {
        knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors),
        currentSurfaceSelector: surfaceSelector,
      },
      budget,
      buildLayerEnhancedMeta?.(layerMeta),
    );
    layerTimings.totalMs = performance.now() - start;
    results.push({ ...view, url: base.url, title: base.title, httpStatus: main.httpStatus });
  };

  const executeLayerTask = async (task: ResolvedLayerTask, depth: number): Promise<boolean> => {
    if (exploredLayers >= maxLayersPerPage) return false;
    if (task.visitKey) visitedTriggerKeys.add(task.visitKey);

    baselineVerified = false;
    const probe = await page.evaluateHandle((): TabProbe => ({}));
    try {
      return await runWithProbe(task, depth, probe);
    } finally {
      await probe.dispose();
    }
  };

  const runWithProbe = async (
    task: ResolvedLayerTask,
    depth: number,
    probe: JSHandle<TabProbe>,
  ): Promise<boolean> => {
    const trackTab = task.expectedKind === 'tab-panel' && (task.visitKey || task.closeKey);
    const before = await readState(probe, trackTab ? task.clickSelector : undefined);
    baselineVerified = true;
    let openedSurfaceSelector: string | undefined;
    let recoveredBaseline = false;

    try {
      const pre = await evalLayerProbe(page, {
        op: 'mark-preexisting',
        triggerSelector: task.clickSelector,
        depth,
      });
      await page
        .locator(task.clickSelector)
        .first()
        .click({ timeout: Math.min(3000, budget.remaining()) });
      await page.waitForTimeout(100);
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });

      const located = await evalLayerProbe(page, {
        op: 'locate-surface',
        triggerSelector: task.clickSelector,
        explicitSurfaceSelector: task.explicitSurfaceSelector,
        expectedKind: task.expectedKind,
        depth,
      });

      if (located.found && located.surfaceSelector && located.surfaceRect) {
        openedSurfaceSelector = located.surfaceSelector;
        const resolvedKind = located.detectedKind ?? task.expectedKind;
        const layerId = `layer-${layerIndex}`;
        const layerMeta: LayerMeta = {
          id: layerId,
          kind: resolvedKind,
          label: task.label,
          index: layerIndex,
          anchor: {
            surfaceRect: located.surfaceRect,
            triggerRect: located.triggerRect ?? pre.triggerRect ?? task.initialTriggerRect,
            triggerLabel: task.label,
            triggerSelector: task.displaySelector,
            zIndex: located.zIndex,
            alignedWithTriggerItem: located.alignedWithTriggerItem,
          },
        };
        layerIndex++;
        exploredLayers++;
        knownLayerSurfaceSelectors.add(located.surfaceSelector);

        await analyzeAndRecordLayer(located.surfaceSelector, layerMeta);

        if (
          exploreLayers &&
          depth + 1 < MAX_NESTING_DEPTH &&
          exploredLayers < maxLayersPerPage
        ) {
          const nestedRecovered = await discoverAndExploreInScope(
            located.surfaceSelector,
            depth + 1,
          );
          if (nestedRecovered) {
            recoveredBaseline = true;
            openedSurfaceSelector = undefined;
          }
        }
      } else if (task.attempt) {
        task.attempt.error = task.explicitSurfaceSelector
          ? `No visible layer matched ${task.explicitSurfaceSelector}`
          : 'No matching layer surface appeared';
      }
    } catch (err) {
      if (deadline.isExpired() || !baselineVerified) throw err;
      if (task.attempt) task.attempt.error = errorText(err);
    } finally {
      if (!deadline.isExpired() && baselineVerified && !recoveredBaseline) {
        recoveredBaseline = await restoreLayerAndVerify({
          page,
          task,
          surfaceSelector: openedSurfaceSelector,
          depth,
          before,
          probe,
          budget,
          readState,
          reloadAndVerify,
          setBaselineVerified: (v) => {
            baselineVerified = v;
          },
        });
      }
    }

    return recoveredBaseline;
  };

  const discoverAndExploreInScope = async (
    scopeSelector: string | null,
    depth: number,
    excludeSelectors: readonly string[] = [],
  ): Promise<boolean> => {
    let anyRecovered = false;
    while (exploredLayers < maxLayersPerPage && depth < MAX_NESTING_DEPTH) {
      const remainingSlots = maxLayersPerPage - exploredLayers;
      const uidPrefix = `d${depth}b${triggerBatchSeq++}`;
      const discovered = await evalLayerProbe(page, {
        op: 'discover-safe-triggers',
        maxTriggers: remainingSlots,
        scopeSelector,
        excludeSelectors,
        alreadyVisitedKeys: Array.from(visitedTriggerKeys),
        uidPrefix,
      });
      if (discovered.length === 0) break;

      let reloadedMidLoop = false;
      for (const trig of discovered) {
        if (exploredLayers >= maxLayersPerPage) break;
        const recovered = await executeLayerTask(
          {
            label: trig.label,
            clickSelector: trig.clickSelector,
            displaySelector: trig.displaySelector,
            visitKey: trig.visitKey,
            expectedKind: trig.kind,
            initialTriggerRect: trig.triggerRect,
          },
          depth,
        );
        if (recovered) {
          anyRecovered = true;
          reloadedMidLoop = true;
          break;
        }
      }

      if (!reloadedMidLoop || scopeSelector !== null) {
        break;
      }
    }
    return anyRecovered;
  };

  try {
    // 1. Scan any overlays that were ALREADY visible on initial page load as isolated layers
    for (const initial of initialOverlays) {
      if (exploredLayers >= maxLayersPerPage) break;
      try {
        const [ov] = await evalLayerProbe(page, {
          op: 'discover-initial-overlays',
          maxOverlays: maxLayersPerPage,
          recheck: initial,
        });
        if (!ov) continue;
        const layerId = `layer-${layerIndex}`;
        const layerMeta: LayerMeta = {
          id: layerId,
          kind: ov.kind,
          label: ov.label,
          index: layerIndex,
          anchor: {
            surfaceRect: ov.surfaceRect,
            zIndex: ov.zIndex,
          },
        };
        layerIndex++;
        exploredLayers++;
        await analyzeAndRecordLayer(ov.selector, layerMeta);

        if (exploreLayers && exploredLayers < maxLayersPerPage) {
          await discoverAndExploreInScope(ov.selector, 1);
        }
      } catch (err) {
        if (deadline.isExpired() || !baselineVerified) throw err;
        initialFailures.push({
          label: initial.label,
          triggerSelector: initial.selector,
          status: 'failed',
          error: `Initial ${initial.kind} layer failed: ${errorText(err)}`,
        });
      }
    }

    // 2. Run explicit declarative `layerInteractions`
    for (const step of layerInteractions) {
      const { label, triggerSelector } = step;
      if (exploredLayers >= maxLayersPerPage) {
        attempts.push({
          label,
          triggerSelector,
          status: 'skipped',
          error: 'Layer limit reached',
        });
        continue;
      }
      const attempt: { error?: string } = {};
      try {
        const reloaded = await executeLayerTask(
          {
            attempt,
            label: label.trim(),
            clickSelector: triggerSelector,
            displaySelector: triggerSelector,
            explicitSurfaceSelector: step.surfaceSelector,
            expectedKind: step.kind ?? 'popover',
            closeKey: step.closeKey,
          },
          0,
        );
        budget.remaining();
        attempts.push({
          label,
          triggerSelector,
          error: attempt.error,
          status: attempt.error ? 'failed' : 'succeeded',
          recovery: reloaded ? 'reloaded' : 'restored',
        });
      } catch (err) {
        attempts.push({
          label,
          triggerSelector,
          status: 'failed',
          recovery: 'failed',
          error: attempt.error ?? errorText(err),
        });
        throw err;
      }
    }

    // 3. Auto-discover remaining safe top-level triggers (and nested overlays inside them)
    if (exploreLayers && exploredLayers < maxLayersPerPage) {
      await discoverAndExploreInScope(
        null,
        0,
        layerInteractions.map((s) => s.triggerSelector),
      );
    }
  } finally {
    await evalLayerProbe(page, { op: 'cleanup', clearAll: true }).catch(() => {});
  }
}
