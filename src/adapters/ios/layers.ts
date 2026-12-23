import { round2 } from '../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import type { LayerKind } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import {
  applyNativeElementBoundsAcrossLayers,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
} from '../native-bounds-evidence.js';
import type { NativeLayerOcclusionNode } from '../native-layer-occlusions.js';
import { extractIosSubtreeAtoms } from './extract.js';
import { normalizeIosInput } from './json.js';
import {
  toBoxRect,
  validateOptionalPositive,
  type IosLayerParseResult,
  type IosParseOptions,
  type NormalizedIosNode,
} from './types.js';
import {
  detectIosOverlayKind,
  extractIosSafeAreaFromRoots,
  inferIosViewportFromBaseRoots,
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
  const start = performance.now();
  const optVw = validateOptionalPositive(
    'IosParseOptions.screenWidthPt',
    options.screenWidthPt,
    100,
    16_384,
  );
  const optVh = validateOptionalPositive(
    'IosParseOptions.screenHeightPt',
    options.screenHeightPt,
    100,
    16_384,
  );
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('IosParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ??
      20,
  );
  const maxAtoms = Math.floor(
    validateOptionalPositive('IosParseOptions.maxAtoms', options.maxAtoms, 1, 5000) ?? 1200,
  );
  const scaleFactor =
    validateOptionalPositive('IosParseOptions.scaleFactor', options.scaleFactor, 0.5, 10) ?? 3;
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    options.nativeMeasurements,
    scaleFactor,
  );

  const { roots, layoutMargins } = normalizeIosInput(rawTree, options.layoutMargins);
  const inferred = optVw && optVh ? { vw: optVw, vh: optVh } : inferIosViewportFromBaseRoots(roots);
  let vw = optVw ?? inferred.vw;
  let vh = optVh ?? inferred.vh;
  if (vw <= 0) vw = 393;
  if (vh <= 0) vh = 852;

  interface FoundOverlay {
    readonly node: NormalizedIosNode;
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly parentOverlay: NormalizedIosNode | null;
  }

  const overlays: FoundOverlay[] = [];
  const overlayNodeSet = new Set<NormalizedIosNode>();

  const isStructuralIosOverlayWrapper = (
    parent: NormalizedIosNode | null,
    child: NormalizedIosNode,
  ): boolean => {
    if (!parent || !parent.frame || !child.frame) return false;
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
      });
      currentEnclosing = node;
    }
    for (const c of node.children) {
      collectOverlays(c, currentEnclosing);
    }
  };

  for (const r of roots) {
    collectOverlays(r, null);
  }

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

  const results: IosLayerParseResult[] = [
    {
      viewport: { width: round2(vw), height: round2(vh) },
      atoms: matchedLayerAtoms[0],
      ...(layoutMargins && { layoutMargins }),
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

  for (let i = 0; i < overlayExtractions.length; i++) {
    const { ov, extracted: ovExtracted, extractTimeMs } = overlayExtractions[i];
    const layerIndex = i + 1;
    results.push({
      viewport: { width: round2(vw), height: round2(vh) },
      atoms: matchedLayerAtoms[layerIndex],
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
    occlusionNodes.push({
      parentLayerIndex: ov.parentOverlay
        ? (overlayNodeToLayerIndex.get(ov.parentOverlay) ?? 0)
        : 0,
      role: 'embedded',
      surfaceRect: ov.surfaceRect,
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
