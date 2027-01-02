import type { PageDomMeta } from '../../../../core/types/signals.js';
import { getComposedClosest, getComposedParent } from '../../page-shared/composed.js';

type ResolvedScopeEntry = NonNullable<PageDomMeta['resolvedScopes']>[number];
import { toBoxRect } from '../../page-shared/realm.js';
import {
  MIN_VISIBLE_OPACITY,
  OVERLAY_PRUNE_SELECTOR,
  type ExtractorContext,
} from './context.js';

const DECLARED_SCOPE_LIMIT = 64;
const DECLARED_SCOPE_SELECTOR_LIMIT = 1024;
const DECLARED_SCOPE_MATCH_CAP = 64;
const SCOPE_TOKENS_PER_ELEMENT_LIMIT = 16;
const SCOPE_ANCESTOR_MAX_HOPS = 48;

export interface ResolvedScopeIndex {
  readonly resolvedScopes?: readonly ResolvedScopeEntry[];
  readonly getScopeTokensForElement: (el: Element | null | undefined) => readonly string[] | undefined;
}

const NOOP_SCOPE_INDEX: ResolvedScopeIndex = {
  resolvedScopes: undefined,
  getScopeTokensForElement: () => undefined,
};

function parseDeclaredScopeToken(
  token: string,
): { readonly kind: 'selector' | 'testId'; readonly cssSelector: string } | null {
  if (typeof token !== 'string') return null;
  if (token.startsWith('selector:')) {
    const raw = token.slice('selector:'.length);
    if (!raw.trim() || raw.length > DECLARED_SCOPE_SELECTOR_LIMIT) return null;
    return { kind: 'selector', cssSelector: raw };
  }
  if (token.startsWith('testId:')) {
    const raw = token.slice('testId:'.length);
    if (!raw.trim() || raw.length > DECLARED_SCOPE_SELECTOR_LIMIT) return null;
    const escaped = raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return { kind: 'testId', cssSelector: `[data-testid="${escaped}"]` };
  }
  return null;
}

function isVisibleScopeElement(ctx: ExtractorContext, el: Element): {
  readonly visible: boolean;
  readonly rect?: DOMRect;
  readonly style?: CSSStyleDeclaration;
} {
  if (!(el instanceof HTMLElement)) return { visible: false };
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return { visible: false };
  if (ctx.excludeOverlays && el !== ctx.rootScope) {
    const ov = getComposedClosest(el, OVERLAY_PRUNE_SELECTOR);
    if (ov && ov !== ctx.rootScope) return { visible: false };
  }
  const style = ctx.getStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    Number.parseFloat(style.opacity) < MIN_VISIBLE_OPACITY
  ) {
    return { visible: false };
  }
  const rect = ctx.getRect(el);
  if (rect.width <= 0 || rect.height <= 0) return { visible: false };
  return { visible: true, rect, style };
}

/**
 * Single-pass, bounded, read-only resolver for `declaredScopes` (cap 64, selector <= 1024 chars).
 * Emits `pageMeta.resolvedScopes` for layout containers (including transparent shells like `<main>`
 * or `[data-testid]` wrappers) and indexes matched containers into a `WeakMap` so all descendant
 * atoms, typography samples, action bars, form label groups, and style samples inherit canonical
 * ancestor scope tokens in amortized O(1).
 */
export function resolveDeclaredScopes(ctx: ExtractorContext): ResolvedScopeIndex {
  const rawScopes = ctx.options.declaredScopes;
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    return NOOP_SCOPE_INDEX;
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawScopes.length && deduped.length < DECLARED_SCOPE_LIMIT; i++) {
    const item = rawScopes[i];
    if (typeof item !== 'string' || !item || seen.has(item)) continue;
    seen.add(item);
    deduped.push(item);
  }
  if (deduped.length === 0) return NOOP_SCOPE_INDEX;

  const resolvedScopes: ResolvedScopeEntry[] = [];
  const containerTokens = new WeakMap<Element, string[]>();
  const queryScopeRoot: ParentNode =
    ctx.hasExplicitRoot || ctx.scopedToModal ? ctx.rootScope : document;

  const addContainerToken = (el: Element, token: string): void => {
    let list = containerTokens.get(el);
    if (!list) {
      list = [];
      containerTokens.set(el, list);
    }
    if (list.length < SCOPE_TOKENS_PER_ELEMENT_LIMIT && !list.includes(token)) {
      list.push(token);
    }
  };

  for (const token of deduped) {
    const parsed = parseDeclaredScopeToken(token);
    if (!parsed) {
      resolvedScopes.push({ token, state: 'invalid' });
      continue;
    }

    let rawMatches: Element[] = [];
    try {
      if (
        (ctx.hasExplicitRoot || ctx.scopedToModal) &&
        typeof ctx.rootScope.matches === 'function' &&
        ctx.rootScope.matches(parsed.cssSelector)
      ) {
        rawMatches.push(ctx.rootScope);
      }
      const nodeList = queryScopeRoot.querySelectorAll(parsed.cssSelector);
      for (let i = 0; i < nodeList.length && rawMatches.length < DECLARED_SCOPE_MATCH_CAP; i++) {
        const node = nodeList[i];
        if (node !== ctx.rootScope || rawMatches.length === 0) {
          rawMatches.push(node);
        }
      }
    } catch {
      resolvedScopes.push({ token, state: 'invalid' });
      continue;
    }

    const visibleMatches: Array<{
      readonly el: HTMLElement;
      readonly rect: DOMRect;
      readonly style: CSSStyleDeclaration;
    }> = [];
    for (const candidate of rawMatches) {
      const vis = isVisibleScopeElement(ctx, candidate);
      if (vis.visible && vis.rect && vis.style) {
        visibleMatches.push({
          el: candidate as HTMLElement,
          rect: vis.rect,
          style: vis.style,
        });
      }
    }

    if (visibleMatches.length === 0) {
      resolvedScopes.push({ token, state: 'not-found' });
      continue;
    }

    for (const m of visibleMatches) {
      addContainerToken(m.el, token);
    }

    if (visibleMatches.length === 1) {
      const only = visibleMatches[0];
      resolvedScopes.push({
        token,
        state: 'matched',
        rect: toBoxRect(only.rect),
        direction: only.style.direction === 'rtl' ? 'rtl' : 'ltr',
        selector: ctx.buildSelector(only.el),
      });
    } else {
      resolvedScopes.push({ token, state: 'ambiguous' });
    }
  }

  const memo = new WeakMap<Element, readonly string[] | null>();
  const getScopeTokensForElement = (el: Element | null | undefined): readonly string[] | undefined => {
    if (!el) return undefined;
    const cached = memo.get(el);
    if (cached !== undefined) return cached ?? undefined;
    const collected: string[] = [];
    let cur: Element | null = el;
    let hops = 0;
    while (cur && hops < SCOPE_ANCESTOR_MAX_HOPS) {
      const hit = containerTokens.get(cur);
      if (hit) {
        for (let i = 0; i < hit.length; i++) {
          const tok = hit[i];
          if (collected.length < SCOPE_TOKENS_PER_ELEMENT_LIMIT && !collected.includes(tok)) {
            collected.push(tok);
          }
        }
      }
      if (cur === document.body || cur === document.documentElement) break;
      cur = getComposedParent(cur);
      hops++;
    }
    const result = collected.length > 0 ? collected : null;
    memo.set(el, result);
    return result ?? undefined;
  };

  return {
    resolvedScopes: resolvedScopes.length > 0 ? resolvedScopes : undefined,
    getScopeTokensForElement,
  };
}
