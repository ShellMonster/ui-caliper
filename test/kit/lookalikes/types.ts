import type { FindingAxis } from '../../../src/core/types/base.js';
import type { FindingRule, LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { SceneDir, ScenePlatform, SceneSpec } from '../scene-dsl/types.js';

export type LookalikeId =
  | 'HN-01'
  | 'HN-02'
  | 'HN-03'
  | 'HN-04'
  | 'HN-05'
  | 'HN-06'
  | 'HN-07'
  | 'HN-08'
  | 'HN-09'
  | 'HN-10'
  | 'HN-11'
  | 'HN-12'
  | 'HN-13'
  | 'HN-14'
  | 'HN-15'
  | 'HN-16';

export const ALL_LOOKALIKE_IDS: readonly LookalikeId[] = [
  'HN-01',
  'HN-02',
  'HN-03',
  'HN-04',
  'HN-05',
  'HN-06',
  'HN-07',
  'HN-08',
  'HN-09',
  'HN-10',
  'HN-11',
  'HN-12',
  'HN-13',
  'HN-14',
  'HN-15',
  'HN-16',
] as const;

export type LookalikeFamily =
  | 'grid-and-controls'
  | 'overlays-and-scrims'
  | 'tables-cards-forms'
  | 'typography-rtl-dark';

export interface LookalikeOptions {
  readonly platform?: ScenePlatform;
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly faultDeltaPx?: number;
  readonly scaleFactor?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly dir?: SceneDir;
}

export interface LookalikeFaultMeta {
  readonly targetId: string;
  readonly expectedRuleFamily: string;
  /** Exact allowlist of causal L0 rules permitted to satisfy this adjacent fault. */
  readonly expectedFaultRules: readonly FindingRule[];
  /** Permitted causal axes for the matched fault finding. */
  readonly expectedFaultAxes: readonly FindingAxis[];
  /** Exact causal subject atom IDs/tokens (at least one must match). */
  readonly expectedFaultSubjectIds: readonly string[];
  /** Exact causal anchor atom IDs/tokens (at least one must match). */
  readonly expectedFaultAnchorIds: readonly string[];
  readonly signedDeltaPx: number;
  readonly description: string;
}

interface LookalikeMatchEntity {
  readonly id: string;
  readonly testId?: string;
  readonly selector: string;
  readonly label: string;
}

function escapeRegExpLiteral(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesLookalikeEntityToken(entity: LookalikeMatchEntity, token: string): boolean {
  if (entity.id === token || entity.testId === token || entity.selector === token) {
    return true;
  }
  const norm = token.replace(/[^a-zA-Z0-9_]/g, '_');
  if (entity.testId !== undefined) {
    if (
      entity.testId === `pill-${token}` ||
      entity.testId.endsWith(`:id/${norm}`) ||
      entity.testId.endsWith(`:id/title_${norm}`)
    ) {
      return true;
    }
  }
  const escaped = escapeRegExpLiteral(token);
  if (new RegExp(`#${escaped}(?=$|[^a-zA-Z0-9_-])`).test(entity.selector)) {
    return true;
  }
  const normEscaped = escapeRegExpLiteral(norm);
  if (new RegExp(`(?:#|/|#title_)${normEscaped}(?=$|[^a-zA-Z0-9_-])`).test(entity.selector)) {
    return true;
  }
  return new RegExp(`#pill-${escaped}(?=$|[^a-zA-Z0-9_-])`).test(entity.selector);
}

/**
 * Strictly asserts that an `adjacentFault` run produced at least one finding matching the
 * causal allowlist (`expectedFaultRules`), causal axis (`expectedFaultAxes`), exact subject,
 * and exact anchor (no prefix collisions, no unrelated-rule pass-through).
 */
export function assertLookalikeFaultContract(
  findings: readonly LayoutFinding[],
  faultMeta: LookalikeFaultMeta,
  contextLabel = faultMeta.targetId,
): LayoutFinding {
  if (faultMeta.expectedFaultRules.length === 0) {
    throw new Error(`${contextLabel}: expectedFaultRules must be non-empty.`);
  }
  if (faultMeta.expectedFaultAxes.length === 0) {
    throw new Error(`${contextLabel}: expectedFaultAxes must be non-empty.`);
  }
  if (faultMeta.expectedFaultSubjectIds.length === 0) {
    throw new Error(`${contextLabel}: expectedFaultSubjectIds must be non-empty.`);
  }
  if (faultMeta.expectedFaultAnchorIds.length === 0) {
    throw new Error(`${contextLabel}: expectedFaultAnchorIds must be non-empty.`);
  }

  const matched = findings.find(
    (f) =>
      faultMeta.expectedFaultRules.includes(f.rule) &&
      faultMeta.expectedFaultAxes.includes(f.axis) &&
      faultMeta.expectedFaultSubjectIds.some((t) => matchesLookalikeEntityToken(f.subject, t)) &&
      faultMeta.expectedFaultAnchorIds.some((t) => matchesLookalikeEntityToken(f.anchor, t)),
  );
  if (!matched) {
    const observed =
      findings
        .map(
          (f) =>
            `${f.rule}[axis=${f.axis}, subj=${f.subject.testId ?? f.subject.selector ?? f.subject.id}, anc=${f.anchor.testId ?? f.anchor.selector ?? f.anchor.id}, delta=${f.deltaPx}]`,
        )
        .join('; ') || '<none>';
    throw new Error(
      `${contextLabel}: fault contract unsatisfied. Expected rule in [${faultMeta.expectedFaultRules.join(', ')}], axis in [${faultMeta.expectedFaultAxes.join(', ')}], subject in [${faultMeta.expectedFaultSubjectIds.join(', ')}], anchor in [${faultMeta.expectedFaultAnchorIds.join(', ')}]. Observed: ${observed}`,
    );
  }
  return matched;
}

export interface LookalikePair {
  readonly id: LookalikeId;
  readonly name: string;
  readonly family: LookalikeFamily;
  readonly clean: SceneSpec;
  readonly adjacentFault: SceneSpec;
  readonly faultMeta: LookalikeFaultMeta;
  readonly expectedCleanAtomIds: readonly string[];
}

export type LookalikeFactory = (options?: LookalikeOptions) => LookalikePair;

export function resolveBaseOpts(options: LookalikeOptions = {}) {
  const platform: ScenePlatform = options.platform ?? 'web';
  const isMobile = platform === 'ios' || platform === 'android';
  const defaultScale =
    platform === 'android' ? 2.625 : platform === 'ios' ? 3 : platform === 'macos' ? 2 : 1;
  const btnH = platform === 'android' ? 48 : platform === 'ios' ? 44 : 36;
  const pillH = platform === 'android' ? 48 : platform === 'ios' ? 44 : 26;
  const safeTop = isMobile ? 56 : 0;
  return {
    platform,
    isMobile,
    btnH,
    pillH,
    safeTop,
    safeArea: isMobile ? ({ top: 44 } as const) : undefined,
    ox: options.offsetX ?? 0,
    oy: options.offsetY ?? 0,
    faultDelta: options.faultDeltaPx ?? 6,
    scaleFactor: options.scaleFactor ?? defaultScale,
    vw: options.viewportWidth ?? (isMobile ? 412 : 1280),
    vh: options.viewportHeight ?? (isMobile ? 915 : 840),
    dir: options.dir ?? 'ltr',
  };
}
