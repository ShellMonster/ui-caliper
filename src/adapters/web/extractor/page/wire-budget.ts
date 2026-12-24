import { MAX_WIRE_V2_EXTRA_BYTES } from '../wire/limits.js';

/**
 * Exact JSON-serialized UTF-8 byte counter matching `wire/record.ts`'s
 * `assertObjectByteBudget` (zero `JSON.stringify` allocations; accounts for JSON
 * escape expansion including `< 0x20` control chars = 6 bytes `\uXXXX` and lone
 * surrogates = 6 bytes). Used inside the browser extractor to enforce the 2 MiB
 * extra-section wire budget BEFORE emitting optional v2 columns.
 */
export const WIRE_V2_EXTRA_BUDGET_BYTES = MAX_WIRE_V2_EXTRA_BYTES - 64 * 1024;

export function measureJsonStringUtf8Bytes(str: string): number {
  let bytes = 2; // quotes
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) {
      if (
        c === 0x22 ||
        c === 0x5c ||
        c === 0x08 ||
        c === 0x09 ||
        c === 0x0a ||
        c === 0x0c ||
        c === 0x0d
      ) {
        bytes += 2;
      } else if (c < 0x20) {
        bytes += 6;
      } else {
        bytes += 1;
      }
    } else if (c < 0x800) {
      bytes += 2;
    } else if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
        } else {
          bytes += 6;
        }
      } else {
        bytes += 6;
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      bytes += 6;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Estimates exact JSON-serialized UTF-8 byte size of `value`, aborting early once
 * `bytes > limit` so giant structures never waste time scanning past the budget.
 */
export function measureJsonUtf8Bytes(root: unknown, limit: number): number {
  let bytes = 0;
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const val = stack.pop();
    if (val === null || val === undefined) {
      bytes += 4;
    } else if (typeof val === 'boolean') {
      bytes += val ? 4 : 5;
    } else if (typeof val === 'number') {
      bytes += Number.isFinite(val) ? String(val).length : 4;
    } else if (typeof val === 'string') {
      bytes += measureJsonStringUtf8Bytes(val);
    } else if (Array.isArray(val)) {
      bytes += 2 + Math.max(0, val.length - 1);
      for (let i = val.length - 1; i >= 0; i--) {
        stack.push(val[i]);
      }
    } else if (typeof val === 'object') {
      const keys = Object.keys(val as Record<string, unknown>);
      bytes += 2;
      let emitted = 0;
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        const v = (val as Record<string, unknown>)[k];
        if (v === undefined) continue;
        if (emitted > 0) bytes += 1;
        emitted++;
        bytes += measureJsonStringUtf8Bytes(k) + 1;
        stack.push(v);
      }
    }
    if (bytes > limit) return bytes;
  }
  return bytes;
}

export interface WireExtraBudget {
  readonly remaining: () => number;
  readonly charge: (value: unknown) => void;
  readonly trimArray: <T>(items: T[], channel: string, truncatedChannels: string[]) => T[];
  readonly fitOptional: <T>(
    value: T | undefined,
    channel: string,
    truncatedChannels: string[],
  ) => T | undefined;
}

export function createWireExtraBudget(
  maxBytes: number = WIRE_V2_EXTRA_BUDGET_BYTES,
  initialOverheadBytes = 4096,
): WireExtraBudget {
  let used = initialOverheadBytes;
  return {
    remaining: () => Math.max(0, maxBytes - used),
    charge: (value: unknown) => {
      used += measureJsonUtf8Bytes(value, maxBytes);
    },
    trimArray: <T>(items: T[], channel: string, truncatedChannels: string[]): T[] => {
      const kept: T[] = [];
      let arrBytes = 2;
      for (let i = 0; i < items.length; i++) {
        const rem = maxBytes - used - arrBytes;
        if (rem <= 0) {
          truncatedChannels.push(channel);
          break;
        }
        const itemBytes = measureJsonUtf8Bytes(items[i], rem + 1) + (kept.length > 0 ? 1 : 0);
        if (itemBytes > rem) {
          truncatedChannels.push(channel);
          break;
        }
        arrBytes += itemBytes;
        kept.push(items[i]);
      }
      used += arrBytes;
      return kept;
    },
    fitOptional: <T>(
      value: T | undefined,
      channel: string,
      truncatedChannels: string[],
    ): T | undefined => {
      if (value === undefined) return undefined;
      const rem = maxBytes - used;
      if (rem <= 0) {
        truncatedChannels.push(channel);
        return undefined;
      }
      const sz = measureJsonUtf8Bytes(value, rem + 1);
      if (sz > rem) {
        truncatedChannels.push(channel);
        return undefined;
      }
      used += sz;
      return value;
    },
  };
}

