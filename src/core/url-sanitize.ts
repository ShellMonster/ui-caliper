/**
 * Canonical Single Source of Truth (SSOT) for URL/error secret redaction and local loopback
 * CDP endpoint validation.
 *
 * Tier-neutral (`tier === -1`), zero `node:*` imports (standard `URL` only) so every layer
 * (`core`, `report`, `runtime`, `adapters`, `interfaces/requests/*`) can share one hardened
 * implementation with zero divergence.
 */

export const LOCAL_CDP_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost']);

const DEVTOOLS_PATH_RE = /(\/devtools\/(?:browser|page)\/)[^/?#\s'"`]+/gi;
const SENSITIVE_QUERY_PARAM_RE =
  /([?&][^=&\s'"`#<>]*?(?:email|e[-_]?mail|apikey|api[_-]?key|token|key|auth|secret|session|password|passwd|pwd|sig|signature|jwt|code|state|nonce|cookie|credential|bearer|oauth|otp)[^=&\s'"`#<>]*=)[^&\s'"`#<>)]+/gi;
const SENSITIVE_PARAM_NAME_RE =
  /(?:^|[_.-])(?:email|e[-_]?mail|key|api[-_]?key|apikey|token|access[-_]?token|refresh[-_]?token|id[-_]?token|secret|password|passwd|pwd|pass|auth|authorization|jwt|bearer|session|sess|sid|cookie|credential|cred|sig|signature|hmac|nonce|private|client[-_]?secret|access|refresh|oauth|otp|code|state|csrf|xsrf|ticket|pin|ssn|phone|tel|mobile)(?:$|[_.-])|(?:email|e[-_]?mail|token|secret|password|passwd|pwd|auth|api[_-]?key|apikey|jwt|bearer|session|cookie|credential|signature|nonce|oauth|private|access[_-]?key|secret[_-]?key|client[_-]?key)/i;
const EMAIL_VALUE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const EMAIL_GLOBAL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const AUTH_SCHEME_VALUE_RE = /^(?:bearer|basic)\s+\S+/i;
const JWT_VALUE_RE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const HIGH_ENTROPY_SECRET_RE = /^[A-Za-z0-9._~+/-]{24,}=*$/;
const LOCAL_CDP_HOST_PORT_RE = /\b(?:127\.0\.0\.1|localhost|\[?::1\]?):\d+\b/gi;

function safeDecodeComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function isSensitiveValue(value: string): boolean {
  if (!value) return false;
  if (EMAIL_VALUE_RE.test(value)) return true;
  if (AUTH_SCHEME_VALUE_RE.test(value)) return true;
  if (JWT_VALUE_RE.test(value)) return true;
  if (HIGH_ENTROPY_SECRET_RE.test(value) && /[A-Za-z]/.test(value) && /[0-9]/.test(value)) {
    return true;
  }
  return false;
}

function isSensitiveParam(key: string, value: string): boolean {
  const decodedKey = safeDecodeComponent(key);
  const decodedVal = safeDecodeComponent(value);
  if (SENSITIVE_PARAM_NAME_RE.test(key) || SENSITIVE_PARAM_NAME_RE.test(decodedKey)) return true;
  if (isSensitiveValue(value) || isSensitiveValue(decodedVal)) return true;
  return false;
}

function sanitizeParamList(rawQuery: string): string {
  if (!rawQuery) return '';
  const safePairs: string[] = [];
  for (const pair of rawQuery.split('&')) {
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
    const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
    if (isSensitiveParam(rawKey, rawVal)) continue;
    safePairs.push(pair);
  }
  return safePairs.join('&');
}

function sanitizePathLikeSegment(segment: string): string {
  if (!segment) return '';
  let out = redactDevtoolsSegments(segment);
  const decoded = safeDecodeComponent(out);
  if (EMAIL_VALUE_RE.test(decoded)) {
    out = decoded.replace(EMAIL_GLOBAL_RE, '<redacted>');
  } else {
    out = out.replace(EMAIL_GLOBAL_RE, '<redacted>');
  }
  // Redact inline key=value tokens embedded in slash/semicolon path segments (e.g. `#/cb/token=SECRET`)
  if (out.includes('=')) {
    out = out
      .split('/')
      .map((part) => {
        if (!part.includes('=')) return part;
        const cleaned = sanitizeParamList(part);
        return cleaned || '<redacted>';
      })
      .join('/');
  }
  return out;
}

function sanitizeHashRoute(rawHash: string): string {
  if (!rawHash || rawHash === '#') return '';
  const body = rawHash.slice(1);
  const parts = body.split('?');
  const rawHead = parts[0] ?? '';
  const rawQueries = parts.slice(1);

  let safeHead = '';
  if (rawHead) {
    // OAuth-style `#access_token=SECRET` or `#access_token=SECRET?tab=ok` (no leading slash)
    if (rawHead.includes('=') && !rawHead.startsWith('/')) {
      safeHead = sanitizeParamList(rawHead);
    } else {
      safeHead = sanitizePathLikeSegment(rawHead);
    }
  }

  const safeQueryParts: string[] = [];
  for (const q of rawQueries) {
    const cleaned = sanitizeParamList(q);
    if (cleaned) safeQueryParts.push(cleaned);
  }
  const safeQuery = safeQueryParts.length > 0 ? `?${safeQueryParts.join('&')}` : '';

  if (!safeHead && !safeQuery) return '';
  return `#${safeHead}${safeQuery}`;
}

/**
 * Sanitizes a URL for `provenance.key.requested` / route identity:
 * - Always strips embedded credentials (`user:pass@`) and `/devtools/(browser|page)/<secret>` tokens.
 * - Drops sensitive query/hash parameters (emails, keys, tokens, auth, secrets, codes, passwords,
 *   sessions, signatures, JWTs, high-entropy secrets) across both query strings and fragments.
 * - Preserves non-sensitive route queries and SPA hash routes (e.g. `?q=http`, `#/en-US/form`) so distinct
 *   routes do not collapse onto the same provenance key.
 */
export function sanitizeRouteUrlForProvenance(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '<redacted-url>';
  try {
    const u = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') {
      return `${u.protocol}${u.pathname}`.replace(/[?#].*$/, '');
    }
    const safePath = sanitizePathLikeSegment(u.pathname);
    const cleanedSearch = u.search.length > 1 ? sanitizeParamList(u.search.slice(1)) : '';
    const safeSearch = cleanedSearch ? `?${cleanedSearch}` : '';
    const safeHash = sanitizeHashRoute(u.hash);
    const prefix = trimmed.startsWith('//') ? `//${u.host}` : `${u.protocol}//${u.host}`;
    return `${prefix}${safePath}${safeSearch}${safeHash}`;
  } catch {
    return sanitizeUrlForDisplay(trimmed);
  }
}

function redactDevtoolsSegments(pathOrText: string): string {
  return pathOrText.replace(DEVTOOLS_PATH_RE, '$1<redacted>');
}

function stripTrailingUrlPunctuation(
  rawMatch: string,
  wrappedInSingleQuote: boolean,
): { readonly urlPart: string; readonly trailing: string } {
  let opens = 0;
  let closes = 0;
  for (let i = 0; i < rawMatch.length; i++) {
    const ch = rawMatch.charCodeAt(i);
    if (ch === 40 /* ( */) opens++;
    else if (ch === 41 /* ) */) closes++;
  }
  let end = rawMatch.length;
  while (end > 0) {
    const last = rawMatch[end - 1];
    if (
      last === '.' ||
      last === ',' ||
      last === ';' ||
      last === ':' ||
      last === '!' ||
      last === ']'
    ) {
      end--;
    } else if (last === "'" && wrappedInSingleQuote) {
      end--;
    } else if (last === ')') {
      if (closes > opens) {
        closes--;
        end--;
        continue;
      }
      break;
    } else {
      break;
    }
  }
  return { urlPart: rawMatch.slice(0, end), trailing: rawMatch.slice(end) };
}

export interface SanitizeUrlOptions {
  /**
   * Behavior when `rawUrl` cannot be parsed by `new URL(...)`:
   * - `'placeholder'` (default): returns `'<redacted-url>'`
   * - `'strip'`: strips userinfo, query, fragment, and `/devtools/` secrets while preserving safe text
   */
  readonly invalidFallback?: 'placeholder' | 'strip';
}

/**
 * Redacts credentials (`user:pass@`), query strings (`?...`), fragments (`#...`),
 * and `/devtools/(browser|page)/<secret>` paths from ANY URL form (`http(s)://`, `ws(s)://`,
 * `file://`, `about:`, `data:`, `blob:`, and protocol-relative `//user:pass@host/path?q#h`).
 */
export function sanitizeUrlForDisplay(
  rawUrl: string,
  options: SanitizeUrlOptions = {},
): string {
  const invalidFallback = options.invalidFallback ?? 'placeholder';
  const trimmed = rawUrl.trim();
  if (!trimmed) return invalidFallback === 'strip' ? trimmed : '<redacted-url>';

  if (trimmed.startsWith('//')) {
    try {
      const u = new URL(`https:${trimmed}`);
      return `//${u.host}${redactDevtoolsSegments(u.pathname)}`;
    } catch {
      return invalidFallback === 'strip'
        ? redactDevtoolsSegments(trimmed.replace(/^\/\/[^/@\s]+@/, '//').replace(/[?#].*$/, ''))
        : '<redacted-url>';
    }
  }

  try {
    const u = new URL(trimmed);
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') {
      return `${u.protocol}${u.pathname}`.replace(/[?#].*$/, '');
    }
    return `${u.protocol}//${u.host}${redactDevtoolsSegments(u.pathname)}`;
  } catch {
    if (invalidFallback === 'strip') {
      return redactDevtoolsSegments(
        trimmed.replace(/^([a-z][a-z0-9+.-]*:\/\/|\/\/)[^/@\s]+@/i, '$1').replace(/[?#].*$/, ''),
      );
    }
    return '<redacted-url>';
  }
}

export interface RedactSecretsOptions {
  /** Also masks `127.0.0.1:<port>` / `localhost:<port>` host:port strings (for CDP transport errors). */
  readonly maskLocalCdpHost?: boolean;
  /** Replace matched URLs with `'<redacted-endpoint>'` instead of keeping origin+pathname. */
  readonly collapseEndpoints?: boolean;
  /** Fallback mode passed to `sanitizeUrlForDisplay` for unparseable URL tokens. */
  readonly invalidUrlFallback?: 'placeholder' | 'strip';
}

/**
 * Strips credentials, query strings, fragments, `/devtools/(browser|page)/<secret>` tokens,
 * and sensitive query parameter values from ANY free-form error message or diagnostic string
 * (including `http(s)://`, `ws(s)://`, `file://`, `about:`, and protocol-relative `//...` URLs).
 */
export function redactSecretsInText(
  rawText: string,
  options: RedactSecretsOptions = {},
): string {
  const collapse = options.collapseEndpoints === true;
  const fallback = options.invalidUrlFallback ?? 'placeholder';
  let out = rawText
    .replace(
      /(?:(?:https?|wss?|file):\/\/|about:)[^\s"`<>]+/gi,
      (rawMatch, offset: number, full: string) => {
        const { urlPart, trailing } = stripTrailingUrlPunctuation(
          rawMatch,
          offset > 0 && full[offset - 1] === "'",
        );
        const replacement = collapse
          ? '<redacted-endpoint>'
          : sanitizeUrlForDisplay(urlPart, { invalidFallback: fallback });
        return replacement + trailing;
      },
    )
    .replace(
      /(^|[\s([{"'`=,]|(?<!\b(?:https?|wss?|file)):)(\/\/[^\s"`<>]+)/gi,
      (_fullMatch, lead: string, rawUrl: string, offset: number, full: string) => {
        const start = offset + lead.length;
        const { urlPart, trailing } = stripTrailingUrlPunctuation(
          rawUrl,
          start > 0 && full[start - 1] === "'",
        );
        const replacement = collapse
          ? '<redacted-endpoint>'
          : sanitizeUrlForDisplay(urlPart, { invalidFallback: fallback });
        return lead + replacement + trailing;
      },
    )
    .replace(DEVTOOLS_PATH_RE, '$1<redacted>')
    .replace(SENSITIVE_QUERY_PARAM_RE, '$1<redacted>');

  if (options.maskLocalCdpHost === true) {
    out = out.replace(LOCAL_CDP_HOST_PORT_RE, '<local-cdp-host>');
  }
  return out;
}

/**
 * Strictly validates that a `--cdp-url` points to a local Chromium loopback endpoint
 * (`127.0.0.1` or `localhost`) over `http:` or `ws:`, rejecting embedded credentials and `#hash`.
 * Never echoes raw URLs or tokens into thrown errors.
 */
export function validateLocalCdpUrl(
  rawUrl: string,
  options: { readonly rejectHash?: boolean } = {},
): URL {
  const rejectHash = options.rejectHash ?? true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new RangeError('cdpUrl must be a valid local http:// or ws:// URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') {
    throw new RangeError('cdpUrl must use http: or ws: protocol on localhost');
  }
  if (parsed.username || parsed.password) {
    throw new RangeError('cdpUrl must not embed credentials');
  }
  if (rejectHash && parsed.hash) {
    throw new RangeError('cdpUrl must not include a URL fragment');
  }
  if (!LOCAL_CDP_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new RangeError('cdpUrl must target a local loopback host (127.0.0.1 or localhost)');
  }
  return parsed;
}
