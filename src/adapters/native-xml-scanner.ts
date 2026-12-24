import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export const DEFAULT_MAX_NATIVE_TREE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_NATIVE_TREE_NODES = 50_000;
export const DEFAULT_MAX_NATIVE_TREE_DEPTH = 128;

export interface BoundedXmlNode {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: BoundedXmlNode[];
}

export interface BoundedXmlScanOptions {
  /** Platform/format label included in error messages (e.g. `'Android'`, `'iOS'`). */
  readonly label: string;
  readonly maxBytes?: number;
  readonly maxNodes?: number;
  readonly maxDepth?: number;
  /** Optional root wrapper tags (e.g. `hierarchy`, `AppiumAUT`) transparent to tree structure. */
  readonly wrapperTags?: ReadonlySet<string>;
  /** Optional filter for accepted element tag names (e.g. Android only keeps `node`). */
  readonly acceptTag?: (tagName: string) => boolean;
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

export function parseXmlAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Bounded, zero-dependency XML tree scanner shared by Android UIAutomator and iOS WDA/XCUITest
 * adapters. Supports single & double-quoted attributes, validates closing tag balance & EOF
 * closure, and enforces hard byte, node-count, and nesting-depth caps before building an
 * unbounded DOM in memory.
 */
export function scanBoundedXmlTree(
  xml: string,
  options: BoundedXmlScanOptions,
): BoundedXmlNode[] {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_NATIVE_TREE_BYTES;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NATIVE_TREE_NODES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_NATIVE_TREE_DEPTH;
  const label = options.label;

  if (Buffer.byteLength(xml, 'utf8') > maxBytes) {
    throw new RangeError(`${label} XML exceeds size limit ${maxBytes} bytes`);
  }

  const roots: BoundedXmlNode[] = [];
  const stack: Array<{
    readonly tag: string;
    readonly node: BoundedXmlNode | null;
    readonly isWrapper?: boolean;
  }> = [];
  let elementDepth = 0;
  let parsedNodes = 0;
  let truncatedByLimit = false;

  let i = 0;
  const len = xml.length;
  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end < 0) throw new Error(`Malformed ${label} XML: unterminated comment`);
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) throw new Error(`Malformed ${label} XML: unterminated processing instruction`);
      i = end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      if (end < 0) throw new Error(`Malformed ${label} XML: unterminated declaration`);
      i = end + 1;
      continue;
    }

    // Find closing '>' outside quoted attribute values
    let quote: '"' | "'" | null = null;
    let gt = -1;
    for (let j = lt + 1; j < len; j++) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt < 0) throw new Error(`Malformed ${label} XML: unterminated tag`);

    const rawTag = xml.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag) continue;

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      if (stack.length === 0) {
        throw new Error(`Malformed ${label} XML: unexpected closing tag </${closeName}>`);
      }
      const top = stack[stack.length - 1];
      if (top.tag !== closeName) {
        throw new Error(
          `Malformed ${label} XML: mismatched closing tag </${closeName}>, unclosed tag <${top.tag}>`,
        );
      }
      stack.pop();
      if (!top.isWrapper) elementDepth = Math.max(0, elementDepth - 1);
      continue;
    }

    const isSelfClosing = rawTag.endsWith('/');
    const body = isSelfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = body.search(/\s/);
    const tagName = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
    const attrPart = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : '';

    if (options.wrapperTags?.has(tagName)) {
      if (!isSelfClosing) {
        stack.push({ tag: tagName, node: null, isWrapper: true });
      }
      continue;
    }
    if (options.acceptTag && !options.acceptTag(tagName)) {
      if (!isSelfClosing) {
        stack.push({ tag: tagName, node: null });
        elementDepth++;
      }
      continue;
    }

    if (parsedNodes >= maxNodes) {
      truncatedByLimit = true;
      break;
    }
    if (elementDepth >= maxDepth) {
      if (!isSelfClosing) {
        stack.push({ tag: tagName, node: null });
        elementDepth++;
      }
      continue;
    }

    parsedNodes++;
    const node: BoundedXmlNode = {
      tag: tagName,
      attrs: parseXmlAttributes(attrPart),
      children: [],
    };
    const parentEntry = stack.length > 0 ? stack[stack.length - 1] : null;
    if (parentEntry?.node) {
      parentEntry.node.children.push(node);
    } else if (!parentEntry || parentEntry.isWrapper) {
      roots.push(node);
    }
    if (!isSelfClosing) {
      stack.push({ tag: tagName, node });
      elementDepth++;
    }
  }

  if (!truncatedByLimit && stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    throw new Error(`Malformed ${label} XML: unclosed tag <${unclosed.tag}>`);
  }

  return roots;
}

const READ_CHUNK_BYTES = 64 * 1024;

/**
 * Reads a regular file into a Buffer via a bounded chunked fd read (`O_NONBLOCK | O_NOFOLLOW`,
 * reading at most `maxBytes + 1` bytes) so concurrent file growth after `fstat()` or a FIFO
 * never causes unbounded memory allocation or hangs.
 */
export async function readBoundedFileBuffer(
  filePath: string,
  maxBytes: number,
  label: string,
  options?: { readonly allowEmpty?: boolean },
): Promise<Buffer> {
  const allowEmpty = options?.allowEmpty ?? false;
  const openFlags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(filePath, openFlags);
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new TypeError(`${label} "${filePath}" is not a regular file`);
    }
    if (!allowEmpty && info.size === 0) {
      throw new RangeError(`${label} "${filePath}" is empty (0 bytes)`);
    }
    if (info.size > maxBytes) {
      throw new RangeError(
        `${label} "${filePath}" (${info.size} bytes) exceeds limit ${maxBytes}`,
      );
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const scratch = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, Math.max(1, maxBytes + 1)));
    while (true) {
      const remainingAllow = maxBytes - totalBytes + 1;
      const toRead = Math.min(scratch.length, remainingAllow);
      const { bytesRead } = await handle.read(scratch, 0, toRead, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new RangeError(
          `${label} "${filePath}" (${totalBytes}+ bytes) exceeds limit ${maxBytes}`,
        );
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }

    if (!allowEmpty && totalBytes === 0) {
      throw new RangeError(`${label} "${filePath}" is empty (0 bytes)`);
    }
    return Buffer.concat(chunks, totalBytes);
  } finally {
    await handle.close();
  }
}
