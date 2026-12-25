import type { Page, Request } from 'playwright';
import { pickLang } from '../../../core/i18n.js';
import type { ReportLang } from '../../../core/types/base.js';
import { sanitizeUrlForDisplay } from '../../../core/url-sanitize.js';

export interface MainDocument {
  url: string;
  httpStatus?: number;
  failure?: string;
  pageErrorCount: number;
  consoleErrorCount: number;
  serviceWorkerBlockedHint: boolean;
  errorCategories: string[];
}

const MAX_ERROR_CATEGORIES = 4;
const SW_ERROR_RE = /\b(?:service[\s_-]*worker|mockserviceworker|msw)\b|navigator\.serviceworker/i;
const STANDARD_ERROR_NAMES: ReadonlySet<string> = new Set([
  'Error',
  'TypeError',
  'ReferenceError',
  'SyntaxError',
  'RangeError',
  'URIError',
  'EvalError',
  'AggregateError',
  'DOMException',
  'SecurityError',
  'NetworkError',
  'AbortError',
  'NotAllowedError',
  'InvalidStateError',
  'QuotaExceededError',
  'ChunkLoadError',
]);

function normalizeStandardErrorCategory(rawName: unknown): string {
  if (typeof rawName === 'string' && STANDARD_ERROR_NAMES.has(rawName)) {
    return rawName;
  }
  return 'RuntimeError';
}

export function isBrowserErrorPage(url: string): boolean {
  return /^(?:chrome-error:|edge-error:|about:(?:neterror|certerror|blocked)(?:[?#]|$))/i.test(url);
}

// Only a main-frame commit consumes a response. In particular, a 204/205 reload
// leaves the old document alive, even if its next event is a same-URL hash change.
export function trackMainDocument(page: Page): MainDocument {
  const document: MainDocument = {
    url: page.url(),
    pageErrorCount: 0,
    consoleErrorCount: 0,
    serviceWorkerBlockedHint: false,
    errorCategories: [],
  };
  let pending: Request | undefined;
  let status: number | undefined;

  const recordCategory = (category: string): void => {
    if (
      document.errorCategories.length < MAX_ERROR_CATEGORIES &&
      !document.errorCategories.includes(category)
    ) {
      document.errorCategories.push(category);
    }
  };

  page.on('pageerror', (err) => {
    document.pageErrorCount++;
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (SW_ERROR_RE.test(rawMsg)) {
      document.serviceWorkerBlockedHint = true;
    }
    // Never retain raw error message text (may contain tokens/passwords/PII); record only allowlisted Error.name.
    recordCategory(normalizeStandardErrorCategory(err instanceof Error ? err.name : undefined));
  });
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') {
      document.consoleErrorCount++;
      if (SW_ERROR_RE.test(msg.text())) {
        document.serviceWorkerBlockedHint = true;
      }
      recordCategory('ConsoleError');
    } else if (type === 'warning' && SW_ERROR_RE.test(msg.text())) {
      document.serviceWorkerBlockedHint = true;
    }
  });
  page.on('request', (request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    pending = request;
    status = undefined;
    document.pageErrorCount = 0;
    document.consoleErrorCount = 0;
    document.serviceWorkerBlockedHint = false;
    document.errorCategories = [];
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

/**
 * Builds a concise diagnostic hint containing ONLY structured error counts,
 * allowlisted standard Error.name categories, and static Service Worker guidance
 * (NEVER echoes raw pageerror or console.error message text).
 */
export function buildZeroAtomDiagnosticHint(
  doc: MainDocument,
  allowServiceWorkers: boolean,
  lang: ReportLang = 'zh',
): string | undefined {
  const totalErrors = doc.pageErrorCount + doc.consoleErrorCount;
  if (totalErrors === 0 && !(doc.serviceWorkerBlockedHint && !allowServiceWorkers)) {
    return undefined;
  }
  if (totalErrors === 0 && doc.serviceWorkerBlockedHint && !allowServiceWorkers) {
    return pickLang(
      lang,
      '检测到页面尝试注册 Service Worker 但被默认策略阻止（atoms=0）；若应用依赖 MSW / Service Worker 渲染，请传入 --allow-service-workers 或 allowServiceWorkers: true 后重试。',
      'Service Worker registration was blocked by default (0 atoms extracted); re-run with --allow-service-workers or allowServiceWorkers: true if this app relies on MSW or Service Workers.',
    );
  }
  const counts = pickLang(
    lang,
    `页面加载期间检测到 ${doc.pageErrorCount} 条未捕获异常、${doc.consoleErrorCount} 条控制台错误`,
    `Detected ${doc.pageErrorCount} uncaught pageerror(s) and ${doc.consoleErrorCount} console error(s) during page load`,
  );
  const categoryPart =
    doc.errorCategories.length > 0
      ? pickLang(
          lang,
          `（错误类别：${doc.errorCategories.join('、')}）`,
          ` (categories: ${doc.errorCategories.join(', ')})`,
        )
      : '';
  const swPart = !allowServiceWorkers
    ? pickLang(
        lang,
        doc.serviceWorkerBlockedHint
          ? '；检测到 Service Worker / MSW 相关拦截或报错（默认阻止 Service Worker），若应用依赖本地 Mock/SW 请传入 --allow-service-workers 或 allowServiceWorkers: true 后重试。'
          : '；当前默认阻止 Service Worker，若应用依赖 MSW/Service Worker 渲染请传入 --allow-service-workers 或 allowServiceWorkers: true。',
        doc.serviceWorkerBlockedHint
          ? '; Service Worker / MSW block or failure detected while Service Workers are blocked by default — re-run with --allow-service-workers or allowServiceWorkers: true if this app relies on SW/MSW.'
          : '; Service Workers are blocked by default — pass --allow-service-workers or allowServiceWorkers: true if this app depends on MSW/Service Workers.',
      )
    : '';
  return `${counts}${categoryPart}${swPart}`;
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
  return sanitizeUrlForDisplay(raw, { invalidFallback: 'strip' });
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
