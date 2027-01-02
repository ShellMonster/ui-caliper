import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { ContainerOverflowSignal, PageDomMeta } from '../../../../../core/types/signals.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_CONTAINER_OVERFLOWS } from '../../wire/limits.js';
import { SKIP_TAGS, type ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';
import type { ResolvedScopeIndex } from '../scopes.js';
import type { VisibilityResult } from '../visibility/cull.js';
import { collectSilentClips } from './clipped.js';
import { collectImageSignals } from './media.js';
import { collectOccludedControls } from './occlusion.js';
import { collectProtrusionOverflows } from './overflow.js';
import { collectTableColumnDrifts } from './table.js';
import { collectTransientChromeOcclusions } from './transient-occlusion.js';

export interface PageSignalsResult {
  readonly pageMeta: PageDomMeta | undefined;
  readonly textNodesScanned: number;
  readonly clipScanned: number;
}

export function collectPageSignals(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
  scopeIndex?: ResolvedScopeIndex,
): PageSignalsResult {
  const { vw, vh, hasExplicitRoot, scopedToModal, getRect, getStyle, buildSelector, buildLabel } = ctx;
  const { select, signalNodes, separatorRects } = sample;

  let pageMeta: PageDomMeta | undefined;
  if (!hasExplicitRoot) {
    const scrollW = document.documentElement.scrollWidth;
    const rawHorizOverflow = round2(Math.max(0, scrollW - vw));
    let horizontalOverflowPx: number | undefined;
    let horizontalOverflowSelector: string | undefined;
    let horizontalOverflowLabel: string | undefined;
    let horizontalOverflowRect: BoxRect | undefined;

    if (rawHorizOverflow > 1.5) {
      horizontalOverflowPx = rawHorizOverflow;
      let maxRight = vw + 1.5;
      const scanCap = Math.min(signalNodes.length, 250);
      for (let i = 0; i < scanCap; i++) {
        const el = signalNodes[i];
        if (SKIP_TAGS.has(el.tagName)) continue;
        const s = getStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') continue;
        const r = getRect(el);
        if (r.width < 4 || r.height < 4) continue;
        if (r.right > maxRight && r.top < vh && r.bottom > 0) {
          maxRight = r.right;
          horizontalOverflowSelector = buildSelector(el);
          horizontalOverflowLabel = buildLabel(el);
          horizontalOverflowRect = toBoxRect(r);
        }
      }
    }

    const tableColumnDrifts = collectTableColumnDrifts(ctx, sample);
    const { distortedImages, healthyImages, imagesTruncated } = collectImageSignals(
      ctx,
      sample,
      visibility,
    );

    let hasDockedSidebar = false;
    const sidebarCandidates = select('aside, nav[aria-label], [role="navigation"]', 12);
    for (const sb of sidebarCandidates) {
      if (sb.hidden || sb.getAttribute('aria-hidden') === 'true') continue;
      const ss = getStyle(sb);
      if (
        ss.display === 'none' ||
        ss.visibility === 'hidden' ||
        Number.parseFloat(ss.opacity) < 0.05
      ) {
        continue;
      }
      const sr = getRect(sb);
      if (
        sr.height >= vh * 0.6 &&
        sr.width >= 140 &&
        sr.width <= vw * 0.35 &&
        (sr.left <= 4 || sr.right >= vw - 4)
      ) {
        hasDockedSidebar = true;
        break;
      }
    }

    const occludedControls = collectOccludedControls(ctx, sample, visibility, atoms);
    const { transientBanners, transientChromeOcclusions } = collectTransientChromeOcclusions(
      ctx,
      sample,
      visibility,
      atoms,
    );

    if (
      horizontalOverflowPx !== undefined ||
      hasDockedSidebar ||
      tableColumnDrifts.length > 0 ||
      distortedImages.length > 0 ||
      healthyImages.length > 0 ||
      imagesTruncated ||
      occludedControls.length > 0 ||
      transientBanners.length > 0 ||
      transientChromeOcclusions.length > 0
    ) {
      pageMeta = {
        horizontalOverflowPx,
        horizontalOverflowSelector,
        horizontalOverflowLabel,
        horizontalOverflowRect,
        hasDockedSidebar: hasDockedSidebar || undefined,
        tableColumnDrifts: tableColumnDrifts.length > 0 ? tableColumnDrifts : undefined,
        distortedImages: distortedImages.length > 0 ? distortedImages : undefined,
        healthyImages: healthyImages.length > 0 ? healthyImages : undefined,
        imagesTruncated: imagesTruncated || undefined,
        occludedControls: occludedControls.length > 0 ? occludedControls : undefined,
        transientBanners: transientBanners.length > 0 ? transientBanners : undefined,
        transientChromeOcclusions:
          transientChromeOcclusions.length > 0 ? transientChromeOcclusions : undefined,
      };
    }
  }

  const containerOverflows: ContainerOverflowSignal[] = [];
  const seenOvPair = new Set<string>();
  const recordOverflow = (sig: ContainerOverflowSignal) => {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) return;
    const key = `${sig.kind}|${sig.containerSelector}|${sig.offenderSelector}|${sig.direction}`;
    if (seenOvPair.has(key)) return;
    seenOvPair.add(key);
    containerOverflows.push(sig);
  };

  const { textNodesScanned } = collectProtrusionOverflows(
    ctx,
    sample,
    visibility,
    containerOverflows,
    recordOverflow,
  );
  const { clipScanned } = collectSilentClips(
    ctx,
    sample,
    visibility,
    atoms,
    containerOverflows,
    recordOverflow,
  );

  const resolvedScopes = scopeIndex?.resolvedScopes;
  if (
    containerOverflows.length > 0 ||
    separatorRects.length > 0 ||
    scopedToModal ||
    (resolvedScopes && resolvedScopes.length > 0)
  ) {
    pageMeta = {
      ...pageMeta,
      ...(resolvedScopes && resolvedScopes.length > 0 ? { resolvedScopes } : {}),
      ...(containerOverflows.length > 0 ? { containerOverflows } : {}),
      ...(separatorRects.length > 0 ? { separatorRects } : {}),
      ...(scopedToModal ? { scopedToModal: true } : {}),
    };
  }

  return { pageMeta, textNodesScanned, clipScanned };
}
