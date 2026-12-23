import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Page } from 'playwright';
import {
  isOpticalCardCandidate,
  isOpticalControlCandidate,
} from '../../../core/evidence/eligibility.js';
import { round2 } from '../../../core/geometry.js';
import { decodePng, type PixelImage } from '../../../core/png-codec.js';
import type { VisualAtom } from '../../../core/types/atom.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { ScanView } from '../../../core/types/scan.js';
import {
  restoreLayerPixelShieldBestEffort,
  type LayerPixelIsolationPlan,
} from '../pixel-shields.js';
import { isolateOtherOverlaySurfacesInBrowser } from '../programs/isolateOtherOverlaySurfacesInBrowser.js';
import { isolateWatermarkOverlaysInBrowser } from '../programs/isolateWatermarkOverlaysInBrowser.js';
import { restoreWatermarkOverlaysInBrowser } from '../programs/restoreWatermarkOverlaysInBrowser.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';
import { withinBudget, type ScanBudget } from './budget.js';

export async function capturePng(
  page: Page,
  budget?: ScanBudget,
  clip?: FindingCropArtifact['clip'],
) {
  return withinBudget(budget, () =>
    page.screenshot({ type: 'png', clip, timeout: budget?.remaining() }),
  );
}

// Never give Playwright a path: a late screenshot must not publish an artifact.
// Only publish a complete regular file. The random sibling also avoids opening a
// FIFO or following a symlink swapped into the destination after the check.
export async function savePng(path: string, data: Buffer, budget?: ScanBudget): Promise<void> {
  await withinBudget(budget, async () => {
    await mkdir(dirname(path), { recursive: true });
    budget?.remaining();
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, data, { flag: 'wx', signal: budget?.signal });
      const existing = await lstat(path, { bigint: true }).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
        return undefined;
      });
      if (existing && budget?.checkOutputPath) {
        await budget.checkOutputPath(
          path,
          existing.isSymbolicLink() ? await stat(path, { bigint: true }) : existing,
        );
      }
      if (existing && !existing.isFile()) throw new Error(`Not a regular file: ${path}`);
      budget?.remaining();
      await rename(temp, path);
      if (budget?.signal.aborted) await unlink(path).catch(() => {});
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw err;
    }
  });
}

let nextWatermarkShieldSeq = 0;
let nextLayerPixelShieldSeq = 0;

function hasOpticalTargets(atoms: readonly VisualAtom[]): VisualAtom[] {
  return atoms.filter((a) => isOpticalControlCandidate(a) || isOpticalCardCandidate(a));
}

export async function captureDecodedForOpticalIfNeeded(
  page: Page,
  atoms: readonly VisualAtom[],
  viewportWidth: number,
  checkPillOptical: boolean,
  isolateWatermarks = true,
  layerPixelIsolation?: LayerPixelIsolationPlan,
  fallbackScaleFactor = 1,
  budget?: ScanBudget,
): Promise<{
  decodedScreenshot?: PixelImage;
  scaleFactor: number;
  watermarksIsolated: number;
  opticalSkipReason?: ScanView['opticalSkipReason'];
}> {
  if (!checkPillOptical) return { scaleFactor: fallbackScaleFactor, watermarksIsolated: 0 };
  const candidates = hasOpticalTargets(atoms);
  if (!candidates.length) return { scaleFactor: fallbackScaleFactor, watermarksIsolated: 0 };

  const shieldId = `lrp-wm-${++nextWatermarkShieldSeq}-${Date.now()}`;
  const layerShieldId = `lrp-layer-pixel-${++nextLayerPixelShieldSeq}-${Date.now()}`;
  let watermarksIsolated = 0;
  let attemptedIsolation = false;
  let layerShieldNeedsCleanup = false;
  try {
    if (isolateWatermarks) {
      attemptedIsolation = true;
      const res = await page
        .evaluate(isolateWatermarkOverlaysInBrowser, { shieldId })
        .catch(() => ({ isolatedCount: 0 }));
      watermarksIsolated = res.isolatedCount;
      if (watermarksIsolated > 0) {
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
      }
    }
    if (layerPixelIsolation && layerPixelIsolation.knownSurfaceSelectors.length > 0) {
      const outcome = await page
        .evaluate(isolateOtherOverlaySurfacesInBrowser, {
          shieldId: layerShieldId,
          probes: candidates.slice(0, 65).map(({ selector, rect }) => ({ selector, rect })),
          knownSurfaceSelectors: layerPixelIsolation.knownSurfaceSelectors,
          currentSurfaceSelector: layerPixelIsolation.currentSurfaceSelector,
        })
        .catch(() => 'layer-isolation-failed' as const);
      layerShieldNeedsCleanup = outcome !== 'none' && outcome !== 'backdrop';
      if (outcome === 'backdrop' || outcome === 'layer-isolation-failed') {
        return { scaleFactor: fallbackScaleFactor, watermarksIsolated, opticalSkipReason: outcome };
      }
    }
    const rawPng = await capturePng(page, budget);
    const decodedScreenshot = decodePng(rawPng);
    const scaleFactor =
      viewportWidth > 0 ? round2(decodedScreenshot.width / viewportWidth) : fallbackScaleFactor;
    return { decodedScreenshot, scaleFactor, watermarksIsolated };
  } finally {
    if (attemptedIsolation) {
      await page.evaluate(restoreWatermarkOverlaysInBrowser, { shieldId }).catch(() => {});
      if (watermarksIsolated > 0) {
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
      }
    }
    if (layerShieldNeedsCleanup) {
      await restoreLayerPixelShieldBestEffort(page, layerShieldId);
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
    }
  }
}
