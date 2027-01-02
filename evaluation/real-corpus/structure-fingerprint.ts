import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MotherSampleManifest } from './types.js';

export interface StructuralFingerprint {
  readonly sampleId: string;
  readonly split: string;
  readonly platform: string;
  readonly nodeCount: number;
  readonly roleSeqKey: string;
  readonly roleBigrams: readonly string[];
  readonly normalizedRects: readonly string[];
  readonly normalizedSizes: readonly string[];
}

export interface StructuralSimilarityPair {
  readonly sampleA: string;
  readonly sampleB: string;
  readonly sameRoleSequence: boolean;
  readonly rectJaccard: number;
  readonly sizeJaccard: number;
  readonly roleBigramJaccard: number;
}

export interface StructuralCloneThresholds {
  readonly maxRectJaccard: number;
  readonly maxCombinedRoleBigramJaccard: number;
  readonly maxCombinedSizeJaccard: number;
}

export const DEFAULT_CLONE_THRESHOLDS: StructuralCloneThresholds = Object.freeze({
  maxRectJaccard: 0.5,
  maxCombinedRoleBigramJaccard: 0.85,
  maxCombinedSizeJaccard: 0.65,
});

interface RawRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function multisetJaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  for (const x of a) countA.set(x, (countA.get(x) ?? 0) + 1);
  for (const x of b) countB.set(x, (countB.get(x) ?? 0) + 1);
  let inter = 0;
  let union = 0;
  const keys = new Set<string>([...countA.keys(), ...countB.keys()]);
  for (const k of keys) {
    const va = countA.get(k) ?? 0;
    const vb = countB.get(k) ?? 0;
    inter += Math.min(va, vb);
    union += Math.max(va, vb);
  }
  return union === 0 ? 0 : inter / union;
}

function extractRolesAndRects(
  sample: MotherSampleManifest,
  rawText: string,
): { readonly roles: readonly string[]; readonly rects: readonly RawRect[] } {
  const roles: string[] = [];
  const rects: RawRect[] = [];

  if (sample.snapshotFormat === 'web-capture-json') {
    const parsed = JSON.parse(rawText) as {
      atoms: ReadonlyArray<{
        kind?: string;
        subKind?: string;
        tag?: string;
        rect?: { left: number; top: number; width: number; height: number };
      }>;
      layers?: ReadonlyArray<{
        atoms: ReadonlyArray<{
          kind?: string;
          subKind?: string;
          tag?: string;
          rect?: { left: number; top: number; width: number; height: number };
        }>;
      }>;
    };
    const layers = Array.isArray(parsed.layers) && parsed.layers.length > 0 ? parsed.layers : [parsed];
    for (const layer of layers) {
      for (const a of layer.atoms) {
        roles.push(`${a.kind ?? ''}:${a.subKind ?? ''}:${a.tag ?? ''}`);
        if (a.rect) {
          rects.push({ x: a.rect.left, y: a.rect.top, w: a.rect.width, h: a.rect.height });
        }
      }
    }
    return { roles, rects };
  }

  if (sample.snapshotFormat === 'android-xml') {
    const re = /<node\b([^>]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rawText)) !== null) {
      const attrs = m[1]!;
      const clsMatch = /\bclass="([^"]+)"/.exec(attrs);
      const shortCls = (clsMatch?.[1] ?? '').split('.').pop() ?? '';
      roles.push(shortCls);
      const bm = /\bbounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/.exec(attrs);
      if (bm) {
        const d = sample.scaleFactor;
        const l = Number(bm[1]) / d;
        const t = Number(bm[2]) / d;
        const r = Number(bm[3]) / d;
        const b = Number(bm[4]) / d;
        rects.push({ x: l, y: t, w: r - l, h: b - t });
      }
    }
    return { roles, rects };
  }

  if (sample.snapshotFormat === 'ios-wda-json') {
    interface IosNode {
      type?: string;
      frame?: { x: number; y: number; width: number; height: number };
      rect?: { x: number; y: number; width: number; height: number };
      children?: readonly IosNode[];
    }
    const visit = (n: IosNode) => {
      roles.push(n.type ?? '');
      const f = n.frame ?? n.rect;
      if (f) rects.push({ x: f.x, y: f.y, w: f.width, h: f.height });
      for (const c of n.children ?? []) visit(c);
    };
    visit((JSON.parse(rawText) as { value: IosNode }).value);
    return { roles, rects };
  }

  interface MacNode {
    role?: string;
    subrole?: string;
    roleCategory?: string;
    frameLocalPt?: { left: number; top: number; width: number; height: number };
    children?: readonly MacNode[];
  }
  const visitMac = (n: MacNode) => {
    roles.push(`${n.role ?? ''}:${n.subrole ?? ''}:${n.roleCategory ?? ''}`);
    const f = n.frameLocalPt;
    if (f) rects.push({ x: f.left, y: f.top, w: f.width, h: f.height });
    for (const c of n.children ?? []) visitMac(c);
  };
  visitMac((JSON.parse(rawText) as { root: MacNode }).root);
  return { roles, rects };
}

/**
 * Extracts a text-free structural & translation/density-normalized geometric fingerprint
 * so renamed or rescaled clones are caught regardless of label edits.
 */
export function computeStructuralFingerprint(
  sample: MotherSampleManifest,
  fixtureRoot: string,
  splitLabel: string,
  snapshotOverride?: string,
): StructuralFingerprint {
  const rawText = snapshotOverride ?? readFileSync(resolve(fixtureRoot, sample.snapshotPath), 'utf8');
  const { roles, rects } = extractRolesAndRects(sample, rawText);

  const nonRootRects = rects.length > 1 ? rects.slice(1) : rects;
  const minX = nonRootRects.length > 0 ? Math.min(...nonRootRects.map((r) => r.x)) : 0;
  const minY = nonRootRects.length > 0 ? Math.min(...nonRootRects.map((r) => r.y)) : 0;

  const normalizedRects = nonRootRects.map(
    (r) =>
      `${Math.round((r.x - minX) / 2)},${Math.round((r.y - minY) / 2)},${Math.round(r.w / 2)},${Math.round(r.h / 2)}`,
  );
  const normalizedSizes = nonRootRects.map(
    (r) => `${Math.round(r.w / 2)}x${Math.round(r.h / 2)}`,
  );

  const roleBigrams: string[] = [];
  for (let i = 0; i < roles.length - 1; i++) {
    roleBigrams.push(`${roles[i]}>${roles[i + 1]}`);
  }

  return {
    sampleId: sample.sampleId,
    split: splitLabel,
    platform: sample.platform,
    nodeCount: roles.length,
    roleSeqKey: roles.join('|'),
    roleBigrams,
    normalizedRects,
    normalizedSizes,
  };
}

export function compareStructuralFingerprints(
  a: StructuralFingerprint,
  b: StructuralFingerprint,
): StructuralSimilarityPair {
  return {
    sampleA: `${a.split}:${a.sampleId}`,
    sampleB: `${b.split}:${b.sampleId}`,
    sameRoleSequence: a.roleSeqKey === b.roleSeqKey,
    rectJaccard: multisetJaccard(a.normalizedRects, b.normalizedRects),
    sizeJaccard: multisetJaccard(a.normalizedSizes, b.normalizedSizes),
    roleBigramJaccard: multisetJaccard(a.roleBigrams, b.roleBigrams),
  };
}

export function isStructuralClonePair(
  pair: StructuralSimilarityPair,
  thresholds: StructuralCloneThresholds = DEFAULT_CLONE_THRESHOLDS,
): boolean {
  if (pair.sameRoleSequence) return true;
  if (pair.rectJaccard >= thresholds.maxRectJaccard) return true;
  if (
    pair.roleBigramJaccard >= thresholds.maxCombinedRoleBigramJaccard &&
    pair.sizeJaccard >= thresholds.maxCombinedSizeJaccard
  ) {
    return true;
  }
  return false;
}
