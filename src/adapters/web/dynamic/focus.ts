import type { CDPSession, Page } from 'playwright';
import {
  evaluateFocusProbePixels,
  MAX_FOCUS_PROBE_CANDIDATES,
  MAX_FOCUS_PROBE_TOTAL_PIXELS,
  type FocusProbeEvaluation,
  type FocusReferenceItem,
} from '../../../core/dynamic/focus.js';
import { clamp, makeBoxRect } from '../../../core/geometry.js';
import { decodePng } from '../../../core/png-codec.js';
import type { VisualAtom } from '../../../core/types/atom.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import type { LayoutFinding } from '../../../core/types/l0/finding.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';

export type FocusProbeLandmark = 'header-nav' | 'main' | 'other';

export interface FocusProbeTarget {
  readonly selector: string;
  readonly atom?: VisualAtom;
  readonly targetRect: BoxRect;
  readonly clipAncestorRect?: BoxRect;
  readonly landmark?: FocusProbeLandmark;
}

export interface RunFocusProbeOptions {
  readonly targets: readonly FocusProbeTarget[];
  readonly viewport: Readonly<{ readonly width: number; readonly height: number }>;
  readonly scaleFactor?: number;
  readonly occlusionMasks?: readonly BoxRect[];
  readonly maxCandidates?: number;
  readonly maxTotalPixels?: number;
  readonly clipPadPx?: number;
  readonly lang?: ReportLang;
}

export interface FocusProbeRunResult {
  readonly evaluations: readonly FocusProbeEvaluation[];
  readonly findings: readonly LayoutFinding[];
  readonly referenceItems: readonly FocusReferenceItem[];
  readonly probedCount: number;
  readonly totalPixelsCaptured: number;
  readonly effectiveScaleFactor: number;
  readonly truncated: boolean;
  readonly skippedReason?: string;
}

interface RawFocusVisualStyle {
  readonly outlineStyle: string;
  readonly outlineWidth: number;
  readonly outlineOffset: number;
  readonly outlineColor: string;
  readonly boxShadow: string;
}

interface DirectionalRingEdges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

function isColorTransparent(rawColor: string | undefined): boolean {
  const c = (rawColor ?? '').trim().toLowerCase();
  if (!c || c === 'transparent') return true;
  const rgba = c.match(/^rgba?\(\s*([^)]+)\)$/);
  if (rgba) {
    const body = rgba[1];
    const slashIdx = body.indexOf('/');
    if (slashIdx >= 0) {
      const alphaStr = body.slice(slashIdx + 1).trim();
      const val = Number.parseFloat(alphaStr);
      if (Number.isFinite(val)) {
        return (alphaStr.endsWith('%') ? val / 100 : val) <= 0.001;
      }
    } else {
      const parts = body.split(',');
      if (parts.length >= 4) {
        const val = Number.parseFloat(parts[3].trim());
        if (Number.isFinite(val)) return val <= 0.001;
      }
    }
    return false;
  }
  const colorFn = c.match(/^[a-z]+\([^)]*\/\s*([0-9.]+%?)\s*\)$/);
  if (colorFn) {
    const val = Number.parseFloat(colorFn[1]);
    if (Number.isFinite(val)) {
      return (colorFn[1].endsWith('%') ? val / 100 : val) <= 0.001;
    }
  }
  if (/^#[0-9a-f]{4}$/.test(c)) return c[4] === '0';
  if (/^#[0-9a-f]{8}$/.test(c)) return c.slice(7, 9) === '00';
  return false;
}

function splitShadowLayers(boxShadow: string): string[] {
  const trimmed = boxShadow.trim();
  if (!trimmed || trimmed === 'none') return [];
  return trimmed
    .split(/,(?![^(]*\))/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

function extractLayerColorToken(layer: string): string {
  const fnMatch = layer.match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)/i);
  if (fnMatch) return fnMatch[0];
  const hexMatch = layer.match(/#[0-9a-f]{3,8}\b/i);
  if (hexMatch) return hexMatch[0];
  if (/\btransparent\b/i.test(layer)) return 'transparent';
  return '';
}

function computeFocusAddedOutwardEdges(
  resting: RawFocusVisualStyle | undefined,
  focused: RawFocusVisualStyle | undefined,
): DirectionalRingEdges | undefined {
  if (!focused) return undefined;

  let top = 0;
  let right = 0;
  let bottom = 0;
  let left = 0;

  const outlineChanged =
    !resting ||
    resting.outlineStyle !== focused.outlineStyle ||
    resting.outlineWidth !== focused.outlineWidth ||
    resting.outlineOffset !== focused.outlineOffset ||
    resting.outlineColor !== focused.outlineColor;

  if (
    outlineChanged &&
    focused.outlineStyle &&
    focused.outlineStyle !== 'none' &&
    focused.outlineWidth > 0 &&
    !isColorTransparent(focused.outlineColor)
  ) {
    const out = Math.max(0, focused.outlineWidth + focused.outlineOffset);
    top = Math.max(top, out);
    right = Math.max(right, out);
    bottom = Math.max(bottom, out);
    left = Math.max(left, out);
  }

  const restingLayerCounts = new Map<string, number>();
  for (const rl of splitShadowLayers(resting?.boxShadow ?? '')) {
    restingLayerCounts.set(rl, (restingLayerCounts.get(rl) ?? 0) + 1);
  }

  for (const layer of splitShadowLayers(focused.boxShadow)) {
    const restCount = restingLayerCounts.get(layer) ?? 0;
    if (restCount > 0) {
      restingLayerCounts.set(layer, restCount - 1);
      continue; // Permanent resting shadow already present in state A
    }
    if (/\binset\b/i.test(layer)) continue;
    const colorToken = extractLayerColorToken(layer);
    if (colorToken && isColorTransparent(colorToken)) continue;

    // Strip color function tokens so numeric channels aren't matched as px lengths
    const withoutColors = layer.replace(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)/gi, '');
    const nums = withoutColors.match(/-?[0-9]+(?:\.[0-9]+)?px/gi);
    if (!nums || nums.length < 2) continue;
    const ox = Number.parseFloat(nums[0]) || 0;
    const oy = Number.parseFloat(nums[1]) || 0;
    const blur = nums.length >= 3 ? Math.max(0, Number.parseFloat(nums[2]) || 0) : 0;
    const spread = nums.length >= 4 ? Number.parseFloat(nums[3]) || 0 : 0;

    top = Math.max(top, -oy + spread + blur * 0.5);
    right = Math.max(right, ox + spread + blur * 0.5);
    bottom = Math.max(bottom, oy + spread + blur * 0.5);
    left = Math.max(left, -ox + spread + blur * 0.5);
  }

  return { top, right, bottom, left };
}

function readElementFocusStyleInBrowser(args: {
  readonly sel: string;
  readonly targetRect?: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
}): RawFocusVisualStyle | undefined {
  let el: Element | null = null;
  try {
    const matches = document.querySelectorAll(args.sel);
    if (matches.length === 1) {
      el = matches[0];
    } else if (matches.length > 1) {
      let bestScore = Number.POSITIVE_INFINITY;
      const cap = Math.min(matches.length, 32);
      for (let i = 0; i < cap; i++) {
        const m = matches[i];
        const cs = window.getComputedStyle(m);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = m.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (!args.targetRect) {
          el = m;
          break;
        }
        const dist =
          Math.abs(r.left - args.targetRect.left) +
          Math.abs(r.top - args.targetRect.top) +
          Math.abs(r.right - args.targetRect.right) +
          Math.abs(r.bottom - args.targetRect.bottom);
        if (dist < bestScore) {
          bestScore = dist;
          el = m;
        }
      }
      if (!el) el = matches[0];
    }
  } catch {
    el = null;
  }
  if (!el) return undefined;
  const cs = window.getComputedStyle(el);
  return {
    outlineStyle: (cs.outlineStyle || '').trim().toLowerCase(),
    outlineWidth: Number.parseFloat(cs.outlineWidth) || 0,
    outlineOffset: Number.parseFloat(cs.outlineOffset) || 0,
    outlineColor: (cs.outlineColor || '').trim(),
    boxShadow: (cs.boxShadow || '').trim(),
  };
}

function buildClipRect(
  targetRect: BoxRect,
  viewport: Readonly<{ readonly width: number; readonly height: number }>,
  padPx: number,
): BoxRect | null {
  const left = clamp(Math.floor(targetRect.left - padPx), 0, viewport.width - 1);
  const top = clamp(Math.floor(targetRect.top - padPx), 0, viewport.height - 1);
  const right = clamp(Math.ceil(targetRect.right + padPx), left + 1, viewport.width);
  const bottom = clamp(Math.ceil(targetRect.bottom + padPx), top + 1, viewport.height);
  if (right - left < 4 || bottom - top < 4) return null;
  return makeBoxRect(left, top, right, bottom);
}

function inferLandmarkFromAtom(atom: VisualAtom | undefined): FocusProbeLandmark | undefined {
  if (!atom) return undefined;
  if (atom.inPageHeader || (atom.inNavContainer && atom.regionId !== 'main')) return 'header-nav';
  if (atom.regionId === 'main') return 'main';
  return 'other';
}

function classifyFocusTargetLandmarksInBrowser(selectors: readonly string[]): FocusProbeLandmark[] {
  return selectors.map((sel) => {
    let el: Element | null = null;
    try {
      el = document.querySelector(sel);
    } catch {
      el = null;
    }
    if (!el) return 'other';
    const inHeader = el.closest('header, [role="banner"]') !== null;
    const inMain = el.closest('main, [role="main"]') !== null;
    if (inHeader) return 'header-nav';
    if (el.closest('nav, [role="navigation"]') !== null && !inMain) return 'header-nav';
    if (inMain) return 'main';
    return 'other';
  });
}

/**
 * Deterministically stratifies focus-probe candidates across page landmarks so global
 * `<header>` / `<nav>` links never starve `<main>` / primary body content:
 * - Reserves at least `Math.ceil(maxCandidates * 2 / 3)` slots for primary content (`main` + non-header body)
 *   and caps `<header>` / `<nav>` to `Math.floor(maxCandidates / 3)` when primary candidates exist.
 * - Cleanly reclaims unused slots in either direction while preserving relative input order.
 */
export function stratifyFocusProbeTargets(
  targets: readonly FocusProbeTarget[],
  maxCandidates: number,
): FocusProbeTarget[] {
  const cap = Math.max(0, Math.floor(maxCandidates));
  if (cap === 0 || targets.length === 0) return [];
  if (targets.length <= cap) return [...targets];

  const headerIndices: number[] = [];
  const mainIndices: number[] = [];
  const otherIndices: number[] = [];
  for (let i = 0; i < targets.length; i++) {
    const lm = targets[i].landmark ?? inferLandmarkFromAtom(targets[i].atom) ?? 'other';
    if (lm === 'header-nav') headerIndices.push(i);
    else if (lm === 'main') mainIndices.push(i);
    else otherIndices.push(i);
  }

  const primaryIndices = [...mainIndices, ...otherIndices];
  const primaryReserve = Math.ceil((cap * 2) / 3);
  const primaryBase = Math.min(primaryIndices.length, primaryReserve);
  const headerTake = Math.min(headerIndices.length, cap - primaryBase);
  const primaryTake = Math.min(primaryIndices.length, cap - headerTake);

  const selected = new Set<number>();
  for (let i = 0; i < headerTake; i++) selected.add(headerIndices[i]);
  for (let i = 0; i < primaryTake; i++) selected.add(primaryIndices[i]);

  const out: FocusProbeTarget[] = [];
  for (let i = 0; i < targets.length; i++) {
    if (selected.has(i)) out.push(targets[i]);
  }
  return out;
}

/**
 * Read-only CDP `:focus` + `:focus-visible` A → B → clear → A' pixel-diff probe.
 *
 * Security & side-effect invariants:
 * - Strictly uses `CSS.forcePseudoState({ nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] })`.
 * - ZERO `DOM.focus()`, ZERO clicks, ZERO keyboard events, ZERO script injection.
 * - Caps candidates at 12 and total captured physical pixels at 4,000,000.
 * - ALWAYS clears forced pseudo-states and detaches the CDP session inside `finally`.
 */
export async function runFocusProbe(
  page: Page,
  options: RunFocusProbeOptions,
): Promise<FocusProbeRunResult> {
  const maxCandidates = Math.max(
    1,
    Math.min(
      MAX_FOCUS_PROBE_CANDIDATES,
      Math.floor(options.maxCandidates ?? MAX_FOCUS_PROBE_CANDIDATES),
    ),
  );
  const maxTotalPixels = Math.max(
    10_000,
    Math.min(
      MAX_FOCUS_PROBE_TOTAL_PIXELS,
      Math.floor(options.maxTotalPixels ?? MAX_FOCUS_PROBE_TOTAL_PIXELS),
    ),
  );
  const clipPadPx = Math.max(4, Math.min(24, Math.floor(options.clipPadPx ?? 10)));
  // Always inspect actual browser devicePixelRatio and scroll offset regardless of caller's scaleFactor
  // so physical screenshot pixel budgets can never be bypassed by passing `scaleFactor: 1` on DPR2+!
  const browserMetrics = await page
    .evaluate(() => {
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
      return {
        dpr: Number.isFinite(dpr) && dpr > 0 ? dpr : 1,
        scrollX: typeof window !== 'undefined' && Number.isFinite(window.scrollX) ? window.scrollX : 0,
        scrollY: typeof window !== 'undefined' && Number.isFinite(window.scrollY) ? window.scrollY : 0,
      };
    })
    .catch(() => ({ dpr: 1, scrollX: 0, scrollY: 0 }));
  const browserDpr = browserMetrics.dpr;
  const requestedScale =
    options.scaleFactor !== undefined && Number.isFinite(options.scaleFactor) && options.scaleFactor > 0
      ? options.scaleFactor
      : 1;
  let effectiveScale = Math.max(1, browserDpr, requestedScale);
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';

  // Filter to on-screen candidates only
  const visibleTargets = options.targets.filter(
    (t) =>
      t.targetRect.width > 0 &&
      t.targetRect.height > 0 &&
      t.targetRect.right > 0 &&
      t.targetRect.bottom > 0 &&
      t.targetRect.left < options.viewport.width &&
      t.targetRect.top < options.viewport.height,
  );

  let truncated = visibleTargets.length > maxCandidates;
  let stratifiedTargets: readonly FocusProbeTarget[] = visibleTargets;
  if (visibleTargets.length > maxCandidates) {
    const needsDomLookup = visibleTargets.some(
      (t) => t.landmark === undefined && inferLandmarkFromAtom(t.atom) === undefined,
    );
    if (needsDomLookup) {
      const domLandmarks = await page
        .evaluate(
          classifyFocusTargetLandmarksInBrowser,
          visibleTargets.map((t) => t.selector),
        )
        .catch(() => visibleTargets.map(() => 'other' as FocusProbeLandmark));
      stratifiedTargets = visibleTargets.map((t, idx) => ({
        ...t,
        landmark: t.landmark ?? inferLandmarkFromAtom(t.atom) ?? domLandmarks[idx] ?? 'other',
      }));
    }
  }
  const candidates = stratifyFocusProbeTargets(stratifiedTargets, maxCandidates);

  if (candidates.length === 0) {
    return {
      evaluations: [],
      findings: [],
      referenceItems: [],
      probedCount: 0,
      totalPixelsCaptured: 0,
      effectiveScaleFactor: effectiveScale,
      truncated: false,
      skippedReason: 'no-focus-candidates',
    };
  }

  let cdp: CDPSession | null = null;
  const activeForcedNodeIds = new Set<number>();

  try {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');

    const docRes = (await cdp.send('DOM.getDocument', {
      depth: 1,
      pierce: true,
    })) as { root?: { nodeId?: number } };
    const rootNodeId = docRes.root?.nodeId;
    if (typeof rootNodeId !== 'number' || rootNodeId <= 0) {
      return {
        evaluations: [],
        findings: [],
        referenceItems: [],
        probedCount: 0,
        totalPixelsCaptured: 0,
        effectiveScaleFactor: effectiveScale,
        truncated,
        skippedReason: 'cdp-root-unavailable',
      };
    }

    const evaluations: FocusProbeEvaluation[] = [];
    const findings: LayoutFinding[] = [];
    const referenceItems: FocusReferenceItem[] = [];
    let totalPixelsUsed = 0;

    for (const candidate of candidates) {
      const clipRect = buildClipRect(candidate.targetRect, options.viewport, clipPadPx);
      if (!clipRect) continue;

      // Account for all 3 captures (A, B, A') at actual physical devicePixelRatio
      const estPixels =
        Math.ceil(clipRect.width * effectiveScale) *
        Math.ceil(clipRect.height * effectiveScale) *
        3;
      if (totalPixelsUsed + estPixels > maxTotalPixels) {
        truncated = true;
        break;
      }

      let nodeId = 0;
      try {
        const qa = (await cdp.send('DOM.querySelectorAll', {
          nodeId: rootNodeId,
          selector: candidate.selector,
        })) as { nodeIds?: number[] };
        const matchedIds = Array.isArray(qa.nodeIds)
          ? qa.nodeIds.filter((id) => typeof id === 'number' && id > 0)
          : [];
        if (matchedIds.length === 1) {
          nodeId = matchedIds[0];
        } else if (matchedIds.length > 1) {
          let bestId = 0;
          let bestDist = Number.POSITIVE_INFINITY;
          const cap = Math.min(matchedIds.length, 24);
          for (let mi = 0; mi < cap; mi++) {
            const cid = matchedIds[mi];
            try {
              const box = (await cdp.send('DOM.getBoxModel', { nodeId: cid })) as {
                model?: { border?: number[] };
              };
              const qd = box.model?.border;
              if (!qd || qd.length < 8) continue;
              const bLeft = Math.min(qd[0], qd[2], qd[4], qd[6]) - browserMetrics.scrollX;
              const bRight = Math.max(qd[0], qd[2], qd[4], qd[6]) - browserMetrics.scrollX;
              const bTop = Math.min(qd[1], qd[3], qd[5], qd[7]) - browserMetrics.scrollY;
              const bBottom = Math.max(qd[1], qd[3], qd[5], qd[7]) - browserMetrics.scrollY;
              if (bRight - bLeft <= 0 || bBottom - bTop <= 0) continue;
              const dist =
                Math.abs(bLeft - candidate.targetRect.left) +
                Math.abs(bTop - candidate.targetRect.top) +
                Math.abs(bRight - candidate.targetRect.right) +
                Math.abs(bBottom - candidate.targetRect.bottom);
              if (dist < bestDist) {
                bestDist = dist;
                bestId = cid;
              }
            } catch {
              // Unrendered/hidden node (`display:none`) throws on getBoxModel — skip it!
            }
          }
          nodeId = bestId > 0 ? bestId : matchedIds[0];
        }
      } catch {
        nodeId = 0;
      }

      if (nodeId <= 0) {
        evaluations.push({
          selector: candidate.selector,
          state: 'unverified',
          reason: 'selector-not-found',
          baselineDriftPixels: 0,
          baselineDriftRatio: 0,
          changedPixels: 0,
          changedAreaCssPx2: 0,
          highContrastAreaCssPx2: 0,
          requiredAreaCssPx2: 4 * (candidate.targetRect.width + candidate.targetRect.height),
          visibleFraction: 1,
          clippedEdges: [],
          referenceItems: [],
        });
        continue;
      }

      const clip = {
        x: clipRect.left,
        y: clipRect.top,
        width: clipRect.width,
        height: clipRect.height,
      };

      const styleQueryArgs = {
        sel: candidate.selector,
        targetRect: {
          left: candidate.targetRect.left,
          top: candidate.targetRect.top,
          right: candidate.targetRect.right,
          bottom: candidate.targetRect.bottom,
        },
      };

      // A: Baseline capture + read resting outline/box-shadow styles (strictly read-only)
      const restingStyle = await page
        .evaluate(readElementFocusStyleInBrowser, styleQueryArgs)
        .catch(() => undefined);
      const pngA = await page.screenshot({ clip, animations: 'disabled' });

      // B: Force `:focus` and `:focus-visible` via CDP CSS domain (zero DOM.focus!)
      await cdp.send('CSS.forcePseudoState', {
        nodeId,
        forcedPseudoClasses: ['focus', 'focus-visible'],
      });
      activeForcedNodeIds.add(nodeId);
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });

      // Read focused outline/box-shadow strictly read-only while `:focus-visible` is forced
      const focusedStyle = await page
        .evaluate(readElementFocusStyleInBrowser, styleQueryArgs)
        .catch(() => undefined);
      const expectedOutwardRingEdges = computeFocusAddedOutwardEdges(restingStyle, focusedStyle);

      const pngB = await page.screenshot({ clip, animations: 'disabled' });

      // Clear forced pseudo-states and capture A'
      await cdp.send('CSS.forcePseudoState', {
        nodeId,
        forcedPseudoClasses: [],
      });
      activeForcedNodeIds.delete(nodeId);
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
      const pngAPrime = await page.screenshot({ clip, animations: 'disabled' });

      const imgA = decodePng(pngA);
      const imgB = decodePng(pngB);
      const imgAPrime = decodePng(pngAPrime);
      totalPixelsUsed += imgA.width * imgA.height * 3;

      const actualScale = clipRect.width > 0 ? imgA.width / clipRect.width : effectiveScale;
      if (actualScale > effectiveScale) {
        effectiveScale = actualScale;
      }

      const result = evaluateFocusProbePixels(
        {
          selector: candidate.selector,
          atom: candidate.atom,
          targetRect: candidate.targetRect,
          captureClip: clipRect,
          clipAncestorRect: candidate.clipAncestorRect,
          expectedOutwardRingEdges,
          occlusionMasks: options.occlusionMasks,
          scaleFactor: actualScale,
          lang,
        },
        { before: imgA, focused: imgB, after: imgAPrime },
      );

      evaluations.push(result);
      if (result.clipFinding) findings.push(result.clipFinding);
      for (const ref of result.referenceItems) referenceItems.push(ref);
    }

    return {
      evaluations,
      findings,
      referenceItems,
      probedCount: evaluations.length,
      totalPixelsCaptured: totalPixelsUsed,
      effectiveScaleFactor: effectiveScale,
      truncated,
    };
  } finally {
    if (cdp) {
      for (const nodeId of activeForcedNodeIds) {
        await cdp
          .send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
          .catch(() => {});
      }
      activeForcedNodeIds.clear();
      await cdp.detach().catch(() => {});
    }
  }
}
