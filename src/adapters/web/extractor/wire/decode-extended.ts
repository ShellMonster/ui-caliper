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
 * Iterative, cycle-safe, getter-safe EXACT JSON-serialized UTF-8 byte budget enforcement
 * (zero `JSON.stringify` allocations; accounts for JSON escape expansion `\"`, `\\`, `\b`/`\f`/
 * `\n`/`\r`/`\t` = 2 bytes, other `< 0x20` control chars & lone surrogates = 6 bytes `\uXXXX`,
 * UTF-8 multi-byte code points, quotes, keys, colons, commas, and brackets).
 */
function assertObjectByteBudget(root: unknown, maxBytes: number, label: string): void {
  let bytes = 0;
  const addBytes = (delta: number): void => {
    bytes += delta;
    if (bytes > maxBytes) {
      throw new RangeError(`${label} exceeds limit ${maxBytes} bytes`);
    }
  };
  const addJsonStringBytes = (str: string): void => {
    const len = str.length;
    // Fast lower-bound abort before scanning characters
    if (len + 2 > maxBytes - bytes) {
      throw new RangeError(`${label} exceeds limit ${maxBytes} bytes`);
    }
    addBytes(2); // surrounding double quotes
    for (let i = 0; i < len; i++) {
      const c = str.charCodeAt(i);
      let charBytes: number;
      if (c < 0x80) {
        if (
          c === 0x22 || // "
          c === 0x5c || // \
          c === 0x08 || // \b
          c === 0x09 || // \t
          c === 0x0a || // \n
          c === 0x0c || // \f
          c === 0x0d // \r
        ) {
          charBytes = 2;
        } else if (c < 0x20) {
          charBytes = 6; // \uXXXX
        } else {
          charBytes = 1;
        }
      } else if (c < 0x800) {
        charBytes = 2;
      } else if (c >= 0xd800 && c <= 0xdbff) {
        if (i + 1 < len) {
          const next = str.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            charBytes = 4; // valid UTF-8 4-byte surrogate pair
            i++;
          } else {
            charBytes = 6; // lone high surrogate -> \udXXX
          }
        } else {
          charBytes = 6;
        }
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        charBytes = 6; // lone low surrogate -> \udXXX
      } else {
        charBytes = 3;
      }
      bytes += charBytes;
      if (bytes > maxBytes) {
        throw new RangeError(`${label} exceeds limit ${maxBytes} bytes`);
      }
    }
  };

  const ancestors = new Set<object>();
  const POP_MARKER = Symbol('pop');
  const stack: Array<unknown> = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === POP_MARKER) {
      const done = stack.pop() as object;
      ancestors.delete(done);
      continue;
    }
    if (cur === null || cur === undefined) {
      addBytes(4); // null
      continue;
    }
    const t = typeof cur;
    if (t === 'string') {
      addJsonStringBytes(cur as string);
      continue;
    }
    if (t === 'boolean') {
      addBytes(cur ? 4 : 5);
      continue;
    }
    if (t === 'number') {
      const n = cur as number;
      addBytes(Number.isFinite(n) ? String(n).length : 4);
      continue;
    }
    if (t !== 'object') {
      throw new TypeError(`${label} contains non-JSON value of type ${t}`);
    }
    const obj = cur as object;
    if (ancestors.has(obj)) {
      throw new TypeError(`${label} contains cyclic object reference`);
    }
    ancestors.add(obj);
    stack.push(obj, POP_MARKER);
    addBytes(2); // [] or {}

    if (Array.isArray(obj)) {
      if (Object.getOwnPropertySymbols(obj).length > 0) {
        throw new TypeError(`${label} must not contain symbol keys`);
      }
      const n = obj.length;
      if (n > 1) addBytes(n - 1); // commas
      for (let i = n - 1; i >= 0; i--) {
        const desc = Object.getOwnPropertyDescriptor(obj, i);
        if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
          throw new TypeError(`${label} contains sparse or accessor array entry`);
        }
        stack.push(desc.value);
      }
      continue;
    }

    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`${label} must contain plain objects only`);
    }
    if (Object.getOwnPropertySymbols(obj).length > 0) {
      throw new TypeError(`${label} must not contain symbol keys`);
    }
    const keys = Object.getOwnPropertyNames(obj);
    let emitted = 0;
    for (let i = keys.length - 1; i >= 0; i--) {
      const k = keys[i];
      if (FORBIDDEN_KEYS.has(k)) {
        throw new TypeError(`Forbidden prototype key ${k} in ${label}`);
      }
      const desc = Object.getOwnPropertyDescriptor(obj, k);
      if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
        throw new TypeError(`Accessor property ${k} is not allowed in ${label}`);
      }
      if (desc.value === undefined) continue;
      if (emitted > 0) addBytes(1); // comma
      emitted++;
      addJsonStringBytes(k);
      addBytes(1); // colon
      stack.push(desc.value);
    }
  }
}

/**
 * Strictly decodes a `wireVersion: 2` DOM extraction payload (JSON string or plain object).
 * - Rejects unknown `wireVersion` or malformed envelopes (NEVER silently falls back to v1).
 * - Enforces 16 MiB total & 2 MiB extra payload limits on BOTH JSON strings AND plain JS objects.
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
  } else {
    assertObjectByteBudget(raw, MAX_WIRE_V2_TOTAL_BYTES, 'Wire v2 payload');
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
  const rootScopeId =
    decodedCoverage.scopes.find((s) => s.parent === undefined)?.id ??
    decodedCoverage.scopes[0]?.id;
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
    const decodedStd = decodeStandards({
      version: 1,
      ...(parsed.workspace !== undefined ? { workspace: parsed.workspace } : {}),
      ...(parsed.styles !== undefined ? { styles: parsed.styles } : {}),
    });
    workspace = decodedStd.workspace;
    styles = decodedStd.styles;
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
