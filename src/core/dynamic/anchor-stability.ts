import { median, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import { compareCanonicalStrings } from '../order.js';
import type { CoordUnit, LayoutDirection, ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';

export const MAX_ANCHOR_STABILITY_TARGETS = 16;
export const MAX_ANCHOR_LANDMARKS = 32;
export const MIN_STATIONARY_LANDMARKS = 2;

export const ANCHOR_IN_PLACE_TOLERANCE = 6;
export const ANCHOR_VERTICAL_PUSH_HORIZONTAL_TOLERANCE = 8;
export const CHROME_ANCHOR_X_JUMP_THRESHOLD = 4;
export const DISCLOSURE_HORIZONTAL_JUMP_THRESHOLD = 16;
export const DISCLOSURE_REVERSE_VERTICAL_JUMP_THRESHOLD = 12;
export const LANDMARK_CONSISTENCY_TOLERANCE = 2;

export type AnchorEdgeMode = 'start' | 'end' | 'center' | 'left' | 'right';
export type AnchorTargetRole = 'disclosure-toggle' | 'chrome-action' | 'declared-anchor';
export type AnchorScenario = 'disclosure' | 'keyboard' | 'general';

export interface AnchorLandmark {
  readonly id: string;
  readonly rect: BoxRect;
}

export interface AnchorTargetSnapshot {
  readonly stableKey: string;
  readonly atomId?: string;
  readonly selector: string;
  readonly label?: string;
  readonly roleKind?: AnchorTargetRole;
  /** Contracted logical or physical edge. Omitted means logical `'start'` with label-growth tolerance. */
  readonly anchorEdge?: AnchorEdgeMode;
  readonly rect: BoxRect;
  readonly containerHeight?: number;
}

export interface AnchorStateSnapshot {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly direction?: LayoutDirection;
  readonly unit: CoordUnit;
  readonly scrollX?: number;
  readonly scrollY?: number;
  readonly keyboardVisible?: boolean;
  readonly landmarks: readonly AnchorLandmark[];
  readonly anchors: readonly AnchorTargetSnapshot[];
}

export interface CompareAnchorStabilityInput {
  readonly stateA: AnchorStateSnapshot;
  readonly stateB: AnchorStateSnapshot;
  /** Optional restored state A' to confirm reversibility. */
  readonly stateAPrime?: AnchorStateSnapshot;
  readonly scenario?: AnchorScenario;
  readonly lang?: ReportLang;
}

export type AnchorDriftClassification =
  | 'disclosure-cross-axis-jump'
  | 'chrome-horizontal-jump'
  | 'anchor-drift';

export interface AnchorDriftItem {
  readonly stableKey: string;
  readonly selector: string;
  readonly label?: string;
  readonly roleKind: AnchorTargetRole;
  readonly anchorEdge: AnchorEdgeMode;
  readonly classification: AnchorDriftClassification;
  /** Residual horizontal displacement `(uB - uA)` after verified landmark translation deduction. */
  readonly deltaU: number;
  /** Residual vertical displacement `(vB - vA)` after verified landmark translation deduction. */
  readonly deltaV: number;
  readonly rawDeltaU: number;
  readonly rawDeltaV: number;
  readonly minEdgeDeltaX: number;
  readonly restoredVerified?: boolean;
  readonly message: string;
}

export type AnchorStabilitySkipReason =
  | 'insufficient-landmarks'
  | 'inconsistent-landmark-translation'
  | 'viewport-width-changed'
  | 'restoration-failed'
  | 'insufficient-anchors';

export interface AnchorStabilityComparison {
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly state: 'measured' | 'skipped';
  readonly skipReason?: AnchorStabilitySkipReason;
  readonly unit: CoordUnit;
  readonly direction: LayoutDirection;
  readonly landmarkCount: number;
  readonly verifiedTranslation: Readonly<{ readonly dx: number; readonly dy: number }>;
  readonly evaluatedAnchors: number;
  readonly ambiguousKeys: readonly string[];
  readonly drifts: readonly AnchorDriftItem[];
  readonly message: string;
}

function readOwn<T>(obj: unknown, key: string, path = key): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property "${path}" is not allowed`);
  }
  return desc.value as T;
}

function readOwnArrayItem<T>(arr: readonly unknown[], index: number, path: string): T {
  const desc = Object.getOwnPropertyDescriptor(arr, String(index));
  if (!desc) {
    throw new TypeError(`Missing or inherited array element at ${path}[${index}]`);
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor array element at ${path}[${index}] is not allowed`);
  }
  return desc.value as T;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function validateBox(raw: unknown, path: string): BoxRect {
  if (!isPlainObject(raw)) throw new TypeError(`${path} must be a plain object`);
  const left = readOwn<unknown>(raw, 'left');
  const top = readOwn<unknown>(raw, 'top');
  const right = readOwn<unknown>(raw, 'right');
  const bottom = readOwn<unknown>(raw, 'bottom');
  const width = readOwn<unknown>(raw, 'width');
  const height = readOwn<unknown>(raw, 'height');
  const midX = readOwn<unknown>(raw, 'midX');
  const midY = readOwn<unknown>(raw, 'midY');
  if (
    typeof left !== 'number' ||
    !Number.isFinite(left) ||
    typeof top !== 'number' ||
    !Number.isFinite(top) ||
    typeof right !== 'number' ||
    !Number.isFinite(right) ||
    typeof bottom !== 'number' ||
    !Number.isFinite(bottom) ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width < 0 ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height < 0
  ) {
    throw new RangeError(`${path} must contain finite non-negative BoxRect coordinates`);
  }
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: typeof midX === 'number' && Number.isFinite(midX) ? midX : (left + right) / 2,
    midY: typeof midY === 'number' && Number.isFinite(midY) ? midY : (top + bottom) / 2,
  };
}

const VALID_EDGES = new Set<string>(['start', 'end', 'center', 'left', 'right']);
const VALID_ROLES = new Set<string>(['disclosure-toggle', 'chrome-action', 'declared-anchor']);

interface ValidatedAnchorState {
  readonly state: AnchorStateSnapshot;
  readonly duplicateAnchorKeys: ReadonlySet<string>;
}

const MAX_RAW_ANCHOR_SCAN = MAX_ANCHOR_STABILITY_TARGETS * 16;

function validateState(raw: unknown, name: string): ValidatedAnchorState {
  if (!isPlainObject(raw)) throw new TypeError(`${name} must be a plain object`);
  const rawVp = readOwn<unknown>(raw, 'viewport', `${name}.viewport`);
  if (!isPlainObject(rawVp)) throw new TypeError(`${name}.viewport must be a plain object`);
  const width = readOwn<unknown>(rawVp, 'width', `${name}.viewport.width`);
  const height = readOwn<unknown>(rawVp, 'height', `${name}.viewport.height`);
  if (
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width <= 0 ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    throw new RangeError(`${name}.viewport width and height must be positive finite numbers`);
  }
  const unit = readOwn<unknown>(raw, 'unit', `${name}.unit`);
  if (unit !== 'px' && unit !== 'pt' && unit !== 'dp') {
    throw new RangeError(`${name}.unit must be "px", "pt", or "dp"`);
  }
  const direction = readOwn<unknown>(raw, 'direction', `${name}.direction`);
  if (direction !== undefined && direction !== 'ltr' && direction !== 'rtl') {
    throw new RangeError(`${name}.direction must be "ltr" or "rtl"`);
  }
  const rawLandmarks = readOwn<unknown>(raw, 'landmarks', `${name}.landmarks`);
  if (!Array.isArray(rawLandmarks)) throw new TypeError(`${name}.landmarks must be an array`);
  const landmarks: AnchorLandmark[] = [];
  const lmCap = Math.min(rawLandmarks.length, MAX_ANCHOR_LANDMARKS);
  for (let i = 0; i < lmCap; i++) {
    const item = readOwnArrayItem<unknown>(rawLandmarks, i, `${name}.landmarks`);
    if (!isPlainObject(item)) throw new TypeError(`${name}.landmarks[${i}] must be a plain object`);
    const id = readOwn<unknown>(item, 'id', `${name}.landmarks[${i}].id`);
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError(`${name}.landmarks[${i}].id must be a non-empty string`);
    }
    landmarks.push({
      id: id.trim(),
      rect: validateBox(readOwn<unknown>(item, 'rect', `${name}.landmarks[${i}].rect`), `${name}.landmarks[${i}].rect`),
    });
  }

  const rawAnchors = readOwn<unknown>(raw, 'anchors', `${name}.anchors`);
  if (!Array.isArray(rawAnchors)) throw new TypeError(`${name}.anchors must be an array`);
  // Scan all candidates (up to MAX_RAW_ANCHOR_SCAN) to detect duplicate keys BEFORE applying the
  // 16-unique-key cap so a trailing duplicate (e.g. 17th entry) is NEVER silently truncated away.
  const scanCap = Math.min(rawAnchors.length, MAX_RAW_ANCHOR_SCAN);
  const seenKeys = new Set<string>();
  const duplicateAnchorKeys = new Set<string>();
  const keptKeyOrder: string[] = [];
  const keptKeySet = new Set<string>();
  const anchors: AnchorTargetSnapshot[] = [];

  for (let i = 0; i < scanCap; i++) {
    const item = readOwnArrayItem<unknown>(rawAnchors, i, `${name}.anchors`);
    if (!isPlainObject(item)) throw new TypeError(`${name}.anchors[${i}] must be a plain object`);
    const rawKey = readOwn<unknown>(item, 'stableKey', `${name}.anchors[${i}].stableKey`);
    const selector = readOwn<unknown>(item, 'selector', `${name}.anchors[${i}].selector`);
    if (typeof rawKey !== 'string' || !rawKey.trim()) {
      throw new TypeError(`${name}.anchors[${i}].stableKey must be a non-empty string`);
    }
    if (typeof selector !== 'string' || !selector.trim()) {
      throw new TypeError(`${name}.anchors[${i}].selector must be a non-empty string`);
    }
    const stableKey = rawKey.trim();
    if (seenKeys.has(stableKey)) {
      duplicateAnchorKeys.add(stableKey);
    } else {
      seenKeys.add(stableKey);
    }

    const roleKind = readOwn<unknown>(item, 'roleKind', `${name}.anchors[${i}].roleKind`);
    if (roleKind !== undefined && (typeof roleKind !== 'string' || !VALID_ROLES.has(roleKind))) {
      throw new RangeError(`${name}.anchors[${i}].roleKind is invalid`);
    }
    const anchorEdge = readOwn<unknown>(item, 'anchorEdge', `${name}.anchors[${i}].anchorEdge`);
    if (anchorEdge !== undefined && (typeof anchorEdge !== 'string' || !VALID_EDGES.has(anchorEdge))) {
      throw new RangeError(`${name}.anchors[${i}].anchorEdge is invalid`);
    }
    const containerHeight = readOwn<unknown>(item, 'containerHeight', `${name}.anchors[${i}].containerHeight`);
    if (
      containerHeight !== undefined &&
      (typeof containerHeight !== 'number' || !Number.isFinite(containerHeight) || containerHeight < 0)
    ) {
      throw new RangeError(`${name}.anchors[${i}].containerHeight must be non-negative finite`);
    }
    const parsedRect = validateBox(
      readOwn<unknown>(item, 'rect', `${name}.anchors[${i}].rect`),
      `${name}.anchors[${i}].rect`,
    );

    if (!keptKeySet.has(stableKey)) {
      if (keptKeyOrder.length >= MAX_ANCHOR_STABILITY_TARGETS) {
        continue;
      }
      keptKeySet.add(stableKey);
      keptKeyOrder.push(stableKey);
    }
    if (keptKeySet.has(stableKey) && !duplicateAnchorKeys.has(stableKey)) {
      const atomIdVal = readOwn<unknown>(item, 'atomId', `${name}.anchors[${i}].atomId`);
      const labelVal = readOwn<unknown>(item, 'label', `${name}.anchors[${i}].label`);
      anchors.push({
        stableKey,
        atomId: typeof atomIdVal === 'string' ? atomIdVal : undefined,
        selector: selector.trim(),
        label: typeof labelVal === 'string' ? labelVal : undefined,
        roleKind: roleKind as AnchorTargetRole | undefined,
        anchorEdge: anchorEdge as AnchorEdgeMode | undefined,
        rect: parsedRect,
        containerHeight: containerHeight as number | undefined,
      });
    }
  }

  const scrollX = readOwn<unknown>(raw, 'scrollX', `${name}.scrollX`);
  const scrollY = readOwn<unknown>(raw, 'scrollY', `${name}.scrollY`);
  return {
    state: {
      viewport: { width, height },
      direction: direction as LayoutDirection | undefined,
      unit,
      scrollX: typeof scrollX === 'number' && Number.isFinite(scrollX) ? scrollX : undefined,
      scrollY: typeof scrollY === 'number' && Number.isFinite(scrollY) ? scrollY : undefined,
      keyboardVisible: readOwn<unknown>(raw, 'keyboardVisible', `${name}.keyboardVisible`) === true,
      landmarks,
      anchors: anchors.filter((a) => !duplicateAnchorKeys.has(a.stableKey)),
    },
    duplicateAnchorKeys,
  };
}

function indexUnique<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): { readonly byKey: Map<string, T>; readonly duplicates: Set<string> } {
  const byKey = new Map<string, T>();
  const duplicates = new Set<string>();
  for (const item of items) {
    const k = keyOf(item);
    if (duplicates.has(k)) continue;
    if (byKey.has(k)) {
      byKey.delete(k);
      duplicates.add(k);
    } else {
      byKey.set(k, item);
    }
  }
  return { byKey, duplicates };
}

function edgeCoordinateX(rect: BoxRect, edge: AnchorEdgeMode, dir: LayoutDirection): number {
  switch (edge) {
    case 'start':
      return dir === 'rtl' ? rect.right : rect.left;
    case 'end':
      return dir === 'rtl' ? rect.left : rect.right;
    case 'left':
      return rect.left;
    case 'right':
      return rect.right;
    case 'center':
      return rect.midX;
  }
}

function verifyLandmarkTranslation(
  lmA: readonly AnchorLandmark[],
  lmB: readonly AnchorLandmark[],
):
  | { readonly ok: true; readonly count: number; readonly dx: number; readonly dy: number }
  | { readonly ok: false; readonly reason: 'insufficient-landmarks' | 'inconsistent-landmark-translation'; readonly count: number } {
  const idxA = indexUnique(lmA, (l) => l.id);
  const idxB = indexUnique(lmB, (l) => l.id);
  const pairs: Array<{ readonly dx: number; readonly dy: number }> = [];
  for (const [id, a] of idxA.byKey) {
    if (idxA.duplicates.has(id) || idxB.duplicates.has(id)) continue;
    const b = idxB.byKey.get(id);
    if (!b) continue;
    if (
      Math.abs(b.rect.width - a.rect.width) > LANDMARK_CONSISTENCY_TOLERANCE ||
      Math.abs(b.rect.height - a.rect.height) > LANDMARK_CONSISTENCY_TOLERANCE
    ) {
      continue;
    }
    pairs.push({ dx: b.rect.left - a.rect.left, dy: b.rect.top - a.rect.top });
  }
  if (pairs.length < MIN_STATIONARY_LANDMARKS) {
    return { ok: false, reason: 'insufficient-landmarks', count: pairs.length };
  }
  const medDx = median(pairs.map((p) => p.dx));
  const medDy = median(pairs.map((p) => p.dy));
  const consistent = pairs.filter(
    (p) =>
      Math.abs(p.dx - medDx) <= LANDMARK_CONSISTENCY_TOLERANCE &&
      Math.abs(p.dy - medDy) <= LANDMARK_CONSISTENCY_TOLERANCE,
  );
  if (consistent.length < MIN_STATIONARY_LANDMARKS) {
    return { ok: false, reason: 'inconsistent-landmark-translation', count: consistent.length };
  }
  return {
    ok: true,
    count: consistent.length,
    dx: round2(median(consistent.map((p) => p.dx))),
    dy: round2(median(consistent.map((p) => p.dy))),
  };
}

/**
 * Pure four-platform cross-state anchor coordinate invariance comparator (`A / B` or `A / B / A'`).
 * - Verifies coordinate mapping using >= 2 independent stationary landmarks (deducting only verified
 *   common translation, never fitting away structural shifts).
 * - Projects displacement along logical start/end edges (RTL-aware, resilient to label width changes).
 * - Allows in-place toggles (`<= 6u`) and pure vertical push-down (`deltaV > 0, |deltaU| <= 8u`).
 * - Catches diagonal / cross-row jumps (e.g. `Details -> Hide (+100, -60)`) and same-width window
 *   chrome primary-button X jumps (`> 4u`) during keyboard show/hide.
 */
export function compareAnchorStability(input: CompareAnchorStabilityInput): AnchorStabilityComparison {
  if (!isPlainObject(input)) {
    throw new TypeError('compareAnchorStability input must be a plain object');
  }
  const lang: ReportLang = readOwn<unknown>(input, 'lang') === 'en' ? 'en' : 'zh';
  const scenarioRaw = readOwn<unknown>(input, 'scenario');
  const scenario: AnchorScenario =
    scenarioRaw === 'disclosure' || scenarioRaw === 'keyboard' || scenarioRaw === 'general'
      ? scenarioRaw
      : 'general';
  const validatedA = validateState(readOwn<unknown>(input, 'stateA', 'stateA'), 'stateA');
  const validatedB = validateState(readOwn<unknown>(input, 'stateB', 'stateB'), 'stateB');
  const rawAPrime = readOwn<unknown>(input, 'stateAPrime', 'stateAPrime');
  const validatedAPrime = rawAPrime !== undefined ? validateState(rawAPrime, 'stateAPrime') : undefined;
  const stateA = validatedA.state;
  const stateB = validatedB.state;
  const stateAPrime = validatedAPrime?.state;

  const direction: LayoutDirection = stateA.direction ?? stateB.direction ?? 'ltr';
  const unit = stateA.unit;

  const isKeyboardScenario =
    scenario === 'keyboard' ||
    (stateA.keyboardVisible !== undefined &&
      stateB.keyboardVisible !== undefined &&
      stateA.keyboardVisible !== stateB.keyboardVisible);

  if (isKeyboardScenario && Math.abs(stateB.viewport.width - stateA.viewport.width) > 1) {
    return {
      affectsScore: false,
      affectsGate: false,
      state: 'skipped',
      skipReason: 'viewport-width-changed',
      unit,
      direction,
      landmarkCount: 0,
      verifiedTranslation: { dx: 0, dy: 0 },
      evaluatedAnchors: 0,
      ambiguousKeys: [],
      drifts: [],
      message: pickLang(
        lang,
        `键盘显隐对比要求同宽窗口（当前 ${stateA.viewport.width} → ${stateB.viewport.width}${unit}），跳过校验。`,
        `Keyboard anchor check requires matching viewport width (${stateA.viewport.width} -> ${stateB.viewport.width}${unit}); skipped.`,
      ),
    };
  }

  const lmCheck = verifyLandmarkTranslation(stateA.landmarks, stateB.landmarks);
  if (!lmCheck.ok) {
    return {
      affectsScore: false,
      affectsGate: false,
      state: 'skipped',
      skipReason: lmCheck.reason,
      unit,
      direction,
      landmarkCount: lmCheck.count,
      verifiedTranslation: { dx: 0, dy: 0 },
      evaluatedAnchors: 0,
      ambiguousKeys: [],
      drifts: [],
      message: pickLang(
        lang,
        lmCheck.reason === 'insufficient-landmarks'
          ? `独立不动地标不足 2 个（实得 ${lmCheck.count} 个），无法核验跨状态坐标映射。`
          : '不动地标平移不一致，无法核验跨状态坐标映射。',
        lmCheck.reason === 'insufficient-landmarks'
          ? `Fewer than 2 independent stationary landmarks (${lmCheck.count}); cannot verify cross-state coordinate mapping.`
          : 'Stationary landmarks do not share a consistent rigid translation; skipping anchor comparison.',
      ),
    };
  }

  let primeTx = 0;
  let primeTy = 0;
  if (stateAPrime) {
    const primeLm = verifyLandmarkTranslation(stateA.landmarks, stateAPrime.landmarks);
    if (!primeLm.ok) {
      return {
        affectsScore: false,
        affectsGate: false,
        state: 'skipped',
        skipReason: 'restoration-failed',
        unit,
        direction,
        landmarkCount: lmCheck.count,
        verifiedTranslation: { dx: lmCheck.dx, dy: lmCheck.dy },
        evaluatedAnchors: 0,
        ambiguousKeys: [],
        drifts: [],
        message: pickLang(
          lang,
          '复原态 A\' 地标未还原，放弃本次跨状态锚点对账。',
          'Restored state A\' landmarks could not be verified against A; discarding anchor comparison.',
        ),
      };
    }
    primeTx = primeLm.dx;
    primeTy = primeLm.dy;
  }

  const idxA = indexUnique(stateA.anchors, (a) => a.stableKey);
  const idxB = indexUnique(stateB.anchors, (a) => a.stableKey);
  const idxAPrime = stateAPrime ? indexUnique(stateAPrime.anchors, (a) => a.stableKey) : undefined;

  const ambiguousSet = new Set<string>([
    ...validatedA.duplicateAnchorKeys,
    ...validatedB.duplicateAnchorKeys,
    ...(validatedAPrime?.duplicateAnchorKeys ?? []),
    ...idxA.duplicates,
    ...idxB.duplicates,
    ...(idxAPrime?.duplicates ?? []),
  ]);

  const drifts: AnchorDriftItem[] = [];
  let evaluatedAnchors = 0;
  const sortedKeys = [...idxA.byKey.keys()].sort(compareCanonicalStrings);

  for (const key of sortedKeys) {
    if (ambiguousSet.has(key)) continue;
    const a = idxA.byKey.get(key)!;
    const b = idxB.byKey.get(key);
    if (!b) continue;
    evaluatedAnchors++;

    const aPrime = idxAPrime?.byKey.get(key);
    const hasExplicitEdge = a.anchorEdge !== undefined || b.anchorEdge !== undefined;
    const anchorEdge: AnchorEdgeMode = a.anchorEdge ?? b.anchorEdge ?? 'start';
    const roleKind: AnchorTargetRole =
      a.roleKind ?? b.roleKind ?? (isKeyboardScenario ? 'chrome-action' : scenario === 'disclosure' ? 'disclosure-toggle' : 'declared-anchor');

    const uA = edgeCoordinateX(a.rect, anchorEdge, direction);
    const uB = edgeCoordinateX(b.rect, anchorEdge, direction);
    const dirSign = direction === 'rtl' ? -1 : 1;
    const rawDeltaU = round2((uB - uA) * dirSign);
    const rawDeltaV = round2(b.rect.top - a.rect.top);
    const deltaU = round2((uB - lmCheck.dx - uA) * dirSign);
    const deltaV = round2(b.rect.top - lmCheck.dy - a.rect.top);

    const minEdgeDeltaX = round2(
      Math.min(
        Math.abs(b.rect.left - lmCheck.dx - a.rect.left),
        Math.abs(b.rect.right - lmCheck.dx - a.rect.right),
        Math.abs(b.rect.midX - lmCheck.dx - a.rect.midX),
      ),
    );
    const effectiveHoriz = hasExplicitEdge ? Math.abs(deltaU) : Math.min(Math.abs(deltaU), minEdgeDeltaX);

    let restoredVerified: boolean | undefined;
    if (aPrime) {
      const uP = edgeCoordinateX(aPrime.rect, anchorEdge, direction);
      const restoreU = Math.abs((uP - primeTx - uA) * dirSign);
      const restoreV = Math.abs(aPrime.rect.top - primeTy - a.rect.top);
      restoredVerified = restoreU <= ANCHOR_IN_PLACE_TOLERANCE && restoreV <= ANCHOR_IN_PLACE_TOLERANCE;
      if (!restoredVerified) {
        continue;
      }
    }

    // 1. Chrome primary-button horizontal jump (e.g. keyboard show/hide on same-width window)
    if (roleKind === 'chrome-action' || isKeyboardScenario) {
      if (Math.abs(stateB.viewport.width - stateA.viewport.width) <= 1 && effectiveHoriz > CHROME_ANCHOR_X_JUMP_THRESHOLD) {
        const name = a.label ? `${a.selector} (${a.label})` : a.selector;
        drifts.push({
          stableKey: key,
          selector: a.selector,
          ...(a.label ? { label: a.label } : {}),
          roleKind,
          anchorEdge,
          classification: 'chrome-horizontal-jump',
          deltaU,
          deltaV,
          rawDeltaU,
          rawDeltaV,
          minEdgeDeltaX,
          ...(restoredVerified !== undefined ? { restoredVerified } : {}),
          message: pickLang(
            lang,
            `同宽窗口常驻栏主操作锚点横跳：${name} 水平残差 ${deltaU >= 0 ? '+' : ''}${deltaU}${unit}（容差 ≤ ${CHROME_ANCHOR_X_JUMP_THRESHOLD}${unit}）。`,
            `Chrome anchor horizontal jump on same-width window: ${name} shifted horizontally by ${deltaU >= 0 ? '+' : ''}${deltaU}${unit} (tolerance <= ${CHROME_ANCHOR_X_JUMP_THRESHOLD}${unit}).`,
          ),
        });
      }
      continue;
    }

    // 2. Legal in-place stay (<= 6u) -> allow
    if (effectiveHoriz <= ANCHOR_IN_PLACE_TOLERANCE && Math.abs(deltaV) <= ANCHOR_IN_PLACE_TOLERANCE) {
      continue;
    }

    // 3. Legal pure vertical push-down (deltaV > 0, |deltaU| <= 8u) -> allow
    if (deltaV > 0 && effectiveHoriz <= ANCHOR_VERTICAL_PUSH_HORIZONTAL_TOLERANCE) {
      continue;
    }

    // 4. Disclosure / declared anchor diagonal or cross-row jump
    const isDiagonalOrCrossRowJump =
      effectiveHoriz >= DISCLOSURE_HORIZONTAL_JUMP_THRESHOLD ||
      (deltaV <= -DISCLOSURE_REVERSE_VERTICAL_JUMP_THRESHOLD &&
        (effectiveHoriz > ANCHOR_IN_PLACE_TOLERANCE ||
          (a.containerHeight !== undefined &&
            b.containerHeight !== undefined &&
            b.containerHeight - a.containerHeight > 12)));

    if (isDiagonalOrCrossRowJump) {
      const classification: AnchorDriftClassification =
        roleKind === 'disclosure-toggle' || scenario === 'disclosure'
          ? 'disclosure-cross-axis-jump'
          : 'anchor-drift';
      const name = a.label ? `${a.selector} (${a.label})` : a.selector;
      drifts.push({
        stableKey: key,
        selector: a.selector,
        ...(a.label ? { label: a.label } : {}),
        roleKind,
        anchorEdge,
        classification,
        deltaU,
        deltaV,
        rawDeltaU,
        rawDeltaV,
        minEdgeDeltaX,
        ...(restoredVerified !== undefined ? { restoredVerified } : {}),
        message: pickLang(
          lang,
          `跨状态锚点异常跳位：${name} 残差 (${deltaU >= 0 ? '+' : ''}${deltaU}, ${deltaV >= 0 ? '+' : ''}${deltaV})${unit}（锚定边 ${anchorEdge}）。`,
          `Cross-state anchor jump on ${name}: residual (${deltaU >= 0 ? '+' : ''}${deltaU}, ${deltaV >= 0 ? '+' : ''}${deltaV})${unit} (edge ${anchorEdge}).`,
        ),
      });
    }
  }

  const ambiguousKeys = [...ambiguousSet].sort(compareCanonicalStrings);
  if (evaluatedAnchors === 0 && ambiguousKeys.length === 0) {
    return {
      affectsScore: false,
      affectsGate: false,
      state: 'skipped',
      skipReason: 'insufficient-anchors',
      unit,
      direction,
      landmarkCount: lmCheck.count,
      verifiedTranslation: { dx: lmCheck.dx, dy: lmCheck.dy },
      evaluatedAnchors: 0,
      ambiguousKeys: [],
      drifts: [],
      message: pickLang(
        lang,
        '未找到可稳定跨状态配对的锚点目标。',
        'No stably matched anchor targets found across states.',
      ),
    };
  }

  return {
    affectsScore: false,
    affectsGate: false,
    state: 'measured',
    unit,
    direction,
    landmarkCount: lmCheck.count,
    verifiedTranslation: { dx: lmCheck.dx, dy: lmCheck.dy },
    evaluatedAnchors,
    ambiguousKeys,
    drifts,
    message: pickLang(
      lang,
      `跨状态锚点对账评估 ${evaluatedAnchors} 个目标（${lmCheck.count} 个不动地标核验平移 ${lmCheck.dx},${lmCheck.dy}${unit}）：检出 ${drifts.length} 处跳位${ambiguousKeys.length > 0 ? `，${ambiguousKeys.length} 项键冲突标歧义` : ''}。`,
      `Cross-state anchor comparison evaluated ${evaluatedAnchors} target(s) (${lmCheck.count} landmarks verified translation ${lmCheck.dx},${lmCheck.dy}${unit}): ${drifts.length} drift(s)${ambiguousKeys.length > 0 ? `, ${ambiguousKeys.length} ambiguous` : ''}.`,
    ),
  };
}
