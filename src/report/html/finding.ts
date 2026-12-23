import { EXTENDED_RULE_CATALOG, type ExtendedFindingRule } from '../../core/rule-catalog.js';
import type { ReportLang } from '../../core/types/base.js';
import type { ExtendedLayoutFinding, OpticalV2Metrics } from '../../core/types/l0/extensions.js';
import type { ExtendedScanView, ScanView } from '../../core/types/scan.js';
import {
  formatEvidenceSource,
  safeUnitLabel,
  type ViewCoverageSummary,
} from '../coverage/format.js';
import { renderRootCauseHtml } from '../dynamic/root-cause.js';
import {
  describeFinding,
  formatSpacingMeasuredUnit,
  toReportFinding,
} from '../finding-evidence.js';
import { escapeHtml, safeSeverityClass } from './escape.js';

export function renderFindingsSection(
  res: ScanView | ExtendedScanView,
  viewCoverage: ViewCoverageSummary,
  lang: ReportLang,
): string {
  const en = lang === 'en';
  const m = res.analysis.metrics;
  const unit = viewCoverage.unit;
  const zeroFindingsCaveat = viewCoverage.hasLimitations
    ? en
      ? ' (Executed checks only; unexecuted, occluded, truncated, or unrecorded stages were not verified.)'
      : '（仅代表已执行检测未命中；未执行、被遮挡、被截断或未记录阶段未验证。）'
    : '';

  if (res.analysis.findings.length === 0 && !res.error) {
    return `<div class="ok-box">${
      en
        ? `No alignment, spacing, optical centering, contrast, collision, overflow, or mobile guideline findings detected (Rail coverage ${Math.round(m.railCoverageRatio * 100)}%, aligned edges ${m.alignedEdgeCount}, standalone edges ${m.newRailEdgeCount})${zeroFindingsCaveat}`
        : `未检出脱轨、间距边距异常、图文光学偏位、碰撞溢出或移动端规范问题（主线覆盖率 ${Math.round(m.railCoverageRatio * 100)}%，对齐边 ${m.alignedEdgeCount}，独立新线 ${m.newRailEdgeCount}）${zeroFindingsCaveat}`
    }</div>`;
  }

  if (res.analysis.findings.length === 0) return '';

  return `<table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>${en ? 'Rule' : '规则'}</th>
                  <th>${en ? 'Delta' : '偏差'}</th>
                  <th>${en ? 'Cross-Region' : '跨区域'}</th>
                  <th>${en ? 'Element & Diagnosis' : '元素与诊断说明'}</th>
                </tr>
              </thead>
              <tbody>
                ${res.analysis.findings
                  .map((f) => {
                    const fUnit = f.opticalMetrics
                      ? safeUnitLabel(f.opticalMetrics.unit, res.platform)
                      : f.spacingMetrics?.unit
                        ? safeUnitLabel(f.spacingMetrics.unit, res.platform)
                        : unit;
                    const { basis, assessment, delta } = describeFinding(
                      toReportFinding(f, res),
                      lang,
                      fUnit,
                    );
                    const om = f.opticalMetrics as OpticalV2Metrics | undefined;
                    const iconPart =
                      om?.iconRect &&
                      om.iconTextGap !== undefined &&
                      om.iconTextMidYDelta !== undefined
                        ? ` | icon-gap ${om.iconTextGap}${fUnit}, icon-ΔY ${om.iconTextMidYDelta}${fUnit}`
                        : '';
                    const contrastPart =
                      om && typeof om.contrastRatio === 'number'
                        ? ` | contrast ${om.contrastRatio}:1`
                        : '';
                    const v2OpticalPart =
                      om && (typeof om.apcaLc === 'number' || typeof om.haloContrastRatio === 'number')
                        ? `${typeof om.apcaLc === 'number' ? ` | APCA Lc ${om.apcaLc}` : ''}${typeof om.haloContrastRatio === 'number' ? ` | halo ${om.haloContrastRatio}:1` : ''}`
                        : '';
                    // Contact already reports the same-row gap in its evidence, not padding.
                    const opticalNote =
                      om && f.rule !== 'icon-text-contact'
                        ? `<div class="sub mono">${escapeHtml(
                            en
                              ? `optical: T:${om.topGap}${fUnit} / B:${om.bottomGap}${fUnit} | L:${om.leftGap}${fUnit} / R:${om.rightGap}${fUnit} | textInset ${om.textLeftInset}${fUnit}${iconPart}${contrastPart}${v2OpticalPart} (ink ${om.inkRect.width}×${om.inkRect.height}${fUnit} / box ${om.pillRect.width}×${om.pillRect.height}${fUnit})`
                              : `optical: 上留白 ${om.topGap}${fUnit} / 下留白 ${om.bottomGap}${fUnit} | 左留白 ${om.leftGap}${fUnit} / 右留白 ${om.rightGap}${fUnit} | textInset ${om.textLeftInset}${fUnit}${iconPart}${contrastPart}${v2OpticalPart} (墨迹 ${om.inkRect.width}×${om.inkRect.height}${fUnit} / 容器 ${om.pillRect.width}×${om.pillRect.height}${fUnit})`,
                          )}</div>`
                        : '';
                    const rootCauseHint = (f as ExtendedLayoutFinding).rootCause;
                    const rootCauseHtml = rootCauseHint ? renderRootCauseHtml(rootCauseHint, lang) : '';
                    const sm = f.spacingMetrics;
                    const spacingUnit = formatSpacingMeasuredUnit(f.rule, fUnit);
                    const smSource = formatEvidenceSource(sm?.evidenceSource, lang);
                    const smSourcePart = smSource
                      ? en
                        ? ` | source: ${smSource}${sm?.isInferred ? ' (inferred default)' : ''}`
                        : ` | 来源：${smSource}${sm?.isInferred ? '（默认推断）' : ''}`
                      : sm?.isInferred
                        ? en
                          ? ' | inferred default'
                          : ' | 默认推断'
                        : '';
                    // These diagnoses already label clearance, line count, aspect or luminance.
                    const hideSpacingNote =
                      EXTENDED_RULE_CATALOG[f.rule as ExtendedFindingRule]?.hideSpacingNoteInHtml === true;
                    const spacingNote =
                      sm && !hideSpacingNote
                        ? `<div class="sub mono">spacing: ${escapeHtml(sm.kind)}${sm.direction ? `(${escapeHtml(sm.direction)})` : ''}${typeof sm.measuredPx === 'number' ? (en ? ` measured ${sm.measuredPx}${spacingUnit}` : ` 实测 ${sm.measuredPx}${spacingUnit}`) : ''}${typeof sm.expectedPx === 'number' ? (en ? ` / expected ${sm.expectedPx}${spacingUnit}` : ` / 基准 ${sm.expectedPx}${spacingUnit}`) : ''}${escapeHtml(smSourcePart)}</div>`
                        : '';
                    return `<tr>
                      <td class="mono">${escapeHtml(f.id)}</td>
                      <td><span class="tag ${safeSeverityClass(f.severity)}">${escapeHtml(f.rule)}</span></td>
                      <td class="mono">${escapeHtml(delta)}</td>
                      <td>${f.crossRegion ? (en ? 'Yes' : '是') : (en ? 'No' : '否')}</td>
                      <td>
                        <div>${escapeHtml(basis)}</div>
                        <div>${en ? 'Rule inference' : '规则推断'} · ${escapeHtml(f.message)}</div>
                        <div class="review">${escapeHtml(assessment)}</div>
                        ${opticalNote}
                        ${spacingNote}
                        ${rootCauseHtml}
                        <div class="sub mono">subject: ${escapeHtml(f.subject.selector)} | anchor: ${escapeHtml(f.anchor.selector)}</div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`;
}
