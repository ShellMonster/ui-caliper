import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import type { DomExtractOptions } from '../src/adapters/web/extractor/wire/types.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };

const layout = `<!doctype html>
  <style>
    * { box-sizing: border-box }
    body, h2 { margin: 0 }
    #notice { background: #eee; height: 325px; padding: 20px 15px 5px; border-bottom: 10px solid transparent }
    .inner { max-width: 960px; margin: auto; height: 100% }
    button { height: 38px; width: 150px }
    header { background: #164474; margin-top: -1px; border-top: 1px solid #164474 }
    nav { display: flex; justify-content: flex-end }
    nav button { background: transparent; border: 0; color: white; width: 80px; height: 61px }
    @media (max-width: 600px) {
      #notice { height: 464px; padding-bottom: 0; border-bottom-width: 5px }
    }
  </style>
  <div id="notice" role="region" aria-label="Preferences">
    <div class="inner">
      <h2 id="title">Preferences</h2>
      <p>Choose how we remember your settings.</p>
      <button id="accept">Accept</button>
      <button id="decline">Decline</button>
      <a href="/details">Details</a>
    </div>
  </div>
  <a href="#content" style="position:absolute;width:1px;height:1px;overflow:hidden">Skip navigation</a>
  <header>
    <nav class="inner"><button id="menu">Menu</button><button id="search">Search</button></nav>
  </header>
  <main id="content"><h2 id="outside">News</h2></main>`;

const inputs = '<input id="start" value="Start"><input id="end" value="End">';
const fields = (height: number, composite = false) => `<!doctype html>
  <style>
    body { margin: 0 }
    #notice { display: flex; align-items: center; padding-inline: 12px; height: ${height}px; background: #eee }
    input { box-sizing: border-box; width: 160px; height: 32px; background: transparent; border: 0 }
    #notice > #end { margin-left: -26px }
    #range { border: 1px solid black }
    header { height: 60px; background: navy }
  </style>
  <div id="notice" role="region" aria-label="Dates">
    ${composite ? `<div id="range">${inputs}</div>` : inputs}
  </div>
  <header>Site</header>`;

const navigation = '<nav><button id="prev">Previous</button><button id="next">Next</button></nav>';
const panel = (following: string, outline = 'none') => `<!doctype html>
  <style>
    body, p { margin: 0 }
    #panel { background: #eee; padding: 20px 16px 0; outline: ${outline}; outline-offset: -3px }
    p { line-height: 40px }
    nav { display: flex; gap: 12px }
    button { height: 40px; width: 100px }
  </style>
  <div>
    <section id="panel" role="region" aria-label="Summary"><p>Summary</p></section>
    ${following}
  </div>`;

describe('page-wide notices and independent cards', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] }); });
  afterAll(async () => { await browser.close(); });

  async function analyze(html: string, viewport = desktop, options: DomExtractOptions = {}) {
    const page = await browser.newPage({ viewport });
    try {
      await page.setContent(html);
      const result = await page.evaluate(extractVisualAtomsInBrowser, options);
      return { atoms: result.atoms, findings: analyzeAtomsAndOptical(result).findings };
    } finally {
      await page.close();
    }
  }

  it.each([desktop, mobile])('keeps notice contents without treating the header seam as a card gap at $width', async (viewport) => {
    const { atoms, findings } = await analyze(layout, viewport);
    const selectors = atoms.map(a => a.selector);
    expect(selectors).toEqual(expect.arrayContaining(['#title', '#accept', '#decline', '#menu', '#search', '#outside']));
    expect(selectors).not.toContain('#notice');
    expect(atoms.find(a => a.selector === '#title')!.regionId)
      .not.toBe(atoms.find(a => a.selector === '#outside')!.regionId);
    expect(findings).toEqual([]);
  });

  const noticeContents = {
    plain: '<p>Save preferences</p>',
    hidden: '<p>Save preferences</p><table hidden></table>',
    table: '<table style="height:30px"><tr><td>Save preferences</td></tr></table>',
    list: '<div role="list"><p role="listitem">Save preferences</p></div>',
    listbox: '<div role="listbox"><p role="option">Save preferences</p></div>',
    scroll: `<div style="height:30px;overflow:auto">
      <button>First choice</button><button>Second choice</button>
    </div>`,
    virtual: `<div role="list" style="height:30px">
      <div style="height:3000px"><p role="listitem">Save preferences</p></div>
    </div>`,
  };
  const notices = [desktop, mobile].flatMap(viewport => ['div', 'section'].map(tag => ({ viewport, tag })));
  const clippedNotice = (tag: string, content: string, height: number, border = 0) => `<!doctype html>
    <style>
      body, p, h2 { margin: 0 }
      #notice { box-sizing: border-box; height: ${height}px; border-bottom: ${border}px solid transparent;
                overflow: hidden; background: #eee }
      p { line-height: 30px }
      h2 { width: 280px; height: 30px; font: 20px/30px Arial }
      button { display: block; height: 38px }
      header { height: 60px; background: navy }
    </style>
    <${tag} id="notice" role="region" aria-label="Preferences">${content}</${tag}>
    <header>Site</header>`;
  const noticeCases = notices.flatMap(test =>
    Object.entries(noticeContents).map(([name, content]) => ({ ...test, name, content })));
  it.each(noticeCases)('checks clipped actions after $name in a $tag notice at $viewport.width', async ({ tag, content, viewport, name }) => {
    const cases = [[48, 0, 20], [68, 0, 0]];
    if (name === 'plain' || name === 'virtual') cases.push([68, 10, 10], [58, 10, 20], [78, 10, 0]);
    for (const [height, border, delta] of cases) {
      const html = clippedNotice(tag, content + '<button id="save">Save</button>', height, border);
      const { atoms, findings } = await analyze(html, viewport);
      expect(atoms.some(a => a.selector === '#notice')).toBe(false);
      expect(atoms.find(a => a.selector === '#save')?.rect.bottom).toBe(68);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(delta ? [['#notice', 'bottom', delta]] : []);
    }
  });

  it.each(notices)('measures text beyond a visible-overflow heading in a $tag notice at $viewport.width', async ({ tag, viewport }) => {
    const text = 'Please review cookie preferences before continuing';
    const spacer = '<div role="list" style="height:1px"><div style="height:3000px"></div></div>';
    for (const [content, height, expected] of [
      [`<h2>${text}</h2>`, 48, [['bottom', 12]]],
      [`${'<div hidden></div>'.repeat(120)}<h2>${text}</h2>`, 48, [['bottom', 12]]],
      [`<h2>${'<span hidden></span>'.repeat(120)}${text}</h2>`, 48, [['bottom', 12]]],
      [`<h2><span style="overflow:hidden">${text}</span></h2>`, 48, [['bottom', 12]]],
      [`<h2><span>${text}</span></h2>${spacer}`, 48, [['bottom', 12]]],
      [`<h2>${text}</h2>`, 60, []],
      [`<h2 style="white-space:nowrap"><span>${text}</span></h2>`, 48, viewport.width === 390 ? [['right', 68]] : []],
      [`<h2 style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${text}</h2>`, 48, []],
    ] as const) {
      const { findings } = await analyze(clippedNotice(tag, content, height), viewport);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(expected.map(([direction, delta]) => ['#notice', direction, delta]));
    }
  });

  it.each(notices)('checks exposed controls on all four edges of a $tag notice at $viewport.width', async ({ tag, viewport }) => {
    const button = '<button id="save">Save</button>';
    const intro = '<p>Choose a setting</p>';
    for (const [content, css, expected] of [
      [`${intro}<ul role="list"><li>${button}</li></ul>`, 'ul{margin:0;padding-left:12px}', [['bottom', 20]]],
      [`${intro}<table><tr><td>${button}</td></tr></table>`, 'table{margin-left:12px;border-collapse:collapse}td{padding:0}', [['bottom', 20]]],
      [button, 'button{margin:-16px 0 0 12px}', [['top', 16]]],
      [button, 'button{margin:5px 0 0 -32px}', [['left', 32]]],
      [intro + button, 'button{width:calc(100% + 20px)}', [['right', 20], ['bottom', 20]]],
      [`<div role="list" style="height:40px;overflow:auto">${intro}${button}</div>`, '', []],
      [`<div role="list"><div style="position:absolute;height:3000px;width:100%"></div></div>${button}`,
        '#notice{position:relative}', []],
    ] as const) {
      const { atoms, findings } = await analyze(clippedNotice(tag, content, 48) + `<style>${css}</style>`, viewport);
      expect(atoms.some(a => a.selector === '#notice')).toBe(false);
      expect(atoms.some(a => a.selector === '#save')).toBe(true);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(expected.map(([direction, delta]) => ['#notice', direction, delta]));
      for (const clip of clips) {
        const { direction, highlightRect } = clip.spacingMetrics!;
        if (direction === 'left') expect(highlightRect).toMatchObject({ left: 0, width: 8 });
        if (direction === 'top') expect(highlightRect).toMatchObject({ top: 0, height: 8 });
      }
    }
  });

  it.each([
    { viewport: mobile, zoom: 1.25, scaleY: 1, border: 8 },
    { viewport: desktop, zoom: 0.8, scaleY: 1, border: 0 },
    { viewport: mobile, zoom: 1, scaleY: 1.25, border: 10 },
  ])('measures notice clipping in viewport pixels at zoom $zoom and ancestor scaleY($scaleY)', async ({
    viewport, zoom, scaleY, border,
  }) => {
    const y = zoom * scaleY;
    const button = '<button id="save">Save</button>';
    const action = '<p>Choose a setting</p>' + button;
    const heading = '<h2 id="choice">Choose<br>Settings</h2>';
    for (const [content, height, css, expected] of [
      [action, 68, 'margin-left:auto;margin-right:8px', []],
      [action, 48, 'width:calc(100% + 20px)', [['right', 20 * zoom], ['bottom', 20 * y]]],
      // Neither negative margin increases the scroll extent.
      [button, 68, 'margin:-10px 0 0 -20px', [['left', 20 * zoom], ['top', 10 * y]]],
      [heading, 48, '', [['bottom', 12 * y]]],
      [heading, 60, '', []],
    ] as const) {
      const html = clippedNotice('div', content, height + 2 * border) + `<style>
        body { transform-origin: top left; transform: scaleY(${scaleY}) }
        #notice { zoom: ${zoom}; border: ${border}px solid transparent }
        button { ${css} }
      </style>`;
      const { atoms, findings } = await analyze(html, viewport);
      expect(atoms.map(a => a.selector)).toContain(content === heading ? '#choice' : '#save');
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(expected.map(([direction, delta]) => ['#notice', direction, expect.closeTo(delta, 1)]));
    }
  });

  it.each(notices)('uses the text scale inside a transformed $tag notice at $viewport.width', async ({ tag, viewport }) => {
    for (const [zoom, ancestor, scale, lineHeight, height, text, delta] of [
      [0.8, 1, 0.75, 80, 60, 'Choose settings', 0],
      [0.8, 1, 0.75, 80, 62, 'Choose settings', 0],
      [1, 0.8, 0.8, 80, 64, 'Choose settings', 0],
      [0.8, 1, 0.625, 40, 50, 'Choose<br>settings', 0],
      [0.8, 1, 0.625, 40, 40, 'Choose<br>settings', 8],
      [0.7, 1, 0.625, 40, 40, 'Choose<br>settings', 7],
      [0.8, 1, 1, 30, 48, 'Choose<br>settings', 9.6],
    ] as const) {
      const html = clippedNotice(tag, `<h2>${text}</h2>`, height) + `<style>
        body { transform-origin: top left; transform: scaleY(${ancestor}) }
        #notice { zoom: ${zoom} }
        h2 { height: auto; line-height: ${lineHeight}px; transform-origin: top left; transform: scale(${scale}) }
      </style>`;
      const { findings } = await analyze(html, viewport);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(delta ? [['#notice', 'bottom', expect.closeTo(delta, 1)]] : []);
    }
  });

  it('carries the text scale through zero-height and boxless wrappers', async () => {
    const heading = '<h2><span style="display:contents">Choose<br>settings</span></h2>';
    for (const height of [40, 50]) {
      const html = clippedNotice('div', heading, height) + `<style>
        #notice { zoom: 0.8 }
        h2 { height: 0; line-height: 40px; transform-origin: top left; scale: 1 0.625 }
      </style>`;
      const { findings } = await analyze(html, mobile);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(height === 40 ? [['#notice', 'bottom', 8]] : []);
    }
  });

  it('uses the rendered border and scaled horizontal scroll extent of a zoomed notice', async () => {
    // Chromium paints the 10px transparent border at 12 viewport pixels, not 12.5.
    const html = clippedNotice('section', '<p>Choose a setting</p><button>Save</button>', 68, 10);
    const { findings } = await analyze(html + '<style>#notice{zoom:1.25}p{width:calc(100% + 20px)}</style>', mobile);
    const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
    expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
      .toEqual([['#notice', 'right', 25], ['#notice', 'bottom', 12]]);
  });

  it.each(notices)('uses the absolute control’s containing block in a $tag notice at $viewport.width', async ({ tag, viewport }) => {
    const content = '<div class="wrapper"><p>Choose a setting</p><button id="save">Save</button></div>';
    for (const [position, height, wrapperHeight, delta] of [
      ['static', 48, 40, 20], ['static', 48, 30, 20], ['static', 68, 40, 0], ['relative', 48, 40, 0],
    ] as const) {
      const html = clippedNotice(tag, content, height) + `<style>
        #notice { position: relative }
        .wrapper { position: ${position}; overflow: hidden; height: ${wrapperHeight}px }
        button { position: absolute; top: 30px; left: 12px }
      </style>`;
      const { atoms, findings } = await analyze(html, viewport);
      expect(atoms.find(a => a.selector === '#save')?.rect.bottom).toBe(68);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(delta ? [['#notice', 'bottom', delta]] : []);
    }
  });

  it.each([desktop, mobile])('distinguishes a clipped action from a protruding table at $width', async viewport => {
    const { findings } = await analyze(`<!doctype html>
      <style>
        body { margin: 0 }
        #notice { height: 68px; overflow: clip; background: #eee }
        table { height: 30px; width: calc(100% + 40px) }
        button { display: block; height: 38px; width: calc(100% + 20px) }
      </style>
      <div id="notice" role="region" aria-label="Preferences">
        <table id="choices"><tr><td>Options</td></tr></table>
        <button>Save</button>
      </div>
      <header>Site</header>`, viewport);
    const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
    expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]).sort())
      .toEqual([['#choices', 'right', 40], ['#notice', 'right', 20]]);
  });

  it.each(notices)('reports a shared table and control edge once in a $tag notice at $viewport.width', async ({ tag, viewport }) => {
    const content = '<table id="choices"><tr><td><button id="save">Save</button></td></tr></table>';
    const { atoms, findings } = await analyze(clippedNotice(tag, content, 48) + `<style>
      table { width: calc(100% + 40px); border-collapse: collapse }
      td { padding: 0 }
      button { margin-left: auto }
    </style>`, viewport);
    expect(atoms.find(a => a.selector === '#save')?.rect.right).toBe(viewport.width + 40);
    const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
    expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
      .toEqual([['#choices', 'right', 40]]);
  });

  it('ignores decorative scroll width and text inside a separate scrollport', async () => {
    const html = clippedNotice('div', `
      <div style="overflow:auto;height:30px"><h2 style="white-space:nowrap">
        Please review cookie preferences before continuing
      </h2></div>`, 48);
    const { findings } = await analyze(html + `<style>
      #notice { position: relative }
      #notice::after { content: ""; position: absolute; inset: 0 -40px 0 0; pointer-events: none }
    </style>`, mobile);
    expect(findings.filter(f => f.rule === 'content-clipped-or-overflow')).toEqual([]);
  });

  const actions = '<p>Choose a setting</p><button>Save</button>';
  const wrappedList = `<article style="background:white">
    <div role="listbox" style="height:30px"><div style="height:3000px"><p role="option">Choice</p></div></div>
    <button>Save</button></article>`;
  it.each(notices)('isolates exposed content from decorations and virtual lists in a $tag notice at $viewport.width', async ({ tag, viewport }) => {
    for (const [content, height, border, inset, bottom] of [
      [actions, 48, 0, '0 -40px 0 0', 20],
      [actions, 68, 10, '0 -40px 0 0', 10],
      ['<h2>Please review cookie preferences before continuing</h2>', 48, 0, '0 -40px 0 0', 12],
      [actions, 68, 0, '0 0 -20px 0', 0],
      [wrappedList, 68, 0, '', 0],
      [wrappedList, 48, 0, '', 20],
    ] as const) {
      const decoration = inset ? `<style>
        #notice { position: relative }
        #notice::after { content: ""; position: absolute; inset: ${inset}; pointer-events: none }
      </style>` : '';
      const { findings } = await analyze(clippedNotice(tag, content, height, border) + decoration, viewport);
      const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
      expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
        .toEqual(bottom ? [['#notice', 'bottom', bottom]] : []);
    }
  });

  it.each(['visible', 'clip'])('checks both notice axes through an overflow-x: %s wrapper', async overflowX => {
    const html = clippedNotice('div', wrappedList, 48) + `<style>
      article { overflow-x: ${overflowX} }
      button { width: calc(100% + 20px) }
    </style>`;
    const { findings } = await analyze(html, mobile);
    const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#notice');
    expect(clips.map(f => [f.spacingMetrics?.direction, f.deltaPx]).sort())
      .toEqual(overflowX === 'clip' ? [['bottom', 20]] : [['bottom', 20], ['right', 20]]);
  });

  it.each([desktop, mobile])('measures a nested field separately from intentional truncation at $width', async viewport => {
    const { findings } = await analyze(`<!doctype html>
      <style>
        body { margin: 0 }
        #notice { height: 48px; overflow: hidden; background: #eee }
        .line { width: 80px; line-height: 15px; overflow: hidden }
        .short { white-space: nowrap; text-overflow: ellipsis }
        .clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1 }
        input { display: block; box-sizing: border-box; height: 38px }
      </style>
      <section id="notice" role="region" aria-label="Preferences">
        <div class="line short">A long single line with an ellipsis</div>
        <div class="line clamp">A long paragraph clamped to the first line</div>
        ${'<div role="list" hidden></div>'.repeat(150)}
        <div style="display:contents"><input aria-label="Name"></div>
      </section>
      <header>Site</header>`, viewport);
    const clips = findings.filter(f => f.rule === 'content-clipped-or-overflow');
    expect(clips.map(f => [f.subject.selector, f.spacingMetrics?.direction, f.deltaPx]))
      .toEqual([['#notice', 'bottom', 20]]);
  });

  it.each([desktop, mobile])('checks visible text and table overflow against the notice at $width', async viewport => {
    const { atoms, findings } = await analyze(`<!doctype html>
      <style>
        body { margin: 0 }
        #notice { height: 60px; background: #eee }
        table { width: calc(100% + 20px); height: 40px }
        #message { line-height: 60px }
      </style>
      <div id="notice" role="region" aria-label="Preferences">
        <table id="options"><tr><td>Options</td></tr></table>
        <div id="message">Save preferences</div>
      </div>
      <header>Site</header>`, viewport);
    expect(atoms.some(a => a.selector === '#notice')).toBe(false);
    const spills = findings.filter(f => f.rule === 'content-clipped-or-overflow' && f.anchor.selector === '#notice');
    expect(spills.some(f => f.subject.selector === '#options' && f.deltaPx === 20)).toBe(true);
    expect(spills.some(f => f.subject.selector === '#message' && f.spacingMetrics?.direction === 'bottom')).toBe(true);
  });

  it.each([
    '#notice { border-radius: 8px }',
    '#notice { border: 1px solid black }',
    '#notice { box-shadow: 0 2px 6px #555 }',
    '#notice { margin: 0 24px }',
    'header { margin-top: 16px }',
  ])('retains card classification with %s', async css => {
    const { atoms } = await analyze(layout + `<style>${css}</style>`);
    expect(atoms).toContainEqual(expect.objectContaining({ selector: '#notice', kind: 'card' }));
  });

  it.each([48, 57])('keeps overlapping fields separate in a %ipx notice', async height => {
    const { atoms, findings } = await analyze(fields(height), mobile);
    expect(atoms.filter(a => a.subKind === 'field').map(a => a.selector)).toEqual(['#start', '#end']);
    expect(atoms.some(a => a.selector === '#notice')).toBe(false);
    expect(findings.some(f => f.rule === 'element-overlap' && f.anchor.selector === '#start' &&
      f.subject.selector === '#end' && f.deltaPx === 26)).toBe(true);
  });

  it('still groups inputs inside a distinct composite field within a notice', async () => {
    const { atoms } = await analyze(fields(48, true), mobile);
    expect(atoms.filter(a => a.subKind === 'field').map(a => a.selector)).toEqual(['#range']);
  });

  it.each([
    ['outlined panel beside local navigation', panel(navigation, '3px solid black')],
    ['outlined panel beside a page banner', panel(`<header>${navigation}</header>`, '3px solid black')],
    ['flat panel beside local navigation', panel(navigation)],
  ])('preserves padding and both zero gaps for %s', async (_, html) => {
    const { atoms, findings } = await analyze(html, mobile);
    expect(atoms).toContainEqual(expect.objectContaining({ selector: '#panel', kind: 'card' }));
    expect(findings.some(f => f.rule === 'card-padding-vertical-asymmetry' &&
      f.subject.selector === '#panel' && f.deltaPx === 20)).toBe(true);
    expect(findings.filter(f => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#panel' && f.deltaPx === 0)
      .map(f => f.subject.selector).sort()).toEqual(['#next', '#prev']);
  });

  it('recognizes navigation before main content inside a page wrapper and ignores transparent outlines', async () => {
    const html = panel(`${navigation}<main>Content</main>`, '3px solid transparent');
    const { atoms } = await analyze(html, mobile);
    expect(atoms.some(a => a.selector === '#panel')).toBe(false);
  });

  it('accepts 100vw notices and headers beside a classic scrollbar', async () => {
    const { atoms } = await analyze(layout + `<style>
      html::-webkit-scrollbar { width: 16px }
      body { height: 200vh }
      #notice, header { width: 100vw }
    </style>`);
    expect(atoms.some(a => a.selector === '#notice')).toBe(false);
  });

  it('keeps a full-width content region followed by a local header inside an article', async () => {
    const nested = layout.replace('<div id="notice"', '<article><div id="notice"')
      .replace('</header>', '</header></article>');
    const { atoms } = await analyze(nested);
    expect(atoms).toContainEqual(expect.objectContaining({ selector: '#notice', kind: 'card' }));
  });

  it('honors explicit card selectors and still detects zero gaps to navigation controls', async () => {
    const { findings } = await analyze(layout, desktop, { cardSelectors: ['#notice'] });
    expect(findings.filter(f => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#notice')
      .map(f => f.subject.selector)).toEqual(expect.arrayContaining(['#menu', '#search']));
  });

  it('reports touching rounded cards and asymmetric padding in a bordered card', async () => {
    const { findings } = await analyze(`<!doctype html>
      <style>
        body { margin: 0 }
        article { background: white; border: 1px solid; border-radius: 8px; padding: 20px 16px 5px }
        p { margin: 0; line-height: 40px }
      </style>
      <main>
        <article id="first"><p>First card</p></article>
        <article id="second"><p>Second card</p></article>
      </main>`);
    expect(findings.some(f => f.rule === 'block-gap-collapsed' &&
      f.anchor.selector === '#first' && f.subject.selector === '#second')).toBe(true);
    expect(findings.some(f => f.rule === 'card-padding-vertical-asymmetry' &&
      f.subject.selector === '#first' && f.deltaPx === 15)).toBe(true);
  });

  it('keeps persistent alert controls and detects real occlusion at the seam', async () => {
    const { atoms, findings } = await analyze(layout + `
      <div role="alert" id="error" style="position:fixed;top:325px;left:0;right:0;background:#fee;z-index:10">
        Could not save <button id="retry">Retry</button>
      </div>`);
    expect(atoms.some(a => a.selector === '#retry')).toBe(true);
    expect(findings.some(f => f.rule === 'element-overlap' &&
      f.anchor.selector === '#error' && f.subject.selector === '#menu')).toBe(true);
  });
});
