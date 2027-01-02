import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  resolveBrandLogo,
  resolveControlAlignment,
  resolveControlIcons,
  resolveFloatingAndEdgeHandle,
  resolveRatingBadge,
  resolveTranslucentOverMedia,
} from '../../../src/adapters/web/extractor/page/project/control.js';
import type { CandidateElement } from '../../../src/adapters/web/extractor/page/sample.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeCand(
  el: MockElement,
  kind: CandidateElement['kind'],
  subKind?: CandidateElement['subKind'],
  extra: Partial<CandidateElement> = {},
): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind,
    subKind,
    rect: toBoxRect(el.rect),
    ...extra,
  } as CandidateElement;
}

describe('project/control: alignment, icons, edge handles, brand logos, rating badges, and translucent-over-media', () => {
  it('resolves vertical-stack & left-aligned controls across flex, split-host, search trigger, menuitem, and pill roles', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const vertBtn = doc.el('button', {
      text: 'Upload',
      rect: makeRect(20, 20, 80, 64),
      style: { display: 'flex', flexDirection: 'column', textAlign: 'center' },
    });
    const splitBtn = doc.el('button', {
      rect: makeRect(120, 20, 200, 36),
      style: { display: 'block', textAlign: 'center' },
    });
    const splitInner = doc.el('div', { rect: makeRect(120, 20, 200, 36), style: { display: 'flex', justifyContent: 'space-between' } });
    splitBtn.append(splitInner);

    const searchBtn = doc.el('button', {
      text: 'Search projects',
      rect: makeRect(20, 100, 200, 36),
      style: { display: 'flex', justifyContent: 'center', textAlign: 'center' },
    });
    const centeredMenuItem = doc.el('button', {
      text: 'Center',
      attrs: { role: 'menuitem' },
      rect: makeRect(20, 150, 120, 32),
      style: { display: 'flex', justifyContent: 'center', textAlign: 'center' },
    });
    const menuBox = doc.el('div', { attrs: { role: 'menu' }, rect: makeRect(20, 200, 180, 120) });
    const menuPill = doc.el('div', {
      text: 'Option A',
      attrs: { role: 'menuitem' },
      rect: makeRect(20, 204, 160, 32),
      style: { textAlign: 'left' },
    });
    menuBox.append(menuPill);

    doc.body.append(vertBtn, splitBtn, searchBtn, centeredMenuItem, menuBox);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(resolveControlAlignment(ctx, makeCand(vertBtn, 'control', 'button'), ctx.getStyle(vertBtn as unknown as Element), 'Upload', false, false, () => false)).toEqual({
        isLeftAlignedContent: undefined,
        isVerticalStackControl: true,
      });
      expect(resolveControlAlignment(ctx, makeCand(splitBtn, 'control', 'button'), ctx.getStyle(splitBtn as unknown as Element), '', false, false, () => false).isLeftAlignedContent).toBe(true);
      expect(resolveControlAlignment(ctx, makeCand(searchBtn, 'control', 'button', { hasDistinctSurface: true }), ctx.getStyle(searchBtn as unknown as Element), 'Search projects', false, false, () => false).isLeftAlignedContent).toBe(true);
      expect(resolveControlAlignment(ctx, makeCand(centeredMenuItem, 'control', 'button'), ctx.getStyle(centeredMenuItem as unknown as Element), 'Center', false, false, () => false).isLeftAlignedContent).toBe(false);
      expect(resolveControlAlignment(ctx, makeCand(menuPill, 'control', 'pill'), ctx.getStyle(menuPill as unknown as Element), 'Option A', false, false, () => false).isLeftAlignedContent).toBe(true);
    });
  });

  it('resolves leading/trailing icons from pseudos (RTL/row-reverse aware), SVG/decor spans, field bg-image, select, and pill badge', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. RTL button with ::before icon (flips to trailing!)
    const rtlBtn = doc.el('button', {
      text: 'Next',
      rect: makeRect(20, 20, 120, 36),
      style: { direction: 'rtl' },
    });
    rtlBtn.pseudoStyles['::before'] = makeStyle({
      content: '""',
      width: '16px',
      height: '16px',
      backgroundImage: 'url(arrow.svg)',
    });

    // 2. Button with leading SVG icon & trailing decorative dot span
    const iconBtn = doc.el('button', { text: 'Filter', rect: makeRect(20, 70, 140, 36) });
    iconBtn.append(
      doc.el('svg', { rect: makeRect(28, 80, 16, 16) }),
      doc.el('span', { rect: makeRect(142, 84, 8, 8), style: { backgroundColor: 'rgb(239, 68, 68)' } }),
    );

    // 3. Field with right-positioned background-image url() & select controlTag
    const bgField = doc.el('input', {
      rect: makeRect(20, 120, 200, 36),
      style: { backgroundImage: 'url(cal.svg)', backgroundPositionX: 'right' },
    });

    // 4. Pill with leading colored badge chip -> forces leadingIcon & forceLeftAligned
    const badgePill = doc.el('button', {
      rect: makeRect(20, 170, 160, 34),
      style: { backgroundColor: 'rgb(255, 255, 255)' },
    });
    badgePill.append(
      doc.el('span', {
        text: 'PRO',
        rect: makeRect(26, 176, 36, 22),
        style: { backgroundColor: 'rgb(37, 99, 235)', borderTopLeftRadius: '6px' },
      }),
    );

    doc.body.append(rtlBtn, iconBtn, bgField, badgePill);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const rRtl = resolveControlIcons(
        ctx,
        makeCand(rtlBtn, 'control', 'button', {
          buttonContent: { text: 'Next', icons: [], textNodes: [], complete: true, iconTextHint: undefined },
        }),
        ctx.getStyle(rtlBtn as unknown as Element),
        false,
      );
      expect(rRtl.hasLeadingIcon).toBe(false);
      expect(rRtl.hasTrailingIcon).toBe(true);

      const rIcons = resolveControlIcons(ctx, makeCand(iconBtn, 'control', 'button'), ctx.getStyle(iconBtn as unknown as Element), false);
      expect(rIcons.hasLeadingIcon).toBe(true);
      expect(rIcons.hasTrailingIcon).toBe(true);

      const rField = resolveControlIcons(
        ctx,
        makeCand(bgField, 'control', 'field', { controlTag: 'select' }),
        ctx.getStyle(bgField as unknown as Element),
        false,
      );
      expect(rField.hasTrailingIcon).toBe(true);

      const rBadge = resolveControlIcons(ctx, makeCand(badgePill, 'control', 'pill'), ctx.getStyle(badgePill as unknown as Element), false);
      expect(rBadge.hasLeadingIcon).toBe(true);
      expect(rBadge.forceLeftAligned).toBe(true);
    });
  });

  it('resolves floating tools, sidebar edge handles, brand logos, rating badges, and translucent controls over media', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Docked left sidebar + collapse edge handle positioned at sidebar right edge (x=240)
    const aside = doc.el('aside', { rect: makeRect(0, 0, 240, 760) });
    const edgeHandle = doc.el('button', {
      rect: makeRect(228, 300, 24, 48),
      style: { position: 'absolute' },
    });
    aside.append(edgeHandle);

    // 2. Fixed bottom-right floating tool button (<=260x260)
    const fabWrap = doc.el('div', { rect: makeRect(1200, 720, 56, 56), style: { position: 'fixed' } });
    const fabBtn = doc.el('button', { text: '?', rect: makeRect(1200, 720, 56, 56) });
    fabWrap.append(fabBtn);

    // 3. Brand logo <a> in header with <svg> only vs <a> with visible text
    const header = doc.el('header', { rect: makeRect(0, 0, 1280, 64) });
    const logoLink = doc.el('a', { attrs: { href: '/' }, rect: makeRect(20, 14, 120, 36) });
    logoLink.append(doc.el('svg', { rect: makeRect(20, 14, 120, 36) }));
    const textNavLink = doc.el('a', { text: 'Pricing', attrs: { href: '/pricing' }, rect: makeRect(160, 14, 80, 36) });
    textNavLink.append(doc.el('svg', { rect: makeRect(160, 20, 16, 16) }));
    header.append(logoLink, textNavLink);

    // 4. Rating badges: Unicode stars, 3 equal compact star SVGs, and wide single SVG with 3 paths
    const starTextPill = doc.el('button', { text: '★★★★☆ 4.2', rect: makeRect(20, 420, 120, 28) });
    const threeSvgPill = doc.el('button', { rect: makeRect(160, 420, 120, 28) });
    for (let i = 0; i < 3; i++) threeSvgPill.append(doc.el('svg', { rect: makeRect(164 + i * 18, 426, 16, 16) }));
    const wideSvgPill = doc.el('button', { rect: makeRect(300, 420, 120, 28) });
    const wideSvg = doc.el('svg', { rect: makeRect(304, 426, 80, 16) });
    wideSvg.append(doc.el('path', { attrs: { d: 'M0 0 L5 5 M10 0 L15 5 M20 0 L25 5' } }));
    wideSvgPill.append(wideSvg);
    const plainPill = doc.el('button', { text: '★ Featured', rect: makeRect(440, 420, 100, 28) });

    // 5. Translucent button over <video> vs blocked by opaque backdrop div
    const videoBg = doc.el('video', { rect: makeRect(20, 500, 400, 240) });
    const opaqueBarrier = doc.el('div', { rect: makeRect(20, 500, 400, 240), style: { backgroundColor: 'rgb(255, 255, 255)' } });
    const glassBtn = doc.el('button', {
      text: 'Play',
      rect: makeRect(180, 600, 80, 40),
      style: { backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    });

    doc.body.append(aside, fabWrap, header, starTextPill, threeSvgPill, wideSvgPill, plainPill, videoBg, opaqueBarrier, glassBtn);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const handleRes = resolveFloatingAndEdgeHandle(
        ctx,
        makeCand(edgeHandle, 'control', 'button', { controlTag: 'icon-button' }),
        ctx.getStyle(edgeHandle as unknown as Element),
        null,
        false,
        false,
        aside as unknown as HTMLElement,
        false,
        false,
      );
      expect(handleRes.isEdgeHandle).toBe(true);

      const fabRes = resolveFloatingAndEdgeHandle(
        ctx,
        makeCand(fabBtn, 'control', 'button'),
        ctx.getStyle(fabBtn as unknown as Element),
        null,
        false,
        false,
        null,
        false,
        false,
      );
      expect(fabRes.isFloatingTool).toBe(true);
      // Corner dismiss buttons short-circuit to empty
      expect(
        resolveFloatingAndEdgeHandle(
          ctx,
          makeCand(fabBtn, 'control', 'button'),
          ctx.getStyle(fabBtn as unknown as Element),
          null,
          false,
          false,
          null,
          false,
          true,
        ),
      ).toEqual({ isFloatingTool: undefined, isEdgeHandle: undefined });

      expect(resolveBrandLogo(ctx, makeCand(logoLink, 'control', 'nav-link'), true, true)).toBe(true);
      expect(resolveBrandLogo(ctx, makeCand(textNavLink, 'control', 'nav-link'), true, true)).toBeUndefined();

      expect(resolveRatingBadge(ctx, makeCand(starTextPill, 'control', 'pill'))).toBe(true);
      expect(resolveRatingBadge(ctx, makeCand(threeSvgPill, 'control', 'pill'))).toBe(true);
      expect(resolveRatingBadge(ctx, makeCand(wideSvgPill, 'control', 'pill'))).toBe(true);
      expect(resolveRatingBadge(ctx, makeCand(plainPill, 'control', 'pill'))).toBeUndefined();

      expect(
        resolveTranslucentOverMedia(ctx, makeCand(glassBtn, 'control', 'button'), ctx.getStyle(glassBtn as unknown as Element), () => [
          glassBtn as unknown as Element,
          videoBg as unknown as Element,
        ]),
      ).toBe(true);
      expect(
        resolveTranslucentOverMedia(ctx, makeCand(glassBtn, 'control', 'button'), ctx.getStyle(glassBtn as unknown as Element), () => [
          glassBtn as unknown as Element,
          opaqueBarrier as unknown as Element,
          videoBg as unknown as Element,
        ]),
      ).toBeUndefined();
    });
  });
});
