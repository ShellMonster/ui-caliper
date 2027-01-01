import { round2 } from '../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import type { LayerKind } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import {
  applyNativeElementBoundsAcrossLayers,
  resolveNativeSafeArea,
} from '../native-bounds-evidence.js';
import { collectNativeTransientChromeOcclusions } from '../native-chrome-occlusion.js';
import {
  isModalBackdropLayerKind,
  isNativeBackdropCoverageRect,
  MIN_VISIBLE_BACKDROP_ALPHA,
  type NativeLayerOcclusionNode,
} from '../native-layer-occlusions.js';
import { extractIosSubtreeAtoms, prepareIosParseContext } from './extract.js';
import {
  toBoxRect,
  type IosLayerParseResult,
  type IosParseOptions,
  type NormalizedIosNode,
} from './types.js';
import {
  detectIosOverlayKind,
  extractIosSafeAreaFromRoots,
  isIosControlNode,
  isIosNoiseType,
  shortIosType,
} from './window.js';

export interface IosParsedLayersBundle {
  readonly layers: IosLayerParseResult[];
  readonly occlusionNodes: readonly NativeLayerOcclusionNode[];
}

export function parseIosLayersWithRelations(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosParsedLayersBundle {
  const {
    start,
    maxRowsPerList,
    maxAtoms,
    scaleFactor,
    normalizedMeasurements,
    roots,
    bundleId,
    layoutMargins,
    parsePrunedSubtrees,
    parseTruncated,
    vw,
    vh,
  } = prepareIosParseContext(rawTree, options);

  interface FoundOverlay {
    readonly node: NormalizedIosNode;
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly parentOverlay: NormalizedIosNode | null;
    readonly parentNode: NormalizedIosNode | null;
    readonly childIndexInParent: number;
  }

  const overlays: FoundOverlay[] = [];
  const overlayNodeSet = new Set<NormalizedIosNode>();

  const isStructuralIosOverlayWrapper = (
    parent: NormalizedIosNode | null,
    child: NormalizedIosNode,
  ): boolean => {
    if (!parent || !parent.frame || !child.frame) return false;
    const parentOverlay = detectIosOverlayKind(parent);
    const childOverlay = detectIosOverlayKind(child);
    if (!parentOverlay || !childOverlay || parentOverlay.kind !== childOverlay.kind) {
      return false;
    }
    const pLeft = parent.frame.x;
    const pTop = parent.frame.y;
    const pRight = parent.frame.x + parent.frame.width;
    const pBottom = parent.frame.y + parent.frame.height;
    const cLeft = child.frame.x;
    const cTop = child.frame.y;
    const cRight = child.frame.x + child.frame.width;
    const cBottom = child.frame.y + child.frame.height;
    return (
      Math.abs(pLeft - cLeft) <= 4 &&
      Math.abs(pTop - cTop) <= 4 &&
      Math.abs(pRight - cRight) <= 4 &&
      Math.abs(pBottom - cBottom) <= 4
    );
  };

  const collectOverlays = (
    node: NormalizedIosNode,
    enclosingOverlay: NormalizedIosNode | null,
    parentNode: NormalizedIosNode | null,
    childIndexInParent: number,
  ) => {
    if (!node.visible || isIosNoiseType(shortIosType(node.type))) return;
    let currentEnclosing = enclosingOverlay;
    const detected = detectIosOverlayKind(node);
    if (
      detected &&
      !overlayNodeSet.has(node) &&
      !isStructuralIosOverlayWrapper(enclosingOverlay, node)
    ) {
      overlayNodeSet.add(node);
      overlays.push({
        node,
        kind: detected.kind,
        label: detected.label,
        surfaceRect: node.frame ? toBoxRect(node.frame) : undefined,
        parentOverlay: enclosingOverlay,
        parentNode,
        childIndexInParent,
      });
      currentEnclosing = node;
    }
    for (let i = 0; i < node.children.length; i++) {
      collectOverlays(node.children[i], currentEnclosing, node, i);
    }
  };

  for (let i = 0; i < roots.length; i++) {
    collectOverlays(roots[i], null, null, i);
  }

  const isPlainIosBackdropContainer = (node: NormalizedIosNode): boolean => {
    if (!node.visible || overlayNodeSet.has(node)) return false;
    const st = shortIosType(node.type);
    if (isIosNoiseType(st) || isIosControlNode(st)) return false;
    return /^(Other|View|Window)$/i.test(st);
  };

  const parentDedicatedHostCache = new Map<NormalizedIosNode, boolean>();
  const isDedicatedIosOverlayHost = (parent: NormalizedIosNode): boolean => {
    const cached = parentDedicatedHostCache.get(parent);
    if (cached !== undefined) return cached;
    const result = parent.children.every(
      (child) =>
        overlayNodeSet.has(child) ||
        (isPlainIosBackdropContainer(child) && child.children.length === 0),
    );
    parentDedicatedHostCache.set(parent, result);
    return result;
  };

  const collectOverlayBackdropRects = (
    ov: FoundOverlay,
  ): {
    readonly backdropRects?: BoxRect[];
    readonly ancestorBackdropRects?: BoxRect[];
  } => {
    // Only modal layer kinds (sheet/dialog/drawer) may claim backdrop/scrim rects.
    if (!isModalBackdropLayerKind(ov.kind)) return {};
    const parent = ov.parentNode;
    if (!parent) return {};
    const viewportObj = { width: round2(vw), height: round2(vh) };
    const parentIsDedicatedOverlayHost = isDedicatedIosOverlayHost(parent);
    const ancestorRects: BoxRect[] = [];
    const siblingRects: BoxRect[] = [];

    // Dedicated host container background paints behind all children of that host, so it
    // only occludes ancestor layers (never peer sheets sharing the same host).
    const parentEffectiveAlpha =
      parent.backgroundAlpha !== undefined
        ? parent.backgroundAlpha * (parent.nodeAlpha ?? 1)
        : undefined;
    if (
      parentIsDedicatedOverlayHost &&
      parent.frame &&
      parentEffectiveAlpha !== undefined &&
      parentEffectiveAlpha >= MIN_VISIBLE_BACKDROP_ALPHA
    ) {
      const pRect = toBoxRect(parent.frame);
      if (isNativeBackdropCoverageRect(pRect, viewportObj, true)) {
        ancestorRects.push(pRect);
      }
    }

    // Walk strictly backward from the modal's immediate predecessor, stopping at the first
    // non-backdrop sibling (content, control, or earlier overlay). Guarantees O(1) amortized
    // work per modal and prevents claiming page backgrounds behind base content.
    for (let i = ov.childIndexInParent - 1; i >= 0; i--) {
      const sib = parent.children[i];
      if (!sib.frame || !isPlainIosBackdropContainer(sib) || sib.children.length > 0) break;
      const explicitlyTransparent =
        (sib.nodeAlpha !== undefined && sib.nodeAlpha < MIN_VISIBLE_BACKDROP_ALPHA) ||
        (sib.backgroundAlpha !== undefined && sib.backgroundAlpha < MIN_VISIBLE_BACKDROP_ALPHA);
      if (explicitlyTransparent) continue;
      const effectiveBgAlpha =
        sib.backgroundAlpha !== undefined
          ? sib.backgroundAlpha * (sib.nodeAlpha ?? 1)
          : undefined;
      const hasExplicitFill =
        (sib.isOpaque === true && (sib.nodeAlpha === undefined || sib.nodeAlpha >= MIN_VISIBLE_BACKDROP_ALPHA)) ||
        (effectiveBgAlpha !== undefined && effectiveBgAlpha >= MIN_VISIBLE_BACKDROP_ALPHA);
      if (hasExplicitFill) {
        const sRect = toBoxRect(sib.frame);
        if (isNativeBackdropCoverageRect(sRect, viewportObj, true)) {
          siblingRects.push(sRect);
        }
      } else if (
        parentIsDedicatedOverlayHost &&
        sib.backgroundAlpha === undefined &&
        sib.nodeAlpha === undefined
      ) {
        const sRect = toBoxRect(sib.frame);
        if (isNativeBackdropCoverageRect(sRect, viewportObj, false)) {
          siblingRects.push(sRect);
        }
      }
    }
    return {
      ...(siblingRects.length > 0 ? { backdropRects: siblingRects } : {}),
      ...(ancestorRects.length > 0 ? { ancestorBackdropRects: ancestorRects } : {}),
    };
  };

  const baseExtracted = extractIosSubtreeAtoms(roots, {
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
    skipOverlayRoots: overlayNodeSet,
  });

  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractIosSafeAreaFromRoots(roots, vw, vh),
  );
  const baseExtractTimeMs = round2(performance.now() - start);
  const overlayExtractions = overlays.map((ov) => {
    const ovStart = performance.now();
    const extracted = extractIosSubtreeAtoms([ov.node], {
      vw,
      vh,
      maxRowsPerList,
      maxAtoms,
      inOverlayLayer: true,
      skipOverlayRoots: overlayNodeSet,
      allowRootNode: ov.node,
    });
    return {
      ov,
      extracted,
      extractTimeMs: round2(performance.now() - ovStart),
    };
  });

  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    [baseExtracted.atoms, ...overlayExtractions.map((item) => item.extracted.atoms)],
    normalizedMeasurements?.elementBounds,
  );

  // Attribute JSON normalization pruning counts strictly to each owning layer (base vs each overlay).
  const directChildOverlaysByParent = new Map<NormalizedIosNode | null, NormalizedIosNode[]>();
  for (const ov of overlays) {
    const pKey = ov.parentOverlay ?? null;
    const list = directChildOverlaysByParent.get(pKey) ?? [];
    list.push(ov.node);
    directChildOverlaysByParent.set(pKey, list);
  }
  const topLevelOverlayPruned = (directChildOverlaysByParent.get(null) ?? []).reduce(
    (sum, node) => sum + (node.prunedDescendants ?? 0),
    0,
  );
  const baseParsePruned = Math.max(0, parsePrunedSubtrees - topLevelOverlayPruned);

  const transientChromeOcclusions = collectNativeTransientChromeOcclusions({
    baseAtoms: matchedLayerAtoms[0],
    overlays: overlays
      .filter((ov) => ov.surfaceRect !== undefined)
      .map((ov, idx) => ({
        kind: ov.kind,
        label: ov.label,
        selector: ov.node.name || ov.node.type || `overlay-${idx + 1}`,
        rect: ov.surfaceRect!,
        sameFrameVerified: true,
      })),
    viewport: { width: round2(vw), height: round2(vh) },
  });
  const basePageMeta =
    baseExtracted.separatorRects.length > 0 || transientChromeOcclusions.length > 0
      ? {
          ...(baseExtracted.separatorRects.length > 0
            ? { separatorRects: baseExtracted.separatorRects }
            : {}),
          ...(transientChromeOcclusions.length > 0 ? { transientChromeOcclusions } : {}),
        }
      : undefined;

  const results: IosLayerParseResult[] = [
    {
      viewport: { width: round2(vw), height: round2(vh) },
      ...(bundleId ? { bundleId } : {}),
      atoms: matchedLayerAtoms[0],
      ...(baseExtracted.typographySamples.length > 0 ? { typographySamples: baseExtracted.typographySamples } : {}),
      ...(baseExtracted.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(basePageMeta ? { pageMeta: basePageMeta } : {}),
      ...(layoutMargins && { layoutMargins }),
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: baseExtracted.domNodesVisited,
        prunedSubtrees: baseExtracted.prunedSubtrees + baseParsePruned,
        virtualItemsSampled: baseExtracted.virtualItemsSampled,
        samplingTruncated:
          baseExtracted.samplingTruncated ||
          baseParsePruned > 0 ||
          (parseTruncated && topLevelOverlayPruned === 0),
        extractTimeMs: baseExtractTimeMs,
      },
      layer: {
        id: 'layer-0',
        kind: 'base',
        label: pickLang(normalizeReportLang(options.lang), '主页面', 'Base Page'),
        index: 0,
      },
    },
  ];

  const overlayNodeToLayerIndex = new Map<NormalizedIosNode, number>();
  for (let i = 0; i < overlays.length; i++) {
    overlayNodeToLayerIndex.set(overlays[i].node, i + 1);
  }

  const occlusionNodes: NativeLayerOcclusionNode[] = [
    {
      parentLayerIndex: null,
      role: 'base',
      atoms: matchedLayerAtoms[0],
    },
  ];

  const parentNodeKeyMap = new Map<NormalizedIosNode, string>();
  const getParentKey = (parent: NormalizedIosNode | null): string | undefined => {
    if (!parent) return undefined;
    let key = parentNodeKeyMap.get(parent);
    if (!key) {
      key = `ios-p-${parentNodeKeyMap.size + 1}`;
      parentNodeKeyMap.set(parent, key);
    }
    return key;
  };

  for (let i = 0; i < overlayExtractions.length; i++) {
    const { ov, extracted: ovExtracted, extractTimeMs } = overlayExtractions[i];
    const layerIndex = i + 1;
    const childOvPruned = (directChildOverlaysByParent.get(ov.node) ?? []).reduce(
      (sum, node) => sum + (node.prunedDescendants ?? 0),
      0,
    );
    const ovParsePruned = Math.max(0, (ov.node.prunedDescendants ?? 0) - childOvPruned);
    results.push({
      viewport: { width: round2(vw), height: round2(vh) },
      ...(bundleId ? { bundleId } : {}),
      atoms: matchedLayerAtoms[layerIndex],
      ...(ovExtracted.typographySamples.length > 0 ? { typographySamples: ovExtracted.typographySamples } : {}),
      ...(ovExtracted.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(ovExtracted.separatorRects.length > 0 ? { pageMeta: { separatorRects: ovExtracted.separatorRects } } : {}),
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: ovExtracted.domNodesVisited,
        prunedSubtrees: ovExtracted.prunedSubtrees + ovParsePruned,
        virtualItemsSampled: ovExtracted.virtualItemsSampled,
        samplingTruncated: ovExtracted.samplingTruncated || ovParsePruned > 0,
        extractTimeMs,
      },
      layer: {
        id: `layer-${layerIndex}`,
        kind: ov.kind,
        label: ov.label,
        index: layerIndex,
        anchor: ov.surfaceRect ? { surfaceRect: ov.surfaceRect } : undefined,
      },
    });
    const { backdropRects, ancestorBackdropRects } = collectOverlayBackdropRects(ov);
    const parentKey = getParentKey(ov.parentNode);
    occlusionNodes.push({
      parentLayerIndex: ov.parentOverlay
        ? (overlayNodeToLayerIndex.get(ov.parentOverlay) ?? 0)
        : 0,
      role: 'embedded',
      surfaceRect: ov.surfaceRect,
      ...(backdropRects ? { backdropRects } : {}),
      ...(ancestorBackdropRects ? { ancestorBackdropRects } : {}),
      ...(parentKey !== undefined
        ? { siblingDrawOrder: { parentKey, childIndex: ov.childIndexInParent } }
        : {}),
      atoms: matchedLayerAtoms[layerIndex],
    });
  }

  return { layers: results, occlusionNodes };
}

/**
 * Splits an iOS Accessibility tree into isolated base + overlay layers.
 */
export function parseIosLayersFromTree(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosLayerParseResult[] {
  return parseIosLayersWithRelations(rawTree, options).layers;
}
