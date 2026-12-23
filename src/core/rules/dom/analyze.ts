import { round2, validateViewportDimensions } from '../../geometry.js';
import { normalizeReportLang } from '../../i18n.js';
import { compareCanonicalStrings, compareVisualAtoms } from '../../order.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { TruncationDiagnostics } from '../../types/l0/metrics.js';
import type { PageDomMeta } from '../../types/signals.js';
import { collectClippedFocusForControl } from './focus.js';
import { collectDistortedImages } from './media.js';
import { collectContainerOverflows } from './overflow.js';
import {
  collectHorizontalPageOverflow,
  collectOccludedControls,
  type DomCandidate,
} from './page.js';
import { collectTableColumnDrifts } from './table.js';
import { collectUnexpectedWrapForControl, uniformNavItems } from './wrap.js';

export interface DomRuleOptions {
  readonly unit?: CoordUnit;
  readonly lang?: ReportLang;
}

export interface DomRuleAnalysisResult {
  readonly findings: readonly LayoutFinding[];
  readonly analysisTimeMs: number;
  readonly truncated: boolean;
  readonly truncation?: TruncationDiagnostics;
}

const MAX_DOM_FINDINGS = 80;

// Only fully tied candidates need this key. Preserve array order, but ignore
// insertion order at every object level and never sort by localized prose.
function evidenceKey(candidate: DomCandidate, cache: Map<DomCandidate, string>): string {
  const cached = cache.get(candidate);
  if (cached !== undefined) return cached;
  const { subject, anchor, spacingMetrics, details } = candidate;
  const key = JSON.stringify([subject, anchor, spacingMetrics, details], (_, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => compareCanonicalStrings(a, b)),
    );
  });
  cache.set(candidate, key);
  return key;
}

function pagePriority(rule: LayoutFinding['rule']): number {
  if (rule === 'horizontal-page-overflow') return 0;
  if (rule === 'table-header-cell-misalign' || rule === 'element-overlap') return 1;
  return 2;
}

function clipAxisOrder(finding: DomCandidate): number {
  const direction = finding.spacingMetrics?.direction;
  return direction === 'top' || direction === 'bottom' ? 1 : 0;
}

function compareCandidates(
  a: DomCandidate,
  b: DomCandidate,
  cache: Map<DomCandidate, string>,
): number {
  return (
    pagePriority(a.rule) - pagePriority(b.rule) ||
    compareCanonicalStrings(a.severity, b.severity) ||
    a.subject.rect.top - b.subject.rect.top ||
    a.subject.rect.left - b.subject.rect.left ||
    compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
    compareCanonicalStrings(a.anchor.selector, b.anchor.selector) ||
    compareVisualAtoms(a.subject, b.subject) ||
    compareVisualAtoms(a.anchor, b.anchor) ||
    compareCanonicalStrings(a.rule, b.rule) ||
    clipAxisOrder(a) - clipAxisOrder(b) ||
    Math.abs(b.deltaPx) - Math.abs(a.deltaPx) ||
    a.deltaPx - b.deltaPx ||
    compareCanonicalStrings(a.dedupeKey ?? '', b.dedupeKey ?? '') ||
    compareCanonicalStrings(evidenceKey(a, cache), evidenceKey(b, cache))
  );
}

function numberCandidate(
  { dedupeKey, details, ...finding }: DomCandidate,
  index: number,
): LayoutFinding {
  const id = `DM-${index + 1}`;
  switch (finding.rule) {
    case 'table-header-cell-misalign':
    case 'element-overlap':
    case 'content-clipped-or-overflow':
    case 'image-aspect-distortion': {
      const number = (atom: VisualAtom) => ({ ...atom, id: `${atom.id}-${index}` });
      const subject = number(finding.subject);
      const anchor = finding.subject === finding.anchor ? subject : number(finding.anchor);
      return { ...finding, id, subject, anchor };
    }
    default:
      return { ...finding, id };
  }
}

/**
 * Pure platform-agnostic evaluation of DOM-extracted layout integrity signals:
 *  - `control-unexpected-wrap`
 *  - `horizontal-page-overflow`
 *  - `table-header-cell-misalign`
 *  - `image-aspect-distortion`
 *  - `focus-ring-clipped`
 */
export function analyzeDomLayoutRules(
  atoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  pageMeta?: PageDomMeta,
  options: DomRuleOptions = {},
): DomRuleAnalysisResult {
  validateViewportDimensions(viewport);
  const start = performance.now();
  const unit: CoordUnit = options.unit ?? 'px';
  const lang: ReportLang = normalizeReportLang(options.lang);

  const candidates: DomCandidate[] = [];
  const push = (finding: DomCandidate) => candidates.push(finding);

  // Evaluate page, table and occlusion signals before repeated local defects.
  collectHorizontalPageOverflow(viewport, pageMeta, unit, lang, push);
  collectTableColumnDrifts(pageMeta, unit, lang, push);
  collectOccludedControls(pageMeta, unit, lang, push);
  collectDistortedImages(pageMeta, unit, lang, push);
  collectContainerOverflows(pageMeta, unit, lang, push);

  const uniformNav = uniformNavItems(atoms);
  for (const atom of atoms) {
    if (atom.kind !== 'control') continue;
    collectUnexpectedWrapForControl(atom, uniformNav, unit, lang, push);
    collectClippedFocusForControl(atom, unit, lang, push);
  }

  const seen = new Set<string>();
  const findings: LayoutFinding[] = [];
  const droppedByRule: Partial<Record<LayoutFinding['rule'], number>> = {};
  let attempted = 0;
  const keys = new Map<DomCandidate, string>();
  for (const candidate of candidates.sort((a, b) => compareCandidates(a, b, keys))) {
    if (candidate.dedupeKey) {
      if (seen.has(candidate.dedupeKey)) continue;
      seen.add(candidate.dedupeKey);
    }
    attempted++;
    if (findings.length < MAX_DOM_FINDINGS) {
      findings.push(numberCandidate(candidate, findings.length));
    } else {
      droppedByRule[candidate.rule] = (droppedByRule[candidate.rule] ?? 0) + 1;
    }
  }
  const truncated = attempted > findings.length;
  return {
    truncated,
    ...(truncated
      ? {
          truncation: {
            findings: {
              limit: MAX_DOM_FINDINGS,
              attempted,
              retained: findings.length,
              droppedByRule,
            },
          },
        }
      : {}),
    findings,
    analysisTimeMs: round2(performance.now() - start),
  };
}
