import { validateBoxRect } from '../../../../core/geometry.js';
import { measureJsonStringUtf8Bytes } from './limits.js';
import type { BoxRect } from '../../../../core/types/bounds.js';

// The wire format has no nullable fields. Optional properties may be absent (JSON) or
// explicitly undefined (Playwright objects), but null is never a measurement.
export type Check = (value: unknown, path: string) => boolean;

export const string: Check = (value) => typeof value === 'string';
export const boolean: Check = (value) => typeof value === 'boolean';
export const finite: Check = Number.isFinite;
export const count: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
export const boundedCount = (max: number): Check => (value, path) =>
  count(value, path) && (value as number) <= max;
export const boundedInt = (min: number, max: number): Check => (value) =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
export const oneOf = (...values: string[]): Check => (value) =>
  typeof value === 'string' && values.includes(value);

/** Reads an own non-accessor data property without walking the prototype chain. */
export function readOwnDataProp<T = unknown>(obj: object, key: string): T | undefined {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    return undefined;
  }
  return desc.value as T;
}

function assertNoOwnSymbolsOrAccessors(obj: object, path: string): void {
  if (Object.getOwnPropertySymbols(obj).length > 0) {
    throw new TypeError(`Unexpected symbol property in ${path}`);
  }
  for (const key of Object.getOwnPropertyNames(obj)) {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc || typeof desc.get === 'function' || typeof desc.set === 'function') {
      throw new TypeError(`Accessor property not allowed at ${path}.${key}`);
    }
  }
}

export const array = (check: Check, max: number, exact = false): Check => (value, path) => {
  if (!Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`Non-plain array prototype at ${path}`);
  }
  if (value.length > max || (exact && value.length !== max)) {
    throw new RangeError(`${path}.length must be ${exact ? '' : 'at most '}${max}`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`Unexpected symbol property in ${path}`);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === 'length') continue;
    const idx = Number(key);
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= value.length || String(idx) !== key) {
      throw new TypeError(`Unexpected extra property at ${path}.${key}`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || typeof desc.get === 'function' || typeof desc.set === 'function') {
      throw new TypeError(`Accessor property not allowed at ${path}[${key}]`);
    }
  }
  for (let i = 0; i < value.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) {
      throw new TypeError(`Sparse array hole not allowed at ${path}[${i}]`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || typeof desc.get === 'function' || typeof desc.set === 'function') {
      throw new TypeError(`Accessor property not allowed at ${path}[${i}]`);
    }
    if (!check(desc.value, `${path}[${i}]`)) throw new TypeError(`Invalid ${path}[${i}]`);
  }
  return true;
};

export const record = (
  required: Record<string, Check>,
  optional: Record<string, Check> = {},
): Check => {
  const keys = Object.keys(required);
  return (value, path) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      return false;
    }
    assertNoOwnSymbolsOrAccessors(value, path);
    const obj = value as Record<string, unknown>;
    for (const key of keys) {
      if (!Object.hasOwn(obj, key) || !required[key](obj[key], `${path}.${key}`)) {
        throw new TypeError(`Invalid ${path}.${key}`);
      }
    }
    for (const key of Object.getOwnPropertyNames(obj)) {
      if (Object.hasOwn(required, key)) continue;
      if (
        !Object.hasOwn(optional, key) ||
        (obj[key] !== undefined && !optional[key](obj[key], `${path}.${key}`))
      ) {
        throw new TypeError(`Invalid ${path}.${key}`);
      }
    }
    return true;
  };
};

export const edges = { left: finite, top: finite, right: finite, bottom: finite };
const boxFields = record({ ...edges, width: finite, height: finite, midX: finite, midY: finite });
export const box: Check = (value, path) => {
  if (!boxFields(value, path)) return false;
  validateBoxRect(path, value as BoxRect);
  return true;
};
export const rgb = array(finite, 3, true);
export const side = oneOf('top', 'right', 'bottom', 'left');
export const source = oneOf(
  'dom-layout',
  'dom-paint',
  'accessibility-tree',
  'native-view',
  'window-insets',
  'pixel-refined',
  'explicit-config',
  'heuristic-default',
);

export const FORBIDDEN_WIRE_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Validates that `value` is a plain object (Object or null prototype), has no Symbol keys,
 * no prototype-pollution keys, no getters/setters, and only own keys within `allowedKeys`.
 */
export function assertClosedPlainObject(
  value: unknown,
  path: string,
  allowedKeys: ReadonlySet<string> | readonly string[],
  unknownFieldPrefix = 'Unknown wire field',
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
  const allowedSet = allowedKeys instanceof Set ? allowedKeys : new Set(allowedKeys);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_WIRE_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`Accessor property ${path}.${key} is not allowed`);
    }
    if (!allowedSet.has(key)) {
      throw new TypeError(`${unknownFieldPrefix} ${path}.${key}`);
    }
  }
}

/**
 * Validates that `value` is a dense plain array of at most `maxLen` elements with no symbols,
 * sparse holes, or getter/setter accessors, returning a shallow copied data array.
 */
export function assertDensePlainArray(
  value: unknown,
  path: string,
  maxLen: number,
): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maxLen) {
    throw new TypeError(`${path} must be an array of at most ${maxLen} items`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path} must not contain symbol keys`);
  }
  const out: unknown[] = new Array(value.length);
  for (let i = 0; i < value.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) {
      throw new TypeError(`${path}[${i}] is a sparse array hole`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`${path}[${i}] must be a plain data element`);
    }
    out[i] = desc.value;
  }
  return out;
}

/**
 * Iterative, cycle-safe, getter-safe EXACT JSON-serialized UTF-8 byte budget enforcement.
 * Zero `JSON.stringify` allocations; accounts for JSON escape expansion (`\"`, `\\`, `\b`/`\f`/
 * `\n`/`\r`/`\t` = 2 bytes, other `< 0x20` control chars & lone surrogates = 6 bytes `\uXXXX`,
 * UTF-8 multi-byte code points, quotes, keys, colons, commas, and brackets).
 */
export function assertObjectByteBudget(root: unknown, maxBytes: number, label: string): void {
  let bytes = 0;
  const addBytes = (delta: number): void => {
    bytes += delta;
    if (bytes > maxBytes) {
      throw new RangeError(`${label} exceeds limit ${maxBytes} bytes`);
    }
  };
  const addJsonStringBytes = (str: string): void => {
    const remaining = maxBytes - bytes;
    const strBytes = measureJsonStringUtf8Bytes(str, remaining);
    if (strBytes > remaining) {
      throw new RangeError(`${label} exceeds limit ${maxBytes} bytes`);
    }
    bytes += strBytes;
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
      addBytes(4);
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
    addBytes(2);

    if (Array.isArray(obj)) {
      if (Object.getPrototypeOf(obj) !== Array.prototype) {
        throw new TypeError(`Non-plain array prototype in ${label}`);
      }
      if (Object.getOwnPropertySymbols(obj).length > 0) {
        throw new TypeError(`${label} must not contain symbol keys`);
      }
      const n = obj.length;
      for (const key of Object.getOwnPropertyNames(obj)) {
        if (key === 'length') continue;
        const idx = Number(key);
        if (!Number.isSafeInteger(idx) || idx < 0 || idx >= n || String(idx) !== key) {
          throw new TypeError(`Unexpected extra property ${key} in ${label}`);
        }
      }
      if (n > 1) addBytes(n - 1);
      for (let i = n - 1; i >= 0; i--) {
        if (!Object.prototype.hasOwnProperty.call(obj, i)) {
          throw new TypeError(`Sparse array hole not allowed in ${label}`);
        }
        const desc = Object.getOwnPropertyDescriptor(obj, i);
        if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
          throw new TypeError(`Accessor property not allowed in ${label}`);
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
      const desc = Object.getOwnPropertyDescriptor(obj, k);
      if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
        throw new TypeError(`Accessor property ${k} is not allowed in ${label}`);
      }
      if (desc.value === undefined) continue;
      if (emitted > 0) addBytes(1);
      emitted++;
      addJsonStringBytes(k);
      addBytes(1);
      stack.push(desc.value);
    }
  }
}

/**
 * Parses a JSON-string wire payload (checking UTF-8 byte ceiling before `JSON.parse`)
 * OR validates a plain JS object payload against the exact same byte ceiling with zero allocations.
 */
export function assertWirePayloadByteBudget(
  raw: unknown,
  maxBytes: number,
  label: string,
): unknown {
  if (typeof raw === 'string') {
    const byteLength = Buffer.byteLength(raw, 'utf8');
    if (byteLength > maxBytes) {
      throw new RangeError(`${label} (${byteLength} bytes) exceeds limit ${maxBytes}`);
    }
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new TypeError(
        `Malformed JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  assertObjectByteBudget(raw, maxBytes, label);
  return raw;
}
