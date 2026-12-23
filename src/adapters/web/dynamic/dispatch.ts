import type { Page } from 'playwright';
import type { ReportLang } from '../../../core/types/base.js';
import type { DynamicCollectOptions, DynamicCollectResult } from '../extractor/wire/dynamic/decode.js';
import {
  runFocusProbe,
  type FocusProbeRunResult,
  type RunFocusProbeOptions,
} from './focus.js';
import {
  runOverlayScrollLockShiftProbe,
  type LockShiftProbeRunResult,
  type RunLockShiftProbeOptions,
} from './lock-shift.js';
import {
  runResponsiveSweep,
  type ResponsiveSweepRunResult,
  type RunResponsiveSweepOptions,
} from './sweep.js';

export interface DynamicDispatchPlan {
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly lockShift?: boolean;
  /** Guardrails from caller plan: responsiveSweep cannot combine with folds > 1 or exploreLayers. */
  readonly folds?: number;
  readonly exploreLayers?: boolean;
  readonly cdpUrl?: string;
  readonly lang?: ReportLang;
  readonly focusOptions?: Omit<RunFocusProbeOptions, 'lang'>;
  readonly sweepOptions?: Omit<RunResponsiveSweepOptions, 'lang' | 'collectDynamicFn'>;
  readonly lockShiftOptions?: Omit<RunLockShiftProbeOptions, 'lang' | 'collectDynamicFn'>;
  readonly collectDynamicFn?: (opts?: DynamicCollectOptions) => DynamicCollectResult;
}

export interface DynamicDispatchResult {
  readonly focus?: FocusProbeRunResult;
  readonly sweep?: ResponsiveSweepRunResult;
  readonly lockShift?: LockShiftProbeRunResult;
}

/**
 * Validates mutual-exclusion guardrails (contract §6.2 & §6.3) before dispatching
 * dynamic Web probes on an exclusive Page.
 */
export function validateDynamicDispatchPlan(plan: DynamicDispatchPlan): void {
  if (plan.cdpUrl && (plan.focusProbe || plan.responsiveSweep || plan.lockShift)) {
    throw new RangeError(
      'Dynamic probes (focusProbe, responsiveSweep, lockShift) cannot be combined with cdpUrl',
    );
  }
  if (plan.responsiveSweep) {
    if (plan.folds !== undefined && plan.folds > 1) {
      throw new RangeError('responsiveSweep cannot be combined with folds > 1');
    }
    if (plan.exploreLayers === true) {
      throw new RangeError('responsiveSweep cannot be combined with exploreLayers');
    }
  }
}

/**
 * Runs enabled dynamic Web probes sequentially on a single exclusive Page,
 * ensuring clean teardown between probes.
 */
export async function dispatchDynamicProbes(
  page: Page,
  plan: DynamicDispatchPlan,
): Promise<DynamicDispatchResult> {
  validateDynamicDispatchPlan(plan);
  const lang: ReportLang = plan.lang === 'en' ? 'en' : 'zh';

  let focus: FocusProbeRunResult | undefined;
  let sweep: ResponsiveSweepRunResult | undefined;
  let lockShift: LockShiftProbeRunResult | undefined;

  if (plan.focusProbe && plan.focusOptions) {
    focus = await runFocusProbe(page, {
      ...plan.focusOptions,
      lang,
    });
  }

  if (plan.lockShift && plan.lockShiftOptions) {
    lockShift = await runOverlayScrollLockShiftProbe(page, {
      ...plan.lockShiftOptions,
      lang,
      collectDynamicFn: plan.collectDynamicFn,
    });
  }

  if (plan.responsiveSweep) {
    sweep = await runResponsiveSweep(page, {
      ...plan.sweepOptions,
      lang,
      collectDynamicFn: plan.collectDynamicFn,
    });
  }

  return {
    ...(focus ? { focus } : {}),
    ...(sweep ? { sweep } : {}),
    ...(lockShift ? { lockShift } : {}),
  };
}
