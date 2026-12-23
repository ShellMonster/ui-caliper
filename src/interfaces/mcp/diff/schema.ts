import { validateGuidelineProfile } from '../../../core/guidelines.js';
import { parseInputSpec } from '../../../core/tokens/v2/validate.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { GuidelineProfile } from '../../../core/types/l1/guideline.js';
import {
  VALID_DIFF_STATUSES,
  type DiffChangeStatus,
} from '../../../report/dynamic/diff.js';
import {
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseBoundedNumber,
  parseLanguage,
  parseScanRequest,
  type ParsedScanRequest,
} from '../../request-schema.js';
import {
  isRecord,
  McpInvalidParamsError,
  optionalMcpString,
  requireRecord,
  withInvalidParams,
  type McpStandardsParams,
} from '../protocol.js';
import { MCP_TOOLS } from '../schemas.js';

export const DEFAULT_MAX_DIFF_CHANGES = 200;
export const MIN_DIFF_CHANGES = 1;
export const MAX_DIFF_CHANGES = 10_000;

/**
 * Safe Web scan parameter allowlist derived directly from `layout_probe_scan`,
 * explicitly excluding pagination fields and dangerous/privileged parameters
 * (`cdpUrl`, `storageState`, `consentMode`, scripts, executable paths, `sameConfiguration`).
 */
const WEB_SCAN_TOOL_SCHEMA = MCP_TOOLS.find((t) => t.name === 'layout_probe_scan')!;
const EXCLUDED_INNER_SCAN_KEYS = new Set<string>(['maxFindings', 'findingOffset']);

const SAFE_WEB_SCAN_PROPERTIES: Record<string, unknown> = Object.fromEntries(
  Object.entries(WEB_SCAN_TOOL_SCHEMA.inputSchema.properties).filter(
    ([key]) => !EXCLUDED_INNER_SCAN_KEYS.has(key),
  ),
);

export const SAFE_WEB_SCAN_ALLOWED_KEYS: ReadonlySet<string> = new Set(
  Object.keys(SAFE_WEB_SCAN_PROPERTIES),
);

const DIFF_TOP_LEVEL_KEYS = new Set<string>([
  'beforeReportJsonPath',
  'scan',
  'maxChanges',
  'changeOffset',
  'statusFilter',
  'lang',
]);

export const MCP_DIFF_TOOL_SCHEMA = {
  name: 'layout_probe_diff',
  description:
    'Read a local full UI Caliper report.json baseline, execute a fresh Web scan using explicit safe scan parameters, verify full comparability server-side, and return paginated finding changes.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['beforeReportJsonPath', 'scan'],
    properties: {
      beforeReportJsonPath: {
        type: 'string',
        minLength: 1,
        description:
          'Local path to a complete prior report.json view array (<= 32 MiB regular file within authorized root).',
      },
      scan: {
        type: 'object',
        additionalProperties: false,
        required: ['urls'],
        description:
          'Explicit fresh Web scan parameters (derived from layout_probe_scan safe allowlist).',
        properties: SAFE_WEB_SCAN_PROPERTIES,
      },
      maxChanges: {
        type: 'integer',
        minimum: MIN_DIFF_CHANGES,
        maximum: MAX_DIFF_CHANGES,
        description: `Maximum diff change items returned per page (default ${DEFAULT_MAX_DIFF_CHANGES}).`,
      },
      changeOffset: {
        type: 'integer',
        minimum: 0,
        description: 'Zero-based pagination offset into filtered changes (default 0).',
      },
      statusFilter: {
        type: 'array',
        items: {
          type: 'string',
          enum: VALID_DIFF_STATUSES,
        },
        description:
          'Optional filter for change statuses (new, persisting, resolved, unverified, ambiguous).',
      },
      lang: {
        type: 'string',
        enum: ['zh', 'en'],
        description: 'Diagnostic language: "zh" (default) or "en".',
      },
    },
  },
} as const;

export interface ParsedMcpDiffParams {
  readonly beforeReportJsonPath: string;
  readonly urls: readonly string[];
  readonly scan: ParsedScanRequest;
  readonly standards: McpStandardsParams;
  readonly rawScan: Record<string, unknown>;
  readonly maxChanges: number;
  readonly changeOffset: number;
  readonly statusFilter?: readonly DiffChangeStatus[];
  readonly lang?: ReportLang;
}

/**
 * Strictly validates `layout_probe_diff` arguments.
 * Rejects unknown keys, caller `sameConfiguration` bypass attempts, `cdpUrl`/`storageState`/scripts,
 * invalid pagination bounds, and missing explicit `scan.urls`.
 * Preserves and validates `scan.guidelines` and `scan.layoutSpec`.
 */
export function parseMcpDiffParams(rawArgs: unknown): ParsedMcpDiffParams {
  const args = requireRecord(rawArgs, 'arguments');

  for (const key of Object.keys(args)) {
    if (!DIFF_TOP_LEVEL_KEYS.has(key)) {
      throw new McpInvalidParamsError(
        `Unsupported or disallowed parameter "${key}" for layout_probe_diff`,
      );
    }
  }

  const beforeReportJsonPath = optionalMcpString(args, 'beforeReportJsonPath');
  if (!beforeReportJsonPath) {
    throw new McpInvalidParamsError('beforeReportJsonPath must be a non-empty string');
  }

  const rawScan = requireRecord(args.scan, 'scan');
  for (const key of Object.keys(rawScan)) {
    if (!SAFE_WEB_SCAN_ALLOWED_KEYS.has(key)) {
      throw new McpInvalidParamsError(
        `Unsupported or disallowed parameter "scan.${key}" for layout_probe_diff`,
      );
    }
  }

  if (!Array.isArray(rawScan.urls) || rawScan.urls.length === 0) {
    throw new McpInvalidParamsError('scan.urls must be a non-empty string array');
  }
  const urls = rawScan.urls.map((u, idx) => {
    if (typeof u !== 'string' || !u.trim()) {
      throw new McpInvalidParamsError(`scan.urls[${idx}] must be a non-empty string`);
    }
    return u;
  });

  const standards: McpStandardsParams = withInvalidParams(() => {
    const { guidelines, layoutSpec } = rawScan;
    if (guidelines !== undefined) validateGuidelineProfile(guidelines);
    const parsedSpec = layoutSpec !== undefined ? parseInputSpec(layoutSpec) : undefined;
    return {
      ...(guidelines !== undefined ? { guidelines: guidelines as GuidelineProfile } : {}),
      ...(parsedSpec !== undefined ? { layoutSpec: parsedSpec } : {}),
    };
  });

  const topLang = withInvalidParams(() => parseLanguage(args.lang, 'lang'));
  const scanLang = withInvalidParams(() => parseLanguage(rawScan.lang, 'scan.lang'));

  const scan = withInvalidParams(() =>
    parseScanRequest(
      {
        viewports:
          Array.isArray(rawScan.viewports) && rawScan.viewports.length === 0
            ? undefined
            : rawScan.viewports,
        outDir: rawScan.outDir,
        captureCrops: rawScan.captureCrops,
        checkPillOptical: rawScan.checkPillOptical,
        maxLayersPerPage: rawScan.maxLayersPerPage,
        readySelector: rawScan.readySelector,
        waitForFonts: rawScan.waitForFonts,
        allowHttpErrorStatus: rawScan.allowHttpErrorStatus,
        sharedSession: rawScan.sharedSession,
        mobileEmulation: rawScan.mobileEmulation,
        concurrency: rawScan.concurrency,
        waitAfterLoadMs: rawScan.waitAfterLoadMs,
        timeoutMs: rawScan.timeoutMs,
        exploreLayers: rawScan.exploreLayers,
        extendedChecks: rawScan.extendedChecks,
        coverageMode: rawScan.coverageMode,
        folds: rawScan.folds,
        fullPage: rawScan.fullPage,
        colorScheme: rawScan.colorScheme,
        maxObservations: rawScan.maxObservations,
        budgetMs: rawScan.budgetMs,
        opticalV2: rawScan.opticalV2,
        focusProbe: rawScan.focusProbe,
        responsiveSweep: rawScan.responsiveSweep,
        rootCause: rawScan.rootCause,
        advisories: rawScan.advisories,
        surface: rawScan.surface,
        gridStepPx: rawScan.gridStep,
        lang: scanLang ?? topLang,
      },
      {
        waitAfterLoadMs: DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
        timeoutMs: DEFAULT_WEB_NAV_TIMEOUT_MS,
      },
    ),
  );

  const maxChanges =
    withInvalidParams(() =>
      parseBoundedNumber(
        args.maxChanges,
        'maxChanges',
        MIN_DIFF_CHANGES,
        MAX_DIFF_CHANGES,
        true,
      ),
    ) ?? DEFAULT_MAX_DIFF_CHANGES;

  const changeOffset =
    withInvalidParams(() =>
      parseBoundedNumber(args.changeOffset, 'changeOffset', 0, Number.MAX_SAFE_INTEGER, true),
    ) ?? 0;

  let statusFilter: DiffChangeStatus[] | undefined;
  if (args.statusFilter !== undefined) {
    if (!Array.isArray(args.statusFilter)) {
      throw new McpInvalidParamsError('statusFilter must be an array of status strings');
    }
    const validSet = new Set<string>(VALID_DIFF_STATUSES);
    const dedup = new Set<DiffChangeStatus>();
    for (let i = 0; i < args.statusFilter.length; i++) {
      const s = args.statusFilter[i];
      if (typeof s !== 'string' || !validSet.has(s)) {
        throw new McpInvalidParamsError(
          `statusFilter[${i}] must be one of ${VALID_DIFF_STATUSES.join(', ')}`,
        );
      }
      dedup.add(s as DiffChangeStatus);
    }
    statusFilter = [...dedup];
  }

  if (!isRecord(rawScan)) {
    throw new McpInvalidParamsError('scan must be an object');
  }

  return {
    beforeReportJsonPath,
    urls,
    scan,
    standards,
    rawScan,
    maxChanges,
    changeOffset,
    statusFilter,
    lang: topLang ?? scanLang,
  };
}
