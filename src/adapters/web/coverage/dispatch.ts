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
export { acquireReadOnlyCdpLease, loadProtectedStorageState } from './session.js';
export { waitForCoverageQuiescence, applyAnimationShield, restoreAnimationShield } from './quiescence.js';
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
 * Composable page-level coverage runtime dispatcher for Step C wiring.
 * Executes bounded quiescence -> consent handling -> multi-fold observation -> LIFO SPA recovery
 * and always restores any reversible animation shield in `finally`.
 */
export async function runCoverageOnPage<T>(
  page: Page,
  plan: CoverageExecutionPlan,
  hooks: CoverageDispatchHooks<T>,
  quiescenceOptions: QuiescenceOptions = {},
): Promise<CoveragePageRunResult<T>> {
  const ownedPage = !plan.cdpUrl;
  const baseline = await captureSpaBaseline(page);
  const recoveryStack = createSpaRecoveryStack(baseline);

  const quiescence = await waitForCoverageQuiescence(page, {
    ...quiescenceOptions,
    ownedPage,
  });

  if (quiescence.animationShieldApplied) {
    recoveryStack.push({
      label: 'restore-animation-shield',
      undo: () => restoreAnimationShield(page),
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

  let folds: FoldTraversalResult<T>;
  try {
    consent = await handleConsentSurface(page, {
      mode: plan.consentMode,
      ownedPage,
    });

    folds = await traversePageFolds(page, {
      maxFolds: ownedPage ? plan.folds : 1,
      observeFold: (fold) =>
        hooks.observe({
          page,
          fold,
          quiescence,
          consent,
        }),
    });
  } finally {
    // Always restore reversible shields before unwinding remaining stack.
    if (quiescence.animationShieldApplied) {
      await restoreAnimationShield(page);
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
