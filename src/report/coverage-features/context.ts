import { normalizeReportLang } from '../../core/i18n.js';
import type { PixelFallbackProjection } from '../../core/coverage/render-evidence.js';
import type { ReportLang } from '../../core/types/base.js';
import type { ReadState, UnscorableReason } from '../../core/types/observation.js';
import { escapeHtml } from '../html/escape.js';

export interface FoldContextSummary {
  readonly foldIndex: number;
  readonly totalFolds: number;
  readonly scrollY: number;
  readonly stopReason?: string;
}

export interface CoverageContextProjectionInput {
  readonly unscorableReason?: UnscorableReason;
  readonly pixelFallback?: ReadState<PixelFallbackProjection>;
  readonly fold?: FoldContextSummary;
  readonly colorScheme?: 'light' | 'dark';
  readonly redirectedFrom?: string;
  readonly authRedirectWarning?: string;
}

export interface ProjectedCoverageContext {
  readonly completeCoverageClaimed: false;
  readonly unscorableLabel?: string;
  readonly pixelFallbackLabel?: string;
  readonly foldLabel?: string;
  readonly colorScheme?: 'light' | 'dark';
  readonly redirectNotice?: string;
}

const UNSCORABLE_LABELS: Record<UnscorableReason, Readonly<{ zh: string; en: string }>> = {
  'blocked-bot-defense': { zh: '被反爬/WAF拦截', en: 'Blocked by bot defense / WAF' },
  'auth-wall': { zh: '需登录鉴权', en: 'Gated by authentication wall' },
  'consent-wall': { zh: '被隐私同意墙阻塞', en: 'Blocked by consent wall' },
  'cross-origin-iframe': { zh: '主界面位于跨域 iframe', en: 'Primary content inside cross-origin iframe' },
  'canvas-only': { zh: '纯 Canvas 渲染面', en: 'Canvas-only surface without DOM atoms' },
  'webgl-scene': { zh: '纯 WebGL 场景', en: 'WebGL scene without DOM atoms' },
  'blank-paint': { zh: '首屏渲染空白', en: 'Blank painted viewport' },
  'unhydrated-spa-shell': { zh: 'SPA 外壳未完成水合', en: 'Unhydrated SPA shell' },
  'empty-document': { zh: '空文档', en: 'Empty document' },
  'zero-visible-atoms': { zh: '无可见可评原子', en: 'Zero visible scorable atoms' },
};

/**
 * Redacts credentials (`user:pass@`), query parameters (`?token=...`), and fragments (`#...`)
 * from ANY URL form (including `http(s)://`, `ws(s)://`, `about:blank?token=...`, `file://`,
 * and protocol-relative `//user:pass@host/path`) before projecting into JSON or HTML reports.
 */
export function sanitizeReportUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  const redactDevtools = (p: string): string =>
    p.replace(/(\/devtools\/(?:browser|page)\/)[^/?#]+/gi, '$1<redacted>');

  // Protocol-relative URL: //user:pass@host/devtools/browser/SECRET?q#h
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

function sanitizeFreeTextUrls(text: string): string {
  return text
    .replace(/(?:(?:https?|wss?|file|about):[^\s'"<>]+|\/\/[^\s'"<>]+)/gi, (m) => sanitizeReportUrl(m))
    .replace(/([?&](?:token|key|auth|secret|session|password|code|jwt)=)[^&\s'"<>]+/gi, '$1<redacted>');
}

export function formatUnscorableReason(
  reason: UnscorableReason,
  lang: ReportLang = 'en',
): string {
  const l = normalizeReportLang(lang);
  return UNSCORABLE_LABELS[reason][l];
}

export function formatPixelFallbackState(
  state: ReadState<PixelFallbackProjection>,
  lang: ReportLang = 'en',
): string {
  const l = normalizeReportLang(lang);
  if (state.state === 'measured') {
    const pct = Math.round(state.data.nonUniformInkRatio * 1000) / 10;
    return l === 'zh'
      ? `像素兜底：主表面=${state.data.dominantSurface}，非均匀墨迹占比=${pct}%`
      : `Pixel fallback: surface=${state.data.dominantSurface}, non-uniform ink=${pct}%`;
  }
  if (state.state === 'not-run') {
    return l === 'zh'
      ? `像素兜底未运行（${state.reason}）`
      : `Pixel fallback not-run (${state.reason})`;
  }
  return l === 'zh' ? '像素兜底状态未知' : 'Pixel fallback unknown';
}

export function formatFoldLabel(fold: FoldContextSummary, lang: ReportLang = 'en'): string {
  const l = normalizeReportLang(lang);
  const base =
    l === 'zh'
      ? `第 ${fold.foldIndex + 1}/${fold.totalFolds} 屏 (scrollY=${fold.scrollY}px)`
      : `Fold ${fold.foldIndex + 1}/${fold.totalFolds} (scrollY=${fold.scrollY}px)`;
  return fold.stopReason ? `${base} [${fold.stopReason}]` : base;
}

export function projectCoverageContext(
  input: CoverageContextProjectionInput,
  lang: ReportLang = 'en',
): ProjectedCoverageContext {
  const l = normalizeReportLang(lang);
  const safeRedirectedFrom = input.redirectedFrom ? sanitizeReportUrl(input.redirectedFrom) : undefined;
  const safeAuthWarning = input.authRedirectWarning
    ? sanitizeFreeTextUrls(input.authRedirectWarning)
    : undefined;

  const redirectNotice = safeAuthWarning
    ? safeAuthWarning
    : safeRedirectedFrom
      ? l === 'zh'
        ? `重定向自 ${safeRedirectedFrom}`
        : `Redirected from ${safeRedirectedFrom}`
      : undefined;

  return {
    completeCoverageClaimed: false,
    ...(input.unscorableReason
      ? { unscorableLabel: formatUnscorableReason(input.unscorableReason, l) }
      : {}),
    ...(input.pixelFallback
      ? { pixelFallbackLabel: formatPixelFallbackState(input.pixelFallback, l) }
      : {}),
    ...(input.fold ? { foldLabel: formatFoldLabel(input.fold, l) } : {}),
    ...(input.colorScheme ? { colorScheme: input.colorScheme } : {}),
    ...(redirectNotice ? { redirectNotice } : {}),
  };
}

/** Renders an XSS-safe, secret-redacted HTML snippet summarizing Track B1 coverage context metadata. */
export function renderCoverageContextHtml(
  input: CoverageContextProjectionInput,
  lang: ReportLang = 'en',
): string {
  const projected = projectCoverageContext(input, lang);
  const badges: string[] = [];
  if (projected.unscorableLabel) {
    badges.push(`<span class="cov-badge cov-unscorable">${escapeHtml(projected.unscorableLabel)}</span>`);
  }
  if (projected.pixelFallbackLabel) {
    badges.push(`<span class="cov-badge cov-fallback">${escapeHtml(projected.pixelFallbackLabel)}</span>`);
  }
  if (projected.foldLabel) {
    badges.push(`<span class="cov-badge cov-fold">${escapeHtml(projected.foldLabel)}</span>`);
  }
  if (projected.colorScheme) {
    badges.push(`<span class="cov-badge cov-scheme">${escapeHtml(projected.colorScheme)}</span>`);
  }
  if (projected.redirectNotice) {
    badges.push(`<span class="cov-badge cov-redirect">${escapeHtml(projected.redirectNotice)}</span>`);
  }
  return badges.length > 0 ? `<div class="coverage-context">${badges.join('')}</div>` : '';
}
