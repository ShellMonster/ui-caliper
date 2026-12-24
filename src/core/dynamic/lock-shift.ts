import { round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';

export interface LockShiftLandmark {
  readonly selector: string;
  readonly role: string;
  readonly tag: string;
  readonly position: string;
  readonly rect: BoxRect;
}

export interface LockShiftSnapshot {
  readonly url?: string;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly clientWidth: number;
  readonly scrollbarWidthPx: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly direction: 'ltr' | 'rtl';
  readonly rootScrollbarGutter: string;
  readonly rootOverflowY: string;
  readonly bodyOverflowY: string;
  readonly landmarks: readonly LockShiftLandmark[];
}

export interface LandmarkShiftSample {
  readonly selector: string;
  readonly role: string;
  readonly deltaLeftPx: number;
  readonly deltaMidXPx: number;
  readonly deltaWidthPx: number;
  readonly restoredErrorPx: number;
}

export interface LockShiftComparison {
  readonly kind: 'overlay-scroll-lock-shift';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly detected: boolean;
  readonly excludedReason?: string;
  readonly scrollbarDeltaPx: number;
  readonly direction: 'ltr' | 'rtl';
  readonly rootScrollbarGutter: string;
  readonly shiftedLandmarks: readonly LandmarkShiftSample[];
  readonly maxShiftPx: number;
  readonly message: string;
}

const MIN_SHIFT_PX = 2;
const MAX_RESTORE_DRIFT_PX = 2;
const MAX_SCROLLBAR_SHIFT_PX = 32;

/**
 * Pure comparator for `overlay-scroll-lock-shift`:
 * Compares `before` (base), `open` (overlay open), and `restored` (overlay closed)
 * landmark geometry, scrollbar gutter, and scroll state.
 *
 * Excludes route changes, intentional drawer push (> 32px without scrollbar collapse),
 * scroll jumps, and unrestored/animated layouts.
 * Independent structural comparison — never mutates T0 gridScore.
 */
export function analyzeOverlayScrollLockShift(
  before: LockShiftSnapshot,
  open: LockShiftSnapshot,
  restored: LockShiftSnapshot,
  lang: ReportLang = 'zh',
): LockShiftComparison {
  const baseOut = {
    kind: 'overlay-scroll-lock-shift' as const,
    affectsScore: false as const,
    affectsGate: false as const,
    direction: before.direction,
    rootScrollbarGutter: before.rootScrollbarGutter,
  };

  // Exclude route changes during open OR recovery (any URL mutation invalidates scroll-lock shift)
  if (
    (before.url && open.url && before.url !== open.url) ||
    (before.url && restored.url && before.url !== restored.url) ||
    (open.url && restored.url && open.url !== restored.url)
  ) {
    return {
      ...baseOut,
      detected: false,
      excludedReason: 'route-changed',
      scrollbarDeltaPx: 0,
      shiftedLandmarks: [],
      maxShiftPx: 0,
      message: pickLang(lang, '路由变化，排除滚动锁横跳', 'Route changed; excluded scroll-lock shift'),
    };
  }
  if (Math.abs(before.innerWidth - open.innerWidth) > 1) {
    return {
      ...baseOut,
      detected: false,
      excludedReason: 'viewport-resized',
      scrollbarDeltaPx: 0,
      shiftedLandmarks: [],
      maxShiftPx: 0,
      message: pickLang(lang, '视口尺寸变化，排除滚动锁横跳', 'Viewport resized; excluded scroll-lock shift'),
    };
  }
  if (Math.abs(before.scrollX - open.scrollX) > 2) {
    return {
      ...baseOut,
      detected: false,
      excludedReason: 'horizontal-scroll-changed',
      scrollbarDeltaPx: 0,
      shiftedLandmarks: [],
      maxShiftPx: 0,
      message: pickLang(lang, '横向滚动位置变化，排除滚动锁横跳', 'Horizontal scroll changed; excluded scroll-lock shift'),
    };
  }

  const scrollbarDeltaPx = round2(before.scrollbarWidthPx - open.scrollbarWidthPx);
  const scrollLocked =
    open.bodyOverflowY === 'hidden' ||
    open.rootOverflowY === 'hidden' ||
    open.bodyOverflowY === 'clip' ||
    open.rootOverflowY === 'clip' ||
    scrollbarDeltaPx >= MIN_SHIFT_PX;

  /**
   * Order-independent selector deduplication:
   * - If a selector appears multiple times with identical geometry (within 0.01px), collapse to one.
   * - If a selector appears multiple times with conflicting geometry (e.g. one shifted 8px, one 0px),
   *   mark ambiguous (`null`) and exclude deterministically regardless of input array order!
   */
  const indexUnique = (
    landmarks: readonly LockShiftLandmark[],
  ): Map<string, LockShiftLandmark | null> => {
    const grouped = new Map<string, LockShiftLandmark[]>();
    for (const lm of landmarks) {
      const key = lm.selector.trim();
      if (!key) continue;
      const list = grouped.get(key) ?? [];
      list.push(lm);
      grouped.set(key, list);
    }
    const out = new Map<string, LockShiftLandmark | null>();
    for (const [key, list] of grouped) {
      if (list.length === 1) {
        out.set(key, list[0]);
        continue;
      }
      let minLeft = Number.POSITIVE_INFINITY;
      let maxLeft = Number.NEGATIVE_INFINITY;
      let minTop = Number.POSITIVE_INFINITY;
      let maxTop = Number.NEGATIVE_INFINITY;
      let minW = Number.POSITIVE_INFINITY;
      let maxW = Number.NEGATIVE_INFINITY;
      let minH = Number.POSITIVE_INFINITY;
      let maxH = Number.NEGATIVE_INFINITY;
      for (const item of list) {
        if (item.rect.left < minLeft) minLeft = item.rect.left;
        if (item.rect.left > maxLeft) maxLeft = item.rect.left;
        if (item.rect.top < minTop) minTop = item.rect.top;
        if (item.rect.top > maxTop) maxTop = item.rect.top;
        if (item.rect.width < minW) minW = item.rect.width;
        if (item.rect.width > maxW) maxW = item.rect.width;
        if (item.rect.height < minH) minH = item.rect.height;
        if (item.rect.height > maxH) maxH = item.rect.height;
      }
      const allSame =
        maxLeft - minLeft <= 0.01 &&
        maxTop - minTop <= 0.01 &&
        maxW - minW <= 0.01 &&
        maxH - minH <= 0.01;
      if (!allSame) {
        out.set(key, null);
      } else {
        const canonical = [...list].sort(
          (a, b) =>
            a.rect.left - b.rect.left ||
            a.rect.top - b.rect.top ||
            a.rect.width - b.rect.width ||
            a.rect.height - b.rect.height,
        )[0];
        out.set(key, canonical);
      }
    }
    return out;
  };

  const beforeBySel = indexUnique(before.landmarks);
  const openBySel = indexUnique(open.landmarks);
  const restoredBySel = indexUnique(restored.landmarks);

  const matchedSamples: LandmarkShiftSample[] = [];
  let unrestoredCount = 0;

  for (const canonicalSel of [...beforeBySel.keys()].sort()) {
    const b = beforeBySel.get(canonicalSel);
    const o = openBySel.get(canonicalSel);
    const r = restoredBySel.get(canonicalSel);
    if (!b || !o || !r) continue;

    const deltaLeftPx = round2(o.rect.left - b.rect.left);
    const deltaMidXPx = round2(o.rect.midX - b.rect.midX);
    const deltaWidthPx = round2(o.rect.width - b.rect.width);
    const restoredErrorPx = round2(
      Math.max(Math.abs(r.rect.left - b.rect.left), Math.abs(r.rect.width - b.rect.width)),
    );

    if (restoredErrorPx > MAX_RESTORE_DRIFT_PX) {
      unrestoredCount++;
      continue;
    }

    matchedSamples.push({
      selector: b.selector,
      role: b.role,
      deltaLeftPx,
      deltaMidXPx,
      deltaWidthPx,
      restoredErrorPx,
    });
  }

  if (matchedSamples.length === 0) {
    return {
      ...baseOut,
      detected: false,
      excludedReason: unrestoredCount > 0 ? 'not-restored' : 'no-matched-landmarks',
      scrollbarDeltaPx,
      shiftedLandmarks: [],
      maxShiftPx: 0,
      message: pickLang(
        lang,
        '缺少可复原的基线地标，未确认滚动锁横跳',
        'No cleanly restored base landmarks matched',
      ),
    };
  }

  // Expected shift direction when vertical scrollbar disappears on scroll-lock:
  // - LTR: centered elements shift right (+deltaMidX >= 2), full-width elements expand right (+deltaWidth >= 2)
  // - RTL: centered elements shift left (-deltaMidX >= 2), full-width elements shift left / expand
  const dirSign = before.direction === 'rtl' ? -1 : 1;
  const shiftedLandmarks = matchedSamples.filter((s) => {
    const shift = Math.max(s.deltaMidXPx * dirSign, s.deltaLeftPx * dirSign, s.deltaWidthPx);
    return shift >= MIN_SHIFT_PX && shift <= MAX_SCROLLBAR_SHIFT_PX;
  });

  // Intentional push drawer shifts landmarks far beyond a scrollbar width (> 32px)
  const hasLargeIntentionalPush = matchedSamples.some(
    (s) => Math.abs(s.deltaLeftPx) > MAX_SCROLLBAR_SHIFT_PX && scrollbarDeltaPx < MIN_SHIFT_PX,
  );
  if (hasLargeIntentionalPush) {
    return {
      ...baseOut,
      detected: false,
      excludedReason: 'intentional-layout-push',
      scrollbarDeltaPx,
      shiftedLandmarks: [],
      maxShiftPx: 0,
      message: pickLang(
        lang,
        '检测到大幅有意推移布局且无滚动条消失，排除滚动锁横跳',
        'Large intentional layout push without scrollbar collapse; excluded',
      ),
    };
  }

  const maxShiftPx =
    shiftedLandmarks.length > 0
      ? round2(
          Math.max(
            ...shiftedLandmarks.map((s) =>
              Math.max(s.deltaMidXPx * dirSign, s.deltaLeftPx * dirSign, s.deltaWidthPx),
            ),
          ),
        )
      : 0;

  // Contract §6.3 requires MULTIPLE (>= 2) stable base landmarks shifting consistently
  // together with scrollbar collapse (single-landmark shift alone is insufficient).
  const detected =
    scrollLocked && scrollbarDeltaPx >= MIN_SHIFT_PX && shiftedLandmarks.length >= 2;

  if (!detected) {
    const excludedReason = !scrollLocked
      ? 'no-scroll-lock'
      : scrollbarDeltaPx < MIN_SHIFT_PX
        ? 'no-scrollbar-collapse'
        : shiftedLandmarks.length === 1
          ? 'single-landmark-insufficient'
          : 'within-tolerance';
    return {
      ...baseOut,
      detected: false,
      excludedReason,
      scrollbarDeltaPx,
      shiftedLandmarks,
      maxShiftPx,
      message: pickLang(
        lang,
        '浮层开关前后基线地标水平稳定，无滚动锁横跳',
        'Base landmarks remained horizontally stable across overlay toggle',
      ),
    };
  }

  return {
    ...baseOut,
    detected: true,
    scrollbarDeltaPx,
    shiftedLandmarks,
    maxShiftPx,
    message: pickLang(
      lang,
      `浮层触发滚动锁导致 ${shiftedLandmarks.length} 个基线地标水平横跳最大 ${maxShiftPx}px（滚动条宽度变化 ${scrollbarDeltaPx}px，scrollbar-gutter: ${before.rootScrollbarGutter || 'auto'}）`,
      `Overlay scroll-lock shifted ${shiftedLandmarks.length} base landmark(s) horizontally by up to ${maxShiftPx}px (scrollbar delta ${scrollbarDeltaPx}px, scrollbar-gutter: ${before.rootScrollbarGutter || 'auto'})`,
    ),
  };
}
