import { describe, expect, it } from 'vitest';
import { extractActionBarsFromContainer } from '../../../src/adapters/web/extractor/page/standards/action-bars.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

function allDesc(root: MockElement): Element[] {
  const out: Element[] = [];
  const walk = (el: MockElement) => {
    for (const c of el.children) {
      out.push(c as unknown as Element);
      walk(c);
    }
  };
  walk(root);
  return out;
}

function runBar(
  doc: MockDocument,
  container: MockElement,
  kind: 'drawer' | 'modal' | 'page-form' = 'page-form',
  getScopes?: (el: Element) => readonly string[] | undefined,
) {
  return withMockDom(doc, () =>
    extractActionBarsFromContainer(
      container as unknown as Element,
      kind,
      allDesc(container),
      doc.makeCache(),
      (el) => `#${el.id || el.tagName.toLowerCase()}`,
      getScopes,
    ),
  );
}

describe('standards/action-bars knife-edges C: footer dividers, sibling footers, row ranking, zones, and slot math', () => {
  it('locks footer divider (0.78 width, 0.5px border, 64px dist) and non-scrolling footer sibling (0.7w, 56px, 120h, 0.5 top)', () => {
    // Base container: 500x500 at (200, 100) => bottom=600, midY=350.
    // Input ends at y=480; button at top=500..536 (distAfter=20, distToBottom=64 > 48 => inline-form UNLESS dedicated footer!)
    const testDivider = (ancW: number, borderTopWidth: string, btnBottom: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('form', { id: 'fd', rect: makeRect(200, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      c.append(d.el('input', { rect: makeRect(220, btnBottom - 92, 200, 36) })); // distAfter = 20
      const foot = d.el('div', {
        rect: makeRect(200, btnBottom - 44, ancW, 44),
        style: { borderTopWidth, borderTopStyle: 'solid' },
      });
      // Give foot height=140 so footerSiblingCandidate (<=120) does NOT also trigger!
      foot.rect = makeRect(200, btnBottom - 140, ancW, 140);
      foot.append(d.el('button', { id: 'b', text: 'Save', rect: makeRect(220, btnBottom - 36, 90, 36) }));
      c.append(foot);
      d.body.append(c);
      return runBar(d, c, 'page-form')!.physicalSlot;
    };
    // Exact 0.78*500=390, borderTopWidth=0.5px, cBottom-bottom=64 (600-536=64) => footer-left
    expect(testDivider(390, '0.5px', 536)).toBe('footer-left');
    expect(testDivider(389, '0.5px', 536)).toBe('inline-form-left');
    expect(testDivider(390, '0.48px', 536)).toBe('inline-form-left');
    expect(testDivider(390, '0.52px', 536)).toBe('footer-left');
    expect(testDivider(390, '0.5px', 535)).toBe('inline-form-left'); // distToBottom = 65 > 64
    expect(testDivider(390, '0.5px', 540)).toBe('footer-left'); // distToBottom = 60 <= 64 (kills 64->58)

    // Non-scrolling footer sibling: ar.width>=0.7*500=350, cBottom-bottom<=56, ar.height<=120, ar.top>=100+250=350
    const testSibling = (ancW: number, ancH: number, ancTop: number, btnBottom: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('form', { id: 'fs', rect: makeRect(200, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      c.append(d.el('input', { rect: makeRect(220, btnBottom - 92, 200, 36) }));
      const foot = d.el('div', { rect: makeRect(200, ancTop, ancW, ancH) });
      foot.append(d.el('button', { id: 'b', text: 'Save', rect: makeRect(220, btnBottom - 36, 90, 36) }));
      c.append(foot);
      d.body.append(c);
      return runBar(d, c, 'page-form')!.physicalSlot;
    };
    expect(testSibling(350, 120, 440, 544)).toBe('footer-left'); // distToBottom=56, h=120, w=350, top>=350
    expect(testSibling(349, 120, 440, 544)).toBe('inline-form-left');
    expect(testSibling(350, 120, 440, 543)).toBe('inline-form-left'); // distToBottom=57 > 56 (kills 56->62)
    expect(testSibling(350, 120, 440, 547)).toBe('footer-left'); // distToBottom=53 <= 56 (kills 56->50)
    expect(testSibling(350, 121, 440, 544)).toBe('inline-form-left'); // h=121 > 120 (kills 120->132)
    expect(testSibling(350, 115, 440, 544)).toBe('footer-left'); // h=115 <= 120 (kills 120->108)
    expect(testSibling(350, 100, 350, 544)).toBe('footer-left'); // top === cTop + cH*0.5
    expect(testSibling(350, 100, 349, 544)).toBe('inline-form-left'); // top < cTop + cH*0.5
  });

  it('locks row clustering exact 0.6 overlap, inHeader/belowFields edges, multi-row sort ranking, and inline-form 0..64 / >48', () => {
    // 1. Exact overlap = minH * 0.6 (30 * 0.6 = 18) merges into 2-button row; unsorted buttons sort deterministically
    const dCl = new MockDocument({ vw: 1280, vh: 800 });
    const cCl = dCl.el('div', { id: 'cl', rect: makeRect(100, 100, 500, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
    // Put right button first, higher-top row second
    cCl.append(
      dCl.el('button', { id: 'r2', text: 'Two', rect: makeRect(320, 332, 80, 30) }),
      dCl.el('button', { id: 'r1', text: 'One', rect: makeRect(220, 320, 80, 30) }), // overlap = 350-332 = 18 === 0.6*30
    );
    dCl.body.append(cCl);
    const rCl = runBar(dCl, cCl, 'modal')!;
    expect(rCl.buttonCount).toBe(2);
    expect(rCl.atomIds).toEqual(['#r1', '#r2']);

    // 2. Multi-button header row beats 1-button footer row (both DOM orders), and lower 2-button row beats upper 2-button row
    const testMultiBeatsSingle = (multiFirst: boolean) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('div', { id: 'ms', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      const hdrA = d.el('button', { id: 'ha', text: 'A', rect: makeRect(400, 120, 80, 36) });
      const hdrB = d.el('button', { id: 'hb', text: 'B', rect: makeRect(490, 120, 80, 36) });
      const foot1 = d.el('button', { id: 'f1', text: 'F', rect: makeRect(490, 540, 80, 36) });
      if (multiFirst) c.append(hdrA, hdrB, foot1);
      else c.append(foot1, hdrA, hdrB);
      d.body.append(c);
      return runBar(d, c, 'modal')!;
    };
    expect(testMultiBeatsSingle(true).buttonCount).toBe(2);
    expect(testMultiBeatsSingle(false).buttonCount).toBe(2);

    const dLower = new MockDocument({ vw: 1280, vh: 800 });
    const cLower = dLower.el('div', { id: 'lw', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
    cLower.append(
      dLower.el('button', { id: 'up1', text: 'U1', rect: makeRect(200, 300, 80, 36) }),
      dLower.el('button', { id: 'up2', text: 'U2', rect: makeRect(300, 300, 80, 36) }),
      dLower.el('button', { id: 'dn1', text: 'D1', rect: makeRect(200, 520, 80, 36) }),
      dLower.el('button', { id: 'dn2', text: 'D2', rect: makeRect(300, 520, 80, 36) }),
    );
    dLower.body.append(cLower);
    expect(runBar(dLower, cLower, 'modal')!.atomIds).toEqual(['#dn1', '#dn2']);

    // 3. Exact inHeader bottom = cTop + 96 (when cH=500 -> min(96,110)=96) & belowFields top = maxFieldBottom - 4
    const dHdr = new MockDocument({ vw: 1280, vh: 800 });
    const cHdr = dHdr.el('div', { id: 'hd', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
    cHdr.append(
      dHdr.el('input', { rect: makeRect(120, 300, 200, 36) }), // below header
      dHdr.el('button', { id: 'hb', text: 'Hdr', rect: makeRect(490, 160, 80, 36) }), // bottom = 196 === 100+96
    );
    dHdr.body.append(cHdr);
    expect(runBar(dHdr, cHdr, 'modal')!.physicalSlot).toBe('header-right');

    // Exact belowFields top = maxFieldBottom - 4 (336 - 4 = 332 -> accepted; 331 -> rejected!)
    const testBelow = (btnTop: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('form', { id: 'bf', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      c.append(
        d.el('input', { rect: makeRect(120, 300, 200, 36) }), // bottom = 336
        d.el('button', { id: 'bb', text: 'Go', rect: makeRect(120, btnTop, 80, 36) }),
      );
      d.body.append(c);
      return runBar(d, c, 'page-form');
    };
    expect(testBelow(332)).not.toBeNull();
    expect(testBelow(331)).toBeNull();
    // Exact inline-form edges: distAfterFields=0 (top=336) => inline-form; distAfterFields=-1 (top=335) => footer
    expect(testBelow(336)!.physicalSlot).toBe('inline-form-left');
    expect(testBelow(335)!.physicalSlot).toBe('footer-left');

    // Exact distToBottom > 48: cBottom=600 -> btnBottom=551 (distToBottom=49) & 548 (52) => inline-form; btnBottom=552 (48) & 555 (45) => footer
    const testDistBot = (btnBottom: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('form', { id: 'db', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      c.append(
        d.el('input', { rect: makeRect(120, btnBottom - 80, 200, 36) }), // distAfter = 8
        d.el('button', { id: 'bb', text: 'Go', rect: makeRect(120, btnBottom - 36, 80, 36) }),
      );
      d.body.append(c);
      return runBar(d, c, 'page-form')!.physicalSlot;
    };
    expect(testDistBot(551)).toBe('inline-form-left'); // distToBot=49 > 48
    expect(testDistBot(548)).toBe('inline-form-left'); // distToBot=52 > 48 (kills 48->53)
    expect(testDistBot(552)).toBe('footer-left'); // distToBot=48 NOT > 48 (kills > -> >=)
    expect(testDistBot(555)).toBe('footer-left'); // distToBot=45 <= 48 (kills 48->43)
  });

  it('locks split-between, stretch 0.85/0.72, center 24px/centerTol, left/right edgeTol+24, tie fallback, gapPx, and empty scopeTokens', () => {
    // Container width=500 at x=[100..600]: edgeTol=max(48, 60)=60, centerTol=max(24, 40)=40
    const makeSlotDoc = (buttons: Array<{ id: string; x: number; w: number }>, padX = 0) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('div', {
        id: 'sl',
        rect: makeRect(100, 100, 500, 300),
        style: { backgroundColor: 'rgb(255,255,255)', paddingLeft: `${padX}px`, paddingRight: `${padX}px` },
      });
      for (const b of buttons) {
        c.append(d.el('button', { id: b.id, text: b.id, rect: makeRect(b.x, 340, b.w, 36) }));
      }
      d.body.append(c);
      return runBar(d, c, 'modal', () => [])!;
    };

    // 1. Exact split-between: maxInternalGap = 125 (0.25*500), dLeft = 60 (=edgeTol), dRight = 60 (=edgeTol)
    const splitExact = makeSlotDoc([{ id: 's1', x: 160, w: 127 }, { id: 's2', x: 412, w: 128 }]); // gap=412-287=125, dLeft=60, dRight=60
    expect(splitExact.physicalSlot).toBe('footer-between');
    expect(splitExact.gapPx).toBe(125);
    expect(splitExact.scopeTokens).toBeUndefined(); // empty [] omitted!

    // 2. 3-button row with gaps 10 and 24 -> gapPx reports minInternalGap = 10
    const threeGap = makeSlotDoc([{ id: 'g1', x: 120, w: 60 }, { id: 'g2', x: 190, w: 60 }, { id: 'g3', x: 274, w: 60 }]);
    expect(threeGap.gapPx).toBe(10);

    // 3. Exact stretch: clusterW = innerWidth * 0.85 (padX=50 -> innerWidth=400 -> clusterW=340) & 0.72*500=360 with dLeft=60, dRight=80? No, dLeft=60, dRight=60 -> w=380; for exact 360 use dLeft=60, dRight=80? Need both<=60 so use container w=500, x=160..520 -> dLeft=60, dRight=80 fails; use cW=500, padX=0, dLeft=60, dRight=60 -> clusterW=380>=360, or padX=0 & cW=400 (edgeTol=48): dLeft=48, dRight=48 -> clusterW=304 (76%), wait exact 72% with dLeft+dRight=28% needs edgeTol>=14% -> cW=300 (edgeTol=48 = 16%!): dLeft=42, dRight=42 -> clusterW=216 = 0.72*300!
    expect(makeSlotDoc([{ id: 'st1', x: 180, w: 340 }], 50).physicalSlot).toBe('footer-stretch'); // 340 === 0.85 * 400
    const dSt72 = new MockDocument({ vw: 1280, vh: 800 });
    const cSt72 = dSt72.el('div', { id: 's72', rect: makeRect(100, 100, 300, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
    cSt72.append(dSt72.el('button', { id: 'b', text: 'Go', rect: makeRect(142, 240, 216, 36) })); // dL=42<=48, dR=42<=48, 216===0.72*300
    dSt72.body.append(cSt72);
    expect(runBar(dSt72, cSt72, 'modal')!.physicalSlot).toBe('footer-stretch');

    // 4. Centering edges: |dLeft-dRight| === centerTol (40) AND dLeft>24 & dRight>24 (exact 25 vs 24!)
    // Center with dLeft=25, dRight=25 => w=450 (triggers stretch!); use narrow container w=200 (centerTol=24, edgeTol=48):
    const testCenter = (btnX: number, btnW: number, cW = 500) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const c = d.el('div', { id: 'ct', rect: makeRect(100, 100, cW, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
      c.append(d.el('button', { id: 'b', text: 'Go', rect: makeRect(btnX, 240, btnW, 36) }));
      d.body.append(c);
      return runBar(d, c, 'modal')!.physicalSlot;
    };
    // cW=500, centerTol=40: dL=180, dR=220 (|diff|=40 <= 40, both>24) => footer-center; dL=179, dR=221 (diff=42) => footer-left
    expect(testCenter(280, 100, 500)).toBe('footer-center');
    expect(testCenter(279, 100, 500)).toBe('footer-left');
    // cW=180 (min container width), centerTol=24: dL=25, dR=25 => w=130 (72.2% triggers stretch if <=48); use 2 buttons? No, w=120 (<0.72*180=129.6): dL=30, dR=30 -> center;
    // To test dL=25 vs 24 without stretch (w < 0.72*cW): need dL+dR > 0.28*cW, and |dL-dR| <= centerTol!
    // At cW=200 (centerTol=24): if dL=25, dR=49 (diff=24<=24, dL+dR=74 => w=126 < 0.72*200=144!):
    expect(testCenter(125, 126, 200)).toBe('footer-center'); // dL=25>24, dR=49>24, |diff|=24
    expect(testCenter(124, 128, 200)).toBe('footer-left'); // dL=24 NOT >24 (kills > -> >= and 24->22!)
    expect(testCenter(149, 126, 200)).toBe('footer-center'); // dL=49>24, dR=25>24, |diff|=24 (kills dR 24->26!)
    expect(testCenter(148, 128, 200)).toBe('footer-right'); // dR=24 NOT >24 (kills dR > -> >= and 24->22!)

    // 5. Exact edgeTol & dLeft===dRight+24 (cW=200 -> edgeTol=48, dRight=20 disables centering, w=136 < 0.72*200=144)
    expect(testCenter(144, 136, 200)).toBe('footer-right'); // dL=44, dR=20 -> dL === dR + 24
    expect(testCenter(120, 136, 200)).toBe('footer-left'); // dL=20, dR=44 -> dR === dL + 24
    // Exact edgeTol=60 with |dL-dR| > centerTol=40 (cW=500): dR=60, dL=110 (w=330) => footer-right; dL=60, dR=110 => footer-left
    expect(testCenter(210, 330, 500)).toBe('footer-right');
    expect(testCenter(160, 330, 500)).toBe('footer-left');

    // 6. Exact knife-edge kills: visW===16 (32x20), exact fillDist===48, 3-button top/left sort tie-breakers,
    // 3-row multi-vs-single ranking, single-button indistinguishable primary, 0-field middle button, and table without selection checkbox
    const dClip16 = new MockDocument({ vw: 1280, vh: 800 });
    const cClip16 = dClip16.el('div', { id: 'c16', rect: makeRect(100, 100, 400, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
    const wClip16 = dClip16.el('div', { rect: makeRect(116, 100, 300, 200), style: { overflowX: 'hidden' } });
    wClip16.append(dClip16.el('button', { id: 'b16', text: 'Go', rect: makeRect(100, 240, 32, 20) })); // clipped to visW=16, visH=20 (50%)
    cClip16.append(wClip16);
    dClip16.body.append(cClip16);
    const r16 = runBar(dClip16, cClip16, 'modal')!;
    expect(r16.primaryPhysicalSide).toBe('indistinguishable');

    // Exact fillDist === 48 (rgb(255,255,207) on white) beats Tier 2
    const dDist48 = new MockDocument({ vw: 1280, vh: 800 });
    const cDist48 = dDist48.el('div', { id: 'd48', rect: makeRect(100, 100, 400, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
    cDist48.append(
      dDist48.el('button', { id: 't2', text: 'L', rect: makeRect(120, 240, 80, 36), style: { backgroundColor: 'rgb(230,230,230)' } }),
      dDist48.el('button', { id: 't3', text: 'R', rect: makeRect(220, 240, 80, 36), style: { backgroundColor: 'rgb(255,255,207)' } }),
    );
    dDist48.body.append(cDist48);
    expect(runBar(dDist48, cDist48, 'modal')!.primaryPhysicalSide).toBe('right');

    // 3-button cascading top & left sort disambiguation
    const dSortTop = new MockDocument({ vw: 1280, vh: 800 });
    const cSortTop = dSortTop.el('div', { id: 'st', rect: makeRect(100, 100, 500, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
    cSortTop.append(
      dSortTop.el('button', { id: 'b3', text: '3', rect: makeRect(320, 324, 80, 30) }),
      dSortTop.el('button', { id: 'b2', text: '2', rect: makeRect(220, 312, 80, 30) }),
      dSortTop.el('button', { id: 'b1', text: '1', rect: makeRect(120, 300, 80, 30) }),
    );
    dSortTop.body.append(cSortTop);
    expect(runBar(dSortTop, cSortTop, 'modal')!.atomIds).toEqual(['#b1', '#b2']);

    const dSortLeft = new MockDocument({ vw: 1280, vh: 800 });
    const cSortLeft = dSortLeft.el('div', { id: 'sl2', rect: makeRect(100, 100, 500, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
    cSortLeft.append(
      dSortLeft.el('button', { id: 'l3', text: '3', rect: makeRect(320, 300, 80, 44) }),
      dSortLeft.el('button', { id: 'l2', text: '2', rect: makeRect(220, 300, 80, 40) }),
      dSortLeft.el('button', { id: 'l1', text: '1', rect: makeRect(120, 300, 80, 32) }),
    );
    dSortLeft.body.append(cSortLeft);
    expect(runBar(dSortLeft, cSortLeft, 'modal')!.atomIds).toEqual(['#l1', '#l2']);

    // 3-row ranking (2-btn header vs two 1-btn lower rows) exercises both aMulti and bMulti
    const d3Row = new MockDocument({ vw: 1280, vh: 800 });
    const c3Row = d3Row.el('div', { id: 'r3', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
    c3Row.append(
      d3Row.el('button', { id: 'm1', text: 'M', rect: makeRect(120, 340, 80, 36) }),
      d3Row.el('button', { id: 'h1', text: 'H1', rect: makeRect(380, 120, 80, 36) }),
      d3Row.el('button', { id: 'h2', text: 'H2', rect: makeRect(480, 120, 80, 36) }),
      d3Row.el('button', { id: 'f1', text: 'F', rect: makeRect(120, 540, 80, 36) }),
    );
    d3Row.body.append(c3Row);
    expect(runBar(d3Row, c3Row, 'modal')!.atomIds).toEqual(['#h1', '#h2']);

    // 0-field modal with mid-height button (not inHeader, distToBottom=264) => non-null footer-left (kills -Infinity flips)
    const dNoField = new MockDocument({ vw: 1280, vh: 800 });
    const cNoField = dNoField.el('div', { id: 'nf', rect: makeRect(100, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
    cNoField.append(dNoField.el('button', { id: 'midb', text: 'Go', rect: makeRect(120, 300, 80, 36) }));
    dNoField.body.append(cNoField);
    expect(runBar(dNoField, cNoField, 'modal')!.physicalSlot).toBe('footer-left');

    // Drawer with table + editable input above table but 0 selection checkboxes => drawer-form (NOT picker-drawer)
    const dNoChk = new MockDocument({ vw: 1280, vh: 800 });
    const cNoChk = dNoChk.el('div', { id: 'nc', rect: makeRect(700, 0, 560, 760), style: { backgroundColor: 'rgb(255,255,255)' } });
    cNoChk.append(
      dNoChk.el('input', { rect: makeRect(720, 80, 140, 32) }),
      dNoChk.el('table', { rect: makeRect(720, 140, 500, 300) }),
      dNoChk.el('button', { id: 'go', text: 'Save', rect: makeRect(1140, 700, 90, 36) }),
    );
    dNoChk.body.append(cNoChk);
    expect(runBar(dNoChk, cNoChk, 'drawer')!.archetype).toBe('drawer-form');
  });
});
