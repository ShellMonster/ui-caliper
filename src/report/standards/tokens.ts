import type { ReportLang } from '../../core/types/base.js';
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

function formatViolationDetail(v: TokensV2Violation): string {
  if (v.basis === 'project-token-spec') {
    const tv = v as TokenViolation;
    if (tv.metric === 'brandColor') {
      return `brandColor measured=${tv.measured} expected=[${tv.expected.join(', ')}]`;
    }
    return `${tv.metric} measured=${tv.measured}${tv.unit} nearest=${tv.nearest}${tv.unit} delta=${tv.delta}${tv.unit} (tol ${tv.tolerance}${tv.unit})`;
  }
  const cv = v as ConventionViolation;
  const unit = cv.unit ?? '';
  return `${cv.kind}.${cv.metric} (${cv.direction}) measured=${cv.measured}${unit} expected=${cv.expected}${unit}`;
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
        `<tr><td><code>${escapeHtml(v.ruleId)}</code></td><td>${escapeHtml(v.basis)}</td><td>${escapeHtml(formatViolationDetail(v))}</td><td><code>${escapeHtml(v.atomIds.join(', '))}</code></td></tr>`,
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
