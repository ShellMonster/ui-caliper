import type { Page } from 'playwright';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftComparison,
  type LockShiftSnapshot,
} from '../../../core/dynamic/lock-shift.js';
import type { ReportLang } from '../../../core/types/base.js';
import {
  decodeDynamic,
  type DynamicCollectOptions,
  type DynamicCollectResult,
  type DynamicLandmarkSnapshot,
} from '../extractor/wire/dynamic/decode.js';
import { collectDynamic } from '../programs/collectDynamic.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';

export interface RunLockShiftProbeOptions {
  /** Action that opens the target overlay/modal (e.g. clicking the modal trigger). */
  readonly openOverlay: () => Promise<void>;
  /** Action that closes/restores the target overlay/modal (e.g. pressing Escape). */
  readonly closeOverlay: () => Promise<void>;
  /** Extra animation frames to wait after open/close transitions. Default: 2 */
  readonly settleFrames?: number;
  readonly lang?: ReportLang;
  /** Optional compiled `collectDynamic` browser function. */
  readonly collectDynamicFn?: (opts?: DynamicCollectOptions) => DynamicCollectResult;
}

export interface LockShiftProbeRunResult {
  readonly comparison: LockShiftComparison;
  readonly before: LockShiftSnapshot;
  readonly open: LockShiftSnapshot;
  readonly restored: LockShiftSnapshot;
}

function toLockShiftSnapshot(url: string, snap: DynamicLandmarkSnapshot): LockShiftSnapshot {
  return {
    url,
    innerWidth: snap.innerWidth,
    innerHeight: snap.innerHeight,
    clientWidth: snap.clientWidth,
    scrollbarWidthPx: snap.scrollbarWidthPx,
    scrollX: snap.scrollX,
    scrollY: snap.scrollY,
    direction: snap.direction,
    rootScrollbarGutter: snap.rootScrollbarGutter,
    rootOverflowY: snap.rootOverflowY,
    bodyOverflowY: snap.bodyOverflowY,
    landmarks: snap.landmarks,
  };
}

async function captureLandmarkSnapshot(
  page: Page,
  collectDynamicFn?: (opts?: DynamicCollectOptions) => DynamicCollectResult,
): Promise<LockShiftSnapshot> {
  const raw = await page.evaluate(collectDynamicFn ?? collectDynamic, {
    includeStyles: false,
    includeLandmarks: true,
    includeMediaQueries: false,
  });
  const decoded = decodeDynamic(raw);
  if (!decoded.landmarks) {
    throw new Error('Dynamic landmarks collector returned no landmark snapshot');
  }
  return toLockShiftSnapshot(page.url(), decoded.landmarks);
}

/**
 * Captures `before` → `open` → `restored` base-layer landmark snapshots across an overlay
 * transition and evaluates `overlay-scroll-lock-shift`. Always runs `closeOverlay()` in `finally`
 * after `openOverlay()` has started so the page is restored even if measurement fails.
 */
export async function runOverlayScrollLockShiftProbe(
  page: Page,
  options: RunLockShiftProbeOptions,
): Promise<LockShiftProbeRunResult> {
  const settleFrames = Math.max(1, Math.min(8, Math.floor(options.settleFrames ?? 2)));
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';

  const before = await captureLandmarkSnapshot(page, options.collectDynamicFn);

  let opened = false;
  let openSnap: LockShiftSnapshot | undefined;
  try {
    await options.openOverlay();
    opened = true;
    await page.evaluate(waitAnimationFramesInBrowser, { frames: settleFrames });
    openSnap = await captureLandmarkSnapshot(page, options.collectDynamicFn);
  } finally {
    if (opened) {
      await options.closeOverlay().catch(() => {});
    }
  }

  await page.evaluate(waitAnimationFramesInBrowser, { frames: settleFrames });
  const restored = await captureLandmarkSnapshot(page, options.collectDynamicFn);

  const comparison = analyzeOverlayScrollLockShift(before, openSnap!, restored, lang);
  return {
    comparison,
    before,
    open: openSnap!,
    restored,
  };
}
