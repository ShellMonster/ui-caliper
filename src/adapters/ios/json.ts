import { validateLayoutMargins } from '../../core/guidelines.js';
import type { LayoutMargins } from '../../core/types/bounds.js';
import {
  isExplicitlyOpaqueNativeColor,
  parseNativeColorAlpha,
  parseNativeTypographyObject,
  parseNativeVisualBoundsObject,
  readOwnDataProp,
} from '../native-typography.js';
import {
  MAX_IOS_TREE_BYTES,
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  type NormalizedIosNode,
} from './types.js';
import { parseWdaXml } from './xml.js';

function extractFrameFromJson(
  obj: Record<string, unknown>,
): { x: number; y: number; width: number; height: number } | null {
  const rawCand =
    readOwnDataProp(obj, 'rect') ??
    readOwnDataProp(obj, 'frame') ??
    readOwnDataProp(obj, 'bounds');
  if (rawCand && typeof rawCand === 'object' && !Array.isArray(rawCand)) {
    const candidate = rawCand as Record<string, unknown>;
    const x = Number(readOwnDataProp(candidate, 'x') ?? readOwnDataProp(candidate, 'left'));
    const y = Number(readOwnDataProp(candidate, 'y') ?? readOwnDataProp(candidate, 'top'));
    const rawW = readOwnDataProp(candidate, 'width');
    const rawR = readOwnDataProp(candidate, 'right');
    const rawL = readOwnDataProp(candidate, 'left');
    const rawH = readOwnDataProp(candidate, 'height');
    const rawB = readOwnDataProp(candidate, 'bottom');
    const rawT = readOwnDataProp(candidate, 'top');
    const width = Number(
      rawW ?? (rawR !== undefined && rawL !== undefined ? Number(rawR) - Number(rawL) : NaN),
    );
    const height = Number(
      rawH ?? (rawB !== undefined && rawT !== undefined ? Number(rawB) - Number(rawT) : NaN),
    );
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return { x, y, width, height };
    }
  }
  return null;
}

function normalizeJsonNode(
  raw: unknown,
  state: { count: number; prunedSubtrees: number; truncated: boolean },
  depth: number,
): NormalizedIosNode | null {
  if (!raw || typeof raw !== 'object') return null;
  if (depth >= MAX_TREE_DEPTH || state.count >= MAX_TREE_NODES) {
    state.prunedSubtrees++;
    state.truncated = true;
    return null;
  }
  state.count++;

  const obj = raw as Record<string, unknown>;
  const rawType = String(
    readOwnDataProp(obj, 'type') ??
      readOwnDataProp(obj, 'role') ??
      readOwnDataProp(obj, 'className') ??
      'Other',
  );
  const c1 = readOwnDataProp(obj, 'children');
  const c2 = readOwnDataProp(obj, 'elements');
  const rawChildren = Array.isArray(c1) ? c1 : Array.isArray(c2) ? c2 : [];
  const children: NormalizedIosNode[] = [];
  const prunedBeforeChildren = state.prunedSubtrees;
  for (let i = 0; i < rawChildren.length; i++) {
    if (state.count >= MAX_TREE_NODES) {
      state.prunedSubtrees += rawChildren.length - i;
      state.truncated = true;
      break;
    }
    const rawChild = readOwnDataProp(rawChildren as unknown as Record<string, unknown>, String(i));
    const norm = normalizeJsonNode(rawChild, state, depth + 1);
    if (norm) children.push(norm);
  }
  const prunedDescendants = state.prunedSubtrees - prunedBeforeChildren;

  const visVal = readOwnDataProp(obj, 'isVisible') ?? readOwnDataProp(obj, 'visible');
  const visible =
    visVal === undefined
      ? true
      : visVal === true || visVal === 1 || visVal === '1' || visVal === 'true';

  const enabledVal = readOwnDataProp(obj, 'isEnabled') ?? readOwnDataProp(obj, 'enabled');
  const enabled =
    enabledVal === undefined
      ? true
      : enabledVal === true || enabledVal === 1 || enabledVal === '1' || enabledVal === 'true';

  const selectedVal = readOwnDataProp(obj, 'isSelected') ?? readOwnDataProp(obj, 'selected');
  const selected =
    selectedVal === undefined
      ? undefined
      : selectedVal === true || selectedVal === 1 || selectedVal === '1' || selectedVal === 'true';
  const focusedVal = readOwnDataProp(obj, 'hasFocus') ?? readOwnDataProp(obj, 'focused');
  const focused =
    focusedVal === undefined
      ? undefined
      : focusedVal === true || focusedVal === 1 || focusedVal === '1' || focusedVal === 'true';
  const bgColor = readOwnDataProp(obj, 'backgroundColor');
  const backgroundAlpha = parseNativeColorAlpha(bgColor, 'rgba');
  const rawNodeAlpha = readOwnDataProp(obj, 'alpha') ?? readOwnDataProp(obj, 'opacity');
  const parsedNodeAlpha =
    typeof rawNodeAlpha === 'number'
      ? rawNodeAlpha
      : typeof rawNodeAlpha === 'string' && rawNodeAlpha.trim() !== ''
        ? Number(rawNodeAlpha.trim())
        : undefined;
  const nodeAlpha =
    parsedNodeAlpha !== undefined &&
    Number.isFinite(parsedNodeAlpha) &&
    parsedNodeAlpha >= 0 &&
    parsedNodeAlpha <= 1
      ? parsedNodeAlpha
      : undefined;
  const isOpaque =
    (readOwnDataProp(obj, 'isOpaque') === true ||
      readOwnDataProp(obj, 'opaque') === true ||
      isExplicitlyOpaqueNativeColor(bgColor, 'rgba')) &&
    (nodeAlpha === undefined || nodeAlpha >= 1)
      ? true
      : undefined;
  const typography = parseNativeTypographyObject(readOwnDataProp(obj, 'typography'), 1);
  const visualFrame =
    parseNativeVisualBoundsObject(readOwnDataProp(obj, 'visualFrame'), 1) ??
    parseNativeVisualBoundsObject(readOwnDataProp(obj, 'visualBounds'), 1);

  const name = String(
    readOwnDataProp(obj, 'AXUniqueId') ??
      readOwnDataProp(obj, 'identifier') ??
      readOwnDataProp(obj, 'name') ??
      '',
  ).trim();
  const label = String(
    readOwnDataProp(obj, 'AXLabel') ??
      readOwnDataProp(obj, 'label') ??
      readOwnDataProp(obj, 'title') ??
      '',
  ).trim();
  const value = String(
    readOwnDataProp(obj, 'AXValue') ?? readOwnDataProp(obj, 'value') ?? '',
  ).trim();
  const rawBundleId =
    readOwnDataProp(obj, 'bundleId') ??
    readOwnDataProp(obj, 'bundleID') ??
    readOwnDataProp(obj, 'bundle_id') ??
    readOwnDataProp(obj, 'AXBundleId') ??
    readOwnDataProp(obj, 'CFBundleIdentifier');
  const bundleId = typeof rawBundleId === 'string' && rawBundleId.trim() ? rawBundleId.trim() : undefined;

  return {
    type: rawType,
    name,
    label,
    value,
    ...(bundleId ? { bundleId } : {}),
    visible,
    enabled,
    ...(selected !== undefined ? { selected } : {}),
    ...(focused !== undefined ? { focused } : {}),
    ...(isOpaque ? { isOpaque: true } : {}),
    ...(backgroundAlpha !== undefined ? { backgroundAlpha } : {}),
    ...(nodeAlpha !== undefined ? { nodeAlpha } : {}),
    ...(typography ? { typography } : {}),
    ...(visualFrame ? { visualFrame } : {}),
    frame: extractFrameFromJson(obj),
    children,
    ...(prunedDescendants > 0 ? { prunedDescendants } : {}),
  };
}

const LAYOUT_MARGIN_KEYS = ['left', 'right', 'top', 'bottom', 'source'] as const;
const LAYOUT_MARGIN_KEY_SET = new Set<string>(LAYOUT_MARGIN_KEYS);

function extractOwnLayoutMargins(raw: unknown): LayoutMargins {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw))
  ) {
    throw new TypeError('layoutMargins must be an object');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!LAYOUT_MARGIN_KEY_SET.has(key)) {
      throw new TypeError(`Unknown field layoutMargins.${key}`);
    }
  }
  const clean: Record<string, unknown> = {};
  for (const key of LAYOUT_MARGIN_KEYS) {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc && 'value' in desc) {
      clean[key] = desc.value;
    }
  }
  validateLayoutMargins(clean);
  return clean;
}

export function normalizeIosInput(
  raw: unknown,
  margins?: LayoutMargins,
): {
  roots: NormalizedIosNode[];
  layoutMargins?: LayoutMargins;
  prunedSubtrees: number;
  truncated: boolean;
} {
  let cleanMargins = margins !== undefined ? extractOwnLayoutMargins(margins) : undefined;
  const result = (roots: NormalizedIosNode[], prunedSubtrees = 0, truncated = false) => ({
    roots,
    layoutMargins: cleanMargins,
    prunedSubtrees,
    truncated,
  });
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_IOS_TREE_BYTES) {
      throw new RangeError(`iOS tree payload exceeds size limit ${MAX_IOS_TREE_BYTES} bytes`);
    }
    const trimmed = raw.trim();
    if (!trimmed) return result([]);
    if (trimmed.startsWith('<')) {
      return result(parseWdaXml(trimmed));
    }
    return normalizeIosInput(JSON.parse(trimmed), cleanMargins);
  }
  const state = { count: 0, prunedSubtrees: 0, truncated: false };
  if (Array.isArray(raw)) {
    const out: NormalizedIosNode[] = [];
    for (let i = 0; i < raw.length; i++) {
      if (state.count >= MAX_TREE_NODES) {
        state.prunedSubtrees += raw.length - i;
        state.truncated = true;
        break;
      }
      const rawItem = readOwnDataProp(raw as unknown as Record<string, unknown>, String(i));
      const n = normalizeJsonNode(rawItem, state, 0);
      if (n) out.push(n);
    }
    return result(out, state.prunedSubtrees, state.truncated);
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const rawMargins = readOwnDataProp(obj, 'layoutMargins');
    if (rawMargins !== undefined) {
      const sanitizedMargins = extractOwnLayoutMargins(rawMargins);
      cleanMargins ??= sanitizedMargins;
    }
    const rawValue = readOwnDataProp(obj, 'value');
    if (rawValue && typeof rawValue === 'object') {
      return normalizeIosInput(rawValue, cleanMargins);
    }
    const single = normalizeJsonNode(obj, state, 0);
    return result(single ? [single] : [], state.prunedSubtrees, state.truncated);
  }
  return result([]);
}
