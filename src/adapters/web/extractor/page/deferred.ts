import { MAX_SHADOW_DEPTH } from '../../page-shared/composed.js';

export interface DeferredBranch {
  readonly el: Element;
  readonly shadowDepth: number;
}

export const VISIBILITY_DEFERRED_LIMIT = 256;

export function runDeferredVisibilityPass(
  deferred: readonly DeferredBranch[],
  isStopped: () => boolean,
  walkRoot: (scopeRoot: Node, shadowDepth: number) => void,
): void {
  for (const { el, shadowDepth } of deferred) {
    if (isStopped()) break;
    if (el.shadowRoot && shadowDepth < MAX_SHADOW_DEPTH) {
      walkRoot(el.shadowRoot, shadowDepth + 1);
    }
    if (!isStopped()) walkRoot(el, shadowDepth);
  }
}
