import { scanBoundedXmlTree, type BoundedXmlNode } from '../native-xml-scanner.js';
import {
  MAX_IOS_TREE_BYTES,
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  type NormalizedIosNode,
} from './types.js';

function parseXmlBooleanAttr(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  return defaultValue;
}

const IOS_XML_WRAPPERS = new Set(['AppiumAUT']);

function mapXmlNodeToIos(xmlNode: BoundedXmlNode): NormalizedIosNode {
  const attrs = xmlNode.attrs;
  const x = Number(attrs.x);
  const y = Number(attrs.y);
  const w = Number(attrs.width);
  const h = Number(attrs.height);
  const frame =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0
      ? { x, y, width: w, height: h }
      : null;

  const bundleId = (attrs.bundleId ?? attrs.bundleID ?? attrs.bundle_id ?? '').trim() || undefined;
  return {
    type: attrs.type ?? xmlNode.tag,
    name: (attrs.name ?? attrs.identifier ?? '').trim(),
    label: (attrs.label ?? '').trim(),
    value: (attrs.value ?? '').trim(),
    ...(bundleId ? { bundleId } : {}),
    visible:
      parseXmlBooleanAttr(attrs.visible, true) && parseXmlBooleanAttr(attrs.isVisible, true),
    enabled:
      parseXmlBooleanAttr(attrs.enabled, true) && parseXmlBooleanAttr(attrs.isEnabled, true),
    frame,
    children: xmlNode.children.map(mapXmlNodeToIos),
  };
}

/**
 * Bounded XML scanner for WDA / XCUITest XML source.
 */
export function parseWdaXml(xml: string): NormalizedIosNode[] {
  return scanBoundedXmlTree(xml, {
    label: 'iOS',
    maxBytes: MAX_IOS_TREE_BYTES,
    maxNodes: MAX_TREE_NODES,
    maxDepth: MAX_TREE_DEPTH,
    wrapperTags: IOS_XML_WRAPPERS,
  }).map(mapXmlNodeToIos);
}
