import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { writeScanReportFiles } from '../report/html-report.js';
import { planFindingCrops, type CropPlanOptions, type PlannedFindingCrop } from '../core/crops.js';
import { drawRedlineOnPixelImage, renderFindingCropPngFromImage } from '../core/offscreen-redline.js';
import { normalizeReportLang } from '../core/i18n.js';
import { analyzeAtomsAndOptical } from '../core/pipeline.js';
import { decodePng, encodePng, framePixels } from '../core/png-codec.js';
import { buildOverlayDto } from '../core/rails.js';
import type {
  AnalyzerOptions,
  CaptureSnapshot,
  FindingCropArtifact,
  LayoutFinding,
  OpticalOcclusionOverflow,
  PageScanResult,
  ReportLang,
  RailGridAnalysis,
} from '../core/types.js';
import type { PillOpticalOptions } from '../core/pill-optical.js';
import type { SpacingRuleOptions } from '../core/spacing-rules.js';

export interface SnapshotAnalyzeOptions {
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  /** Run pixel-verified optical text/icon/field centering checks when rawScreenshotPng is present. Default: true */
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  /** Conservative per-layer fallback signal when native adapter occlusion masks exceed the hard cap. */
  readonly opticalOcclusionOverflow?: OpticalOcclusionOverflow;
  readonly lang?: ReportLang;
  readonly outDir?: string;
  readonly filePrefix?: string;
  /** Shared by all layers so an output cannot replace a later frame's input. */
  readonly checkOutputPath?: (path: string) => Promise<void>;
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
}

/** Index all explicit inputs before the first write. stat follows symlinks and
 * device + inode also covers hard links and aliases on case-insensitive volumes. */
export async function protectNativeInputs(paths: readonly (string | undefined)[]) {
  const inputs = new Map<string, string>();
  const identity = async (path: string) => {
    const { dev, ino } = await stat(path, { bigint: true });
    return `${dev}:${ino}`;
  };
  for (const path of paths) {
    if (path) inputs.set(await identity(resolve(path)), path);
  }
  return async (target: string) => {
    if (!inputs.size) return;
    let key: string;
    try {
      key = await identity(target);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return;
      throw err;
    }
    const input = inputs.get(key);
    if (input) throw new Error(`Output ${target} conflicts with scan input ${input}`);
  };
}

export async function writeNativeReports(
  results: readonly PageScanResult[],
  outDir: string | undefined,
  lang: ReportLang | undefined,
  checkOutputPath: SnapshotAnalyzeOptions['checkOutputPath'],
  artifactErrors: readonly string[],
) {
  if (!outDir) return {};
  try {
    await checkOutputPath?.(resolve(outDir, 'report.json'));
    await checkOutputPath?.(resolve(outDir, 'report.html'));
  } catch (err) {
    return { reportWriteErrors: [...artifactErrors, err instanceof Error ? err.message : String(err)] };
  }
  const { reportJsonPath, reportHtmlPath, errors } = await writeScanReportFiles(results, outDir, { lang });
  const reportWriteErrors = [...artifactErrors, ...errors];
  return { reportJsonPath, reportHtmlPath, reportWriteErrors: reportWriteErrors.length ? reportWriteErrors : undefined };
}

export function sanitizeArtifactSlug(raw: string): string {
  return (
    raw
      .replace(/^https?:\/\//, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'capture'
  );
}

export function buildCropArtifact(
  item: PlannedFindingCrop,
  screenshotPath: string,
  lang: ReportLang = 'zh',
): FindingCropArtifact {
  const delimiter = lang === 'en' ? '; ' : '；';
  return {
    id: item.id,
    findingIds: item.findings.map((finding) => finding.id),
    rules: Array.from(new Set(item.findings.map((finding) => finding.rule))),
    severity: item.severity,
    clip: item.clip,
    screenshotPath,
    summary: item.findings.map((finding) => finding.message).join(delimiter),
  };
}

export function attachCropPathsToAnalysis(
  analysis: RailGridAnalysis,
  findingToCropPath: Map<string, string>,
): RailGridAnalysis {
  if (findingToCropPath.size === 0) return analysis;
  const enrichedFindings: LayoutFinding[] = analysis.findings.map((finding) => {
    const cropPath = findingToCropPath.get(finding.id);
    return cropPath ? { ...finding, cropScreenshotPath: cropPath } : finding;
  });
  return { ...analysis, findings: enrichedFindings };
}

/** Project measured edge provenance onto both coverage and the associated rulers.
 * Explicit overrides and inferred defaults are already resolved by the core. */
function applyMeasuredEdgeSources(
  analysis: RailGridAnalysis,
  sources: NonNullable<CaptureSnapshot['safeArea']>['edgeSources'],
): RailGridAnalysis {
  if (!sources || !analysis.coverage) return analysis;
  const safeArea = { ...analysis.coverage.safeArea };
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    const source = sources[edge];
    const current = safeArea[edge];
    if (source !== 'window-insets' && source !== 'accessibility-tree') continue;
    if (current?.source === 'window-insets' || current?.source === 'accessibility-tree') {
      safeArea[edge] = { ...current, source };
    }
  }
  const findings = analysis.findings.map(finding => {
    const metrics = finding.spacingMetrics;
    const edge = metrics?.direction;
    if (metrics?.kind !== 'safe-area' || !edge || edge === 'horizontal' || edge === 'vertical') return finding;
    const source = safeArea[edge]?.source;
    if (!source || source === metrics.evidenceSource) return finding;
    return { ...finding, spacingMetrics: { ...metrics, evidenceSource: source } };
  });
  return { ...analysis, findings, coverage: { ...analysis.coverage, safeArea } };
}

/**
 * Node runtime orchestration for a normalized native or offline capture snapshot.
 *
 * Core analysis receives decoded pixel data and returns analysis data. This module owns
 * PNG decoding, offscreen artifact rendering, directory creation, and artifact writes.
 */
export async function analyzeCaptureSnapshot(
  snapshot: CaptureSnapshot,
  options: SnapshotAnalyzeOptions = {},
): Promise<PageScanResult & { readonly reportWriteErrors?: readonly string[] }> {
  const png = snapshot.rawScreenshotPng;
  const decodedImage = png ? framePixels(options)?.get(png) ?? decodePng(png) : undefined;
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);

  let analysis = analyzeAtomsAndOptical({
    atoms: snapshot.atoms,
    viewport: { width: snapshot.viewport.width, height: snapshot.viewport.height },
    platform: snapshot.platform,
    unit: snapshot.unit,
    scaleFactor: snapshot.scaleFactor,
    layer: snapshot.layer,
    pageMeta: snapshot.pageMeta,
    snapshotSafeArea: snapshot.safeArea,
    opticalOcclusions: snapshot.opticalOcclusions,
    opticalOcclusionOverflow: options.opticalOcclusionOverflow,
    lang: resolvedLang,
    stats: snapshot.stats,
    decodedScreenshot: decodedImage,
    analyzerOptions: options.analyzerOptions,
    spacingOptions: options.spacingOptions,
    checkPillOptical: options.checkPillOptical ?? true,
    pillOpticalOptions: options.pillOpticalOptions,
  });

  // Match the core's option spread, including an explicit undefined override.
  const effective = { snapshotSafeArea: snapshot.safeArea, ...options.spacingOptions };
  analysis = applyMeasuredEdgeSources(analysis, effective.snapshotSafeArea?.edgeSources);

  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const layerSuffix = snapshot.layer ? `_${sanitizeArtifactSlug(snapshot.layer.id)}` : '';
  const prefix =
    options.filePrefix ??
    `${snapshot.platform}_${snapshot.viewport.id}_${sanitizeArtifactSlug(snapshot.target)}${layerSuffix}`;

  const reportWriteErrors: string[] = [];
  async function savePng(target: string, render: () => Buffer): Promise<boolean> {
    try {
      await options.checkOutputPath?.(target);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, render());
      return true;
    } catch (err) {
      reportWriteErrors.push(`write ${target}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;

  if (outDir && decodedImage && captureMode !== 'never') {
    const shotsDir = resolve(outDir, 'screenshots');
    const shouldShoot =
      captureMode === 'always' ||
      (captureMode === 'on-finding' && analysis.findings.length > 0);

    if (shouldShoot) {
      const target = resolve(shotsDir, `${prefix}.png`);
      const saved = await savePng(target, () => {
        const dto = buildOverlayDto(analysis, undefined, snapshot.unit, snapshot.layer);
        return encodePng(drawRedlineOnPixelImage(decodedImage, dto, {
          scaleFactor: snapshot.scaleFactor,
          showGlobalRails: options.showGlobalRails ?? true,
          showHud: true,
        }));
      });
      if (saved) screenshotPath = target;
    }

    if (captureCropsEnabled && analysis.findings.length > 0) {
      const planned = planFindingCrops(analysis.findings, analysis.viewport, options.cropOptions);
      if (planned.length > 0) {
        const cropsDir = resolve(shotsDir, 'crops');
        const builtCrops: FindingCropArtifact[] = [];
        const findingToCropPath = new Map<string, string>();

        for (const item of planned) {
          const primaryRule = item.findings[0]?.rule ?? 'finding';
          const shotPath = resolve(
            cropsDir,
            `${prefix}_${item.id.toLowerCase()}_${primaryRule}.png`,
          );
          const saved = await savePng(shotPath, () => {
            const dto = buildOverlayDto(analysis, item.findings, snapshot.unit, snapshot.layer);
            return renderFindingCropPngFromImage(decodedImage, dto, item.clip, snapshot.scaleFactor);
          });
          if (!saved) continue;

          const artifact = buildCropArtifact(item, shotPath, resolvedLang);
          for (const findingId of artifact.findingIds) {
            findingToCropPath.set(findingId, shotPath);
          }

          builtCrops.push(artifact);
        }

        if (builtCrops.length) crops = builtCrops;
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
    ...(reportWriteErrors.length ? { reportWriteErrors } : {}),
    scannedAt: new Date().toISOString(),
  };
}
