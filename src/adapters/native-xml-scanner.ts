import {
  readBoundedRegularFile,
  type BoundedReadResult,
} from '../runtime/safe-fs.js';

export const DEFAULT_MAX_NATIVE_TREE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_NATIVE_TREE_NODES = 50_000;
export const DEFAULT_MAX_NATIVE_TREE_DEPTH = 128;

export function validateOptionalPositive(
  name: string,
  val: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
    throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${String(val)}`);
  }
  return val;
}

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

/**
 * Reads a regular file into a Buffer + pinned `dev:ino` identity via `runtime/safe-fs.ts`
 * bounded chunked fd read (`O_NONBLOCK | O_NOFOLLOW`, reading at most `maxBytes + 1` bytes).
 */
export async function readBoundedFileWithIdentity(
  filePath: string,
  maxBytes: number,
  label: string,
  options?: { readonly allowEmpty?: boolean },
): Promise<BoundedReadResult> {
  return readBoundedRegularFile(filePath, {
    maxBytes,
    label,
    allowEmpty: options?.allowEmpty ?? false,
  });
}

/**
 * Reads a regular file into a Buffer via `runtime/safe-fs.ts` bounded chunked fd read
 * (`O_NONBLOCK | O_NOFOLLOW`, reading at most `maxBytes + 1` bytes).
 */
export async function readBoundedFileBuffer(
  filePath: string,
  maxBytes: number,
  label: string,
  options?: { readonly allowEmpty?: boolean },
): Promise<Buffer> {
  const { buffer } = await readBoundedFileWithIdentity(filePath, maxBytes, label, options);
  return buffer;
}
