import type { Page, Request } from 'playwright';
import { pickLang } from '../../../core/i18n.js';
import type { ReportLang } from '../../../core/types/base.js';

export interface MainDocument {
  url: string;
  httpStatus?: number;
  failure?: string;
}

export function isBrowserErrorPage(url: string): boolean {
  return /^(?:chrome-error:|edge-error:|about:(?:neterror|certerror|blocked)(?:[?#]|$))/i.test(url);
}

// Only a main-frame commit consumes a response. In particular, a 204/205 reload
// leaves the old document alive, even if its next event is a same-URL hash change.
export function trackMainDocument(page: Page): MainDocument {
  const document: MainDocument = { url: page.url() };
  let pending: Request | undefined;
  let status: number | undefined;
  page.on('request', (request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    pending = request;
    status = undefined;
  });
  page.on('response', (response) => {
    if (response.request() !== pending) return;
    const code = response.status();
    if (code === 204 || code === 205 || code === 304) {
      pending = undefined;
      return;
    }
    status = code;
  });
  page.on('requestfailed', (request) => {
    if (request !== pending) return;
    pending = undefined;
    const reason = request.failure()?.errorText;
    if (reason === 'net::ERR_ABORTED') return; // Superseded navigation or download.
    const safeFailUrl = sanitizeRedirectDisplayUrl(request.url());
    document.url = request.url();
    document.httpStatus = undefined;
    document.failure = `Navigation failed for ${safeFailUrl}: ${reason ?? 'network error'}`;
  });
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    document.url = frame.url();
    if (isBrowserErrorPage(document.url)) {
      document.httpStatus = undefined;
      document.failure ??= `Navigation failed: browser error page ${sanitizeRedirectDisplayUrl(document.url)}`;
    } else if (!/^https?:/i.test(document.url)) {
      document.httpStatus = undefined;
      document.failure = undefined;
    } else if (
      pending &&
      status !== undefined &&
      pending.url().split('#')[0] === document.url.split('#')[0]
    ) {
      document.httpStatus = status;
      document.failure = undefined;
    } else {
      return; // Fragment or history change, no new document.
    }
    pending = undefined;
  });
  return document;
}

export function documentFailure(
  document: MainDocument,
  allowHttpErrorStatus?: boolean,
): string | undefined {
  if (document.failure) return document.failure;
  if (!/^https?:/i.test(document.url)) return;
  const code = document.httpStatus;
  if (code === undefined) return 'Missing HTTP response';
  if (!allowHttpErrorStatus && (code < 200 || code >= 400)) return `HTTP ${code} loading page`;
}

const DOCS_OR_CONTENT_PREFIX_RE =
  /^\/(?:docs?|documentation|guide|guides|blog|reference|learn|tutorial|tutorials|examples|changelog|wiki|help|faq)(?:\/|$)/i;
const AUTH_REDIRECT_PATH_RE =
  /(?:(?:^|\/)(?:login|log-in|log_in|signin|sign-in|sign_in|authorize)(?:\/[^/]*)?$|(?:^|\/)(?:auth|sso|oauth2?|connect|openid-connect)\/(?:v\d+\/)?(?:login|log-in|signin|sign-in|authorize|authenticate|auth|saml|oidc|callback)\/?$|^\/(?:auth|authenticate|sso|oauth2?)\/?$)/i;

function normalizeRouteTarget(url: URL): {
  readonly pathname: string;
  readonly hashPath: string;
  readonly key: string;
} {
  const pathname = url.pathname || '/';
  const hashPath = url.hash.startsWith('#/') ? url.hash.slice(1).split('?')[0] : '';
  return { pathname, hashPath, key: `${pathname}${hashPath}` };
}

function isAuthPath(path: string): boolean {
  if (!path || DOCS_OR_CONTENT_PREFIX_RE.test(path)) return false;
  return AUTH_REDIRECT_PATH_RE.test(path);
}

function isAuthRoute(url: URL): boolean {
  const { pathname, hashPath } = normalizeRouteTarget(url);
  if (hashPath) {
    return isAuthPath(hashPath) || (pathname !== '/' && isAuthPath(pathname));
  }
  return isAuthPath(pathname);
}

function sanitizeRedirectDisplayUrl(raw: string): string {
  const trimmed = raw.trim();
  const redactDevtools = (p: string): string =>
    p.replace(/(\/devtools\/(?:browser|page)\/)[^/?#]+/gi, '$1<redacted>');
  if (trimmed.startsWith('//')) {
    try {
      const u = new URL(`https:${trimmed}`);
      return `//${u.host}${redactDevtools(u.pathname)}`;
    } catch {
      return redactDevtools(trimmed.replace(/^\/\/[^/@\s]+@/, '//').replace(/[?#].*$/, ''));
    }
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') {
      return `${u.protocol}${u.pathname}`.replace(/[?#].*$/, '');
    }
    return `${u.protocol}//${u.host}${redactDevtools(u.pathname)}`;
  } catch {
    return redactDevtools(
      trimmed.replace(/^([a-z][a-z0-9+.-]*:\/\/|\/\/)[^/@\s]+@/i, '$1').replace(/[?#].*$/, ''),
    );
  }
}

export function detectAuthRedirect(
  requestedUrl: string,
  finalUrl: string,
  lang: ReportLang = 'zh',
): { readonly redirectedFrom: string; readonly authRedirectWarning: string } | undefined {
  let req: URL;
  let fin: URL;
  try {
    req = new URL(requestedUrl);
    fin = new URL(finalUrl);
  } catch {
    return undefined;
  }
  const reqNorm = normalizeRouteTarget(req);
  const finNorm = normalizeRouteTarget(fin);
  if (reqNorm.key === finNorm.key) return undefined;
  if (isAuthRoute(req)) return undefined;
  if (!isAuthRoute(fin)) return undefined;
  const safeReq = sanitizeRedirectDisplayUrl(requestedUrl);
  const safeFin = sanitizeRedirectDisplayUrl(finalUrl);
  const authRedirectWarning = pickLang(
    lang,
    `目标页面发生登录/鉴权重定向：请求 ${safeReq} 实际落至 ${safeFin}（当前扫描结果为登录页而非目标业务页，请注入会话后复扫）`,
    `Auth/login redirect detected: requested ${safeReq} landed on ${safeFin} (scanned login page instead of target route; supply an authenticated session to scan the target page)`,
  );
  return { redirectedFrom: safeReq, authRedirectWarning };
}
