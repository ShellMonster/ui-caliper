import type { Page } from 'playwright';
import { handleConsentSurface, type ConsentHandlingResult } from './consent.js';
import { traversePageFolds, type FoldStepRecord, type FoldTraversalResult } from './folds.js';
import { planCoverage, type CoverageExecutionPlan, type PlanCoverageInput } from './plan.js';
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
  readonly observe: (ctx: {
    readonly page: Page;
    readonly fold: FoldStepRecord;
    readonly quiescence: QuiescenceResult;
    readonly consent: ConsentHandlingResult;
  }) => Promise<T>;
}

export interface CoveragePageRunResult<T> {
  readonly quiescence: QuiescenceResult;
  readonly consent: ConsentHandlingResult;
  readonly folds: FoldTraversalResult<T>;
  readonly recovery: SpaRecoveryVerification;
}

/**
 * Computes the exact planned fold count for a single page run, honoring `plan.observations`
 * and `plan.maxObservations` (so `folds=4, maxObservations=1` executes strictly 1 fold!).
 */
function resolvePlannedFoldsForRun(plan: CoverageExecutionPlan, ownedPage: boolean): number {
  if (!ownedPage) return 1;
  if (plan.observations.length === 0) return 0;
  const first = plan.observations[0];
  let count = 0;
  for (const obs of plan.observations) {
    if (
      obs.url === first.url &&
      obs.scheme === first.scheme &&
      obs.viewport.id === first.viewport.id &&
      obs.viewport.width === first.viewport.width &&
      obs.viewport.height === first.viewport.height
    ) {
      count++;
    }
  }
  return Math.max(1, Math.min(plan.folds, plan.maxObservations, count));
}

/**
 * Composable page-level coverage runtime dispatcher for Step C wiring.
 * Executes bounded quiescence -> consent handling -> multi-fold observation (strictly bounded
 * by `plan.observations`) -> LIFO SPA recovery, restoring only our own animation shield token.
 */
export async function runCoverageOnPage<T>(
  page: Page,
  plan: CoverageExecutionPlan,
  hooks: CoverageDispatchHooks<T>,
  quiescenceOptions: QuiescenceOptions = {},
): Promise<CoveragePageRunResult<T>> {
  const ownedPage = !plan.cdpUrl;
  const baseline = await captureSpaBaseline(page);
  const recoveryStack = createSpaRecoveryStack(baseline, ownedPage);

  const quiescence = await waitForCoverageQuiescence(page, {
    ...quiescenceOptions,
    ownedPage,
  });

  const shieldToken = quiescence.animationShieldToken;
  if (shieldToken) {
    recoveryStack.push({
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

  const plannedFolds = resolvePlannedFoldsForRun(plan, ownedPage);
  let folds: FoldTraversalResult<T>;
  try {
    consent = await handleConsentSurface(page, {
      mode: plan.consentMode,
      ownedPage,
    });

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
  } finally {
    if (shieldToken) {
      await restoreAnimationShield(page, shieldToken);
    }
  }

  const recovery = await recoveryStack.unwindAndVerify(page);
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
