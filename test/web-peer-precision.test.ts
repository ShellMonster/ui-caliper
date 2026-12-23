import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { decodePng } from '../src/core/png-codec.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';

it('keeps monospace contrast stable across consecutive DPR 2 widths and detects faint ink', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    await page.setContent(`<style>input{display:block;height:30px;margin:6px;padding:0 10px;
      box-sizing:border-box;font:13px monospace;color:#111827;background:white;border:1px solid #ddd}</style>
      ${Array.from({ length: 16 }, (_, i) =>
        `<input style="width:${652 + i}px" value="11111111111111111111111111111111111111111111">`).join('')}
      <input id="faint" style="width:658px;color:#aaa" value="11111111111111111111111111111111111111111111">`);
    const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
    const result = analyzePillOpticalAlignment(atoms, decodePng(await page.screenshot()), 2);
    expect(result.measurements).toHaveLength(17);
    // Deterministic DPR 2 stem raster, independent of the host's font hinting.
    // At 658px the old 45-device-pixel stride hits only antialiased edges.
    const field = atoms.find(a => a.rect.width === 658 && a.selector !== '#faint')!;
    const image = decodePng(await page.screenshot());
    const x0 = (field.rect.left + 10) * 2;
    for (let y = field.rect.top * 2 + 4; y < field.rect.bottom * 2 - 4; y++) {
      for (let x = 0; x < 1276; x++) {
        const stem = x < 1265 && x % 15 < 5 && Math.abs(y - field.rect.midY * 2) < 10;
        const color = !stem ? [255, 255, 255] : x % 15 === 0 ? [155, 155, 155] : [17, 24, 39];
        image.data.set(color, (y * image.width + x0 + x) * 4);
      }
    }
    const periodic = analyzePillOpticalAlignment([field], image, 2);
    expect(periodic.measurements[0].metrics.contrastRatio).toBeCloseTo(17.74, 1);
    expect(periodic.contrastPassedAtomIds).toEqual([field.id]);
    // Equally wide dark and faint runs have no single reliable foreground.
    for (let y = field.rect.midY * 2 - 9; y <= field.rect.midY * 2 + 9; y++) {
      for (let x = 0; x < 630; x++) {
        if (x % 15 < 5) image.data.set([170, 170, 170], (y * image.width + x0 + x) * 4);
      }
    }
    const mixed = analyzePillOpticalAlignment([field], image, 2);
    expect(mixed.measurements[0].metrics.contrastRatio).toBeUndefined();
    expect(mixed.contrastPassedAtomIds).toEqual([]);
    for (const { atom, metrics } of result.measurements) {
      if (atom.selector !== '#faint') expect(metrics.contrastRatio).toBeGreaterThan(15);
    }
    expect(result.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.selector))
      .toEqual(['#faint']);
  } finally {
    await browser.close();
  }
});

it('extracts wrapped peers, section edges, translucent media and full-width tracks', async () => {
  const browser = await chromium.launch();
  try {
    const viewport = { width: 728, height: 900 };
    const page = await browser.newPage({ viewport });
    await page.setContent(`<style>
      button{height:28px;border:0;border-radius:9px;background:transparent}
      #track{display:flex;background:#ddd;border-radius:12px;padding:3px;gap:3px}
      #track button{flex:1} #track button:first-child{background:white}
      section{border-bottom:1px solid #888;padding:12px}
      #wrap{display:flex;flex-wrap:wrap;width:160px;gap:8px}
      #wrap button{width:76px;background:#eee}
      span{position:absolute;left:24px;margin-top:16px;padding:4px 10px;border-radius:10px;
        background:oklab(0 0 0 / 0.7);color:white}
      </style><div id="track"><button>Alpha</button><button>Beta</button></div>
      <section><button>Section action</button></section>
      <div id="wrap"><button id="first">First</button><button>Next</button><button>Last</button></div>
      <canvas width="250" height="180"></canvas><span id="badge">ABC-123</span>`);
    const { atoms, pageMeta } = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect(atoms.find(a => a.selector === '#track')?.subKind).toBe('segmented');
    expect(atoms.find(a => a.selector === '#first')?.wrapAxis).toBe('vertical');
    expect(atoms.find(a => a.selector === '#badge')?.isTranslucentOverMedia).toBe(true);
    expect(pageMeta?.separatorRects?.some(r => r.height === 1 && r.width > 600)).toBe(true);
    expect(analyzeSpacingAndGeometry(atoms, viewport, { separators: pageMeta?.separatorRects }).findings.some(f => f.rule === 'element-crowded')).toBe(false);
  } finally {
    await browser.close();
  }
});

it('reports faint serif Chinese labels even when antialiasing spreads their bin colors', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2 });
    await page.setContent(`<style>button{display:block;margin:8px;width:290px;height:36px;
      background:white;font:11px serif;color:#888}</style>
      <button>下一步</button><button style="color:#aaa">二</button>
      <button style="font-size:14px;color:#777">下一页</button>`);
    const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
    const result = analyzePillOpticalAlignment(atoms, decodePng(await page.screenshot()), 2);
    const warnings = result.findings.filter(f => f.rule === 'low-contrast-text');
    expect(warnings.map(f => f.subject.text)).toEqual(['下一步', '二', '下一页']);
    expect(result.contrastPassedAtomIds).toEqual([]);
  } finally {
    await browser.close();
  }
});

it('compares unrounded contrast on both sides of the normal and large text thresholds', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2 });
    // The failing colors measure 2.995346 and 4.495918. One gray level darker passes.
    const cases = [
      ['24px Arial', 'white', '#959595', '#bdbdbd', '#949494'],
      ['bold 18.67px Arial', 'white', '#959595', '#bdbdbd', '#949494'],
      ['14px Arial', '#eaeaea', '#6a6a6a', '#929292', '#696969'],
    ];
    for (const [font, background, faint, weaker, dark] of cases) {
      const large = font !== '14px Arial';
      const ratio = large ? 2.99 : 4.49;
      await page.setContent(`<style>button{display:block;width:290px;height:40px;margin:8px;
        border:1px solid #888;font:${font};background:${background};color:${faint}}
        span{color:${weaker}} .dark{color:${dark}}</style>
        <button id="plain">HHHHHHHH</button><button id="mixed">HHHH<span>HHHH</span></button>
        <button class="dark" id="pass">HHHHHHHH</button>
        <button class="dark" id="uncertain">HHHH<span>HHHH</span></button>`);
      const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
      const image = decodePng(await page.screenshot());
      for (const lang of ['zh', 'en'] as const) {
        const result = analyzePillOpticalAlignment(atoms, image, 2, 'px', { lang });
        const warnings = result.findings.filter(f => f.rule === 'low-contrast-text');
        expect(warnings.map(f => f.subject.selector)).toEqual(['#plain', '#mixed']);
        for (const warning of warnings) {
          expect(warning).toMatchObject({
            severity: large ? 'error' : 'warn', deltaPx: -0.01, opticalMetrics: { contrastRatio: ratio },
          });
          expect(warning.message).toContain(`${ratio}:1`);
        }
        expect(result.contrastPassedAtomIds).toEqual([atoms.find(a => a.selector === '#pass')!.id]);
        expect(result.measurements.map(m => m.metrics.contrastRatio))
          .toEqual([ratio, ratio, large ? 3.03 : 4.56, undefined]);
      }
    }
  } finally {
    await browser.close();
  }
});

it('keeps low-contrast body text unresolved when only a trailing counter turns dark', async () => {
  const browser = await chromium.launch();
  try {
    const viewport = { width: 920, height: 640, id: 'desktop', label: 'Desktop' };
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    await page.setContent(`<style>button{background:white;box-sizing:border-box;height:38px;width:300px;
      border:1px solid #888;border-radius:6px;font:16px Arial;margin:8px;display:block}
      #inbox{color:#aaa}</style><button id="inbox">View unread messages <span>7</span></button>
      ${Array.from({ length: 5 }, (_, i) => `<button id="b${i}">Normal button</button>`).join('')}`);
    const scan = async () => {
      const result = await page.evaluate(extractVisualAtomsInBrowser, {});
      const analysis = analyzeAtomsAndOptical({ ...result, scaleFactor: 2, decodedScreenshot: decodePng(await page.screenshot()) });
      expect(analysis.coverage?.optical.evaluated).toBe(6);
      return { url: 'https://example.test', title: '', scannedAt: '', viewport, analysis };
    };
    const before = await scan();
    await page.locator('span').evaluate(el => { el.style.color = '#111'; });
    const after = await scan();
    for (const { analysis } of [before, after]) {
      const inbox = analysis.decisions.find(d => d.selector === '#inbox')!;
      expect(analysis.coverage?.optical.contrastPassedAtomIds).not.toContain(inbox.atomId);
      expect(analysis.findings.find(f => f.rule === 'low-contrast-text' && f.subject.id === inbox.atomId)
        ?.opticalMetrics?.contrastRatio).toBeCloseTo(2.32, 1);
    }
    expect(diffScanFindings([before], [after], { sameConfiguration: true })
      .find(c => c.before?.rule === 'low-contrast-text' && c.before.subject.selector === '#inbox')?.status)
      .toBe('persisting');
  } finally {
    await browser.close();
  }
});

it('keeps toolbar and plain action buttons measurable beside a wide selection group', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    await page.setContent(`<style>div{width:600px;display:flex;overflow:hidden;background:#ddd;
      border-radius:8px;border:1px solid #888;margin:8px}
      button{flex:1;display:block;box-sizing:border-box;width:100px;height:32px;
      border:1px solid #ddd;background:white;color:black;font:16px Arial} button:first-child{color:#aaa}</style>
      <div role="toolbar"><button id="save">Save changes</button><button id="del">Delete file</button></div>
      <div><button id="copy">Copy file</button><button id="paste">Paste file</button></div>
      <div id="switch"><button aria-pressed="true">Month</button><button aria-pressed="false">Year</button></div>`);
    const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect(atoms.filter(a => a.subKind === 'segmented').map(a => a.selector)).toEqual(['#switch']);
    const result = analyzePillOpticalAlignment(atoms, decodePng(await page.screenshot()), 2);
    expect(result.measurements.map(m => m.atom.selector)).toEqual(['#save', '#del', '#copy', '#paste']);
    expect(result.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.selector))
      .toEqual(['#save', '#copy']);
  } finally {
    await browser.close();
  }
});

const stackStyle = `<style>main{display:grid;width:100px;gap:8px}
  button{width:100px;height:32px;padding:0;border:1px solid;background:white}
  button:first-child{margin-bottom:16px}</style>`;
const stackItems = [0, 56, 96, 136].map((top, i) => `<button style="top:${top}px">Item ${i}</button>`).join('');

it('splits a real gap outlier only at a visible section edge clipped to its ancestors', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const check = async (height: number, color: string, transform = 'none') => {
      await page.setContent(`${stackStyle}
        <div style="position:absolute;left:8px;top:8px;width:70px;height:${height}px;overflow:hidden">
          <div style="position:absolute;width:100px;height:44px;pointer-events:none;transform:${transform};
            border-bottom:1px solid ${color}"><span></span></div>
        </div><main>${stackItems}</main>`);
      const { atoms, viewport, pageMeta } = await page.evaluate(extractVisualAtomsInBrowser, {});
      const separators = pageMeta?.separatorRects ?? [];
      const gaps = analyzeSpacingAndGeometry(atoms, viewport, { separators }).findings
        .filter(f => f.rule === 'sibling-gap-inconsistent').map(f => f.deltaPx);
      return { separators, gaps };
    };
    const intact = { separators: [], gaps: [16] };
    expect(await check(6, 'black')).toEqual(intact);
    expect(await check(60, 'oklab(0 0 0 / 0)')).toEqual(intact);
    expect(await check(60, 'black', 'rotate(4deg)')).toEqual(intact);
    expect(await check(60, 'black', 'scaleY(-1)')).toEqual(intact);
    expect(await check(60, 'black')).toMatchObject({ separators: [{ left: 8, top: 52, width: 70, height: 1 }], gaps: [] });
  } finally {
    await browser.close();
  }
});

it('maps logical flex directions to physical wrap axes only for in-flow items', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const check = async (layout: string, position = 'static') => {
      await page.setContent(`${stackStyle}<style>main{display:flex;flex-wrap:wrap;height:300px;position:relative;${layout}}
        button{position:${position}}</style><main>${stackItems}</main>`);
      const { atoms, viewport } = await page.evaluate(extractVisualAtomsInBrowser, {});
      const gaps = analyzeSpacingAndGeometry(atoms, viewport).findings
        .filter(f => f.rule === 'sibling-gap-inconsistent').map(f => f.deltaPx);
      expect(atoms).toHaveLength(4);
      return { axes: [...new Set(atoms.map(a => a.wrapAxis))], gaps };
    };
    expect(await check('writing-mode:vertical-rl')).toEqual({ axes: ['horizontal'], gaps: [16] });
    expect(await check('', 'absolute')).toEqual({ axes: [undefined], gaps: [16] });
    expect(await check('', 'fixed')).toEqual({ axes: [undefined], gaps: [16] });
    expect(await check('flex-direction:column;direction:rtl')).toEqual({ axes: ['horizontal'], gaps: [16] });
    expect((await check('flex-direction:row-reverse')).axes).toEqual(['vertical']);
    expect((await check('flex-direction:column-reverse')).axes).toEqual(['horizontal']);
    expect((await check('writing-mode:vertical-lr;flex-direction:column-reverse')).axes).toEqual(['vertical']);
  } finally {
    await browser.close();
  }
});

it('checks explicit grid rhythm across wrapped rows independently of sibling medians', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const grid = async (gap: number, gridStepPx?: number) => {
      await page.setContent(`${stackStyle}<main style="display:flex;flex-wrap:wrap;gap:${gap}px">
        <button style="margin:0">First</button><button>Last</button></main>`);
      const { atoms, viewport } = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(atoms.map(a => a.wrapAxis)).toEqual(['vertical', 'vertical']);
      return analyzeSpacingAndGeometry(atoms, viewport, { gridStepPx }).findings
        .filter(f => f.rule === 'spacing-off-grid').map(f => f.deltaPx);
    };
    expect(await grid(11, 8)).toEqual([3]);
    expect(await grid(8, 8)).toEqual([]);
    expect(await grid(11)).toEqual([]);
  } finally {
    await browser.close();
  }
});
