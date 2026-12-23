import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng } from '../src/core/png-codec.js';

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

const styles = `
  * { box-sizing: border-box }
  body { margin: 0; font: 16px/24px Arial, sans-serif }
  main { display: flex; flex-wrap: wrap; margin: 0 12px }
  section { width: 50%; padding: 0 12px }
  .panel { display: flex; flex-direction: column; height: 345px;
    background: white; border: 1px solid #aaa; border-radius: 6px }
  .media { height: 105px; background: #ddd }
  footer { margin-top: auto; padding: 0 24px 24px; text-align: center }
  .action { display: inline-block; text-align: center; border: 1px solid;
    border-radius: 6px; padding: 6px 12px; color: #222; text-decoration: none }
  @media (min-width: 800px) {
    main { margin: auto; max-width: 1272px }
    section { width: 25%; padding: 0 24px }
  }
`;

const panels = ['View options', 'Add to cart'].map((text, i) => `
  <section><div class="panel">
    <div class="media"></div><h5>Item ${i}</h5>
    <footer><a class="action" href="#details">${text}</a></footer>
  </div></section>`).join('');

async function measure(width: number, html: string, css = '') {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  try {
    await page.setContent(`<!doctype html><style>${styles}${css}</style>${html}`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const decodedScreenshot = decodePng(await page.screenshot());
    const { findings } = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot });
    return {
      cards: extracted.atoms.filter(a => a.kind === 'card'),
      links: extracted.atoms.filter(a => a.kind === 'control' && a.tag === 'a'),
      atoms: extracted.atoms,
      decodedScreenshot,
      findings,
    };
  } finally {
    await page.close();
  }
}

describe('responsive two-column cards and wrapped actions', () => {
  it.each([390, 1440])('measures the same row at %ipx', async width => {
    const { cards, links, findings } = await measure(width, `<main>${panels}</main>`);
    expect({ cards: cards.length, actions: links.length }).toEqual({ cards: 2, actions: 2 });
    expect(cards.map(a => a.rect.width)).toEqual(width === 390 ? [159, 159] : [270, 270]);
    expect(links.map(a => a.rect.height)).toEqual(width === 390 ? [62, 38] : [38, 38]);
    expect(links.map(a => a.ancestorAtomIds)).toEqual(cards.map(a => [a.id]));
    expect(links[1].isPillCandidate).toBe(true);
    if (width === 390) {
      expect(links[0].rect.width).toBe(109);
      expect(links[0].isPillCandidate).toBeFalsy();
      expect(links[0].wrappedLineCount).toBeUndefined();
      expect(findings.filter(f => f.rule === 'control-unexpected-wrap' || f.axis === 'optical')).toEqual([]);
    }
  });

  const single = 'Add to cart';
  const wrapped = 'View options';
  async function measureActions(labels: string[], offset: number) {
    const html = labels.map(label => `<section><a class="action" href="#">${label}</a></section>`).join('');
    const result = await measure(390, html, `
      section { width: 100%; padding: 24px 0 0 24px }
      section:last-child { padding-left: ${24 + offset}px }
      .action { width: 109px; background: #164391; color: white; border-color: transparent }
    `);
    expect(new Set(result.links.map(a => a.regionId)).size).toBe(labels.length);
    expect(result.links.map(a => a.rect.height)).toEqual(labels.map(label => label === wrapped ? 62 : 38));
    return result;
  }

  it.each([
    [single, single, wrapped], [single, wrapped, single], [wrapped, single, single],
    [wrapped, wrapped, single], [wrapped, single, wrapped], [single, wrapped, wrapped],
  ])('detects both drifting edges across regions for %s / %s / %s', async (...labels) => {
    const { links, findings } = await measureActions(labels, 6);
    const drifts = findings.filter(f => f.axis === 'x');
    expect(drifts.map(f => f.rule).sort()).toEqual(['x-rail-left-drift', 'x-rail-right-drift']);
    for (const drift of drifts) {
      expect(drift).toMatchObject({ subject: { id: links[2].id }, deltaPx: 6, crossRegion: true });
    }
  });

  it.each([
    { labels: [single, single, wrapped], offset: 0 },
    { labels: [single, single, wrapped], offset: 9 },
    { labels: [single, wrapped], offset: 6 },
  ])('requires two anchors within range for $labels at $offset px', async ({ labels, offset }) => {
    const { findings } = await measureActions(labels, offset);
    expect(findings.filter(f => f.axis === 'x')).toEqual([]);
  });

  it('reserves the optical budget for the single-line peer', async () => {
    const { links, findings, decodedScreenshot } = await measureActions([wrapped, single], 0);
    const { measurements } = analyzePillOpticalAlignment(links, decodedScreenshot, 1, 'px', { maxPillsChecked: 1 });
    expect(measurements.map(m => m.atom.id)).toEqual([links[1].id]);
    expect(findings.filter(f => f.rule === 'control-unexpected-wrap')).toEqual([]);
  });

  it('still flags unexpected wrapping in a compact link', async () => {
    const { links, findings } = await measure(390, '<a class="action" href="#">View options</a>',
      '.action { width: 109px; line-height: 18px; padding-block: 3px }');
    expect(links[0].wrappedLineCount).toBe(2);
    expect(findings.some(f => f.rule === 'control-unexpected-wrap' && f.subject.id === links[0].id)).toBe(true);
  });

  it('reports actual collisions between cards and between their actions', async () => {
    const { findings, cards, links } = await measure(390, `<main>${panels}</main>`, `
      section + section { position: relative; left: -36px }
      section + section a { position: relative; left: -52px }
    `);
    const overlaps = findings.filter(f => f.rule === 'element-overlap');
    for (const pair of [cards, links]) {
      expect(pair).toHaveLength(2);
      const [left, right] = pair;
      const collision = overlaps.find(f => f.anchor.id === left.id && f.subject.id === right.id);
      expect(collision?.spacingMetrics?.highlightRect?.width).toBeCloseTo(left.rect.right - right.rect.left, 1);
    }
  });

  it.each([390, 1440])('keeps a filled, wrapped link outside a grid as one control at %ipx', async width => {
    const { atoms, findings } = await measure(width, `
      <div role="link" tabindex="0" class="action"><span>View options</span></div>
    `, `
      .action { background:#164391; color:white; border-color:transparent; width:109px; line-height:20px }
      .action span { display:block; background:#164391; border-radius:5px }
    `);
    expect(atoms).toHaveLength(1);
    expect(atoms[0]).toMatchObject({ kind: 'control', controlTag: 'link', rect: { height: 54 } });
    expect(findings.some(f => f.rule === 'control-unexpected-wrap' || f.axis === 'optical')).toBe(false);
  });

  it('recognizes direct grid items below 159px and keeps the parent isolated', async () => {
    const { cards, findings } = await measure(350, `
      <article style="background:white;display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:20px">
        <div class="panel"><b>One</b><p>Details</p></div>
        <div class="panel"><b>Two</b><p>Details</p></div>
      </article>`);
    expect(cards.map(a => a.rect.width)).toEqual([350, 145, 145]);
    expect(cards.slice(1).map(a => a.ancestorAtomIds)).toEqual([[cards[0].id], [cards[0].id]]);
    expect(findings.filter(f => f.rule === 'element-overlap')).toEqual([]);
  });

  const news = ['News', 'Weather'].map(title => `
    <div class="row">
      <article><b>${title}</b><p>Latest updates</p></article>
      <article><b>More</b><p>Next story</p></article>
    </div>`).join('');
  const newsStyles = `
    body { margin: 24px; background: white }
    .row { display: flex; gap: 16px }
    article { flex: none; width: 150px; height: 100px; background: white }
    p { margin: 4px 0 }
  `;

  it.each([
    'article + article { display: none }',
    'article + article { visibility: hidden }',
    'article + article { opacity: 0 }',
    'article + article { opacity: 0.01 }',
    '.row { width: 150px; overflow: hidden }',
  ])('ignores invisible peers in a narrow list with %s', async css => {
    const { cards, findings } = await measure(390, news, newsStyles + css);
    expect(cards).toEqual([]);
    expect(findings).toEqual([]);
  });

  it('ignores a product inside a transparent column', async () => {
    const { cards } = await measure(390, `<main>${panels}</main>`, 'section + section { opacity: 0 }');
    expect(cards).toEqual([]);
  });

  it('keeps partially clipped peers at the extraction opacity threshold', async () => {
    const { cards } = await measure(390, news, newsStyles + `
      .row { width: 240px; overflow: hidden }
      article + article { opacity: 0.05 }
    `);
    expect(cards).toHaveLength(4);
  });

  it.each([390, 1440])('excludes isolated narrow boxes, badges and prose at %ipx', async width => {
    const { atoms } = await measure(width, `
      <div class="panel" style="width:150px;height:120px"><b>Info</b><p>Description</p></div>
      <main>
        <div class="panel" style="width:150px;height:64px"><b>2</b><span>New</span></div>
        <div class="panel" style="width:150px;height:64px"><b>3</b><span>New</span></div>
      </main>
      <nav><a href="#" class="action" style="border-color:transparent">View options</a></nav>
      <nav style="background:#eee"><a href="#" class="action" style="background:#eee;border:0">View options</a></nav>
      <a href="#">Ordinary text link</a>
      <a class="action">View options</a>
      <span class="action">View options</span>
      <a href="#" class="action" style="height:62px">More</a>
      <a href="#" class="action"><span>Title</span><span>Subtitle</span></a>
      <a href="#" class="action" style="text-align:left">View options</a>
      <a href="#" class="action" aria-disabled="true">View options</a>
    `, '.action, body > a { display:block; width:109px } .action span { display:block }');
    expect(atoms).toEqual([]);
  });
});
