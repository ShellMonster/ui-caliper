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
import type { BoxRect } from '../../../core/types/bounds.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { PixelDemand, Witness } from '../../../core/types/paint.js';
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

/** Minimum remaining view budget (ms) required before starting optional optical/overview/crop screenshots. */
export const MIN_SCREENSHOT_BUDGET_MS = 1500;

export async function capturePng(
  page: Page,
  budget?: ScanBudget,
  clip?: FindingCropArtifact['clip'],
  softReserveMs = 0,
  enforceSoftTimeout = false,
) {
  return withinBudget(budget, async () => {
    const rem = budget?.remaining();
    const timeout =
      rem !== undefined
        ? softReserveMs > 0 && rem > softReserveMs + 100
          ? rem - softReserveMs
          : rem
        : undefined;
    const shotPromise = page.screenshot({ type: 'png', clip, timeout });
    if (!enforceSoftTimeout || timeout === undefined || softReserveMs <= 0 || rem === undefined || timeout >= rem) {
      return shotPromise;
    }
    shotPromise.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        shotPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Screenshot timed out after ${timeout}ms (soft budget reserve)`));
          }, timeout);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  });
}

// Never give Playwright a path: a late screenshot must not publish an artifact.
// Only publish a complete regular file. The random sibling also avoids opening a
// FIFO or following a symlink swapped into the destination after the check.
async function assertNoSymlinkArtifactDirs(targetPath: string): Promise<void> {
  const dir = dirname(targetPath);
  const parent = dirname(dir);
  for (const candidate of [parent, dir]) {
    const st = await lstat(candidate).catch((err) => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    });
    if (st?.isSymbolicLink()) {
      throw new Error(`Refusing to write artifact through symbolic link directory: ${candidate}`);
    }
  }
}

export async function savePng(path: string, data: Buffer, budget?: ScanBudget): Promise<void> {
  await withinBudget(budget, async () => {
    await assertNoSymlinkArtifactDirs(path);
    await mkdir(dirname(path), { recursive: true });
    await assertNoSymlinkArtifactDirs(path);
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

export function computePixelDemand(params: {
  readonly atoms: readonly VisualAtom[];
  readonly checkPillOptical: boolean;
  readonly extendedChecks?: boolean;
  readonly opticalV2?: boolean;
  readonly pixelFallback?: boolean;
  readonly witnesses?: readonly Witness[];
}): PixelDemand {
  const {
    atoms,
    checkPillOptical,
    extendedChecks = false,
    opticalV2 = false,
    pixelFallback = false,
    witnesses,
  } = params;
  const pill = checkPillOptical && hasOpticalTargets(atoms).length > 0;
  let action = false;
  let chart = false;
  if (checkPillOptical && (extendedChecks || opticalV2) && witnesses && witnesses.length > 0) {
    for (const w of witnesses) {
      if (w.kind === 'action' && w.enabled) action = true;
      else if (extendedChecks && w.kind === 'plot' && w.empty === 'no') chart = true;
      if (action && (chart || !extendedChecks)) break;
    }
  }
  return {
    pill,
    action,
    chart,
    fallback: pixelFallback && atoms.length === 0,
    focus: false,
    artifacts: false,
  };
}

export function needsCleanPixelCapture(demand: PixelDemand): boolean {
  return demand.pill || demand.action || demand.chart || demand.fallback || demand.focus;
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
  pixelDemand?: PixelDemand,
  extraProbes?: ReadonlyArray<{ readonly selector: string; readonly rect: BoxRect }>,
): Promise<{
  decodedScreenshot?: PixelImage;
  scaleFactor: number;
  watermarksIsolated: number;
  opticalSkipReason?: ScanView['opticalSkipReason'];
}> {
  const candidates = hasOpticalTargets(atoms);
  const shouldCapture = pixelDemand
    ? needsCleanPixelCapture(pixelDemand)
    : checkPillOptical && candidates.length > 0;
  if (!shouldCapture) return { scaleFactor: fallbackScaleFactor, watermarksIsolated: 0 };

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
      const probes = [
        ...candidates.map(({ selector, rect }) => ({ selector, rect })),
        ...(extraProbes ?? []),
      ].slice(0, 65);
      const outcome = await page
        .evaluate(isolateOtherOverlaySurfacesInBrowser, {
          shieldId: layerShieldId,
          probes,
          knownSurfaceSelectors: layerPixelIsolation.knownSurfaceSelectors,
          currentSurfaceSelector: layerPixelIsolation.currentSurfaceSelector,
        })
        .catch(() => 'layer-isolation-failed' as const);
      layerShieldNeedsCleanup = outcome !== 'none' && outcome !== 'backdrop';
      if (outcome === 'backdrop' || outcome === 'layer-isolation-failed') {
        return { scaleFactor: fallbackScaleFactor, watermarksIsolated, opticalSkipReason: outcome };
      }
    }
    const rawPng = await capturePng(page, budget, undefined, 250, true);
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
