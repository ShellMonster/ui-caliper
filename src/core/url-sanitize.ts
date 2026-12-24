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
  /([?&][^=&\s'"`#<>]*?(?:token|key|auth|secret|session|password|sig|jwt|code|state|nonce)[^=&\s'"`#<>]*=)[^&\s'"`#<>)]+/gi;
const SENSITIVE_PARAM_NAME_RE =
  /(?:token|secret|password|passwd|pwd|auth|api[_-]?key|jwt|bearer|session|sess|cookie|credential|cred|sig|signature|nonce|private|client[_-]?secret|access|refresh|oauth|otp|code|state)/i;
const JWT_VALUE_RE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const HIGH_ENTROPY_SECRET_RE = /^[A-Za-z0-9._~+/-]{24,}=*$/;
const LOCAL_CDP_HOST_PORT_RE = /\b(?:127\.0\.0\.1|localhost|\[?::1\]?):\d+\b/gi;

function isSensitiveParam(key: string, value: string): boolean {
  if (SENSITIVE_PARAM_NAME_RE.test(key)) return true;
  if (JWT_VALUE_RE.test(value)) return true;
  if (HIGH_ENTROPY_SECRET_RE.test(value) && /[A-Za-z]/.test(value) && /[0-9]/.test(value)) {
    return true;
  }
  return false;
}

function sanitizeHashRoute(rawHash: string): string {
  if (!rawHash || rawHash === '#') return '';
  const body = rawHash.slice(1);
  // Strip sensitive query segment inside SPA hash routes like `#/cb?token=SECRET&tab=1`
  const qIdx = body.indexOf('?');
  if (qIdx >= 0) {
    const hashPath = redactDevtoolsSegments(body.slice(0, qIdx));
    const params = new URLSearchParams(body.slice(qIdx + 1));
    const safePairs: string[] = [];
    for (const [k, v] of params.entries()) {
      if (isSensitiveParam(k, v)) continue;
      safePairs.push(v === '' ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    }
    const qs = safePairs.length > 0 ? `?${safePairs.join('&')}` : '';
    return hashPath || qs ? `#${hashPath}${qs}` : '';
  }
  // Handle OAuth-style `#access_token=SECRET&state=XYZ` fragments
  if (body.includes('=')) {
    const params = new URLSearchParams(body);
    const safePairs: string[] = [];
    for (const [k, v] of params.entries()) {
      if (isSensitiveParam(k, v)) continue;
      safePairs.push(v === '' ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    }
    return safePairs.length > 0 ? `#${safePairs.join('&')}` : '';
  }
  return `#${redactDevtoolsSegments(body)}`;
}

/**
 * Sanitizes a URL for `provenance.key.requested` / route identity:
 * - Always strips embedded credentials (`user:pass@`) and `/devtools/(browser|page)/<secret>` tokens.
 * - Drops sensitive query/hash parameters (tokens, keys, auth, secrets, passwords, JWTs, high-entropy secrets).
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
    const safePath = redactDevtoolsSegments(u.pathname);
    const safeQueryPairs: string[] = [];
    if (u.search.length > 1) {
      const rawPairs = u.search.slice(1).split('&');
      for (const pair of rawPairs) {
        if (!pair) continue;
        const eqIdx = pair.indexOf('=');
        const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
        const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
        let decodedKey = rawKey;
        let decodedVal = rawVal;
        try {
          decodedKey = decodeURIComponent(rawKey);
          decodedVal = decodeURIComponent(rawVal);
        } catch {
          // keep raw tokens when malformed percent-encoding is present
        }
        if (isSensitiveParam(decodedKey, decodedVal)) continue;
        safeQueryPairs.push(pair);
      }
    }
    const safeSearch = safeQueryPairs.length > 0 ? `?${safeQueryPairs.join('&')}` : '';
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
