import { FORBIDDEN_OBJECT_KEYS } from './types.js';
import { isPlainObject, normalizeHexColor } from './validate.js';

export const DTCG_FORMAT_VERSION = '2025.10';
export const MAX_DTCG_DEPTH = 32;
export const MAX_DTCG_TOKENS = 4_096;
export const MAX_DTCG_EXPANSIONS = 8_192;

const FORBIDDEN_KEYS = FORBIDDEN_OBJECT_KEYS;
const SUPPORTED_TYPES: ReadonlySet<string> = new Set(['dimension', 'color', 'typography']);
const SUPPORTED_DIM_UNITS: ReadonlySet<string> = new Set(['px', 'rem']);
const UNSUPPORTED_COMPOSITE_TYPES: ReadonlySet<string> = new Set([
  'shadow',
  'border',
  'transition',
  'gradient',
  'strokeStyle',
  'cubicBezier',
  'fontFamily',
  'fontWeight',
  'duration',
  'number',
]);

export type ResolvedDtcgToken =
  | Readonly<{
      path: string;
      type: 'dimension';
      value: number;
      unit: 'px' | 'rem';
    }>
  | Readonly<{
      path: string;
      type: 'color';
      colorSpace: 'srgb';
      components: readonly [number, number, number];
      alpha: number;
      /** Lowercase `#rrggbb` when opaque (`alpha === 1`), or `#rrggbbaa` when `alpha < 1`. */
      hex: string;
    }>
  | Readonly<{
      path: string;
      type: 'typography';
      fontSize: Readonly<{ value: number; unit: 'px' | 'rem' }>;
      fontWeight?: number;
      lineHeight?: number | Readonly<{ value: number; unit: 'px' | 'rem' }>;
    }>;

export interface ParsedDtcgTokens {
  readonly formatVersion: typeof DTCG_FORMAT_VERSION;
  readonly tokens: Readonly<Record<string, ResolvedDtcgToken>>;
  readonly stats: Readonly<{
    tokenCount: number;
    expansions: number;
  }>;
}

interface RawTokenEntry {
  readonly key: string;
  readonly path: string;
  readonly node: Record<string, unknown>;
  readonly inheritedType?: string;
}

interface MemoizedResolution {
  readonly token: ResolvedDtcgToken;
  /** Exact alias/ref hop count to a concrete literal token (order-independent depth guard). */
  readonly hopDepth: number;
}

function segmentKey(segments: readonly string[]): string {
  return JSON.stringify(segments);
}

function assertSafeKey(key: string, path: string): void {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new TypeError(`Forbidden prototype key "${key}" at ${path}`);
  }
  if (!key.startsWith('$') && (key.includes('{') || key.includes('}') || key.includes('.'))) {
    throw new RangeError(`Invalid DTCG token/group name "${key}" at ${path}`);
  }
}

function byteHex(v: number): string {
  const byte = Math.max(0, Math.min(255, Math.round(v * 255)));
  return byte.toString(16).padStart(2, '0');
}

function rgbaFloatToHex(r: number, g: number, b: number, alpha: number): string {
  const rgb = `#${byteHex(r)}${byteHex(g)}${byteHex(b)}`;
  return alpha >= 1 ? rgb : `${rgb}${byteHex(alpha)}`;
}

function parseColorValue(raw: unknown, path: string): Extract<ResolvedDtcgToken, { type: 'color' }> {
  if (!isPlainObject(raw)) {
    throw new TypeError(`DTCG 2025.10 color $value at "${path}" must be a color object`);
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key "${key}" at ${path}.$value`);
    }
    if (!['colorSpace', 'components', 'alpha', 'hex'].includes(key)) {
      throw new TypeError(`Unknown color property "${key}" at ${path}.$value`);
    }
  }
  if (raw.colorSpace !== 'srgb') {
    throw new RangeError(
      `Unsupported DTCG colorSpace "${String(raw.colorSpace)}" at "${path}" (only "srgb" is supported)`,
    );
  }
  if (!Array.isArray(raw.components) || raw.components.length !== 3) {
    throw new TypeError(`DTCG sRGB color at "${path}" requires exactly 3 numeric components`);
  }
  const comps: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const c = raw.components[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 1) {
      throw new RangeError(
        `DTCG sRGB component[${i}] at "${path}" must be a finite number in [0, 1]`,
      );
    }
    comps[i] = c;
  }
  let alpha = 1;
  if (raw.alpha !== undefined) {
    if (typeof raw.alpha !== 'number' || !Number.isFinite(raw.alpha) || raw.alpha < 0 || raw.alpha > 1) {
      throw new RangeError(`DTCG color alpha at "${path}" must be a finite number in [0, 1]`);
    }
    alpha = raw.alpha;
  }

  let hex: string;
  if (raw.hex !== undefined) {
    const baseHex = normalizeHexColor(raw.hex, `${path}.$value.hex`);
    const trimmedRawHex = typeof raw.hex === 'string' ? raw.hex.trim() : '';
    const rawHasExplicitAlpha = trimmedRawHex.length === 5 || trimmedRawHex.length === 9;
    const hr = Number.parseInt(baseHex.slice(1, 3), 16);
    const hg = Number.parseInt(baseHex.slice(3, 5), 16);
    const hb = Number.parseInt(baseHex.slice(5, 7), 16);
    const ha = baseHex.length === 9 ? Number.parseInt(baseHex.slice(7, 9), 16) : 255;
    const er = Math.max(0, Math.min(255, Math.round(comps[0] * 255)));
    const eg = Math.max(0, Math.min(255, Math.round(comps[1] * 255)));
    const eb = Math.max(0, Math.min(255, Math.round(comps[2] * 255)));
    const ea = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    if (Math.abs(hr - er) > 1 || Math.abs(hg - eg) > 1 || Math.abs(hb - eb) > 1) {
      throw new RangeError(
        `DTCG color at "${path}" has contradicting hex "${raw.hex}" vs sRGB components [${comps.join(', ')}]`,
      );
    }
    if (rawHasExplicitAlpha && Math.abs(ha - ea) > 1) {
      throw new RangeError(
        `DTCG color at "${path}" has contradicting hex alpha "${raw.hex}" vs alpha ${alpha}`,
      );
    }
    if (alpha < 1) {
      // Preserve explicit alpha channel so alpha=0 never collapses to an opaque 6-digit hex.
      const rgb6 = baseHex.slice(0, 7);
      hex = `${rgb6}${byteHex(alpha)}`;
    } else {
      hex = baseHex;
    }
  } else {
    hex = rgbaFloatToHex(comps[0], comps[1], comps[2], alpha);
  }

  return {
    path,
    type: 'color',
    colorSpace: 'srgb',
    components: comps,
    alpha,
    hex,
  };
}

function parseDimensionValue(
  raw: unknown,
  path: string,
): Extract<ResolvedDtcgToken, { type: 'dimension' }> {
  if (!isPlainObject(raw)) {
    throw new TypeError(`DTCG 2025.10 dimension $value at "${path}" must be a { value, unit } object`);
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key "${key}" at ${path}.$value`);
    }
    if (key !== 'value' && key !== 'unit') {
      throw new TypeError(`Unknown dimension property "${key}" at ${path}.$value`);
    }
  }
  if (typeof raw.value !== 'number' || !Number.isFinite(raw.value) || raw.value < 0) {
    throw new RangeError(`DTCG dimension value at "${path}" must be a finite non-negative number`);
  }
  if (typeof raw.unit !== 'string' || !SUPPORTED_DIM_UNITS.has(raw.unit)) {
    throw new RangeError(
      `Unsupported DTCG dimension unit "${String(raw.unit)}" at "${path}" (only "px" and "rem" are supported)`,
    );
  }
  return {
    path,
    type: 'dimension',
    value: raw.value,
    unit: raw.unit as 'px' | 'rem',
  };
}

function unescapeJsonPointerSegment(seg: string, ref: string, path: string): string {
  // RFC 6901 §3: ONLY `~0` and `~1` are valid tilde escape sequences.
  if (/~(?![01])/.test(seg)) {
    throw new RangeError(`Invalid tilde escape in JSON Pointer $ref "${ref}" at "${path}"`);
  }
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * Strictly parses a local RFC 6901 §6 URI Fragment JSON Pointer (`#/...`) into exact segment keys.
 * - Percent-decodes the fragment BEFORE splitting on `/` per RFC 6901 §6 (`#/a%2Fb` -> `["a", "b"]`).
 * - Rejects malformed percent-encoding and illegal `~` escapes (`~2`, trailing `~`).
 * - Dots inside a segment (e.g. `#/a.b`) stay a SINGLE segment `["a.b"]`.
 */
function resolveLocalJsonPointerSegments(ref: string, path: string): readonly string[] {
  if (!ref.startsWith('#/')) {
    throw new RangeError(
      `External or non-local JSON Pointer $ref "${ref}" at "${path}" is not allowed`,
    );
  }
  let pctDecodedFragment: string;
  try {
    pctDecodedFragment = decodeURIComponent(ref.slice(1));
  } catch {
    throw new RangeError(`Malformed percent-encoding in JSON Pointer $ref "${ref}" at "${path}"`);
  }
  if (!pctDecodedFragment.startsWith('/')) {
    throw new RangeError(`Invalid JSON Pointer $ref "${ref}" at "${path}"`);
  }
  const rawSegments = pctDecodedFragment.slice(1).split('/');
  if (rawSegments.length === 0 || rawSegments.length > MAX_DTCG_DEPTH) {
    throw new RangeError(`Invalid JSON Pointer $ref "${ref}" at "${path}"`);
  }
  const decoded: string[] = [];
  for (const rawSeg of rawSegments) {
    const seg = unescapeJsonPointerSegment(rawSeg, ref, path);
    if (!seg || FORBIDDEN_KEYS.has(seg)) {
      throw new RangeError(`Forbidden or empty segment in $ref "${ref}" at "${path}"`);
    }
    decoded.push(seg);
  }
  if (decoded[decoded.length - 1] === '$value') {
    decoded.pop();
  }
  if (decoded.length === 0) {
    throw new RangeError(`Invalid JSON Pointer $ref "${ref}" at "${path}"`);
  }
  return decoded;
}

function extractAliasTargetSegments(value: unknown, path: string): readonly string[] | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const aliasMatch = /^\{([^{}]+)\}$/.exec(trimmed);
    if (aliasMatch) {
      const target = aliasMatch[1].trim();
      if (!target) throw new RangeError(`Empty alias reference at "${path}"`);
      const segs = target.split('.');
      for (const seg of segs) {
        if (!seg || FORBIDDEN_KEYS.has(seg)) {
          throw new RangeError(`Invalid alias reference "${value}" at "${path}"`);
        }
      }
      return segs;
    }
    return null;
  }
  if (isPlainObject(value) && Object.hasOwn(value, '$ref')) {
    const keys = Object.keys(value);
    if (keys.length !== 1 || typeof value.$ref !== 'string') {
      throw new TypeError(`Invalid $ref object at "${path}"`);
    }
    return resolveLocalJsonPointerSegments(value.$ref, path);
  }
  return null;
}

/**
 * Parses and resolves the strict W3C DTCG Format 2025.10 + Color 2025.10 subset:
 * - Supports: `dimension` (`px` | `rem`), `color` (`srgb` preserving alpha), inherited `$type`,
 *   `$value`, `$root`, curly-brace `{alias}` references, and strict RFC 6901 local JSON Pointer `$ref`.
 * - Rejects: `$extends`, hybrid `$ref`+`$value`, composite types, external `$ref`, cycles
 *   (3-color DFS), alias chains > `MAX_DTCG_DEPTH` hops (order-independent!), prototype keys,
 *   unknown units, and excessive expansion.
 */
export function parseDtcgTokens(raw: unknown): ParsedDtcgTokens {
  if (!isPlainObject(raw)) {
    throw new TypeError('DTCG document root must be a plain object');
  }

  const rawEntries = new Map<string, RawTokenEntry>();
  const groupRoots = new Map<string, string>();

  function collect(
    node: Record<string, unknown>,
    segments: readonly string[],
    inheritedType: string | undefined,
    depth: number,
  ): void {
    if (depth > MAX_DTCG_DEPTH) {
      throw new RangeError(`DTCG nesting depth exceeded limit of ${MAX_DTCG_DEPTH}`);
    }
    const curPath = segments.join('.') || '<root>';

    if (Object.hasOwn(node, '$extends')) {
      throw new RangeError(`Unsupported DTCG "$extends" at "${curPath}"`);
    }

    let currentType = inheritedType;
    if (Object.hasOwn(node, '$type')) {
      if (typeof node.$type !== 'string') {
        throw new TypeError(`DTCG "$type" at "${curPath}" must be a string`);
      }
      if (UNSUPPORTED_COMPOSITE_TYPES.has(node.$type) || !SUPPORTED_TYPES.has(node.$type)) {
        throw new RangeError(
          `Unsupported DTCG token $type "${node.$type}" at "${curPath}" (supported: dimension, color, typography)`,
        );
      }
      currentType = node.$type;
    }

    const hasValue = Object.hasOwn(node, '$value');
    const hasRef = Object.hasOwn(node, '$ref');

    if (hasValue && hasRef) {
      throw new TypeError(
        `DTCG token at "${curPath}" cannot combine both "$ref" and "$value"`,
      );
    }

    if (hasValue || hasRef) {
      if (segments.length === 0) {
        throw new TypeError('DTCG root cannot itself be a token');
      }
      for (const k of Object.keys(node)) {
        assertSafeKey(k, curPath);
        if (!k.startsWith('$')) {
          throw new TypeError(`DTCG token at "${curPath}" cannot contain child group key "${k}"`);
        }
        if (k === '$extends') {
          throw new RangeError(`Unsupported DTCG "$extends" at "${curPath}"`);
        }
      }
      if (rawEntries.size >= MAX_DTCG_TOKENS) {
        throw new RangeError(`DTCG token count exceeded limit of ${MAX_DTCG_TOKENS}`);
      }
      const key = segmentKey(segments);
      rawEntries.set(key, { key, path: curPath, node, inheritedType: currentType });
      return;
    }

    for (const key of Object.keys(node)) {
      assertSafeKey(key, curPath);
      if (key === '$root') {
        const rootChild = node.$root;
        if (!isPlainObject(rootChild)) {
          throw new TypeError(`DTCG "$root" at "${curPath}" must be a token object`);
        }
        if (segments.length === 0) {
          throw new TypeError('DTCG "$root" is only valid inside a named group');
        }
        const rootSegs = [...segments, '$root'];
        groupRoots.set(segmentKey(segments), segmentKey(rootSegs));
        collect(rootChild, rootSegs, currentType, depth + 1);
        continue;
      }
      if (key.startsWith('$')) {
        if (
          key !== '$type' &&
          key !== '$description' &&
          key !== '$deprecated' &&
          key !== '$extensions'
        ) {
          throw new TypeError(`Unknown DTCG reserved property "${key}" at "${curPath}"`);
        }
        continue;
      }
      const child = node[key];
      if (!isPlainObject(child)) {
        throw new TypeError(`DTCG member "${curPath}.${key}" must be an object`);
      }
      collect(child, [...segments, key], currentType, depth + 1);
    }
  }

  collect(raw, [], undefined, 0);

  // 3-color DFS: 0 = white, 1 = gray, 2 = black
  const colorState = new Map<string, 0 | 1 | 2>();
  const memo = new Map<string, MemoizedResolution>();
  let expansions = 0;

  function resolveEntry(targetSegments: readonly string[], stack: string[]): MemoizedResolution {
    const requestedKey = segmentKey(targetSegments);
    const canonicalKey = rawEntries.has(requestedKey)
      ? requestedKey
      : (groupRoots.get(requestedKey) ?? requestedKey);

    const existing = memo.get(canonicalKey);
    if (existing) {
      if (stack.length + existing.hopDepth > MAX_DTCG_DEPTH) {
        throw new RangeError(`DTCG reference chain depth exceeded limit of ${MAX_DTCG_DEPTH}`);
      }
      return existing;
    }

    const entry = rawEntries.get(canonicalKey);
    if (!entry) {
      throw new RangeError(`Unresolved DTCG reference "${targetSegments.join('.')}"`);
    }

    const state = colorState.get(canonicalKey) ?? 0;
    if (state === 1) {
      throw new RangeError(
        `Circular DTCG reference detected: ${[...stack, entry.path].join(' -> ')}`,
      );
    }
    if (stack.length > MAX_DTCG_DEPTH) {
      throw new RangeError(`DTCG reference chain depth exceeded limit of ${MAX_DTCG_DEPTH}`);
    }
    expansions++;
    if (expansions > MAX_DTCG_EXPANSIONS) {
      throw new RangeError(`DTCG reference expansion budget exceeded (${MAX_DTCG_EXPANSIONS})`);
    }

    colorState.set(canonicalKey, 1);
    stack.push(entry.path);

    const { node, inheritedType } = entry;
    let resolved: ResolvedDtcgToken;
    let hopDepth = 0;

    if (Object.hasOwn(node, '$ref')) {
      if (typeof node.$ref !== 'string') {
        throw new TypeError(`DTCG "$ref" at "${entry.path}" must be a string`);
      }
      const nextSegs = resolveLocalJsonPointerSegments(node.$ref, entry.path);
      const targetRes = resolveEntry(nextSegs, stack);
      hopDepth = targetRes.hopDepth + 1;
      if (hopDepth > MAX_DTCG_DEPTH) {
        throw new RangeError(`DTCG reference chain depth exceeded limit of ${MAX_DTCG_DEPTH}`);
      }
      if (inheritedType && targetRes.token.type !== inheritedType) {
        throw new TypeError(
          `DTCG type mismatch at "${entry.path}": expected "${inheritedType}", got "${targetRes.token.type}"`,
        );
      }
      resolved = { ...targetRes.token, path: entry.path };
    } else {
      const rawVal = node.$value;
      const aliasSegs = extractAliasTargetSegments(rawVal, entry.path);
      if (aliasSegs !== null) {
        const targetRes = resolveEntry(aliasSegs, stack);
        hopDepth = targetRes.hopDepth + 1;
        if (hopDepth > MAX_DTCG_DEPTH) {
          throw new RangeError(`DTCG reference chain depth exceeded limit of ${MAX_DTCG_DEPTH}`);
        }
        if (inheritedType && targetRes.token.type !== inheritedType) {
          throw new TypeError(
            `DTCG type mismatch at "${entry.path}": expected "${inheritedType}", got "${targetRes.token.type}"`,
          );
        }
        resolved = { ...targetRes.token, path: entry.path };
      } else {
        if (!inheritedType) {
          throw new TypeError(
            `DTCG token at "${entry.path}" is missing an explicit or inherited "$type"`,
          );
        }
        if (inheritedType === 'dimension') {
          resolved = parseDimensionValue(rawVal, entry.path);
        } else if (inheritedType === 'color') {
          resolved = parseColorValue(rawVal, entry.path);
        } else {
          if (!isPlainObject(rawVal)) {
            throw new TypeError(`DTCG 2025.10 typography $value at "${entry.path}" must be a plain object`);
          }
          const allowedTypoKeys = new Set(['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight']);
          for (const key of Object.keys(rawVal)) {
            if (FORBIDDEN_KEYS.has(key)) {
              throw new TypeError(`Forbidden prototype key "${key}" at ${entry.path}.$value`);
            }
            if (!allowedTypoKeys.has(key)) {
              throw new TypeError(`Unknown typography property "${key}" at ${entry.path}.$value`);
            }
          }
          if (!Object.hasOwn(rawVal, 'fontSize')) {
            throw new TypeError(`DTCG typography token at "${entry.path}" requires "fontSize"`);
          }
          const fsAlias = extractAliasTargetSegments(rawVal.fontSize, `${entry.path}.$value.fontSize`);
          let fontSize: { value: number; unit: 'px' | 'rem' };
          if (fsAlias !== null) {
            const fsRes = resolveEntry(fsAlias, stack);
            hopDepth = Math.max(hopDepth, fsRes.hopDepth + 1);
            if (fsRes.token.type !== 'dimension') {
              throw new TypeError(
                `DTCG typography fontSize reference at "${entry.path}" must resolve to a dimension token`,
              );
            }
            fontSize = { value: fsRes.token.value, unit: fsRes.token.unit };
          } else {
            const fsParsed = parseDimensionValue(rawVal.fontSize, `${entry.path}.$value.fontSize`);
            fontSize = { value: fsParsed.value, unit: fsParsed.unit };
          }
          if (fontSize.value <= 0) {
            throw new RangeError(`DTCG typography fontSize at "${entry.path}" must be > 0`);
          }
          if (Object.hasOwn(rawVal, 'fontFamily') && rawVal.fontFamily !== undefined) {
            const ffAlias = extractAliasTargetSegments(rawVal.fontFamily, `${entry.path}.$value.fontFamily`);
            if (ffAlias !== null) {
              throw new TypeError(
                `DTCG typography fontFamily alias at "${entry.path}" is not supported`,
              );
            } else if (typeof rawVal.fontFamily === 'string') {
              if (!rawVal.fontFamily.trim()) {
                throw new RangeError(`DTCG typography fontFamily at "${entry.path}" must be a non-empty string`);
              }
            } else if (Array.isArray(rawVal.fontFamily)) {
              if (
                rawVal.fontFamily.length === 0 ||
                !rawVal.fontFamily.every((f) => typeof f === 'string' && f.trim().length > 0)
              ) {
                throw new TypeError(
                  `DTCG typography fontFamily array at "${entry.path}" must contain non-empty strings`,
                );
              }
            } else {
              throw new TypeError(
                `Invalid DTCG typography fontFamily at "${entry.path}": expected non-empty string or string[]`,
              );
            }
          }
          if (Object.hasOwn(rawVal, 'letterSpacing') && rawVal.letterSpacing !== undefined) {
            const lsAlias = extractAliasTargetSegments(rawVal.letterSpacing, `${entry.path}.$value.letterSpacing`);
            if (lsAlias !== null) {
              const lsRes = resolveEntry(lsAlias, stack);
              hopDepth = Math.max(hopDepth, lsRes.hopDepth + 1);
              if (lsRes.token.type !== 'dimension') {
                throw new TypeError(
                  `DTCG typography letterSpacing reference at "${entry.path}" must resolve to a dimension token`,
                );
              }
            } else if (isPlainObject(rawVal.letterSpacing)) {
              const lsObj = rawVal.letterSpacing;
              for (const k of Object.keys(lsObj)) {
                if (FORBIDDEN_KEYS.has(k)) {
                  throw new TypeError(`Forbidden prototype key "${k}" at ${entry.path}.$value.letterSpacing`);
                }
                if (k !== 'value' && k !== 'unit') {
                  throw new TypeError(`Unknown letterSpacing property "${k}" at ${entry.path}.$value.letterSpacing`);
                }
              }
              if (typeof lsObj.value !== 'number' || !Number.isFinite(lsObj.value)) {
                throw new RangeError(
                  `DTCG typography letterSpacing value at "${entry.path}" must be a finite number`,
                );
              }
              if (lsObj.unit !== 'px' && lsObj.unit !== 'rem' && lsObj.unit !== 'em') {
                throw new RangeError(
                  `Unsupported DTCG typography letterSpacing unit "${String(lsObj.unit)}" at "${entry.path}" (expected px, rem, or em)`,
                );
              }
            } else {
              throw new TypeError(
                `Invalid DTCG typography letterSpacing at "${entry.path}": expected a { value, unit } dimension object`,
              );
            }
          }
          let fontWeight: number | undefined;
          if (Object.hasOwn(rawVal, 'fontWeight') && rawVal.fontWeight !== undefined) {
            if (typeof rawVal.fontWeight === 'number') {
              if (!Number.isFinite(rawVal.fontWeight) || rawVal.fontWeight < 100 || rawVal.fontWeight > 1000) {
                throw new RangeError(`DTCG typography fontWeight at "${entry.path}" must be in [100, 1000]`);
              }
              fontWeight = rawVal.fontWeight;
            } else if (rawVal.fontWeight === 'normal') {
              fontWeight = 400;
            } else if (rawVal.fontWeight === 'bold') {
              fontWeight = 700;
            } else {
              throw new TypeError(`Invalid DTCG typography fontWeight at "${entry.path}"`);
            }
          }
          let lineHeight: number | { value: number; unit: 'px' | 'rem' } | undefined;
          if (Object.hasOwn(rawVal, 'lineHeight') && rawVal.lineHeight !== undefined) {
            if (typeof rawVal.lineHeight === 'number') {
              if (!Number.isFinite(rawVal.lineHeight) || rawVal.lineHeight <= 0 || rawVal.lineHeight > 10) {
                throw new RangeError(`DTCG typography lineHeight ratio at "${entry.path}" must be in (0, 10]`);
              }
              lineHeight = rawVal.lineHeight;
            } else {
              const lhParsed = parseDimensionValue(rawVal.lineHeight, `${entry.path}.$value.lineHeight`);
              if (lhParsed.value <= 0) {
                throw new RangeError(`DTCG typography lineHeight dimension at "${entry.path}" must be > 0`);
              }
              lineHeight = { value: lhParsed.value, unit: lhParsed.unit };
            }
          }
          resolved = {
            path: entry.path,
            type: 'typography',
            fontSize,
            ...(fontWeight !== undefined ? { fontWeight } : {}),
            ...(lineHeight !== undefined ? { lineHeight } : {}),
          };
        }
      }
    }

    stack.pop();
    colorState.set(canonicalKey, 2);
    const result: MemoizedResolution = { token: resolved, hopDepth };
    memo.set(canonicalKey, result);
    return result;
  }

  const tokens: Record<string, ResolvedDtcgToken> = Object.create(null);
  const sortedEntries = [...rawEntries.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  for (const entry of sortedEntries) {
    const segs = JSON.parse(entry.key) as string[];
    tokens[entry.path] = resolveEntry(segs, []).token;
  }

  return {
    formatVersion: DTCG_FORMAT_VERSION,
    tokens,
    stats: {
      tokenCount: sortedEntries.length,
      expansions,
    },
  };
}
