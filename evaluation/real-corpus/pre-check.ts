import { runPixelPreCheck } from './pixel-check.js';
import type { LogicalRectSpec, PreCheckResult, PreCheckSpec, SnapshotFormat } from './types.js';

export interface OfflineSnapshotPayload {
  readonly format: SnapshotFormat;
  readonly text: string;
  readonly screenshotPng?: Buffer;
}

export interface MutableBoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  midX: number;
  midY: number;
}

export interface GenericIosNode {
  name?: string;
  label?: string;
  type?: string;
  frame?: { x: number; y: number; width: number; height: number };
  rect?: { x: number; y: number; width: number; height: number };
  typography?: { fontSize?: number; lineHeight?: number; lineCount?: number };
  children?: GenericIosNode[];
}

export interface GenericMacNode {
  id: string;
  identifier?: string;
  frameLocalPt: MutableBoxRect;
  clippedLocalPt: MutableBoxRect;
  frameGlobalPt: MutableBoxRect;
  typography?: { fontSize?: number; lineHeight?: number; lineCount?: number };
  children?: GenericMacNode[];
}

export interface GenericWebDoc {
  atoms: Array<{
    id: string;
    selector: string;
    rect: MutableBoxRect;
    contentBounds?: { left: number; top: number; right: number; bottom: number };
    fontSizePx?: number;
    lineHeightPx?: number;
    wrappedLineCount?: number;
    [k: string]: unknown;
  }>;
  layers?: Array<{
    atoms: GenericWebDoc['atoms'];
    [k: string]: unknown;
  }>;
  typographySamples?: Array<{
    sampleId: string;
    atomId?: string;
    fontSize: number;
    lineHeight?: number;
    rect: MutableBoxRect;
    [k: string]: unknown;
  }>;
  pageMeta?: {
    tableColumnDrifts?: Array<{
      tableSelector: string;
      tableLabel: string;
      columnIndex: number;
      headerLabel: string;
      headerRect: MutableBoxRect;
      cellRect: MutableBoxRect;
      leftDeltaPx: number;
      rightDeltaPx: number;
    }>;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function toLogical(r: MutableBoxRect): LogicalRectSpec {
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

export function readAndroidBoundsAttr(tag: string, density: number): LogicalRectSpec | null {
  const m = /\bbounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/.exec(tag);
  if (!m) return null;
  const l = Number(m[1]) / density;
  const t = Number(m[2]) / density;
  const r = Number(m[3]) / density;
  const b = Number(m[4]) / density;
  return { x: round2(l), y: round2(t), width: round2(r - l), height: round2(b - t) };
}

export function findAndroidTagsByRef(
  xml: string,
  nodeRef: string,
): Array<{ start: number; end: number; tag: string }> {
  const out: Array<{ start: number; end: number; tag: string }> = [];
  const re = new RegExp(`<node\\b[^>]*\\bresource-id="${escapeRegex(nodeRef)}"[^>]*>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push({ start: m.index, end: m.index + m[0].length, tag: m[0] });
  }
  return out;
}

export function findIosNodesByRef(root: GenericIosNode, nodeRef: string): GenericIosNode[] {
  const hits: GenericIosNode[] = [];
  const visit = (n: GenericIosNode) => {
    if (n.name === nodeRef || n.label === nodeRef) hits.push(n);
    if (Array.isArray(n.children)) for (const c of n.children) visit(c);
  };
  visit(root);
  return hits;
}

export function findMacNodesByRef(root: GenericMacNode, nodeRef: string): GenericMacNode[] {
  const hits: GenericMacNode[] = [];
  const visit = (n: GenericMacNode) => {
    if (n.id === nodeRef || n.identifier === nodeRef) hits.push(n);
    if (Array.isArray(n.children)) for (const c of n.children) visit(c);
  };
  visit(root);
  return hits;
}

export function allWebAtoms(doc: GenericWebDoc): GenericWebDoc['atoms'] {
  const list = [...doc.atoms];
  if (Array.isArray(doc.layers)) {
    for (const layer of doc.layers) list.push(...layer.atoms);
  }
  return list;
}

function readNodeSnapshotInfo(
  payload: OfflineSnapshotPayload,
  nodeRef: string,
  scaleFactor: number,
  sampleId?: string,
): {
  readonly count: number;
  readonly rect?: LogicalRectSpec;
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly wrappedLineCount?: number;
} {
  if (payload.format === 'web-capture-json') {
    const doc = JSON.parse(payload.text) as GenericWebDoc;
    const atoms = allWebAtoms(doc).filter((a) => a.id === nodeRef || a.selector === nodeRef);
    const sample = sampleId
      ? doc.typographySamples?.find((s) => s.sampleId === sampleId)
      : doc.typographySamples?.find((s) => s.atomId === nodeRef);
    const first = atoms[0];
    return {
      count: atoms.length > 0 ? atoms.length : sample ? 1 : 0,
      rect: first ? toLogical(first.rect) : sample ? toLogical(sample.rect) : undefined,
      fontSize: sample?.fontSize ?? first?.fontSizePx,
      lineHeight: sample?.lineHeight ?? first?.lineHeightPx,
      wrappedLineCount: first?.wrappedLineCount,
    };
  }
  if (payload.format === 'android-xml') {
    const tags = findAndroidTagsByRef(payload.text, nodeRef);
    const first = tags[0]?.tag;
    const fsMatch = first ? /\bfont-size="([^"]+)"/.exec(first) : null;
    const lhMatch = first ? /\bline-height="([^"]+)"/.exec(first) : null;
    return {
      count: tags.length,
      rect: first ? (readAndroidBoundsAttr(first, scaleFactor) ?? undefined) : undefined,
      fontSize: fsMatch ? Number(fsMatch[1]) : undefined,
      lineHeight: lhMatch ? Number(lhMatch[1]) : undefined,
    };
  }
  if (payload.format === 'ios-wda-json') {
    const doc = JSON.parse(payload.text) as { value: GenericIosNode };
    const hits = findIosNodesByRef(doc.value, nodeRef);
    const f = hits[0]?.frame ?? hits[0]?.rect;
    return {
      count: hits.length,
      rect: f ? { x: f.x, y: f.y, width: f.width, height: f.height } : undefined,
      fontSize: hits[0]?.typography?.fontSize,
      lineHeight: hits[0]?.typography?.lineHeight,
    };
  }
  const doc = JSON.parse(payload.text) as { root: GenericMacNode };
  const hits = findMacNodesByRef(doc.root, nodeRef);
  return {
    count: hits.length,
    rect: hits[0] ? toLogical(hits[0].frameLocalPt) : undefined,
    fontSize: hits[0]?.typography?.fontSize,
    lineHeight: hits[0]?.typography?.lineHeight,
  };
}

/**
 * Independent Pre-Check executed BEFORE invoking `ui-caliper` on state `B`.
 */
export function runInjectionPreChecks(
  payloadB: OfflineSnapshotPayload,
  preChecks: readonly PreCheckSpec[],
  scaleFactor: number,
): PreCheckResult {
  const results: Array<{ readonly kind: PreCheckSpec['kind']; readonly ok: boolean; readonly detail: string }> = [];

  for (const check of preChecks) {
    if (check.kind === 'unique-target-shift') {
      const info = readNodeSnapshotInfo(payloadB, check.nodeRef, scaleFactor);
      const tol = check.tolerance ?? 0.5 / scaleFactor + 0.1;
      const ok =
        info.count === 1 &&
        info.rect !== undefined &&
        Math.abs(info.rect.x - check.expectedRect.x) <= tol &&
        Math.abs(info.rect.y - check.expectedRect.y) <= tol &&
        Math.abs(info.rect.width - check.expectedRect.width) <= tol &&
        Math.abs(info.rect.height - check.expectedRect.height) <= tol;
      results.push({
        kind: check.kind,
        ok,
        detail: `nodeRef=${check.nodeRef} count=${info.count} rect=${JSON.stringify(info.rect)} expected=${JSON.stringify(check.expectedRect)}`,
      });
    } else if (check.kind === 'visible-gap-eq') {
      const a = readNodeSnapshotInfo(payloadB, check.nodeRefA, scaleFactor);
      const b = readNodeSnapshotInfo(payloadB, check.nodeRefB, scaleFactor);
      const tol = check.tolerance ?? 1.0 / scaleFactor + 0.1;
      if (a.count !== 1 || b.count !== 1 || !a.rect || !b.rect) {
        results.push({
          kind: check.kind,
          ok: false,
          detail: `Gap endpoints not uniquely resolved: A(${check.nodeRefA})=${a.count}, B(${check.nodeRefB})=${b.count}`,
        });
      } else {
        const gap =
          check.axis === 'horizontal'
            ? round2(Math.max(b.rect.x - (a.rect.x + a.rect.width), a.rect.x - (b.rect.x + b.rect.width)))
            : round2(Math.max(b.rect.y - (a.rect.y + a.rect.height), a.rect.y - (b.rect.y + b.rect.height)));
        const ok = Math.abs(gap - check.expectedGap) <= tol;
        results.push({
          kind: check.kind,
          ok,
          detail: `${check.axis} gap(${check.nodeRefA}, ${check.nodeRefB})=${gap} expected=${check.expectedGap} ±${round2(tol)}`,
        });
      }
    } else if (check.kind === 'typography-eq') {
      const info = readNodeSnapshotInfo(payloadB, check.nodeRef, scaleFactor, check.sampleId);
      const fsOk =
        check.expectedFontSize === undefined ||
        (info.fontSize !== undefined && Math.abs(info.fontSize - check.expectedFontSize) <= 0.05);
      const lhOk =
        check.expectedLineHeight === undefined ||
        (info.lineHeight !== undefined && Math.abs(info.lineHeight - check.expectedLineHeight) <= 0.05);
      const wrapOk =
        check.expectedWrappedLineCount === undefined ||
        info.wrappedLineCount === check.expectedWrappedLineCount;
      const ok = info.count === 1 && fsOk && lhOk && wrapOk;
      results.push({
        kind: check.kind,
        ok,
        detail: `nodeRef=${check.nodeRef} count=${info.count} fs=${String(info.fontSize)} lh=${String(info.lineHeight)} wrap=${String(info.wrappedLineCount)}`,
      });
    } else if (check.kind === 'content-bounds-eq') {
      if (payloadB.format !== 'web-capture-json') {
        results.push({ kind: check.kind, ok: false, detail: 'content-bounds-eq requires web-capture-json' });
      } else {
        const doc = JSON.parse(payloadB.text) as GenericWebDoc;
        const atoms = allWebAtoms(doc).filter((a) => a.id === check.nodeRef || a.selector === check.nodeRef);
        const cb = atoms.length === 1 ? atoms[0]!.contentBounds : undefined;
        const tol = check.tolerance ?? 0.1;
        const exp = check.expectedContentBounds;
        const ok =
          atoms.length === 1 &&
          cb !== undefined &&
          Math.abs(cb.left - exp.left) <= tol &&
          Math.abs(cb.top - exp.top) <= tol &&
          Math.abs(cb.right - exp.right) <= tol &&
          Math.abs(cb.bottom - exp.bottom) <= tol;
        results.push({
          kind: check.kind,
          ok,
          detail: `nodeRef=${check.nodeRef} count=${atoms.length} contentBounds=${JSON.stringify(cb)} expected=${JSON.stringify(exp)}`,
        });
      }
    } else if (check.kind === 'table-drift-present') {
      if (payloadB.format !== 'web-capture-json') {
        results.push({ kind: check.kind, ok: false, detail: 'table-drift-present requires web-capture-json' });
      } else {
        const doc = JSON.parse(payloadB.text) as GenericWebDoc;
        const found = doc.pageMeta?.tableColumnDrifts?.find(
          (d) => d.tableSelector === check.tableSelector && d.columnIndex === check.columnIndex,
        );
        const ok = found !== undefined && Math.abs(found.leftDeltaPx - check.expectedLeftDeltaPx) <= 0.05;
        results.push({
          kind: check.kind,
          ok,
          detail: `tableDrift(${check.tableSelector}[${check.columnIndex}])=${String(found?.leftDeltaPx)} expected=${check.expectedLeftDeltaPx}`,
        });
      }
    } else {
      const res = runPixelPreCheck(payloadB.screenshotPng, check, scaleFactor);
      results.push({ kind: check.kind, ok: res.ok, detail: res.detail });
    }
  }

  return { ok: results.every((r) => r.ok), checks: results };
}
