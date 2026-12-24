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
const LOCAL_CDP_HOST_PORT_RE = /\b(?:127\.0\.0\.1|localhost|\[?::1\]?):\d+\b/gi;

function redactDevtoolsSegments(pathOrText: string): string {
  return pathOrText.replace(DEVTOOLS_PATH_RE, '$1<redacted>');
}

function stripTrailingUrlPunctuation(
  rawMatch: string,
  wrappedInSingleQuote: boolean,
): { readonly urlPart: string; readonly trailing: string } {
  let urlPart = rawMatch;
  let trailing = '';
  while (urlPart.length > 0) {
    const last = urlPart[urlPart.length - 1];
    if (
      last === '.' ||
      last === ',' ||
      last === ';' ||
      last === ':' ||
      last === '!' ||
      last === ']'
    ) {
      trailing = last + trailing;
      urlPart = urlPart.slice(0, -1);
    } else if (last === "'" && wrappedInSingleQuote) {
      trailing = last + trailing;
      urlPart = urlPart.slice(0, -1);
    } else if (last === ')') {
      const opens = (urlPart.match(/\(/g) ?? []).length;
      const closes = (urlPart.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        urlPart = urlPart.slice(0, -1);
        continue;
      }
      break;
    } else {
      break;
    }
  }
  return { urlPart, trailing };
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
      /(^|[\s([{"'`])(\/\/[^\s"`<>]+)/g,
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
