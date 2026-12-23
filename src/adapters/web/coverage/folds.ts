import type { Page } from 'playwright';
import { compareCanonicalStrings } from '../../../core/order.js';

export const FOLD_OVERLAP_PX = 64;
export const MIN_NET_VIEWPORT_STEP_PX = 120;
export const MAX_FOLDS_LIMIT = 8;
export const FULL_PAGE_FOLDS_CAP = 5;

export type FoldStopReason =
  | 'completed-requested-folds'
  | 'reached-document-end'
  | 'no-scroll-progress'
  | 'insufficient-net-viewport'
  | 'scroll-snap-detected'
  | 'infinite-scroll-cap';

export interface FoldStepRecord {
  readonly foldIndex: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly documentHeight: number;
  readonly stickyTopInset: number;
  readonly stickyBottomInset: number;
  readonly netStepPx: number;
}

export interface FoldTraversalResult<T> {
  readonly steps: readonly FoldStepRecord[];
  readonly observations: readonly T[];
  readonly stopReason: FoldStopReason;
  readonly restoredScroll: Readonly<{ x: number; y: number }>;
}

export interface FoldFindingEntry {
  readonly foldIndex: number;
  readonly scope: string;
  readonly stableKey: string;
  readonly rule: string;
  readonly axis: string;
  readonly subjectSelector: string;
  readonly anchorSelector: string;
  readonly isStickyOrFixed: boolean;
  readonly anchorIsStickyOrFixed?: boolean;
  /** Unclipped visibility fraction `[0..1]` inside the fold viewport. */
  readonly visibilityRatio: number;
}

export interface CrossFoldDedupIndex {
  readonly rawCount: number;
  readonly uniqueCount: number;
  readonly retained: readonly FoldFindingEntry[];
  readonly deduplicatedCount: number;
}

/**
 * Pure cross-fold deduplication honoring dual-role sticky/fixed elements:
 * - Sticky/fixed elements STILL participate in occlusion/collision findings against NEW
 *   non-sticky fold subjects (because `subjectSelector` differs across folds).
 * - Repeated self-findings on sticky/fixed elements (both subject & anchor sticky, or same subject)
 *   are deduplicated to earliest fold.
 * - Normal scrolled elements appearing in overlapping fold bands retain the observation with
 *   the highest unclipped visibility ratio, tie-breaking on earliest fold.
 */
export function deduplicateCrossFoldFindings(
  entries: readonly FoldFindingEntry[],
): CrossFoldDedupIndex {
  const bestByKey = new Map<string, FoldFindingEntry>();

  for (const entry of entries) {
    // Sticky/fixed colliding against a distinct non-sticky subject keeps its own key per pair.
    const key = [
      entry.scope,
      entry.stableKey,
      entry.rule,
      entry.axis,
      entry.subjectSelector,
      entry.anchorSelector,
    ].join('|');

    const prev = bestByKey.get(key);
    if (!prev) {
      bestByKey.set(key, entry);
      continue;
    }

    if (entry.isStickyOrFixed && (!entry.anchorSelector || entry.anchorIsStickyOrFixed)) {
      // Sticky self-finding: keep earliest fold deterministically.
      if (entry.foldIndex < prev.foldIndex) bestByKey.set(key, entry);
      continue;
    }

    // Normal overlapping item: prefer highest unclipped visibility ratio, tie-break earliest fold.
    if (
      entry.visibilityRatio > prev.visibilityRatio + 1e-4 ||
      (Math.abs(entry.visibilityRatio - prev.visibilityRatio) <= 1e-4 &&
        entry.foldIndex < prev.foldIndex)
    ) {
      bestByKey.set(key, entry);
    }
  }

  const retained = [...bestByKey.values()].sort(
    (a, b) =>
      a.foldIndex - b.foldIndex ||
      compareCanonicalStrings(a.rule, b.rule) ||
      compareCanonicalStrings(a.subjectSelector, b.subjectSelector) ||
      compareCanonicalStrings(a.anchorSelector, b.anchorSelector),
  );

  return {
    rawCount: entries.length,
    uniqueCount: retained.length,
    retained,
    deduplicatedCount: entries.length - retained.length,
  };
}

/**
 * Traverses `1..8` folds on an owned Page using net-viewport stepping with 64px overlap,
 * measuring top/bottom sticky/fixed chrome insets, detecting scroll-snap/no-progress/end/infinite-scroll,
 * and ALWAYS restoring the initial `(scrollX, scrollY)` in `finally`.
 */
export async function traversePageFolds<T>(
  page: Page,
  options: {
    readonly maxFolds: number;
    readonly overlapPx?: number;
    readonly settleDelayMs?: number;
    readonly observeFold: (step: FoldStepRecord) => Promise<T>;
  },
): Promise<FoldTraversalResult<T>> {
  const maxFolds = Math.min(MAX_FOLDS_LIMIT, Math.max(1, Math.floor(options.maxFolds)));
  const overlapPx = Math.max(0, options.overlapPx ?? FOLD_OVERLAP_PX);
  const settleDelayMs = Math.max(0, options.settleDelayMs ?? 80);

  const initialScroll = await page.evaluate(() => ({
    x: window.scrollX || 0,
    y: window.scrollY || 0,
  }));

  const steps: FoldStepRecord[] = [];
  const observations: T[] = [];
  let stopReason: FoldStopReason = 'completed-requested-folds';

  const measureGeometry = () =>
    page.evaluate(() => {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      const docEl = document.documentElement;
      const body = document.body;
      const docHeight = Math.max(
        docEl?.scrollHeight ?? 0,
        body?.scrollHeight ?? 0,
        vh,
      );
      const scrollSnap =
        (docEl && window.getComputedStyle(docEl).scrollSnapType !== 'none') ||
        (body && window.getComputedStyle(body).scrollSnapType !== 'none');

      // Measure top/bottom fixed/sticky header/footer union insets.
      let stickyTop = 0;
      let stickyBottom = 0;
      const chrome = document.querySelectorAll('header, nav, footer, [style*="fixed"], [style*="sticky"]');
      const lim = Math.min(chrome.length, 64);
      for (let i = 0; i < lim; i++) {
        const el = chrome[i];
        const cs = window.getComputedStyle(el);
        if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width < vw * 0.4 || r.height < 16 || r.height > vh * 0.4) continue;
        if (r.top <= 4 && r.bottom <= vh * 0.45) {
          stickyTop = Math.max(stickyTop, Math.round(r.bottom));
        } else if (r.bottom >= vh - 4 && r.top >= vh * 0.55) {
          stickyBottom = Math.max(stickyBottom, Math.round(vh - r.top));
        }
      }

      return {
        scrollX: Math.round(window.scrollX || 0),
        scrollY: Math.round(window.scrollY || 0),
        viewportHeight: vh,
        docHeight: Math.round(docHeight),
        stickyTop,
        stickyBottom,
        scrollSnap: Boolean(scrollSnap),
      };
    });

  try {
    let initialDocHeight = 0;

    for (let foldIndex = 0; foldIndex < maxFolds; foldIndex++) {
      const g = await measureGeometry();
      if (foldIndex === 0) initialDocHeight = g.docHeight;

      const netHeight = g.viewportHeight - g.stickyTop - g.stickyBottom;
      const netStepPx = Math.max(0, netHeight - overlapPx);

      const step: FoldStepRecord = {
        foldIndex,
        scrollX: g.scrollX,
        scrollY: g.scrollY,
        documentHeight: g.docHeight,
        stickyTopInset: g.stickyTop,
        stickyBottomInset: g.stickyBottom,
        netStepPx,
      };
      steps.push(step);
      observations.push(await options.observeFold(step));

      if (foldIndex + 1 >= maxFolds) {
        if (g.docHeight > initialDocHeight + g.viewportHeight * 2) {
          stopReason = 'infinite-scroll-cap';
        }
        break;
      }

      if (g.scrollSnap) {
        stopReason = 'scroll-snap-detected';
        break;
      }

      if (netStepPx < MIN_NET_VIEWPORT_STEP_PX) {
        stopReason = 'insufficient-net-viewport';
        break;
      }

      const maxScrollY = Math.max(0, g.docHeight - g.viewportHeight);
      if (g.scrollY >= maxScrollY - 2) {
        stopReason = 'reached-document-end';
        break;
      }

      const targetY = Math.min(maxScrollY, g.scrollY + netStepPx);
      await page.evaluate((y: number) => {
        window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
      }, targetY);
      if (settleDelayMs > 0) await page.waitForTimeout(settleDelayMs);

      const after = await measureGeometry();
      if (after.scrollY <= g.scrollY + 2) {
        stopReason = 'no-scroll-progress';
        break;
      }
    }
  } finally {
    await page
      .evaluate(
        (pos: { x: number; y: number }) => {
          window.scrollTo({ left: pos.x, top: pos.y, behavior: 'instant' as ScrollBehavior });
        },
        initialScroll,
      )
      .catch(() => {});
  }

  return {
    steps,
    observations,
    stopReason,
    restoredScroll: initialScroll,
  };
}
