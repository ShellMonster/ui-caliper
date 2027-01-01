import { scanUrls, type ScanTargetOptions } from '../../../adapters/web/browser.js';
import type { ScanView } from '../../../core/types/scan.js';
import {
  compareCrossStateViews,
  type CrossStateViewDiffResult,
} from '../../../report/dynamic/cross-state-diff.js';
import {
  diffExtendedScanViews,
  paginateDiffChanges,
  type PaginatedDiffResult,
} from '../../../report/dynamic/diff.js';
import { withInvalidParams, type McpStandardsParams } from '../protocol.js';
import { buildMcpWebScanUrlsRequest } from '../tools/scan.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
  type ReadBeforeReportOptions,
} from './read.js';
import { parseMcpDiffParams } from './schema.js';

export interface DiffScanRunnerResult {
  readonly results: readonly ScanView[];
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
}

export type DiffWebScanRunner = (options: ScanTargetOptions) => Promise<DiffScanRunnerResult>;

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
  if (params.mode === 'cross-state') {
    let afterViews: readonly ScanView[];
    let afterReportJsonPath: string | undefined;
    let afterReportHtmlPath: string | undefined;
    let writeErrors: readonly string[] = [];

    if (params.afterReportJsonPath) {
      const afterFile = withInvalidParams(() =>
        readBeforeReportFile(params.afterReportJsonPath!, deps.readOptions),
      );
      afterViews = afterFile.views;
      afterReportJsonPath = afterFile.realPath;
    } else {
      withInvalidParams(() =>
        assertOutputDoesNotOverwriteBaseline(params.scan!.outDir, baseline, {
          allowedRootDir: deps.readOptions?.allowedRootDir,
        }),
      );
      const mergedStandards: McpStandardsParams = {
        ...(deps.standards ?? {}),
        ...params.standards,
      };
      const runner: DiffWebScanRunner = deps.runWebScan ?? ((opts) => scanUrls(opts));
      const fresh = await runner(
        buildMcpWebScanUrlsRequest(params.urls!, params.scan!, mergedStandards, {
          protectedInputPaths: [
            {
              path: baseline.originalPath,
              canonicalPath: baseline.realPath,
              dev: baseline.dev,
              ino: baseline.ino,
            },
          ],
          lang: params.lang ?? params.scan!.lang,
        }),
      );
      afterViews = fresh.results;
      afterReportJsonPath = fresh.reportJsonPath;
      afterReportHtmlPath = fresh.reportHtmlPath;
      writeErrors = fresh.reportWriteErrors ?? [];
    }

    const crossState: CrossStateViewDiffResult = compareCrossStateViews(
      baseline.views,
      afterViews,
      {
        lang: params.lang ?? params.scan?.lang,
        scenario: params.scenario,
        direction: params.direction,
        keyboardBefore: params.keyboardBefore,
        keyboardAfter: params.keyboardAfter,
        anchors: params.anchors,
        landmarkKeys: params.landmarkKeys,
      },
    );

    const payload = {
      ...crossState,
      reportPaths: {
        beforeReportJsonPath: baseline.realPath,
        ...(afterReportJsonPath ? { afterReportJsonPath } : {}),
        ...(afterReportHtmlPath ? { afterReportHtmlPath } : {}),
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

  withInvalidParams(() =>
    assertOutputDoesNotOverwriteBaseline(params.scan!.outDir, baseline, {
      allowedRootDir: deps.readOptions?.allowedRootDir,
    }),
  );

  const mergedStandards: McpStandardsParams = {
    ...(deps.standards ?? {}),
    ...params.standards,
  };
  const runner: DiffWebScanRunner = deps.runWebScan ?? ((opts) => scanUrls(opts));
  const fresh = await runner(
    buildMcpWebScanUrlsRequest(params.urls!, params.scan!, mergedStandards, {
      protectedInputPaths: [
        {
          path: baseline.originalPath,
          canonicalPath: baseline.realPath,
          dev: baseline.dev,
          ino: baseline.ino,
        },
      ],
      lang: params.lang ?? params.scan!.lang,
    }),
  );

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
