import type { ReportLang } from '../../core/types/base.js';
import type { SpecViolation } from '../../core/types/l2/spec.js';
import type {
  ConventionViolation,
  EvaluateTokensV2Result,
  SpecSkipEntry,
  TokensV2Violation,
  TokenViolation,
} from '../../core/tokens/v2/types.js';
import { escapeHtml } from '../html/escape.js';

export interface TokensReportSummary {
  readonly violationCount: number;
  readonly tokenViolationCount: number;
  readonly conventionViolationCount: number;
  readonly skipCount: number;
  readonly passedProofCount: number;
  readonly evaluatedSampleCount: number;
  readonly affectsScore: false;
  readonly affectsGate: false;
}

export function summarizeTokensV2Result(result: EvaluateTokensV2Result): TokensReportSummary {
  let tokenViolationCount = 0;
  let conventionViolationCount = 0;
  for (const v of result.violations) {
    if (v.basis === 'project-token-spec') tokenViolationCount++;
    else conventionViolationCount++;
  }
  return {
    violationCount: result.violations.length,
    tokenViolationCount,
    conventionViolationCount,
    skipCount: result.specSkips.length,
    passedProofCount: result.passedProofs.length,
    evaluatedSampleCount: result.evaluatedSampleCount,
    affectsScore: false,
    affectsGate: false,
  };
}

function formatViolationDetail(v: TokensV2Violation, lang: ReportLang = 'en'): string {
  const en = lang === 'en';
  if (v.basis === 'project-token-spec') {
    const tv = v as TokenViolation;
    if (tv.metric === 'brandColor') {
      return `brandColor measured=${tv.measured} expected=[${tv.expected.join(', ')}]`;
    }
    return `${tv.metric} measured=${tv.measured}${tv.unit} ${en ? 'nearest' : '最近'}=${tv.nearest}${tv.unit} delta=${tv.delta}${tv.unit} (tol ${tv.tolerance}${tv.unit})`;
  }
  const cv = v as ConventionViolation;
  const unit = cv.unit ?? '';
  return `${cv.kind}.${cv.metric} (${cv.direction}) measured=${cv.measured}${unit} expected=${cv.expected}${unit}`;
}

/**
 * Canonical type-safe summary formatter for L2 `SpecViolation` (v1) and `TokensV2Violation` (v2),
 * shared by CLI text output and HTML report sections without untyped `as unknown as` casts.
 */
export function formatSpecViolationSummary(
  v: SpecViolation | TokensV2Violation,
  lang: ReportLang = 'en',
): string {
  const en = lang === 'en';
  if (v.basis === 'project-spec') {
    const scopeText = typeof v.scope === 'string' ? v.scope : JSON.stringify(v.scope);
    return `${v.ruleId} · ${scopeText} · ${v.reference} · ${v.direction} · ${en ? 'Start / end' : '起止距'} ${v.measured.start ?? '—'} / ${v.measured.end ?? '—'}${v.unit} · ${en ? 'Expected' : '约定'} ${JSON.stringify(v.expected)} · Δ ${v.delta.start} / ${v.delta.end}${v.unit}`;
  }
  if (v.basis === 'project-token-spec') {
    const tv = v as TokenViolation;
    const scopeText = typeof tv.scope === 'string' ? tv.scope : JSON.stringify(tv.scope);
    const detail =
      tv.metric === 'brandColor'
        ? `brandColor ${tv.measured} vs [${tv.expected.join(', ')}]`
        : `${tv.metric} ${tv.measured}${tv.unit} (${en ? 'nearest' : '最近'} ${tv.nearest}${tv.unit}, Δ ${tv.delta}${tv.unit}, tol ${tv.tolerance}${tv.unit})`;
    return `${tv.ruleId} · ${scopeText} · ${detail}`;
  }
  const cv = v as ConventionViolation;
  const u = cv.unit ?? '';
  return `${cv.ruleId} · ${cv.kind}.${cv.metric} (${cv.direction}) · ${String(cv.measured)}${u} vs ${String(cv.expected)}${u}`;
}

export function renderTokensV2HtmlSection(
  result: EvaluateTokensV2Result,
  lang: ReportLang = 'en',
): string {
  const title =
    lang === 'zh' ? 'L2 设计 Token 与项目约定检查（不计分）' : 'L2 Design Tokens & Conventions (Non-Scoring)';
  const summary = summarizeTokensV2Result(result);

  const rows = result.violations
    .map(
      (v) =>
        `<tr><td><code>${escapeHtml(v.ruleId)}</code></td><td>${escapeHtml(v.basis)}</td><td>${escapeHtml(formatViolationDetail(v, lang))}</td><td><code>${escapeHtml(v.atomIds.join(', '))}</code></td></tr>`,
    )
    .join('');

  const skipRows = result.specSkips
    .map(
      (s: SpecSkipEntry) =>
        `<li><code>${escapeHtml(s.ruleId)}</code> (${escapeHtml(s.metric)}): ${escapeHtml(s.reason)}</li>`,
    )
    .join('');

  return [
    `<section class="standards-l2" data-tier="l2">`,
    `<h3>${escapeHtml(title)}</h3>`,
    `<p class="standards-summary">violations=${escapeHtml(String(summary.violationCount))}, skips=${escapeHtml(String(summary.skipCount))}, proofs=${escapeHtml(String(summary.passedProofCount))}</p>`,
    result.violations.length > 0
      ? `<table><thead><tr><th>Rule</th><th>Basis</th><th>Detail</th><th>Atoms</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="standards-empty">${lang === 'zh' ? '无 L2 Token 或约定违规。' : 'No L2 token or convention violations.'}</p>`,
    skipRows ? `<ul class="standards-skips">${skipRows}</ul>` : '',
    `</section>`,
  ].join('');
}
