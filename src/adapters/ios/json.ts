import { validateLayoutMargins } from '../../core/guidelines.js';
import type { LayoutMargins } from '../../core/types/bounds.js';
import {
  parseNativeTypographyObject,
  parseNativeVisualBoundsObject,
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
  const candidate = (obj.rect ?? obj.frame ?? obj.bounds) as Record<string, unknown> | undefined;
  if (candidate && typeof candidate === 'object') {
    const x = Number(candidate.x ?? candidate.left);
    const y = Number(candidate.y ?? candidate.top);
    const width = Number(
      candidate.width ??
        (candidate.right !== undefined && candidate.left !== undefined
          ? Number(candidate.right) - Number(candidate.left)
          : NaN),
    );
    const height = Number(
      candidate.height ??
        (candidate.bottom !== undefined && candidate.top !== undefined
          ? Number(candidate.bottom) - Number(candidate.top)
          : NaN),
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
  const rawType = String(obj.type ?? obj.role ?? obj.className ?? 'Other');
  const rawChildren = Array.isArray(obj.children)
    ? obj.children
    : Array.isArray(obj.elements)
      ? obj.elements
      : [];
  const children: NormalizedIosNode[] = [];
  const prunedBeforeChildren = state.prunedSubtrees;
  for (let i = 0; i < rawChildren.length; i++) {
    if (state.count >= MAX_TREE_NODES) {
      state.prunedSubtrees += rawChildren.length - i;
      state.truncated = true;
      break;
    }
    const norm = normalizeJsonNode(rawChildren[i], state, depth + 1);
    if (norm) children.push(norm);
  }
  const prunedDescendants = state.prunedSubtrees - prunedBeforeChildren;

  const visVal = obj.isVisible ?? obj.visible;
  const visible =
    visVal === undefined
      ? true
      : visVal === true || visVal === 1 || visVal === '1' || visVal === 'true';

  const enabledVal = obj.isEnabled ?? obj.enabled;
  const enabled =
    enabledVal === undefined
      ? true
      : enabledVal === true || enabledVal === 1 || enabledVal === '1' || enabledVal === 'true';

  const selectedVal = obj.isSelected ?? obj.selected;
  const selected =
    selectedVal === undefined
      ? undefined
      : selectedVal === true || selectedVal === 1 || selectedVal === '1' || selectedVal === 'true';
  const focusedVal = obj.hasFocus ?? obj.focused;
  const focused =
    focusedVal === undefined
      ? undefined
      : focusedVal === true || focusedVal === 1 || focusedVal === '1' || focusedVal === 'true';
  const isOpaque = obj.isOpaque === true || obj.opaque === true ? true : undefined;
  const typography = parseNativeTypographyObject(obj.typography, 1);
  const visualFrame =
    parseNativeVisualBoundsObject(obj.visualFrame, 1) ??
    parseNativeVisualBoundsObject(obj.visualBounds, 1);

  const name = String(obj.AXUniqueId ?? obj.identifier ?? obj.name ?? '').trim();
  const label = String(obj.AXLabel ?? obj.label ?? obj.title ?? '').trim();
  const value = String(obj.AXValue ?? obj.value ?? '').trim();

  return {
    type: rawType,
    name,
    label,
    value,
    visible,
    enabled,
    ...(selected !== undefined ? { selected } : {}),
    ...(focused !== undefined ? { focused } : {}),
    ...(isOpaque ? { isOpaque: true } : {}),
    ...(typography ? { typography } : {}),
    ...(visualFrame ? { visualFrame } : {}),
    frame: extractFrameFromJson(obj),
    children,
    ...(prunedDescendants > 0 ? { prunedDescendants } : {}),
  };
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
  if (margins !== undefined) validateLayoutMargins(margins);
  const result = (roots: NormalizedIosNode[], prunedSubtrees = 0, truncated = false) => ({
    roots,
    layoutMargins: margins,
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
    return normalizeIosInput(JSON.parse(trimmed), margins);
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
      const n = normalizeJsonNode(raw[i], state, 0);
      if (n) out.push(n);
    }
    return result(out, state.prunedSubtrees, state.truncated);
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.layoutMargins !== undefined) {
      validateLayoutMargins(obj.layoutMargins);
      margins ??= obj.layoutMargins;
    }
    if (obj.value && typeof obj.value === 'object') {
      return normalizeIosInput(obj.value, margins);
    }
    const single = normalizeJsonNode(obj, state, 0);
    return result(single ? [single] : [], state.prunedSubtrees, state.truncated);
  }
  return result([]);
}
