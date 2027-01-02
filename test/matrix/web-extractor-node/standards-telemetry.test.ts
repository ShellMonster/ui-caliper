import { describe, expect, it } from 'vitest';
import {
  WIRE_CAP_COLOR_SAMPLES,
  WIRE_CAP_RADIUS_SAMPLES,
} from '../../../src/adapters/web/extractor/page/standards/bounds.js';
import { collectStyleTelemetry } from '../../../src/adapters/web/extractor/page/standards/telemetry.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

describe('standards/telemetry: S1-S10 AI-slop style facts, concentric corners, nested cards, and icon grids', () => {
  it('captures gradients, blur orbs, resting colored glow, hero slots, ping dots, structural emojis, and prose', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ fontSize: '16px', backgroundColor: 'rgb(255, 255, 255)' });

    // Centered eyebrow pill + infinite ping dot inside
    const eyebrow = doc.el('div', {
      id: 'hero-eyebrow',
      text: 'Introducing v3.0',
      rect: makeRect(540, 40, 200, 28),
      style: { backgroundColor: 'rgb(238, 242, 255)', borderRadius: '14px' },
    });
    const pingDot = doc.el('span', {
      id: 'ping-dot',
      rect: makeRect(550, 48, 10, 10),
      style: { borderRadius: '5px', animationName: 'ping', animationIterationCount: 'infinite' },
    });
    eyebrow.append(pingDot);

    // Centered gradient H1 headline
    const h1 = doc.el('h1', {
      id: 'hero-h1',
      text: '🚀 Ship Faster Today',
      rect: makeRect(340, 90, 600, 64),
      style: {
        fontSize: '56px',
        textAlign: 'center',
        backgroundImage: 'linear-gradient(90deg, rgb(99, 102, 241), rgb(236, 72, 153))',
        backgroundClip: 'text',
      },
    });

    // Centered subtitle & long centered prose
    const subtitle = doc.el('p', {
      id: 'hero-sub',
      text: 'Build reliable enterprise workflows in minutes with automated visual verification across every release.',
      rect: makeRect(340, 170, 600, 56),
      style: { textAlign: 'center' },
    });

    // Centered CTA group with gradient button + resting neon glow
    const ctaWrap = doc.el('div', { id: 'hero-cta', rect: makeRect(490, 250, 300, 48) });
    const gradBtn = doc.el('button', {
      id: 'cta-primary',
      text: 'Get Started',
      rect: makeRect(500, 254, 140, 40),
      style: {
        backgroundImage: 'linear-gradient(135deg, rgb(37, 99, 235), rgb(124, 58, 237))',
        boxShadow: '0px 0px 24px rgba(124, 58, 237, 0.5)',
      },
    });
    ctaWrap.append(gradBtn);

    // Centered preview media + ambient blur orb
    const preview = doc.el('img', { id: 'hero-preview', rect: makeRect(240, 330, 800, 320) });
    const blurOrb = doc.el('div', {
      id: 'blur-orb',
      rect: makeRect(100, 100, 240, 240),
      style: { filter: 'blur(48px)', backgroundColor: 'rgba(139, 92, 246, 0.3)' },
    });

    // Emoji inside UGC editor (<textarea> / <code>) MUST NOT count toward structuralEmojiCount!
    const ugcCode = doc.el('code', { id: 'ugc-code', rect: makeRect(20, 700, 200, 24) });
    ugcCode.append(doc.el('span', { text: '🔥 ignored', rect: makeRect(20, 700, 80, 20) }));

    doc.body.append(eyebrow, h1, subtitle, ctaWrap, preview, blurOrb, ugcCode);

    withMockDom(doc, () => {
      const res = collectStyleTelemetry(doc.body as unknown as Element);
      expect(res.truncated).toBe(false);
      expect(res.gradientCount).toBe(2);
      expect(res.gradientTextCount).toBe(1);
      expect(res.gradientTextAtomIds).toEqual(['#hero-h1']);
      expect(res.stackedGradientButtonCount).toBe(1);
      expect(res.blurOrbCount).toBe(1);
      expect(res.restingGlowCount).toBe(1);
      expect(res.restingGlowColors).toEqual(['#7c3aed']);
      expect(res.eyebrowPillCount).toBe(1);
      expect(res.infinitePingDotCount).toBe(1);
      expect(res.structuralEmojiCount).toBe(1);
      expect(res.structuralEmojiAtomIds).toEqual(['#hero-h1']);
      expect(res.centeredLongProseCount).toBe(1);
      expect(res.h1FontSizePx).toBe(56);
      expect(res.bodyFontSizePx).toBe(16);
      expect(res.heroSlots).toMatchObject({
        detected: true,
        centeredEyebrow: true,
        centeredHeadline: true,
        centeredSubtitle: true,
        centeredCtaGroup: true,
        centeredPreviewMedia: true,
      });
    });
  });

  it('tracks concentric corner pairs, depth >= 3 nested card chains, and S5 isomorphic icon vs media card groups', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Depth-3 nested cards (outer 16px, middle 10px at +12px inset, inner 8px at +8px inset)
    const c1 = doc.el('div', {
      id: 'card-l1',
      rect: makeRect(20, 20, 420, 280),
      style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.1)' },
    });
    const c2 = doc.el('div', {
      id: 'card-l2',
      rect: makeRect(32, 32, 380, 220),
      style: { backgroundColor: 'rgb(248, 250, 252)', borderRadius: '10px', borderTopWidth: '1px', borderTopStyle: 'solid' },
    });
    const c3 = doc.el('div', {
      id: 'card-l3',
      rect: makeRect(40, 40, 340, 140),
      style: { backgroundColor: 'rgb(241, 245, 249)', borderRadius: '8px', borderTopWidth: '1px', borderTopStyle: 'solid' },
    });
    c2.append(c3);
    c1.append(c2);

    // S5 isomorphic 3-card icon feature row
    const iconRow = doc.el('section', { id: 'feat-row', rect: makeRect(20, 340, 960, 180) });
    for (let i = 0; i < 3; i++) {
      const fc = doc.el('div', {
        id: `feat-${i}`,
        rect: makeRect(20 + i * 320, 340, 300, 160),
        style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '12px', borderTopWidth: '1px', borderTopStyle: 'solid' },
      });
      fc.append(
        doc.el('svg', { rect: makeRect(36 + i * 320, 356, 24, 24) }),
        doc.el('h3', { text: `Feature ${i}`, rect: makeRect(36 + i * 320, 390, 200, 24) }),
      );
      iconRow.append(fc);
    }

    // 3-card media catalog row (hasLargeMedia >= 96x72 -> isMediaOrCatalog: true)
    const mediaRow = doc.el('section', { id: 'catalog-row', rect: makeRect(20, 540, 960, 200) });
    for (let i = 0; i < 3; i++) {
      const mc = doc.el('div', {
        id: `prod-${i}`,
        rect: makeRect(20 + i * 320, 540, 300, 180),
        style: { backgroundColor: 'rgb(255, 255, 255)', borderRadius: '8px', borderTopWidth: '1px', borderTopStyle: 'solid' },
      });
      mc.append(
        doc.el('img', { rect: makeRect(20 + i * 320, 540, 300, 120) }),
        doc.el('h3', { text: `Product ${i}`, rect: makeRect(36 + i * 320, 670, 200, 24) }),
      );
      mediaRow.append(mc);
    }

    doc.body.append(c1, iconRow, mediaRow);

    withMockDom(doc, () => {
      const atomMap = new WeakMap<Element, { id: string; selector: string; regionId: string }>([
        [c1 as unknown as Element, { id: 'A-1', selector: '#card-l1', regionId: 'main' }],
      ]);
      const res = collectStyleTelemetry(doc.body as unknown as Element, {
        atomByElement: atomMap,
        getScopeTokens: () => ['scope:cards'],
      });

      expect(res.nestedCardChains).toHaveLength(1);
      expect(res.nestedCardChains[0].depth).toBe(3);
      expect(res.nestedCardChains[0].atomIds).toEqual(['#card-l1', '#card-l2', '#card-l3']);

      // Concentric pair c1 (r=16) -> c2 (r=10, pad=12 => expectedOuter=22, errorPx=6)
      const pair12 = res.concentricPairs.find((p) => p.outerAtomId === '#card-l1' && p.innerAtomId === '#card-l2');
      expect(pair12).toEqual({
        outerAtomId: '#card-l1',
        innerAtomId: '#card-l2',
        outerRadiusPx: 16,
        innerRadiusPx: 10,
        paddingPx: 12,
        errorPx: 6,
      });

      expect(res.iconCardGroups).toHaveLength(2);
      expect(res.iconCardGroups[0]).toMatchObject({ groupId: '#feat-row', cardCount: 3, isMediaOrCatalog: false });
      expect(res.iconCardGroups[1]).toMatchObject({ groupId: '#catalog-row', cardCount: 3, isMediaOrCatalog: true });

      const c1Radius = res.radiusSamples.find((s) => s.atomId === '#card-l1');
      expect(c1Radius?.scopeTokens).toContain('scope:cards');
      expect(c1Radius?.scopeTokens).toContain('A-1');
    });
  });

  it('marks truncated=true cleanly at WIRE_CAP_RADIUS_SAMPLES (256) and WIRE_CAP_COLOR_SAMPLES (256) B / B+1 boundaries', () => {
    const buildWithCards = (count: number) => {
      const doc = new MockDocument({ vw: 1280, vh: 800 });
      for (let i = 0; i < count; i++) {
        doc.body.append(doc.el('div', {
          id: `rc-${i}`,
          rect: makeRect(10, 10, 140, 70),
          style: { backgroundColor: 'rgb(59, 130, 246)', borderRadius: '8px' },
        }));
      }
      return withMockDom(doc, () => collectStyleTelemetry(doc.body as unknown as Element, { maxNodes: 600 }));
    };

    const atCap = buildWithCards(WIRE_CAP_RADIUS_SAMPLES);
    expect(atCap.radiusSamples).toHaveLength(WIRE_CAP_RADIUS_SAMPLES);
    expect(atCap.colorSamples).toHaveLength(WIRE_CAP_COLOR_SAMPLES);
    expect(atCap.truncated).toBe(false);

    const overCap = buildWithCards(WIRE_CAP_RADIUS_SAMPLES + 1);
    expect(overCap.radiusSamples).toHaveLength(WIRE_CAP_RADIUS_SAMPLES);
    expect(overCap.colorSamples).toHaveLength(WIRE_CAP_COLOR_SAMPLES);
    expect(overCap.truncated).toBe(true);

    // Null root returns zeroed non-truncated telemetry
    const empty = collectStyleTelemetry(null);
    expect(empty.nodesVisited).toBe(0);
    expect(empty.truncated).toBe(false);
  });
});
