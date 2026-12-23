import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import type { ReportLang } from '../../core/types/base.js';
import type { CssRootCauseHint } from '../../core/types/l0/extensions.js';
import { escapeHtml } from '../html/escape.js';

export interface ProjectedRootCause {
  readonly patternId: CssRootCauseHint['patternId'];
  readonly culpritSelector: string;
  readonly confidence: CssRootCauseHint['confidence'];
  readonly confidenceLabel: string;
  readonly properties: CssRootCauseHint['properties'];
  readonly summary: string;
  readonly suggestedCssFix: string;
  readonly autoFix: false;
}

export function projectRootCauseHint(
  hint: CssRootCauseHint,
  lang?: ReportLang,
): ProjectedRootCause {
  const resolvedLang = normalizeReportLang(lang);
  const confidenceLabel =
    hint.confidence === 'supported'
      ? pickLang(resolvedLang, '证据支持', 'Supported')
      : pickLang(resolvedLang, '假设推断', 'Hypothesis');

  return {
    patternId: hint.patternId,
    culpritSelector: hint.culpritSelector,
    confidence: hint.confidence,
    confidenceLabel,
    properties: hint.properties,
    summary: hint.summary,
    suggestedCssFix: hint.suggestedCssFix,
    autoFix: false,
  };
}

export function renderRootCauseHtml(
  hint: CssRootCauseHint,
  lang?: ReportLang,
): string {
  const projected = projectRootCauseHint(hint, lang);
  const resolvedLang = normalizeReportLang(lang);
  const badgeClass =
    projected.confidence === 'supported'
      ? 'rc-confidence-supported'
      : 'rc-confidence-hypothesis';
  const title = pickLang(resolvedLang, 'CSS 根因提示（仅供参考，不自动改写）', 'CSS Root-Cause Hint (Advisory, No Auto-Fix)');
  const fixLabel = pickLang(resolvedLang, '建议排查：', 'Suggested check: ');

  const propsHtml = projected.properties
    .map(
      (p) =>
        `<li><code>${escapeHtml(p.selector)}</code> · <code>${escapeHtml(p.property)}: ${escapeHtml(p.computedValue)}</code></li>`,
    )
    .join('');

  return [
    `<div class="root-cause-card" data-pattern="${escapeHtml(projected.patternId)}">`,
    `<div class="rc-header"><strong>${escapeHtml(title)}</strong> `,
    `<span class="${badgeClass}">${escapeHtml(projected.confidenceLabel)}</span> `,
    `<code>${escapeHtml(projected.patternId)}</code></div>`,
    `<div class="rc-summary">${escapeHtml(projected.summary)}</div>`,
    `<div class="rc-culprit"><code>${escapeHtml(projected.culpritSelector)}</code></div>`,
    propsHtml ? `<ul class="rc-props">${propsHtml}</ul>` : '',
    `<div class="rc-fix"><span>${escapeHtml(fixLabel)}</span>${escapeHtml(projected.suggestedCssFix)}</div>`,
    `</div>`,
  ].join('');
}
