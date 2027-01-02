export function assertStrictPlainObject(
  value: unknown,
  path: string,
  allowedKeys?: ReadonlySet<string>,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${path}: expected plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`${path}: prototype-inherited objects are forbidden`);
  }
  const names = Object.getOwnPropertyNames(value);
  for (const key of names) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !desc.enumerable || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`${path}.${key}: accessor or non-enumerable property is forbidden`);
    }
    if (allowedKeys && !allowedKeys.has(key)) {
      throw new TypeError(`${path}.${key}: unknown field is forbidden`);
    }
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path}: symbol properties are forbidden`);
  }
  return value as Record<string, unknown>;
}

export function assertStrictArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${path}: expected array`);
  }
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`${path}[${i}]: sparse slot or getter is forbidden`);
    }
  }
  return value;
}

export function assertNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${path}: expected non-empty string`);
  }
  return value;
}

export function assertFiniteNumber(
  value: unknown,
  path: string,
  min?: number,
  max?: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${path}: expected finite number`);
  }
  if (min !== undefined && value < min) {
    throw new RangeError(`${path}: expected >= ${min}, got ${value}`);
  }
  if (max !== undefined && value > max) {
    throw new RangeError(`${path}: expected <= ${max}, got ${value}`);
  }
  return value;
}

export function assertOwnDataTree(value: unknown, path: string): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    const arr = assertStrictArray(value, path);
    for (let i = 0; i < arr.length; i++) {
      assertOwnDataTree(arr[i], `${path}[${i}]`);
    }
    return;
  }
  const obj = assertStrictPlainObject(value, path);
  for (const key of Object.keys(obj)) {
    assertOwnDataTree(obj[key], `${path}.${key}`);
  }
}
