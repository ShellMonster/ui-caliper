import { scanBoundedXmlTree } from '../native-xml-scanner.js';
import {
  MAX_ANDROID_TREE_BYTES,
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  type AndroidXmlNode,
} from './types.js';

const ANDROID_XML_WRAPPERS = new Set(['hierarchy']);

export function parseUiAutomatorXmlTree(xml: string): AndroidXmlNode[] {
  return scanBoundedXmlTree(xml, {
    label: 'Android',
    maxBytes: MAX_ANDROID_TREE_BYTES,
    maxNodes: MAX_TREE_NODES,
    maxDepth: MAX_TREE_DEPTH,
    wrapperTags: ANDROID_XML_WRAPPERS,
    acceptTag: (tagName) => tagName === 'node',
  });
}
