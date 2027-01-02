import { describe, expect, it } from 'vitest';
import { measureJsonStringUtf8Bytes } from '../../../src/adapters/web/extractor/wire/limits.js';
import {
  array,
  assertClosedPlainObject,
  assertDensePlainArray,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boundedCount,
  boundedInt,
  box,
  oneOf,
  readOwnDataProp,
  record,
  rgb,
  side,
  source,
  string,
} from '../../../src/adapters/web/extractor/wire/record.js';

describe('extractor/wire/record & limits: prototype-safe validation, dense arrays, and exact UTF-8 byte budgets', () => {
  it('validates record, array, box, rgb, bounded counts, and rejects non-plain prototypes, accessors, symbols, and sparse holes', () => {
    expect(boundedCount(5)(0, 'c')).toBe(true);
    expect(boundedCount(5)(5, 'c')).toBe(true);
    expect(boundedCount(5)(6, 'c')).toBe(false);
    expect(boundedCount(5)(-1, 'c')).toBe(false);
    expect(boundedInt(-2, 2)(-2, 'i')).toBe(true);
    expect(boundedInt(-2, 2)(3, 'i')).toBe(false);
    expect(oneOf('a', 'b')('a', 'o')).toBe(true);
    expect(oneOf('a', 'b')('c', 'o')).toBe(false);
    expect(side('top', 's')).toBe(true);
    expect(side('center', 's')).toBe(false);
    expect(source('dom-paint', 'src')).toBe(true);
    expect(rgb([10, 20, 30], 'c')).toBe(true);
    expect(() => rgb([10, 20], 'c')).toThrow(RangeError);

    expect(
      box({ left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40, midX: 60, midY: 40 }, 'b'),
    ).toBe(true);
    // Geometrically inconsistent BoxRect rejected by validateBoxRect
    expect(() =>
      box({ left: 10, top: 20, right: 110, bottom: 60, width: 99, height: 40, midX: 60, midY: 40 }, 'b'),
    ).toThrow();

    // readOwnDataProp ignores inherited keys and getter accessors
    const proto = { inherited: 1 };
    const obj = Object.create(proto) as Record<string, unknown>;
    obj.own = 42;
    Object.defineProperty(obj, 'getter', { get: () => 99, enumerable: true });
    expect(readOwnDataProp(obj, 'own')).toBe(42);
    expect(readOwnDataProp(obj, 'inherited')).toBeUndefined();
    expect(readOwnDataProp(obj, 'getter')).toBeUndefined();

    // record() checks required & optional fields, accepts null-prototype, rejects unknown keys, symbols, getters, class instances
    const checkRec = record({ id: string }, { note: string });
    const nullProto = Object.assign(Object.create(null), { id: 'ok', note: undefined });
    expect(checkRec(nullProto, 'r')).toBe(true);
    expect(checkRec({ id: 'ok', note: 'hi' }, 'r')).toBe(true);
    expect(() => checkRec({ id: 'ok', extra: 'no' }, 'r')).toThrow(TypeError);
    expect(() => checkRec({ id: 'ok', [Symbol('s')]: 1 }, 'r')).toThrow(TypeError);
    class CustomBox { id = 'ok'; }
    expect(checkRec(new CustomBox(), 'r')).toBe(false);

    // array() rejects sparse arrays, extra non-index properties, symbols, and getter slots
    const checkArr = array(string, 3);
    expect(checkArr(['a', 'b'], 'arr')).toBe(true);
    const sparse = ['a', , 'c'];
    expect(() => checkArr(sparse, 'arr')).toThrow(TypeError);
    const withExtra = Object.assign(['a'], { foo: 1 });
    expect(() => checkArr(withExtra, 'arr')).toThrow(TypeError);
    const withGetter: unknown[] = ['a'];
    Object.defineProperty(withGetter, 0, { get: () => 'a', enumerable: true });
    expect(() => checkArr(withGetter, 'arr')).toThrow(TypeError);
  });

  it('enforces assertClosedPlainObject prototype-pollution guards and assertDensePlainArray invariants', () => {
    const allowed = new Set(['name', 'count']);
    const clean = { name: 'ok', count: 2 };
    expect(() => assertClosedPlainObject(clean, 'payload', allowed)).not.toThrow();

    // Prototype pollution keys (__proto__, constructor, prototype) are always rejected even if listed!
    const polluted = JSON.parse('{"__proto__":{"polluted":true}}');
    expect(() => assertClosedPlainObject(polluted, 'payload', new Set(['__proto__']))).toThrow(/Forbidden prototype key/);
    expect(() => assertClosedPlainObject({ constructor: 1 }, 'payload', new Set(['constructor']))).toThrow(/Forbidden prototype key/);
    expect(() => assertClosedPlainObject({ unknown: 1 }, 'payload', allowed)).toThrow(/Unknown wire field/);

    const getterObj = {};
    Object.defineProperty(getterObj, 'name', { get: () => 'trap', enumerable: true });
    expect(() => assertClosedPlainObject(getterObj, 'payload', allowed)).toThrow(/Accessor property/);

    expect(assertDensePlainArray([1, 'two', true], 'list', 3)).toEqual([1, 'two', true]);
    expect(() => assertDensePlainArray([1, 2, 3, 4], 'list', 3)).toThrow(TypeError);
    // eslint-disable-next-line no-sparse-arrays
    expect(() => assertDensePlainArray([1, , 3], 'list', 3)).toThrow(/sparse array hole/);
  });

  it('measures exact JSON UTF-8 byte lengths (escapes, control chars, CJK, emoji, lone surrogates) and enforces cyclic/getter-safe budgets', () => {
    const samples = [
      '',
      'hello',
      'quote"slash\\newline\ntab\t',
      'ctrl\x01\x1f',
      '中文测试',
      'emoji🚀pair',
      'lone\ud800high',
      'lone\udc00low',
    ];
    for (const s of samples) {
      const exact = Buffer.byteLength(JSON.stringify(s), 'utf8');
      expect(measureJsonStringUtf8Bytes(s)).toBe(exact);
    }
    // Early-exit maxRemaining returns > maxRemaining without scanning full string
    expect(measureJsonStringUtf8Bytes('a'.repeat(100), 10)).toBeGreaterThan(10);

    // Exact byte budget parity against JSON.stringify on nested payload
    const payload = {
      ok: true,
      miss: false,
      empty: null,
      skip: undefined,
      nums: [1, -42.5, Number.NaN],
      nested: { label: '中文"quote"\n' },
    };
    const exactBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    expect(() => assertObjectByteBudget(payload, exactBytes, 'p')).not.toThrow();
    expect(() => assertObjectByteBudget(payload, exactBytes - 1, 'p')).toThrow(RangeError);

    // Cyclic object & non-JSON value (function) & getter rejected safely
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    expect(() => assertObjectByteBudget(cyc, 1024, 'cyc')).toThrow(/cyclic/);
    expect(() => assertObjectByteBudget({ fn: () => 1 }, 1024, 'fn')).toThrow(/non-JSON/);

    // assertWirePayloadByteBudget handles JSON string ceiling + malformed JSON + object passthrough
    const jsonStr = JSON.stringify({ a: '中文' });
    const strBytes = Buffer.byteLength(jsonStr, 'utf8');
    expect(assertWirePayloadByteBudget(jsonStr, strBytes, 'w')).toEqual({ a: '中文' });
    expect(() => assertWirePayloadByteBudget(jsonStr, strBytes - 1, 'w')).toThrow(RangeError);
    expect(() => assertWirePayloadByteBudget('{bad json', 1024, 'w')).toThrow(/Malformed JSON/);
    expect(assertWirePayloadByteBudget({ a: 1 }, 64, 'w')).toEqual({ a: 1 });
  });
});
