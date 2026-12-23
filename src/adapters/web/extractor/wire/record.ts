import { validateBoxRect } from '../../../../core/geometry.js';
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
export const oneOf = (...values: string[]): Check => (value) =>
  typeof value === 'string' && values.includes(value);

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
