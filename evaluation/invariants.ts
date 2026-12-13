import type { FindingRule } from '../src/index.js';
import { createSeededRng } from './prng.js';
import type {
  FaultDirection,
  GroundTruthElement,
  GroundTruthFault,
  GroundTruthScene,
  InvariantKind,
} from './types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function mirrorRule(rule: FindingRule): FindingRule {
  if (rule === 'x-rail-left-drift') return 'x-rail-right-drift';
  if (rule === 'x-rail-right-drift') return 'x-rail-left-drift';
  return rule;
}

function mirrorDirection(direction: FaultDirection): FaultDirection {
  if (direction === 'left') return 'right';
  if (direction === 'right') return 'left';
  return direction;
}

function computeSharedTranslationOffset(
  scenes: readonly GroundTruthScene[],
): { readonly dx: number; readonly dy: number } {
  const ref = scenes[0]!;
  // Never mix `scene.variant` into the PRNG key so clean/fault pairs share identical parameters.
  const rng = createSeededRng(ref.seed, `${ref.scenarioId}:translation`);

  let minY = Infinity;
  let maxBottom = -Infinity;
  let safeTop = 16;
  let safeBottom = 16;
  let minViewportHeight = Infinity;

  for (const scene of scenes) {
    if (scene.viewport.height < minViewportHeight) {
      minViewportHeight = scene.viewport.height;
    }
    safeTop = Math.max(safeTop, (scene.safeAreaInsets?.top ?? 0) + 16);
    safeBottom = Math.max(safeBottom, (scene.safeAreaInsets?.bottom ?? 0) + 16);
    for (const el of scene.elements) {
      if (el.rect.y < minY) minY = el.rect.y;
      if (el.rect.y + el.rect.height > maxBottom) maxBottom = el.rect.y + el.rect.height;
    }
  }

  const availDown = Math.floor(minViewportHeight - safeBottom - maxBottom);
  const availUp = Math.floor(minY - safeTop);

  const dx = rng.int(7, 19);
  const maxDyPos = Math.min(24, Math.max(0, availDown));
  const maxDyNeg = Math.min(24, Math.max(0, availUp));
  const dy = maxDyPos >= 8 ? rng.int(8, maxDyPos) : maxDyNeg >= 8 ? -rng.int(8, maxDyNeg) : 0;

  return { dx, dy };
}

export interface InvariantTransformOptions {
  readonly alternateScaleFactor?: number;
  readonly sharedTranslation?: { readonly dx: number; readonly dy: number };
}

/**
 * Pure mathematical invariant transform applied to an independent GroundTruthScene.
 * Random parameters depend ONLY on `(seed, scenarioId, invariant)` — never on `variant` —
 * so paired clean/fault scenes receive identical translation, viewport, ordering, and scale.
 */
export function applyInvariantTransform(
  scene: GroundTruthScene,
  invariant: InvariantKind,
  options: InvariantTransformOptions = {},
): GroundTruthScene {
  if (invariant === 'base') {
    return scene;
  }

  if (invariant === 'translation') {
    const { dx, dy } = options.sharedTranslation ?? computeSharedTranslationOffset([scene]);

    return {
      ...scene,
      sceneId: `${scene.sceneId}__inv_translation`,
      invariant: 'translation',
      viewport: {
        width: scene.viewport.width + dx * 2,
        height: scene.viewport.height,
      },
      elements: scene.elements.map((el) => ({
        ...el,
        rect: {
          x: round2(el.rect.x + dx),
          y: round2(el.rect.y + dy),
          width: el.rect.width,
          height: el.rect.height,
        },
      })),
    };
  }

  if (invariant === 'enumeration-order') {
    // Variant-independent PRNG key guarantees identical sibling permutation for clean and fault pairs.
    const rng = createSeededRng(scene.seed, `${scene.scenarioId}:enumeration-order`);

    const byParent = new Map<string, GroundTruthElement[]>();
    const roots: GroundTruthElement[] = [];
    for (const el of scene.elements) {
      if (!el.parentId) {
        roots.push(el);
      } else {
        const list = byParent.get(el.parentId) ?? [];
        list.push(el);
        byParent.set(el.parentId, list);
      }
    }

    const shuffleNonTrivial = <T>(items: readonly T[]): T[] => {
      if (items.length <= 1) return [...items];
      if (items.length === 2) return [items[1]!, items[0]!];
      const shuffled = rng.shuffle(items);
      const same = shuffled.every((item, idx) => item === items[idx]);
      return same ? [...items].reverse() : shuffled;
    };

    const reordered: GroundTruthElement[] = [];
    const visit = (nodes: readonly GroundTruthElement[]) => {
      for (const node of shuffleNonTrivial(nodes)) {
        reordered.push(node);
        const children = byParent.get(node.id);
        if (children && children.length > 0) {
          visit(children);
        }
      }
    };
    visit(roots);

    return {
      ...scene,
      sceneId: `${scene.sceneId}__inv_enumeration_order`,
      invariant: 'enumeration-order',
      elements: reordered,
    };
  }

  if (invariant === 'density-scale') {
    const nextScale = options.alternateScaleFactor ?? (scene.scaleFactor === 2 ? 3 : 2);
    return {
      ...scene,
      sceneId: `${scene.sceneId}__inv_density_${nextScale}x`,
      invariant: 'density-scale',
      scaleFactor: nextScale,
    };
  }

  if (invariant === 'mirror-x') {
    const vw = scene.viewport.width;
    const mirroredElements: GroundTruthElement[] = scene.elements.map((el) => ({
      ...el,
      rect: {
        x: round2(vw - (el.rect.x + el.rect.width)),
        y: el.rect.y,
        width: el.rect.width,
        height: el.rect.height,
      },
    }));

    const mirroredFaults: GroundTruthFault[] = scene.expectedFaults.map((f) => {
      const negateSignedHorizontal =
        f.rule === 'x-rail-left-drift' ||
        f.rule === 'x-rail-right-drift' ||
        f.rule === 'card-padding-asymmetry';
      return {
        ...f,
        rule: mirrorRule(f.rule),
        direction: mirrorDirection(f.direction),
        expectedDeltaPx: negateSignedHorizontal ? -f.expectedDeltaPx : f.expectedDeltaPx,
      };
    });

    return {
      ...scene,
      sceneId: `${scene.sceneId}__inv_mirror_x`,
      targetRule: mirrorRule(scene.targetRule),
      invariant: 'mirror-x',
      elements: mirroredElements,
      expectedFaults: mirroredFaults,
    };
  }

  return scene;
}

/**
 * Transform a paired `(clean, fault)` scene together so both share identical invariant parameters
 * (same translation `(dx, dy)` and viewport bounds, same sibling permutation, same scale factor).
 */
export function applyInvariantTransformPair(
  pair: { readonly clean: GroundTruthScene; readonly fault: GroundTruthScene },
  invariant: InvariantKind,
  options: { readonly alternateScaleFactor?: number } = {},
): { readonly clean: GroundTruthScene; readonly fault: GroundTruthScene } {
  if (invariant === 'base') {
    return pair;
  }
  const sharedTranslation =
    invariant === 'translation'
      ? computeSharedTranslationOffset([pair.clean, pair.fault])
      : undefined;
  const transformOptions: InvariantTransformOptions = {
    alternateScaleFactor: options.alternateScaleFactor,
    sharedTranslation,
  };
  return {
    clean: applyInvariantTransform(pair.clean, invariant, transformOptions),
    fault: applyInvariantTransform(pair.fault, invariant, transformOptions),
  };
}
