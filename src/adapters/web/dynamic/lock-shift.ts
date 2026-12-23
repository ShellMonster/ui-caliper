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

function defaultLandmarksCollectorInPage(): DynamicCollectResult {
  const docEl = document.documentElement;
  const bodyEl = document.body;
  const rootStyle = docEl ? window.getComputedStyle(docEl) : null;
  const bodyStyle = bodyEl ? window.getComputedStyle(bodyEl) : null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const matched = document.querySelectorAll(
    'header,nav,main,aside,footer,[role="banner"],[role="navigation"],[role="main"],[role="complementary"],[role="contentinfo"]',
  );
  const landmarks: Array<{
    selector: string;
    role: string;
    tag: string;
    position: string;
    rect: {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
      midX: number;
      midY: number;
    };
  }> = [];
  for (let i = 0; i < matched.length && landmarks.length < 32; i++) {
    const el = matched[i];
    if (el.closest('dialog[open],[role="dialog"],[role="alertdialog"]')) continue;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 16) continue;
    const sel = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}:nth-of-type(${i + 1})`;
    landmarks.push({
      selector: sel,
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      position: cs.position || 'static',
      rect: {
        left: r2(r.left),
        top: r2(r.top),
        right: r2(r.right),
        bottom: r2(r.bottom),
        width: r2(r.width),
        height: r2(r.height),
        midX: r2(r.left + r.width / 2),
        midY: r2(r.top + r.height / 2),
      },
    });
  }
  const innerWidth = r2(window.innerWidth);
  const clientWidth = r2(docEl ? docEl.clientWidth : innerWidth);
  return {
    wireVersion: 2,
    landmarks: {
      innerWidth,
      innerHeight: r2(window.innerHeight),
      clientWidth,
      scrollbarWidthPx: r2(Math.max(0, innerWidth - clientWidth)),
      scrollX: r2(window.scrollX),
      scrollY: r2(window.scrollY),
      direction: rootStyle?.direction === 'rtl' ? 'rtl' : 'ltr',
      rootScrollbarGutter: (rootStyle?.getPropertyValue('scrollbar-gutter') ?? '').trim(),
      rootOverflowY: (rootStyle?.overflowY ?? '').trim(),
      bodyOverflowY: (bodyStyle?.overflowY ?? '').trim(),
      landmarks,
      truncated: false,
    },
  };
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
  const raw = collectDynamicFn
    ? await page.evaluate(collectDynamicFn, {
        includeStyles: false,
        includeLandmarks: true,
        includeMediaQueries: false,
      })
    : await page.evaluate(defaultLandmarksCollectorInPage);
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
