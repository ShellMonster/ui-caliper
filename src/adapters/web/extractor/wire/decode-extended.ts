import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { AtomFact } from '../../../../core/types/observation.js';
import type { Witness } from '../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../core/types/scope.js';
import {
  decodeCoverage,
  type DecodedCoveragePayload,
  type WireButtonCornerFact,
  type WireCoverageBudgets,
  type WireEnhancedRecallFact,
  type WireFrameSkip,
  type WireModalScope,
} from './coverage/decode.js';
import { unpackExtractedVisualAtomsResult } from './decode.js';
import { decodeDynamic, type DynamicStyleFacts } from './dynamic/decode.js';
import {
  MAX_ATOM_FACTS,
  MAX_FACT_STR_LEN,
  MAX_WIRE_V2_EXTRA_BYTES,
  MAX_WIRE_V2_TOTAL_BYTES,
} from './limits.js';
import {
  array,
  assertClosedPlainObject,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  box,
  oneOf,
  record,
  string,
  type Check,
} from './record.js';
import { decodeStandards } from './standards/decode.js';
import type { ExtractedVisualAtomsResult } from './types.js';

export { MAX_WIRE_V2_EXTRA_BYTES, MAX_WIRE_V2_TOTAL_BYTES };

export interface DecodedExtendedExtractResult {
  readonly wireVersion: 2;
  readonly frameId: string;
  readonly capture: ExtractedVisualAtomsResult;
  readonly scopes: readonly ObservationScope[];
  readonly facts: readonly AtomFact[];
  readonly witnesses: readonly Witness[];
  readonly buttonCorners: readonly WireButtonCornerFact[];
  readonly recallFacts: readonly WireEnhancedRecallFact[];
  readonly modalScope: WireModalScope;
  readonly frameSkips: readonly WireFrameSkip[];
  readonly workspace?: StandardsWorkspaceFacts;
  readonly styles?: StandardsStyleFacts;
  readonly dynamicStyles?: DynamicStyleFacts;
  readonly budgets: WireCoverageBudgets;
}

const ALLOWED_TOP_KEYS: ReadonlySet<string> = new Set([
  'wireVersion',
  'frameId',
  'capture',
  'scopes',
  'facts',
  'witnesses',
  'coverage',
  'workspace',
  'styles',
  'dynamicStyles',
  'budgets',
]);

const ALLOWED_COVERAGE_KEYS: ReadonlySet<string> = new Set([
  'buttonCorners',
  'recallFacts',
  'modalScope',
  'frameSkips',
]);

const factString: Check = (value, path) => {
  if (!string(value, path)) return false;
  if ((value as string).length > MAX_FACT_STR_LEN) {
    throw new RangeError(`${path} exceeds max length ${MAX_FACT_STR_LEN}`);
  }
  return true;
};

const nonEmptyFactString: Check = (value, path) =>
  factString(value, path) && (value as string).length > 0;

const atomFactCheck = record(
  {
    scope: nonEmptyFactString,
    id: nonEmptyFactString,
    role: oneOf('subject', 'mask-only', 'subject-and-mask'),
  },
  {
    identity: nonEmptyFactString,
    headingLevel: boundedCount(6),
    multiline: boolean,
    unclippedTarget: box,
  },
);

const atomFactsArrayCheck = array(atomFactCheck, MAX_ATOM_FACTS);

/**
 * Strictly decodes a `wireVersion: 2` DOM extraction payload (JSON string or plain object).
 * - Rejects unknown `wireVersion` or malformed envelopes (NEVER silently falls back to v1).
 * - Enforces 16 MiB total & 2 MiB extra payload limits on BOTH JSON strings AND plain JS objects.
 * - Delegates `capture` to v1 `unpackExtractedVisualAtomsResult`, coverage/witnesses/scopes/budgets
 *   to B1 `decodeCoverage`, and `workspace` to B3 `decodeStandards`.
 */
export interface DecodeExtendedOptions {
  /**
   * When true (standards-only v2 extraction), optional `workspace`/`styles` decode errors
   * degrade gracefully to L0 `capture` AFTER full byte-budget (16 MiB total / 2 MiB extra),
   * closed-envelope, `frameId`, `capture`, and `coverage` validation succeed.
   */
  readonly allowOptionalStandardsFallback?: boolean;
}

export function decodeExtendedExtractResult(
  raw: unknown,
  options: DecodeExtendedOptions = {},
): DecodedExtendedExtractResult {
  const parsed = assertWirePayloadByteBudget(raw, MAX_WIRE_V2_TOTAL_BYTES, 'Wire v2 payload');

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('wireV2 must be a plain object');
  }
  // Enforce the 2 MiB extra-section byte budget BEFORE structural field checks so an oversized
  // malformed workspace or unknown-field coverage payload always fails with a RangeError budget error.
  const rawRecord = parsed as Record<string, unknown>;
  const rawExtra: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(rawRecord)) {
    if (key === 'wireVersion' || key === 'capture') continue;
    rawExtra[key] = rawRecord[key];
  }
  assertObjectByteBudget(rawExtra, MAX_WIRE_V2_EXTRA_BYTES, 'Wire v2 extra payload');

  assertClosedPlainObject(parsed, 'wireV2', ALLOWED_TOP_KEYS, 'Unknown wireVersion 2 field');

  if (parsed.wireVersion !== 2) {
    throw new RangeError(
      `Unsupported wireVersion: expected 2, got ${typeof parsed.wireVersion === 'number' || typeof parsed.wireVersion === 'string' ? String(parsed.wireVersion) : typeof parsed.wireVersion}`,
    );
  }
  if (typeof parsed.frameId !== 'string' || parsed.frameId.length === 0) {
    throw new TypeError('wireV2.frameId must be a non-empty string');
  }
  if (
    !parsed.capture ||
    typeof parsed.capture !== 'object' ||
    Array.isArray(parsed.capture) ||
    (Object.getPrototypeOf(parsed.capture) !== Object.prototype &&
      Object.getPrototypeOf(parsed.capture) !== null)
  ) {
    throw new TypeError('wireV2.capture must be a plain decoded capture object');
  }

  const capture = unpackExtractedVisualAtomsResult(
    parsed.capture as ExtractedVisualAtomsResult,
  );

  let rawCoverageExtras: Record<string, unknown> | undefined;
  if (parsed.coverage !== undefined) {
    assertClosedPlainObject(parsed.coverage, 'wireV2.coverage', ALLOWED_COVERAGE_KEYS);
    rawCoverageExtras = parsed.coverage;
  }

  const coverageInput = {
    wireVersion: 2,
    frameId: parsed.frameId,
    scopes: parsed.scopes,
    witnesses: parsed.witnesses,
    buttonCorners: rawCoverageExtras ? rawCoverageExtras.buttonCorners : [],
    recallFacts: rawCoverageExtras ? rawCoverageExtras.recallFacts : [],
    modalScope: rawCoverageExtras
      ? rawCoverageExtras.modalScope
      : { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
    frameSkips: rawCoverageExtras ? rawCoverageExtras.frameSkips : [],
    budgets: parsed.budgets,
  };

  // Enforce bounded extra-section wire size (2 MiB cap per contract §3.2) without JSON.stringify.
  assertObjectByteBudget(
    {
      coverage: coverageInput,
      facts: parsed.facts,
      workspace: parsed.workspace,
      styles: parsed.styles,
      dynamicStyles: parsed.dynamicStyles,
    },
    MAX_WIRE_V2_EXTRA_BYTES,
    'Wire v2 extra payload',
  );

  const decodedCoverage: DecodedCoveragePayload = decodeCoverage(coverageInput);

  if (!atomFactsArrayCheck(parsed.facts, 'wireV2.facts')) {
    throw new TypeError('Invalid wireV2.facts array');
  }
  const facts = parsed.facts as readonly AtomFact[];
  const scopeIds = new Set(decodedCoverage.scopes.map((s) => s.id));
  const rootDocScopes = decodedCoverage.scopes.filter(
    (s) => s.kind === 'document' && s.parent === undefined,
  );
  if (rootDocScopes.length > 1) {
    throw new TypeError('wireV2.scopes must contain at most one root document scope');
  }
  const rootScopeId = rootDocScopes[0]?.id;
  if (capture.atoms.length > 0 && rootScopeId === undefined) {
    throw new TypeError(
      'wireV2.scopes must contain a root scope with kind "document" and no parent for main-document atoms',
    );
  }
  for (const s of decodedCoverage.scopes) {
    if (s.kind === 'frame' && s.parent === undefined) {
      throw new TypeError(`Child frame scope "${s.id}" must declare a parent scope`);
    }
  }
  const atomScopeById = new Map<string, string>();
  if (rootScopeId !== undefined) {
    for (const atom of capture.atoms) atomScopeById.set(atom.id, rootScopeId);
  }
  const witnessScopesById = new Map<string, Set<string>>();
  for (const w of decodedCoverage.witnesses) {
    let set = witnessScopesById.get(w.subject.id);
    if (!set) {
      set = new Set<string>();
      witnessScopesById.set(w.subject.id, set);
    }
    set.add(w.subject.scope);
  }
  const seenFactKeys = new Set<string>();
  for (let i = 0; i < facts.length; i++) {
    const f = facts[i];
    if (!scopeIds.has(f.scope)) {
      throw new TypeError(`wireV2.facts[${i}] references unknown scope "${f.scope}"`);
    }
    const expectedAtomScope = atomScopeById.get(f.id);
    if (expectedAtomScope !== undefined) {
      if (f.scope !== expectedAtomScope) {
        throw new TypeError(
          `wireV2.facts[${i}] remaps main-document atom "${f.id}" from scope "${expectedAtomScope}" to "${f.scope}"`,
        );
      }
    } else {
      const allowedWitnessScopes = witnessScopesById.get(f.id);
      if (!allowedWitnessScopes) {
        throw new TypeError(`wireV2.facts[${i}] references unknown id "${f.id}"`);
      }
      if (!allowedWitnessScopes.has(f.scope)) {
        throw new TypeError(
          `wireV2.facts[${i}] remaps witness "${f.id}" to mismatched scope "${f.scope}"`,
        );
      }
    }
    const fk = `${f.scope}|${f.id}`;
    if (seenFactKeys.has(fk)) {
      throw new TypeError(`Duplicate wireV2.facts entry "${fk}"`);
    }
    seenFactKeys.add(fk);
  }

  let workspace: StandardsWorkspaceFacts | undefined;
  let styles: StandardsStyleFacts | undefined;
  if (parsed.workspace !== undefined || parsed.styles !== undefined) {
    try {
      const decodedStd = decodeStandards({
        version: 1,
        ...(parsed.workspace !== undefined ? { workspace: parsed.workspace } : {}),
        ...(parsed.styles !== undefined ? { styles: parsed.styles } : {}),
      });
      workspace = decodedStd.workspace;
      styles = decodedStd.styles;
    } catch (err) {
      if (
        !options.allowOptionalStandardsFallback ||
        (err instanceof RangeError && /exceeds limit/i.test(err.message))
      ) {
        throw err;
      }
    }
  }

  let dynamicStyles: DynamicStyleFacts | undefined;
  if (parsed.dynamicStyles !== undefined) {
    const decodedDyn = decodeDynamic({
      wireVersion: 2,
      styles: parsed.dynamicStyles,
    });
    dynamicStyles = decodedDyn.styles;
  }

  return {
    wireVersion: 2,
    frameId: decodedCoverage.frameId,
    capture,
    scopes: decodedCoverage.scopes,
    facts,
    witnesses: decodedCoverage.witnesses,
    buttonCorners: decodedCoverage.buttonCorners,
    recallFacts: decodedCoverage.recallFacts,
    modalScope: decodedCoverage.modalScope,
    frameSkips: decodedCoverage.frameSkips,
    ...(workspace ? { workspace } : {}),
    ...(styles ? { styles } : {}),
    ...(dynamicStyles ? { dynamicStyles } : {}),
    budgets: decodedCoverage.budgets,
  };
}
