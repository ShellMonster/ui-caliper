export interface DeterministicRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, maxInclusive]. */
  nextInt(min: number, maxInclusive: number): number;
  /** Uniform float in [min, max). */
  nextFloat(min: number, max: number): number;
  /** Picks one item deterministically from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
  /** Creates an independent child RNG derived from current state + salt. */
  fork(salt: number | string): DeterministicRng;
}

function hashSeed(seed: number | string): number {
  if (typeof seed === 'number') {
    return (seed | 0) >>> 0;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG — identical sequence across all JS engines and OS platforms.
 */
export function createDeterministicRng(seed: number | string): DeterministicRng {
  let state = hashSeed(seed);

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    nextInt(min: number, maxInclusive: number): number {
      if (!Number.isInteger(min) || !Number.isInteger(maxInclusive) || maxInclusive < min) {
        throw new RangeError(`Invalid integer range [${min}, ${maxInclusive}]`);
      }
      return min + Math.floor(next() * (maxInclusive - min + 1));
    },
    nextFloat(min: number, max: number): number {
      if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
        throw new RangeError(`Invalid float range [${min}, ${max}]`);
      }
      return min + next() * (max - min);
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new RangeError('Cannot pick from an empty array');
      }
      return items[Math.floor(next() * items.length)];
    },
    fork(salt: number | string): DeterministicRng {
      const mixed = (hashSeed(salt) ^ Math.imul(state || 1, 2654435761)) >>> 0;
      return createDeterministicRng(mixed);
    },
  };
}

/**
 * Non-mutating deterministic Fisher-Yates shuffle.
 */
export function shuffleDeterministic<T>(items: readonly T[], seed: number | string): T[] {
  const copy = [...items];
  const rng = createDeterministicRng(seed);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Clones an object or array and installs an enumerable throwing getter at `prop`
 * to test hostile getter defense (e.g. own-data-descriptor guards).
 */
export function withThrowingGetter<T extends object>(
  target: T,
  prop: PropertyKey,
  errorMessage = `Hostile getter invoked for "${String(prop)}"`,
): T {
  const clone: T = Array.isArray(target)
    ? ([...target] as unknown as T)
    : Object.assign(Object.create(Object.getPrototypeOf(target)), target);
  Object.defineProperty(clone, prop, {
    enumerable: true,
    configurable: true,
    get() {
      throw new Error(errorMessage);
    },
  });
  return clone;
}

/**
 * Returns a fresh object/array whose prototype chain carries an inherited property `prop = value`,
 * without polluting `Object.prototype` or `Array.prototype` globally.
 */
export function withInheritedProp<T extends object>(
  target: T,
  prop: PropertyKey,
  value: unknown,
): T {
  if (Array.isArray(target)) {
    const customProto = Object.create(Array.prototype) as Record<PropertyKey, unknown>;
    Object.defineProperty(customProto, prop, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const clone = [...target];
    Object.setPrototypeOf(clone, customProto);
    return clone as unknown as T;
  }
  const proto = Object.create(Object.getPrototypeOf(target)) as Record<PropertyKey, unknown>;
  Object.defineProperty(proto, prop, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return Object.assign(Object.create(proto), target) as T;
}
