import { MAX_COMPOSED_HOPS, MAX_SHADOW_DEPTH } from '../../page-shared/composed.js';
import { MIN_VISIBLE_OPACITY, type ExtractorContext } from './context.js';
import type { DeferredBranch } from './deferred.js';

export interface SvgIslandWalkerDeps {
  readonly ctx: ExtractorContext;
  readonly isStopped: () => boolean;
  readonly claimVisit: () => boolean;
  readonly isCheckingVisibility: () => boolean;
  readonly shouldExcludeOverlay: (el: Element) => boolean;
  readonly deferred: DeferredBranch[];
  readonly walkRoot: (scopeRoot: Node, shadowDepth: number) => void;
}

/**
 * Lazy namespace jump to `<foreignObject>` HTML islands without materializing
 * or walking graphical SVG descendants.
 */
export function createSvgIslandVisitor(deps: SvgIslandWalkerDeps): (svg: SVGSVGElement, shadowDepth: number) => void {
  let svgDepth = 0;
  return (svg: SVGSVGElement, shadowDepth: number): void => {
    if (svgDepth >= MAX_SHADOW_DEPTH) return;
    const islands = svg.getElementsByTagNameNS(svg.namespaceURI, 'foreignObject');
    let i = 0;
    while (!deps.isStopped()) {
      const island = islands.item(i++);
      if (!island || !deps.claimVisit()) break;
      if (!island.firstElementChild) continue;
      i += island.getElementsByTagNameNS(svg.namespaceURI, 'foreignObject').length;
      let ancestor: Element | null = island;
      for (let depth = 0; ancestor && depth < MAX_COMPOSED_HOPS; depth++) {
        if (ancestor !== svg && deps.shouldExcludeOverlay(ancestor)) break;
        if (
          ancestor.matches(
            '[hidden], [aria-hidden="true"], [data-spatial-redline-layer], [data-layout-ignore]',
          )
        ) {
          break;
        }
        const style = deps.ctx.getStyle(ancestor);
        if (style.display === 'none' || Number.parseFloat(style.opacity) < MIN_VISIBLE_OPACITY) {
          break;
        }
        if (ancestor === svg) {
          if (!deps.isCheckingVisibility() && deps.ctx.getStyle(island).visibility === 'hidden') {
            deps.deferred.push({ el: island, shadowDepth });
          } else {
            svgDepth++;
            deps.walkRoot(island, shadowDepth);
            svgDepth--;
          }
          break;
        }
        ancestor = ancestor.parentElement;
      }
    }
  };
}
