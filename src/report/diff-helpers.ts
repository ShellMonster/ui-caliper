/**
 * Pure helper utilities for `src/report/diff-core.ts`:
 * - Recursive canonical JSON serialization (key-order independent coverage comparison)
 * - Truncated-label guard (`…#trunc`)
 * - Synthetic DOM / layer-anchor rule classification & `healthyImages` resolution proof
 * - Multi-scheme (`colorScheme`) / multi-fold (`foldIndex`) slot metadata extraction
 */

import type { LayoutFinding } from '../core/types/l0/finding.js';
import type { ScanView } from '../core/types/scan.js';

const SINGLETON_DOM_RULES = new Set<string>(['horizontal-page-overflow']);

const POPOVER_ANCHOR_RULES = new Set<string>([
  'popover-viewport-overflow',
  'popover-anchor-misalign',
  'popover-anchor-gap',
]);

const TRUNCATED_LABEL_RE = /…#trunc(?:["\])]|$)/i;

export function isTruncatedLabelSuffix(label?: string): boolean {
  return typeof label === 'string' && TRUNCATED_LABEL_RE.test(label.trim());
}

/**
 * Deterministic key-order-independent JSON serialization for comparing nested coverage objects.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
  }
  return `{${entries.join(',')}}`;
}

export function isSingletonViewRule(rule: string): boolean {
  return SINGLETON_DOM_RULES.has(rule);
}

export function isPopoverLayerRule(rule: string): boolean {
  return POPOVER_ANCHOR_RULES.has(rule);
}

export function isSyntheticDomFinding(finding: LayoutFinding): boolean {
  return (
    finding.rule === 'image-aspect-distortion' ||
    finding.subject.regionId === 'dom-meta' ||
    finding.anchor.regionId === 'dom-meta'
  );
}

function normalizeSyntheticLabel(label?: string): string {
  return typeof label === 'string' ? label.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function isStableSyntheticSelector(atom: { readonly testId?: string; readonly selector: string }): boolean {
  return Boolean(atom.testId?.trim()) || /^#[^\s>+~:]+$/.test(atom.selector);
}

export function sameSyntheticAtom(
  before: LayoutFinding['subject'],
  after: LayoutFinding['subject'],
): boolean {
  if (isStableSyntheticSelector(before) && isStableSyntheticSelector(after)) {
    return (
      (before.testId ? before.testId === after.testId : before.selector === after.selector)
    );
  }
  if (isTruncatedLabelSuffix(before.label) || isTruncatedLabelSuffix(after.label)) return false;
  const lb = normalizeSyntheticLabel(before.label);
  const la = normalizeSyntheticLabel(after.label);
  return Boolean(lb) && lb === la && before.kind === after.kind && before.selector === after.selector;
}

/**
 * Verifies that a disappearing `image-aspect-distortion` target is still present in the `after`
 * view's `coverage.media.healthyImages` (and image sampling was NOT truncated).
 */
export function hasHealthyImageResolutionProof(
  subject: LayoutFinding['subject'],
  afterViews: readonly ScanView[],
): boolean {
  const afterView = afterViews[0];
  const media = afterView?.analysis.coverage?.media;
  if (!media || media.imagesTruncated === true || !Array.isArray(media.healthyImages)) {
    return false;
  }
  const stable = isStableSyntheticSelector(subject);
  const targetLabel = normalizeSyntheticLabel(subject.label);
  if (!stable && (!targetLabel || isTruncatedLabelSuffix(subject.label))) {
    return false;
  }
  let matches = 0;
  for (const img of media.healthyImages) {
    if (!img || typeof img.selector !== 'string') continue;
    if (stable) {
      if (img.selector === subject.selector) matches++;
    } else if (
      img.selector === subject.selector &&
      !isTruncatedLabelSuffix(img.label) &&
      normalizeSyntheticLabel(img.label) === targetLabel
    ) {
      matches++;
    }
  }
  return matches === 1;
}

export function normalizeHeadingAnchorLabel(label?: string): string {
  if (typeof label !== 'string') return '';
  let t = label.trim().replace(/\s+/g, ' ');
  const m = /^(?:h[1-6]|p|div|span|button|a|label)\s+"(.*)"$/i.exec(t);
  if (m) t = m[1].trim().replace(/\s+/g, ' ');
  return t.toLowerCase();
}

export function verifyHeadingPairAnchorProof(params: {
  readonly afterVerdict?: { readonly state: string; readonly container?: string };
  readonly afterAnchorVerdict?: { readonly state: string; readonly label?: string; readonly container?: string };
  readonly beforeAnchorLabel?: string;
}): boolean {
  const { afterVerdict, afterAnchorVerdict, beforeAnchorLabel } = params;
  if (!afterAnchorVerdict) return false;
  if (afterAnchorVerdict.state !== 'passed' && afterAnchorVerdict.state !== 'failed') {
    return false;
  }
  // Both headings must STILL belong to the exact same (regionId, fixedOverlayGroupId, groupContainerId).
  if (
    !afterVerdict?.container ||
    !afterAnchorVerdict.container ||
    afterVerdict.container !== afterAnchorVerdict.container
  ) {
    return false;
  }
  const bNorm = normalizeHeadingAnchorLabel(beforeAnchorLabel);
  const aNorm = normalizeHeadingAnchorLabel(afterAnchorVerdict.label);
  if (bNorm && aNorm && bNorm !== aNorm) {
    return false;
  }
  return true;
}

export function scopedVerdictKey(rule: string, scope: string, selector: string): string {
  return JSON.stringify([rule, scope, selector]);
}

export function ruleSelectorKey(rule: string, selector: string): string {
  return JSON.stringify([rule, selector]);
}

function isEphemeralFormContainer(container: string): boolean {
  if (container.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(container);
      if (Array.isArray(parsed) && parsed.length === 3 && typeof parsed[2] === 'string') {
        return /^form-\d+$/.test(parsed[2]);
      }
    } catch {
      // Fall through to legacy pipe-delimited check below.
    }
  }
  return /(?:^|\|)form-\d+$/.test(container);
}

export function verifySameColumnGroupProof(params: {
  readonly beforeContainer?: string;
  readonly afterContainer?: string;
  readonly afterAnchorContainer?: string;
}): boolean {
  const { beforeContainer: bC, afterContainer: aC, afterAnchorContainer } = params;
  if (!bC || !aC) return false;
  const isEphemeral = isEphemeralFormContainer(bC) || isEphemeralFormContainer(aC);
  if (!isEphemeral) return bC === aC;
  return Boolean(afterAnchorContainer && afterAnchorContainer === aC);
}

export function extractChangeSlotMeta(sampleView: ScanView): {
  readonly colorScheme?: 'light' | 'dark';
  readonly foldIndex?: number;
} {
  const rawScheme =
    sampleView.colorScheme ??
    (sampleView.provenance?.key?.scheme === 'light' || sampleView.provenance?.key?.scheme === 'dark'
      ? sampleView.provenance.key.scheme
      : undefined);
  const shouldEmitScheme =
    sampleView.colorScheme !== undefined ||
    sampleView.provenance?.effectiveConfig?.colorScheme === 'both' ||
    rawScheme === 'dark';
  const rawFold = sampleView.foldIndex ?? sampleView.provenance?.key?.fold;
  const shouldEmitFold =
    sampleView.foldIndex !== undefined ||
    (typeof rawFold === 'number' && rawFold > 0) ||
    (sampleView.totalFolds !== undefined && sampleView.totalFolds > 1);
  return {
    ...(shouldEmitScheme && rawScheme ? { colorScheme: rawScheme } : {}),
    ...(shouldEmitFold && typeof rawFold === 'number' ? { foldIndex: rawFold } : {}),
  };
}
