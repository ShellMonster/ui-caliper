import type {
  ColorSurfaceSampleFact,
  ConcentricCornerPairFact,
  HeroSlotPresenceFact,
  IconCardGroupFact,
  NestedCardChainFact,
  RadiusSampleFact,
  StandardsStyleFacts,
} from '../../../../../core/advisories/types.js';
import { hasVisualChrome, parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { isVisibleBox } from '../../../page-shared/state.js';
import { STANDARDS_MAX_FONT_SIZE_PX, WORKSPACE_MAX_NODES } from '../../wire/limits.js';
import {
  collectBoundedTree,
  createFastSelectorBuilder,
  createSafeElementReadCache,
  createScanBudget,
  getSafeDocument,
  getViewportSize,
  WIRE_CAP_ATOM_IDS,
  WIRE_CAP_COLOR_SAMPLES,
  WIRE_CAP_LIST,
  WIRE_CAP_NESTED_CHAINS,
  WIRE_CAP_RADIUS_SAMPLES,
  WIRE_MAX_STRING_LEN,
  type BoundedTreeSnapshot,
  type FastSelectorBuilder,
  type ScanBudget,
} from './bounds.js';

export interface StyleSampleAtomIdentity {
  readonly id: string;
  readonly selector: string;
  readonly testId?: string;
  readonly regionId?: string;
}

export interface CollectStyleTelemetryOptions {
  readonly maxNodes?: number;
  readonly cache?: ElementReadCache;
  readonly snapshot?: BoundedTreeSnapshot;
  readonly getSelector?: (el: Element) => string;
  readonly scanBudget?: ScanBudget;
  readonly atomByElement?: WeakMap<Element, StyleSampleAtomIdentity>;
  readonly getScopeTokens?: (el: Element) => readonly string[] | undefined;
}

const DEFAULT_MAX_NODES = WORKSPACE_MAX_NODES;

const STRUCTURAL_EMOJI_TAGS: ReadonlySet<string> = new Set([
  'BUTTON',
  'A',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'SPAN',
  'DIV',
  'LI',
]);

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function parseMaxBorderRadius(style: CSSStyleDeclaration, w: number, h: number): number {
  const cap = Math.min(w, h) / 2;
  const vals = [
    Number.parseFloat(style.borderTopLeftRadius) || 0,
    Number.parseFloat(style.borderTopRightRadius) || 0,
    Number.parseFloat(style.borderBottomRightRadius) || 0,
    Number.parseFloat(style.borderBottomLeftRadius) || 0,
  ];
  let max = 0;
  for (const v of vals) {
    if (Number.isFinite(v) && v > max) max = v;
  }
  return round2(Math.min(max, cap));
}

function parseBlurPx(filterText: string): number {
  if (!filterText || filterText === 'none') return 0;
  const m = /blur\(\s*([\d.]+)px\s*\)/i.exec(filterText);
  if (!m) return 0;
  const val = Number.parseFloat(m[1]);
  return Number.isFinite(val) ? val : 0;
}

function extractColoredGlowHex(boxShadow: string): string | null {
  if (!boxShadow || boxShadow === 'none') return null;
  const blurMatches = boxShadow.match(/(-?[\d.]+px)\s+(-?[\d.]+px)\s+([\d.]+)px/g);
  if (!blurMatches) return null;
  let maxBlur = 0;
  for (const seg of blurMatches) {
    const parts = seg.trim().split(/\s+/);
    const blur = Number.parseFloat(parts[2] ?? '0');
    if (Number.isFinite(blur) && blur > maxBlur) maxBlur = blur;
  }
  if (maxBlur < 12) return null;
  const colorMatch = /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(
    boxShadow,
  );
  if (!colorMatch) return null;
  const r = Number.parseFloat(colorMatch[1]);
  const g = Number.parseFloat(colorMatch[2]);
  const b = Number.parseFloat(colorMatch[3]);
  const a =
    colorMatch[4] === undefined
      ? 1
      : colorMatch[4].endsWith('%')
        ? Number.parseFloat(colorMatch[4]) / 100
        : Number.parseFloat(colorMatch[4]);
  if (![r, g, b, a].every(Number.isFinite) || a < 0.15) return null;
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  if (spread < 32) return null;
  return rgbToHex(r, g, b);
}

function extractGradientHexColors(bgImage: string): string[] {
  if (!bgImage || !/gradient\(/i.test(bgImage)) return [];
  const matches = bgImage.matchAll(
    /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*[\d.]+%?)?\s*\)/gi,
  );
  const out: string[] = [];
  for (const m of matches) {
    const r = Number.parseFloat(m[1]);
    const g = Number.parseFloat(m[2]);
    const b = Number.parseFloat(m[3]);
    if ([r, g, b].every(Number.isFinite)) out.push(rgbToHex(r, g, b));
    if (out.length >= 4) break;
  }
  return out;
}

function isInsideUgcOrEditor(el: Element): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 10) {
    const tag = (cur.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'CODE' || tag === 'PRE') return true;
    if (cur.getAttribute('contenteditable') === 'true') return true;
    const role = (cur.getAttribute('role') ?? '').toLowerCase();
    if (role === 'textbox' || role === 'log' || role === 'feed') return true;
    cur = cur.parentElement;
    hops++;
  }
  return false;
}

function hasEmojiGlyph(text: string): boolean {
  return /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text);
}

function directOwnText(
  el: Element,
  scanBudget: ScanBudget,
  memo: WeakMap<Element, string>,
): string {
  const cached = memo.get(el);
  if (cached !== undefined) return cached;
  const nodes = el.childNodes;
  if (!nodes) {
    memo.set(el, '');
    return '';
  }
  let text = '';
  const len = nodes.length;
  for (let i = 0; i < len; i++) {
    if (!scanBudget.tryConsume()) break;
    const child = nodes[i];
    if (child.nodeType === 3) text += child.nodeValue ?? '';
  }
  const trimmed = text.trim();
  memo.set(el, trimmed);
  return trimmed;
}

function isCardLikeContainer(el: Element, rect: DOMRect, style: CSSStyleDeclaration): boolean {
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'BODY' || tag === 'HTML' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT') {
    return false;
  }
  if (rect.width < 120 || rect.height < 64) return false;
  const radius = parseMaxBorderRadius(style, rect.width, rect.height);
  return (
    hasVisualChrome(el as HTMLElement, () => style) &&
    (radius >= 4 ||
      (style.boxShadow !== undefined && style.boxShadow !== 'none') ||
      (Number.parseFloat(style.borderTopWidth) || 0) >= 0.5)
  );
}

function isVisibleElement(rect: DOMRect, style: CSSStyleDeclaration): boolean {
  return isVisibleBox(rect, style, 0.5);
}

function isHorizontallyCentered(rect: DOMRect, vw: number): boolean {
  const midX = rect.left + rect.width / 2;
  return Math.abs(midX - vw / 2) <= Math.max(24, vw * 0.08);
}

interface CardRecord {
  readonly el: Element;
  readonly id: string;
  readonly rect: DOMRect;
  readonly radius: number;
  readonly isWorkspaceShell: boolean;
  hasLargeMedia: boolean;
  hasSmallIcon: boolean;
  hasHeading: boolean;
}

/**
 * Pure browser collector for AI-slop style telemetry (`S1`–`S10`).
 * Consumes a single shared bounded tree snapshot and O(1) pre-indexed selector builder
 * so 400+ sibling elements stay strictly O(N) with zero nested `querySelectorAll` scans.
 */
export function collectStyleTelemetry(
  root: Element | null,
  options: CollectStyleTelemetryOptions = {},
): StandardsStyleFacts {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const cache = options.cache ?? createSafeElementReadCache(root, maxNodes);
  const scanBudget = options.scanBudget ?? createScanBudget(maxNodes * 2);
  const ownTextMemo = new WeakMap<Element, string>();
  const { vw, vh } = getViewportSize(root);
  const snapshot = options.snapshot ?? collectBoundedTree(root, maxNodes);
  const getSelector = options.getSelector ?? createFastSelectorBuilder(snapshot.elements);
  const atomByElement = options.atomByElement;
  const getScopeTokens = options.getScopeTokens;

  const resolveSampleScopeTokens = (el: Element, styleId: string): readonly string[] | undefined => {
    const tokens = new Set<string>();
    const addToken = (tok: string): void => {
      if (tok.length > 0 && tok.length <= WIRE_MAX_STRING_LEN) tokens.add(tok);
    };
    const declared = getScopeTokens?.(el);
    if (declared) for (const tok of declared) addToken(tok);
    const atom = atomByElement?.get(el);
    if (atom) {
      addToken(atom.id);
      addToken(`selector:${atom.selector}`);
      if (atom.testId) addToken(`testId:${atom.testId}`);
      if (atom.regionId) addToken(`regionId:${atom.regionId}`);
    } else {
      const testId = typeof el.getAttribute === 'function' ? el.getAttribute('data-testid') : null;
      if (testId && testId.length <= 256) addToken(`testId:${testId}`);
      if (atomByElement) {
        for (let curP = el.parentElement, hops = 0; curP && hops < 6; curP = curP.parentElement, hops++) {
          const anc = atomByElement.get(curP);
          if (anc?.regionId) { addToken(`regionId:${anc.regionId}`); break; }
        }
      }
    }
    if (tokens.size === 0) return undefined;
    addToken(styleId);
    addToken(`selector:${styleId}`);
    return [...tokens].slice(0, 16);
  };

  const emptyHero: HeroSlotPresenceFact = {
    detected: false,
    centeredEyebrow: false,
    centeredHeadline: false,
    centeredSubtitle: false,
    centeredCtaGroup: false,
    centeredPreviewMedia: false,
    atomIds: [],
  };

  if (snapshot.elements.length === 0) {
    return {
      gradientCount: 0,
      gradientSurfaceAtomIds: [],
      gradientTextCount: 0,
      gradientTextAtomIds: [],
      stackedGradientButtonCount: 0,
      stackedGradientButtonAtomIds: [],
      blurOrbCount: 0,
      blurOrbAtomIds: [],
      restingGlowCount: 0,
      restingGlowAtomIds: [],
      restingGlowColors: [],
      nestedCardChains: [],
      iconCardGroups: [],
      eyebrowPillCount: 0,
      eyebrowPillAtomIds: [],
      infinitePingDotCount: 0,
      infinitePingDotAtomIds: [],
      heroSlots: emptyHero,
      structuralEmojiCount: 0,
      structuralEmojiAtomIds: [],
      centeredLongProseCount: 0,
      centeredLongProseAtomIds: [],
      radiusSamples: [],
      concentricPairs: [],
      colorSamples: [],
      truncated: snapshot.truncated,
      nodesVisited: snapshot.nodesVisited,
    };
  }

  let truncated = snapshot.truncated;
  let gradientCount = 0;
  const gradientSurfaceAtomIds: string[] = [];
  let gradientTextCount = 0;
  const gradientTextAtomIds: string[] = [];
  let stackedGradientButtonCount = 0;
  const stackedGradientButtonAtomIds: string[] = [];
  let blurOrbCount = 0;
  const blurOrbAtomIds: string[] = [];
  let restingGlowCount = 0;
  const restingGlowAtomIds: string[] = [];
  const restingGlowColors: string[] = [];
  let eyebrowPillCount = 0;
  const eyebrowPillAtomIds: string[] = [];
  let infinitePingDotCount = 0;
  const infinitePingDotAtomIds: string[] = [];
  let structuralEmojiCount = 0;
  const structuralEmojiAtomIds: string[] = [];
  let centeredLongProseCount = 0;
  const centeredLongProseAtomIds: string[] = [];

  let h1FontSizePx: number | undefined;
  let h1TopPx: number | undefined;
  let bodyFontSizePx: number | undefined;

  const radiusSamples: RadiusSampleFact[] = [];
  const concentricPairs: ConcentricCornerPairFact[] = [];
  const colorSamples: ColorSurfaceSampleFact[] = [];
  const nestedCardChains: NestedCardChainFact[] = [];
  const cardByElement = new Map<Element, CardRecord>();
  const cardParents = new Map<Element, CardRecord[]>();

  let centeredEyebrow = false;
  let centeredHeadline = false;
  let centeredSubtitle = false;
  let centeredCtaGroup = false;
  let centeredPreviewMedia = false;
  const heroAtomIds: string[] = [];

  const doc = getSafeDocument(root);
  if (doc?.body && snapshot.elements.includes(doc.body)) {
    const bs = cache.getStyle(doc.body);
    const bfs = Number.parseFloat(bs.fontSize);
    if (Number.isFinite(bfs) && bfs > 0) {
      bodyFontSizePx = Math.min(STANDARDS_MAX_FONT_SIZE_PX, round2(bfs));
    }
  }

  for (const el of snapshot.elements) {
    const tag = (el.tagName || '').toUpperCase();
    if (!tag || tag === 'PATH') continue;

    // Track inline <svg> icon presence (HTML documents report lowercase `el.tagName === 'svg'`).
    if (tag === 'SVG') {
      let curP: Element | null = el.parentElement;
      let h = 0;
      while (curP && h < 8) {
        const card = cardByElement.get(curP);
        if (card) {
          card.hasSmallIcon = true;
          break;
        }
        curP = curP.parentElement;
        h++;
      }
      continue;
    }

    const style = cache.getStyle(el);
    if (style.display === 'none') continue;
    const rect = cache.getRect(el);
    if (!isVisibleElement(rect, style)) continue;

    // Attribute media / heading / emoji-icon signals to nearest enclosing card in O(depth).
    if (tag === 'IMG' || tag === 'VIDEO' || tag === 'PICTURE') {
      if (rect.width >= 96 && rect.height >= 72) {
        let curP: Element | null = el.parentElement;
        let h = 0;
        while (curP && h < 8) {
          const card = cardByElement.get(curP);
          if (card) {
            card.hasLargeMedia = true;
            break;
          }
          curP = curP.parentElement;
          h++;
        }
      }
    } else if (tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'H5') {
      let curP: Element | null = el.parentElement;
      let h = 0;
      while (curP && h < 8) {
        const card = cardByElement.get(curP);
        if (card) {
          card.hasHeading = true;
          break;
        }
        curP = curP.parentElement;
        h++;
      }
    } else if (
      (tag === 'SPAN' || tag === 'DIV') &&
      rect.width >= 16 &&
      rect.width <= 56 &&
      rect.height >= 16 &&
      rect.height <= 56 &&
      hasEmojiGlyph(directOwnText(el, scanBudget, ownTextMemo))
    ) {
      let curP: Element | null = el.parentElement;
      let h = 0;
      while (curP && h < 8) {
        const card = cardByElement.get(curP);
        if (card) {
          card.hasSmallIcon = true;
          break;
        }
        curP = curP.parentElement;
        h++;
      }
    }

    const id = getSelector(el);
    const bgImg = style.backgroundImage || '';
    const hasGradient = /gradient\(/i.test(bgImg);
    const bgClip =
      style.backgroundClip ||
      (style as unknown as Record<string, string>).webkitBackgroundClip ||
      '';
    const isTextClip = bgClip.toLowerCase().includes('text');

    if (hasGradient) {
      gradientCount++;
      if (gradientSurfaceAtomIds.length < WIRE_CAP_ATOM_IDS) gradientSurfaceAtomIds.push(id);
      const gradColors = extractGradientHexColors(bgImg);
      for (const hex of gradColors) {
        if (colorSamples.length < WIRE_CAP_COLOR_SAMPLES) {
          const scopeTokens = resolveSampleScopeTokens(el, id);
          colorSamples.push({
            atomId: id,
            hex,
            weight: Math.max(1, Math.round((rect.width * rect.height) / 4000)),
            ...(scopeTokens ? { scopeTokens } : {}),
          });
        } else {
          truncated = true;
        }
      }
      if (isTextClip && /^H[1-3]$/.test(tag)) {
        gradientTextCount++;
        if (gradientTextAtomIds.length < WIRE_CAP_ATOM_IDS) gradientTextAtomIds.push(id);
      }
      const role = (el.getAttribute('role') ?? '').toLowerCase();
      if (tag === 'BUTTON' || (tag === 'A' && rect.height >= 28 && rect.height <= 64) || role === 'button') {
        stackedGradientButtonCount++;
        if (stackedGradientButtonAtomIds.length < WIRE_CAP_ATOM_IDS) {
          stackedGradientButtonAtomIds.push(id);
        }
      }
    } else {
      const bgRgba = parseCssRgba(style.backgroundColor);
      if (bgRgba && bgRgba[3] >= 0.5 && rect.width * rect.height >= 400) {
        const spread = Math.max(bgRgba[0], bgRgba[1], bgRgba[2]) - Math.min(bgRgba[0], bgRgba[1], bgRgba[2]);
        if (spread >= 24) {
          if (colorSamples.length < WIRE_CAP_COLOR_SAMPLES) {
            const scopeTokens = resolveSampleScopeTokens(el, id);
            colorSamples.push({
              atomId: id,
              hex: rgbToHex(bgRgba[0], bgRgba[1], bgRgba[2]),
              weight: Math.max(1, Math.round((rect.width * rect.height) / 4000)),
              ...(scopeTokens ? { scopeTokens } : {}),
            });
          } else {
            truncated = true;
          }
        }
      }
    }

    const blurPx = parseBlurPx(style.filter);
    if (blurPx >= 32 && rect.width >= 60 && rect.height >= 60) {
      blurOrbCount++;
      if (blurOrbAtomIds.length < WIRE_CAP_ATOM_IDS) blurOrbAtomIds.push(id);
    }
    const glowHex = extractColoredGlowHex(style.boxShadow);
    if (glowHex) {
      restingGlowCount++;
      if (restingGlowAtomIds.length < WIRE_CAP_ATOM_IDS) restingGlowAtomIds.push(id);
      if (restingGlowColors.length < WIRE_CAP_ATOM_IDS) restingGlowColors.push(glowHex);
    }

    const radius = parseMaxBorderRadius(style, rect.width, rect.height);
    const isPillShape =
      rect.height >= 18 &&
      rect.height <= 36 &&
      rect.width >= 48 &&
      rect.width <= 320 &&
      radius >= rect.height * 0.4 &&
      hasVisualChrome(el as HTMLElement, () => style);
    if (isPillShape && rect.top < vh * 0.45 && tag !== 'BUTTON' && tag !== 'INPUT') {
      const text = (el.textContent ?? '').trim();
      if (text.length >= 3 && text.length <= 48) {
        eyebrowPillCount++;
        if (eyebrowPillAtomIds.length < WIRE_CAP_ATOM_IDS) eyebrowPillAtomIds.push(id);
        if (isHorizontallyCentered(rect, vw)) {
          centeredEyebrow = true;
          if (heroAtomIds.length < 8) heroAtomIds.push(id);
        }
      }
    }

    const animIter = (style.animationIterationCount || '').toLowerCase();
    const animName = (style.animationName || 'none').toLowerCase();
    if (
      animName !== 'none' &&
      animIter.includes('infinite') &&
      rect.width <= 18 &&
      rect.height <= 18 &&
      radius >= Math.min(rect.width, rect.height) * 0.4
    ) {
      infinitePingDotCount++;
      if (infinitePingDotAtomIds.length < WIRE_CAP_ATOM_IDS) infinitePingDotAtomIds.push(id);
    }

    if (tag === 'H1') {
      const fs = Number.parseFloat(style.fontSize);
      const clampedFs = Number.isFinite(fs) && fs > 0
        ? Math.min(STANDARDS_MAX_FONT_SIZE_PX, round2(fs))
        : 0;
      if (clampedFs > 0 && (h1FontSizePx === undefined || clampedFs > h1FontSizePx)) {
        h1FontSizePx = clampedFs;
        h1TopPx = rect.top;
      }
      if (rect.top < vh * 0.75 && isHorizontallyCentered(rect, vw) && style.textAlign === 'center') {
        centeredHeadline = true;
        if (heroAtomIds.length < 8) heroAtomIds.push(id);
      }
    }

    if ((tag === 'P' || tag === 'DIV') && rect.width >= 200 && style.textAlign === 'center') {
      const childCount = el.children?.length ?? 0;
      if (tag === 'P' || childCount <= 2) {
        const txt = directOwnText(el, scanBudget, ownTextMemo);
        const fullText = (el.textContent ?? '').trim();
        if (
          rect.top < vh * 0.85 &&
          h1TopPx !== undefined &&
          rect.top > h1TopPx &&
          rect.top - h1TopPx < 220 &&
          isHorizontallyCentered(rect, vw) &&
          fullText.length >= 25 &&
          fullText.length <= 260 &&
          childCount <= 2
        ) {
          centeredSubtitle = true;
          if (heroAtomIds.length < 8) heroAtomIds.push(id);
        }
        if (
          tag === 'P' &&
          (txt.length >= 80 || fullText.length >= 100) &&
          rect.height >= 48
        ) {
          centeredLongProseCount++;
          if (centeredLongProseAtomIds.length < WIRE_CAP_ATOM_IDS) {
            centeredLongProseAtomIds.push(id);
          }
        }
      }
    }

    if (rect.top < vh * 0.95 && h1TopPx !== undefined && rect.top > h1TopPx) {
      if (
        (tag === 'DIV' || tag === 'SECTION') &&
        (el.children?.length ?? 0) >= 1 &&
        (el.children?.length ?? 0) <= 3 &&
        isHorizontallyCentered(rect, vw) &&
        rect.height >= 32 &&
        rect.height <= 80
      ) {
        let btnCount = 0;
        const cLen = el.children.length;
        for (let i = 0; i < cLen; i++) {
          if (!scanBudget.tryConsume()) break;
          const ct = (el.children[i].tagName || '').toUpperCase();
          if (ct === 'BUTTON' || ct === 'A') btnCount++;
        }
        if (btnCount >= 1) {
          centeredCtaGroup = true;
          if (heroAtomIds.length < 8) heroAtomIds.push(id);
        }
      }
      if (
        (tag === 'IMG' || tag === 'VIDEO' || tag === 'FIGURE' || (tag === 'DIV' && hasVisualChrome(el as HTMLElement, () => style))) &&
        rect.width >= vw * 0.45 &&
        rect.height >= 180 &&
        isHorizontallyCentered(rect, vw)
      ) {
        centeredPreviewMedia = true;
        if (heroAtomIds.length < 8) heroAtomIds.push(id);
      }
    }

    if (STRUCTURAL_EMOJI_TAGS.has(tag) && !isInsideUgcOrEditor(el)) {
      const own = directOwnText(el, scanBudget, ownTextMemo);
      if (own.length > 0 && own.length <= 64 && hasEmojiGlyph(own)) {
        structuralEmojiCount++;
        if (structuralEmojiAtomIds.length < WIRE_CAP_ATOM_IDS) structuralEmojiAtomIds.push(id);
      }
    }

    if (isCardLikeContainer(el, rect, style)) {
      const isWorkspaceShell =
        tag === 'MAIN' || (rect.width >= vw * 0.72 && rect.height >= vh * 0.65);

      if (radius >= 2 && !isWorkspaceShell) {
        if (radiusSamples.length < WIRE_CAP_RADIUS_SAMPLES) {
          const scopeTokens = resolveSampleScopeTokens(el, id);
          radiusSamples.push({
            atomId: id,
            radiusPx: radius,
            ...(scopeTokens ? { scopeTokens } : {}),
          });
        } else {
          truncated = true;
        }
      }

      const ancestors: CardRecord[] = [];
      let curParent: Element | null = el.parentElement;
      let hops = 0;
      while (curParent && hops < 16) {
        const rec = cardByElement.get(curParent);
        if (rec) ancestors.push(rec);
        curParent = curParent.parentElement;
        hops++;
      }

      if (ancestors.length > 0) {
        const parentCard = ancestors[0];
        const padLeft = Math.max(0, rect.left - parentCard.rect.left);
        const padTop = Math.max(0, rect.top - parentCard.rect.top);
        const paddingPx = round2(Math.min(padLeft, padTop));
        if (parentCard.radius >= 4 && radius >= 4 && paddingPx >= 4 && paddingPx <= 48) {
          if (concentricPairs.length < WIRE_CAP_LIST) {
            const expectedOuter = radius + paddingPx;
            const errorPx = round2(Math.abs(parentCard.radius - expectedOuter));
            concentricPairs.push({
              outerAtomId: parentCard.id,
              innerAtomId: id,
              outerRadiusPx: parentCard.radius,
              innerRadiusPx: radius,
              paddingPx,
              errorPx,
            });
          } else {
            truncated = true;
          }
        }
      }

      const nonShellDepth =
        ancestors.filter((a) => !a.isWorkspaceShell).length + (isWorkspaceShell ? 0 : 1);
      if (nonShellDepth >= 3) {
        if (nestedCardChains.length < WIRE_CAP_NESTED_CHAINS) {
          nestedCardChains.push({
            depth: nonShellDepth,
            atomIds: [...ancestors.reverse().map((a) => a.id), id].slice(0, WIRE_CAP_ATOM_IDS),
            isWorkspaceCanvasShell: isWorkspaceShell,
          });
        } else {
          truncated = true;
        }
      }

      const cardRec: CardRecord = {
        el,
        id,
        rect,
        radius,
        isWorkspaceShell,
        hasLargeMedia: false,
        hasSmallIcon: false,
        hasHeading: false,
      };
      cardByElement.set(el, cardRec);
      if (el.parentElement && !isWorkspaceShell) {
        const siblings = cardParents.get(el.parentElement) ?? [];
        siblings.push(cardRec);
        cardParents.set(el.parentElement, siblings);
      }
    }
  }

  // S5: Isomorphic icon feature cards computed purely from single-pass CardRecord flags!
  const iconCardGroups: IconCardGroupFact[] = [];
  for (const [parentEl, cards] of cardParents.entries()) {
    if (cards.length < 3) continue;
    const widths = cards.map((c) => c.rect.width);
    const avgW = widths.reduce((s, w) => s + w, 0) / widths.length;
    const uniformWidth = widths.every((w) => Math.abs(w - avgW) <= Math.max(12, avgW * 0.12));
    if (!uniformWidth) continue;

    let mediaCards = 0;
    let iconTitleCards = 0;
    for (const card of cards) {
      if (card.hasLargeMedia) mediaCards++;
      else if (card.hasSmallIcon && card.hasHeading) iconTitleCards++;
    }

    const isMediaOrCatalog = mediaCards >= Math.ceil(cards.length / 2);
    if (iconTitleCards >= 3 || isMediaOrCatalog) {
      if (iconCardGroups.length < WIRE_CAP_LIST) {
        iconCardGroups.push({
          groupId: getSelector(parentEl),
          cardCount: isMediaOrCatalog ? cards.length : iconTitleCards,
          isMediaOrCatalog,
          atomIds: cards.map((c) => c.id).slice(0, 12),
        });
      } else {
        truncated = true;
        break;
      }
    }
  }

  if (
    typeof (getSelector as FastSelectorBuilder).wasTruncated === 'function' &&
    (getSelector as FastSelectorBuilder).wasTruncated()
  ) {
    truncated = true;
  }
  if (scanBudget.isTruncated()) {
    truncated = true;
  }
  const budgetCache = cache as { readonly isBudgetExceeded?: () => boolean };
  if (typeof budgetCache.isBudgetExceeded === 'function' && budgetCache.isBudgetExceeded()) {
    truncated = true;
  }

  const heroDetected =
    centeredHeadline ||
    Number(centeredEyebrow) +
      Number(centeredSubtitle) +
      Number(centeredCtaGroup) +
      Number(centeredPreviewMedia) >=
      2;

  return {
    gradientCount,
    gradientSurfaceAtomIds,
    gradientTextCount,
    gradientTextAtomIds,
    stackedGradientButtonCount,
    stackedGradientButtonAtomIds,
    blurOrbCount,
    blurOrbAtomIds,
    restingGlowCount,
    restingGlowAtomIds,
    restingGlowColors,
    nestedCardChains,
    iconCardGroups,
    eyebrowPillCount,
    eyebrowPillAtomIds,
    infinitePingDotCount,
    infinitePingDotAtomIds,
    heroSlots: {
      detected: heroDetected,
      centeredEyebrow,
      centeredHeadline,
      centeredSubtitle,
      centeredCtaGroup,
      centeredPreviewMedia,
      atomIds: heroAtomIds,
    },
    structuralEmojiCount,
    structuralEmojiAtomIds,
    ...(h1FontSizePx !== undefined ? { h1FontSizePx } : {}),
    ...(bodyFontSizePx !== undefined ? { bodyFontSizePx } : {}),
    centeredLongProseCount,
    centeredLongProseAtomIds,
    radiusSamples,
    concentricPairs,
    colorSamples,
    truncated,
    nodesVisited: snapshot.nodesVisited,
  };
}
