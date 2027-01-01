export interface SweepOverflowProbeInput {
  readonly domNodeId?: string;
  readonly selector: string;
  readonly isRtl: boolean;
}

export interface SweepOverflowProbePayload {
  readonly sessionId: string;
  readonly targets: readonly SweepOverflowProbeInput[];
}

export interface SweepOverflowProbeEntry {
  readonly isEllipsisTruncated: boolean;
  readonly ellipsisOverflowPx: number;
  readonly rightClipOverflowPx: number;
  readonly hasHorizontalScrollAncestor: boolean;
}

export interface SweepOverflowProbeResult {
  readonly actualLayoutWidth: number;
  readonly entries: readonly SweepOverflowProbeEntry[];
}

/**
 * Self-contained read-only browser probe measuring real Range ellipsis overflow and flattened-tree
 * hard right/left-edge clipping for at most 128 sweep elements (zero DOM mutation, Shadow DOM &
 * `assignedSlot` aware, zero nested named functions so `tsx` / esbuild `keepNames` never injects `__name`).
 */
export function probeSweepElementOverflowsInBrowser(
  payload: SweepOverflowProbePayload,
): SweepOverflowProbeResult {
  const actualLayoutWidth =
    Math.round(document.documentElement?.clientWidth || window.innerWidth || 0);
  const vw = actualLayoutWidth || window.innerWidth || 0;
  const entries: SweepOverflowProbeEntry[] = [];
  const styleCache = new Map<Element, CSSStyleDeclaration>();
  const store = (
    globalThis as Record<
      symbol,
      | {
          readonly sessionId?: string;
          readonly byDomNodeId?: Map<string, WeakRef<Element>>;
        }
      | undefined
    >
  )[Symbol.for('ui-caliper.sweepIdentity')];
  const liveMap = store && store.sessionId === payload.sessionId ? store.byDomNodeId : undefined;
  const ELLIPSIS_TAGS: Record<string, 1> = {
    SPAN: 1,
    DIV: 1,
    P: 1,
    A: 1,
    STRONG: 1,
    EM: 1,
    LABEL: 1,
  };

  const targets = payload.targets;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let el: Element | null = null;
    if (liveMap && t.domNodeId) {
      const ref = liveMap.get(t.domNodeId);
      const live = ref ? ref.deref() : undefined;
      if (live && live.isConnected) el = live;
    }
    if (!el) {
      try {
        const matches = document.querySelectorAll(t.selector);
        if (matches.length === 1) el = matches[0];
      } catch {
        el = null;
      }
    }
    if (!el) {
      entries.push({
        isEllipsisTruncated: false,
        ellipsisOverflowPx: 0,
        rightClipOverflowPx: 0,
        hasHorizontalScrollAncestor: false,
      });
      continue;
    }

    let isEllipsisTruncated = false;
    let ellipsisOverflowPx = 0;
    let hasHorizontalScrollAncestor = false;
    // Unified per-control DOM traversal budget (every nextNode() deducts 1, visible or not).
    let stepsRemaining = 64;
    const ownerDoc = el.ownerDocument ?? document;

    // 1. Inspect self and up to 8 lazily discovered descendant text-bearing boxes for real
    //    nowrap+ellipsis Range edge overflow (zero unbounded querySelectorAll).
    const checkEllipsisCandidates: Element[] = [el];
    if (el.firstElementChild && stepsRemaining > 0) {
      try {
        const elWalker = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
        while (checkEllipsisCandidates.length < 9 && stepsRemaining > 0) {
          stepsRemaining--;
          const dNode = elWalker.nextNode() as Element | null;
          if (!dNode) break;
          if (dNode.tagName in ELLIPSIS_TAGS) {
            checkEllipsisCandidates.push(dNode);
          }
        }
      } catch {
        // Ignore cross-realm walk failures
      }
    }
    for (let ci = 0; ci < checkEllipsisCandidates.length; ci++) {
      const cand = checkEllipsisCandidates[ci];
      let cs = styleCache.get(cand);
      if (!cs) {
        cs = getComputedStyle(cand);
        styleCache.set(cand, cs);
      }
      const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
      if (
        cs.whiteSpace === 'nowrap' &&
        cs.textOverflow === 'ellipsis' &&
        clipsX &&
        cand.scrollWidth > cand.clientWidth + 1 &&
        stepsRemaining > 0
      ) {
        const candRtl = cs.direction === 'rtl';
        const padL = Number.parseFloat(cs.paddingLeft) || 0;
        const padR = Number.parseFloat(cs.paddingRight) || 0;
        const bL = Number.parseFloat(cs.borderLeftWidth) || 0;
        const bR = Number.parseFloat(cs.borderRightWidth) || 0;
        const cr = cand.getBoundingClientRect();
        const contentRight = cr.right - bR - padR;
        const contentLeft = cr.left + bL + padL;
        let rangeOver = 0;
        try {
          const candDoc = cand.ownerDocument ?? document;
          const tw = candDoc.createTreeWalker(cand, NodeFilter.SHOW_TEXT);
          const rng = candDoc.createRange();
          let visibleCount = 0;
          while (stepsRemaining > 0 && visibleCount < 32) {
            stepsRemaining--;
            const node = tw.nextNode();
            if (!node) break;
            const val = node.nodeValue ?? '';
            if (val.trim().length > 0) {
              // CSS visibility spec: check `visibility === 'visible'` ONLY on the target element itself
              // (descendant `visibility: visible` overrides hidden ancestors); check unrecoverable
              // `display: none` and `opacity < 0.05` across the entire flattened ancestor chain.
              let visCur: Element | null = node.parentElement;
              let visible = true;
              let visDepth = 0;
              while (visCur && visDepth < 32) {
                visDepth++;
                let ps = styleCache.get(visCur);
                if (!ps) {
                  ps = getComputedStyle(visCur);
                  styleCache.set(visCur, ps);
                }
                if (
                  ps.display === 'none' ||
                  Number.parseFloat(ps.opacity) < 0.05 ||
                  (visDepth === 1 && ps.visibility !== 'visible')
                ) {
                  visible = false;
                  break;
                }
                if (visCur === document.documentElement) break;
                const slot: HTMLSlotElement | null = visCur.assignedSlot;
                if (slot) {
                  visCur = slot;
                } else if (visCur.parentElement) {
                  visCur = visCur.parentElement;
                } else {
                  const pn: ParentNode | null = visCur.parentNode;
                  visCur =
                    pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
                }
              }
              if (visible) {
                visibleCount++;
                rng.selectNodeContents(node);
                const rects = rng.getClientRects();
                if (rects.length > 0) {
                  for (let ri = 0; ri < rects.length; ri++) {
                    const rr = rects[ri];
                    if (rr.width <= 0 || rr.height <= 0) continue;
                    const over = candRtl ? contentLeft - rr.left : rr.right - contentRight;
                    if (over > rangeOver) rangeOver = over;
                  }
                } else {
                  const rr = rng.getBoundingClientRect();
                  if (rr.width > 0 && rr.height > 0) {
                    const over = candRtl ? contentLeft - rr.left : rr.right - contentRight;
                    if (over > rangeOver) rangeOver = over;
                  }
                }
              }
            }
          }
        } catch {
          rangeOver = 0;
        }
        if (rangeOver > 1) {
          isEllipsisTruncated = true;
          ellipsisOverflowPx = Math.max(ellipsisOverflowPx, Math.round(rangeOver * 100) / 100);
          break;
        }
      }
    }

    // 2. Walk flattened ancestor chain (assignedSlot -> parentElement -> ShadowRoot.host) for real
    //    unrecoverable hard clipping. An inner non-scrollable clip (> 2.5px) is NEVER masked by outer scroll.
    let rightClipOverflowPx = 0;
    if (!isEllipsisTruncated) {
      let elVisible = true;
      let elVisCur: Element | null = el;
      let elVisDepth = 0;
      while (elVisCur && elVisDepth < 32) {
        elVisDepth++;
        let evs = styleCache.get(elVisCur);
        if (!evs) {
          evs = getComputedStyle(elVisCur);
          styleCache.set(elVisCur, evs);
        }
        if (
          evs.display === 'none' ||
          Number.parseFloat(evs.opacity) < 0.05 ||
          (elVisDepth === 1 && evs.visibility !== 'visible')
        ) {
          elVisible = false;
          break;
        }
        if (elVisCur === document.documentElement) break;
        const slot: HTMLSlotElement | null = elVisCur.assignedSlot;
        if (slot) {
          elVisCur = slot;
        } else if (elVisCur.parentElement) {
          elVisCur = elVisCur.parentElement;
        } else {
          const pn: ParentNode | null = elVisCur.parentNode;
          elVisCur = pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
        }
      }

      if (elVisible) {
        const er = el.getBoundingClientRect();
        let es = styleCache.get(el);
        if (!es) {
          es = getComputedStyle(el);
          styleCache.set(el, es);
        }
        const elRtl = es.direction === 'rtl';
        const selfClipsX = es.overflowX === 'hidden' || es.overflowX === 'clip';
        let hardClipOverflowPx = 0;

        if (selfClipsX && es.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
          const padL = Number.parseFloat(es.paddingLeft) || 0;
          const padR = Number.parseFloat(es.paddingRight) || 0;
          const bL = Number.parseFloat(es.borderLeftWidth) || 0;
          const bR = Number.parseFloat(es.borderRightWidth) || 0;
          const contentRight = er.right - bR - padR;
          const contentLeft = er.left + bL + padL;
          let selfTextOver = 0;
          if (stepsRemaining > 0) {
            try {
              const tw = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
              const rng = ownerDoc.createRange();
              let visibleCount = 0;
              while (stepsRemaining > 0 && visibleCount < 32) {
                stepsRemaining--;
                const node = tw.nextNode();
                if (!node) break;
                const val = node.nodeValue ?? '';
                if (val.trim().length > 0) {
                  let visCur: Element | null = node.parentElement;
                  let visible = true;
                  let visDepth = 0;
                  while (visCur && visDepth < 32) {
                    visDepth++;
                    let ps = styleCache.get(visCur);
                    if (!ps) {
                      ps = getComputedStyle(visCur);
                      styleCache.set(visCur, ps);
                    }
                    if (
                      ps.display === 'none' ||
                      Number.parseFloat(ps.opacity) < 0.05 ||
                      (visDepth === 1 && ps.visibility !== 'visible')
                    ) {
                      visible = false;
                      break;
                    }
                    if (visCur === document.documentElement) break;
                    const slot: HTMLSlotElement | null = visCur.assignedSlot;
                    if (slot) {
                      visCur = slot;
                    } else if (visCur.parentElement) {
                      visCur = visCur.parentElement;
                    } else {
                      const pn: ParentNode | null = visCur.parentNode;
                      visCur =
                        pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
                    }
                  }
                  if (visible) {
                    visibleCount++;
                    rng.selectNodeContents(node);
                    const rects = rng.getClientRects();
                    if (rects.length > 0) {
                      for (let ri = 0; ri < rects.length; ri++) {
                        const rr = rects[ri];
                        if (rr.width <= 0 || rr.height <= 0) continue;
                        const over = elRtl ? contentLeft - rr.left : rr.right - contentRight;
                        if (over > selfTextOver) selfTextOver = over;
                      }
                    } else {
                      const rr = rng.getBoundingClientRect();
                      if (rr.width > 0 && rr.height > 0) {
                        const over = elRtl ? contentLeft - rr.left : rr.right - contentRight;
                        if (over > selfTextOver) selfTextOver = over;
                      }
                    }
                  }
                }
              }
            } catch {
              selfTextOver = 0;
            }
          }
          let selfChildOver = 0;
          if (el.firstElementChild && stepsRemaining > 0) {
            try {
              const descWalker = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
              let checked = 0;
              while (stepsRemaining > 0 && checked < 32) {
                stepsRemaining--;
                const de = descWalker.nextNode() as Element | null;
                if (!de) break;
                checked++;
                let dVisCur: Element | null = de;
                let dVis = true;
                let dVisDepth = 0;
                while (dVisCur && dVisDepth < 32) {
                  dVisDepth++;
                  let dps = styleCache.get(dVisCur);
                  if (!dps) {
                    dps = getComputedStyle(dVisCur);
                    styleCache.set(dVisCur, dps);
                  }
                  if (
                    dps.display === 'none' ||
                    Number.parseFloat(dps.opacity) < 0.05 ||
                    (dVisDepth === 1 && dps.visibility !== 'visible')
                  ) {
                    dVis = false;
                    break;
                  }
                  if (dVisCur === el || dVisCur === document.documentElement) break;
                  const slot: HTMLSlotElement | null = dVisCur.assignedSlot;
                  if (slot) {
                    dVisCur = slot;
                  } else if (dVisCur.parentElement) {
                    dVisCur = dVisCur.parentElement;
                  } else {
                    const pn: ParentNode | null = dVisCur.parentNode;
                    dVisCur =
                      pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
                  }
                }
                if (!dVis) continue;
                const dr = de.getBoundingClientRect();
                if (dr.width <= 0 || dr.height <= 0) continue;
                const over = elRtl ? contentLeft - dr.left : dr.right - contentRight;
                if (over > selfChildOver) selfChildOver = over;
              }
            } catch {
              selfChildOver = 0;
            }
          }
          const selfOver = Math.max(selfTextOver, selfChildOver);
          if (selfOver > 2.5) hardClipOverflowPx = Math.max(hardClipOverflowPx, selfOver);
        }

        let anc: Element | null =
          el.assignedSlot ??
          el.parentElement ??
          (el.parentNode && el.parentNode.nodeType === 11 && 'host' in el.parentNode
            ? (el.parentNode as ShadowRoot).host
            : null);
        let depth = 0;
        while (anc && anc !== document.documentElement && depth < 32) {
          depth++;
          let as = styleCache.get(anc);
          if (!as) {
            as = getComputedStyle(anc);
            styleCache.set(anc, as);
          }
          const isScrollableX =
            (as.overflowX === 'auto' || as.overflowX === 'scroll') &&
            anc.scrollWidth > anc.clientWidth + 1;
          if (isScrollableX) {
            if (hardClipOverflowPx <= 2.5) {
              hasHorizontalScrollAncestor = true;
            }
            break;
          }
          if (as.overflowX === 'hidden' || as.overflowX === 'clip') {
            const ar = anc.getBoundingClientRect();
            if (ar.width > 0) {
              const abL = Number.parseFloat(as.borderLeftWidth) || 0;
              const abR = Number.parseFloat(as.borderRightWidth) || 0;
              const ancOver = elRtl ? ar.left + abL - er.left : er.right - (ar.right - abR);
              if (ancOver > 2.5) {
                hardClipOverflowPx = Math.max(hardClipOverflowPx, ancOver);
              }
            }
          }
          anc =
            anc.assignedSlot ??
            anc.parentElement ??
            (anc.parentNode && anc.parentNode.nodeType === 11 && 'host' in anc.parentNode
              ? (anc.parentNode as ShadowRoot).host
              : null);
        }

        if (!hasHorizontalScrollAncestor) {
          const vpOver = elRtl ? 0 - er.left : er.right - vw;
          if (vpOver > 2.5) hardClipOverflowPx = Math.max(hardClipOverflowPx, vpOver);
        }

        if (hardClipOverflowPx > 2.5) {
          rightClipOverflowPx = Math.round(hardClipOverflowPx * 100) / 100;
        }
      }
    }

    entries.push({
      isEllipsisTruncated,
      ellipsisOverflowPx,
      rightClipOverflowPx,
      hasHorizontalScrollAncestor,
    });
  }

  return { actualLayoutWidth, entries };
}
