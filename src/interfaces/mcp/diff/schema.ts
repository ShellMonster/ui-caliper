import { validateGuidelineProfile } from '../../../core/guidelines.js';
import type { AnchorEdgeMode, AnchorScenario, AnchorTargetRole } from '../../../core/dynamic/anchor-stability.js';
import { parseLayoutSpec } from '../../../core/tokens/v2/validate.js';
import type { LayoutDirection, ReportLang } from '../../../core/types/base.js';
import type { GuidelineProfile } from '../../../core/types/l1/guideline.js';
import type { CrossStateAnchorDeclaration } from '../../../report/dynamic/cross-state-diff.js';
import {
  VALID_DIFF_STATUSES,
  type DiffChangeStatus,
} from '../../../report/dynamic/diff.js';
import {
  parseBoundedNumber,
  parseLanguage,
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
import { parseMcpSafeWebScanInput } from '../tools/scan.js';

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

export type McpDiffMode = 'regression' | 'cross-state';

const DIFF_TOP_LEVEL_KEYS = new Set<string>([
  'mode',
  'beforeReportJsonPath',
  'afterReportJsonPath',
  'scan',
  'maxChanges',
  'changeOffset',
  'statusFilter',
  'lang',
  'scenario',
  'direction',
  'keyboardBefore',
  'keyboardAfter',
  'anchors',
  'landmarkKeys',
]);

const CROSS_STATE_ONLY_KEYS = new Set<string>([
  'afterReportJsonPath',
  'scenario',
  'direction',
  'keyboardBefore',
  'keyboardAfter',
  'anchors',
  'landmarkKeys',
]);

const VALID_ANCHOR_SCENARIOS = new Set<string>(['disclosure', 'keyboard', 'general']);
const VALID_ANCHOR_ROLES = new Set<string>(['disclosure-toggle', 'chrome-action', 'declared-anchor']);
const VALID_ANCHOR_EDGES = new Set<string>(['start', 'end', 'center', 'left', 'right']);

function readOwnData<T>(obj: Record<string, unknown>, key: string): T | undefined {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new McpInvalidParamsError(`Accessor property "${key}" is not allowed`);
  }
  return desc.value as T;
}

export const MCP_DIFF_TOOL_SCHEMA = {
  name: 'layout_probe_diff',
  description:
    'Read a local full UI Caliper report.json baseline, execute a fresh Web scan using explicit safe scan parameters, verify full comparability server-side, and return paginated finding changes.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['beforeReportJsonPath'],
    oneOf: [
      {
        required: ['scan'],
        not: { required: ['afterReportJsonPath'] },
      },
      {
        properties: { mode: { const: 'cross-state' } },
        required: ['mode', 'afterReportJsonPath'],
        not: { required: ['scan'] },
      },
    ],
    properties: {
      mode: {
        type: 'string',
        enum: ['regression', 'cross-state'],
        description:
          'Diff mode: "regression" (default, strict historical comparability) or "cross-state" (paired anchor stability & theme-switch comparison).',
      },
      beforeReportJsonPath: {
        type: 'string',
        minLength: 1,
        description:
          'Local path to a complete prior report.json view array (<= 32 MiB regular file within authorized root).',
      },
      afterReportJsonPath: {
        type: 'string',
        minLength: 1,
        description:
          'Cross-state mode only: optional local path to an offline second report.json snapshot (Android/iOS/macOS/Web) instead of running a fresh Web scan.',
      },
      scan: {
        type: 'object',
        additionalProperties: false,
        required: ['urls'],
        description:
          'Explicit fresh Web scan parameters (derived from layout_probe_scan safe allowlist).',
        properties: SAFE_WEB_SCAN_PROPERTIES,
      },
      scenario: {
        type: 'string',
        enum: ['disclosure', 'keyboard', 'general'],
        description: 'Cross-state mode only: anchor comparison scenario hint.',
      },
      direction: {
        type: 'string',
        enum: ['ltr', 'rtl'],
        description: 'Cross-state mode only: logical writing direction override.',
      },
      keyboardBefore: {
        type: 'boolean',
        description: 'Cross-state mode only: explicit soft-keyboard visibility in before snapshot.',
      },
      keyboardAfter: {
        type: 'boolean',
        description: 'Cross-state mode only: explicit soft-keyboard visibility in after snapshot.',
      },
      anchors: {
        type: 'array',
        maxItems: 16,
        description: 'Cross-state mode only: up to 16 explicit anchor keys or anchor edge/role declarations.',
      },
      landmarkKeys: {
        type: 'array',
        maxItems: 32,
        items: { type: 'string' },
        description: 'Cross-state mode only: up to 32 explicit stationary landmark stable keys.',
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
  readonly mode: McpDiffMode;
  readonly beforeReportJsonPath: string;
  readonly afterReportJsonPath?: string;
  readonly urls?: readonly string[];
  readonly scan?: ParsedScanRequest;
  readonly standards: McpStandardsParams;
  readonly rawScan?: Record<string, unknown>;
  readonly maxChanges: number;
  readonly changeOffset: number;
  readonly statusFilter?: readonly DiffChangeStatus[];
  readonly lang?: ReportLang;
  readonly scenario?: AnchorScenario;
  readonly direction?: LayoutDirection;
  readonly keyboardBefore?: boolean;
  readonly keyboardAfter?: boolean;
  readonly anchors?: readonly (string | CrossStateAnchorDeclaration)[];
  readonly landmarkKeys?: readonly string[];
}

/**
 * Strictly validates `layout_probe_diff` arguments.
 * Rejects unknown keys, caller `sameConfiguration` bypass attempts, `cdpUrl`/`storageState`/scripts,
 * invalid pagination bounds, and missing explicit `scan.urls`.
 * Preserves and validates `scan.guidelines` and `scan.layoutSpec`.
 */
export function parseMcpDiffParams(rawArgs: unknown): ParsedMcpDiffParams {
  const args = requireRecord(rawArgs, 'arguments');

  for (const key of Object.getOwnPropertyNames(args)) {
    readOwnData(args, key);
    if (!DIFF_TOP_LEVEL_KEYS.has(key)) {
      throw new McpInvalidParamsError(
        `Unsupported or disallowed parameter "${key}" for layout_probe_diff`,
      );
    }
  }

  const rawMode = readOwnData<unknown>(args, 'mode');
  if (rawMode !== undefined && rawMode !== 'regression' && rawMode !== 'cross-state') {
    throw new McpInvalidParamsError('mode must be "regression" or "cross-state"');
  }
  const mode: McpDiffMode = rawMode ?? 'regression';

  if (mode === 'regression') {
    for (const key of CROSS_STATE_ONLY_KEYS) {
      if (readOwnData<unknown>(args, key) !== undefined) {
        throw new McpInvalidParamsError(
          `Parameter "${key}" is only allowed when mode is "cross-state"`,
        );
      }
    }
  }

  const beforeReportJsonPath = optionalMcpString(args, 'beforeReportJsonPath');
  if (!beforeReportJsonPath) {
    throw new McpInvalidParamsError('beforeReportJsonPath must be a non-empty string');
  }

  const afterReportJsonPath =
    mode === 'cross-state' ? optionalMcpString(args, 'afterReportJsonPath') : undefined;
  const rawScanProp = readOwnData<unknown>(args, 'scan');
  if (mode === 'cross-state' && afterReportJsonPath && rawScanProp !== undefined) {
    throw new McpInvalidParamsError(
      'cross-state mode accepts either afterReportJsonPath or scan, not both',
    );
  }
  if (mode === 'cross-state' && !afterReportJsonPath && rawScanProp === undefined) {
    throw new McpInvalidParamsError(
      'cross-state mode requires either afterReportJsonPath or scan',
    );
  }

  const topLang = withInvalidParams(() => parseLanguage(readOwnData<unknown>(args, 'lang'), 'lang'));
  let urls: string[] | undefined;
  let scan: ParsedScanRequest | undefined;
  let rawScan: Record<string, unknown> | undefined;
  let standards: McpStandardsParams = {};
  let scanLang: ReportLang | undefined;

  if (mode === 'regression' || rawScanProp !== undefined) {
    rawScan = requireRecord(rawScanProp, 'scan');
    const cleanScan: Record<string, unknown> = {};
    for (const key of Object.getOwnPropertyNames(rawScan)) {
      const val = readOwnData<unknown>(rawScan, key);
      if (!SAFE_WEB_SCAN_ALLOWED_KEYS.has(key)) {
        throw new McpInvalidParamsError(
          `Unsupported or disallowed parameter "scan.${key}" for layout_probe_diff`,
        );
      }
      cleanScan[key] = val;
    }

    const rawUrls = cleanScan.urls;
    if (!Array.isArray(rawUrls) || rawUrls.length === 0) {
      throw new McpInvalidParamsError('scan.urls must be a non-empty string array');
    }
    urls = [];
    for (let idx = 0; idx < rawUrls.length; idx++) {
      const u = readOwnData<unknown>(rawUrls as unknown as Record<string, unknown>, String(idx));
      if (typeof u !== 'string' || !u.trim()) {
        throw new McpInvalidParamsError(`scan.urls[${idx}] must be a non-empty string`);
      }
      urls.push(u);
    }
    cleanScan.urls = urls;

    standards = withInvalidParams(() => {
      const guidelines = cleanScan.guidelines;
      const layoutSpec = cleanScan.layoutSpec;
      if (guidelines !== undefined) validateGuidelineProfile(guidelines);
      const parsedSpec = layoutSpec !== undefined ? parseLayoutSpec(layoutSpec) : undefined;
      return {
        ...(guidelines !== undefined ? { guidelines: guidelines as GuidelineProfile } : {}),
        ...(parsedSpec !== undefined ? { layoutSpec: parsedSpec } : {}),
      };
    });

    scanLang = withInvalidParams(() => parseLanguage(cleanScan.lang, 'scan.lang'));
    scan = parseMcpSafeWebScanInput({ ...cleanScan, lang: scanLang ?? topLang });
    if (!isRecord(rawScan)) {
      throw new McpInvalidParamsError('scan must be an object');
    }
  }

  let scenario: AnchorScenario | undefined;
  let direction: LayoutDirection | undefined;
  let keyboardBefore: boolean | undefined;
  let keyboardAfter: boolean | undefined;
  let anchors: (string | CrossStateAnchorDeclaration)[] | undefined;
  let landmarkKeys: string[] | undefined;

  if (mode === 'cross-state') {
    const rawScenario = readOwnData<unknown>(args, 'scenario');
    if (rawScenario !== undefined) {
      if (typeof rawScenario !== 'string' || !VALID_ANCHOR_SCENARIOS.has(rawScenario)) {
        throw new McpInvalidParamsError('scenario must be "disclosure", "keyboard", or "general"');
      }
      scenario = rawScenario as AnchorScenario;
    }
    const rawDir = readOwnData<unknown>(args, 'direction');
    if (rawDir !== undefined) {
      if (rawDir !== 'ltr' && rawDir !== 'rtl') {
        throw new McpInvalidParamsError('direction must be "ltr" or "rtl"');
      }
      direction = rawDir;
    }
    const kbBefore = readOwnData<unknown>(args, 'keyboardBefore');
    if (kbBefore !== undefined) {
      if (typeof kbBefore !== 'boolean') {
        throw new McpInvalidParamsError('keyboardBefore must be a boolean');
      }
      keyboardBefore = kbBefore;
    }
    const kbAfter = readOwnData<unknown>(args, 'keyboardAfter');
    if (kbAfter !== undefined) {
      if (typeof kbAfter !== 'boolean') {
        throw new McpInvalidParamsError('keyboardAfter must be a boolean');
      }
      keyboardAfter = kbAfter;
    }
    const rawAnchors = readOwnData<unknown>(args, 'anchors');
    if (rawAnchors !== undefined) {
      if (!Array.isArray(rawAnchors) || rawAnchors.length > 16) {
        throw new McpInvalidParamsError('anchors must be an array of at most 16 items');
      }
      anchors = [];
      for (let i = 0; i < rawAnchors.length; i++) {
        const entry = readOwnData<unknown>(rawAnchors as unknown as Record<string, unknown>, String(i));
        if (typeof entry === 'string') {
          if (!entry.trim()) throw new McpInvalidParamsError(`anchors[${i}] must be non-empty`);
          anchors.push(entry.trim());
        } else {
          const rec = requireRecord(entry, `anchors[${i}]`);
          for (const k of Object.getOwnPropertyNames(rec)) {
            readOwnData(rec, k);
            if (k !== 'stableKey' && k !== 'roleKind' && k !== 'anchorEdge') {
              throw new McpInvalidParamsError(`Unknown field anchors[${i}].${k}`);
            }
          }
          const sk = readOwnData<unknown>(rec, 'stableKey');
          if (typeof sk !== 'string' || !sk.trim()) {
            throw new McpInvalidParamsError(`anchors[${i}].stableKey must be a non-empty string`);
          }
          const rk = readOwnData<unknown>(rec, 'roleKind');
          if (rk !== undefined && (typeof rk !== 'string' || !VALID_ANCHOR_ROLES.has(rk))) {
            throw new McpInvalidParamsError(`anchors[${i}].roleKind is invalid`);
          }
          const ae = readOwnData<unknown>(rec, 'anchorEdge');
          if (ae !== undefined && (typeof ae !== 'string' || !VALID_ANCHOR_EDGES.has(ae))) {
            throw new McpInvalidParamsError(`anchors[${i}].anchorEdge is invalid`);
          }
          anchors.push({
            stableKey: sk.trim(),
            ...(rk ? { roleKind: rk as AnchorTargetRole } : {}),
            ...(ae ? { anchorEdge: ae as AnchorEdgeMode } : {}),
          });
        }
      }
    }
    const rawLandmarks = readOwnData<unknown>(args, 'landmarkKeys');
    if (rawLandmarks !== undefined) {
      if (!Array.isArray(rawLandmarks) || rawLandmarks.length > 32) {
        throw new McpInvalidParamsError('landmarkKeys must be an array of at most 32 strings');
      }
      landmarkKeys = [];
      for (let i = 0; i < rawLandmarks.length; i++) {
        const entry = readOwnData<unknown>(rawLandmarks as unknown as Record<string, unknown>, String(i));
        if (typeof entry !== 'string' || !entry.trim()) {
          throw new McpInvalidParamsError(`landmarkKeys[${i}] must be a non-empty string`);
        }
        landmarkKeys.push(entry.trim());
      }
    }
  }

  const maxChanges =
    withInvalidParams(() =>
      parseBoundedNumber(
        readOwnData<unknown>(args, 'maxChanges'),
        'maxChanges',
        MIN_DIFF_CHANGES,
        MAX_DIFF_CHANGES,
        true,
      ),
    ) ?? DEFAULT_MAX_DIFF_CHANGES;

  const changeOffset =
    withInvalidParams(() =>
      parseBoundedNumber(
        readOwnData<unknown>(args, 'changeOffset'),
        'changeOffset',
        0,
        Number.MAX_SAFE_INTEGER,
        true,
      ),
    ) ?? 0;

  let statusFilter: DiffChangeStatus[] | undefined;
  const rawStatusFilter = readOwnData<unknown>(args, 'statusFilter');
  if (rawStatusFilter !== undefined) {
    if (!Array.isArray(rawStatusFilter)) {
      throw new McpInvalidParamsError('statusFilter must be an array of status strings');
    }
    const validSet = new Set<string>(VALID_DIFF_STATUSES);
    const dedup = new Set<DiffChangeStatus>();
    for (let i = 0; i < rawStatusFilter.length; i++) {
      const s = readOwnData<unknown>(rawStatusFilter as unknown as Record<string, unknown>, String(i));
      if (typeof s !== 'string' || !validSet.has(s)) {
        throw new McpInvalidParamsError(
          `statusFilter[${i}] must be one of ${VALID_DIFF_STATUSES.join(', ')}`,
        );
      }
      dedup.add(s as DiffChangeStatus);
    }
    statusFilter = [...dedup];
  }

  return {
    mode,
    beforeReportJsonPath,
    ...(afterReportJsonPath ? { afterReportJsonPath } : {}),
    ...(urls ? { urls } : {}),
    ...(scan ? { scan } : {}),
    standards,
    ...(rawScan ? { rawScan } : {}),
    maxChanges,
    changeOffset,
    statusFilter,
    lang: topLang ?? scanLang,
    ...(scenario ? { scenario } : {}),
    ...(direction ? { direction } : {}),
    ...(keyboardBefore !== undefined ? { keyboardBefore } : {}),
    ...(keyboardAfter !== undefined ? { keyboardAfter } : {}),
    ...(anchors ? { anchors } : {}),
    ...(landmarkKeys ? { landmarkKeys } : {}),
  };
}
