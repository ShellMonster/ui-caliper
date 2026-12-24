import type { ReportLang } from '../types/base.js';
import type { CssRootCauseHint } from '../types/l0/extensions.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { LockShiftComparison } from '../dynamic/lock-shift.js';
import {
  candidateToHint,
  compareCandidates,
  matchRootCausePatterns,
  type AttributionInput,
  type AttributionStyleNode,
  type AttributionViewportScrollbar,
} from './patterns.js';

export interface StyleFactsIndex {
  readonly targets: readonly Readonly<{
    readonly selector: string;
    readonly ancestorSelectors: readonly string[];
  }>[];
  readonly nodes: readonly AttributionStyleNode[];
  readonly viewportScrollbar?: AttributionViewportScrollbar;
}

/**
 * Resolves at most ONE highest-evidence CSS root-cause hint for a single finding or comparison.
 * Deterministic ordering: confidence (`supported` > `hypothesis`) → evidence strength →
 * ancestor distance (closer wins) → fixed `CSS_ROOT_CAUSE_PATTERNS` catalog order.
 *
 * Strictly `autoFix: false`. Returns `undefined` when evidence is weak or absent.
 */
export function resolveCause(input: AttributionInput): CssRootCauseHint | undefined {
  const candidates = matchRootCausePatterns(input);
  if (candidates.length === 0) return undefined;
  const sorted = [...candidates].sort(compareCandidates);
  const lang: ReportLang = input.lang === 'en' ? 'en' : 'zh';
  return candidateToHint(sorted[0], lang);
}

/**
 * Helper to look up a subject's style chain (subject + up to 5 ancestors) from a decoded
 * `DynamicStyleFacts` index and decorate findings non-mutatingly with `rootCause`.
 */
export function attachRootCausesToFindings(
  findings: readonly LayoutFinding[],
  styles: StyleFactsIndex | undefined,
  options: {
    readonly lockShift?: LockShiftComparison;
    readonly lang?: ReportLang;
  } = {},
): readonly LayoutFinding[] {
  if (!styles && !options.lockShift) return findings;

  const nodeBySelector = new Map<string, AttributionStyleNode>();
  const ancestorsBySelector = new Map<string, readonly string[]>();

  if (styles) {
    for (const node of styles.nodes) {
      nodeBySelector.set(node.selector, node);
    }
    for (const target of styles.targets) {
      ancestorsBySelector.set(target.selector, target.ancestorSelectors);
    }
  }

  return findings.map((finding) => {
    const sel = finding.subject.selector;
    const subjectNode = nodeBySelector.get(sel);
    const chain: AttributionStyleNode[] = [];
    if (subjectNode) {
      chain.push(subjectNode);
      const ancSels = ancestorsBySelector.get(sel) ?? [];
      for (const aSel of ancSels) {
        const ancNode = nodeBySelector.get(aSel);
        if (ancNode) chain.push(ancNode);
      }
    }

    const hint = resolveCause({
      rule: finding.rule,
      subjectSelector: sel,
      deltaPx: finding.deltaPx,
      subjectRect: finding.subject.rect,
      opticalMetrics: finding.opticalMetrics,
      chain,
      viewportScrollbar: styles?.viewportScrollbar,
      lockShift: options.lockShift,
      lang: options.lang,
    });

    if (!hint) return finding;
    return {
      ...finding,
      rootCause: hint,
    };
  });
}
