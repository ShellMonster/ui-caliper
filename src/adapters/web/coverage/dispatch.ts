import type { Page } from 'playwright';
import { handleConsentSurface, type ConsentHandlingResult } from './consent.js';
import { traversePageFolds, type FoldStepRecord, type FoldTraversalResult } from './folds.js';
import {
  groupPlannedObservations,
  planCoverage,
  type CoverageExecutionPlan,
  type PlanCoverageInput,
} from './plan.js';
import {
  restoreAnimationShield,
  waitForCoverageQuiescence,
  type QuiescenceOptions,
  type QuiescenceResult,
} from './quiescence.js';
import {
  captureSpaBaseline,
  createSpaRecoveryStack,
  type SpaRecoveryVerification,
} from './recovery.js';
import {
  acquireReadOnlyCdpLease,
  loadProtectedStorageState,
  type LoadedStorageState,
  type ReadOnlyCdpLease,
} from './session.js';

export { planCoverage } from './plan.js';
export {
  acquireReadOnlyCdpLease,
  loadProtectedStorageState,
  matchesCdpTargetUrl,
  redactEndpointUrl,
} from './session.js';
export {
  waitForCoverageQuiescence,
  applyAnimationShield,
  restoreAnimationShield,
} from './quiescence.js';
export { handleConsentSurface } from './consent.js';
export { traversePageFolds, deduplicateCrossFoldFindings } from './folds.js';
export { captureSpaBaseline, compareSpaBaseline, createSpaRecoveryStack } from './recovery.js';

export interface CoverageDispatchHooks<T> {
  readonly beforeFolds?: (ctx: {
    readonly page: Page;
    readonly quiescence: QuiescenceResult;
    readonly consent: ConsentHandlingResult;
  }) => Promise<void>;
  readonly observe: (ctx: {
    readonly page: Page;
    readonly fold: FoldStepRecord;
    readonly quiescence: QuiescenceResult;
    readonly consent: ConsentHandlingResult;
  }) => Promise<T>;
}

export interface CoveragePageRunOptions extends QuiescenceOptions {
  readonly plannedFolds?: number;
  readonly runQuiescence?: boolean;
  readonly runConsent?: boolean;
  readonly runSpaRecovery?: boolean;
  readonly consentTimeoutMs?: number;
  readonly onAnimationShieldToken?: (token: string) => void;
}

export interface CoveragePageRunResult<T> {
  readonly quiescence: QuiescenceResult;
  readonly consent: ConsentHandlingResult;
  readonly folds: FoldTraversalResult<T>;
  readonly recovery: SpaRecoveryVerification;
}

/**
 * Computes the exact planned fold count for a single page run, honoring `groupPlannedObservations`
 * without collapsing duplicate URL or viewport instances.
 */
function resolvePlannedFoldsForRun(
  plan: CoverageExecutionPlan,
  ownedPage: boolean,
  explicitPlannedFolds?: number,
): number {
  if (!ownedPage) return 1;
  if (explicitPlannedFolds !== undefined) {
    return Math.max(1, Math.min(plan.folds, plan.maxObservations, explicitPlannedFolds));
  }
  const firstGroup = groupPlannedObservations(plan)[0];
  if (!firstGroup) return 0;
  return Math.max(1, Math.min(plan.folds, plan.maxObservations, firstGroup.folds.length));
}

/**
 * Composable page-level coverage runtime dispatcher shared by Step C callers and `enhanced-runner.ts`.
 * Executes bounded quiescence -> consent handling -> multi-fold observation (strictly bounded
 * by `plan.observations`) -> LIFO SPA recovery, restoring only our own animation shield token.
 */
export async function runCoverageOnPage<T>(
  page: Page,
  plan: CoverageExecutionPlan,
  hooks: CoverageDispatchHooks<T>,
  options: CoveragePageRunOptions = {},
): Promise<CoveragePageRunResult<T>> {
  const ownedPage = !plan.cdpUrl;
  const runQuiescence = options.runQuiescence ?? true;
  const runConsent = options.runConsent ?? true;
  const runSpaRecovery = options.runSpaRecovery ?? true;

  const baseline = runSpaRecovery ? await captureSpaBaseline(page) : undefined;
  const recoveryStack = baseline ? createSpaRecoveryStack(baseline, ownedPage) : undefined;

  const quiescence: QuiescenceResult = runQuiescence
    ? await waitForCoverageQuiescence(page, {
        maxWaitMs: options.maxWaitMs,
        mutationQuietMs: options.mutationQuietMs,
        clsQuietMs: options.clsQuietMs,
        fontsCapMs: options.fontsCapMs,
        checkSkeleton: options.checkSkeleton,
        animationShield: options.animationShield,
        ownedPage,
      })
    : {
        settled: true,
        timedOut: false,
        elapsedMs: 0,
        mutationCount: 0,
        layoutShiftCount: 0,
        skeletonRetries: 0,
        fontsSettled: true,
        animationShieldApplied: false,
      };

  const shieldToken = quiescence.animationShieldToken;
  if (shieldToken) {
    options.onAnimationShieldToken?.(shieldToken);
    recoveryStack?.push({
      label: 'restore-animation-shield',
      undo: () => restoreAnimationShield(page, shieldToken),
    });
  }

  let consent: ConsentHandlingResult = {
    mode: plan.consentMode,
    detected: false,
    dismissed: false,
    navGuardTripped: false,
    isolationRects: [],
    actionTaken: 'none',
  };

  const plannedFolds = resolvePlannedFoldsForRun(plan, ownedPage, options.plannedFolds);
  let folds: FoldTraversalResult<T>;
  try {
    if (runConsent) {
      consent = await handleConsentSurface(page, {
        mode: plan.consentMode,
        ownedPage,
        ...(options.consentTimeoutMs !== undefined ? { timeoutMs: options.consentTimeoutMs } : {}),
      });
    }

    if (hooks.beforeFolds) {
      await hooks.beforeFolds({ page, quiescence, consent });
    }

    if (plannedFolds <= 1) {
      const step: FoldStepRecord = {
        foldIndex: 0,
        scrollX: 0,
        scrollY: 0,
        documentHeight: 0,
        stickyTopInset: 0,
        stickyBottomInset: 0,
        netStepPx: 0,
      };
      const obs = await hooks.observe({ page, fold: step, quiescence, consent });
      folds = {
        steps: [step],
        observations: [obs],
        stopReason: 'completed-requested-folds',
        restoredScroll: { x: 0, y: 0 },
        scrolled: false,
      };
    } else {
      folds = await traversePageFolds(page, {
        maxFolds: plannedFolds,
        observeFold: (fold) =>
          hooks.observe({
            page,
            fold,
            quiescence,
            consent,
          }),
      });
    }
  } finally {
    if (shieldToken && !page.isClosed()) {
      await restoreAnimationShield(page, shieldToken).catch(() => {});
    }
  }

  const recovery: SpaRecoveryVerification = recoveryStack
    ? await recoveryStack
        .unwindAndVerify(page)
        .catch(() => ({
          status: 'failed' as const,
          mismatches: ['recovery-error'],
          sessionInvalidated: true,
        }))
    : { status: 'restored', mismatches: [], sessionInvalidated: false };
  return { quiescence, consent, folds, recovery };
}

/** Prepares plan + optional storage state or read-only CDP lease for Step C callers. */
export async function prepareCoverageSession(input: PlanCoverageInput): Promise<{
  readonly plan: CoverageExecutionPlan;
  readonly storageState?: LoadedStorageState;
  readonly cdpLease?: ReadOnlyCdpLease;
}> {
  const plan = planCoverage(input);
  let storageState: LoadedStorageState | undefined;
  let cdpLease: ReadOnlyCdpLease | undefined;

  if (plan.storageState) {
    storageState = await loadProtectedStorageState(plan.storageState);
  } else if (plan.cdpUrl) {
    cdpLease = await acquireReadOnlyCdpLease({
      cdpUrl: plan.cdpUrl,
      targetUrlMatch: input.urls[0],
    });
  }

  return {
    plan,
    ...(storageState ? { storageState } : {}),
    ...(cdpLease ? { cdpLease } : {}),
  };
}
