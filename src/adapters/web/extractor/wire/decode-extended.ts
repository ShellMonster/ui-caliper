import type { StandardsWorkspaceFacts } from '../../../../core/advisories/types.js';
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
import { array, boolean, boundedCount, box, oneOf, record, string, type Check } from './record.js';
import { decodeStandards } from './standards/decode.js';
import type { ExtractedVisualAtomsResult } from './types.js';

export const MAX_WIRE_V2_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_WIRE_V2_EXTRA_BYTES = 2 * 1024 * 1024;
const MAX_ATOM_FACTS = 5_000;
const MAX_FACT_STR_LEN = 512;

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
  'budgets',
]);

const ALLOWED_COVERAGE_KEYS: ReadonlySet<string> = new Set([
  'buttonCorners',
  'recallFacts',
  'modalScope',
  'frameSkips',
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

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

function assertClosedPlainObject(
  value: unknown,
  path: string,
  allowedKeys: ReadonlySet<string>,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} must be a plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`${path} must have Object or null prototype`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path} must not contain symbol keys`);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`Accessor property ${path}.${key} is not allowed`);
    }
    if (!allowedKeys.has(key)) {
      throw new TypeError(`Unknown wireVersion 2 field ${path}.${key}`);
    }
  }
}

/**
 * Strictly decodes a `wireVersion: 2` DOM extraction payload (JSON string or plain object).
 * - Rejects unknown `wireVersion` or malformed envelopes (NEVER silently falls back to v1).
 * - Delegates `capture` to v1 `unpackExtractedVisualAtomsResult`, coverage/witnesses/scopes/budgets
 *   to B1 `decodeCoverage`, and `workspace` to B3 `decodeStandards`.
 */
export function decodeExtendedExtractResult(raw: unknown): DecodedExtendedExtractResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const byteLen = Buffer.byteLength(raw, 'utf8');
    if (byteLen > MAX_WIRE_V2_TOTAL_BYTES) {
      throw new RangeError(
        `Wire v2 payload (${byteLen} bytes) exceeds limit ${MAX_WIRE_V2_TOTAL_BYTES}`,
      );
    }
    parsed = JSON.parse(raw);
  }

  assertClosedPlainObject(parsed, 'wireV2', ALLOWED_TOP_KEYS);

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

  // Enforce bounded extra-section wire size (2 MiB cap per contract §3.2).
  const extraSerialized = JSON.stringify({
    coverage: coverageInput,
    facts: parsed.facts,
    workspace: parsed.workspace,
  });
  const extraBytes = Buffer.byteLength(extraSerialized, 'utf8');
  if (extraBytes > MAX_WIRE_V2_EXTRA_BYTES) {
    throw new RangeError(
      `Wire v2 extra payload (${extraBytes} bytes) exceeds limit ${MAX_WIRE_V2_EXTRA_BYTES}`,
    );
  }

  const decodedCoverage: DecodedCoveragePayload = decodeCoverage(coverageInput);

  if (!atomFactsArrayCheck(parsed.facts, 'wireV2.facts')) {
    throw new TypeError('Invalid wireV2.facts array');
  }
  const facts = parsed.facts as readonly AtomFact[];
  const scopeIds = new Set(decodedCoverage.scopes.map((s) => s.id));
  const validFactIds = new Set<string>();
  for (const atom of capture.atoms) validFactIds.add(atom.id);
  for (const w of decodedCoverage.witnesses) validFactIds.add(w.subject.id);
  const seenFactKeys = new Set<string>();
  for (let i = 0; i < facts.length; i++) {
    const f = facts[i];
    if (!scopeIds.has(f.scope)) {
      throw new TypeError(`wireV2.facts[${i}] references unknown scope "${f.scope}"`);
    }
    if (!validFactIds.has(f.id)) {
      throw new TypeError(`wireV2.facts[${i}] references unknown id "${f.id}"`);
    }
    const fk = `${f.scope}|${f.id}`;
    if (seenFactKeys.has(fk)) {
      throw new TypeError(`Duplicate wireV2.facts entry "${fk}"`);
    }
    seenFactKeys.add(fk);
  }

  let workspace: StandardsWorkspaceFacts | undefined;
  if (parsed.workspace !== undefined) {
    const decodedStd = decodeStandards({ version: 1, workspace: parsed.workspace });
    workspace = decodedStd.workspace;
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
    budgets: decodedCoverage.budgets,
  };
}
