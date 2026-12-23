import type { JSHandle, Page } from 'playwright';
import type { LayerKind } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { LayerStateSnapshot, TabProbe } from '../layer-probe/types.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';
import type { ScanBudget } from './budget.js';

export type LayerState = LayerStateSnapshot;

export interface ResolvedLayerTask {
  readonly attempt?: { error?: string };
  readonly label: string;
  readonly clickSelector: string;
  readonly displaySelector: string;
  readonly visitKey?: string;
  readonly explicitSurfaceSelector?: string;
  readonly expectedKind: LayerKind;
  readonly closeKey?: string;
  readonly initialTriggerRect?: BoxRect;
}

export function layerStateMismatch(a: LayerState, b: LayerState): string | undefined {
  if (a.url !== b.url) return 'page URL changed';
  if (a.selection !== b.selection) return 'selected tabs changed';
  if (a.controls !== b.controls) return 'controls or expanded state changed';
  if (a.surfaces !== b.surfaces) return 'visible surfaces changed';
}

export async function restoreLayerAndVerify(params: {
  readonly page: Page;
  readonly task: ResolvedLayerTask;
  readonly surfaceSelector: string | undefined;
  readonly depth: number;
  readonly before: LayerState;
  readonly probe: JSHandle<TabProbe>;
  readonly budget: ScanBudget;
  readonly readState: (probe?: JSHandle<TabProbe>, tabTrigger?: string) => Promise<LayerState>;
  readonly reloadAndVerify: () => Promise<void>;
  readonly setBaselineVerified: (verified: boolean) => void;
}): Promise<boolean> {
  const {
    page,
    task,
    surfaceSelector,
    depth,
    before,
    probe,
    budget,
    readState,
    reloadAndVerify,
    setBaselineVerified,
  } = params;

  // A failed restore must escape every enclosing layer's catch/finally.
  setBaselineVerified(false);
  try {
    const currentState = () => readState(probe).catch(() => undefined);
    const current = await currentState();
    if (task.expectedKind === 'tab-panel') {
      const canRestore = current?.url === before.url && current.canRestore;
      if (canRestore && task.visitKey) {
        const target = await probe.getProperty('restoreTarget');
        try {
          await target
            .asElement()
            ?.click({ timeout: Math.min(1500, budget.remaining()) })
            .catch(() => {});
        } finally {
          await target.dispose();
        }
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
      } else if (canRestore && task.closeKey && current.triggerFocused) {
        // Only an explicit key may act on the still-focused original trigger.
        await page.keyboard.press(task.closeKey).catch(() => {});
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
      }
    } else if (current?.url === before.url) {
      await page.keyboard.press(task.closeKey ?? 'Escape').catch(() => {});
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
      if (
        surfaceSelector &&
        (await evalLayerProbe(page, {
          op: 'is-surface-visible',
          surfaceSelector,
        }))
      ) {
        const afterKey = await currentState();
        if (afterKey?.url === before.url && afterKey.selection === before.selection) {
          await page
            .locator(task.clickSelector)
            .first()
            .click({ timeout: Math.min(1500, budget.remaining()) })
            .catch(() => {});
          await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
        }
      }
    }

    // Never dismiss by coordinates. A vanished surface alone does not
    // prove the original tab and expanded controls were restored.
    const stillOpen =
      surfaceSelector &&
      (await evalLayerProbe(page, {
        op: 'is-surface-visible',
        surfaceSelector,
      }));
    const restored = await currentState();
    const reload = Boolean(stillOpen || !restored || layerStateMismatch(restored, before));
    if (reload) await reloadAndVerify();
    else await evalLayerProbe(page, { op: 'cleanup', depth });
    setBaselineVerified(true);
    return reload;
  } catch (err) {
    throw new Error(`Layer recovery failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
