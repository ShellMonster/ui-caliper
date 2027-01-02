import { applyPixelInjectionOp } from './pixel-check.js';
import {
  allWebAtoms,
  findAndroidTagsByRef,
  findIosNodesByRef,
  findMacNodesByRef,
  readAndroidBoundsAttr,
  runInjectionPreChecks,
  toLogical,
  type GenericIosNode,
  type GenericMacNode,
  type GenericWebDoc,
  type MutableBoxRect,
  type OfflineSnapshotPayload,
} from './pre-check.js';
import type { InjectionOp, LogicalRectSpec, PerturbationOp } from './types.js';

export { runInjectionPreChecks, type OfflineSnapshotPayload };

export interface MutationApplyResult {
  readonly payload: OfflineSnapshotPayload;
  readonly rectOverrides: Map<string, LogicalRectSpec>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeBoxRect(x: number, y: number, w: number, h: number): MutableBoxRect {
  const left = round2(x);
  const top = round2(y);
  const width = round2(w);
  const height = round2(h);
  const right = round2(left + width);
  const bottom = round2(top + height);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

function shiftBoxRect(r: MutableBoxRect, dx: number, dy: number, dw = 0, dh = 0): MutableBoxRect {
  return makeBoxRect(r.left + dx, r.top + dy, r.width + dw, r.height + dh);
}

function formatAndroidBoundsAttr(rect: LogicalRectSpec, density: number): string {
  const l = Math.round(rect.x * density);
  const t = Math.round(rect.y * density);
  const r = Math.round((rect.x + rect.width) * density);
  const b = Math.round((rect.y + rect.height) * density);
  return `bounds="[${l},${t}][${r},${b}]"`;
}

function shiftMacSubtree(
  node: GenericMacNode,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  updateClipped: boolean,
  includeChildren: boolean,
): void {
  node.frameLocalPt = shiftBoxRect(node.frameLocalPt, dx, dy, dw, dh);
  node.frameGlobalPt = shiftBoxRect(node.frameGlobalPt, dx, dy, dw, dh);
  if (updateClipped) node.clippedLocalPt = shiftBoxRect(node.clippedLocalPt, dx, dy, dw, dh);
  if (includeChildren && Array.isArray(node.children)) {
    for (const c of node.children) shiftMacSubtree(c, dx, dy, 0, 0, updateClipped, true);
  }
}

function applyShiftRectText(
  payload: OfflineSnapshotPayload,
  op: Extract<InjectionOp, { readonly kind: 'shift-rect' }>,
  scaleFactor: number,
  sign: 1 | -1,
): { readonly text: string; readonly newRect?: LogicalRectSpec } {
  const dx = op.dx * sign;
  const dy = op.dy * sign;
  const dw = (op.dw ?? 0) * sign;
  const dh = (op.dh ?? 0) * sign;

  if (payload.format === 'web-capture-json') {
    const doc = JSON.parse(payload.text) as GenericWebDoc;
    const atoms = allWebAtoms(doc).filter((a) => a.id === op.nodeRef || a.selector === op.nodeRef);
    if (atoms.length !== 1) throw new Error(`shift-rect(${op.nodeRef}): found ${atoms.length} Web atoms`);
    const target = atoms[0]!;
    target.rect = shiftBoxRect(target.rect, dx, dy, dw, dh);
    if (target.contentBounds && op.shiftChildren) {
      target.contentBounds = {
        left: round2(target.contentBounds.left + dx),
        top: round2(target.contentBounds.top + dy),
        right: round2(target.contentBounds.right + dx + dw),
        bottom: round2(target.contentBounds.bottom + dy + dh),
      };
    }
    if (op.shiftChildren) {
      for (const a of allWebAtoms(doc)) {
        const ancestors = a.ancestorAtomIds as readonly string[] | undefined;
        if (Array.isArray(ancestors) && ancestors.includes(target.id)) {
          a.rect = shiftBoxRect(a.rect, dx, dy, 0, 0);
        }
      }
    }
    return { text: JSON.stringify(doc), newRect: toLogical(target.rect) };
  }

  if (payload.format === 'android-xml') {
    const hits = findAndroidTagsByRef(payload.text, op.nodeRef);
    if (hits.length !== 1) throw new Error(`shift-rect(${op.nodeRef}): found ${hits.length} Android nodes`);
    const hit = hits[0]!;
    const cur = readAndroidBoundsAttr(hit.tag, scaleFactor);
    if (!cur) throw new Error(`shift-rect(${op.nodeRef}): missing bounds attribute`);
    const next: LogicalRectSpec = {
      x: round2(cur.x + dx),
      y: round2(cur.y + dy),
      width: round2(cur.width + dw),
      height: round2(cur.height + dh),
    };
    const updatedTag = hit.tag.replace(
      /\bbounds="\[[^\]]+\]\[[^\]]+\]"/,
      formatAndroidBoundsAttr(next, scaleFactor),
    );
    return { text: payload.text.slice(0, hit.start) + updatedTag + payload.text.slice(hit.end), newRect: next };
  }

  if (payload.format === 'ios-wda-json') {
    const doc = JSON.parse(payload.text) as { value: GenericIosNode };
    const hits = findIosNodesByRef(doc.value, op.nodeRef);
    if (hits.length !== 1) throw new Error(`shift-rect(${op.nodeRef}): found ${hits.length} iOS nodes`);
    const node = hits[0]!;
    const f = node.frame ?? node.rect;
    if (!f) throw new Error(`shift-rect(${op.nodeRef}): missing frame/rect`);
    const next: LogicalRectSpec = {
      x: round2(f.x + dx),
      y: round2(f.y + dy),
      width: round2(f.width + dw),
      height: round2(f.height + dh),
    };
    if (node.frame) node.frame = { ...next };
    if (node.rect) node.rect = { ...next };
    if (op.shiftChildren && Array.isArray(node.children)) {
      const shiftKids = (kids: GenericIosNode[]) => {
        for (const k of kids) {
          if (k.frame) k.frame = { ...k.frame, x: round2(k.frame.x + dx), y: round2(k.frame.y + dy) };
          if (k.rect) k.rect = { ...k.rect, x: round2(k.rect.x + dx), y: round2(k.rect.y + dy) };
          if (k.children) shiftKids(k.children);
        }
      };
      shiftKids(node.children);
    }
    return { text: JSON.stringify(doc), newRect: next };
  }

  const doc = JSON.parse(payload.text) as { root: GenericMacNode };
  const hits = findMacNodesByRef(doc.root, op.nodeRef);
  if (hits.length !== 1) throw new Error(`shift-rect(${op.nodeRef}): found ${hits.length} macOS nodes`);
  const node = hits[0]!;
  shiftMacSubtree(node, dx, dy, dw, dh, op.updateClipped !== false, op.shiftChildren === true);
  return { text: JSON.stringify(doc), newRect: toLogical(node.frameLocalPt) };
}

function applySingleInjectionOp(
  payload: OfflineSnapshotPayload,
  op: InjectionOp,
  scaleFactor: number,
  inverse: boolean,
  rectOverrides: Map<string, LogicalRectSpec>,
): OfflineSnapshotPayload {
  const sign: 1 | -1 = inverse ? -1 : 1;

  if (op.kind === 'shift-rect') {
    const res = applyShiftRectText(payload, op, scaleFactor, sign);
    if (!inverse && res.newRect) rectOverrides.set(op.bindingId, res.newRect);
    return { ...payload, text: res.text };
  }

  if (op.kind === 'shift-content-bounds') {
    if (payload.format !== 'web-capture-json') throw new Error('shift-content-bounds requires web-capture-json');
    const doc = JSON.parse(payload.text) as GenericWebDoc;
    const atoms = allWebAtoms(doc).filter((a) => a.id === op.nodeRef || a.selector === op.nodeRef);
    if (atoms.length !== 1 || !atoms[0]!.contentBounds) {
      throw new Error(`shift-content-bounds(${op.nodeRef}): target missing or lacks contentBounds`);
    }
    const cb = atoms[0]!.contentBounds;
    atoms[0]!.contentBounds = {
      left: round2(cb.left + op.dLeft * sign),
      top: round2(cb.top + op.dTop * sign),
      right: round2(cb.right + op.dRight * sign),
      bottom: round2(cb.bottom + op.dBottom * sign),
    };
    if (op.childNodeRefs) {
      for (const ref of op.childNodeRefs) {
        const kid = allWebAtoms(doc).find((a) => a.id === ref);
        if (kid) {
          kid.rect = shiftBoxRect(
            kid.rect,
            op.dLeft * sign,
            op.dTop * sign,
            (op.dRight - op.dLeft) * sign,
            (op.dBottom - op.dTop) * sign,
          );
        }
      }
    }
    return { ...payload, text: JSON.stringify(doc) };
  }

  if (op.kind === 'mutate-typography') {
    const targetFs = inverse ? op.fromFontSize : op.toFontSize;
    const targetLh = inverse ? op.fromLineHeight : op.toLineHeight;
    const targetWrap = inverse ? op.fromWrappedLineCount : op.toWrappedLineCount;

    if (payload.format === 'web-capture-json') {
      const doc = JSON.parse(payload.text) as GenericWebDoc;
      for (const a of allWebAtoms(doc)) {
        if (a.id === op.nodeRef || a.selector === op.nodeRef) {
          if (targetFs !== undefined) a.fontSizePx = targetFs;
          if (targetLh !== undefined) a.lineHeightPx = targetLh;
          if (targetWrap !== undefined) a.wrappedLineCount = targetWrap;
        }
      }
      if (doc.typographySamples) {
        for (const s of doc.typographySamples) {
          if ((op.sampleId && s.sampleId === op.sampleId) || s.atomId === op.nodeRef) {
            if (targetFs !== undefined) s.fontSize = targetFs;
            if (targetLh !== undefined) s.lineHeight = targetLh;
          }
        }
      }
      return { ...payload, text: JSON.stringify(doc) };
    }
    if (payload.format === 'android-xml') {
      const hits = findAndroidTagsByRef(payload.text, op.nodeRef);
      if (hits.length !== 1) throw new Error(`mutate-typography(${op.nodeRef}): expected 1 node`);
      let tag = hits[0]!.tag;
      if (targetFs !== undefined) tag = tag.replace(/\bfont-size="[^"]+"/, `font-size="${targetFs}"`);
      if (targetLh !== undefined) tag = tag.replace(/\bline-height="[^"]+"/, `line-height="${targetLh}"`);
      return { ...payload, text: payload.text.slice(0, hits[0]!.start) + tag + payload.text.slice(hits[0]!.end) };
    }
    if (payload.format === 'ios-wda-json') {
      const doc = JSON.parse(payload.text) as { value: GenericIosNode };
      const hits = findIosNodesByRef(doc.value, op.nodeRef);
      if (hits.length !== 1) throw new Error(`mutate-typography(${op.nodeRef}): expected 1 node`);
      hits[0]!.typography = hits[0]!.typography ?? {};
      if (targetFs !== undefined) hits[0]!.typography.fontSize = targetFs;
      if (targetLh !== undefined) hits[0]!.typography.lineHeight = targetLh;
      return { ...payload, text: JSON.stringify(doc) };
    }
    const doc = JSON.parse(payload.text) as { root: GenericMacNode };
    const hits = findMacNodesByRef(doc.root, op.nodeRef);
    if (hits.length !== 1) throw new Error(`mutate-typography(${op.nodeRef}): expected 1 node`);
    hits[0]!.typography = hits[0]!.typography ?? {};
    if (targetFs !== undefined) hits[0]!.typography.fontSize = targetFs;
    if (targetLh !== undefined) hits[0]!.typography.lineHeight = targetLh;
    return { ...payload, text: JSON.stringify(doc) };
  }

  if (op.kind === 'add-table-drift') {
    if (payload.format !== 'web-capture-json') throw new Error('add-table-drift requires web-capture-json');
    const doc = JSON.parse(payload.text) as GenericWebDoc;
    doc.pageMeta = doc.pageMeta ?? {};
    const list = doc.pageMeta.tableColumnDrifts ?? [];
    if (!inverse) {
      list.push({
        tableSelector: op.tableSelector,
        tableLabel: op.tableLabel,
        columnIndex: op.columnIndex,
        headerLabel: op.headerLabel,
        headerRect: makeBoxRect(op.headerRect.x, op.headerRect.y, op.headerRect.width, op.headerRect.height),
        cellRect: makeBoxRect(op.cellRect.x, op.cellRect.y, op.cellRect.width, op.cellRect.height),
        leftDeltaPx: op.leftDeltaPx,
        rightDeltaPx: op.rightDeltaPx,
      });
      doc.pageMeta.tableColumnDrifts = list;
    } else {
      const remaining = list.filter(
        (d) => !(d.tableSelector === op.tableSelector && d.columnIndex === op.columnIndex),
      );
      if (remaining.length > 0) {
        doc.pageMeta.tableColumnDrifts = remaining;
      } else {
        delete doc.pageMeta.tableColumnDrifts;
        if (Object.keys(doc.pageMeta).length === 0) {
          delete doc.pageMeta;
        }
      }
    }
    return { ...payload, text: JSON.stringify(doc) };
  }

  if (!payload.screenshotPng) throw new Error(`Pixel op ${op.kind} requires screenshotPng`);
  return { ...payload, screenshotPng: applyPixelInjectionOp(payload.screenshotPng, op, scaleFactor, inverse) };
}

function reorderXmlAttributes(xml: string): string {
  return xml.replace(
    /(<node\s+)([^>]+?)(\/?>)/g,
    (_m, prefix: string, attrs: string, suffix: string) => {
      const parts = attrs.trim().match(/[a-zA-Z0-9_-]+="[^"]*"/g);
      return parts ? `${prefix}${[...parts].reverse().join(' ')}${suffix}` : `${prefix}${attrs}${suffix}`;
    },
  );
}

/** Applies semantic-preserving perturbation operators for state `N`. */
export function applyNegativePerturbation(
  base: OfflineSnapshotPayload,
  ops: readonly PerturbationOp[],
  scaleFactor: number,
): MutationApplyResult {
  let cur: OfflineSnapshotPayload = {
    format: base.format,
    text: base.text,
    screenshotPng: base.screenshotPng ? Buffer.from(base.screenshotPng) : undefined,
  };
  const rectOverrides = new Map<string, LogicalRectSpec>();

  for (const op of ops) {
    if (op.kind === 'reorder-siblings') {
      if (cur.format === 'web-capture-json') {
        const doc = JSON.parse(cur.text) as GenericWebDoc;
        doc.atoms = [...doc.atoms].reverse();
        cur = { ...cur, text: JSON.stringify(doc) };
      } else if (cur.format === 'ios-wda-json') {
        const doc = JSON.parse(cur.text) as { value: GenericIosNode };
        if (Array.isArray(doc.value.children)) doc.value.children = [...doc.value.children].reverse();
        cur = { ...cur, text: JSON.stringify(doc) };
      } else if (cur.format === 'macos-ax-json') {
        const doc = JSON.parse(cur.text) as { root: GenericMacNode };
        if (Array.isArray(doc.root.children)) doc.root.children = [...doc.root.children].reverse();
        cur = { ...cur, text: JSON.stringify(doc) };
      } else {
        cur = { ...cur, text: reorderXmlAttributes(cur.text) };
      }
    } else if (op.kind === 'reorder-xml-attrs') {
      cur = { ...cur, text: reorderXmlAttributes(cur.text) };
    } else if (op.kind === 'subtolerance-shift') {
      const res = applyShiftRectText(
        cur,
        { kind: 'shift-rect', bindingId: op.bindingId, nodeRef: op.nodeRef, dx: op.dx, dy: op.dy },
        scaleFactor,
        1,
      );
      if (res.newRect) rectOverrides.set(op.bindingId, res.newRect);
      cur = { ...cur, text: res.text };
    } else if (op.kind === 'harmless-metadata-tweak') {
      cur = {
        ...cur,
        text: cur.format === 'android-xml'
          ? `<!-- ${op.note} -->\n${cur.text}`
          : JSON.stringify(JSON.parse(cur.text), null, 2),
      };
    }
  }

  return { payload: cur, rectOverrides };
}

/** Applies forward counterfactual injection operators to produce state `B`. */
export function applyCounterfactualInjection(
  base: OfflineSnapshotPayload,
  ops: readonly InjectionOp[],
  scaleFactor: number,
): MutationApplyResult {
  let cur: OfflineSnapshotPayload = {
    format: base.format,
    text: base.text,
    screenshotPng: base.screenshotPng ? Buffer.from(base.screenshotPng) : undefined,
  };
  const rectOverrides = new Map<string, LogicalRectSpec>();
  for (const op of ops) cur = applySingleInjectionOp(cur, op, scaleFactor, false, rectOverrides);
  return { payload: cur, rectOverrides };
}

/** Applies exact inverse operators in reverse order to state `B` to recover state `A'`. */
export function applyCounterfactualInverse(
  stateB: OfflineSnapshotPayload,
  ops: readonly InjectionOp[],
  scaleFactor: number,
): OfflineSnapshotPayload {
  let cur: OfflineSnapshotPayload = {
    format: stateB.format,
    text: stateB.text,
    screenshotPng: stateB.screenshotPng ? Buffer.from(stateB.screenshotPng) : undefined,
  };
  const unused = new Map<string, LogicalRectSpec>();
  for (let i = ops.length - 1; i >= 0; i--) {
    cur = applySingleInjectionOp(cur, ops[i]!, scaleFactor, true, unused);
  }
  return cur;
}
