import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { planFindingCrops, type CropPlanOptions } from './crops.js';
import { analyzeDomLayoutRules } from './dom-rules.js';
import { normalizeReportLang } from './i18n.js';
import {
  analyzeLayerAnchorRules,
  validatePopoverLayerRuleOptions,
} from './layer-rules.js';
import {
  drawRedlineOnPixelImage,
  renderFindingCropPngFromImage,
} from './offscreen-redline.js';
import {
  analyzePillOpticalAlignment,
  hasVisualOverlapInk,
  type PillOpticalOptions,
} from './pill-optical.js';
import { decodePng, encodePng, type PixelImage } from './png-codec.js';
import {
  analyzeRailGrid,
  buildOverlayDto,
  mergeAdditionalFindings,
  retainCanonicalAtoms,
  validateViewportDimensions,
} from './rails.js';
import { analyzeSpacingAndGeometry, type SpacingRuleOptions } from './spacing-rules.js';
import type {
  AnalyzerOptions,
  CaptureSnapshot,
  CoordUnit,
  FindingCropArtifact,
  LayerMeta,
  LayoutFinding,
  PageDomMeta,
  PageScanResult,
  PerfStats,
  PlatformKind,
  RailGridAnalysis,
  ReportLang,
  VisualAtom,
} from './types.js';

export interface SnapshotAnalyzeOptions {
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  /** Run pixel-verified optical text/icon/field centering checks when rawScreenshotPng is present. Default: true */
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  readonly lang?: ReportLang;
  readonly outDir?: string;
  readonly filePrefix?: string;
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
}

export interface CoreAtomAnalysisInput {
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  readonly lang?: ReportLang;
  readonly stats?: Partial<PerfStats>;
  readonly decodedScreenshot?: PixelImage;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
}

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android snapshot pipeline so rail + spacing + optical rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis {
  validateViewportDimensions(input.viewport);
  const platform: PlatformKind = input.platform ?? 'web';
  const unit = input.unit ?? (platform === 'ios' ? 'pt' : platform === 'android' ? 'dp' : 'px');
  const lang: ReportLang = normalizeReportLang(input.lang ?? input.analyzerOptions?.lang);
  const scaleFactor = input.scaleFactor ?? 1;
  if (typeof scaleFactor !== 'number' || !Number.isFinite(scaleFactor) || scaleFactor <= 0 || scaleFactor > 10) {
    throw new RangeError(`scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`);
  }

  const rawAnalysis = analyzeRailGrid(input.atoms, input.viewport, {
    ...input.analyzerOptions,
    lang,
  });
  const retainedAtoms = retainCanonicalAtoms(
    input.atoms,
    input.analyzerOptions?.maxAtoms ?? 1200,
  );
  let totalAnalysisMs = rawAnalysis.perf.analysisTimeMs;
  const resolvedWatermarksIsolated =
    input.pageMeta?.watermarksIsolated ?? input.stats?.watermarksIsolated;
  let analysis: RailGridAnalysis = {
    ...rawAnalysis,
    perf: {
      ...rawAnalysis.perf,
      ...input.stats,
      atomsExtracted: rawAnalysis.perf.atomsExtracted,
      xRailCount: rawAnalysis.perf.xRailCount,
      yRailCount: rawAnalysis.perf.yRailCount,
      analysisTimeMs: totalAnalysisMs,
      ...(resolvedWatermarksIsolated !== undefined
        ? { watermarksIsolated: resolvedWatermarksIsolated }
        : {}),
    },
  };

  if (input.analyzerOptions?.enableSpacingRules ?? true) {
    const spacingRes = analyzeSpacingAndGeometry(retainedAtoms, input.viewport, {
      platform,
      unit,
      lang,
      layerKind: input.layer?.kind,
      hasDockedSidebar: input.pageMeta?.hasDockedSidebar,
      maxAtoms: input.analyzerOptions?.maxAtoms,
      gridStepPx: input.analyzerOptions?.gridStepPx,
      minTouchTargetPx: input.analyzerOptions?.minTouchTargetPx,
      safeAreaInsets: input.analyzerOptions?.safeAreaInsets,
      ...input.spacingOptions,
    });
    totalAnalysisMs = Math.round((totalAnalysisMs + spacingRes.analysisTimeMs) * 100) / 100;
    if (spacingRes.truncation) {
      analysis = {
        ...analysis,
        perf: {
          ...analysis.perf,
          truncation: {
            ...analysis.perf.truncation,
            ...spacingRes.truncation,
          },
        },
      };
    }
    if (spacingRes.findings.length > 0) {
      // Pixel-perfect narrow-phase confirmation for heading/text overlaps when a screenshot is available:
      // suppresses empty transparent bounding-box overlaps where zero visible ink collides in the intersection ROI.
      const filteredSpacing = input.decodedScreenshot
        ? spacingRes.findings.filter((f) => {
            if (
              f.rule === 'element-overlap' &&
              f.spacingMetrics?.highlightRect &&
              (f.subject.kind === 'heading' || f.anchor.kind === 'heading')
            ) {
              return hasVisualOverlapInk(
                input.decodedScreenshot!,
                scaleFactor,
                f.spacingMetrics.highlightRect,
              );
            }
            return true;
          })
        : spacingRes.findings;
      if (filteredSpacing.length > 0) {
        analysis = mergeAdditionalFindings(analysis, filteredSpacing);
      }
    }

    const domRes = analyzeDomLayoutRules(retainedAtoms, input.viewport, input.pageMeta, {
      unit,
      lang,
    });
    totalAnalysisMs = Math.round((totalAnalysisMs + domRes.analysisTimeMs) * 100) / 100;
    if (domRes.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, domRes.findings);
    }

    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        analysisTimeMs: totalAnalysisMs,
        gridCandidates: spacingRes.gridCandidates,
        gridItemsChecked: spacingRes.gridItemsChecked,
      },
    };
  }

  if ((input.checkPillOptical ?? true) && input.decodedScreenshot) {
    const optical = analyzePillOpticalAlignment(
      retainedAtoms,
      input.decodedScreenshot,
      scaleFactor,
      unit,
      { lang, ...input.pillOpticalOptions },
    );
    if (optical.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, optical.findings);
    }
  }

  validatePopoverLayerRuleOptions(input.analyzerOptions?.popoverRules);
  if (input.layer) {
    const layerRes = analyzeLayerAnchorRules(
      input.layer,
      input.viewport,
      unit,
      input.analyzerOptions?.popoverRules,
      lang,
    );
    totalAnalysisMs = Math.round((totalAnalysisMs + layerRes.analysisTimeMs) * 100) / 100;
    if (layerRes.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, layerRes.findings);
    }
    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        analysisTimeMs: totalAnalysisMs,
      },
    };
  }

  return analysis;
}

function sanitizeFileSlug(raw: string): string {
  return (
    raw
      .replace(/^https?:\/\//, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'capture'
  );
}

function attachCropPathsToAnalysis(
  analysis: RailGridAnalysis,
  findingToCropPath: Map<string, string>,
): RailGridAnalysis {
  if (findingToCropPath.size === 0) return analysis;
  const enrichedFindings: LayoutFinding[] = analysis.findings.map((f) => {
    const cropPath = findingToCropPath.get(f.id);
    return cropPath ? { ...f, cropScreenshotPath: cropPath } : f;
  });
  return { ...analysis, findings: enrichedFindings };
}

/**
 * Platform-agnostic core layout analysis pipeline.
 *
 * Accepts a `CaptureSnapshot` produced by ANY adapter (Playwright Web, Android UIAutomator,
 * iOS WDA/IDB, or offline tree+screenshot dumps), runs:
 *   1. Sparse 2D Pixel-Rail geometric analysis + optical pill text centering (`analyzeAtomsAndOptical`)
 *   2. Offscreen Node PNG redline rendering + zoomed local finding crops (`offscreen-redline`)
 */
export async function analyzeCaptureSnapshot(
  snapshot: CaptureSnapshot,
  options: SnapshotAnalyzeOptions = {},
): Promise<PageScanResult> {
  let decodedImage: PixelImage | undefined;
  if (snapshot.rawScreenshotPng) {
    decodedImage = decodePng(snapshot.rawScreenshotPng);
  }

  let analysis = analyzeAtomsAndOptical({
    atoms: snapshot.atoms,
    viewport: { width: snapshot.viewport.width, height: snapshot.viewport.height },
    platform: snapshot.platform,
    unit: snapshot.unit,
    scaleFactor: snapshot.scaleFactor,
    layer: snapshot.layer,
    pageMeta: snapshot.pageMeta,
    lang: options.lang ?? options.analyzerOptions?.lang,
    stats: snapshot.stats,
    decodedScreenshot: decodedImage,
    analyzerOptions: options.analyzerOptions,
    spacingOptions: options.spacingOptions,
    checkPillOptical: options.checkPillOptical ?? true,
    pillOpticalOptions: options.pillOpticalOptions,
  });

  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const layerSuffix = snapshot.layer ? `_${sanitizeFileSlug(snapshot.layer.id)}` : '';
  const prefix =
    options.filePrefix ??
    `${snapshot.platform}_${snapshot.viewport.id}_${sanitizeFileSlug(snapshot.target)}${layerSuffix}`;

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;

  if (outDir && decodedImage && captureMode !== 'never') {
    const shotsDir = resolve(outDir, 'screenshots');
    const shouldShoot =
      captureMode === 'always' ||
      (captureMode === 'on-finding' && analysis.findings.length > 0);

    if (shouldShoot) {
      await mkdir(shotsDir, { recursive: true });
      screenshotPath = resolve(shotsDir, `${prefix}.png`);
      const fullDto = buildOverlayDto(analysis, undefined, snapshot.unit, snapshot.layer);
      const painted = drawRedlineOnPixelImage(decodedImage, fullDto, {
        scaleFactor: snapshot.scaleFactor,
        showGlobalRails: options.showGlobalRails ?? true,
        showHud: true,
      });
      await writeFile(screenshotPath, encodePng(painted));
    }

    if (captureCropsEnabled && analysis.findings.length > 0) {
      const planned = planFindingCrops(analysis.findings, analysis.viewport, options.cropOptions);
      if (planned.length > 0) {
        const cropsDir = resolve(shotsDir, 'crops');
        await mkdir(cropsDir, { recursive: true });
        const builtCrops: FindingCropArtifact[] = [];
        const findingToCropPath = new Map<string, string>();

        for (const item of planned) {
          const primaryRule = item.findings[0]?.rule ?? 'finding';
          const shotPath = resolve(
            cropsDir,
            `${prefix}_${item.id.toLowerCase()}_${primaryRule}.png`,
          );
          const cropDto = buildOverlayDto(analysis, item.findings, snapshot.unit, snapshot.layer);
          const pngBuf = renderFindingCropPngFromImage(
            decodedImage,
            cropDto,
            item.clip,
            snapshot.scaleFactor,
          );
          await writeFile(shotPath, pngBuf);

          const findingIds = item.findings.map((f) => f.id);
          for (const fid of findingIds) {
            findingToCropPath.set(fid, shotPath);
          }

          builtCrops.push({
            id: item.id,
            findingIds,
            rules: Array.from(new Set(item.findings.map((f) => f.rule))),
            severity: item.severity,
            clip: item.clip,
            screenshotPath: shotPath,
            summary: item.findings.map((f) => f.message).join('；'),
          });
        }

        crops = builtCrops;
        analysis = attachCropPathsToAnalysis(analysis, findingToCropPath);
      }
    }
  }

  return {
    url: snapshot.target,
    title: snapshot.title,
    platform: snapshot.platform,
    unit: snapshot.unit,
    scaleFactor: snapshot.scaleFactor,
    deviceInfo: snapshot.deviceInfo,
    layer: snapshot.layer,
    viewport: snapshot.viewport,
    analysis,
    screenshotPath,
    crops,
    scannedAt: new Date().toISOString(),
  };
}
