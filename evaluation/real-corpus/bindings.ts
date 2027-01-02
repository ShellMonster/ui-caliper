import type { BoxRect, CoordUnit, VisualAtom } from '../../src/index.js';
import type {
  BoundAtomMap,
  LogicalRectSpec,
  SideTableTargetBinding,
  ViewExecutionSnapshot,
} from './types.js';

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

export function computeCoordTolerance(
  unit: CoordUnit,
  scaleFactor: number,
  explicitTolerance?: number,
): number {
  if (explicitTolerance !== undefined) return explicitTolerance;
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return round4(0.5 / safeScale + (unit === 'dp' ? 0.2 : 0.15));
}

export function atomKey(layerId: string, atomId: string): string {
  return `${layerId}\0${atomId}`;
}

function roleMatchesAtom(role: string, atom: VisualAtom): boolean {
  const r = role.toLowerCase();
  if (r === '*') return true;
  if (atom.subKind?.toLowerCase() === r) return true;
  if (atom.controlTag?.toLowerCase() === r) return true;
  if (atom.kind.toLowerCase() === r) return true;
  if (atom.tag.toLowerCase() === r) return true;
  if (atom.role?.toLowerCase() === r) return true;
  if (r === 'button' && (atom.subKind === 'pill' || atom.subKind === 'segmented')) return true;
  if (r === 'icon-button' && (atom.subKind === 'button' || atom.controlTag === 'icon-button')) return true;
  if (r === 'text' && (atom.kind === 'heading' || atom.subKind === 'label' || atom.subKind === 'heading')) {
    return true;
  }
  if (r === 'card' && (atom.kind === 'card' || atom.subKind === 'card')) return true;
  return false;
}

function rectMatchesSpec(rect: BoxRect, expected: LogicalRectSpec, tol: number): boolean {
  return (
    Math.abs(rect.left - expected.x) <= tol &&
    Math.abs(rect.top - expected.y) <= tol &&
    Math.abs(rect.width - expected.width) <= tol &&
    Math.abs(rect.height - expected.height) <= tol
  );
}

export function atomMatchesBinding(
  layerId: string,
  atom: VisualAtom,
  binding: SideTableTargetBinding,
  unit: CoordUnit,
  scaleFactor: number,
  rectOverrides?: ReadonlyMap<string, LogicalRectSpec>,
): boolean {
  if (binding.layerId !== undefined && binding.layerId !== layerId) return false;
  if (!roleMatchesAtom(binding.role, atom)) return false;

  if (binding.selectorPattern !== undefined) {
    if (
      atom.selector !== binding.selectorPattern &&
      !atom.selector.includes(binding.selectorPattern)
    ) {
      return false;
    }
  }

  if (binding.labelFingerprint !== undefined) {
    const fp = binding.labelFingerprint.toLowerCase();
    const hayLabel = (atom.label ?? '').toLowerCase();
    const hayText = (atom.text ?? '').toLowerCase();
    if (!hayLabel.includes(fp) && !hayText.includes(fp)) {
      return false;
    }
  }

  const expectedRect = rectOverrides?.get(binding.bindingId) ?? binding.expectedRect;
  const tol = computeCoordTolerance(unit, scaleFactor, binding.rectTolerance);
  return rectMatchesSpec(atom.rect, expectedRect, tol);
}

/**
 * Resolves side-table target bindings against extracted atoms across all analyzed layers
 * without relying on synthetic `data-testid` attributes.
 */
export function resolveSideTableBindings(params: {
  readonly bindings: readonly SideTableTargetBinding[];
  readonly requiredCapturedTargets: readonly string[];
  readonly views: readonly ViewExecutionSnapshot[];
  readonly rectOverrides?: ReadonlyMap<string, LogicalRectSpec>;
}): BoundAtomMap {
  const { bindings, requiredCapturedTargets, views, rectOverrides } = params;
  const byBindingId = new Map<string, Array<{ readonly layerId: string; readonly atom: VisualAtom }>>();
  const byAtomKey = new Map<string, string>();

  for (const b of bindings) {
    const hits: Array<{ readonly layerId: string; readonly atom: VisualAtom }> = [];
    for (const view of views) {
      for (const atom of view.atoms) {
        if (atomMatchesBinding(view.layerId, atom, b, view.unit, view.scaleFactor, rectOverrides)) {
          hits.push({ layerId: view.layerId, atom });
        }
      }
    }
    byBindingId.set(b.bindingId, hits);
    if (hits.length === 1) {
      const only = hits[0]!;
      const k = atomKey(only.layerId, only.atom.id);
      if (!byAtomKey.has(k)) {
        byAtomKey.set(k, b.bindingId);
      }
    }
  }

  const missingRequired: string[] = [];
  const duplicateRequired: string[] = [];
  for (const reqId of requiredCapturedTargets) {
    const hits = byBindingId.get(reqId) ?? [];
    if (hits.length === 0) missingRequired.push(reqId);
    else if (hits.length > 1) duplicateRequired.push(reqId);
  }

  return {
    byBindingId,
    byAtomKey,
    missingRequired,
    duplicateRequired,
  };
}

export function resolveFindingAtomBindingId(
  layerId: string,
  atom: VisualAtom,
  boundMap: BoundAtomMap,
  bindings: readonly SideTableTargetBinding[],
  unit: CoordUnit,
  scaleFactor: number,
  rectOverrides?: ReadonlyMap<string, LogicalRectSpec>,
): string | undefined {
  const direct = boundMap.byAtomKey.get(atomKey(layerId, atom.id));
  if (direct) return direct;

  const matches: string[] = [];
  for (const b of bindings) {
    if (atomMatchesBinding(layerId, atom, b, unit, scaleFactor, rectOverrides)) {
      matches.push(b.bindingId);
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}
