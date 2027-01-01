import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { buildCrossViewTypographyObservations } from '../core/advisories/consistency-typography.js';
import { planFindingCrops, type CropPlanOptions, type PlannedFindingCrop } from '../core/crops.js';
import { drawRedlineOnPixelImage, renderFindingCropPngFromImage } from '../core/offscreen-redline.js';
import { normalizeReportLang } from '../core/i18n.js';
import { analyzeAtomsAndOptical } from '../core/pipeline.js';
import { decodePng, encodePng, framePixels } from '../core/png-codec.js';
import { buildOverlayDto } from '../core/rails/overlay-dto.js';
import type { RailGridAnalysis } from '../core/types/analysis.js';
import type { ReportLang } from '../core/types/base.js';
import type { AnalyzerOptions } from '../core/types/config.js';
import type { FindingCropArtifact, LayoutFinding } from '../core/types/l0/finding.js';
import type { ProbeVerdict } from '../core/types/l0/extensions.js';
import type { CaptureSnapshot } from '../core/types/analysis.js';
import type { OpticalOcclusionOverflow } from '../core/types/paint.js';
import type { PageScanResult } from '../core/types/scan.js';
import type { PillOpticalOptions } from '../core/optical/primitives.js';
import type { SpacingRuleOptions } from '../core/rules/spacing/context.js';
import {
  nativeArtifactWriter,
  protectNativeInputs,
  writeNativeReports,
  type OutputPathChecker,
  type ProtectedInput,
} from './report-writer.js';

export { protectNativeInputs, writeNativeReports };
export type { ProtectedInput };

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
  readonly checkOutputPath?: OutputPathChecker;
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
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

function resolveNativeAppKey(snapshot: CaptureSnapshot): string {
  const explicitAppId = snapshot.appId?.trim();
  if (explicitAppId) return explicitAppId;
  const pkg = snapshot.deviceInfo?.packageName?.trim();
  if (pkg) return pkg;
  const bundleId = snapshot.deviceInfo?.bundleId?.trim();
  if (bundleId) return bundleId;
  const appName = snapshot.deviceInfo?.appName?.trim();
  if (appName) return appName;
  const macosWin = (
    snapshot as CaptureSnapshot & {
      readonly macos?: {
        readonly window?: { readonly bundleId?: string | null; readonly appName?: string | null };
      };
    }
  ).macos?.window;
  const macId = macosWin?.bundleId?.trim() || macosWin?.appName?.trim();
  if (macId) return macId;
  const devId = snapshot.deviceInfo?.id?.trim();
  if (devId) return devId;
  const devName = snapshot.deviceInfo?.name?.trim();
  if (devName) return devName;
  // Never collapse distinct unidentified native dumps into a shared `android://dump` or `ios://dump` bucket.
  return `unidentified:${snapshot.platform}:${snapshot.target}#${randomUUID()}`;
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
  const probeVerdictsOut: ProbeVerdict[] = [];

  let analysis = analyzeAtomsAndOptical({
    atoms: snapshot.atoms,
    viewport: { width: snapshot.viewport.width, height: snapshot.viewport.height },
    platform: snapshot.platform,
    unit: snapshot.unit,
    scaleFactor: snapshot.scaleFactor,
    layer: snapshot.layer,
    pageMeta: snapshot.pageMeta,
    snapshotSafeArea: snapshot.safeArea,
    layoutMargins: snapshot.layoutMargins,
    opticalOcclusions: snapshot.opticalOcclusions,
    opticalOcclusionOverflow: options.opticalOcclusionOverflow ?? snapshot.opticalOcclusionOverflow,
    lang: resolvedLang,
    stats: snapshot.stats,
    decodedScreenshot: decodedImage,
    analyzerOptions: options.analyzerOptions,
    probeVerdictsOut,
    spacingOptions: options.spacingOptions,
    checkPillOptical: options.checkPillOptical ?? true,
    pillOpticalOptions: options.pillOpticalOptions,
    ...(snapshot.typographySamples !== undefined
      ? { typographySamples: snapshot.typographySamples }
      : {}),
    ...(snapshot.typographyTruncated !== undefined
      ? { typographyTruncated: snapshot.typographyTruncated }
      : {}),
    ...(snapshot.unlabeledIconTargets !== undefined
      ? { unlabeledIconTargets: snapshot.unlabeledIconTargets }
      : {}),
    ...(snapshot.unlabeledIconTargetsTruncated !== undefined
      ? { unlabeledIconTargetsTruncated: snapshot.unlabeledIconTargetsTruncated }
      : {}),
  });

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

  const consistencyObservations =
    snapshot.typographySamples && snapshot.typographySamples.length > 0
      ? buildCrossViewTypographyObservations({
          viewId: `${snapshot.platform}:${snapshot.viewport.id}:${snapshot.target}:${snapshot.layer?.id ?? 'base'}`,
          pageKey: snapshot.target,
          surfaceKey: snapshot.layer?.id ?? 'base',
          templateKey: `${snapshot.target}#${snapshot.layer?.id ?? 'base'}`,
          appKey: resolveNativeAppKey(snapshot),
          platform: snapshot.platform,
          unit: snapshot.unit,
          viewportWidth: snapshot.viewport.width,
          layerKind: snapshot.layer?.kind ?? 'base',
          typographySamples: snapshot.typographySamples,
          atoms: snapshot.atoms,
          complete: !snapshot.typographyTruncated,
        })
      : undefined;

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
    ...(probeVerdictsOut.length > 0 ? { probeVerdicts: probeVerdictsOut } : {}),
    ...(consistencyObservations && consistencyObservations.length > 0
      ? { consistencyObservations }
      : {}),
    screenshotPath,
    crops,
    ...(reportWriteErrors.length ? { reportWriteErrors } : {}),
    scannedAt: new Date().toISOString(),
  };
}
