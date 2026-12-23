import { normalizeReportLang } from '../../core/i18n.js';
import type { ReportLang } from '../../core/types/base.js';
import type { ProbeVerdict } from '../../core/types/l0/extensions.js';
import type { PaintRef, Witness } from '../../core/types/paint.js';
import { escapeHtml } from '../html/escape.js';

export interface ProjectedPaintRef {
  readonly id: string;
  readonly scope: string;
  readonly container: string;
  readonly selector: string;
  readonly rectSummary: string;
  readonly atomId?: string;
}

export interface ProjectedWitnessSummary {
  readonly id: string;
  readonly kind: Witness['kind'];
  readonly frameId: string;
  readonly subject: ProjectedPaintRef;
  readonly summary: string;
}

export interface ProjectedVerdictSummary {
  readonly rule: ProbeVerdict['rule'];
  readonly state: ProbeVerdict['state'];
  readonly subjectId: string;
  readonly selector: string;
  readonly reason?: string;
}

export function projectPaintRef(ref: PaintRef): ProjectedPaintRef {
  const r = ref.rect;
  return {
    id: ref.id,
    scope: ref.scope,
    container: ref.container,
    selector: ref.selector,
    rectSummary: `${r.left},${r.top} ${r.width}x${r.height}`,
    ...(ref.atomId ? { atomId: ref.atomId } : {}),
  };
}

export function projectWitnessEvidence(
  witness: Witness,
  lang: ReportLang = 'en',
): ProjectedWitnessSummary {
  const l = normalizeReportLang(lang);
  const subject = projectPaintRef(witness.subject);
  let summary: string;
  switch (witness.kind) {
    case 'cover':
      summary =
        l === 'zh'
          ? `被兄弟元素 ${witness.front.selector} 遮挡（${witness.sameFront}/${witness.rays} 射线命中，${witness.opaque}）`
          : `Occluded by sibling ${witness.front.selector} (${witness.sameFront}/${witness.rays} rays, ${witness.opaque})`;
      break;
    case 'action':
      summary =
        l === 'zh'
          ? `交互文字动作（字号 ${witness.size}px，字重 ${witness.weight}，有框=${witness.wall ? '是' : '否'}）`
          : `Interactive action text (${witness.size}px, weight ${witness.weight}, wall=${witness.wall})`;
      break;
    case 'plot':
      summary =
        l === 'zh'
          ? `图表绘制区 ${witness.plot.width}x${witness.plot.height}（刻度=${witness.ticks}，图例=${witness.legend ? '有' : '无'}，空态=${witness.empty}）`
          : `Chart plot ${witness.plot.width}x${witness.plot.height} (ticks=${witness.ticks}, legend=${witness.legend}, empty=${witness.empty})`;
      break;
    case 'break':
      summary =
        l === 'zh'
          ? `${witness.token} 片段在偏移 ${witness.offset}/${witness.length} 处断成 ${witness.lines.length} 行`
          : `${witness.token} token split at offset ${witness.offset}/${witness.length} across ${witness.lines.length} lines`;
      break;
    case 'pin':
      summary =
        l === 'zh'
          ? `${witness.side === 'right' ? '右' : '左'}侧固定列 ${witness.pin.selector} 切入表头文字 ${witness.cut.width}px`
          : `${witness.side} sticky column ${witness.pin.selector} clips ${witness.cut.width}px of header text`;
      break;
  }
  return {
    id: witness.subject.id,
    kind: witness.kind,
    frameId: witness.frameId,
    subject,
    summary,
  };
}

export function projectProbeVerdicts(
  verdicts: readonly ProbeVerdict[],
): readonly ProjectedVerdictSummary[] {
  return verdicts.map((v) => ({
    rule: v.rule,
    state: v.state,
    subjectId: v.subject.id,
    selector: v.subject.selector,
    ...(v.reason ? { reason: v.reason } : {}),
  }));
}

/** Renders an XSS-safe HTML list of PaintRef / Witness evidence items. */
export function renderPaintWitnessListHtml(
  witnesses: readonly Witness[],
  lang: ReportLang = 'en',
): string {
  if (witnesses.length === 0) return '';
  const items = witnesses.map((w) => {
    const p = projectWitnessEvidence(w, lang);
    return (
      `<li class="paint-witness paint-witness-${escapeHtml(p.kind)}">` +
      `<code>${escapeHtml(p.subject.selector)}</code> ` +
      `<span>${escapeHtml(p.summary)}</span>` +
      `</li>`
    );
  });
  return `<ul class="paint-witness-list">${items.join('')}</ul>`;
}
