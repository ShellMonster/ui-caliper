import type { Page } from 'playwright';
import { validateDynamicProbeConflicts } from '../../../core/options-validation.js';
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
import {
  runThemeSwitchProbe,
  type RunThemeSwitchProbeOptions,
  type ThemeSwitchProbeRunResult,
} from './theme-switch.js';

export interface DynamicDispatchPlan {
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly themeSwitchProbe?: boolean;
  readonly lockShift?: boolean;
  /** Guardrails from caller plan: responsiveSweep cannot combine with folds > 1 or exploreLayers. */
  readonly folds?: number;
  readonly exploreLayers?: boolean;
  readonly cdpUrl?: string;
  readonly lang?: ReportLang;
  readonly focusOptions?: Omit<RunFocusProbeOptions, 'lang'>;
  readonly sweepOptions?: Omit<RunResponsiveSweepOptions, 'lang' | 'collectDynamicFn'>;
  readonly themeSwitchOptions?: Omit<RunThemeSwitchProbeOptions, 'lang'>;
  readonly lockShiftOptions?: Omit<RunLockShiftProbeOptions, 'lang' | 'collectDynamicFn'>;
  readonly collectDynamicFn?: (opts?: DynamicCollectOptions) => DynamicCollectResult;
}

export interface DynamicDispatchResult {
  readonly focus?: FocusProbeRunResult;
  readonly sweep?: ResponsiveSweepRunResult;
  readonly themeSwitch?: ThemeSwitchProbeRunResult;
  readonly lockShift?: LockShiftProbeRunResult;
}

/**
 * Validates mutual-exclusion guardrails (contract §6.2 & §6.3) before dispatching
 * dynamic Web probes on an exclusive Page.
 */
export function validateDynamicDispatchPlan(plan: DynamicDispatchPlan): void {
  validateDynamicProbeConflicts({
    cdpUrl: plan.cdpUrl,
    focusProbe: plan.focusProbe,
    responsiveSweep: plan.responsiveSweep,
    themeSwitchProbe: plan.themeSwitchProbe,
    lockShift: plan.lockShift,
    folds: plan.folds,
    exploreLayers: plan.exploreLayers,
  });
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
  let themeSwitch: ThemeSwitchProbeRunResult | undefined;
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

  if (plan.themeSwitchProbe) {
    themeSwitch = await runThemeSwitchProbe(page, {
      ...plan.themeSwitchOptions,
      lang,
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
    ...(themeSwitch ? { themeSwitch } : {}),
    ...(lockShift ? { lockShift } : {}),
  };
}
