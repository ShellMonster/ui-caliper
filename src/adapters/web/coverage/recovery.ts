import type { Page } from 'playwright';

export interface SpaBaselineSnapshot {
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly selectedTabs: readonly string[];
  readonly expandedControls: readonly string[];
  readonly landmarkCount: number;
}

export interface SpaRecoveryAction {
  readonly label: string;
  readonly undo: () => Promise<void>;
}

export interface SpaRecoveryVerification {
  readonly status: 'restored' | 'partial' | 'failed';
  readonly mismatches: readonly string[];
  readonly sessionInvalidated: boolean;
}

const SCROLL_TOLERANCE_PX = 8;

/**
 * Captures a lightweight SPA baseline state (full route including query & hash, both scrollX & scrollY,
 * active tabs, expanded controls, and landmark count) for non-destructive LIFO recovery verification.
 */
export async function captureSpaBaseline(page: Page): Promise<SpaBaselineSnapshot> {
  return page.evaluate(() => {
    const selectedTabs: string[] = [];
    const tabs = document.querySelectorAll('[role="tab"][aria-selected="true"]');
    for (let i = 0; i < tabs.length && i < 32; i++) {
      const el = tabs[i];
      selectedTabs.push(el.id || (el.textContent ?? '').trim().slice(0, 48) || `tab-${i}`);
    }

    const expandedControls: string[] = [];
    const expanded = document.querySelectorAll('[aria-expanded="true"]');
    for (let i = 0; i < expanded.length && i < 32; i++) {
      const el = expanded[i];
      expandedControls.push(el.id || el.getAttribute('aria-controls') || el.tagName.toLowerCase());
    }

    const landmarks = document.querySelectorAll(
      'main, [role="main"], nav, [role="navigation"], header, [role="banner"]',
    );

    return {
      origin: window.location.origin,
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
      scrollX: Math.round(window.scrollX || 0),
      scrollY: Math.round(window.scrollY || 0),
      selectedTabs,
      expandedControls,
      landmarkCount: landmarks.length,
    };
  });
}

/**
 * Pure baseline comparator verifying full URL (`origin + pathname + search + hash`),
 * BOTH `scrollX` and `scrollY`, tabs, expanded controls, and landmarks.
 */
export function compareSpaBaseline(
  before: SpaBaselineSnapshot,
  after: SpaBaselineSnapshot,
): SpaRecoveryVerification {
  const mismatches: string[] = [];
  if (before.origin !== after.origin || before.pathname !== after.pathname) {
    mismatches.push(`route changed (${before.pathname} -> ${after.pathname})`);
  }
  if (before.search !== after.search) {
    mismatches.push('query string changed');
  }
  if (before.hash !== after.hash) {
    mismatches.push(`hash changed (${before.hash} -> ${after.hash})`);
  }
  if (before.selectedTabs.join('|') !== after.selectedTabs.join('|')) {
    mismatches.push('selected tabs differ');
  }
  if (before.expandedControls.join('|') !== after.expandedControls.join('|')) {
    mismatches.push('aria-expanded controls differ');
  }
  if (Math.abs(before.scrollX - after.scrollX) > SCROLL_TOLERANCE_PX) {
    mismatches.push(`scrollX drifted (${before.scrollX} -> ${after.scrollX})`);
  }
  if (Math.abs(before.scrollY - after.scrollY) > SCROLL_TOLERANCE_PX) {
    mismatches.push(`scrollY drifted (${before.scrollY} -> ${after.scrollY})`);
  }
  if (before.landmarkCount !== after.landmarkCount) {
    mismatches.push(`landmark count changed (${before.landmarkCount} -> ${after.landmarkCount})`);
  }

  if (mismatches.length === 0) {
    return { status: 'restored', mismatches, sessionInvalidated: false };
  }

  const onlyScrollDrift = mismatches.every(
    (m) => m.startsWith('scrollX drifted') || m.startsWith('scrollY drifted'),
  );
  return {
    status: onlyScrollDrift ? 'partial' : 'failed',
    mismatches,
    sessionInvalidated: !onlyScrollDrift,
  };
}

/**
 * LIFO recovery stack for SPA overlay/tab/fold interactions.
 * Unwinds registered undo actions in reverse order, restores scroll ONLY on owned pages if drifted,
 * and verifies baseline equivalence without falling back to destructive `page.reload()`.
 */
export function createSpaRecoveryStack(baseline: SpaBaselineSnapshot, ownedPage = true) {
  const stack: SpaRecoveryAction[] = [];

  return {
    push(action: SpaRecoveryAction): void {
      stack.push(action);
    },
    size(): number {
      return stack.length;
    },
    async unwindAndVerify(page: Page): Promise<SpaRecoveryVerification> {
      const undoErrors: string[] = [];
      while (stack.length > 0) {
        const action = stack.pop()!;
        try {
          await action.undo();
        } catch (err) {
          undoErrors.push(`${action.label}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      let after = await captureSpaBaseline(page);
      let verification = compareSpaBaseline(baseline, after);

      // Gently restore scroll position on owned pages only if only scroll drifted.
      if (ownedPage && verification.status === 'partial') {
        await page
          .evaluate(
            (pos: { x: number; y: number }) => {
              window.scrollTo({ left: pos.x, top: pos.y, behavior: 'instant' as ScrollBehavior });
            },
            { x: baseline.scrollX, y: baseline.scrollY },
          )
          .catch(() => {});
        after = await captureSpaBaseline(page);
        verification = compareSpaBaseline(baseline, after);
      }

      if (undoErrors.length > 0 && verification.status === 'restored') {
        return {
          status: 'partial',
          mismatches: undoErrors,
          sessionInvalidated: false,
        };
      }
      return verification;
    },
  };
}
