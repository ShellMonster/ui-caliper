// Pure synchronous browser-linker-safe hashing and label/URL helpers (zero node:* imports).

const FNV1A_32_OFFSET = 0x811c9dc5;
const FNV1A_32_OFFSET_ALT = 0x9e3779b9;
const FNV1A_32_PRIME = 0x01000193;

/**
 * Deterministic 32-bit FNV-1a hash formatted as 8 lowercase hex characters.
 * Encodes string as UTF-16 code units with surrogate-safe mixing for zero-allocation sync speed.
 */
export function fnv1a32Hex(input: string): string {
  let hash = FNV1A_32_OFFSET;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    hash ^= code & 0xff;
    hash = Math.imul(hash, FNV1A_32_PRIME);
    if (code > 0xff) {
      hash ^= (code >>> 8) & 0xff;
      hash = Math.imul(hash, FNV1A_32_PRIME);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic 64-bit dual-lane FNV-1a hash formatted as 16 lowercase hex characters.
 * Pure synchronous and BigInt-free for browser-linker safety and collision resistance.
 */
export function fnv1a64Hex(input: string): string {
  let h1 = FNV1A_32_OFFSET;
  let h2 = FNV1A_32_OFFSET_ALT;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    const lo = code & 0xff;
    h1 ^= lo;
    h1 = Math.imul(h1, FNV1A_32_PRIME);
    h2 ^= lo ^ ((i + 1) & 0xff);
    h2 = Math.imul(h2, FNV1A_32_PRIME);
    if (code > 0xff) {
      const hi = (code >>> 8) & 0xff;
      h1 ^= hi;
      h1 = Math.imul(h1, FNV1A_32_PRIME);
      h2 ^= hi;
      h2 = Math.imul(h2, FNV1A_32_PRIME);
    }
  }
  // Cross-mix both lanes so small single-char suffix changes avalanche across all 64 bits.
  h1 = Math.imul(h1 ^ (h2 >>> 13), FNV1A_32_PRIME);
  h2 = Math.imul(h2 ^ (h1 >>> 11), FNV1A_32_PRIME);
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Sanitizes an iframe URL before hashing: strips userinfo, query parameters, and non-route
 * fragments (preserving `#/...` SPA hash routes), and normalizes scheme/host casing.
 */
export function sanitizeFrameUrlForHash(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed, typeof window !== 'undefined' ? window.location.href : 'http://local.invalid');
    const origin = `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}`;
    const pathname = u.pathname || '/';
    const hashRoute =
      u.hash.startsWith('#/') || u.hash.startsWith('#!/')
        ? u.hash.split('?', 1)[0]
        : '';
    return `${origin}${pathname}${hashRoute}`;
  } catch {
    return trimmed.split(/[?#]/, 1)[0];
  }
}

/**
 * Formats a display label text cleanly:
 * - Short labels (`<= maxLen`) are returned unchanged (zero regression for existing labels).
 * - Truncated labels append `…#<8hex>` when the full text was read (`complete && len <= 2048`),
 *   or `…#trunc` when input reading was itself incomplete or exceeded 2048 chars.
 */
export function formatTruncatedLabelText(
  text: string,
  maxLen: number,
  complete = true,
): string {
  if (text.length <= maxLen) return text;
  const prefix = text.slice(0, maxLen);
  if (complete && text.length <= 2048) {
    return `${prefix}…#${fnv1a32Hex(text)}`;
  }
  return `${prefix}…#trunc`;
}

/**
 * Extracts a credential-free, sanitized filename stem from an `<img>` src URL when `alt` is absent.
 */
export function extractSanitizedImageStem(rawSrc: string): string {
  const trimmed = rawSrc.trim();
  if (!trimmed || /^(data:|blob:|javascript:)/i.test(trimmed)) return '';
  const noQuery = trimmed.split(/[?#]/, 1)[0];
  const lastSlash = noQuery.lastIndexOf('/');
  const segment = lastSlash >= 0 ? noQuery.slice(lastSlash + 1) : noQuery;
  if (!segment) return '';
  const dotIdx = segment.lastIndexOf('.');
  const stem = dotIdx > 0 ? segment.slice(0, dotIdx) : segment;
  const cleaned = stem.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned;
}
