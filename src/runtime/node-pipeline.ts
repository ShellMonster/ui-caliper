import { constants, type BigIntStats } from 'node:fs';
import { mkdir, open, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { summarizeViewCoverage } from '../report/coverage-summary.js';
import { toReportFinding } from '../report/finding-evidence.js';
import { buildHtmlReport } from '../report/html-report.js';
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
  readonly checkOutputPath?: (path: string, file: BigIntStats) => void | Promise<void>;
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
}

function identity({ dev, ino }: BigIntStats): string {
  return `${dev}:${ino}`;
}

/** Index every explicit input before writing, including later frames and aliases. */
export async function protectNativeInputs(paths: readonly (string | undefined)[]) {
  const inputs = new Map<string, string>();
  for (const path of paths) {
    if (path) inputs.set(identity(await stat(resolve(path), { bigint: true })), path);
  }
  return (target: string, file: BigIntStats) => {
    const input = inputs.get(identity(file));
    if (input) throw new Error(`Output ${target} conflicts with scan input ${input}`);
  };
}

async function writeNativeFile(
  target: string,
  data: Buffer | string,
  checkOutputPath: SnapshotAnalyzeOptions['checkOutputPath'],
): Promise<void> {
  // Never truncate by pathname. Pin the file first, even if it appeared during rendering.
  let file: FileHandle;
  let existing = false;
  try {
    file = await open(target, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    file = await open(target, constants.O_WRONLY | constants.O_NONBLOCK);
    existing = true;
  }
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) throw new Error(`Output ${target} is not a regular file`);
    await checkOutputPath?.(target, info);
    if (existing) await file.truncate(0);
    await writeFile(file, data);
    // A renamed descriptor is safe to write, but its old path is no longer our artifact.
    if (identity(await stat(target, { bigint: true })) !== identity(info)) {
      throw new Error(`Output ${target} changed during write`);
    }
  } finally {
    await file.close();
  }
}

function nativeArtifactWriter(
  checkOutputPath: SnapshotAnalyzeOptions['checkOutputPath'],
  errors: string[],
) {
  return async (target: string, render: () => Buffer | string): Promise<string | undefined> => {
    try {
      await mkdir(dirname(target), { recursive: true });
      await writeNativeFile(target, render(), checkOutputPath);
      return target;
    } catch (err) {
      errors.push(`write ${target}: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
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
  const reportWriteErrors = [...artifactErrors];
  const saveReport = nativeArtifactWriter(checkOutputPath, reportWriteErrors);
  const reportJsonPath = await saveReport(resolve(outDir, 'report.json'), () => {
    const report = results.map(view => ({
      ...view,
      analysis: {
        ...view.analysis,
        findings: view.analysis.findings.map(f => toReportFinding(f, view)),
      },
      coverageSummary: summarizeViewCoverage(view, lang),
    }));
    return `${JSON.stringify(report, null, 2)}\n`;
  });
  const reportHtmlPath = await saveReport(resolve(outDir, 'report.html'), () => buildHtmlReport(results, { lang }));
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
  const savePng = nativeArtifactWriter(options.checkOutputPath, reportWriteErrors);

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;

  if (outDir && decodedImage && captureMode !== 'never') {
    const shotsDir = resolve(outDir, 'screenshots');
    const shouldShoot =
      captureMode === 'always' ||
      (captureMode === 'on-finding' && analysis.findings.length > 0);

    if (shouldShoot) {
      const target = resolve(shotsDir, `${prefix}.png`);
      screenshotPath = await savePng(target, () => {
        const dto = buildOverlayDto(analysis, undefined, snapshot.unit, snapshot.layer);
        return encodePng(drawRedlineOnPixelImage(decodedImage, dto, {
          scaleFactor: snapshot.scaleFactor,
          showGlobalRails: options.showGlobalRails ?? true,
          showHud: true,
        }));
      });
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
