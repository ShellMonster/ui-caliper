import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/dom-extractor.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng } from '../src/core/png-codec.js';

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

async function scan(html: string, width = 1024) {
  const page = await browser.newPage({ viewport: { width, height: 240 }, deviceScaleFactor: 2 });
  try {
    await page.setContent(`<!doctype html><style>
      body { margin: 24px }
      nav { display: flex; background: #202020; padding: 16px }
      button { display: inline-flex; align-items: center; justify-content: center; border: none;
               height: 37px; padding: 0 12px; font: 16px/1 Arial; background: #202020; color: white }
    </style>${html}`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const decodedScreenshot = decodePng(await page.screenshot());
    const { findings } = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    const buttons = extracted.atoms.filter(a => a.subKind === 'button');
    return { buttons, findings };
  } finally {
    await page.close();
  }
}

const arrow = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath fill='white' d='M0 2h10L5 8Z'/%3E%3C/svg%3E")`;
const lens = `<svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="3" fill="none">
  <circle cx="8" cy="8" r="6"/><path d="M12 12L19 19"/></svg>`;

describe('Web button surfaces and rendered text', () => {
  it('separates adjoining navigation hit areas from their visible labels and decorations', async () => {
    const { buttons, findings } = await scan(`
      <style>
        button { font-family: Verdana; border: 1px solid transparent; background: #202020 ${arrow} right 12px center / 10px 10px no-repeat; padding-right: 30px }
        .tool::before { content: ""; width: 18px; height: 18px; background: white; margin-right: 8px; mask: linear-gradient(black, black) }
      </style>
      <nav><button>HTML</button><button>CSS</button><button>JavaScript<span hidden>JS</span></button>
      <button>Web APIs</button><button>All</button><button>Learn</button><button class="tool">Tools</button><button>About</button></nav>`);
    expect(buttons).toHaveLength(8);
    expect(buttons.every(b => b.hasDistinctSurface === false && b.hasTrailingIcon)).toBe(true);
    expect(buttons[6].hasLeadingIcon).toBe(true);
    expect(buttons[2].text).toBe('JavaScript');
    expect(findings.map(f => f.rule)).not.toContain('element-crowded');
    expect(findings.map(f => f.rule)).not.toContain('pill-group-text-padding-drift');
    expect(findings.map(f => f.rule)).not.toContain('pill-text-vertical-asymmetry');
  });

  it('distinguishes edge icons from full backgrounds, visible borders and shadows', async () => {
    const { buttons } = await scan(`
      <style>
        .edge { background: ${arrow} no-repeat left 6px center / 12px 12px; padding-left: 26px }
        .cover { background: ${arrow} no-repeat center / cover }
      </style>
      <nav>
        <button style="background: transparent; border: 1px solid transparent">File</button>
        <button>View</button>
        <button class="edge">Edit</button>
        <button class="cover">More</button>
        <button style="background: linear-gradient(red, blue)">Start</button>
        <button style="border-left: 1px solid white">End</button>
        <button style="box-shadow: 0 1px 2px black">Next</button>
      </nav>`);
    expect(buttons.map(b => b.hasDistinctSurface)).toEqual([false, false, false, true, true, true, true]);
    expect(buttons[2].hasLeadingIcon).toBe(true);
  });

  it('isolates a decorative icon from text on walled buttons', async () => {
    const { buttons, findings } = await scan(`
      <style>
        button { gap: 8px; width: 120px; border: 1px solid white }
        button::before { content: ""; display: none }
        button:last-child::before { display: block; width: 18px; height: 18px; background: white; mask: linear-gradient(black, black) }
      </style>
      <nav><button>Tools</button><button>Tools</button></nav>`);
    expect(buttons[1].hasLeadingIcon).toBe(true);
    expect(findings.map(f => f.rule)).not.toContain('pill-group-text-padding-drift');
  });

  it.each([390, 1440])('distinguishes accessible names from painted text at %ipx', async width => {
    const { buttons, findings } = await scan(`
      <style>
        button { height: 50px; min-width: 50px; background: #d2e3f1; color: #1c70b8; font: 13.33px Arial; gap: 8px }
        .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
      </style>
      <button><span class="sr">Search site</span>${lens}</button>
      <button aria-label="Search site">${lens}</button>
      <button>Search</button>
      <button>${lens}<span aria-hidden="true">Search</span></button>`, width);
    expect(buttons).toHaveLength(4);
    for (const b of buttons.slice(0, 2)) {
      expect(b.label).toContain('Search site');
      expect(b.controlTag).toBe('icon-button');
      expect(b.text).toBeUndefined();
      expect(b.wrappedLineCount).toBeUndefined();
    }
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id).sort())
      .toEqual(buttons.slice(2).map(b => b.id).sort());
  });

  it('checks low contrast on same-color navigation surfaces even with a dark icon', async () => {
    const { buttons, findings } = await scan(`
      <style>
        nav, button { background: #d2e3f1; color: #1c70b8; font: 14px Arial; gap: 8px }
        svg { color: black }
      </style>
      <nav><button>Search</button><button>${lens}Search</button></nav>`);
    expect(buttons.map(b => b.hasDistinctSurface)).toEqual([false, false]);
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id).sort())
      .toEqual(buttons.map(b => b.id).sort());
  });

  it('keeps rendered text even alongside clipped labels and SVG titles', async () => {
    const { buttons } = await scan(`
      <button><span style="opacity: 0">${lens}</span><span style="display: contents">Go</span><span style="opacity: 0">Hidden</span>
        <span style="position: absolute; clip: rect(0,0,0,0)">Alternate</span></button>
      <button>${lens.replace('<circle', '<title>Find</title><circle')}</button>
      <button style="background: #202020"><span style="visibility: hidden">Go</span>${lens}</button>`);
    expect(buttons[0].text).toBe('Go');
    expect(buttons[0].hasLeadingIcon).toBe(false);
    expect(buttons[1].label).toContain('Find');
    expect(buttons.slice(1).map(b => b.controlTag)).toEqual(['icon-button', 'icon-button']);
  });

  it('keeps real one-pixel gaps and shifted text on independent surfaces actionable', async () => {
    const { buttons, findings } = await scan(`
      <style>
        nav { gap: 1px }
        button { border: 1px solid white; width: 120px }
        button:last-child { background: #075486; border-color: transparent; padding-top: 8px }
      </style>
      <nav><button>Save</button><button>Save</button></nav>`);
    expect(buttons.every(b => b.hasDistinctSurface)).toBe(true);
    expect(findings.map(f => f.rule)).toContain('element-crowded');
    expect(findings.filter(f => f.subject.id === buttons[1].id).map(f => f.rule))
      .toContain('pill-text-vertical-asymmetry');
  });
});
