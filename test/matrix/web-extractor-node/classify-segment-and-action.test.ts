import { describe, expect, it } from 'vitest';
import {
  isWrappedActionLink,
  looksLikeVisualPill,
  tryClassifyWrappedOrPill,
} from '../../../src/adapters/web/extractor/page/classify/action.js';
import {
  parseStrictAriaHeadingLevel,
  tryClassifyHeading,
} from '../../../src/adapters/web/extractor/page/classify/heading.js';
import { tryClassifyTopNavLink } from '../../../src/adapters/web/extractor/page/classify/nav.js';
import {
  isSegmentedTrack,
  tryClassifySegmented,
} from '../../../src/adapters/web/extractor/page/classify/segment.js';
import { tryClassifyTable } from '../../../src/adapters/web/extractor/page/classify/table.js';
import {
  createExtractorContext,
  type CandidateElement,
} from '../../../src/adapters/web/extractor/page/context.js';
import { createTextReader } from '../../../src/adapters/web/extractor/page/read/text.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

const BORDER_STYLE = {
  borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
  borderBottomColor: 'rgb(203, 213, 225)', borderLeftColor: 'rgb(203, 213, 225)',
};

describe('classify/segment: segmented track recognition and anti-toolbar-merge redlines', () => {
  it('enforces track dimension knife-edges (height 24..46, width >= 48) and rejects toolbar/menubar roles', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const makeTrack = (w: number, h: number, role = 'tablist') => {
      const track = doc.el('div', {
        attrs: { role },
        rect: makeRect(20, 20, w, h),
        style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(241, 245, 249)' },
      });
      const half = Math.floor(w / 2);
      track.append(
        doc.el('button', { text: 'Day', attrs: { 'aria-selected': 'true' }, rect: makeRect(20, 20, half, h), style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '4px' } }),
        doc.el('button', { text: 'Week', attrs: { 'aria-selected': 'false' }, rect: makeRect(20 + half, 20, w - half, h) }),
      );
      doc.body.append(track);
      return track;
    };

    const tooShort = makeTrack(120, 23);
    const minH = makeTrack(120, 24);
    const maxH = makeTrack(120, 46);
    const tooTall = makeTrack(120, 47);
    const tooNarrow = makeTrack(47, 32);
    const minW = makeTrack(48, 32);
    const toolbar = makeTrack(120, 32, 'toolbar');
    const menubar = makeTrack(120, 32, 'menubar');
    const singleChild = doc.el('div', { attrs: { role: 'tablist' }, rect: makeRect(20, 20, 120, 32), style: { ...BORDER_STYLE, borderRadius: '6px' } });
    singleChild.append(doc.el('button', { text: 'Only', rect: makeRect(20, 20, 120, 32) }));
    doc.body.append(singleChild);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, tooShort as unknown as HTMLElement, tooShort.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, minH as unknown as HTMLElement, minH.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, maxH as unknown as HTMLElement, maxH.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, tooTall as unknown as HTMLElement, tooTall.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, tooNarrow as unknown as HTMLElement, tooNarrow.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, minW as unknown as HTMLElement, minW.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, toolbar as unknown as HTMLElement, toolbar.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, menubar as unknown as HTMLElement, menubar.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, singleChild as unknown as HTMLElement, singleChild.rect)).toBe(false);
      // remainingDomBudget = 1 caps maxChildren below 2 -> false
      expect(isSegmentedTrack(ctx, minH as unknown as HTMLElement, minH.rect, 1)).toBe(false);
      expect(isSegmentedTrack(ctx, minH as unknown as HTMLElement, minH.rect, 2)).toBe(true);
    });
  });

  it('rejects equal-width adjacent command buttons without selection semantics and accepts role=group aria-pressed', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Plain adjacent command buttons (Save + Cancel) with independent rounded surfaces -> MUST NOT merge!
    const cmdBar = doc.el('div', {
      rect: makeRect(20, 20, 200, 36),
      style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(248, 250, 252)' },
    });
    cmdBar.append(
      doc.el('button', { text: 'Cancel', rect: makeRect(20, 20, 100, 36), style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(255, 255, 255)' } }),
      doc.el('button', { text: 'Save', attrs: { type: 'submit' }, rect: makeRect(120, 20, 100, 36), style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(37, 99, 235)' } }),
    );

    // 3 equal-width plain buttons with NO selection semantics and NO single active fill -> MUST NOT merge!
    const threePlain = doc.el('div', {
      rect: makeRect(20, 70, 240, 36),
      style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(241, 245, 249)' },
    });
    threePlain.append(
      doc.el('button', { text: 'Cut', rect: makeRect(20, 70, 80, 36), style: { backgroundColor: 'rgba(0,0,0,0)' } }),
      doc.el('button', { text: 'Copy', rect: makeRect(100, 70, 80, 36), style: { backgroundColor: 'rgba(0,0,0,0)' } }),
      doc.el('button', { text: 'Paste', rect: makeRect(180, 70, 80, 36), style: { backgroundColor: 'rgba(0,0,0,0)' } }),
    );

    // Two active fills simultaneously -> ambiguous, NOT segmented
    const twoActive = doc.el('div', {
      rect: makeRect(20, 120, 240, 36),
      style: { ...BORDER_STYLE, borderRadius: '6px', backgroundColor: 'rgb(241, 245, 249)' },
    });
    twoActive.append(
      doc.el('button', { text: 'A', rect: makeRect(20, 120, 80, 36), style: { backgroundColor: 'rgb(255,255,255)', borderRadius: '4px' } }),
      doc.el('button', { text: 'B', rect: makeRect(100, 120, 80, 36), style: { backgroundColor: 'rgb(255,255,255)', borderRadius: '4px' } }),
      doc.el('button', { text: 'C', rect: makeRect(180, 120, 80, 36), style: { backgroundColor: 'rgba(0,0,0,0)' } }),
    );

    // role="group" with aria-pressed buttons (radius=2px isolates group branch): tight gap <= 6 passes, gap = 7 fails
    const makePressedGroup = (gap: number) => {
      const grp = doc.el('div', {
        attrs: { role: 'group' },
        rect: makeRect(20, 180, 160 + gap, 34),
        style: { ...BORDER_STYLE, borderRadius: '2px' },
      });
      grp.append(
        doc.el('button', { text: 'B', attrs: { 'aria-pressed': 'true' }, rect: makeRect(20, 180, 80, 34) }),
        doc.el('button', { text: 'I', attrs: { 'aria-pressed': 'false' }, rect: makeRect(100 + gap, 180, 80, 34) }),
      );
      doc.body.append(grp);
      return grp;
    };
    const tightGroup = makePressedGroup(6);
    const looseGroup = makePressedGroup(7);

    // No border/bg/shadow -> false even with role=tablist
    const bareTrack = doc.el('div', {
      attrs: { role: 'tablist' },
      rect: makeRect(20, 230, 160, 34),
      style: { backgroundColor: 'rgb(255, 255, 255)' }, // matches solid body backdrop!
    });
    bareTrack.append(
      doc.el('button', { text: '1', rect: makeRect(20, 230, 80, 34) }),
      doc.el('button', { text: '2', rect: makeRect(100, 230, 80, 34) }),
    );

    doc.body.append(cmdBar, threePlain, twoActive, bareTrack);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, cmdBar as unknown as HTMLElement, cmdBar.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, threePlain as unknown as HTMLElement, threePlain.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, twoActive as unknown as HTMLElement, twoActive.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, tightGroup as unknown as HTMLElement, tightGroup.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, looseGroup as unknown as HTMLElement, looseGroup.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, bareTrack as unknown as HTMLElement, bareTrack.rect)).toBe(false);
    });
  });

  it('recognizes compact numeric steppers, tiled wide tracks, rounded link pill tracks, and rejects nav/loose tracks', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // 3-child numeric stepper (width <= 180, height <= 42, middle text <= 6)
    const stepper = doc.el('div', {
      rect: makeRect(20, 20, 120, 34),
      style: { ...BORDER_STYLE, borderRadius: '4px' },
    });
    stepper.append(
      doc.el('button', { text: '-', rect: makeRect(20, 20, 34, 34) }),
      doc.el('span', { text: '42', rect: makeRect(54, 20, 52, 34) }),
      doc.el('button', { text: '+', rect: makeRect(106, 20, 34, 34) }),
    );
    const wideStepper = doc.el('div', {
      rect: makeRect(20, 70, 181, 34),
      style: { ...BORDER_STYLE, borderRadius: '4px' },
    });
    wideStepper.append(
      doc.el('button', { text: '-', rect: makeRect(20, 70, 40, 34) }),
      doc.el('span', { text: '42', rect: makeRect(60, 70, 81, 34) }),
      doc.el('button', { text: '+', rect: makeRect(141, 70, 40, 34) }),
    );

    // Wide tiled radiogroup (>480px) passes via tilesTrack (sum widths >= 0.9 * trackW, <= 12 children, not in nav)
    const wideTrack = doc.el('div', {
      attrs: { role: 'radiogroup' },
      rect: makeRect(20, 120, 600, 36),
      style: { ...BORDER_STYLE, overflowX: 'hidden', borderRadius: '4px' },
    });
    for (let i = 0; i < 6; i++) {
      wideTrack.append(doc.el('button', { text: `M${i}`, rect: makeRect(20 + i * 100, 120, 100, 36) }));
    }

    // Same wide track inside <nav> fails tilesTrack()
    const navWrap = doc.el('nav');
    const navWideTrack = doc.el('div', {
      attrs: { role: 'radiogroup' },
      rect: makeRect(20, 170, 600, 36),
      style: { ...BORDER_STYLE, overflowX: 'hidden', borderRadius: '4px' },
    });
    for (let i = 0; i < 6; i++) {
      navWideTrack.append(doc.el('button', { text: `N${i}`, rect: makeRect(20 + i * 100, 170, 100, 36) }));
    }
    navWrap.append(navWideTrack);

    // Rounded A/BUTTON pill track (radius >= 6, gap <= 12, active child radius >= 4)
    const pillTrack = doc.el('div', {
      rect: makeRect(20, 220, 220, 36),
      style: { backgroundColor: 'rgb(241, 245, 249)', borderRadius: '8px' },
    });
    pillTrack.append(
      doc.el('a', { text: 'Monthly', attrs: { href: '#m' }, rect: makeRect(24, 224, 100, 28), style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '6px' } }),
      doc.el('a', { text: 'Yearly', attrs: { href: '#y' }, rect: makeRect(134, 224, 100, 28), style: { backgroundColor: 'rgba(0, 0, 0, 0)' } }),
    );
    // Same pill track but active child radius < 4 -> fails hasSelection(true)
    const sharpActivePill = doc.el('div', {
      rect: makeRect(20, 270, 220, 36),
      style: { backgroundColor: 'rgb(241, 245, 249)', borderRadius: '8px' },
    });
    sharpActivePill.append(
      doc.el('a', { text: 'Monthly', attrs: { href: '#m' }, rect: makeRect(24, 274, 100, 28), style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '2px' } }),
      doc.el('a', { text: 'Yearly', attrs: { href: '#y' }, rect: makeRect(134, 274, 100, 28), style: { backgroundColor: 'rgba(0, 0, 0, 0)' } }),
    );

    // Row misalignment (vDiff > 4) or gapX > 2 on button track fails tight row check
    const misalignedTrack = doc.el('div', {
      attrs: { role: 'tablist' },
      rect: makeRect(20, 320, 200, 36),
      style: { ...BORDER_STYLE, borderRadius: '4px' },
    });
    misalignedTrack.append(
      doc.el('button', { text: 'A', rect: makeRect(20, 320, 90, 30) }),
      doc.el('button', { text: 'B', rect: makeRect(115, 320, 90, 30) }), // gapX = 5 > 2
    );

    doc.body.append(stepper, wideStepper, wideTrack, navWrap, pillTrack, sharpActivePill, misalignedTrack);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, stepper as unknown as HTMLElement, stepper.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, wideStepper as unknown as HTMLElement, wideStepper.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, wideTrack as unknown as HTMLElement, wideTrack.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, navWideTrack as unknown as HTMLElement, navWideTrack.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, pillTrack as unknown as HTMLElement, pillTrack.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, sharpActivePill as unknown as HTMLElement, sharpActivePill.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, misalignedTrack as unknown as HTMLElement, misalignedTrack.rect)).toBe(false);

      const segSet = new Set<HTMLElement>();
      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      expect(tryClassifySegmented(ctx, pillTrack as unknown as HTMLElement, pillTrack.rect, segSet, seen, cands)).toBe(true);
      expect(tryClassifySegmented(ctx, pillTrack as unknown as HTMLElement, pillTrack.rect, segSet, seen, cands)).toBe(true);
      expect(cands).toHaveLength(1);
      expect(cands[0].subKind).toBe('segmented');
    });
  });
});

describe('classify/action, heading, table, and nav: pills, wrapped links, headings, tables, top nav', () => {
  it('classifies visual pills (including rotated badges via offset dimensions) and wrapped 2-line action links', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const pill = doc.el('span', {
      text: 'Active',
      rect: makeRect(20, 20, 68, 24),
      style: { backgroundColor: 'rgb(220, 252, 231)', borderRadius: '12px' },
    });
    // Rotated badge: bounding rect is inflated (55x55 > 44), but offset dimensions (60x22) pass!
    const rotatedBadge = doc.el('span', {
      text: 'NEW',
      rect: makeRect(100, 20, 55, 55),
      style: { backgroundColor: 'rgb(254, 226, 226)', borderRadius: '6px', transform: 'matrix(0.707, 0.707, -0.707, 0.707, 0, 0)' },
    });
    rotatedBadge.offsetWidth = 60;
    rotatedBadge.offsetHeight = 22;

    // Circular 2-char avatar dot excluded
    const avatarDot = doc.el('span', {
      text: 'AB',
      rect: makeRect(180, 20, 32, 32),
      style: { backgroundColor: 'rgb(59, 130, 246)', borderRadius: '16px' },
    });

    // Wrapped 2-line CTA link (height 45..88, centered, padding >= 6/3, 2 text lines)
    const wrappedCta = doc.el('a', {
      attrs: { href: '/upgrade' },
      rect: makeRect(20, 80, 120, 56),
      style: {
        display: 'inline-flex', textAlign: 'center', backgroundColor: 'rgb(37, 99, 235)',
        paddingLeft: '12px', paddingRight: '12px', paddingTop: '8px', paddingBottom: '8px',
      },
    });
    wrappedCta.append(new MockText('Upgrade Plan', { clientRects: [makeRect(32, 88, 90, 18), makeRect(32, 110, 80, 18)] }));

    // Pill inside already-recorded button is suppressed
    const hostBtn = doc.el('button', { rect: makeRect(20, 160, 140, 36) });
    const innerPill = doc.el('span', {
      text: 'Beta',
      rect: makeRect(80, 166, 48, 22),
      style: { backgroundColor: 'rgb(224, 231, 255)', borderRadius: '11px' },
    });
    hostBtn.append(innerPill);

    doc.body.append(pill, rotatedBadge, avatarDot, wrappedCta, hostBtn);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const textReader = createTextReader(ctx);
      expect(looksLikeVisualPill(ctx, pill as unknown as HTMLElement, pill.rect, pill.styleObj)).toBe(true);
      expect(looksLikeVisualPill(ctx, rotatedBadge as unknown as HTMLElement, rotatedBadge.rect, rotatedBadge.styleObj)).toBe(true);
      expect(looksLikeVisualPill(ctx, avatarDot as unknown as HTMLElement, avatarDot.rect, avatarDot.styleObj)).toBe(false);
      expect(isWrappedActionLink(ctx, textReader, wrappedCta as unknown as HTMLElement, wrappedCta.rect, wrappedCta.styleObj)).toBe(true);

      const seen = new Set<HTMLElement>([hostBtn as unknown as HTMLElement]);
      const segSet = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      expect(tryClassifyWrappedOrPill(ctx, textReader, wrappedCta as unknown as HTMLElement, wrappedCta.rect, wrappedCta.styleObj, segSet, seen, cands)).toBe(true);
      expect(cands[0].isWrappedActionLink).toBe(true);
      expect(tryClassifyWrappedOrPill(ctx, textReader, pill as unknown as HTMLElement, pill.rect, pill.styleObj, segSet, seen, cands)).toBe(true);
      expect(cands[1].controlTag).toBe('pill');
      // Inner pill inside recorded button returns true (handled) without pushing a duplicate candidate
      expect(tryClassifyWrappedOrPill(ctx, textReader, innerPill as unknown as HTMLElement, innerPill.rect, innerPill.styleObj, segSet, seen, cands)).toBe(true);
      expect(cands).toHaveLength(2);
    });
  });

  it('parses strict ARIA heading levels, classifies headings/tables, and recognizes structural top nav links', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const h1 = doc.el('h1', { text: 'Overview', rect: makeRect(20, 20, 200, 32) });
    const ariaH = doc.el('div', { text: 'Reports', attrs: { role: 'heading', 'aria-level': '2' }, rect: makeRect(20, 60, 180, 26) });
    const badAriaH = doc.el('div', { text: 'Bad', attrs: { role: 'heading', 'aria-level': '2.5' }, rect: makeRect(20, 90, 180, 26) });
    const tbl = doc.el('table', { rect: makeRect(20, 140, 600, 200) });
    const tinyTbl = doc.el('table', { rect: makeRect(20, 360, 120, 40) });

    // Structural top nav bar (no <nav> tag, 4 horizontally aligned short links at top <= 140px)
    const topBar = doc.el('div', { rect: makeRect(0, 0, 1280, 56) });
    const links = ['Home', 'Docs', 'Blog', 'Pricing'].map((label, i) => {
      const a = doc.el('a', { text: label, attrs: { href: `/${label.toLowerCase()}` }, rect: makeRect(40 + i * 90, 16, 70, 24) });
      a.pseudoStyles['::before'] = makeStyle({ content: '""', borderRadius: '6px' });
      topBar.append(a);
      return a;
    });
    // Link inside <footer> is rejected
    const footer = doc.el('footer', { rect: makeRect(0, 700, 1280, 80) });
    const footLink = doc.el('a', { text: 'Terms', attrs: { href: '/terms' }, rect: makeRect(40, 20, 60, 20) });
    footer.append(footLink);

    doc.body.append(h1, ariaH, badAriaH, tbl, tinyTbl, topBar, footer);

    expect(parseStrictAriaHeadingLevel(ariaH as unknown as Element)).toBe(2);
    expect(parseStrictAriaHeadingLevel(badAriaH as unknown as Element)).toBeUndefined();

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const textReader = createTextReader(ctx);
      const seen = new Set<HTMLElement>();
      const segSet = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];

      expect(tryClassifyHeading(h1 as unknown as HTMLElement, h1.rect, seen, cands)).toBe(true);
      expect(tryClassifyHeading(ariaH as unknown as HTMLElement, ariaH.rect, seen, cands)).toBe(true);
      expect(tryClassifyHeading(badAriaH as unknown as HTMLElement, badAriaH.rect, seen, cands)).toBe(false);
      expect(tryClassifyTable(tbl as unknown as HTMLElement, tbl.rect, seen, cands)).toBe(true);
      expect(tryClassifyTable(tinyTbl as unknown as HTMLElement, tinyTbl.rect, seen, cands)).toBe(true);
      expect(cands.map((c) => c.kind)).toEqual(['heading', 'heading', 'table']);

      expect(tryClassifyTopNavLink(ctx, textReader, links[0] as unknown as HTMLElement, links[0].rect, links[0].styleObj, segSet, seen, cands)).toBe(true);
      expect(cands[3].subKind).toBe('nav-link');
      expect(cands[3].borderRadiusPx).toBe(6);
      expect(tryClassifyTopNavLink(ctx, textReader, footLink as unknown as HTMLElement, footLink.rect, footLink.styleObj, segSet, seen, cands)).toBe(false);
    });
  });
});
