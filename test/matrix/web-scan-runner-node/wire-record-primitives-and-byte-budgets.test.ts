import { describe, expect, it } from 'vitest';
import {
  array,
  assertClosedPlainObject,
  assertDensePlainArray,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  boundedInt,
  box,
  count,
  finite,
  FORBIDDEN_WIRE_KEYS,
  oneOf,
  readOwnDataProp,
  record,
  rgb,
  side,
  source,
  string,
} from '../../../src/adapters/web/extractor/wire/record.js';
import { measureJsonStringUtf8Bytes } from '../../../src/adapters/web/extractor/wire/limits.js';
import { makeBox } from './_helpers.js';

describe('wire/record: prototype-safe primitives, closed records, dense arrays, and UTF-8 byte budgets', () => {
  it('validates primitive checkers, bounded counts/ints, enums, box geometry, and readOwnDataProp', () => {
    expect(string('ok', 'p')).toBe(true);
    expect(string(42, 'p')).toBe(false);
    expect(boolean(false, 'p')).toBe(true);
    expect(boolean('false', 'p')).toBe(false);
    expect(finite(3.14, 'p')).toBe(true);
    expect(finite(Number.NaN, 'p')).toBe(false);
    expect(finite(Number.POSITIVE_INFINITY, 'p')).toBe(false);
    expect(count(0, 'p')).toBe(true);
    expect(count(-1, 'p')).toBe(false);
    expect(count(1.5, 'p')).toBe(false);

    const upTo10 = boundedCount(10);
    expect(upTo10(10, 'p')).toBe(true);
    expect(upTo10(11, 'p')).toBe(false);

    const byteCheck = boundedInt(0, 255);
    expect(byteCheck(0, 'p')).toBe(true);
    expect(byteCheck(255, 'p')).toBe(true);
    expect(byteCheck(-1, 'p')).toBe(false);
    expect(byteCheck(256, 'p')).toBe(false);

    const dirCheck = oneOf('ltr', 'rtl');
    expect(dirCheck('ltr', 'p')).toBe(true);
    expect(dirCheck('ttb', 'p')).toBe(false);
    expect(side('top', 'p')).toBe(true);
    expect(side('center', 'p')).toBe(false);
    expect(source('dom-layout', 'p')).toBe(true);
    expect(source('unknown', 'p')).toBe(false);
    expect(rgb([0, 128, 255], 'c')).toBe(true);
    expect(() => rgb([0, 128], 'c')).toThrow(RangeError);

    expect(box(makeBox(10, 20, 100, 40), 'b')).toBe(true);
    expect(() => box({ ...makeBox(10, 20, 100, 40), right: 999 }, 'b')).toThrow(RangeError);

    // readOwnDataProp never walks prototype chain and never invokes accessors
    const proto = { inherited: 'leak' };
    const obj = Object.create(proto) as Record<string, unknown>;
    obj.own = 'safe';
    let getterCalled = false;
    Object.defineProperty(obj, 'trap', {
      enumerable: true,
      get() {
        getterCalled = true;
        return 'boom';
      },
    });
    expect(readOwnDataProp<string>(obj, 'own')).toBe('safe');
    expect(readOwnDataProp<string>(obj, 'inherited')).toBeUndefined();
    expect(readOwnDataProp<string>(obj, 'trap')).toBeUndefined();
    expect(getterCalled).toBe(false);
  });

  it('rejects non-plain prototypes, Symbol keys, accessors, sparse holes, and extra array properties', () => {
    const numArr = array(finite, 4);
    expect(numArr([1, 2, 3], 'nums')).toBe(true);
    expect(() => numArr([1, 2, 3, 4, 5], 'nums')).toThrow(RangeError);

    // Sparse array hole rejected
    const sparse = [1, , 3];
    expect(() => numArr(sparse, 'nums')).toThrow(/Sparse array hole/);

    // Non-index extra property on array rejected
    const extraPropArr = Object.assign([1, 2], { extra: 'bad' });
    expect(() => numArr(extraPropArr, 'nums')).toThrow(/Unexpected extra property/);

    // Symbol property on array rejected
    const symArr = [1];
    (symArr as unknown as Record<symbol, unknown>)[Symbol('s')] = 1;
    expect(() => numArr(symArr, 'nums')).toThrow(/Unexpected symbol property/);

    // Accessor element on array rejected
    const accArr: unknown[] = [1];
    Object.defineProperty(accArr, 0, { get: () => 1, enumerable: true });
    expect(() => numArr(accArr, 'nums')).toThrow(/Accessor property/);

    // Custom Array subclass rejected
    class SubArray extends Array<number> {}
    const subArr = new SubArray();
    subArr.push(1, 2);
    expect(() => numArr(subArr, 'nums')).toThrow(/Non-plain array prototype/);

    // Closed record rejects unknown keys, symbols, accessors, and class instances
    const recCheck = record({ a: string }, { b: boolean });
    expect(recCheck({ a: 'hi', b: undefined }, 'r')).toBe(true);
    expect(recCheck(Object.assign(Object.create(null), { a: 'null-proto' }), 'r')).toBe(true);
    expect(() => recCheck({ a: 'hi', c: 1 }, 'r')).toThrow(/Invalid r\.c/);
    expect(recCheck(new Date(), 'r')).toBe(false);

    const symObj: Record<PropertyKey, unknown> = { a: 'hi' };
    symObj[Symbol('x')] = true;
    expect(() => recCheck(symObj, 'r')).toThrow(/Unexpected symbol property/);

    // Verify FORBIDDEN_WIRE_KEYS (SUT) equals the exact independent forbidden-key contract and blocks all 3 keys on null-proto objects
    const expectedForbiddenKeys = ['__proto__', 'constructor', 'prototype'];
    expect([...FORBIDDEN_WIRE_KEYS].sort()).toEqual(expectedForbiddenKeys);
    for (const key of expectedForbiddenKeys) {
      const protoKeyObj = Object.create(null) as Record<string, unknown>;
      protoKeyObj[key] = {};
      expect(() => assertClosedPlainObject(protoKeyObj, 'p', ['a', key])).toThrow(TypeError);
    }

    expect(assertDensePlainArray([1, 2], 'arr', 4)).toEqual([1, 2]);
    expect(() => assertDensePlainArray([1, 2, 3], 'arr', 2)).toThrow(TypeError);
  });

  it('enforces exact UTF-8 byte budgets for both string and object wire payloads', () => {
    // 3-byte UTF-8 CJK characters + 2 JSON quotes = 122 bytes
    const cjk = '测'.repeat(40);
    expect(measureJsonStringUtf8Bytes(cjk)).toBe(122);
    expect(() => assertWirePayloadByteBudget(JSON.stringify({ s: cjk }), 64, 'Test payload')).toThrow(
      RangeError,
    );
    expect(assertWirePayloadByteBudget(JSON.stringify({ ok: 1 }), 64, 'Test payload')).toEqual({ ok: 1 });

    // Object byte budget rejects large nested objects and circular structures safely
    expect(() => assertObjectByteBudget({ big: 'x'.repeat(200) }, 64, 'Obj payload')).toThrow(RangeError);
    expect(() => assertObjectByteBudget({ small: 1 }, 64, 'Obj payload')).not.toThrow();
  });
});
