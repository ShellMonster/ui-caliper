import { scanUrls, type ExtendedScanRequest, type ScanTargetOptions } from '../../../adapters/web/browser.js';
import {
  diffExtendedScanViews,
  paginateDiffChanges,
  type DiffableScanView,
  type PaginatedDiffResult,
} from '../../../report/dynamic/diff.js';
import { buildAnalyzerOptionsFromInput } from '../../request-schema.js';
import { withInvalidParams, type McpStandardsParams } from '../protocol.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
  type ReadBeforeReportOptions,
} from './read.js';
import { parseMcpDiffParams } from './schema.js';

export interface DiffScanRunnerResult {
  readonly results: readonly DiffableScanView[];
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
}

export type DiffWebScanRunner = (options: ExtendedScanRequest) => Promise<DiffScanRunnerResult>;

export interface HandleDiffDependencies {
  readonly runWebScan?: DiffWebScanRunner;
  readonly readOptions?: ReadBeforeReportOptions;
  readonly standards?: McpStandardsParams;
}

export interface McpDiffPayload extends PaginatedDiffResult {
  readonly reportPaths: Readonly<{
    readonly beforeReportJsonPath: string;
    readonly afterReportJsonPath?: string;
    readonly afterReportHtmlPath?: string;
  }>;
  readonly reportWriteErrors?: readonly string[];
}

/**
 * MCP `layout_probe_diff` tool handler leaf.
 *
 * Security & correctness invariants:
 * - Strictly validates `{ beforeReportJsonPath, scan, maxChanges?, changeOffset?, statusFilter?, lang? }`.
 * - Reads `beforeReportJsonPath` via pinned non-blocking regular-file fd confined to authorized root
 *   (<= 32 MiB, no symlink/FIFO/summary-only/malformed-finding payloads).
 * - Protects `beforeReportJsonPath` both before launching the scan AND via `protectedInputPaths`
 *   during report writing so symlinked/aliased outputs can never overwrite the baseline.
 * - Forwards `scan.guidelines` and `scan.layoutSpec` into `analyzerOptions`.
 * - Never auto-navigates URLs from the before-report; runs fresh scan ONLY from explicit safe `scan` args.
 * - Never accepts a caller boolean to bypass comparability verification.
 * - Always runs full strict diff before filtering and paginating changes.
 */
export async function handleDiff(
  id: unknown,
  rawArgs: unknown,
  deps: HandleDiffDependencies = {},
): Promise<Record<string, unknown>> {
  const params = withInvalidParams(() => parseMcpDiffParams(rawArgs));
  const baseline = withInvalidParams(() =>
    readBeforeReportFile(params.beforeReportJsonPath, deps.readOptions),
  );
  withInvalidParams(() =>
    assertOutputDoesNotOverwriteBaseline(params.scan.outDir, baseline, {
      allowedRootDir: deps.readOptions?.allowedRootDir,
    }),
  );

  const mergedStandards: McpStandardsParams = {
    ...(deps.standards ?? {}),
    ...params.standards,
  };
  const baseAnalyzerOptions = buildAnalyzerOptionsFromInput(params.scan, { includeMobile: false });
  const analyzerOptions =
    baseAnalyzerOptions || mergedStandards.guidelines !== undefined || mergedStandards.layoutSpec !== undefined
      ? {
          ...(baseAnalyzerOptions ?? {}),
          ...(mergedStandards.guidelines !== undefined
            ? { guidelines: mergedStandards.guidelines }
            : {}),
          ...(mergedStandards.layoutSpec !== undefined
            ? { layoutSpec: mergedStandards.layoutSpec }
            : {}),
        }
      : undefined;

  const runner: DiffWebScanRunner =
    deps.runWebScan ?? ((opts) => scanUrls(opts as ScanTargetOptions));
  const fresh = await runner({
    urls: [...params.urls],
    viewports: params.scan.viewports,
    outDir: params.scan.outDir,
    protectedInputPaths: [
      {
        path: baseline.originalPath,
        canonicalPath: baseline.realPath,
        dev: baseline.dev,
        ino: baseline.ino,
      },
    ],
    captureScreenshots: params.scan.outDir ? params.scan.screenshots : 'never',
    captureCrops: Boolean(params.scan.outDir) && params.scan.captureCrops,
    analyzerOptions,
    lang: params.lang ?? params.scan.lang,
    checkPillOptical: params.scan.checkPillOptical,
    ...(params.scan.extendedChecks !== undefined ? { extendedChecks: params.scan.extendedChecks } : {}),
    ...(params.scan.coverageMode !== undefined ? { coverageMode: params.scan.coverageMode } : {}),
    ...(params.scan.folds !== undefined ? { folds: params.scan.folds } : {}),
    ...(params.scan.fullPage !== undefined ? { fullPage: params.scan.fullPage } : {}),
    ...(params.scan.colorScheme !== undefined ? { colorScheme: params.scan.colorScheme } : {}),
    ...(params.scan.maxObservations !== undefined
      ? { maxObservations: params.scan.maxObservations }
      : {}),
    ...(params.scan.budgetMs !== undefined ? { budgetMs: params.scan.budgetMs } : {}),
    ...(params.scan.opticalV2 !== undefined ? { opticalV2: params.scan.opticalV2 } : {}),
    ...(params.scan.focusProbe !== undefined ? { focusProbe: params.scan.focusProbe } : {}),
    ...(params.scan.responsiveSweep !== undefined
      ? { responsiveSweep: params.scan.responsiveSweep }
      : {}),
    ...(params.scan.rootCause !== undefined ? { rootCause: params.scan.rootCause } : {}),
    exploreLayers: params.scan.exploreLayers,
    maxLayersPerPage: params.scan.maxLayersPerPage,
    readySelector: params.scan.readySelector,
    waitForFonts: params.scan.waitForFonts,
    allowHttpErrorStatus: params.scan.allowHttpErrorStatus,
    sharedSession: params.scan.sharedSession,
    mobileEmulation: params.scan.mobileEmulation,
    concurrency: params.scan.concurrency,
    waitAfterLoadMs: params.scan.waitAfterLoadMs,
    timeoutMs: params.scan.timeoutMs,
  });

  const fullDiff = diffExtendedScanViews(baseline.views, fresh.results);
  const paginated = paginateDiffChanges(fullDiff, {
    maxChanges: params.maxChanges,
    changeOffset: params.changeOffset,
    statusFilter: params.statusFilter,
  });

  const writeErrors = fresh.reportWriteErrors ?? [];
  const payload: McpDiffPayload = {
    comparable: paginated.comparable,
    reasons: paginated.reasons,
    summary: paginated.summary,
    changes: paginated.changes,
    truncated: paginated.truncated,
    ...(paginated.nextChangeOffset !== undefined
      ? { nextChangeOffset: paginated.nextChangeOffset }
      : {}),
    reportPaths: {
      beforeReportJsonPath: baseline.realPath,
      ...(fresh.reportJsonPath ? { afterReportJsonPath: fresh.reportJsonPath } : {}),
      ...(fresh.reportHtmlPath ? { afterReportHtmlPath: fresh.reportHtmlPath } : {}),
    },
    ...(writeErrors.length > 0 ? { reportWriteErrors: writeErrors } : {}),
  };

  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      isError: writeErrors.length > 0,
    },
  };
}
