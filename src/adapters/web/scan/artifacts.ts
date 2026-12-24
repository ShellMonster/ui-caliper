import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Page } from 'playwright';
import { planFindingCrops, type CropPlanOptions } from '../../../core/crops.js';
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

export async function captureOverlayScreenshot(
  page: Page,
  analysis: RailGridAnalysis,
  screenshotPath: string,
  showGlobalRails: boolean,
  layer?: LayerMeta,
  budget?: ScanBudget,
): Promise<void> {
  const dto = buildOverlayDto(analysis, undefined, 'px', layer);
  try {
    await page.evaluate(renderRailCanvasOverlayInBrowser, {
      dto,
      options: { showGlobalRails, showHud: true },
    });
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
    await savePng(screenshotPath, await capturePng(page, budget, undefined, 250), budget);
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

  for (const item of planned) {
    const primaryRule = item.findings[0]?.rule ?? 'finding';
    const shotPath = resolve(cropsDir, `${filePrefix}_${item.id.toLowerCase()}_${primaryRule}.png`);
    const dto = buildOverlayDto(analysis, item.findings, 'px', layer);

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
