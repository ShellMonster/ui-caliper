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
import { ownStringAttr, parseNativeAlpha, parseNativeColorAlpha } from '../native-typography.js';
import { extractAndroidSubtreeAtoms, prepareAndroidParseContext } from './extract.js';
import { isSystemNoiseNode, parseBounds, toDpBoxRect } from './geometry.js';
import {
  type AndroidLayerParseResult,
  type AndroidParseOptions,
  type AndroidXmlNode,
} from './types.js';
import {
  detectAndroidOverlayKind,
  extractAndroidSafeAreaFromRoots,
  inferWindowOverlayKind,
} from './window.js';

export interface AndroidParsedLayersBundle {
  readonly layers: AndroidLayerParseResult[];
  readonly occlusionNodes: readonly NativeLayerOcclusionNode[];
}

export function parseAndroidLayersWithRelations(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidParsedLayersBundle {
  const {
    start,
    density,
    maxRowsPerList,
    maxAtoms,
    normalizedMeasurements,
    rawRoots,
    roots,
    mainRoot,
    packageName,
    screenW,
    screenH,
    vw,
    vh,
  } = prepareAndroidParseContext(xml, options, true);

  interface FoundOverlay {
    readonly node: AndroidXmlNode;
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly parentOverlay: AndroidXmlNode | null;
    readonly parentNode: AndroidXmlNode | null;
    readonly childIndexInParent: number;
    readonly role: 'embedded' | 'window' | 'peer-window';
  }

  const baseRoots: AndroidXmlNode[] = [];
  const overlays: FoundOverlay[] = [];
  const overlayNodeSet = new Set<AndroidXmlNode>();

  const isStructuralPopupBody = (parent: AndroidXmlNode | null, child: AndroidXmlNode): boolean => {
    if (!parent) return false;
    const parentCls = parent.attrs.class ?? '';
    const childCls = child.attrs.class ?? '';
    if (
      !/(PopupWindow|PopupDecorView|PopupBackgroundView|ListPopupWindow)/i.test(parentCls) ||
      !/(DropDownListView|PopupBackgroundView|MenuDropDownListView)/i.test(childCls)
    ) {
      return false;
    }
    const pb = parseBounds(parent.attrs.bounds);
    const cb = parseBounds(child.attrs.bounds);
    if (!pb || !cb) return false;
    return (
      Math.abs(pb.left - cb.left) <= 24 &&
      Math.abs(pb.top - cb.top) <= 24 &&
      Math.abs(pb.right - cb.right) <= 24 &&
      Math.abs(pb.bottom - cb.bottom) <= 24
    );
  };

  const isDialogTitleInsideDialog = (
    parent: AndroidXmlNode | null,
    child: AndroidXmlNode,
  ): boolean => {
    if (!parent || detectAndroidOverlayKind(parent)?.kind !== 'dialog') return false;
    const fullCls = child.attrs.class ?? '';
    const resId = child.attrs['resource-id'] ?? '';
    const isTitleMarker = /(DialogTitle)/i.test(fullCls) || /(alertTitle)/i.test(resId);
    const isOwnDialogContainer =
      /(AlertDialog)/i.test(fullCls) || /(parentPanel|dialog_container)/i.test(resId);
    return isTitleMarker && !isOwnDialogContainer;
  };

  const collectEmbeddedOverlays = (
    node: AndroidXmlNode,
    enclosingOverlay: AndroidXmlNode | null,
    parentNode: AndroidXmlNode | null,
    childIndexInParent: number,
    inSecondaryWindow = false,
    enclosingHasWindowRole = false,
  ) => {
    if (node.attrs['visible-to-user'] === 'false' || isSystemNoiseNode(node.attrs)) return;
    let currentEnclosing = enclosingOverlay;
    let currentHasWindowRole = enclosingHasWindowRole;
    const detected = detectAndroidOverlayKind(node);
    if (
      detected &&
      !overlayNodeSet.has(node) &&
      !isStructuralPopupBody(enclosingOverlay, node) &&
      !isDialogTitleInsideDialog(enclosingOverlay, node)
    ) {
      const b = parseBounds(node.attrs.bounds);
      const role: 'embedded' | 'window' =
        inSecondaryWindow && !enclosingHasWindowRole ? 'window' : 'embedded';
      overlayNodeSet.add(node);
      overlays.push({
        node,
        kind: detected.kind,
        label: detected.label,
        surfaceRect: b ? toDpBoxRect(b, density) : undefined,
        parentOverlay: enclosingOverlay,
        parentNode,
        childIndexInParent,
        role,
      });
      currentEnclosing = node;
      if (role === 'window') currentHasWindowRole = true;
    }
    for (let i = 0; i < node.children.length; i++) {
      collectEmbeddedOverlays(
        node.children[i],
        currentEnclosing,
        node,
        i,
        inSecondaryWindow,
        currentHasWindowRole,
      );
    }
  };

  if (roots.length > 0) {
    if (mainRoot) {
      baseRoots.push(mainRoot);
      collectEmbeddedOverlays(mainRoot, null, null, 0);
    }
    for (let ri = 0; ri < roots.length; ri++) {
      const r = roots[ri];
      if (r === mainRoot) continue;
      const b = parseBounds(r.attrs.bounds);
      const directOverlay = detectAndroidOverlayKind(r);
      const info = directOverlay ?? inferWindowOverlayKind(r);
      const rootRole: 'window' | 'peer-window' = directOverlay ? 'window' : 'peer-window';
      overlayNodeSet.add(r);
      overlays.push({
        node: r,
        kind: info.kind,
        label: info.label,
        surfaceRect: b ? toDpBoxRect(b, density) : undefined,
        parentOverlay: null,
        parentNode: null,
        childIndexInParent: ri,
        role: rootRole,
      });
      for (let i = 0; i < r.children.length; i++) {
        collectEmbeddedOverlays(r.children[i], r, r, i, true, directOverlay !== null);
      }
    }
  }

  const readAndroidBgAlpha = (node: AndroidXmlNode): number | undefined => {
    const rawBg =
      ownStringAttr(node.attrs, 'background-color') ?? ownStringAttr(node.attrs, 'backgroundColor');
    return parseNativeColorAlpha(rawBg, 'argb');
  };

  const readAndroidNodeAlpha = (node: AndroidXmlNode): number | undefined => {
    const raw = ownStringAttr(node.attrs, 'alpha');
    return raw !== undefined ? parseNativeAlpha(raw) : undefined;
  };

  const isPlainAndroidBackdropNode = (node: AndroidXmlNode): boolean => {
    if (node.attrs['visible-to-user'] === 'false' || overlayNodeSet.has(node)) return false;
    if (isSystemNoiseNode(node.attrs)) return false;
    if (node.attrs.text?.trim()) return false;
    const cls = node.attrs.class ?? '';
    return /(^|\.)(View|FrameLayout|ViewGroup|CoordinatorLayout)$/i.test(cls);
  };

  const parentDedicatedHostCache = new Map<AndroidXmlNode, boolean>();
  const isDedicatedAndroidOverlayHost = (parent: AndroidXmlNode): boolean => {
    const cached = parentDedicatedHostCache.get(parent);
    if (cached !== undefined) return cached;
    const result = parent.children.every(
      (child) =>
        overlayNodeSet.has(child) ||
        (isPlainAndroidBackdropNode(child) && child.children.length === 0),
    );
    parentDedicatedHostCache.set(parent, result);
    return result;
  };

  const collectAndroidOverlayBackdropRects = (
    ov: FoundOverlay,
  ): {
    readonly backdropRects?: BoxRect[];
    readonly ancestorBackdropRects?: BoxRect[];
  } => {
    // Only modal layer kinds (sheet/dialog/drawer) may claim backdrop/scrim rects.
    if (!isModalBackdropLayerKind(ov.kind)) return {};
    const parent = ov.parentNode;
    if (!parent) return {};
    const viewportObj = { width: vw, height: vh };
    const parentIsDedicatedOverlayHost = isDedicatedAndroidOverlayHost(parent);
    const ancestorRects: BoxRect[] = [];
    const siblingRects: BoxRect[] = [];

    // Dedicated host container background paints behind all children of that host, so it
    // only occludes ancestor layers (never peer modals sharing the same host).
    const parentBgAlpha = readAndroidBgAlpha(parent);
    const parentNodeAlpha = readAndroidNodeAlpha(parent);
    const parentEffectiveAlpha =
      parentBgAlpha !== undefined ? parentBgAlpha * (parentNodeAlpha ?? 1) : undefined;
    if (
      parentIsDedicatedOverlayHost &&
      parentEffectiveAlpha !== undefined &&
      parentEffectiveAlpha >= MIN_VISIBLE_BACKDROP_ALPHA
    ) {
      const pb = parseBounds(parent.attrs.bounds);
      if (pb) {
        const pRect = toDpBoxRect(pb, density);
        if (isNativeBackdropCoverageRect(pRect, viewportObj, true)) {
          ancestorRects.push(pRect);
        }
      }
    }

    // Walk strictly backward from the modal's immediate predecessor, stopping at the first
    // non-backdrop sibling (content, control, or earlier overlay). Guarantees O(1) amortized
    // work per modal and prevents claiming page backgrounds behind base content.
    for (let i = ov.childIndexInParent - 1; i >= 0; i--) {
      const sib = parent.children[i];
      if (!isPlainAndroidBackdropNode(sib) || sib.children.length > 0) break;
      const sb = parseBounds(sib.attrs.bounds);
      if (!sb) break;
      const sibBgAlpha = readAndroidBgAlpha(sib);
      const sibNodeAlpha = readAndroidNodeAlpha(sib);
      const explicitlyTransparent =
        (sibNodeAlpha !== undefined && sibNodeAlpha < MIN_VISIBLE_BACKDROP_ALPHA) ||
        (sibBgAlpha !== undefined && sibBgAlpha < MIN_VISIBLE_BACKDROP_ALPHA);
      if (explicitlyTransparent) continue;
      const sRect = toDpBoxRect(sb, density);
      const effectiveAlpha =
        sibBgAlpha !== undefined ? sibBgAlpha * (sibNodeAlpha ?? 1) : undefined;
      const hasExplicitFill =
        effectiveAlpha !== undefined && effectiveAlpha >= MIN_VISIBLE_BACKDROP_ALPHA;
      if (hasExplicitFill) {
        if (isNativeBackdropCoverageRect(sRect, viewportObj, true)) {
          siblingRects.push(sRect);
        }
      } else if (
        parentIsDedicatedOverlayHost &&
        sibBgAlpha === undefined &&
        sibNodeAlpha === undefined
      ) {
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

  const baseExtracted = extractAndroidSubtreeAtoms(baseRoots, {
    density,
    screenW,
    screenH,
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
    skipOverlayRoots: overlayNodeSet,
  });

  const screenSizePx = { width: screenW, height: screenH };
  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractAndroidSafeAreaFromRoots(rawRoots, screenW, screenH, density),
  );
  const baseExtractTimeMs = round2(performance.now() - start);
  const overlayExtractions = overlays.map((ov) => {
    const ovStart = performance.now();
    const extracted = extractAndroidSubtreeAtoms([ov.node], {
      density,
      screenW,
      screenH,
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

  const transientChromeOcclusions = collectNativeTransientChromeOcclusions({
    baseAtoms: matchedLayerAtoms[0],
    overlays: overlays
      .filter((ov) => ov.surfaceRect !== undefined)
      .map((ov, idx) => ({
        kind: ov.kind,
        label: ov.label,
        selector: ov.node.attrs['resource-id'] || ov.node.attrs.class || `overlay-${idx + 1}`,
        rect: ov.surfaceRect!,
        sameFrameVerified: ov.role !== 'peer-window',
      })),
    viewport: { width: vw, height: vh },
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

  const results: AndroidLayerParseResult[] = [
    {
      viewport: { width: vw, height: vh },
      screenSizePx,
      density,
      ...(packageName ? { packageName } : {}),
      atoms: matchedLayerAtoms[0],
      ...(baseExtracted.unlabeledIconTargets.length > 0 ? { unlabeledIconTargets: baseExtracted.unlabeledIconTargets } : {}),
      ...(baseExtracted.unlabeledIconTargetsTruncated > 0 ? { unlabeledIconTargetsTruncated: baseExtracted.unlabeledIconTargetsTruncated } : {}),
      ...(baseExtracted.typographySamples.length > 0 ? { typographySamples: baseExtracted.typographySamples } : {}),
      ...(baseExtracted.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(basePageMeta ? { pageMeta: basePageMeta } : {}),
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: baseExtracted.domNodesVisited,
        prunedSubtrees: baseExtracted.prunedSubtrees,
        virtualItemsSampled: baseExtracted.virtualItemsSampled,
        samplingTruncated: baseExtracted.samplingTruncated,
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

  const overlayNodeToLayerIndex = new Map<AndroidXmlNode, number>();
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

  const parentNodeKeyMap = new Map<AndroidXmlNode, string>();
  const getParentKey = (parent: AndroidXmlNode | null): string | undefined => {
    if (!parent) return undefined;
    let key = parentNodeKeyMap.get(parent);
    if (!key) {
      key = `and-p-${parentNodeKeyMap.size + 1}`;
      parentNodeKeyMap.set(parent, key);
    }
    return key;
  };

  for (let i = 0; i < overlayExtractions.length; i++) {
    const { ov, extracted: ovExtracted, extractTimeMs } = overlayExtractions[i];
    const layerIndex = i + 1;
    results.push({
      viewport: { width: vw, height: vh },
      screenSizePx,
      density,
      ...(packageName ? { packageName } : {}),
      atoms: matchedLayerAtoms[layerIndex],
      ...(ovExtracted.unlabeledIconTargets.length > 0 ? { unlabeledIconTargets: ovExtracted.unlabeledIconTargets } : {}),
      ...(ovExtracted.unlabeledIconTargetsTruncated > 0 ? { unlabeledIconTargetsTruncated: ovExtracted.unlabeledIconTargetsTruncated } : {}),
      ...(ovExtracted.typographySamples.length > 0 ? { typographySamples: ovExtracted.typographySamples } : {}),
      ...(ovExtracted.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(ovExtracted.separatorRects.length > 0 ? { pageMeta: { separatorRects: ovExtracted.separatorRects } } : {}),
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: ovExtracted.domNodesVisited,
        prunedSubtrees: ovExtracted.prunedSubtrees,
        virtualItemsSampled: ovExtracted.virtualItemsSampled,
        samplingTruncated: ovExtracted.samplingTruncated,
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
    const { backdropRects, ancestorBackdropRects } = collectAndroidOverlayBackdropRects(ov);
    const parentKey = getParentKey(ov.parentNode);
    occlusionNodes.push({
      parentLayerIndex:
        ov.parentOverlay !== null
          ? (overlayNodeToLayerIndex.get(ov.parentOverlay) ?? 0)
          : ov.role === 'window' || ov.role === 'peer-window'
            ? null
            : 0,
      role: ov.role,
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
 * Splits an Android `uiautomator dump` XML into isolated base + overlay layers.
 */
export function parseAndroidLayersFromXml(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidLayerParseResult[] {
  return parseAndroidLayersWithRelations(xml, options).layers;
}
