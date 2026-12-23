import { GUIDELINE_CATALOG } from '../../core/guideline-catalog.js';
import type {
  ConventionViolation,
  TokensV2Violation,
  TokenViolation,
} from '../../core/tokens/v2/types.js';
import type { FocusReadabilityReferenceItem } from '../../core/types/l1/focus.js';
import type { GuidelineItem } from '../../core/types/l1/guideline.js';
import type { SpecViolation } from '../../core/types/l2/spec.js';
import type { ExtendedScanView, ScanView } from '../../core/types/scan.js';
import { formatGuidelineEvidence } from '../guideline-evidence.js';
import { renderAdvisoriesHtmlSection } from '../standards/advisories.js';
import { escapeHtml } from './escape.js';

function isV1GuidelineItem(
  item: GuidelineItem | FocusReadabilityReferenceItem,
): item is GuidelineItem {
  return 'reference' in item;
}

function renderSpecViolationRow(
  v: SpecViolation | TokensV2Violation,
  en: boolean,
  evidence: (ids: readonly string[]) => string,
): string {
  const scopeText = typeof v.scope === 'string' ? v.scope : JSON.stringify(v.scope);
  if (v.basis === 'project-spec') {
    return `<p>${escapeHtml(v.ruleId)} · ${escapeHtml(scopeText)}
      · ${escapeHtml(v.reference)} · ${escapeHtml(v.direction)} · ${en ? 'Start / end' : '起止距'}
      ${escapeHtml(v.measured.start ?? '—')} / ${escapeHtml(v.measured.end ?? '—')}${escapeHtml(v.unit)}
      · ${en ? 'Expected' : '约定'} <code>${escapeHtml(JSON.stringify(v.expected))}</code>
      · Δ ${escapeHtml(v.delta.start)} / ${escapeHtml(v.delta.end)}${escapeHtml(v.unit)}</p>${evidence(v.atomIds)}`;
  }
  if (v.basis === 'project-token-spec') {
    const tv = v as TokenViolation;
    const detail =
      tv.metric === 'brandColor'
        ? `brandColor ${tv.measured} vs [${tv.expected.join(', ')}]`
        : `${tv.metric} ${tv.measured}${tv.unit} (nearest ${tv.nearest}${tv.unit}, Δ ${tv.delta}${tv.unit}, tol ${tv.tolerance}${tv.unit})`;
    return `<p><code>${escapeHtml(tv.ruleId)}</code> · ${escapeHtml(scopeText)} · ${escapeHtml(detail)}</p>${evidence(tv.atomIds)}`;
  }
  const cv = v as ConventionViolation;
  const u = cv.unit ?? '';
  return `<p><code>${escapeHtml(cv.ruleId)}</code> · ${escapeHtml(cv.kind)}.${escapeHtml(cv.metric)} (${escapeHtml(cv.direction)}) · ${escapeHtml(String(cv.measured))}${escapeHtml(u)} vs ${escapeHtml(String(cv.expected))}${escapeHtml(u)}</p>${evidence(cv.atomIds)}`;
}

export function renderStandards({ analysis }: ScanView | ExtendedScanView, en: boolean): string {
  const { guidelines, specViolations, specSkips, advisories } = analysis;
  if (!guidelines && !specViolations && !advisories) return '';
  const decisions = new Map(analysis.decisions.map((d) => [d.atomId, d]));
  const evidence = (ids: readonly string[]) => {
    const rows = ids.map((id) => {
      const atom = decisions.get(id);
      if (!atom) return escapeHtml(id);
      const r = atom.rect;
      return escapeHtml(
        `${id} · ${atom.selector} [${r.left}, ${r.top}] – [${r.right}, ${r.bottom}]`,
      );
    });
    return `<details class="sub"><summary>${en ? 'Layout boxes' : '布局框定位'} (${ids.length})</summary>${rows.join('<br>')}</details>`;
  };
  const panel = (title: string, contents: string) =>
    `<details style="background:var(--subpanel);padding:10px;overflow-wrap:anywhere"><summary>${title}</summary>${contents}</details>`;
  let html = '';
  if (guidelines) {
    const rows = guidelines.items.map((item) => {
      if (isV1GuidelineItem(item)) {
        const rule = Object.values(GUIDELINE_CATALOG).find(
          (r) => typeof r === 'object' && r.id === item.id,
        );
        const source =
          typeof rule === 'object' && rule.source.startsWith('https://')
            ? `<a href="${escapeHtml(rule.source)}" rel="noopener noreferrer">${en ? 'Source' : '参考文档'}</a>`
            : '';
        return `<p>${escapeHtml(formatGuidelineEvidence(item, en))} ${source}</p>${evidence(item.atomIds)}`;
      }
      const source = item.source.startsWith('https://')
        ? `<a href="${escapeHtml(item.source)}" rel="noopener noreferrer">${en ? 'Source' : '参考文档'}</a>`
        : '';
      return `<p><code>${escapeHtml(item.id)}</code> · ${escapeHtml(item.message)} ${source}</p>${evidence(item.atomIds)}`;
    });
    for (const skip of guidelines.ruleSkips ?? []) {
      rows.push(
        `<div class="sub">${escapeHtml(skip.ruleId)} · ${en ? 'Skipped' : '已跳过'} · ${escapeHtml(skip.skipReason)}</div>`,
      );
    }
    if (guidelines.coverage.truncated) {
      rows.push(
        `<div class="sub">${en ? 'Truncated' : '已截断'} · ${escapeHtml(guidelines.coverage.truncated)}</div>`,
      );
    }
    const count =
      guidelines.state === 'skipped'
        ? `${en ? 'Skipped' : '已跳过'} · ${escapeHtml(guidelines.skipReason)}`
        : guidelines.items.length;
    html += panel(
      `${en ? 'Platform Guidelines (unscored)' : '平台参考（不计分）'} · ${escapeHtml(guidelines.profile)} · ${count}`,
      `<div class="sub">${en ? 'Extraction confidence' : '采集置信度'} · ${escapeHtml(analysis.coverage?.extractionConfidence)}</div>${rows.join('')}`,
    );
  }
  if (specViolations) {
    const rows = specViolations.map((v) => renderSpecViolationRow(v, en, evidence));
    for (const skip of specSkips ?? []) {
      rows.push(
        `<div class="sub">${escapeHtml(skip.ruleId)} · ${en ? 'Skipped' : '已跳过'} · ${escapeHtml(skip.skipReason)}</div>`,
      );
    }
    html += panel(
      `${en ? 'Project Spec · deviations' : '项目规格 · 偏差'} ${specViolations.length}
      · ${en ? 'skipped' : '跳过'} ${specSkips?.length ?? 0}`,
      rows.join(''),
    );
  }
  if (advisories) {
    html += renderAdvisoriesHtmlSection(advisories, en ? 'en' : 'zh');
  }
  return html;
}
