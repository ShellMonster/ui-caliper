import {
  getPlatformCompactHeightMax,
  isCompactInlineControlCandidate,
  resolveControlHeightMetrics,
} from './control-visual-metrics.js';
import { validateAtomBoundsEvidence } from './evidence/bounds.js';
import { defaultUnitForPlatform } from './evidence/confidence.js';
import { intersectBoxRects, makeBoxRect, validateBoxRect } from './geometry.js';
import { GUIDELINE_CATALOG, GUIDELINE_PROFILES, PLATFORM_PROFILES } from './guideline-catalog.js';
import {
  canonicalizeScope,
  matchesCanonicalScopeToken,
  SCOPE_KEYS,
  validateDirection,
} from './spec-validation.js';
import { evaluateIconAccessibleNames, evaluateTargets, MAX_GUIDELINE_ITEMS } from './target-guidelines.js';
import { round2 } from './geometry.js';
import type { TypographySample } from './types/typography.js';
import type { RailGridAnalysis } from './types/analysis.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, LayoutDirection, PlatformKind, ReportLang } from './types/base.js';
import type { BodyMargins, BoxRect, LayoutMargins, SafeAreaInsets } from './types/bounds.js';
import type { AnalyzerOptions } from './types/config.js';
import type { AnalysisCoverage } from './types/evidence.js';
import type { LayoutFinding } from './types/l0/finding.js';
import type { GuidelineAnalysis, GuidelineItem, GuidelineProfile } from './types/l1/guideline.js';
import type { LayoutScope, LayoutSpec, SpecViolation } from './types/l2/spec.js';
import type { PageDomMeta } from './types/signals.js';

function record(value: unknown, path: string, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`${path} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`Unknown field ${path}.${key}`);
  }
}

export function validateGuidelineProfile(value: unknown): asserts value is GuidelineProfile {
  if (!GUIDELINE_PROFILES.some(p => p === value)) {
    throw new RangeError(`guidelines must be one of ${GUIDELINE_PROFILES.join(', ')}`);
  }
}

export function measureBodyMargins(
  content: Pick<BoxRect, 'left' | 'right'>,
  reference: Pick<BoxRect, 'left' | 'right'>,
  direction: LayoutDirection = 'ltr',
): BodyMargins {
  const left = content.left - reference.left;
  const right = reference.right - content.right;
  return direction === 'rtl' ? { start: right, end: left } : { start: left, end: right };
}

export function validateLayoutMargins(value: unknown): asserts value is LayoutMargins {
  record(value, 'layoutMargins', ['left', 'right', 'top', 'bottom', 'source']);
  const { source, ...edges } = value;
  if (source !== undefined && source !== 'layout-margins-guide' && source !== 'readable-content-guide' && source !== 'explicit') {
    throw new TypeError('Invalid layoutMargins.source');
  }
  for (const [key, value] of Object.entries(edges)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`layoutMargins.${key} must be a finite non-negative number`);
    }
  }
}

interface Context {
  readonly layoutMargins?: LayoutMargins;
  readonly webTargets?: readonly VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  readonly unlabeledIconTargets?: readonly VisualAtom[];
  readonly unlabeledIconTargetsTruncated?: number;
  readonly typographySamples?: readonly TypographySample[];
  readonly typographyTruncated?: boolean;
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { width: number; height: number };
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly lang: ReportLang;
  readonly pageMeta?: PageDomMeta;
  readonly options: AnalyzerOptions;
  readonly coverage: AnalysisCoverage;
  readonly findings: readonly LayoutFinding[];
  readonly overlay: boolean;
  readonly safeInsets?: SafeAreaInsets;
  readonly samplingTruncated: boolean;
}

function isFullBleed(a: VisualAtom, width: number) {
  return a.fullBleed || a.role === 'fullBleed' || a.rect.width >= width ||
    (a.rect.width >= width * 0.95 && (a.isGraphicControl || a.role === 'media' || /image|video|^img$/i.test(a.tag)));
}

function excluded(a: VisualAtom, roles: readonly string[] | undefined, width: number) {
  return roles?.some(role => role === a.role || role === a.kind || role === a.subKind || role === a.controlTag ||
    (role === 'fullBleed' && isFullBleed(a, width)) || (role === 'carousel' && a.carousel));
}

function isMain(a: VisualAtom) {
  return a.role === 'main' || a.tag.toLowerCase() === 'main' || a.controlTag === 'main' || a.testId === 'main' || a.selector === 'main';
}

type Body =
  | {
      atoms: readonly VisualAtom[];
      rect: BoxRect;
      direction?: LayoutDirection;
      scopeRef?: string;
    }
  | { skipReason: string };

function evidenceGap(ctx: Context): string | undefined {
  if (ctx.samplingTruncated || ctx.coverage.geometry.truncated || ctx.coverage.atoms.truncated) return 'candidates-truncated';
  if (ctx.coverage.extractionConfidence !== 'normal') return ctx.coverage.extractionConfidence ?? 'unknown-coverage';
}

function inferMain(ctx: Context, pane: BoxRect): Body {
  if (ctx.overlay) return { skipReason: 'non-base-layer' };
  if (ctx.pageMeta?.hasDockedSidebar || ctx.atoms.some(a => a.inDockedSidePanel || a.inAsideContainer)) {
    return { skipReason: 'docked-sidebar' };
  }
  const candidates: VisualAtom[] = [];
  let fullBleed = false;
  let horizontalLane = false;
  for (const a of ctx.atoms) {
    if (a.ancestorAtomIds.length || a.inNavContainer || a.navGroupId || a.inPageHeader || a.inCardHeader ||
        a.isFloatingTool || a.isUnpaintedOverlay || a.fixedOverlayGroupId || a.isSideFixedEdgeTab ||
        a.insideScrollWrapper || a.inTableCell || a.inTableBodyCell ||
        a.inStickyTableCell || a.tableCellId || a.orientedQuad || a.subKind === 'nav-link' ||
        ['navigation', 'banner', 'header', 'carousel', 'overlay', 'dialog', 'sidebar'].includes(a.role ?? '') ||
        /carousel|horizontalscroll|toolbar|^nav$|^header$/i.test(a.tag)) continue;
    if (a.rect.width <= 0 || a.rect.height <= 0) continue;
    if (a.horizontalScroll || a.carousel) {
      if (a.kind === 'card' && a.rect.width > pane.width / 2) horizontalLane = true;
      continue;
    }
    if (a.visibleRect && (a.visibleRect.left > a.rect.left || a.visibleRect.right < a.rect.right)) {
      if (a.kind === 'card' || a.kind === 'table' || isMain(a)) return { skipReason: 'horizontally-clipped' };
      continue;
    }
    if (isFullBleed(a, pane.width)) { fullBleed = true; continue; }
    candidates.push(a);
  }
  // Never infer a body from the union of sparse controls. Use a declared main
  // container or repeated full-column layout boxes in independent regions.
  const main = candidates.filter(isMain);
  if (main.length > 1) return { skipReason: 'ambiguous-main' };
  const columns = candidates.filter(a => a.kind === 'card' || a.kind === 'table' || isMain(a));
  if (columns.some(a => a.rect.width <= pane.width / 2)) return { skipReason: 'ambiguous-columns' };
  const rows = columns.length ? columns : candidates.filter(a => a.rect.width > pane.width / 2);
  if (!rows.length) return { skipReason: fullBleed ? 'full-bleed' : 'insufficient-evidence' };
  if (horizontalLane && !main.length) return { skipReason: 'horizontal-scroll' };
  const rect = (main[0] ?? rows[0]).rect;
  let left = rect.left, right = rect.right, maxLeft = left, minRight = right;
  for (const a of rows) {
    left = Math.min(left, a.rect.left);
    right = Math.max(right, a.rect.right);
    maxLeft = Math.max(maxLeft, a.rect.left);
    minRight = Math.min(minRight, a.rect.right);
  }
  if (maxLeft - left > 1 || right - minRight > 1) return { skipReason: 'conflicting-edges' };
  if (!main.length && new Set(rows.map(a => a.regionId).filter(Boolean)).size < 2) {
    return { skipReason: 'insufficient-evidence' };
  }
  return { atoms: main.length ? main : rows, rect };
}

function indexScopes(
  atoms: readonly VisualAtom[],
  resolvedScopes?: PageDomMeta['resolvedScopes'],
) {
  const index = new Map<string, VisualAtom | null>();
  for (const atom of atoms) {
    for (const key of SCOPE_KEYS) {
      const value = atom[key];
      if (!value) continue;
      for (const token of [`${key}:${value}`, `bare:${value}`]) {
        const prior = index.get(token);
        index.set(token, prior === undefined || prior === atom ? atom : null);
      }
    }
  }
  return (scope: LayoutScope): Body => {
    const canonical = canonicalizeScope(scope);
    if (!canonical.value.trim()) return { skipReason: 'invalid-scope' };
    if (resolvedScopes && resolvedScopes.length > 0) {
      const resolved =
        resolvedScopes.find((entry) => entry.token === canonical.key) ??
        (canonical.kind === 'bare'
          ? resolvedScopes.find((entry) => matchesCanonicalScopeToken(canonical, entry.token))
          : undefined);
      if (resolved) {
        if (resolved.state === 'invalid') return { skipReason: 'invalid-scope' };
        if (resolved.state === 'ambiguous') return { skipReason: 'ambiguous-scope' };
        if (resolved.state === 'matched') {
          const r = resolved.rect;
          if (!r || r.width <= 0 || r.height <= 0) return { skipReason: 'invalid-layout-box' };
          const directAtom = index.get(canonical.key);
          const bodyAtoms = directAtom ? [directAtom] : [];
          return {
            atoms: bodyAtoms,
            rect: r,
            ...(resolved.direction ? { direction: resolved.direction } : {}),
            scopeRef: resolved.selector ?? resolved.token,
          };
        }
      }
    }
    const atom = index.get(canonical.key);
    if (!atom) return { skipReason: atom === null ? 'ambiguous-scope' : 'scope-not-found' };
    if (atom.orientedQuad || atom.rect.width <= 0 || atom.rect.height <= 0) {
      return { skipReason: 'invalid-layout-box' };
    }
    return { atoms: [atom], rect: atom.rect };
  };
}

function departure(value: number, min?: number, max?: number) {
  if (min !== undefined && value < min) return value - min;
  if (max !== undefined && value > max) return value - max;
  return 0;
}

// Compare in logical units without rounding the evidence or changing the project tolerance.
function exceedsTolerance(value: number, delta: number, tolerance: number) {
  const epsilon = Math.max(1, Math.abs(value), Math.abs(value - delta)) * 1e-9;
  return Math.abs(delta) > tolerance + epsilon;
}

type CoveredEdges = { left: Set<string>; right: Set<string> };
type Results = Pick<RailGridAnalysis, 'guidelines' | 'specViolations' | 'specSkips'>;

function evaluateSpec(ctx: Context, spec: LayoutSpec, main: () => Body, viewport: BoxRect, pane: BoxRect,
  covered: CoveredEdges): Results {
  const specViolations: SpecViolation[] = [];
  const specSkips: { ruleId: string; skipReason: string }[] = [];
  const lookup = indexScopes(ctx.atoms, ctx.pageMeta?.resolvedScopes);
  // A directly identified layout box is measurable even on a sparse page.
  // Only the fallback to inferred repeated edges needs T1-quality coverage.
  const explicit = ctx.atoms.filter(isMain);
  const resolveMain = (): Body => {
    if (explicit.length > 1) return { skipReason: 'ambiguous-main' };
    const atom = explicit[0];
    if (atom) {
      if (atom.orientedQuad || atom.rect.width <= 0 || atom.rect.height <= 0) return { skipReason: 'invalid-layout-box' };
      return { atoms: [atom], rect: atom.rect };
    }
    const gap = evidenceGap(ctx);
    return gap ? { skipReason: gap } : main();
  };
  const resolveAllScope = (excludeRoles: readonly string[] | undefined, refWidth: number): Body => {
    if (ctx.overlay) return { skipReason: 'non-base-layer' };
    const flowAtoms = ctx.atoms.filter(
      (a) =>
        !a.fixedOverlayGroupId &&
        !a.isFloatingTool &&
        !a.isUnpaintedOverlay &&
        !a.isSideFixedEdgeTab &&
        !a.orientedQuad &&
        a.rect.width > 0 &&
        a.rect.height > 0 &&
        !excluded(a, excludeRoles, refWidth),
    );
    if (flowAtoms.length === 0) return { skipReason: 'insufficient-evidence' };
    let left = flowAtoms[0].rect.left;
    let top = flowAtoms[0].rect.top;
    let right = flowAtoms[0].rect.right;
    let bottom = flowAtoms[0].rect.bottom;
    for (let i = 1; i < flowAtoms.length; i++) {
      const r = flowAtoms[i].rect;
      if (r.left < left) left = r.left;
      if (r.top < top) top = r.top;
      if (r.right > right) right = r.right;
      if (r.bottom > bottom) bottom = r.bottom;
    }
    return { atoms: flowAtoms, rect: makeBoxRect(left, top, right, bottom) };
  };
  for (const rule of spec.rules ?? []) {
    const skip = (skipReason: string) => specSkips.push({ ruleId: rule.id, skipReason });
    if (rule.platform !== ctx.platform || viewport.width < (rule.width?.min ?? 0) ||
        viewport.width >= (rule.width?.maxExclusive ?? Infinity)) {
      skip('not-applicable');
      continue;
    }
    const expected = rule.pageMargin;
    if (expected.unit !== ctx.unit) { skip('unit-mismatch'); continue; }
    if (ctx.samplingTruncated || ctx.coverage.atoms.truncated) { skip('candidates-truncated'); continue; }
    let reference = rule.reference === 'viewport' ? viewport : pane;
    const canonicalScope = canonicalizeScope(rule.scope);
    const body =
      canonicalScope.kind === 'all'
        ? resolveAllScope(rule.excludeRoles, reference.width)
        : canonicalScope.key === 'bare:main'
          ? resolveMain()
          : lookup(rule.scope);
    if ('skipReason' in body) { skip(body.skipReason); continue; }
    if (canonicalScope.kind !== 'all' && body.atoms.some(a => excluded(a, rule.excludeRoles, reference.width))) {
      skip('excluded-role');
      continue;
    }
    const direction =
      rule.direction ??
      ctx.options.direction ??
      body.direction ??
      ctx.pageMeta?.direction ??
      (body.atoms[0]?.isRtl ? 'rtl' : 'ltr');
    const start = expected.exact !== undefined || expected.startMin !== undefined || expected.startMax !== undefined;
    const end = expected.exact !== undefined || expected.endMin !== undefined || expected.endMax !== undefined;
    const left = direction === 'rtl' ? end : start;
    const right = direction === 'rtl' ? start : end;
    if (rule.reference === 'safeContentPane') {
      const s = ctx.safeInsets;
      if (!s || (s.left === undefined && s.right === undefined)) { skip('unknown-safe-area'); continue; }
      if (left && s.left === undefined) { skip('unknown-safe-area-left'); continue; }
      if (right && s.right === undefined) { skip('unknown-safe-area-right'); continue; }
      const safe = makeBoxRect(s.left ?? 0, s.top ?? 0, viewport.right - (s.right ?? 0), viewport.bottom - (s.bottom ?? 0));
      const intersection = intersectBoxRects(pane, safe);
      if (!intersection) { skip('empty-safe-pane'); continue; }
      reference = intersection;
    }
    const measured = measureBodyMargins(body.rect, reference, direction);
    const delta = {
      start: departure(measured.start, expected.exact ?? expected.startMin, expected.exact ?? expected.startMax),
      end: departure(measured.end, expected.exact ?? expected.endMin, expected.exact ?? expected.endMax),
    };
    const tolerance = expected.tolerance ?? 0;
    if (exceedsTolerance(measured.start, delta.start, tolerance) || exceedsTolerance(measured.end, delta.end, tolerance)) {
      const known = rule.reference === 'safeContentPane' ? ctx.safeInsets : undefined;
      const evidence = {
        ...(!known || known[direction === 'rtl' ? 'right' : 'left'] !== undefined ? { start: measured.start } : {}),
        ...(!known || known[direction === 'rtl' ? 'left' : 'right'] !== undefined ? { end: measured.end } : {}),
      };
      specViolations.push({
        basis: 'project-spec', ruleId: rule.id, scope: rule.scope, reference: rule.reference,
        unit: ctx.unit, measured: evidence, expected, delta, direction,
        atomIds: body.atoms.length > 0 ? body.atoms.map(a => a.id) : body.scopeRef ? [body.scopeRef] : [],
      });
    } else {
      // A rule can override the page direction. Record physical coverage so T1
      // suppresses only the matching edge, even in a mirrored view.
      for (const atom of body.atoms) {
        if (left) covered.left.add(atom.id);
        if (right) covered.right.add(atom.id);
      }
    }
  }
  return { specViolations, ...(specSkips.length ? { specSkips } : {}) };
}

type RuleResult = { skipReason: string } | { items: GuidelineItem[]; truncated?: number };

function evaluateBody(ctx: Context, main: () => Body, pane: BoxRect, covered: CoveredEdges): RuleResult {
  const android = ctx.platform === 'android';
  const compact = GUIDELINE_CATALOG['compact-body-margin'];
  const margins = ctx.options.layoutMargins ?? ctx.layoutMargins;
  const skip = (skipReason: string) => ({ skipReason });
  if (android && ctx.viewport.width >= compact.widthMaxExclusive) return skip('non-compact-width');
  if (ctx.overlay) return skip('non-base-layer');
  if (!android && margins?.left === undefined && margins?.right === undefined) return skip('missing-layout-margins-guide');
  const gap = evidenceGap(ctx);
  if (gap) return skip(gap);
  const body = main();
  if ('skipReason' in body) return skip(body.skipReason);
  const direction = ctx.options.direction ?? ctx.pageMeta?.direction ?? (body.atoms[0].isRtl ? 'rtl' : 'ltr');
  if (!ctx.options.direction && !ctx.pageMeta?.direction && body.atoms.some(a => !!a.isRtl !== (direction === 'rtl'))) {
    return skip('conflicting-directions');
  }
  const measured = measureBodyMargins(body.rect, pane, direction);
  if (Math.min(measured.start, measured.end) < 0) return skip('content-overflow');
  const sides = ['start', 'end'] as const;
  const uncovered = sides.filter(side => {
    const physical = (side === 'start') === (direction === 'ltr') ? 'left' : 'right';
    return !body.atoms.every(a => covered[physical].has(a.id));
  });
  if (!uncovered.length) return skip('project-spec');
  const atomIds = body.atoms.map(a => a.id);
  const ids = new Set(atomIds);
  if (ctx.findings.some(f => f.rule === 'viewport-edge-flush' && ids.has(f.subject.id))) return skip('viewport-edge-flush');
  const items: GuidelineItem[] = [];
  const start = direction === 'ltr' ? margins?.left : margins?.right;
  const end = direction === 'ltr' ? margins?.right : margins?.left;
  const expected = android ? { start: compact.referenceValue, end: compact.referenceValue } : { start, end };
  if (!uncovered.some(side => expected[side] !== undefined)) return skip('missing-layout-margins-guide');
  const reviewSides = uncovered.filter(side => {
    const min = expected[side];
    return min !== undefined && measured[side] < min - Math.max(1, pane.width, min) * 1e-9;
  });
  if (reviewSides.length) {
    const { widthMaxExclusive, ...compactMetadata } = compact;
    const { platform, profile, message, exceptions, ...metadata } = android ? compactMetadata : GUIDELINE_CATALOG['ios-layout-margins'];
    items.push({ ...metadata, scope: 'main', direction, measured, reviewSides, atomIds,
      referenceValue: android ? compact.referenceValue : expected,
      ...(!android && margins?.source ? { guideSource: margins.source } : {}),
      message: message[ctx.lang], exceptions: exceptions[ctx.lang] });
  }
  return { items };
}

function evaluateWebReadableFontSize(ctx: Context): RuleResult {
  const samples = ctx.typographySamples;
  if (!samples || samples.length === 0) return { skipReason: 'missing-typography-telemetry' };
  const rule = GUIDELINE_CATALOG['web-minimum-readable-font-size'];
  const { platform: _p, profile: _pr, message, exceptions, ...meta } = rule;
  const items: GuidelineItem[] = [];
  let truncated = ctx.typographyTruncated ? 1 : 0;
  let eligible = 0;

  for (const s of samples) {
    if (
      s.role === 'excluded-decorative' ||
      s.isFootnote ||
      s.isDisabled ||
      s.ambiguousMixedStyle ||
      !Number.isFinite(s.fontSize) ||
      s.fontSize <= 0
    ) {
      continue;
    }
    eligible++;
    const isCjk = s.script === 'cjk';
    const minPx = isCjk ? 12 : 11;
    if (s.fontSize < minPx - 1e-6) {
      if (items.length >= MAX_GUIDELINE_ITEMS) {
        truncated++;
        continue;
      }
      items.push({
        ...meta,
        scope: s.regionId ?? 'main',
        referenceValue: minPx,
        measured: { fontSize: s.fontSize, script: s.script },
        atomIds: [s.atomId ?? s.sampleId],
        selectors: [s.selector],
        message: message[ctx.lang],
        exceptions: exceptions[ctx.lang],
      });
    }
  }
  if (eligible === 0) return { skipReason: 'no-readable-text-samples' };
  return { items, ...(truncated > 0 ? { truncated } : {}) };
}

function evaluateProseLineHeight(ctx: Context): RuleResult {
  const samples = ctx.typographySamples;
  if (!samples || samples.length === 0) return { skipReason: 'missing-typography-telemetry' };
  const rule = GUIDELINE_CATALOG['prose-line-height-and-measure'];
  const { platform: _p, profile: _pr, message, exceptions, ...meta } = rule;
  const items: GuidelineItem[] = [];
  let truncated = ctx.typographyTruncated ? 1 : 0;
  let eligible = 0;

  for (const s of samples) {
    if (
      s.role !== 'body-prose' ||
      s.isDisabled ||
      s.ambiguousMixedStyle ||
      (s.lineCount ?? 1) < 2 ||
      !Number.isFinite(s.fontSize) ||
      s.fontSize <= 0 ||
      s.lineHeight === undefined ||
      !Number.isFinite(s.lineHeight) ||
      s.lineHeight <= 0
    ) {
      continue;
    }
    eligible++;
    const ratio = s.lineHeight / s.fontSize;
    const isCjkLike = s.script === 'cjk' || s.script === 'mixed';
    const minRatio = isCjkLike ? 1.45 : 1.35;
    const maxRatio = 2.2;
    if (ratio < minRatio - 1e-6 || ratio > maxRatio + 1e-6) {
      if (items.length >= MAX_GUIDELINE_ITEMS) {
        truncated++;
        continue;
      }
      items.push({
        ...meta,
        scope: s.regionId ?? 'main',
        referenceValue: ratio < minRatio ? minRatio : maxRatio,
        measured: {
          fontSize: s.fontSize,
          lineHeight: s.lineHeight,
          lineHeightRatio: round2(ratio),
          script: s.script,
        },
        atomIds: [s.atomId ?? s.sampleId],
        selectors: [s.selector],
        message: message[ctx.lang],
        exceptions: exceptions[ctx.lang],
      });
    }
  }
  if (eligible === 0) return { skipReason: 'no-prose-samples' };
  return { items, ...(truncated > 0 ? { truncated } : {}) };
}

function evaluateNativeMinFontSize(
  ctx: Context,
  ruleId: 'ios-hig-typography-minimum' | 'material3-typography-minimum' | 'macos-hig-typography-minimum',
): RuleResult {
  const samples = ctx.typographySamples;
  if (!samples || samples.length === 0) return { skipReason: 'missing-typography-telemetry' };
  const rule = GUIDELINE_CATALOG[ruleId];
  const { platform: _p, profile: _pr, message, exceptions, ...meta } = rule;
  const items: GuidelineItem[] = [];
  let truncated = ctx.typographyTruncated ? 1 : 0;
  let eligible = 0;

  for (const s of samples) {
    if (
      s.role === 'excluded-decorative' ||
      s.isFootnote ||
      s.isDisabled ||
      s.ambiguousMixedStyle ||
      !Number.isFinite(s.fontSize) ||
      s.fontSize <= 0
    ) {
      continue;
    }
    eligible++;
    const isCjkLike = s.script === 'cjk' || s.script === 'mixed';
    const minFs = ruleId === 'macos-hig-typography-minimum' ? (isCjkLike ? 11 : 10) : 11;
    if (s.fontSize < minFs - 1e-6) {
      if (items.length >= MAX_GUIDELINE_ITEMS) {
        truncated++;
        continue;
      }
      items.push({
        ...meta,
        unit: ctx.unit,
        scope: s.regionId ?? 'main',
        referenceValue: minFs,
        measured: { fontSize: s.fontSize, script: s.script },
        atomIds: [s.atomId ?? s.sampleId],
        selectors: [s.selector],
        message: message[ctx.lang],
        exceptions: exceptions[ctx.lang],
      });
    }
  }
  if (eligible === 0) return { skipReason: 'no-readable-text-samples' };
  return { items, ...(truncated > 0 ? { truncated } : {}) };
}

function evaluateInlineControlVisualHeight(ctx: Context): RuleResult {
  const rule = GUIDELINE_CATALOG['inline-control-visual-height-range'];
  const { platform: _p, profile: _pr, message, exceptions, ...meta } = rule;
  const maxCompact = getPlatformCompactHeightMax(ctx.platform);
  const items: GuidelineItem[] = [];
  const sampleByAtomId = new Map<string, TypographySample>();
  if (ctx.typographySamples) {
    for (const s of ctx.typographySamples) {
      if (s.atomId && !sampleByAtomId.has(s.atomId)) sampleByAtomId.set(s.atomId, s);
    }
  }
  let eligible = 0;
  let truncated = 0;
  for (const atom of ctx.atoms) {
    if (!isCompactInlineControlCandidate(atom, ctx.viewport.width)) continue;
    const fs = atom.fontSizePx ?? sampleByAtomId.get(atom.id)?.fontSize;
    // Require measured font-size evidence before flagging inline control height bloat.
    if (fs === undefined || !Number.isFinite(fs) || fs <= 0) continue;
    eligible++;
    const m = resolveControlHeightMetrics(atom, ctx.viewport.width);
    if (m.visualHeight > maxCompact + 1e-6) {
      if (items.length >= MAX_GUIDELINE_ITEMS) {
        truncated++;
        continue;
      }
      items.push({
        ...meta,
        unit: ctx.unit,
        scope: atom.regionId ?? 'main',
        referenceValue: maxCompact,
        measured: {
          visualHeight: m.visualHeight,
          hitHeight: m.hitHeight,
          fontSize: fs,
          ratio: round2(m.visualHeight / fs),
        },
        atomIds: [atom.id],
        selectors: [atom.selector],
        message: message[ctx.lang],
        exceptions: exceptions[ctx.lang],
      });
    }
  }
  if (eligible === 0) return { skipReason: 'no-inline-surface-controls' };
  return { items, ...(truncated > 0 ? { truncated } : {}) };
}

function evaluateGuidelines(ctx: Context, requested: Exclude<GuidelineProfile, 'off'>,
  main: () => Body, viewport: BoxRect, pane: BoxRect, covered: CoveredEdges): GuidelineAnalysis {
  const actual = PLATFORM_PROFILES[ctx.platform];
  const profile = requested === 'auto' ? actual : requested;
  const { version } = GUIDELINE_CATALOG;
  const items: GuidelineItem[] = [];
  const ruleSkips: { ruleId: string; skipReason: string }[] = [];
  const coverage = { eligible: 0, evaluated: 0, skipped: 0, truncated: 0 };
  const add = (ruleId: string, result: RuleResult) => {
    coverage.eligible++;
    if ('skipReason' in result) {
      ruleSkips.push({ ruleId, skipReason: result.skipReason });
      coverage.skipped++;
      if (result.skipReason === 'candidates-truncated') coverage.truncated++;
      return;
    }
    coverage.evaluated++;
    coverage.truncated += result.truncated ?? 0;
    for (const item of result.items) {
      if (items.length < MAX_GUIDELINE_ITEMS) items.push(item);
      else coverage.truncated++;
    }
  };
  if (actual !== profile || ctx.unit !== defaultUnitForPlatform(ctx.platform)) {
    return { version, profile, items, state: 'skipped', skipReason: actual !== profile ? 'profile-mismatch' : 'unit-mismatch',
      coverage: { eligible: 1, evaluated: 0, skipped: 1, truncated: 0 } };
  }
  if (ctx.platform === 'android' || ctx.platform === 'ios') {
    add(ctx.platform === 'android' ? 'compact-body-margin' : 'ios-layout-margins', evaluateBody(ctx, main, pane, covered));
  }
  if (ctx.platform !== 'ios') {
    const rule = GUIDELINE_CATALOG[ctx.platform === 'android' ? 'android-touch-target-spacing'
      : ctx.platform === 'web' ? 'web-target-size-minimum' : 'macos-pointer-target-size'];
    const web = ctx.platform === 'web';
    const atoms = web && ctx.webTargets ? ctx.webTargets : ctx.atoms;
    // Allow Web T1 target checks to run on an active modal dialog even when the small modal has
    // < 6 T0 atoms (low-coverage/unscorable), without mutating T0 extractionConfidence or gridScore.
    const modalTargetEligible =
      web &&
      ctx.pageMeta?.scopedToModal === true &&
      ctx.webTargets !== undefined &&
      ctx.webTargets.length > 0 &&
      !ctx.samplingTruncated &&
      !ctx.coverage.geometry.truncated &&
      !ctx.coverage.atoms.truncated;
    const gap = web && (ctx.webTargetsTruncated || atoms.length > (ctx.options.maxAtoms ?? 1200))
      ? 'candidates-truncated'
      : modalTargetEligible
        ? undefined
        : evidenceGap(ctx);
    if (web && ctx.webTargets && !gap) {
      for (const atom of ctx.webTargets) validateAtomBoundsEvidence(atom);
    }
    // A card-only Android view has no spacing candidates. Keep its body-only coverage.
    if (ctx.platform !== 'android' || atoms.some(a => a.kind === 'control' && !a.isDisabled && a.subKind !== 'label')) {
      add(rule.id, gap ? { skipReason: gap } : evaluateTargets(rule, atoms, viewport, ctx.lang));
    }
  }
  if (ctx.platform === 'web' && ctx.typographySamples !== undefined) {
    const webTruncated =
      ctx.webTargetsTruncated === true ||
      ctx.samplingTruncated ||
      ctx.coverage.geometry.truncated ||
      ctx.coverage.atoms.truncated > 0;
    if (webTruncated) {
      add('web-minimum-readable-font-size', { skipReason: 'candidates-truncated' });
      add('prose-line-height-and-measure', { skipReason: 'candidates-truncated' });
    } else {
      add('web-minimum-readable-font-size', evaluateWebReadableFontSize(ctx));
      add('prose-line-height-and-measure', evaluateProseLineHeight(ctx));
    }
  }
  if (ctx.platform === 'ios' && ctx.typographySamples !== undefined) {
    add('ios-hig-typography-minimum', ctx.typographyTruncated ? { skipReason: 'candidates-truncated' } : evaluateNativeMinFontSize(ctx, 'ios-hig-typography-minimum'));
  } else if (ctx.platform === 'android' && ctx.typographySamples !== undefined) {
    add('material3-typography-minimum', ctx.typographyTruncated ? { skipReason: 'candidates-truncated' } : evaluateNativeMinFontSize(ctx, 'material3-typography-minimum'));
  } else if (ctx.platform === 'macos' && ctx.typographySamples !== undefined) {
    add('macos-hig-typography-minimum', ctx.typographyTruncated ? { skipReason: 'candidates-truncated' } : evaluateNativeMinFontSize(ctx, 'macos-hig-typography-minimum'));
  }
  if (ctx.atoms.some((a) => isCompactInlineControlCandidate(a, ctx.viewport.width))) {
    add('inline-control-visual-height-range', evaluateInlineControlVisualHeight(ctx));
  }
  if (ctx.unlabeledIconTargets !== undefined && !Array.isArray(ctx.unlabeledIconTargets)) {
    throw new TypeError('unlabeledIconTargets must be an array');
  }
  if (
    ctx.atoms.some(
      (a) =>
        (a.isGraphicControl === true || a.controlTag === 'icon-button') &&
        a.accessibleNameState !== undefined,
    ) ||
    (Array.isArray(ctx.unlabeledIconTargets) && ctx.unlabeledIconTargets.length > 0)
  ) {
    add(
      'icon-control-accessible-name',
      evaluateIconAccessibleNames(
        ctx.atoms,
        viewport,
        ctx.unit,
        ctx.lang,
        ctx.unlabeledIconTargets,
        ctx.unlabeledIconTargetsTruncated,
      ),
    );
  }
  const reason = ruleSkips.find(s => s.skipReason === 'missing-measured-hit-rect') ?? ruleSkips[0];
  return {
    version, profile, items, coverage, state: coverage.evaluated ? 'measured' : 'skipped',
    ...(!coverage.evaluated && { skipReason: reason.skipReason }),
    ...(ruleSkips.length ? { ruleSkips } : {}),
  };
}

export function analyzeLayoutStandards(ctx: Context): Results {
  const { guidelines, layoutSpec, direction } = ctx.options;
  if (guidelines !== undefined) validateGuidelineProfile(guidelines);
  validateDirection(direction, 'direction');
  validateDirection(ctx.pageMeta?.direction, 'pageMeta.direction');
  const viewport = makeBoxRect(0, 0, ctx.viewport.width, ctx.viewport.height);
  const pane = ctx.options.contentPane ?? ctx.pageMeta?.contentPane ?? viewport;
  if (pane !== viewport) {
    validateBoxRect('contentPane', pane);
    if (pane.width <= 0 || pane.height <= 0) throw new RangeError('contentPane must have positive dimensions');
  }
  let inferred: Body | undefined;
  const main = () => inferred ??= inferMain(ctx, pane);
  const covered: CoveredEdges = { left: new Set(), right: new Set() };
  const spec =
    layoutSpec === undefined
      ? {}
      : evaluateSpec(ctx, layoutSpec, main, viewport, pane, covered);
  if (!guidelines || guidelines === 'off') return spec;
  return { ...spec, guidelines: evaluateGuidelines(ctx, guidelines, main, viewport, pane, covered) };
}
