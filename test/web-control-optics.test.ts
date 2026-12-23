import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { decodePng } from '../src/core/png-codec.js';

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

async function scan(html: string, width = 1024) {
  const page = await browser.newPage({ viewport: { width, height: 240 }, deviceScaleFactor: 2, offline: true });
  try {
    await page.setContent(`<!doctype html><style>
      body { margin: 24px }
      nav { display: flex; background: #202020; padding: 16px }
      button { display: inline-flex; align-items: center; justify-content: center; border: none;
               height: 37px; padding: 0 12px; font: 16px/1 Arial; background: #202020; color: white }
    </style>${html}`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const screenshot = await page.screenshot();
    const decodedScreenshot = decodePng(screenshot);
    const { findings } = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    const buttons = extracted.atoms.filter(a => a.subKind === 'button');
    return { buttons, findings, screenshot };
  } finally {
    await page.close();
  }
}

const arrow = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath fill='white' d='M0 2h10L5 8Z'/%3E%3C/svg%3E")`;
const lens = `<svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="3" fill="none">
  <circle cx="8" cy="8" r="6"/><path d="M12 12L19 19"/></svg>`;

const circle = '<circle cx="40" cy="15" r="8" fill="white"/>';
const label = (attrs: string, x = 40) =>
  `<text x="${x}" y="20" text-anchor="middle" ${attrs}>Area</text>`;
const sprite = (content: string, defs = '', attrs = '') => scan(`
  <style>button { width: 120px; padding: 0; background: #007bff } button + button { background: #0069d9 }</style>
  ${`<button><svg width="80" height="30">${content}</svg></button>`.repeat(2)}
  <svg width="0" height="0" style="position:absolute"><defs ${attrs}>${defs}</defs></svg>`, 390);

function expectSameButtons(actual: Awaited<ReturnType<typeof scan>>, direct: typeof actual) {
  expect(actual.screenshot.equals(direct.screenshot)).toBe(true);
  const results = ({ buttons, findings }: typeof actual) => ({
    labels: buttons.map(b => [b.text, b.controlTag]),
    warnings: findings.filter(f => f.rule === 'low-contrast-text').map(f => [f.subject.id, f.opticalMetrics?.contrastRatio]),
  });
  expect(results(actual)).toEqual(results(direct));
}

describe('Web button surfaces and rendered text', () => {
  it('warns on flush geometry whether keyboard focus is clipped, inset or painted by the wrapper', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 280 }, offline: true });
    try {
      await page.setContent(`<!doctype html><style>
        div { width: fit-content; overflow: hidden; margin: 16px }
        button { display: block; width: 200px; height: 36px; border: 0; border-radius: 0;
                 background: white; color: black; appearance: none; outline: none }
        button:focus-visible, #wrapper:focus-within { outline: 2px solid blue; outline-offset: 1px }
        #inset:focus-visible { outline-offset: -2px }
        #wrapper button:focus-visible { outline: none }
        #room { padding: 4px }
      </style>
      <div><button>Outer</button></div>
      <div><button id="inset">Inset</button></div>
      <div id="wrapper"><button>Wrapper</button></div>
      <div id="room"><button>Room</button></div>`);
      const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
      const risks = analyzeAtomsAndOptical(extracted).findings.filter(f => f.rule === 'focus-ring-clipped');
      expect(risks.map(f => f.subject.text).sort()).toEqual(['Inset', 'Outer', 'Wrapper']);
      for (const risk of risks) {
        expect(risk).toMatchObject({
          severity: 'warn', deltaPx: -3, spacingMetrics: { direction: 'top', measuredPx: 0 },
        });
      }

      // Only this offline fixture exercises real keyboard focus, after the static scan.
      for (const label of ['Outer', 'Inset', 'Wrapper', 'Room']) {
        await page.keyboard.press('Tab');
        expect(await page.locator(':focus').textContent()).toBe(label);
        const { data } = decodePng(await page.screenshot());
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 255) blue++;
        }
        if (label === 'Outer') expect(blue).toBe(0);
        else expect(blue).toBeGreaterThan(0);
      }
    } finally {
      await page.close();
    }
  });

  it('keeps the same contrast checks through hidden wrappers, whitespace and SVG decoration', async () => {
    const area = (text: string) => scan(`
      <style>button { position: relative; width: 120px; background: #007bff } button + button { background: #0069d9 }</style>
      <button>${text}</button> <button>${text}</button>`, 390);
    const plain = await area('Area');
    const { measurements } = analyzePillOpticalAlignment(plain.buttons, decodePng(plain.screenshot), 2);
    expect(measurements.map(m => m.metrics.contrastRatio)).toEqual([3.98, 5.22]);
    for (const result of [
      plain,
      await area('<span style="visibility:hidden"><span style="visibility:visible">Area</span></span>'),
      await area(`<span style="position:absolute;left:0;top:0">
        <span style="position:absolute;inset:0 auto auto 0;width:120px;height:37px;display:grid;place-items:center">Area</span>
      </span>`),
      await area('<span><span style="content-visibility:hidden">Area</span></span>'),
      await area('<span hidden> </span>'.repeat(32) + 'Area'),
      await area(`<svg width="0" height="0">${'<path/>\n'.repeat(32)}</svg>Area`),
    ]) {
      expect(result.screenshot.equals(plain.screenshot)).toBe(true);
      expect(result.buttons.map(b => b.text)).toEqual(['Area', 'Area']);
      expect(result.buttons.map(b => b.controlTag)).toEqual(['button', 'button']);
      const warnings = result.findings.filter(f => f.rule === 'low-contrast-text');
      expect(warnings.map(f => f.subject.id)).toEqual([result.buttons[0].id]);
      expect(warnings[0].opticalMetrics?.contrastRatio).toBe(3.98);
    }
  });

  it('does not infer an icon-only control when the inspection budget runs out', async () => {
    const { buttons, findings } = await scan(`
      <button style="background:#007bff;width:120px">${'<span hidden> </span>'.repeat(1024)}Area</button>
      <button><span hidden>${'<span>Area</span>'.repeat(1024)}</span>${lens}</button>
      <button>${lens.replace('<circle', '<defs>' + '<path/>\n'.repeat(1024) + '</defs><circle')}</button>`);
    expect(buttons[0].controlTag).toBe('button');
    expect(buttons.slice(1).map(b => b.controlTag)).toEqual(['icon-button', 'icon-button']);
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id)).toEqual([buttons[0].id]);
  });

  it('requires a solid backdrop covering the buttons before suppressing navigation diagnostics', async () => {
    const pair = '<button id="baseline">Area</button><button id="shifted">Area</button>';
    const nav = (style: string, content = pair) => scan(`
      <style>
        nav { gap: 1px; background: transparent }
        button { width: 120px; background: #007bff }
        button:last-child { padding-top: 8px }
      </style>
      <nav style="${style}">${content}</nav>`, 390);
    const plain = await nav('');
    const [baseline, shifted] = plain.buttons;
    expect(plain.buttons.map(b => [b.text, b.rect.height])).toEqual([['Area', 37], ['Area', 37]]);
    expect(plain.findings.filter(f => f.rule === 'element-crowded')).toMatchObject([
      { subject: { id: shifted.id }, anchor: { id: baseline.id }, deltaPx: 1 },
    ]);

    // Flex centering with 8px top padding moves the ink down 4px from the local font baseline.
    const { measurements } = analyzePillOpticalAlignment([baseline], decodePng(plain.screenshot), 2);
    const { topGap, bottomGap } = measurements[0].metrics;
    const vertical = plain.findings.filter(f => f.rule === 'pill-text-vertical-asymmetry');
    expect(vertical).toMatchObject([{
      subject: { id: shifted.id },
      deltaPx: topGap - bottomGap + 8,
      opticalMetrics: { topGap: topGap + 4, bottomGap: bottomGap - 4 },
    }]);
    expect(vertical[0].deltaPx).toBeGreaterThan(0);
    for (const wrapped of [
      await nav('', `<div style="display:contents;background:#007bff">${pair}</div>`),
      await nav('background:#007bff;background-clip:text'),
      await nav('background:#007bff;background-clip:content-box;height:0;padding:16px 0 53px 16px'),
    ]) {
      expect(wrapped.screenshot.equals(plain.screenshot)).toBe(true);
      expect(wrapped.buttons.map(b => b.hasDistinctSurface)).toEqual([true, true]);
      expect(wrapped.findings).toStrictEqual(plain.findings);
    }
    const partial = await nav('background:#007bff;background-clip:content-box;width:160px',
      `<div style="display:flex;gap:1px;flex:none">${pair}</div>`);
    expect(partial.buttons.map(b => b.hasDistinctSurface)).toEqual([false, true]);
  });

  it('ignores unpainted names for icon classification and line counting but keeps painted glyphs', async () => {
    const { buttons, findings } = await scan(`
      <style>
        button { position: relative; width: 80px; height: 50px; background: #d2e3f1; color: #1c70b8 }
        .name { position: absolute; width: 50px; display: block }
      </style>
      <button>${lens}<span class="name" style="color:transparent">Search site</span></button>
      <button>${lens}<span class="name" style="-webkit-text-fill-color:transparent">Search site</span></button>
      <button>${lens}<span class="name" style="content-visibility:hidden">Search site</span></button>
      <button><span style="color:transparent;background:#1c70b8;background-clip:text">Find</span></button>
      <button><span style="color:transparent;-webkit-text-fill-color:#1c70b8">Find</span></button>
      <button><span style="color:transparent;-webkit-text-stroke:1px #1c70b8">Find</span></button>
      <button style="color:transparent">Search site</button>
      <button>Find<span class="name" style="color:transparent">Search site</span></button>`);
    for (const b of [...buttons.slice(0, 3), buttons[6]]) {
      expect(b.label).toContain('Search site');
      expect(b.controlTag).toBe('icon-button');
      expect(b.text).toBeUndefined();
    }
    expect(buttons.every(b => b.wrappedLineCount === undefined)).toBe(true);
    const painted = [...buttons.slice(3, 6), buttons[7]];
    expect(painted.map(b => b.text)).toEqual(Array(4).fill('Find'));
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id).sort())
      .toEqual(painted.map(b => b.id).sort());
  });

  it('counts wrapped visible runs after skipped nodes', async () => {
    const { buttons } = await scan(`
      <button>${'<span hidden> </span>'.repeat(32)}<span style="width:50px">Search site</span></button>`);
    expect(buttons[0].text).toBe('Search site');
    expect(buttons[0].wrappedLineCount).toBe(2);
  });

  it('checks positioned text at its rendered location and ignores clipped or offscreen names', async () => {
    const { buttons } = await scan(`
      <style>
        button { position:relative; width:120px }
        .outside { position:absolute; left:-1000px; top:0 }
      </style>
      <button><span class="outside">Hidden<span style="position:absolute;left:1020px">Area</span></span></button>
      <button>${lens}<span class="outside"><span>Search site</span></span></button>
      <button>${lens}<span style="position:absolute;overflow:hidden;width:1px;height:1px">Search site</span></button>`);
    expect(buttons.map(b => [b.text, b.controlTag])).toEqual([
      ['Area', 'button'], [undefined, 'icon-button'], [undefined, 'icon-button'],
    ]);
  });

  it.each([390, 1440])('excludes fully clipped direct and nested names from icon contrast at %ipx', async width => {
    const search = (name: string) => scan(`
      <style>
        button { display:inline-block; position:relative; overflow:hidden; white-space:nowrap;
          width:50px; height:50px; padding:0; background:#d2e2f1; color:#1d70b8; text-align:left }
        svg { position:absolute; inset:15px }
        span { display:block; width:24px; overflow:clip; text-indent:26px }
      </style>
      <button style="text-indent:-5000px;text-align:center;white-space:normal">${name}${lens}</button>
      <button><span>${name}</span>${lens}</button>`, width);
    const clipped = await search('Search site');
    expectSameButtons(clipped, await search(''));
    expect(clipped.buttons.map(b => b.controlTag)).toEqual(['icon-button', 'icon-button']);
    expect(clipped.buttons.every(b => b.label.includes('Search site'))).toBe(true);
    expect(clipped.findings.some(f => f.rule === 'low-contrast-text')).toBe(false);
  });

  it('checks individual line fragments and keeps partially visible text and icon labels', async () => {
    const { buttons, findings } = await scan(`
      <style>
        button { position:relative; overflow:hidden; width:120px; height:50px;
          padding:0; gap:8px; background:#007bff }
        .lines { position:absolute; left:10px; top:10px; width:90px; height:12px;
          overflow:hidden; white-space:pre; text-align:left; text-indent:120px }
      </style>
      <button>${lens}<span class="lines">First\nSecond</span></button>
      <button><span class="lines" style="height:32px">First\nSecond</span></button>
      <button><span id="partial" style="display:block;width:32px;overflow:hidden;white-space:nowrap">Search site</span></button>
      <button>${lens}Area<span class="lines">Hidden</span></button>
      <button><span style="width:10px;overflow:hidden"><span style="position:absolute;inset:0;display:grid;place-items:center">Area</span></span></button>`);
    // In the first button the first line is to the right and the second is below
    // the clip. Their union overlaps it, but neither fragment does.
    expect(buttons.map(b => b.text)).toEqual([undefined, 'First Second', 'Search site', 'Area', 'Area']);
    expect(buttons[0].controlTag).toBe('icon-button');
    expect(buttons[1].wrappedLineCount).toBe(2);
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id).sort())
      .toEqual(buttons.slice(1).map(b => b.id).sort());
    expect(findings.some(f => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#partial')).toBe(true);
  });

  it('uses the common clip of the ancestors and keeps partially visible direct text', async () => {
    const { buttons, findings } = await scan(`
      <style>
        button { display:inline-block; width:120px; padding:0; overflow:hidden;
          text-align:left; white-space:nowrap; background:#007bff }
        span { display:block; width:40px; overflow-x:clip }
      </style>
      <button><span><span style="margin-left:36px;text-indent:8px">Area</span></span></button>
      <button style="text-indent:92px">Search site</button>
      <button style="text-indent:-5000px"><span style="text-indent:0">Area</span></button>`);
    expect(buttons.map(b => b.text)).toEqual([undefined, 'Search site', 'Area']);
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id).sort())
      .toEqual(buttons.slice(1).map(b => b.id).sort());
  });

  it('keeps contrast checks for text painted inside the overflow clip margin', async () => {
    const area = (overflow: string, margin: number) => scan(`
      <style>
        button { display:block; text-align:left; width:120px; padding:0; background:#007bff }
        span { display:block; width:32px; white-space:nowrap; overflow:${overflow}; overflow-clip-margin:${margin}px }
        em { position:relative; left:42px; font-style:normal }
      </style>
      <button><span><em>Area</em></span></button>`, 390);
    const hidden = await area('clip', 0);
    expect(hidden.buttons[0].controlTag).toBe('icon-button');
    expect(hidden.findings.some(f => f.rule === 'low-contrast-text')).toBe(false);
    expectSameButtons(await area('hidden', 60), hidden);
    expectSameButtons(await area('clip visible', 60), hidden);
    const full = await area('clip', 60);
    expectSameButtons(full, await area('visible', 0));
    const partial = await area('clip', 32);
    expect(partial.screenshot.equals(hidden.screenshot)).toBe(false);
    expect(partial.screenshot.equals(full.screenshot)).toBe(false);
    for (const result of [partial, full]) {
      expect(result.buttons[0].text).toBe('Area');
      expect(result.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.opticalMetrics?.contrastRatio))
        .toEqual([3.98]);
    }
  });

  it('measures clip margins from the scaled reference box before intersecting ancestor clips', async () => {
    const { buttons } = await scan(`
      <style>
        button { display:inline-block; width:140px; height:60px; padding:0; text-align:left }
        span { display:block; width:32px; overflow:clip; overflow-clip-margin:14px;
          white-space:nowrap; transform-origin:top left }
        em { position:relative; left:42px; font-style:normal }
      </style>
      <button><span style="transform:scaleX(2)"><em>Area</em></span></button>
      <button><span style="transform:translateY(-24px) scaleY(2);height:6px"><em style="left:0;top:16px">Area</em></span></button>
      <button><span style="padding-right:16px;overflow-clip-margin:content-box 6px"><em>Area</em></span></button>
      <button><span style="border-right:12px solid transparent;overflow-clip-margin:border-box 6px"><em>Area</em></span></button>
      <button><span style="overflow:hidden"><span><em>Area</em></span></span></button>
      <button><span style="width:1px;height:1px;overflow-clip-margin:60px"><em>Area</em></span></button>
      <button><span style="transform:scaleX(.5);overflow-clip-margin:6px"><em>Area</em></span></button>`, 1200);
    expect(buttons.map(b => b.text)).toEqual(['Area', 'Area', undefined, 'Area', undefined, 'Area', undefined]);
  });

  it('keeps painted SVG labels but skips metadata, definitions and unpainted text', async () => {
    const svg = (fill: string) => `<svg width="80" height="30">
      <title>Chart</title><defs><text>Unused</text></defs>
      <g><text x="40" y="20" text-anchor="middle" fill="${fill}"><tspan>Area</tspan></text></g>
    </svg>`;
    const { buttons, findings } = await scan(`
      <style>button { background: #007bff }</style>
      <button>${svg('white')}</button><button>${svg('none')}</button>`);
    expect(buttons.map(b => b.text)).toEqual(['Area', undefined]);
    expect(buttons.map(b => b.controlTag)).toEqual(['button', 'icon-button']);
    expect(findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id)).toEqual([buttons[0].id]);
  });

  it('checks the same glyphs in direct SVG text and local use instances', async () => {
    const area = (use: boolean) => scan(`
      <style>button { width: 120px; background: #007bff } button + button { background: #0069d9 }</style>
      ${['a', 'b'].map(id => {
        const text = `<text id="${id}" x="40" y="20" text-anchor="middle" fill="white">Area</text>`;
        return `<button><svg width="80" height="30">${use ? `<defs>${text}</defs><use href="#${id}"/>` : text}</svg></button>`;
      }).join('')}`, 390);
    const direct = await area(false);
    const referenced = await area(true);
    expect(referenced.screenshot.equals(direct.screenshot)).toBe(true);
    for (const result of [direct, referenced]) {
      expect(result.buttons.map(b => [b.text, b.controlTag])).toEqual([['Area', 'button'], ['Area', 'button']]);
      const { measurements } = analyzePillOpticalAlignment(result.buttons, decodePng(result.screenshot), 2);
      expect(measurements.map(m => m.metrics.contrastRatio)).toEqual([3.98, 5.22]);
      expect(result.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.id))
        .toEqual([result.buttons[0].id]);
    }
  });

  it('resolves inherited paint and currentColor in the use instance, including nested overrides', async () => {
    const icon = await sprite(circle);
    const text = await sprite(label('fill="white"'));
    expect(icon.buttons.map(b => b.controlTag)).toEqual(['icon-button', 'icon-button']);
    expect(icon.findings.filter(f => f.rule === 'low-contrast-text')).toHaveLength(0);
    expect(text.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.opticalMetrics?.contrastRatio))
      .toEqual([3.98]);
    for (const [paint, property] of [['fill="currentColor"', 'color'], ['style="fill:inherit"', 'fill']]) {
      const defs = label(`id="t" ${paint}`);
      expectSameButtons(await sprite(`${circle}<use href="#t" ${property}="transparent"/>`, defs), icon);
      expectSameButtons(await sprite(`<use href="#t" ${property}="white"/>`, defs, `${property}="transparent"`), text);
    }
    const nested = `<g id="g" style="fill:currentColor"><use href="#t"/></g>
      <text id="t" x="40" y="20" text-anchor="middle" fill="inherit"><tspan color="white">Area</tspan></text>`;
    expectSameButtons(await sprite('<use href="#g" color="transparent"/>', nested), text);
    expectSameButtons(await sprite(`${circle}<use href="#g" fill-opacity="0"/>`, nested), icon);
    expectSameButtons(await sprite('<g fill="currentColor"><use href="#t" color="transparent"/></g>',
      label('id="t" color="white"')), text);
    expectSameButtons(await sprite('<use href="#t" fill-opacity="0"/>',
      label('id="t" fill="white" fill-opacity="1" opacity="inherit"'), 'opacity="0"'), text);
    expectSameButtons(await sprite(`${circle}<use href="#t" color="transparent"/>`,
      label('id="t" fill="none" stroke="currentColor"')), icon);
  });

  it('honors CSS overrides of SVG paint before inheriting from use', async () => {
    const text = await sprite(label('fill="white"'));
    const icon = await sprite(circle);
    const referenced = (css: string, attrs: string, host: string, hidden = false, defs = '') =>
      sprite(`${hidden ? circle : ''}<use href="#t" ${host}/>`,
        `<style>.label { ${css} }</style>${label(`id="t" class="label" ${attrs}`)}`, defs);
    for (const result of [
      await referenced('fill:white', 'fill="inherit"', 'fill="none"'),
      await referenced('fill:white !important', 'style="fill:inherit"', 'fill="none"'),
      await referenced('color:white', 'fill="currentColor"', 'color="transparent"', false, 'color="white"'),
      await referenced('fill:currentColor', '', 'color="white"', false, 'color="transparent"'),
      await referenced('', 'style="--ink:currentColor;fill:var(--ink)"', 'color="white"', false, 'color="transparent"'),
    ]) {
      expectSameButtons(result, text);
      const { measurements } = analyzePillOpticalAlignment(result.buttons, decodePng(result.screenshot), 2);
      expect(measurements.map(m => m.metrics.contrastRatio)).toEqual([3.98, 5.22]);
    }
    expectSameButtons(await referenced('fill:none', 'fill="inherit"', 'fill="white"', true), icon);
    expectSameButtons(await referenced('fill:none !important', 'style="fill:inherit"', 'fill="white"', true, 'fill="none"'), icon);
    expectSameButtons(await referenced('fill:currentColor', '', 'color="transparent"', true), icon);
  });

  it.each([true, false])('uses the winning SVG declaration for label visibility (%s)', async visible => {
    const control = await sprite(visible ? label('fill="white"') : circle);
    const check = async (css: string, attrs = '', property = 'fill') => {
      const hidden = property === 'fill' ? 'none' : 'transparent';
      const result = await sprite(
        `${visible ? '' : circle}<use href="#t" ${property}="${visible ? 'white' : hidden}"/>`,
        `<style>${css}</style>${label(`id="t" class="label" ${attrs}`)}`,
        `${property}="${visible ? hidden : 'white'}"`,
      );
      expectSameButtons(result, control);
      const { measurements } = analyzePillOpticalAlignment(result.buttons, decodePng(result.screenshot), 2);
      expect(measurements.map(m => m.metrics.contrastRatio)).toEqual(visible ? [3.98, 5.22] : []);
    };
    await check('text{fill:none}.label{fill:inherit}');
    await check('.label{fill:inherit}text{fill:none}');
    await check(`.label{fill:${visible ? 'none' : 'white'}}.label{fill:inherit}`);
    await check('text{fill:white}.label{fill:currentColor}', 'fill="currentColor"', 'color');
    await check('#t{fill:inherit}text.label{fill:none}');
    await check('text.label{fill:inherit!important}.label{fill:none!important}', 'style="fill:white"');
    await check('text{fill:inherit!important}#t{fill:none}', 'style="fill:white"');
    await check('#t{fill:none!important}', 'style="fill:inherit!important"');
    await check('#t{fill:none}', 'style="fill:inherit"');
    // A fixed winner matching the definition must stay fixed even when use differs.
    const fixed = visible ? 'white' : 'none';
    expectSameButtons(await sprite(`${visible ? '' : circle}<use href="#t" fill="${visible ? 'none' : 'white'}"/>`,
      `<style>.label{fill:${fixed}}text{fill:inherit}</style>${label('id="t" class="label"')}`, `fill="${fixed}"`), control);
  });

  it('clips each referenced label independently of visible shapes and applies use offsets', async () => {
    const icon = await sprite(circle);
    const text = await sprite(label('fill="white"'));
    const defs = `<g id="mixed">${circle}${label('fill="white"', 200)}</g>`;
    expectSameButtons(await sprite(circle + label('fill="white"', 200)), icon);
    expectSameButtons(await sprite('<use href="#mixed"/>', defs), icon);
    expectSameButtons(await sprite('<use href="#mixed" x="-160"/>', defs), text);
    expectSameButtons(await sprite('<use href="#nested" x="-60"/>',
      defs + '<g id="nested" transform="translate(-80 0)"><use href="#mixed" x="-20"/></g>'), text);
    const mixed = circle.replace('cx="40"', 'cx="10"') + label('fill="white"');
    const direct = await sprite(mixed);
    expect(direct.buttons.map(b => b.text)).toEqual(['Area', 'Area']);
    expectSameButtons(await sprite('<use href="#both"/>', `<g id="both">${mixed}</g>`), direct);
    // The label fits inside the wider button, but starts beyond the SVG viewport.
    expectSameButtons(await sprite('<use href="#edge"/>',
      `<g id="edge">${circle}<text x="82" y="20" fill="white">Area</text></g>`), icon);
  });

  it('follows only rendered SVG references and bounds cyclic or repeated references', async () => {
    const { buttons } = await scan(`
      <svg width="0" height="0"><defs>
        <text id="name" x="5" y="16">Area</text>
        <symbol id="label"><use xlink:href="#name"/></symbol>
        <g id="icon"><title>Search</title><circle cx="8" cy="8" r="5"/>
          <text visibility="hidden">Hidden</text><text fill="none">Hidden</text></g>
        <g id="loop"><circle cx="8" cy="8" r="5"/><use href="#loop"/></g>
        <g id="many">${'<use href="#icon"/>'.repeat(128)}</g>
      </defs></svg>
      ${['href="#label"', 'href="#icon"', 'href="#name" visibility="hidden"', 'href="#name" fill="none"',
         'href="#loop"', 'href="#many"'].map(attrs => `<button><svg width="80" height="30">
        <defs><text>Unused</text></defs><use ${attrs}/></svg></button>`).join('')}`);
    expect(buttons.map(b => b.text)).toEqual(['Area', undefined, undefined, undefined, undefined, undefined]);
    expect(buttons.map(b => b.controlTag)).toEqual([
      'button', 'icon-button', 'icon-button', 'icon-button', 'icon-button', 'button',
    ]);
  });

  it('keeps visible border images on otherwise transparent navigation borders', async () => {
    const { buttons, findings } = await scan(`
      <style>
        nav { gap: 1px }
        button { border: 2px solid transparent; border-image: linear-gradient(red, yellow) 1 }
        button:last-child { border-image: none }
      </style>
      <nav><button>File</button><button>Edit</button><button>View</button></nav>`);
    expect(buttons.map(b => b.hasDistinctSurface)).toEqual([true, true, false]);
    expect(findings.map(f => f.rule)).toContain('element-crowded');
  });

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
