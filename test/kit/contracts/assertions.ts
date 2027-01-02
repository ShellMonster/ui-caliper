import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { AtomDecision } from '../../../src/core/types/l0/rail.js';
import type {
  AnalyzableResultInput,
  AtomMatcher,
  CleanExecutionProofSpec,
  FindingContractItem,
  FindingContractOptions,
  TierIsolationOptions,
} from './types.js';

interface MatchableEntity {
  readonly id: string;
  readonly testId?: string;
  readonly selector: string;
  readonly label: string;
  readonly kind: VisualAtom['kind'];
  readonly subKind?: VisualAtom['subKind'];
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchStringOrRegex(actual: string | undefined, expected: string | RegExp): boolean {
  if (actual === undefined) return false;
  if (typeof expected === 'string') {
    return actual === expected;
  }
  return expected.test(actual);
}

function matchesSelectorToken(selector: string, token: string): boolean {
  if (selector === token) return true;
  const escaped = escapeRegExp(token);
  // Exact `#id` token boundary (blocks prefix collisions like `#cal-day-1` vs `#cal-day-10`)
  const idBoundaryRe = new RegExp(`#${escaped}(?=$|[^a-zA-Z0-9_-])`);
  if (idBoundaryRe.test(selector)) return true;
  // Android normalized resource-id (`pkg:id/foo_bar`, `#title_foo_bar`, `#foo_bar`)
  const normalized = token.replace(/[^a-zA-Z0-9_]/g, '_');
  const normEscaped = escapeRegExp(normalized);
  const androidBoundaryRe = new RegExp(`(?:#|/|#title_)${normEscaped}(?=$|[^a-zA-Z0-9_-])`);
  if (androidBoundaryRe.test(selector)) return true;
  // iOS pill name normalization (`pill-<id>`)
  const iosPillBoundaryRe = new RegExp(`#pill-${escaped}(?=$|[^a-zA-Z0-9_-])`);
  return iosPillBoundaryRe.test(selector);
}

function matchesAtom(entity: MatchableEntity, matcher: AtomMatcher): boolean {
  if (typeof matcher === 'string') {
    if (entity.id === matcher || entity.testId === matcher || entity.selector === matcher) {
      return true;
    }
    if (entity.testId !== undefined) {
      const norm = matcher.replace(/[^a-zA-Z0-9_]/g, '_');
      if (
        entity.testId === `pill-${matcher}` ||
        entity.testId.endsWith(`:id/${norm}`) ||
        entity.testId.endsWith(`:id/title_${norm}`)
      ) {
        return true;
      }
    }
    if (matchesSelectorToken(entity.selector, matcher)) return true;
    return entity.label === matcher;
  }
  if (matcher instanceof RegExp) {
    return (
      matcher.test(entity.id) ||
      (entity.testId !== undefined && matcher.test(entity.testId)) ||
      matcher.test(entity.selector) ||
      matcher.test(entity.label)
    );
  }
  if (matcher.id !== undefined && !matchStringOrRegex(entity.id, matcher.id)) return false;
  if (matcher.testId !== undefined && !matchStringOrRegex(entity.testId, matcher.testId)) return false;
  if (matcher.selector !== undefined && !matchStringOrRegex(entity.selector, matcher.selector)) {
    return false;
  }
  if (matcher.label !== undefined && !matchStringOrRegex(entity.label, matcher.label)) return false;
  if (matcher.kind !== undefined && entity.kind !== matcher.kind) return false;
  if (matcher.subKind !== undefined && entity.subKind !== matcher.subKind) return false;
  return true;
}

function describeMatcher(matcher: AtomMatcher): string {
  if (typeof matcher === 'string') return JSON.stringify(matcher);
  if (matcher instanceof RegExp) return String(matcher);
  return JSON.stringify(matcher);
}

function describeFindingBrief(f: LayoutFinding): string {
  return `${f.rule}[axis=${f.axis}, sev=${f.severity}, subject=${f.subject.id}(${f.subject.selector}), anchor=${f.anchor.id}(${f.anchor.selector}), deltaPx=${f.deltaPx}]`;
}

function checkFindingMatch(finding: LayoutFinding, spec: FindingContractItem): string | null {
  if (finding.rule !== spec.rule) {
    return `rule mismatch (got ${finding.rule}, expected ${spec.rule})`;
  }
  if (!matchesAtom(finding.subject, spec.subject)) {
    return `subject mismatch (got ${finding.subject.id}/${finding.subject.selector}, expected ${describeMatcher(spec.subject)})`;
  }
  if (spec.anchor !== undefined && !matchesAtom(finding.anchor, spec.anchor)) {
    return `anchor mismatch (got ${finding.anchor.id}/${finding.anchor.selector}, expected ${describeMatcher(spec.anchor)})`;
  }
  if (spec.axis !== undefined && finding.axis !== spec.axis) {
    return `axis mismatch (got ${finding.axis}, expected ${spec.axis})`;
  }
  if (spec.severity !== undefined && finding.severity !== spec.severity) {
    return `severity mismatch (got ${finding.severity}, expected ${spec.severity})`;
  }
  const tol = spec.tolerance ?? 0.5;
  if (
    spec.signedDelta !== 0 &&
    (finding.deltaPx === 0 || Math.sign(finding.deltaPx) !== Math.sign(spec.signedDelta))
  ) {
    return `signedDelta sign mismatch (got ${finding.deltaPx}, expected ${spec.signedDelta} ± ${tol})`;
  }
  if (Math.abs(finding.deltaPx - spec.signedDelta) > tol) {
    return `signedDelta out of tolerance (got ${finding.deltaPx}, expected ${spec.signedDelta} ± ${tol})`;
  }
  return null;
}

/**
 * Strongly verifies that `findings` satisfy every contract item (rule, subject, optional anchor/axis/severity,
 * and signed deltaPx within tolerance) with 1-to-1 matching, and by default fails on any extra finding.
 */
export function expectFindingContract(
  findings: readonly LayoutFinding[],
  specOrList: FindingContractItem | readonly FindingContractItem[],
  options: FindingContractOptions = {},
): readonly LayoutFinding[] {
  const expectedList = Array.isArray(specOrList) ? specOrList : [specOrList];
  const allowExtra = options.allowExtra ?? false;

  if (expectedList.length === 0) {
    if (!allowExtra && findings.length > 0) {
      throw new Error(
        `Finding contract expected 0 findings, got ${findings.length}: ${findings.map(describeFindingBrief).join('; ')}`,
      );
    }
    return [];
  }

  const matchedIndices = new Set<number>();
  const matchedFindings: LayoutFinding[] = [];

  for (let si = 0; si < expectedList.length; si++) {
    const spec = expectedList[si];
    let hitIndex = -1;
    const nearMisses: string[] = [];

    for (let fi = 0; fi < findings.length; fi++) {
      if (matchedIndices.has(fi)) continue;
      const err = checkFindingMatch(findings[fi], spec);
      if (err === null) {
        hitIndex = fi;
        break;
      }
      if (findings[fi].rule === spec.rule) {
        nearMisses.push(`  candidate[${fi}] ${describeFindingBrief(findings[fi])} -> ${err}`);
      }
    }

    if (hitIndex === -1) {
      const details =
        nearMisses.length > 0
          ? `Same-rule candidates failed checks:\n${nearMisses.join('\n')}`
          : `Observed findings (${findings.length}): ${findings.map(describeFindingBrief).join('; ') || '<none>'}`;
      throw new Error(
        `Finding contract[${si}] unsatisfied for rule="${spec.rule}" subject=${describeMatcher(spec.subject)} signedDelta=${spec.signedDelta}±${spec.tolerance ?? 0.5}.\n${details}`,
      );
    }

    matchedIndices.add(hitIndex);
    matchedFindings.push(findings[hitIndex]);
  }

  if (!allowExtra && matchedIndices.size !== findings.length) {
    const extras = findings
      .filter((_, idx) => !matchedIndices.has(idx))
      .map(describeFindingBrief)
      .join('; ');
    throw new Error(
      `Finding contract failed: ${findings.length - matchedIndices.size} unexpected extra finding(s): ${extras}`,
    );
  }

  return matchedFindings;
}

function unwrapAnalysis(input: AnalyzableResultInput): {
  readonly analysis: RailGridAnalysis;
  readonly entities: readonly MatchableEntity[];
} {
  if ('analysis' in input) {
    const atoms = input.atoms;
    const entities: MatchableEntity[] = atoms
      ? atoms.map((a) => ({
          id: a.id,
          testId: a.testId,
          selector: a.selector,
          label: a.label,
          kind: a.kind,
          subKind: a.subKind,
        }))
      : input.analysis.decisions.map(decisionToEntity);
    return { analysis: input.analysis, entities };
  }
  return { analysis: input, entities: input.decisions.map(decisionToEntity) };
}

function decisionToEntity(d: AtomDecision): MatchableEntity {
  return {
    id: d.atomId,
    testId: d.testId,
    selector: d.selector,
    label: d.label,
    kind: d.kind,
  };
}

/**
 * Anti-self-deception 0-FP assertion:
 * Proves that all expected targets were uniquely captured AND that the relevant geometry/optical
 * pipeline actually executed without truncation or skip BEFORE verifying zero false positives.
 */
export function expectCleanWithExecutionProof(
  result: AnalyzableResultInput,
  spec: CleanExecutionProofSpec,
): void {
  if (spec.expectedTargets.length === 0) {
    throw new Error(
      'expectCleanWithExecutionProof requires at least 1 expectedTarget to prevent vacuous 0-FP proofs.',
    );
  }

  const { analysis, entities } = unwrapAnalysis(result);
  const minAtoms = Math.max(1, spec.minAtoms ?? spec.expectedTargets.length);

  if (analysis.metrics.totalAtoms < minAtoms || entities.length < minAtoms) {
    throw new Error(
      `Execution proof failed: captured atoms (${entities.length}, totalAtoms=${analysis.metrics.totalAtoms}) below required minimum ${minAtoms}. Refusing vacuous 0-FP pass.`,
    );
  }

  for (const target of spec.expectedTargets) {
    const hits = entities.filter((e) => matchesAtom(e, target));
    if (hits.length === 0) {
      throw new Error(
        `Execution proof failed: expected target ${describeMatcher(target)} was NOT captured (0 matches among ${entities.length} atoms).`,
      );
    }
    if (hits.length > 1) {
      throw new Error(
        `Execution proof failed: expected target ${describeMatcher(target)} is ambiguous (${hits.length} matches: ${hits.map((h) => h.id).join(', ')}).`,
      );
    }
  }

  const requireCoverage = spec.requireCoverage ?? true;
  const cov = analysis.coverage;
  if (requireCoverage && !cov) {
    throw new Error(
      'Execution proof failed: analysis.coverage is missing; cannot prove rules executed instead of being skipped.',
    );
  }

  const requireNoTruncation = spec.requireNoTruncation ?? true;
  if (cov) {
    if ((spec.requireRailsExecuted ?? true) && !cov.geometry.railsExecuted) {
      throw new Error('Execution proof failed: coverage.geometry.railsExecuted is false.');
    }
    if ((spec.requireSpacingExecuted ?? true) && !cov.geometry.spacingExecuted) {
      throw new Error('Execution proof failed: coverage.geometry.spacingExecuted is false.');
    }
    if (requireNoTruncation && (cov.geometry.truncated || cov.atoms.truncated > 0)) {
      throw new Error(
        `Execution proof failed: analysis was truncated (geometry.truncated=${cov.geometry.truncated}, atoms.truncated=${cov.atoms.truncated}).`,
      );
    }
    if (spec.requireOpticalExecuted) {
      if (!cov.optical.executed || cov.optical.disabledReason !== undefined) {
        throw new Error(
          `Execution proof failed: optical check did not execute (executed=${cov.optical.executed}, disabledReason=${String(cov.optical.disabledReason)}).`,
        );
      }
      const minEval = spec.minOpticalEvaluated ?? 1;
      if (cov.optical.evaluated < minEval) {
        throw new Error(
          `Execution proof failed: optical.evaluated=${cov.optical.evaluated} below required minimum ${minEval}.`,
        );
      }
      if (requireNoTruncation && cov.optical.skippedTruncated > 0) {
        throw new Error(
          `Execution proof failed: optical check truncated (${cov.optical.skippedTruncated} skipped).`,
        );
      }
    }
  }

  if (requireNoTruncation && analysis.perf.truncation) {
    const t = analysis.perf.truncation;
    if (t.atoms || t.findings || t.candidates) {
      throw new Error(
        `Execution proof failed: perf.truncation indicates incomplete evaluation (${JSON.stringify(t)}).`,
      );
    }
  }

  const relevantFindings = spec.forbidRules
    ? analysis.findings.filter((f) => spec.forbidRules!.includes(f.rule))
    : analysis.findings;

  if (relevantFindings.length > 0) {
    throw new Error(
      `Expected clean result after passing execution proof, but found ${relevantFindings.length} finding(s): ${relevantFindings.map(describeFindingBrief).join('; ')}`,
    );
  }
}

function fingerprintFinding(f: LayoutFinding): string {
  return JSON.stringify({
    id: f.id,
    rule: f.rule,
    axis: f.axis,
    severity: f.severity,
    subject: f.subject.id,
    anchor: f.anchor.id,
    railId: f.railId ?? null,
    deltaPx: f.deltaPx,
    crossRegion: f.crossRegion,
  });
}

/**
 * Strictly asserts L0 isolation: enabling L1/L2/L3/comparisons channels must leave
 * `findingCount`, `gridScore`, rail metrics, and the exact L0 findings sequence unchanged.
 */
export function expectTierIsolation(
  baseResult: RailGridAnalysis,
  extendedResult: RailGridAnalysis,
  options: TierIsolationOptions = {},
): void {
  if (baseResult.metrics.findingCount !== extendedResult.metrics.findingCount) {
    throw new Error(
      `Tier isolation violation: findingCount changed (${baseResult.metrics.findingCount} -> ${extendedResult.metrics.findingCount}).`,
    );
  }
  if (baseResult.metrics.gridScore !== extendedResult.metrics.gridScore) {
    throw new Error(
      `Tier isolation violation: gridScore changed (${baseResult.metrics.gridScore} -> ${extendedResult.metrics.gridScore}).`,
    );
  }
  if (baseResult.metrics.totalAtoms !== extendedResult.metrics.totalAtoms) {
    throw new Error(
      `Tier isolation violation: totalAtoms changed (${baseResult.metrics.totalAtoms} -> ${extendedResult.metrics.totalAtoms}).`,
    );
  }
  if (
    baseResult.metrics.railCoverageRatio !== extendedResult.metrics.railCoverageRatio ||
    baseResult.metrics.offRailRatio !== extendedResult.metrics.offRailRatio
  ) {
    throw new Error(
      `Tier isolation violation: rail metrics drifted (coverage ${baseResult.metrics.railCoverageRatio}->${extendedResult.metrics.railCoverageRatio}, offRail ${baseResult.metrics.offRailRatio}->${extendedResult.metrics.offRailRatio}).`,
    );
  }

  const baseFingerprints = baseResult.findings.map(fingerprintFinding);
  const extFingerprints = extendedResult.findings.map(fingerprintFinding);
  if (
    baseFingerprints.length !== extFingerprints.length ||
    baseFingerprints.some((fp, idx) => fp !== extFingerprints[idx])
  ) {
    throw new Error(
      `Tier isolation violation: L0 findings set mutated.\nBase: ${JSON.stringify(baseFingerprints)}\nExtended: ${JSON.stringify(extFingerprints)}`,
    );
  }

  for (const channel of options.requirePopulatedChannels ?? []) {
    if (extendedResult[channel] === undefined) {
      throw new Error(
        `Tier isolation check failed: requested extended channel "${channel}" is undefined on extendedResult.`,
      );
    }
  }
}
