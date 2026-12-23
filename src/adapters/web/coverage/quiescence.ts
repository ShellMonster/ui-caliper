import { randomUUID } from 'node:crypto';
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
  readonly animationShieldToken?: string;
}

const ANIMATION_SHIELD_ATTR = 'data-caliper-anim-shield';

async function raceWithDeadline<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<{ readonly value: T; readonly timedOut: boolean }> {
  if (ms <= 0) return { value: fallback, timedOut: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race<{ value: T; timedOut: boolean }>([
      promise.then((value) => ({ value, timedOut: false })),
      new Promise<{ value: T; timedOut: boolean }>((resolve) => {
        timer = setTimeout(() => resolve({ value: fallback, timedOut: true }), ms);
      }),
    ]);
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Applies a reversible CSS animation/transition pause shield on owned pages ONLY,
 * tagged with a unique per-invocation token so pre-existing page `<style>` nodes are NEVER removed.
 */
export async function applyAnimationShield(
  page: Page,
  token: string = randomUUID(),
): Promise<string | null> {
  const applied = await page.evaluate(
    (arg: { attr: string; tok: string }) => {
      const doc = document;
      if (!doc.head) return false;
      const style = doc.createElement('style');
      style.setAttribute(arg.attr, arg.tok);
      style.textContent =
        '*, *::before, *::after { animation-play-state: paused !important; transition-duration: 0s !important; }';
      doc.head.appendChild(style);
      return true;
    },
    { attr: ANIMATION_SHIELD_ATTR, tok: token },
  );
  return applied ? token : null;
}

/** Removes ONLY the exact `<style>` node injected for `token`, preserving pre-existing styles. */
export async function restoreAnimationShield(page: Page, token?: string): Promise<void> {
  if (!token) return;
  await page
    .evaluate(
      (arg: { attr: string; tok: string }) => {
        const nodes = document.head?.querySelectorAll(`style[${arg.attr}]`) ?? [];
        for (let i = 0; i < nodes.length; i++) {
          if (nodes[i].getAttribute(arg.attr) === arg.tok) {
            nodes[i].remove();
          }
        }
      },
      { attr: ANIMATION_SHIELD_ATTR, tok: token },
    )
    .catch(() => {});
}

/**
 * Bounded composite quiescence waiter:
 * 1. DOM `MutationObserver` (350ms) + `PerformanceObserver('layout-shift')` (250ms) with guaranteed cleanup
 * 2. Skeleton-aware backoff (`400ms`, `800ms`, max 2 retries)
 * 3. `document.fonts.ready` capped at 1200ms
 * 4. 2 `requestAnimationFrame` frames raced strictly against remaining `maxWaitMs` (never hangs when rAF stalls!)
 * 5. Hard overall cap `<= maxWaitMs` (default 3500ms) enforced both in-browser and Node-side.
 *
 * All browser callbacks avoid inner named function/arrow variable bindings so `tsx` never emits `__name`.
 */
export async function waitForCoverageQuiescence(
  page: Page,
  options: QuiescenceOptions = {},
): Promise<QuiescenceResult> {
  const start = Date.now();
  const maxWaitMs = Math.min(
    DEFAULT_QUIESCENCE_CAP_MS,
    Math.max(100, options.maxWaitMs ?? DEFAULT_QUIESCENCE_CAP_MS),
  );
  const mutationQuietMs = Math.min(
    maxWaitMs,
    Math.max(50, options.mutationQuietMs ?? DEFAULT_MUTATION_QUIET_MS),
  );
  const clsQuietMs = Math.min(maxWaitMs, Math.max(50, options.clsQuietMs ?? DEFAULT_CLS_QUIET_MS));
  const fontsCapMs = Math.min(
    DEFAULT_FONTS_CAP_MS,
    Math.max(50, options.fontsCapMs ?? DEFAULT_FONTS_CAP_MS),
  );

  const remaining = () => Math.max(0, maxWaitMs - (Date.now() - start));

  // Step 1: Composite MutationObserver + CLS PerformanceObserver quiet window.
  // Zero inner named function declarations or const-assigned arrows (tsx __name safe!).
  const quietEval = page.evaluate(
    (cfg: { maxMs: number; mutQuiet: number; clsQuiet: number }) =>
      new Promise<{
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
          if (typeof PerformanceObserver === 'function') {
            try {
              clsObs = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                  if (!(entry as PerformanceEntry & { hadRecentInput?: boolean }).hadRecentInput) {
                    layoutShiftCount++;
                    lastShift = performance.now();
                  }
                }
              });
              clsObs.observe({ type: 'layout-shift', buffered: false });
            } catch {
              // layout-shift may not be supported
            }
          }

          capTimer = window.setTimeout(() => {
            if (finished) return;
            finished = true;
            if (pollTimer !== undefined) window.clearInterval(pollTimer);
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
            resolve({ settled: false, timedOut: true, mutationCount, layoutShiftCount });
          }, cfg.maxMs);

          pollTimer = window.setInterval(() => {
            const now = performance.now();
            if (now - lastMutation >= cfg.mutQuiet && now - lastShift >= cfg.clsQuiet) {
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
              resolve({ settled: true, timedOut: false, mutationCount, layoutShiftCount });
            }
          }, 30);
        } catch {
          // Ensure observers and timers are ALWAYS disconnected if setTimeout/setInterval throws!
          if (pollTimer !== undefined) {
            try {
              window.clearInterval(pollTimer);
            } catch {
              // ignore
            }
          }
          if (capTimer !== undefined) {
            try {
              window.clearTimeout(capTimer);
            } catch {
              // ignore
            }
          }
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
          if (!finished) {
            finished = true;
            resolve({ settled: false, timedOut: true, mutationCount, layoutShiftCount });
          }
        }
      }),
    { maxMs: Math.max(50, remaining()), mutQuiet: mutationQuietMs, clsQuiet: clsQuietMs },
  );

  const quietRace = await raceWithDeadline(quietEval, remaining() + 80, {
    settled: false,
    timedOut: true,
    mutationCount: 0,
    layoutShiftCount: 0,
  });
  const quietStep = quietRace.value;

  // Step 2: Skeleton-aware backoff (400ms, then 800ms max) when page shows loading signals.
  let skeletonRetries = 0;
  if (options.checkSkeleton !== false && remaining() > 80) {
    for (const delay of SKELETON_BACKOFF_MS) {
      if (remaining() < 60) break;
      const isSkeleton = await raceWithDeadline(
        page
          .evaluate(() => {
            const busy = document.querySelector('[aria-busy="true"], [role="progressbar"]');
            if (!busy) return false;
            return (document.body?.innerText ?? '').trim().length < 40;
          })
          .catch(() => false),
        remaining(),
        false,
      );
      if (!isSkeleton.value) break;
      skeletonRetries++;
      await page.waitForTimeout(Math.min(delay, remaining()));
    }
  }

  // Step 3: Bounded `document.fonts.ready` (<= 1200ms and <= remaining).
  let fontsSettled = true;
  if (remaining() > 30) {
    const fontBudget = Math.min(fontsCapMs, remaining());
    const fontRace = await raceWithDeadline(
      page
        .evaluate((ms: number) => {
          if (!document.fonts || !document.fonts.ready) return true;
          return new Promise<boolean>((resolve) => {
            let done = false;
            let timer: number | undefined;
            try {
              timer = window.setTimeout(() => {
                if (!done) {
                  done = true;
                  resolve(false);
                }
              }, ms);
              document.fonts.ready.then(
                () => {
                  if (!done) {
                    done = true;
                    if (timer !== undefined) window.clearTimeout(timer);
                    resolve(true);
                  }
                },
                () => {
                  if (!done) {
                    done = true;
                    if (timer !== undefined) window.clearTimeout(timer);
                    resolve(false);
                  }
                },
              );
            } catch {
              if (timer !== undefined) window.clearTimeout(timer);
              resolve(false);
            }
          });
        }, fontBudget)
        .catch(() => false),
      fontBudget + 50,
      false,
    );
    fontsSettled = fontRace.value;
  }

  // Step 4: Two requestAnimationFrame paints strictly bounded by remaining deadline (never hangs!).
  let rafTimedOut = false;
  if (remaining() > 15) {
    const rafBudget = remaining();
    const rafRace = await raceWithDeadline(
      page
        .evaluate(
          (ms: number) =>
            new Promise<boolean>((resolve) => {
              let done = false;
              let timer: number | undefined;
              let raf1: number | undefined;
              let raf2: number | undefined;
              try {
                timer = window.setTimeout(() => {
                  if (!done) {
                    done = true;
                    if (raf1 !== undefined) window.cancelAnimationFrame(raf1);
                    if (raf2 !== undefined) window.cancelAnimationFrame(raf2);
                    resolve(false);
                  }
                }, ms);
                raf1 = window.requestAnimationFrame(() => {
                  if (done) return;
                  raf2 = window.requestAnimationFrame(() => {
                    if (!done) {
                      done = true;
                      if (timer !== undefined) window.clearTimeout(timer);
                      resolve(true);
                    }
                  });
                });
              } catch {
                if (timer !== undefined) window.clearTimeout(timer);
                resolve(false);
              }
            }),
          rafBudget,
        )
        .catch(() => false),
      rafBudget + 50,
      false,
    );
    rafTimedOut = rafRace.timedOut || !rafRace.value;
  }

  // Step 5: Optional reversible animation shield (owned pages only, unique token).
  let animationShieldToken: string | undefined;
  if (options.animationShield && options.ownedPage !== false) {
    const tok = await applyAnimationShield(page).catch(() => null);
    if (tok) animationShieldToken = tok;
  }

  const elapsedMs = Date.now() - start;
  const timedOut = quietRace.timedOut || quietStep.timedOut || rafTimedOut || elapsedMs >= maxWaitMs;
  return {
    settled: quietStep.settled && !timedOut,
    timedOut,
    elapsedMs,
    mutationCount: quietStep.mutationCount,
    layoutShiftCount: quietStep.layoutShiftCount,
    skeletonRetries,
    fontsSettled,
    animationShieldApplied: Boolean(animationShieldToken),
    ...(animationShieldToken ? { animationShieldToken } : {}),
  };
}
