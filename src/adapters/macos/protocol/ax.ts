import type { BoxRect } from '../../../core/types/bounds.js';
import {
  parseNativeTypographyObject,
  parseNativeVisualBoundsObject,
  readOwnDataProp,
} from '../../native-typography.js';
import {
  MacOSCaptureAdapterError,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
} from '../types.js';
import {
  invalid,
  readBoolean,
  readEnum,
  readNonNegativeInteger,
  readOptionalBoolean,
  readOptionalString,
  readRecord,
  readRectPt,
  readString,
  validateClippedLocalPtAgainstWindow,
} from './target.js';

const ALWAYS_REDACTED_ROLES = new Set<string>(['AXSecureTextField']);

const EDITABLE_INPUT_ROLES = new Set<string>([
  'AXTextField',
  'AXTextArea',
  'AXComboBox',
  'AXSearchField',
  'AXSecureTextField',
]);

const AX_ROLE_CATEGORIES = new Set<MacOSAXRoleCategory>([
  'window',
  'titlebar',
  'toolbar',
  'navigation',
  'list',
  'table',
  'container',
  'card',
  'heading',
  'button',
  'field',
  'segmented',
  'text',
  'image',
  'overlay',
  'other',
]);

const parserRedactedNodeCounts = new WeakMap<MacOSCaptureResponse, number>();

export function isAlwaysRedactedMacOSNode(node: {
  readonly role: string;
  readonly subrole: string | null;
}): boolean {
  return (
    ALWAYS_REDACTED_ROLES.has(node.role) ||
    (node.subrole !== null && ALWAYS_REDACTED_ROLES.has(node.subrole))
  );
}

export function isEditableInputMacOSNode(node: {
  readonly role: string;
  readonly subrole: string | null;
}): boolean {
  return (
    EDITABLE_INPUT_ROLES.has(node.role) ||
    (node.subrole !== null && EDITABLE_INPUT_ROLES.has(node.subrole))
  );
}

export function shouldRedactMacOSNode(
  node: {
    readonly role: string;
    readonly subrole: string | null;
    readonly valueRedacted: boolean;
  },
  redactInputValues: boolean,
): boolean {
  return (
    isAlwaysRedactedMacOSNode(node) ||
    node.valueRedacted ||
    (isEditableInputMacOSNode(node) && redactInputValues)
  );
}

export function hasUnredactedMacOSNodeContent(node: {
  readonly title: string | null;
  readonly label: string | null;
  readonly value: string | null;
  readonly valueRedacted: boolean;
  readonly children: readonly unknown[];
}): boolean {
  return (
    !node.valueRedacted ||
    (node.title !== null && node.title.length > 0) ||
    (node.label !== null && node.label.length > 0) ||
    (node.value !== null && node.value.length > 0) ||
    node.children.length > 0
  );
}

export function getParserRedactedNodeCount(response: MacOSCaptureResponse): number {
  return parserRedactedNodeCounts.get(response) ?? 0;
}

export function setParserRedactedNodeCount(response: MacOSCaptureResponse, count: number): void {
  if (count > 0) {
    parserRedactedNodeCounts.set(response, count);
  }
}

export function redactMacOSAXNodeTree(
  node: MacOSAXNodeSnapshot,
  redactInputValues: boolean,
): { readonly node: MacOSAXNodeSnapshot; readonly adapterRedactedCount: number } {
  if (shouldRedactMacOSNode(node, redactInputValues)) {
    const adapterRedactedCount = hasUnredactedMacOSNodeContent(node) ? 1 : 0;
    return {
      node: {
        ...node,
        title: null,
        label: null,
        value: null,
        valueRedacted: true,
        typography: null,
        children: [],
      },
      adapterRedactedCount,
    };
  }

  let adapterRedactedCount = 0;
  let changed = false;
  const sanitizedChildren: MacOSAXNodeSnapshot[] = [];
  for (const child of node.children) {
    const res = redactMacOSAXNodeTree(child, redactInputValues);
    adapterRedactedCount += res.adapterRedactedCount;
    if (res.node !== child) {
      changed = true;
    }
    sanitizedChildren.push(res.node);
  }

  return {
    node: changed ? { ...node, children: sanitizedChildren } : node,
    adapterRedactedCount,
  };
}

export interface TreeParseLimits {
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly redactInputValues: boolean;
  readonly windowFrameLocalPt: BoxRect | null;
  readonly seenIds: Set<string>;
  count: number;
  adapterRedactedCount: number;
}

export function readAXNode(
  value: unknown,
  path: string,
  currentDepth: number,
  limits: TreeParseLimits,
): MacOSAXNodeSnapshot {
  if (currentDepth > limits.maxDepth) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `AX tree depth ${currentDepth} exceeds parser limit ${limits.maxDepth}`,
    );
  }
  limits.count += 1;
  if (limits.count > limits.maxNodes) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `AX node count exceeds parser limit ${limits.maxNodes}`,
    );
  }

  const obj = readRecord(value, path);
  const id = readString(readOwnDataProp(obj, 'id'), `${path}.id`);
  if (id.trim().length === 0) {
    invalid(`${path}.id`, 'AX node id must be non-empty');
  }
  if (limits.seenIds.has(id)) {
    invalid(`${path}.id`, `duplicate AX node id "${id}"`);
  }
  limits.seenIds.add(id);

  const rawChildren = readOwnDataProp(obj, 'children');
  if (!Array.isArray(rawChildren)) {
    invalid(`${path}.children`, 'expected array');
  }

  const role = readString(readOwnDataProp(obj, 'role'), `${path}.role`);
  const subrole = readOptionalString(readOwnDataProp(obj, 'subrole'), `${path}.subrole`);
  const title = readOptionalString(readOwnDataProp(obj, 'title'), `${path}.title`);
  const label = readOptionalString(readOwnDataProp(obj, 'label'), `${path}.label`);
  const valueStr = readOptionalString(readOwnDataProp(obj, 'value'), `${path}.value`);
  const valueRedacted = readBoolean(readOwnDataProp(obj, 'valueRedacted'), `${path}.valueRedacted`);
  const frameGlobalPt = readRectPt(readOwnDataProp(obj, 'frameGlobalPt'), `${path}.frameGlobalPt`);
  const frameLocalPt = readRectPt(readOwnDataProp(obj, 'frameLocalPt'), `${path}.frameLocalPt`);
  const clippedLocalPt = readRectPt(readOwnDataProp(obj, 'clippedLocalPt'), `${path}.clippedLocalPt`);

  if (limits.windowFrameLocalPt) {
    validateClippedLocalPtAgainstWindow(
      frameLocalPt,
      clippedLocalPt,
      limits.windowFrameLocalPt,
      path,
    );
  }

  const children: MacOSAXNodeSnapshot[] = [];
  for (let i = 0; i < rawChildren.length; i++) {
    const childVal = readOwnDataProp(rawChildren as unknown as Record<string, unknown>, String(i));
    children.push(readAXNode(childVal, `${path}.children[${i}]`, currentDepth + 1, limits));
  }

  const redactNode = shouldRedactMacOSNode(
    { role, subrole, valueRedacted },
    limits.redactInputValues,
  );
  if (
    redactNode &&
    hasUnredactedMacOSNodeContent({
      title,
      label,
      value: valueStr,
      valueRedacted,
      children,
    })
  ) {
    limits.adapterRedactedCount += 1;
  }

  const rawIsClippedByWindow = readBoolean(
    readOwnDataProp(obj, 'isClippedByWindow'),
    `${path}.isClippedByWindow`,
  );
  const geometricallyClippedByWindow =
    limits.windowFrameLocalPt !== null &&
    (frameLocalPt.left < limits.windowFrameLocalPt.left - 0.5 ||
      frameLocalPt.top < limits.windowFrameLocalPt.top - 0.5 ||
      frameLocalPt.right > limits.windowFrameLocalPt.right + 0.5 ||
      frameLocalPt.bottom > limits.windowFrameLocalPt.bottom + 0.5) &&
    (clippedLocalPt.width < frameLocalPt.width - 0.5 ||
      clippedLocalPt.height < frameLocalPt.height - 0.5);

  const rawVfProp = readOwnDataProp(obj, 'visualFrameLocalPt');
  const rawVisualFrame =
    rawVfProp !== undefined && rawVfProp !== null
      ? parseNativeVisualBoundsObject(rawVfProp, 1)
      : undefined;
  const rawTypoProp = readOwnDataProp(obj, 'typography');
  const rawTypography =
    !redactNode && rawTypoProp !== undefined && rawTypoProp !== null
      ? parseNativeTypographyObject(rawTypoProp, 1)
      : undefined;
  const rawIsOpaque = readOptionalBoolean(readOwnDataProp(obj, 'isOpaque'), `${path}.isOpaque`);

  return {
    id,
    parentId: readOptionalString(readOwnDataProp(obj, 'parentId'), `${path}.parentId`),
    depth: readNonNegativeInteger(readOwnDataProp(obj, 'depth'), `${path}.depth`),
    role,
    subrole,
    roleCategory: readEnum(
      readOwnDataProp(obj, 'roleCategory'),
      AX_ROLE_CATEGORIES,
      `${path}.roleCategory`,
    ),
    title: redactNode ? null : title,
    label: redactNode ? null : label,
    identifier: readOptionalString(readOwnDataProp(obj, 'identifier'), `${path}.identifier`),
    value: redactNode ? null : valueStr,
    valueRedacted: redactNode ? true : valueRedacted,
    enabled: readBoolean(readOwnDataProp(obj, 'enabled'), `${path}.enabled`),
    focused: readBoolean(readOwnDataProp(obj, 'focused'), `${path}.focused`),
    selected: readOptionalBoolean(readOwnDataProp(obj, 'selected'), `${path}.selected`),
    frameGlobalPt,
    frameLocalPt,
    clippedLocalPt,
    ...(rawVisualFrame ? { visualFrameLocalPt: rawVisualFrame } : {}),
    ...(rawTypography ? { typography: rawTypography } : {}),
    ...(rawIsOpaque ? { isOpaque: true } : {}),
    isClippedByWindow: rawIsClippedByWindow || geometricallyClippedByWindow,
    inTitlebar: readBoolean(readOwnDataProp(obj, 'inTitlebar'), `${path}.inTitlebar`),
    inToolbar: readBoolean(readOwnDataProp(obj, 'inToolbar'), `${path}.inToolbar`),
    inNavigation: readBoolean(readOwnDataProp(obj, 'inNavigation'), `${path}.inNavigation`),
    children: redactNode ? [] : children,
  };
}
