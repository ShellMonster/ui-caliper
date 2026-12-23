import type { Page } from 'playwright';

export const DEFAULT_QUIESCENCE_CAP_MS = 3500;
export const DEFAULT_MUTATION_QUIET_MS = 350;
export const DEFAULT_CLS_QUIET_MS = 250;
export const DEFAULT_FONTS_CAP_MS = 1200;
export const SKELETON_BACKOFF_MS: readonly number[] = [400, 800];

export interface QuiescenceOptions {
  readonly maxWaitMs?: number;
  readonly mutationQuietMs?: number;
  readonly clsQuietMs?: number;
  readonly fontsCapMs?: number;
  readonly checkSkeleton?: boolean;
  readonly animationShield?: boolean;
  readonly ownedPage?: boolean;
}

export interface QuiescenceResult {
  readonly settled: boolean;
  readonly timedOut: boolean;
  readonly elapsedMs: number;
  readonly mutationCount: number;
  readonly layoutShiftCount: number;
  readonly skeletonRetries: number;
  readonly fontsSettled: boolean;
  readonly animationShieldApplied: boolean;
}

const ANIMATION_SHIELD_ATTR = 'data-caliper-anim-shield';

/**
 * Applies a reversible CSS animation/transition pause shield on owned pages ONLY.
 * Never calls `Animation.finish()` and never mutates element inline styles.
 */
export async function applyAnimationShield(page: Page): Promise<boolean> {
  return page.evaluate((attr: string) => {
    const doc = document;
    if (!doc.head) return false;
    if (doc.head.querySelector(`style[${attr}]`)) return true;
    const style = doc.createElement('style');
    style.setAttribute(attr, '1');
    style.textContent =
      '*, *::before, *::after { animation-play-state: paused !important; transition-duration: 0s !important; }';
    doc.head.appendChild(style);
    return true;
  }, ANIMATION_SHIELD_ATTR);
}

/** Removes the reversible animation shield injected by `applyAnimationShield`. */
export async function restoreAnimationShield(page: Page): Promise<void> {
  await page
    .evaluate((attr: string) => {
      const nodes = document.head?.querySelectorAll(`style[${attr}]`) ?? [];
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].remove();
      }
    }, ANIMATION_SHIELD_ATTR)
    .catch(() => {});
}

/**
 * Bounded composite quiescence waiter:
 * 1. DOM `MutationObserver` quiet window (350ms) + `PerformanceObserver('layout-shift')` quiet window (250ms)
 * 2. Skeleton-aware backoff (`400ms`, then `800ms`, max 2 retries when `aria-busy` / progressbar / sparse text)
 * 3. `document.fonts.ready` capped at 1200ms
 * 4. 2 `requestAnimationFrame` frames
 * 5. Overall hard cap `<= 3500ms`, zero leaked observers (always disconnected in `finally`).
 */
export async function waitForCoverageQuiescence(
  page: Page,
  options: QuiescenceOptions = {},
): Promise<QuiescenceResult> {
  const start = Date.now();
  const maxWaitMs = Math.min(DEFAULT_QUIESCENCE_CAP_MS, Math.max(200, options.maxWaitMs ?? DEFAULT_QUIESCENCE_CAP_MS));
  const mutationQuietMs = Math.min(maxWaitMs, Math.max(50, options.mutationQuietMs ?? DEFAULT_MUTATION_QUIET_MS));
  const clsQuietMs = Math.min(maxWaitMs, Math.max(50, options.clsQuietMs ?? DEFAULT_CLS_QUIET_MS));
  const fontsCapMs = Math.min(DEFAULT_FONTS_CAP_MS, Math.max(100, options.fontsCapMs ?? DEFAULT_FONTS_CAP_MS));

  const remaining = () => Math.max(0, maxWaitMs - (Date.now() - start));

  // Step 1: Composite MutationObserver + CLS PerformanceObserver quiet window in browser.
  const quietStep = await page.evaluate(
    async (cfg: { maxMs: number; mutQuiet: number; clsQuiet: number }) => {
      return new Promise<{
        settled: boolean;
        timedOut: boolean;
        mutationCount: number;
        layoutShiftCount: number;
      }>((resolve) => {
        let mutationCount = 0;
        let layoutShiftCount = 0;
        let lastMutation = performance.now();
        let lastShift = performance.now();
        let finished = false;
        let pollTimer: number | undefined;
        let capTimer: number | undefined;
        let mutObs: MutationObserver | undefined;
        let clsObs: PerformanceObserver | undefined;

        const done = (settled: boolean, timedOut: boolean) => {
          if (finished) return;
          finished = true;
          if (pollTimer !== undefined) window.clearInterval(pollTimer);
          if (capTimer !== undefined) window.clearTimeout(capTimer);
          try {
            mutObs?.disconnect();
          } catch {
            // ignore
          }
          try {
            clsObs?.disconnect();
          } catch {
            // ignore
          }
          resolve({ settled, timedOut, mutationCount, layoutShiftCount });
        };

        try {
          if (typeof MutationObserver === 'function' && document.documentElement) {
            mutObs = new MutationObserver((records) => {
              mutationCount += records.length;
              lastMutation = performance.now();
            });
            mutObs.observe(document.documentElement, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ['class', 'style', 'aria-busy', 'hidden'],
            });
          }
        } catch {
          // ignore
        }

        try {
          if (typeof PerformanceObserver === 'function') {
            clsObs = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                const hadRecentInput = (entry as PerformanceEntry & { hadRecentInput?: boolean }).hadRecentInput;
                if (!hadRecentInput) {
                  layoutShiftCount++;
                  lastShift = performance.now();
                }
              }
            });
            clsObs.observe({ type: 'layout-shift', buffered: false });
          }
        } catch {
          // layout-shift may be unsupported in some contexts
        }

        capTimer = window.setTimeout(() => done(false, true), cfg.maxMs);
        pollTimer = window.setInterval(() => {
          const now = performance.now();
          if (now - lastMutation >= cfg.mutQuiet && now - lastShift >= cfg.clsQuiet) {
            done(true, false);
          }
        }, 40);
      });
    },
    { maxMs: Math.max(100, remaining()), mutQuiet: mutationQuietMs, clsQuiet: clsQuietMs },
  );

  // Step 2: Skeleton-aware backoff (400ms, then 800ms max) when page shows loading signals.
  let skeletonRetries = 0;
  if (options.checkSkeleton !== false && remaining() > 120) {
    for (const delay of SKELETON_BACKOFF_MS) {
      if (remaining() < 80) break;
      const isSkeleton = await page
        .evaluate(() => {
          const busy = document.querySelector('[aria-busy="true"], [role="progressbar"]');
          if (!busy) return false;
          const textLen = (document.body?.innerText ?? '').trim().length;
          return textLen < 40;
        })
        .catch(() => false);
      if (!isSkeleton) break;
      skeletonRetries++;
      await page.waitForTimeout(Math.min(delay, remaining()));
    }
  }

  // Step 3: Bounded `document.fonts.ready` (<= 1200ms).
  let fontsSettled = true;
  if (remaining() > 50) {
    const fontBudget = Math.min(fontsCapMs, remaining());
    fontsSettled = await page
      .evaluate(async (ms: number) => {
        if (!document.fonts || !document.fonts.ready) return true;
        let timer: number | undefined;
        try {
          return await Promise.race<boolean>([
            document.fonts.ready.then(() => true),
            new Promise<boolean>((resolve) => {
              timer = window.setTimeout(() => resolve(false), ms);
            }),
          ]);
        } finally {
          if (timer !== undefined) window.clearTimeout(timer);
        }
      }, fontBudget)
      .catch(() => false);
  }

  // Step 4: Two requestAnimationFrame paints.
  if (remaining() > 20) {
    await page
      .evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      )
      .catch(() => {});
  }

  // Step 5: Optional reversible animation shield (owned pages only).
  let animationShieldApplied = false;
  if (options.animationShield && options.ownedPage !== false) {
    animationShieldApplied = await applyAnimationShield(page).catch(() => false);
  }

  const elapsedMs = Date.now() - start;
  const timedOut = quietStep.timedOut || elapsedMs >= maxWaitMs;
  return {
    settled: quietStep.settled && !timedOut,
    timedOut,
    elapsedMs,
    mutationCount: quietStep.mutationCount,
    layoutShiftCount: quietStep.layoutShiftCount,
    skeletonRetries,
    fontsSettled,
    animationShieldApplied,
  };
}
