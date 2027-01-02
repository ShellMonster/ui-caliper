import type { ReportLang, ViewportPreset } from '../../../core/types/base.js';
import type { ScanView, ViewProvenance } from '../../../core/types/scan.js';
import { redactSecretsInText, sanitizeRouteUrlForProvenance } from '../../../core/url-sanitize.js';
import {
  protectNativeInputs,
  writeNativeReports,
  writeScanReportFiles,
  type ProtectedInput,
} from '../../../runtime/report-writer.js';
import { errorText } from './budget.js';
import { createEmptyAnalysis } from './measure.js';

export type AsyncOutputPathChecker = Awaited<ReturnType<typeof protectNativeInputs>>;

export interface ProtectedOutputTracker {
  readonly protect?: AsyncOutputPathChecker;
  readonly checkOutputPath?: AsyncOutputPathChecker;
  readonly protectedErrors: string[];
}

export async function createProtectedOutputTracker(
  outDir: string | undefined,
  protectedInputPaths: readonly ProtectedInput[] | undefined,
): Promise<ProtectedOutputTracker> {
  const protectedErrors: string[] = [];
  const protect =
    outDir && protectedInputPaths && protectedInputPaths.length > 0
      ? await protectNativeInputs(protectedInputPaths)
      : undefined;
  const checkOutputPath: AsyncOutputPathChecker | undefined =
    protect &&
    (async (path, file) => {
      try {
        await protect(path, file);
      } catch (err) {
        protectedErrors.push(errorText(err));
        throw err;
      }
    });
  return { protect, checkOutputPath, protectedErrors };
}

export interface PersistedWebReports {
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
}

export async function persistWebScanReports(
  results: readonly ScanView[],
  outDir: string | undefined,
  lang: ReportLang | undefined,
  tracker: ProtectedOutputTracker,
): Promise<PersistedWebReports> {
  if (!outDir || results.length === 0) return {};
  if (tracker.protect) {
    return writeNativeReports(
      results as ScanView[],
      outDir,
      lang,
      tracker.protect,
      tracker.protectedErrors,
    );
  }
  const written = await writeScanReportFiles(results as ScanView[], outDir, { lang });
  return {
    reportJsonPath: written.reportJsonPath,
    reportHtmlPath: written.reportHtmlPath,
    ...(written.errors.length > 0 ? { reportWriteErrors: written.errors } : {}),
  };
}

export function buildFailedScanView(params: {
  readonly url: string;
  readonly currentUrl?: string;
  readonly httpStatus?: number;
  readonly viewport: ViewportPreset;
  readonly phase: ScanView['phase'];
  readonly timings: ScanView['timings'];
  readonly err: unknown;
  readonly failure?: string;
  readonly provenance?: ViewProvenance;
}): ScanView {
  const rawMessage = params.err instanceof Error ? params.err.message : String(params.err);
  const message = redactSecretsInText(rawMessage);
  const safeFailure = params.failure ? redactSecretsInText(params.failure) : undefined;
  return {
    url: sanitizeRouteUrlForProvenance(params.currentUrl ?? params.url),
    title: '',
    platform: 'web',
    unit: 'px',
    viewport: params.viewport,
    phase: params.phase,
    httpStatus: params.httpStatus,
    timings: params.timings,
    analysis: createEmptyAnalysis(params.viewport),
    error: safeFailure && !message.includes(safeFailure) ? `${safeFailure}. ${message}` : message,
    scannedAt: new Date().toISOString(),
    ...(params.provenance ? { provenance: params.provenance } : {}),
  };
}

function provenanceTargetGroupKey(v: ScanView): string {
  const p = v.provenance;
  if (!p) {
    return JSON.stringify([
      v.url,
      v.platform ?? 'web',
      v.viewport.id,
      v.analysis.viewport.width,
      v.analysis.viewport.height,
      v.colorScheme ?? 'no-preference',
    ]);
  }
  const k = p.key;
  return JSON.stringify([
    k.requested || p.urlFingerprint || v.url,
    k.platform,
    k.profile,
    k.width,
    k.height,
    k.scheme,
  ]);
}

/**
 * Canonical whole-plan v2 provenance finalizer shared by `runner.ts` and `cdp-runner.ts`.
 * Isolates `complete` per target observation group (`requested route + viewport + color scheme`)
 * so a failure or truncation on one URL never contaminates healthy sibling URLs, while
 * still propagating within the same target group (multi-fold / multi-layer) and honoring
 * explicit plan-level truncation (`planTruncated`, e.g. `maxObservations`).
 */
export function finalizePlanProvenance(
  results: ScanView[],
  planTruncated = false,
): void {
  if (results.length === 0 || !results.some((v) => v.provenance)) return;
  const incompleteGroups = new Set<string>();
  for (const v of results) {
    if (!v.provenance) continue;
    const incomplete =
      Boolean(v.error) ||
      Boolean(v.layerAttempts?.some((a) => a.status !== 'succeeded')) ||
      Boolean(v.analysis.coverage?.geometry.truncated) ||
      Boolean(v.analysis.coverage?.atoms.truncated) ||
      Boolean(v.analysis.perf.truncation) ||
      v.provenance.complete === false;
    if (incomplete) {
      incompleteGroups.add(provenanceTargetGroupKey(v));
    }
  }
  for (let i = 0; i < results.length; i++) {
    const v = results[i];
    if (!v.provenance) continue;
    const groupIncomplete = planTruncated || incompleteGroups.has(provenanceTargetGroupKey(v));
    results[i] = {
      ...v,
      provenance: {
        ...v.provenance,
        ordinal: i + 1,
        planned: results.length,
        complete: groupIncomplete ? false : v.provenance.complete,
        key: { ...v.provenance.key, ordinal: i + 1 },
      },
    };
  }
}
