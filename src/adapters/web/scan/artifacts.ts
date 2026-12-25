import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Page } from 'playwright';
import { planFindingCrops, type CropPlanOptions } from '../../../core/crops.js';
import { round2 } from '../../../core/geometry.js';
import {
  renderFindingCropPngFromImage,
  renderRedlinePngBuffer,
} from '../../../core/offscreen-redline.js';
import { decodePng } from '../../../core/png-codec.js';
import { buildOverlayDto } from '../../../core/rails/overlay-dto.js';
import type { RailGridAnalysis } from '../../../core/types/analysis.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { buildCropArtifact } from '../../../runtime/node-pipeline.js';
import { clearRailCanvasOverlayInBrowser } from '../programs/clearRailCanvasOverlayInBrowser.js';
import { renderRailCanvasOverlayInBrowser } from '../programs/renderRailCanvasOverlayInBrowser.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';
import { errorText, withinBudget, type ScanBudget } from './budget.js';
import { capturePng, savePng } from './images.js';

async function needsOffscreenModalFallback(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() => {
      const hasPopoverApi =
        typeof (HTMLCanvasElement.prototype as HTMLElement & { showPopover?: unknown })
          .showPopover === 'function';
      if (hasPopoverApi) return false;
      try {
        return Boolean(document.querySelector(':modal, :fullscreen'));
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export async function captureOverlayScreenshot(
  page: Page,
  analysis: RailGridAnalysis,
  screenshotPath: string,
  showGlobalRails: boolean,
  layer?: LayerMeta,
  budget?: ScanBudget,
): Promise<void> {
  const dto = buildOverlayDto(analysis, undefined, 'px', layer);
  const useOffscreenFallback = async (): Promise<void> => {
    const rawPng = await capturePng(page, budget, undefined, 250);
    const decoded = decodePng(rawPng);
    const scaleFactor =
      analysis.viewport.width > 0 ? round2(decoded.width / analysis.viewport.width) : 1;
    const composed = renderRedlinePngBuffer(rawPng, dto, {
      scaleFactor: Math.max(0.5, scaleFactor),
      showGlobalRails,
      showHud: true,
    });
    await savePng(screenshotPath, composed, budget);
  };

  if (await needsOffscreenModalFallback(page)) {
    await useOffscreenFallback();
    return;
  }
  try {
    await page.evaluate(renderRailCanvasOverlayInBrowser, {
      dto,
      options: { showGlobalRails, showHud: true },
    });
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
    await savePng(screenshotPath, await capturePng(page, budget, undefined, 250), budget);
  } catch (err) {
    if (budget?.signal.aborted || page.isClosed()) throw err;
    await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
    await useOffscreenFallback();
  } finally {
    await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
  }
}

export async function captureFindingCrops(
  page: Page,
  analysis: RailGridAnalysis,
  cropsDir: string,
  filePrefix: string,
  imageErrors: string[],
  cropOptions?: CropPlanOptions,
  layer?: LayerMeta,
  lang: ReportLang = 'zh',
  budget?: ScanBudget,
): Promise<{ crops: FindingCropArtifact[]; findingToCropPath: Map<string, string> }> {
  const planned = planFindingCrops(analysis.findings, analysis.viewport, cropOptions);
  if (planned.length === 0) {
    return { crops: [], findingToCropPath: new Map() };
  }

  await withinBudget(budget, () => mkdir(cropsDir, { recursive: true }));
  const crops: FindingCropArtifact[] = [];
  const findingToCropPath = new Map<string, string>();
  const forceOffscreen = await needsOffscreenModalFallback(page);
  let cachedDecodedFull: { decoded: ReturnType<typeof decodePng>; scaleFactor: number } | undefined;

  const renderCropOffscreen = async (
    dto: ReturnType<typeof buildOverlayDto>,
    clip: (typeof planned)[number]['clip'],
    shotPath: string,
  ): Promise<void> => {
    if (!cachedDecodedFull) {
      const rawPng = await capturePng(page, budget, undefined, 250);
      const decoded = decodePng(rawPng);
      const scaleFactor =
        analysis.viewport.width > 0 ? round2(decoded.width / analysis.viewport.width) : 1;
      cachedDecodedFull = { decoded, scaleFactor: Math.max(0.5, scaleFactor) };
    }
    const composed = renderFindingCropPngFromImage(
      cachedDecodedFull.decoded,
      dto,
      clip,
      cachedDecodedFull.scaleFactor,
    );
    await savePng(shotPath, composed, budget);
  };

  for (const item of planned) {
    const primaryRule = item.findings[0]?.rule ?? 'finding';
    const shotPath = resolve(cropsDir, `${filePrefix}_${item.id.toLowerCase()}_${primaryRule}.png`);
    const dto = buildOverlayDto(analysis, item.findings, 'px', layer);

    try {
      if (forceOffscreen) {
        await renderCropOffscreen(dto, item.clip, shotPath);
      } else {
        try {
          await page.evaluate(renderRailCanvasOverlayInBrowser, {
            dto,
            options: {
              showGlobalRails: false,
              showHud: false,
              focusClip: item.clip,
            },
          });
          await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
          await savePng(shotPath, await capturePng(page, budget, item.clip, 250), budget);
        } catch (browserErr) {
          if (budget?.signal.aborted || page.isClosed()) throw browserErr;
          await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
          await renderCropOffscreen(dto, item.clip, shotPath);
        }
      }
    } catch (err) {
      imageErrors.push(`crop ${item.id}: ${errorText(err)}`);
      if (budget?.signal.aborted || page.isClosed()) break;
      continue;
    } finally {
      await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
    }

    const artifact = buildCropArtifact(item, shotPath, lang);
    for (const fid of artifact.findingIds) {
      findingToCropPath.set(fid, shotPath);
    }

    crops.push(artifact);
  }

  return { crops, findingToCropPath };
}
