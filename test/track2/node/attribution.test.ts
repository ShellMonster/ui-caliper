import { describe, expect, it } from 'vitest';
import {
  CSS_ROOT_CAUSE_PATTERNS,
  ROOT_CAUSE_CATALOG,
} from '../../../src/core/attribution/catalog.js';
import type { AttributionStyleNode } from '../../../src/core/attribution/patterns.js';
import {
  attachRootCausesToFindings,
  resolveCause,
} from '../../../src/core/attribution/resolve.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
import {
  projectRootCauseHint,
  renderRootCauseHtml,
} from '../../../src/report/dynamic/root-cause.js';
import { makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

function makeNode(
  selector: string,
  overrides: Partial<AttributionStyleNode> = {},
): AttributionStyleNode {
  return {
    selector,
    tag: 'div',
    display: 'block',
    position: 'static',
    minWidth: 'auto',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    flexShrink: '1',
    flexWrap: 'nowrap',
    flexDirection: 'row',
    gridTemplateColumns: 'none',
    lineHeight: '20px',
    paddingTop: '8px',
    paddingBottom: '8px',
    width: '300px',
    height: '40px',
    objectFit: 'fill',
    scrollbarGutter: 'auto',
    fontSize: '14px',
    scrollWidth: 300,
    clientWidth: 300,
    scrollHeight: 40,
    clientHeight: 40,
    ...overrides,
  };
}

describe('CSS Root-Cause Attribution Engine (all 9 patterns)', () => {
  it('registers exactly all 9 contract patterns with autoFix=false', () => {
    expect(CSS_ROOT_CAUSE_PATTERNS).toHaveLength(9);
    for (const id of CSS_ROOT_CAUSE_PATTERNS) {
      expect(ROOT_CAUSE_CATALOG[id].id).toBe(id);
    }
  });

  it('1. flex-min-width-auto-overflow: positive & negative', () => {
    const child = makeNode('.flex-item', { minWidth: 'auto', scrollWidth: 420, clientWidth: 280 });
    const parent = makeNode('.flex-row', { display: 'flex', flexDirection: 'row' });

    const pos = resolveCause({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '.flex-item',
      deltaPx: 140,
      chain: [child, parent],
      lang: 'en',
    });
    expect(pos?.patternId).toBe('flex-min-width-auto-overflow');
    expect(pos?.confidence).toBe('supported');
    expect(pos?.autoFix).toBe(false);

    const neg = resolveCause({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '.flex-item',
      deltaPx: 140,
      chain: [makeNode('.flex-item', { minWidth: '0px', scrollWidth: 420, clientWidth: 280 }), parent],
    });
    expect(neg?.patternId).not.toBe('flex-min-width-auto-overflow');
  });

  it('2. grid-1fr-min-width-auto-overflow: requires authored 1fr (never inferred from computed px alone)', () => {
    const child = makeNode('.grid-item', { minWidth: 'auto', scrollWidth: 500, clientWidth: 320 });
    const gridWithAuthored1fr = makeNode('.grid-wrap', {
      display: 'grid',
      gridTemplateColumns: '320px 320px',
      authoredGridTemplateColumns: '1fr 1fr',
    });

    const pos = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '.grid-item',
      deltaPx: 180,
      chain: [child, gridWithAuthored1fr],
    });
    expect(pos?.patternId).toBe('grid-1fr-min-width-auto-overflow');
    expect(pos?.confidence).toBe('supported');

    const gridComputedOnly = makeNode('.grid-wrap', {
      display: 'grid',
      gridTemplateColumns: '320px 320px',
    });
    expect(
      resolveCause({
        rule: 'horizontal-page-overflow',
        subjectSelector: '.grid-item',
        deltaPx: 180,
        chain: [child, gridComputedOnly],
      }),
    ).toBeUndefined();

    const gridSafe = makeNode('.grid-wrap', {
      display: 'grid',
      gridTemplateColumns: '320px 320px',
      authoredGridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
    });
    expect(
      resolveCause({
        rule: 'horizontal-page-overflow',
        subjectSelector: '.grid-item',
        deltaPx: 180,
        chain: [child, gridSafe],
      }),
    ).toBeUndefined();
  });

  it('3. flex-shrink-crushing: positive & negative', () => {
    const item = makeNode('.action-btn', { flexShrink: '1', scrollWidth: 110, clientWidth: 64 });
    const row = makeNode('.toolbar', { display: 'flex', flexDirection: 'row', flexWrap: 'nowrap' });

    const pos = resolveCause({
      rule: 'control-unexpected-wrap',
      subjectSelector: '.action-btn',
      deltaPx: 1,
      chain: [item, row],
    });
    expect(pos?.patternId).toBe('flex-shrink-crushing');
    expect(pos?.confidence).toBe('supported');

    const neg = resolveCause({
      rule: 'control-unexpected-wrap',
      subjectSelector: '.action-btn',
      deltaPx: 1,
      chain: [makeNode('.action-btn', { flexShrink: '0', scrollWidth: 110, clientWidth: 64 }), row],
    });
    expect(neg).toBeUndefined();
  });

  it('4. vw100-scrollbar-overflow: requires authored 100vw AND matching scrollbar gutter', () => {
    const hero = makeNode('.hero-banner', {
      width: '1280px',
      authoredWidth: '100vw',
      scrollWidth: 1280,
      clientWidth: 1265,
    });

    const pos = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '.hero-banner',
      deltaPx: 15,
      chain: [hero],
      viewportScrollbar: {
        innerWidth: 1280,
        clientWidth: 1265,
        scrollbarWidthPx: 15,
        rootScrollbarGutter: 'auto',
        rootOverflowY: 'auto',
        bodyOverflowY: 'visible',
      },
    });
    expect(pos?.patternId).toBe('vw100-scrollbar-overflow');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'horizontal-page-overflow',
        subjectSelector: '.hero-banner',
        deltaPx: 15,
        chain: [makeNode('.hero-banner', { width: '1280px' })],
        viewportScrollbar: {
          innerWidth: 1280,
          clientWidth: 1265,
          scrollbarWidthPx: 15,
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'auto',
          bodyOverflowY: 'visible',
        },
      }),
    ).toBeUndefined();

    expect(
      resolveCause({
        rule: 'horizontal-page-overflow',
        subjectSelector: '.hero-banner',
        deltaPx: 15,
        chain: [hero],
        viewportScrollbar: {
          innerWidth: 1280,
          clientWidth: 1280,
          scrollbarWidthPx: 0,
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'auto',
          bodyOverflowY: 'visible',
        },
      }),
    ).toBeUndefined();
  });

  it('5. fixed-height-content-clip: positive & negative', () => {
    const box = makeNode('.card-title', {
      height: '32px',
      authoredHeight: '32px',
      overflowY: 'hidden',
      scrollHeight: 54,
      clientHeight: 32,
    });
    const pos = resolveCause({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '.card-title',
      deltaPx: 22,
      chain: [box],
    });
    expect(pos?.patternId).toBe('fixed-height-content-clip');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'content-clipped-or-overflow',
        subjectSelector: '.card-title',
        deltaPx: 22,
        chain: [makeNode('.card-title', { overflowY: 'visible', scrollHeight: 32, clientHeight: 32 })],
      }),
    ).toBeUndefined();
  });

  it('6. non-portal-ancestor-overflow-clip: positive & negative', () => {
    const popover = makeNode('.dropdown-menu', { position: 'absolute' });
    const card = makeNode('.card-shell', { overflow: 'hidden' });
    const pos = resolveCause({
      rule: 'popover-viewport-overflow',
      subjectSelector: '.dropdown-menu',
      deltaPx: 40,
      chain: [popover, card],
    });
    expect(pos?.patternId).toBe('non-portal-ancestor-overflow-clip');
    expect(pos?.culpritSelector).toBe('.card-shell');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'popover-viewport-overflow',
        subjectSelector: '.dropdown-menu',
        deltaPx: 40,
        chain: [makeNode('.dropdown-menu', { position: 'fixed' }), card],
      }),
    ).toBeUndefined();
  });

  it('7. line-height-padding-vertical-drift: positive & contradictory-direction negative', () => {
    const pill = makeNode('.status-pill', {
      paddingTop: '10px',
      paddingBottom: '4px',
      lineHeight: '16px',
      height: '30px',
    });
    const pos = resolveCause({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '.status-pill',
      deltaPx: 4.5,
      chain: [pill],
    });
    expect(pos?.patternId).toBe('line-height-padding-vertical-drift');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'pill-text-vertical-asymmetry',
        subjectSelector: '.status-pill',
        deltaPx: -4.5,
        chain: [pill],
      }),
    ).toBeUndefined();
  });

  it('8. missing-scrollbar-gutter-shift: positive, scrollbar-gutter stable negative, and zero low-contrast-text misattribution', () => {
    const baseSnap: LockShiftSnapshot = {
      url: 'https://example.test/',
      innerWidth: 1280,
      innerHeight: 800,
      clientWidth: 1265,
      scrollbarWidthPx: 15,
      scrollX: 0,
      scrollY: 0,
      direction: 'ltr',
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'auto',
      bodyOverflowY: 'visible',
      landmarks: [
        { selector: 'header', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(0, 0, 1265, 64) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(132.5, 64, 1000, 600) },
      ],
    };
    const openSnap: LockShiftSnapshot = {
      ...baseSnap,
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'header', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(0, 0, 1280, 64) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(140, 64, 1000, 600) },
      ],
    };
    const lockShift = analyzeOverlayScrollLockShift(baseSnap, openSnap, baseSnap, 'en');
    expect(lockShift.detected).toBe(true);
    expect(lockShift.maxShiftPx).toBe(15);

    const pos = resolveCause({
      rule: 'overlay-scroll-lock-shift',
      subjectSelector: 'html',
      deltaPx: 15,
      chain: [],
      lockShift,
      lang: 'en',
    });
    expect(pos?.patternId).toBe('missing-scrollbar-gutter-shift');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'overlay-scroll-lock-shift',
        subjectSelector: 'html',
        deltaPx: 15,
        chain: [],
        lockShift: { ...lockShift, rootScrollbarGutter: 'stable' },
      }),
    ).toBeUndefined();

    // Unrelated low-contrast-text finding NEVER receives missing-scrollbar-gutter-shift attribution!
    const lowContrastAtom = makeFrozenAtom('A-lc', makeBoxRect(10, 10, 80, 24), {
      selector: 'a.muted',
    });
    const decorated = attachRootCausesToFindings(
      [
        {
          id: 'OPT-lc',
          rule: 'low-contrast-text',
          axis: 'optical',
          severity: 'error',
          subject: lowContrastAtom,
          anchor: lowContrastAtom,
          deltaPx: -2.0,
          crossRegion: false,
          message: 'Low contrast',
        },
      ],
      undefined,
      { lockShift, lang: 'en' },
    );
    expect(decorated[0].rootCause).toBeUndefined();
  });

  it('9. missing-object-fit: positive, negative, and HTML escaping', () => {
    const imgNode = makeNode('img.avatar', {
      tag: 'img',
      objectFit: 'fill',
      naturalWidth: 1200,
      naturalHeight: 600,
      width: '200px',
      height: '200px',
      clientWidth: 200,
      clientHeight: 200,
    });
    const pos = resolveCause({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img.avatar',
      deltaPx: 100,
      subjectRect: { width: 200, height: 200 },
      chain: [imgNode],
    });
    expect(pos?.patternId).toBe('missing-object-fit');
    expect(pos?.confidence).toBe('supported');

    expect(
      resolveCause({
        rule: 'image-aspect-distortion',
        subjectSelector: 'img.avatar',
        deltaPx: 100,
        subjectRect: { width: 200, height: 200 },
        chain: [makeNode('img.avatar', { ...imgNode, objectFit: 'cover' })],
      }),
    ).toBeUndefined();

    const subject = makeFrozenAtom('A-1', makeBoxRect(0, 0, 200, 200), {
      selector: 'img[alt="<script>alert(1)</script>"]',
      tag: 'img',
    });
    const decorated = attachRootCausesToFindings(
      [
        {
          id: 'DOM-1',
          rule: 'image-aspect-distortion' as const,
          axis: 'optical' as const,
          severity: 'warn' as const,
          subject,
          anchor: subject,
          deltaPx: 50,
          crossRegion: false,
          message: 'Distorted',
        },
      ],
      {
        targets: [{ selector: subject.selector, ancestorSelectors: [] }],
        nodes: [
          makeNode(subject.selector, {
            tag: 'img',
            objectFit: 'fill',
            naturalWidth: 800,
            naturalHeight: 400,
            clientWidth: 200,
            clientHeight: 200,
          }),
        ],
      },
    );
    expect(decorated[0].rootCause?.patternId).toBe('missing-object-fit');
    const projected = projectRootCauseHint(decorated[0].rootCause!, 'en');
    expect(projected.autoFix).toBe(false);
    const html = renderRootCauseHtml(decorated[0].rootCause!, 'en');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
