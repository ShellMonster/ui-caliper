import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import { validateViewportDimensions } from '../../../../core/geometry.js';
import { atomCheck } from './atom.js';
import { decodeCoverage, type DecodedCoveragePayload } from './coverage/decode.js';
import { decodeDynamic, type DynamicStyleFacts } from './dynamic/decode.js';
import {
  HARD_MAX_ATOMS,
  MAX_OPTICAL_OCCLUSIONS_WEB,
  MAX_TARGET_ATTEMPTS,
  MAX_TARGET_PROBES,
  MAX_WIRE_EXTRA_BYTES,
  MAX_WIRE_ID_LEN,
  MAX_WIRE_TOTAL_BYTES,
} from './limits.js';
import {
  array,
  assertClosedPlainObject,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  box,
  count,
  readOwnDataProp,
  record,
  type Check,
} from './record.js';
import { pageSignalsCheck } from './signals.js';
import { decodeStandards } from './standards/decode.js';
import { statsCheck, validateSamplingStatsInvariants } from './stats.js';
import { typographySamplesCheck } from './typography.js';
import type { DomExtractResult } from './types.js';

export { MAX_WIRE_EXTRA_BYTES, MAX_WIRE_TOTAL_BYTES };

export interface DecodeDomExtractOptions {
  /**
   * When true, optional `workspace`/`styles` decode errors degrade independently per channel
   * AFTER full byte-budget (16 MiB total / 2 MiB extra), closed-object, `frameId`, core
   * geometry/stats, and `coverage` validation succeed.
   */
  readonly allowOptionalStandardsFallback?: boolean;
  /**
   * When true, optional `dynamicStyles` decode errors degrade independently without failing
   * core or coverage extraction (still rethrowing byte-budget RangeError).
   */
  readonly allowOptionalDynamicFallback?: boolean;
}

const CORE_TOP_KEYS: ReadonlySet<string> = new Set([
  'frameId',
  'viewport',
  'atoms',
  'stats',
  'pageMeta',
  'opticalOcclusions',
  'webTargets',
  'webTargetsTruncated',
  'webTargetBudget',
  'typographySamples',
  'typographyTruncated',
]);

const EXTENDED_TOP_KEYS: ReadonlySet<string> = new Set([
  'scopes',
  'witnesses',
  'coverage',
  'workspace',
  'styles',
  'dynamicStyles',
  'budgets',
]);

const ALLOWED_TOP_KEYS: ReadonlySet<string> = new Set([
  ...CORE_TOP_KEYS,
  ...EXTENDED_TOP_KEYS,
]);

const ALLOWED_COVERAGE_KEYS: ReadonlySet<string> = new Set([
  'buttonCorners',
  'recallFacts',
  'modalScope',
  'frameSkips',
]);

const nonEmptyFrameId: Check = (value, path) => {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.length > MAX_WIRE_ID_LEN) {
    throw new RangeError(`${path} exceeds max length ${MAX_WIRE_ID_LEN}`);
  }
  return true;
};

const passThrough: Check = () => true;

const extractedResultCheck = record(
  {
    frameId: nonEmptyFrameId,
    viewport: record({ width: count, height: count }),
    stats: statsCheck,
    atoms: array(atomCheck, HARD_MAX_ATOMS),
  },
  {
    webTargets: array(atomCheck, MAX_TARGET_ATTEMPTS),
    webTargetsTruncated: boolean,
    webTargetBudget: record({
      attempted: boundedCount(MAX_TARGET_ATTEMPTS),
      probes: boundedCount(MAX_TARGET_PROBES),
    }),
    pageMeta: pageSignalsCheck,
    opticalOcclusions: array(box, MAX_OPTICAL_OCCLUSIONS_WEB),
    typographySamples: typographySamplesCheck,
    typographyTruncated: boolean,
    scopes: passThrough,
    witnesses: passThrough,
    coverage: passThrough,
    workspace: passThrough,
    styles: passThrough,
    dynamicStyles: passThrough,
    budgets: passThrough,
  },
);

/**
 * Unified Node-side boundary for both structured and JSON-string DOM extraction results.
 * - Enforces 16 MiB total & 2 MiB extended-channel byte budgets on BOTH JSON strings and plain objects.
 * - Enforces the 2 MiB extra budget ONCE before structural errors so oversized malformed sections fail with RangeError.
 * - Validates closed top-level keys, core atoms/viewport/stats/targets, and optional extended channels in one pass.
 */
export function decodeDomExtractResult(
  raw: unknown,
  options: DecodeDomExtractOptions = {},
): DomExtractResult {
  const parsed = assertWirePayloadByteBudget(
    raw,
    MAX_WIRE_TOTAL_BYTES,
    'DOM extraction wire payload',
  );
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('Invalid DOM extraction result');
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError('DOM extraction result must have Object or null prototype');
  }

  // Enforce the 2 MiB extra-channel byte budget BEFORE structural key/field checks so an oversized
  // malformed workspace or unknown-field extended payload always fails with a RangeError budget error.
  const rawRecord = parsed as Record<string, unknown>;
  const rawExtra: Record<string, unknown> = Object.create(null);
  let hasNonCoreKey = false;
  let hasExtendedChannel = false;
  for (const key of Object.getOwnPropertyNames(rawRecord)) {
    if (CORE_TOP_KEYS.has(key)) continue;
    const desc = Object.getOwnPropertyDescriptor(rawRecord, key);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`Accessor property result.${key} is not allowed`);
    }
    if (desc.value !== undefined) {
      Object.defineProperty(rawExtra, key, {
        value: desc.value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      hasNonCoreKey = true;
      if (EXTENDED_TOP_KEYS.has(key)) hasExtendedChannel = true;
    }
  }
  if (hasNonCoreKey) {
    assertObjectByteBudget(rawExtra, MAX_WIRE_EXTRA_BYTES, 'DOM extraction extra wire payload');
  }

  assertClosedPlainObject(parsed, 'result', ALLOWED_TOP_KEYS, 'Unknown DOM extraction field');

  if (!extractedResultCheck(parsed, 'result')) {
    throw new TypeError('Invalid DOM extraction result');
  }

  const result = parsed as unknown as DomExtractResult;
  validateViewportDimensions(result.viewport);
  const stats = result.stats;
  if (stats.candidatesSampled < result.atoms.length) {
    throw new RangeError('stats.candidatesSampled is less than atoms.length');
  }
  const visited = stats.domNodesVisited + stats.supplementalNodesVisited;
  if (stats.prunedSubtrees > visited) {
    throw new RangeError('stats.prunedSubtrees exceeds visited nodes');
  }
  if (stats.tableRowsSampled + stats.virtualItemsSampled > stats.domNodesVisited) {
    throw new RangeError(
      'stats.tableRowsSampled + stats.virtualItemsSampled exceeds stats.domNodesVisited',
    );
  }
  const ids = new Set(result.atoms.map((item) => item.id));
  if (ids.size !== result.atoms.length) {
    throw new TypeError('Duplicate atoms[].id');
  }
  const typographySamples = readOwnDataProp<DomExtractResult['typographySamples']>(
    parsed,
    'typographySamples',
  );
  const typographyTruncated = readOwnDataProp<DomExtractResult['typographyTruncated']>(
    parsed,
    'typographyTruncated',
  );
  if (typographyTruncated && !typographySamples) {
    throw new TypeError('typographyTruncated requires typographySamples');
  }
  if (typographySamples) {
    const sampleIds = new Set<string>();
    for (const s of typographySamples) {
      if (!s.sampleId.trim() || sampleIds.has(s.sampleId)) {
        throw new TypeError('Empty or duplicate typographySamples[].sampleId');
      }
      sampleIds.add(s.sampleId);
      if (s.rect.width < 0 || s.rect.height < 0 || s.rect.left > s.rect.right || s.rect.top > s.rect.bottom) {
        throw new RangeError('typographySamples[].rect must be non-inverted');
      }
    }
  }
  const targets = readOwnDataProp<DomExtractResult['webTargets']>(parsed, 'webTargets');
  const webTargetsTruncated = readOwnDataProp<DomExtractResult['webTargetsTruncated']>(
    parsed,
    'webTargetsTruncated',
  );
  const webTargetBudget = readOwnDataProp<DomExtractResult['webTargetBudget']>(
    parsed,
    'webTargetBudget',
  );
  if (targets || webTargetsTruncated || webTargetBudget) {
    if (!targets) throw new TypeError('webTargetsTruncated requires webTargets');
    const indexed = Math.min(stats.signalNodesIndexed, stats.domNodesVisited);
    const limit = stats.stopReason === 'max-atoms' ? stats.candidatesSampled : HARD_MAX_ATOMS;
    if (targets.length > indexed || targets.length > limit) {
      throw new RangeError('webTargets.length exceeds indexed nodes or maxAtoms');
    }
    if (webTargetBudget) {
      const { attempted, probes } = webTargetBudget;
      const minProbes = (attempted - targets.length) * 5 + targets.length;
      if (
        !webTargetsTruncated ||
        attempted < targets.length ||
        attempted >= indexed ||
        targets.length >= limit ||
        probes < minProbes ||
        probes > attempted * 5 ||
        (attempted < MAX_TARGET_ATTEMPTS && probes + 5 <= MAX_TARGET_PROBES)
      ) {
        throw new TypeError('Inconsistent webTargetBudget and target sampling counts');
      }
    } else if (
      webTargetsTruncated &&
      (!targets.length ||
        targets.length >= indexed ||
        (stats.stopReason === 'max-atoms'
          ? targets.length !== limit
          : targets.length <= stats.candidatesSampled))
    ) {
      throw new TypeError('Inconsistent webTargetsTruncated and target sampling counts');
    }
    const targetIds = new Set<string>();
    for (const target of targets) {
      if (!target.id.trim() || targetIds.has(target.id)) {
        throw new TypeError('Empty or duplicate webTargets[].id');
      }
      targetIds.add(target.id);
      const hitRect = readOwnDataProp<BoxRect>(target, 'hitRect');
      const visibleRect = readOwnDataProp<BoxRect>(target, 'visibleRect');
      const visualRect = readOwnDataProp<BoxRect>(target, 'visualRect');
      for (const r of [target.rect, hitRect, visibleRect, visualRect]) {
        if (r && (r.width <= 0 || r.height <= 0 || r.left >= r.right || r.top >= r.bottom)) {
          throw new RangeError('webTargets[] bounds must have positive area');
        }
      }
    }
  }
  validateSamplingStatsInvariants(stats, ids, visited);

  if (!hasExtendedChannel) {
    return result;
  }

  const rawCoverageProp = readOwnDataProp<unknown>(parsed, 'coverage');
  let rawCoverageExtras: Record<string, unknown> | undefined;
  if (rawCoverageProp !== undefined) {
    assertClosedPlainObject(rawCoverageProp, 'result.coverage', ALLOWED_COVERAGE_KEYS);
    rawCoverageExtras = rawCoverageProp;
  }

  const decodedCoverage: DecodedCoveragePayload = decodeCoverage({
    frameId: result.frameId,
    scopes: readOwnDataProp(parsed, 'scopes'),
    witnesses: readOwnDataProp(parsed, 'witnesses'),
    buttonCorners: rawCoverageExtras ? readOwnDataProp(rawCoverageExtras, 'buttonCorners') : [],
    recallFacts: rawCoverageExtras ? readOwnDataProp(rawCoverageExtras, 'recallFacts') : [],
    modalScope: rawCoverageExtras
      ? readOwnDataProp(rawCoverageExtras, 'modalScope')
      : { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
    frameSkips: rawCoverageExtras ? readOwnDataProp(rawCoverageExtras, 'frameSkips') : [],
    budgets: readOwnDataProp(parsed, 'budgets'),
  });

  const rootDocScopes = decodedCoverage.scopes.filter(
    (s) => s.kind === 'document' && readOwnDataProp<string>(s, 'parent') === undefined,
  );
  if (rootDocScopes.length > 1) {
    throw new TypeError('result.scopes must contain at most one root document scope');
  }
  if (result.atoms.length > 0 && rootDocScopes.length === 0) {
    throw new TypeError(
      'result.scopes must contain a root scope with kind "document" and no parent for main-document atoms',
    );
  }
  for (const s of decodedCoverage.scopes) {
    if (s.kind === 'frame' && readOwnDataProp<string>(s, 'parent') === undefined) {
      throw new TypeError(`Child frame scope "${s.id}" must declare a parent scope`);
    }
  }

  const rawWorkspace = readOwnDataProp<unknown>(parsed, 'workspace');
  const rawStyles = readOwnDataProp<unknown>(parsed, 'styles');
  let workspace: StandardsWorkspaceFacts | undefined;
  let styles: StandardsStyleFacts | undefined;
  if (rawWorkspace !== undefined) {
    try {
      const decodedWs = decodeStandards({ version: 1, workspace: rawWorkspace });
      workspace = readOwnDataProp<StandardsWorkspaceFacts>(decodedWs, 'workspace');
    } catch (err) {
      if (
        !options.allowOptionalStandardsFallback ||
        (err instanceof RangeError && /exceeds limit/i.test(err.message))
      ) {
        throw err;
      }
    }
  }
  if (rawStyles !== undefined) {
    try {
      const decodedSt = decodeStandards({ version: 1, styles: rawStyles });
      styles = readOwnDataProp<StandardsStyleFacts>(decodedSt, 'styles');
    } catch (err) {
      if (
        !options.allowOptionalStandardsFallback ||
        (err instanceof RangeError && /exceeds limit/i.test(err.message))
      ) {
        throw err;
      }
    }
  }

  const rawDynamicStyles = readOwnDataProp<unknown>(parsed, 'dynamicStyles');
  let dynamicStyles: DynamicStyleFacts | undefined;
  if (rawDynamicStyles !== undefined) {
    try {
      const decodedDyn = decodeDynamic({
        styles: rawDynamicStyles,
      });
      dynamicStyles = readOwnDataProp<DynamicStyleFacts>(decodedDyn, 'styles');
    } catch (err) {
      if (
        !options.allowOptionalDynamicFallback ||
        (err instanceof RangeError && /exceeds limit/i.test(err.message))
      ) {
        throw err;
      }
    }
  }

  const pageMeta = readOwnDataProp<DomExtractResult['pageMeta']>(parsed, 'pageMeta');
  const opticalOcclusions = readOwnDataProp<DomExtractResult['opticalOcclusions']>(
    parsed,
    'opticalOcclusions',
  );

  return {
    frameId: decodedCoverage.frameId,
    viewport: result.viewport,
    atoms: result.atoms,
    stats: result.stats,
    ...(pageMeta !== undefined ? { pageMeta } : {}),
    ...(opticalOcclusions !== undefined ? { opticalOcclusions } : {}),
    ...(targets !== undefined ? { webTargets: targets } : {}),
    ...(webTargetsTruncated !== undefined ? { webTargetsTruncated } : {}),
    ...(webTargetBudget !== undefined ? { webTargetBudget } : {}),
    ...(typographySamples !== undefined ? { typographySamples } : {}),
    ...(typographyTruncated !== undefined ? { typographyTruncated } : {}),
    scopes: decodedCoverage.scopes,
    witnesses: decodedCoverage.witnesses,
    ...(rawCoverageExtras !== undefined
      ? {
          coverage: {
            buttonCorners: decodedCoverage.buttonCorners,
            recallFacts: decodedCoverage.recallFacts,
            modalScope: decodedCoverage.modalScope,
            frameSkips: decodedCoverage.frameSkips,
          },
        }
      : {}),
    ...(workspace !== undefined ? { workspace } : {}),
    ...(styles !== undefined ? { styles } : {}),
    ...(dynamicStyles !== undefined ? { dynamicStyles } : {}),
    budgets: decodedCoverage.budgets,
  };
}
