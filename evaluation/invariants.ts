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

/**
 * Pure mathematical invariant transform applied to an independent GroundTruthScene.
 * Updates both element geometry/order and ground-truth fault annotations without ever
 * inspecting engine output.
 */
export function applyInvariantTransform(
  scene: GroundTruthScene,
  invariant: InvariantKind,
  options: { readonly alternateScaleFactor?: number } = {},
): GroundTruthScene {
  if (invariant === 'base') {
    return scene;
  }

  const rng = createSeededRng(scene.seed, `${scene.scenarioId}:${scene.variant}:${invariant}`);

  if (invariant === 'translation') {
    // Compute safe translation bounds so all elements stay comfortably inside the viewport
    // (preserving >= 16 units margin from viewport edges so translation never introduces
    // spurious viewport-edge-flush or safe-area violations).
    let minY = Infinity;
    let maxBottom = -Infinity;
    for (const el of scene.elements) {
      if (el.rect.y < minY) minY = el.rect.y;
      if (el.rect.y + el.rect.height > maxBottom) maxBottom = el.rect.y + el.rect.height;
    }

    const safeTop = (scene.safeAreaInsets?.top ?? 0) + 16;
    const safeBottom = (scene.safeAreaInsets?.bottom ?? 0) + 16;
    const availDown = Math.floor(scene.viewport.height - safeBottom - maxBottom);
    const availUp = Math.floor(minY - safeTop);

    // Translate every element by (+dx, +dy) while expanding viewport.width by +2*dx
    // so horizontal viewport margin symmetry is mathematically preserved and no
    // spurious viewport-margin-asymmetry is introduced.
    const dx = rng.int(7, 19);
    const maxDyPos = Math.min(24, Math.max(0, availDown));
    const maxDyNeg = Math.min(24, Math.max(0, availUp));
    const dy = maxDyPos >= 8 ? rng.int(8, maxDyPos) : maxDyNeg >= 8 ? -rng.int(8, maxDyNeg) : 0;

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
    // Deterministically permute sibling order within each parent group (keeping parents
    // before children in the flat list while reversing/shuffling sibling order).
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
      invariant: 'mirror-x',
      elements: mirroredElements,
      expectedFaults: mirroredFaults,
    };
  }

  return scene;
}
