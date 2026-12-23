import type { Page } from 'playwright';
import { isolateOtherOverlaySurfacesInBrowser } from './programs/isolateOtherOverlaySurfacesInBrowser.js';
import { isolateWatermarkOverlaysInBrowser } from './programs/isolateWatermarkOverlaysInBrowser.js';
import { restoreOtherOverlaySurfacesInBrowser } from './programs/restoreOtherOverlaySurfacesInBrowser.js';
import { restoreWatermarkOverlaysInBrowser } from './programs/restoreWatermarkOverlaysInBrowser.js';
export type { LayerPixelIsolationPlan, ScrimCandidate } from './shields/types.js';
export {
  isolateOtherOverlaySurfacesInBrowser,
  isolateWatermarkOverlaysInBrowser,
  restoreOtherOverlaySurfacesInBrowser,
  restoreWatermarkOverlaysInBrowser,
};

export async function restoreLayerPixelShieldBestEffort(
  page: Page,
  shieldId: string,
): Promise<void> {
  let primaryRestoreFailed = false;
  try {
    await page.evaluate(restoreOtherOverlaySurfacesInBrowser, { shieldId });
  } catch {
    primaryRestoreFailed = true;
  }

  if (primaryRestoreFailed) {
    await page
      .locator('style[data-lrp-layer-pixel-shield]')
      .evaluateAll((styles, targetShieldId) => {
        const win = window as unknown as {
          __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
        };
        for (const styleEl of styles) {
          if (styleEl.getAttribute('data-lrp-layer-pixel-shield') === targetShieldId) {
            styleEl.remove();
          }
        }
        if (win.__lrpLayerPixelShields) {
          delete win.__lrpLayerPixelShields[targetShieldId];
        }
      }, shieldId)
      .catch(() => {});
  }
}
