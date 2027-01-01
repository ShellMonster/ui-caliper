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

    // 1. Inspect self and up to 8 descendant text-bearing boxes for real nowrap+ellipsis Range edge overflow.
    const checkEllipsisCandidates: Element[] = [el];
    if (el.children.length > 0) {
      const desc = el.querySelectorAll('span, div, p, a, strong, em, label');
      for (let si = 0; si < Math.min(desc.length, 8); si++) {
        checkEllipsisCandidates.push(desc[si]);
      }
    }
    for (let ci = 0; ci < checkEllipsisCandidates.length; ci++) {
      const cand = checkEllipsisCandidates[ci];
      const cs = getComputedStyle(cand);
      const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
      if (
        cs.whiteSpace === 'nowrap' &&
        cs.textOverflow === 'ellipsis' &&
        clipsX &&
        cand.scrollWidth > cand.clientWidth + 1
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
          const ownerDoc = cand.ownerDocument ?? document;
          const tw = ownerDoc.createTreeWalker(cand, NodeFilter.SHOW_TEXT);
          const rng = ownerDoc.createRange();
          let node = tw.nextNode();
          let count = 0;
          while (node && count < 32) {
            const val = node.nodeValue ?? '';
            if (val.trim().length > 0) {
              let visCur: Element | null = node.parentElement;
              let visible = true;
              let visDepth = 0;
              while (visCur && visDepth < 32) {
                visDepth++;
                const ps = getComputedStyle(visCur);
                if (
                  ps.display === 'none' ||
                  ps.visibility === 'hidden' ||
                  Number.parseFloat(ps.opacity) < 0.05
                ) {
                  visible = false;
                  break;
                }
                if (visCur === document.documentElement) break;
                const slot = visCur.assignedSlot;
                if (slot) {
                  visCur = slot;
                } else if (visCur.parentElement) {
                  visCur = visCur.parentElement;
                } else {
                  const pn = visCur.parentNode;
                  visCur =
                    pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
                }
              }
              if (visible) {
                count++;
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
            node = tw.nextNode();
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
        const evs = getComputedStyle(elVisCur);
        if (
          evs.display === 'none' ||
          evs.visibility === 'hidden' ||
          Number.parseFloat(evs.opacity) < 0.05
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
        const es = getComputedStyle(el);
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
          try {
            const ownerDoc = el.ownerDocument ?? document;
            const tw = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const rng = ownerDoc.createRange();
            let node = tw.nextNode();
            let count = 0;
            while (node && count < 32) {
              const val = node.nodeValue ?? '';
              if (val.trim().length > 0) {
                let visCur: Element | null = node.parentElement;
                let visible = true;
                let visDepth = 0;
                while (visCur && visDepth < 32) {
                  visDepth++;
                  const ps = getComputedStyle(visCur);
                  if (
                    ps.display === 'none' ||
                    ps.visibility === 'hidden' ||
                    Number.parseFloat(ps.opacity) < 0.05
                  ) {
                    visible = false;
                    break;
                  }
                  if (visCur === document.documentElement) break;
                  const slot = visCur.assignedSlot;
                  if (slot) {
                    visCur = slot;
                  } else if (visCur.parentElement) {
                    visCur = visCur.parentElement;
                  } else {
                    const pn = visCur.parentNode;
                    visCur =
                      pn && pn.nodeType === 11 && 'host' in pn ? (pn as ShadowRoot).host : null;
                  }
                }
                if (visible) {
                  count++;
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
              node = tw.nextNode();
            }
          } catch {
            selfTextOver = 0;
          }
          let selfChildOver = 0;
          const descEls = el.querySelectorAll('*');
          const descCap = Math.min(descEls.length, 32);
          for (let di = 0; di < descCap; di++) {
            const de = descEls[di];
            let dVisCur: Element | null = de;
            let dVis = true;
            let dVisDepth = 0;
            while (dVisCur && dVisDepth < 32) {
              dVisDepth++;
              const dps = getComputedStyle(dVisCur);
              if (
                dps.display === 'none' ||
                dps.visibility === 'hidden' ||
                Number.parseFloat(dps.opacity) < 0.05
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
          const as = getComputedStyle(anc);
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
