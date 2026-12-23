import type { Browser } from 'playwright';
import { launchScanBrowser, scanUrls } from '../src/adapters/web/browser.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../src/core/optical/measure-pill.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng, type PixelImage } from '../src/core/png-codec.js';
import type { VisualAtom } from '../src/core/types/atom.js';

let browser: Browser;
beforeAll(async () => {
  browser = await launchScanBrowser();
});
afterAll(async () => { await browser.close(); });

const square = '<rect x="2.5" y="2.5" width="15" height="15" rx="3" fill="#0073e6"/>';
const use = '<use href="#square" width="20" height="20"/>';
const outlined = square.replace('/>', ' stroke="#1a1e23" stroke-width="1"/>');
const outlineOnly = square.replace('fill="#0073e6"', 'fill="none" stroke="#0073e6" stroke-width="1"');
const button = (offset: number, shape = square, label = 'Select', style = '') =>
  `<button style="${style}"><svg width="20" height="20" aria-hidden="true">${shape}</svg>` +
  `<span style="left:${offset}px">${label}</span></button>`;

async function scan(controls: string[], css = '', dpr = 2, gaps: number[] = []) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: dpr, offline: true });
  try {
    // Serve an opaque cross-origin stylesheet entirely in memory.
    await page.route('https://styles.invalid/buttons.css', route =>
      route.fulfill({ contentType: 'text/css', body: css }));
    await page.setContent(`<!doctype html><style>
      body { margin:16px 16.625px }
      main { display:grid; grid-template-columns:repeat(4, 144px); align-items:start }
      button { appearance:none; border:1px solid #dfe2e7; border-radius:16px; color:#1a1e23;
        background:#fafbfb; padding:0 10px 0 9px; display:flex; align-items:center; justify-content:center;
        font:600 13px/20px Arial,sans-serif; height:26px; gap:1px; white-space:nowrap; margin-bottom:10px }
      svg,span { position:relative }
      .icon span, .text svg, .blank span, .blank svg { visibility:hidden }
    </style>${css ? '<link rel="stylesheet" href="https://styles.invalid/buttons.css">' : ''}
    <svg width="0" height="0" style="position:absolute"><defs>
      <symbol id="square" viewBox="0 0 40 40"><g transform="scale(2)">${square}</g></symbol>
      <symbol id="outlined" viewBox="0 0 20 20">${outlined}</symbol>
      <symbol id="outlineOnly" viewBox="0 0 20 20">${outlineOnly}</symbol>
      <symbol id="decorated" viewBox="0 0 20 20">${square}<circle cx="10" cy="10" r="4" opacity="0"/></symbol>
    </defs></svg>
    <main>${['both', 'icon', 'text', 'blank'].map(name =>
      `<section class="${name}">${controls.join('')}</section>`).join('')}</main>`);
    await page.evaluate(async () => { await document.fonts.ready; });
    if (gaps.length) {
      // Shift all four copies by whole physical pixels. Derive the correction
      // from the isolated ink only, before extracting any analyzer hints.
      const image = decodePng(await page.screenshot());
      const boxes = await page.locator('.both button').evaluateAll(nodes => nodes.map(node => ({
        rect: node.getBoundingClientRect().toJSON(), trailing: getComputedStyle(node).flexDirection === 'row-reverse',
      })));
      const shifts = gaps.map((gap, i) => {
        const { trailing } = boxes[i];
        const actual = reference(image, boxes[i], trailing, dpr).gap;
        expect(Number.isFinite(actual)).toBe(true);
        return (trailing ? -1 : 1) * Math.round((gap - actual) * dpr) / dpr;
      });
      await page.evaluate(offsets => {
        for (const section of document.querySelectorAll('main section')) {
          section.querySelectorAll('button > span').forEach((span, i) => {
            if (span instanceof HTMLElement && offsets[i]) span.style.left = (parseFloat(span.style.left) + offsets[i]) + 'px';
          });
        }
      }, shifts);
    }
    const before = await page.screenshot();
    const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect((await page.screenshot()).equals(before)).toBe(true);
    const buttons = atoms.filter(a => a.tag === 'button' && a.rect.left < 144);
    expect(buttons).toHaveLength(controls.length);
    const image = decodePng(before);
    const { measurements, findings } = analyzePillOpticalAlignment(buttons, image, dpr);
    const contacts = findings.filter(f => f.rule === 'icon-text-contact');
    return { buttons, image, measurements, contacts, findings, html: await page.content() };
  } finally {
    await page.close();
  }
}

// Three static copies share the original's subpixel origin. Compare each layer
// against the empty control independently of the analyzer's hints and colors.
function reference(image: PixelImage, atom: Pick<VisualAtom, 'rect'>, trailing = false, dpr = 2) {
  const r = atom.rect;
  let gap = Infinity;
  let overlap = 0;
  for (let y = Math.round(r.top * dpr); y < Math.round(r.bottom * dpr); y++) {
    let end = -Infinity;
    let first = Infinity;
    for (let x = Math.round(r.left * dpr); x < Math.round(r.right * dpr); x++) {
      const i = (y * image.width + x) * 4;
      const stride = 144 * dpr * 4;
      const painted = (column: number) => [0, 1, 2].some(c =>
        Math.abs(image.data[i + column * stride + c] - image.data[i + 3 * stride + c]) >= 64);
      const icon = painted(1);
      const text = painted(2);
      if (trailing ? text : icon) end = x + 1;
      if (trailing ? icon : text) first = Math.min(x, first);
      if (icon && text) overlap++;
    }
    gap = Math.min(gap, first - end);
  }
  return { gap: gap / dpr, overlap };
}

describe('icon and label contact', () => {
  it('measures separated, touching and overlapping ink through default scanUrls capture', async () => {
    // Extra padding exposes even the positive reading on an independent asymmetry finding.
    const { html, buttons, image } = await scan(
      [-3, -3.5, -6].map(dx => button(dx, square, 'Help', 'padding-right:24px')), '', 2, [0.5, 0, -2.5],
    );
    const truth = buttons.map(atom => reference(image, atom));
    expect(truth.map(t => t.gap)).toEqual([0.5, 0, -2.5]);
    expect(truth.map(t => t.overlap > 0)).toEqual([false, false, true]);

    const { results: [result] } = await scanUrls({
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(html)],
      viewports: [{ id: 'fixture', label: 'Fixture', width: 640, height: 480 }],
    });
    expect(result.error).toBeUndefined();
    const findings = result.analysis.findings.filter(f => f.subject.rect.left < 144);
    const readings = buttons.map(({ rect }) => findings.find(f =>
      f.rule === 'pill-text-horizontal-asymmetry' && f.subject.rect.top === rect.top,
    )?.opticalMetrics?.iconTextRowGap);
    expect(readings).toEqual(truth.map(t => t.gap));
    expect(findings.filter(f => f.rule === 'icon-text-contact').map(f => [f.subject.rect.top, f.deltaPx]))
      .toEqual([[buttons[1].rect.top, 0], [buttons[2].rect.top, -2.5]]);
  });

  it.each([false, true])('distinguishes positive gaps, contact and likely overlap (trailing=%s)', async trailing => {
    const control = (dx: number) => button(trailing ? -dx : dx, square, 'Help', trailing ? 'flex-direction:row-reverse' : '');
    const { buttons, image, measurements, contacts, findings } = await scan(
      [-2, -3, -3.5, -6].map(control), '', 2, [1.5, 0.5, 0, -2.5],
    );
    const truth = buttons.map(a => reference(image, a, trailing));
    expect(truth.map(t => t.gap)).toEqual([1.5, 0.5, 0, -2.5]);
    expect(truth.slice(0, 3).every(t => !t.overlap)).toBe(true);
    expect(truth[3].overlap).toBeGreaterThan(0);
    expect(measurements.map(m => m.metrics.iconTextRowGap)).toEqual(truth.map(t => t.gap));
    expect(measurements.every(m => m.metrics.iconTextGap === undefined)).toBe(true);
    expect(contacts.map(f => [f.subject.id, f.deltaPx])).toEqual([[buttons[2].id, 0], [buttons[3].id, -2.5]]);
    expect(contacts[0].message).not.toContain('重叠');
    expect(contacts[1].message).toContain('疑似重叠');
    if (!trailing) {
      expect(findings.some(f => f.subject === buttons[3] && f.rule === 'pill-text-horizontal-asymmetry')).toBe(true);
    }

    const archived = buttons.map(({ iconTextHint, ...atom }) => atom);
    const legacy = analyzePillOpticalAlignment(archived, image, 2);
    expect(legacy.measurements).toHaveLength(4);
    expect(legacy.findings.some(f => f.rule === 'icon-text-contact')).toBe(false);
  });

  it('does not assign a text-colored stroke to the label, directly or through use', async () => {
    const { buttons, image, contacts, measurements } = await scan([
      ...['Help', 'Info', 'Buy'].map(label => button(-3, outlined, label)),
      button(-3, use.replace('#square', '#outlined'), 'Help'),
      button(-3, use.replace('<use', '<use stroke="currentColor" stroke-width="1"'), 'Help'),
    ], '', 2, [0.5, 0.5, 0.5, 0.5, 0.5]);
    for (const atom of buttons) expect(reference(image, atom)).toEqual({ gap: 0.5, overlap: 0 });
    expect(measurements).toHaveLength(5);
    expect(contacts).toEqual([]);
    expect(measurements.every(m => m.metrics.iconTextRowGap === undefined)).toBe(true);
  });

  it('requires continuous ink past the full stroke and never infers its penetration', async () => {
    const thick = outlined.replace('stroke-width="1"', 'stroke-width="2"');
    const { buttons, image, contacts, measurements } = await scan([
      button(-3.5, outlined, 'Help', 'font-size:15px'),
      button(4, thick, 'Select', 'flex-direction:row-reverse'),
      button(-6, `<g transform="translate(2 2) scale(.8)">${outlined}</g>`),
      button(-5, thick, 'Info', 'font-size:11px;letter-spacing:3px'), // First glyph hidden in the stroke.
      button(-6, use.replace('#square', '#outlined')),
      button(-6, outlined.replace('#0073e6', 'none')),
      button(-6, outlined.replace('#1a1e23', '#1a1e24')),
      button(-6, outlined, 'Select', 'color:transparent'),
    ], '', 2, [0]);
    expect(reference(image, buttons[0]).gap).toBe(0);
    for (const i of [1, 2, 3]) expect(reference(image, buttons[i], i === 1).overlap).toBeGreaterThan(0);
    expect(buttons[2].iconTextHint?.outlinedRect?.strokeWidthPx).toBeCloseTo(0.8);
    expect(buttons.slice(4).every(a => !a.iconTextHint)).toBe(true);
    expect(contacts.map(f => [f.subject.id, f.deltaPx])).toEqual(buttons.slice(0, 3).map(a => [a.id, 0]));
    expect(measurements.find(m => m.atom === buttons[3])?.metrics.iconTextRowGap).toBeUndefined();
  });

  it('requires visible, independently colored stroke ink and only counts painted geometry', async () => {
    const hidden = '<circle cx="10" cy="10" r="5"';
    const { buttons, image, contacts } = await scan([
      button(-2, outlineOnly, 'Help'),
      button(-3, outlineOnly, 'Help'),
      button(-3, use.replace('#square', '#outlineOnly'), 'Help'),
      button(-6, square + hidden + ' visibility="hidden"/>' + hidden + ' opacity="0"/>' +
        hidden + ' display="none"/>' + hidden + ' fill="none" stroke="transparent"/>', 'Help'),
      button(-6, use.replace('#square', '#decorated'), 'Help'),
      button(-6, square + hidden + ' fill="red"/>'),
      button(-6, outlineOnly.replace('width="1"', 'width="0"')),
      button(-6, outlineOnly.replace('#0073e6', 'transparent')),
      button(-6, outlineOnly.replace('#0073e6', 'currentColor')),
    ], '', 2, [1, 0, 0, -2.5, -2.5]);
    for (const atom of buttons.slice(3, 5)) {
      const truth = reference(image, atom);
      expect(truth.gap).toBe(-2.5);
      expect(truth.overlap).toBeGreaterThan(0);
    }
    expect(buttons.slice(0, 3).map(a => reference(image, a).gap)).toEqual([1, 0, 0]);
    expect(buttons.slice(5).every(a => !a.iconTextHint)).toBe(true);
    expect(contacts.map(f => [f.subject.id, f.deltaPx])).toEqual([
      [buttons[1].id, 0], [buttons[2].id, 0], [buttons[3].id, -2.5], [buttons[4].id, -2.5],
    ]);
  });

  it('does not extend the tips of a concave outline across its recess', async () => {
    const notch = '<path d="M2 2 H18 V3.5 H12 V16.5 H18 V18 H2Z" fill="none" stroke="#0073e6" stroke-width="1"/>';
    const { buttons, image, contacts } = await scan([button(-9, notch)], '', 2, [-0.5]);
    const truth = reference(image, buttons[0]);
    expect(truth.gap).toBe(-0.5);
    expect(truth.overlap).toBeGreaterThan(0);
    expect(contacts.map(f => f.deltaPx)).toEqual([0]);
  });

  it('distinguishes weak fringes from a stroke reappearing inside a glyph at DPR 1', async () => {
    const { buttons, image, contacts, measurements } = await scan([
      button(-3, outlineOnly, 'Help', 'font-size:15px;color:#777'),
      ...['#777', '#606060', '#1a1e23'].map(color => button(-3, outlineOnly, 'Help', 'color:' + color)),
      button(-6, outlineOnly),
    ], '', 1, [1, 1, 1, 0, -3]);
    const truth = buttons.map(a => reference(image, a, false, 1));
    expect(truth.map(t => t.gap)).toEqual([1, 1, 1, 0, -3]);
    expect(truth.slice(0, 4).every(t => !t.overlap)).toBe(true);
    expect(truth[4].overlap).toBeGreaterThan(0);
    expect(measurements.map(m => m.metrics.iconTextRowGap)).toEqual([1, 1, 1, 0, 0]);
    expect(contacts.map(f => f.subject.id)).toEqual(buttons.slice(3).map(a => a.id));
  });

  it('distinguishes a quantized gray stem from a weak stem over a faint blue edge', async () => {
    // Reproduce the nine-row leading edge of Liberation Sans Bold Help at DPR 1.
    // Paint the first two columns explicitly so the installed font cannot change
    // the coverage. The last control adds a faint icon fringe under the stem.
    const { buttons, image, measurements, contacts } = await scan(
      ['79', '7b', '7d', '79'].map(alpha => button(-2, outlineOnly, 'Help', 'color:#777;--edge:#777777' + alpha)),
      `span::before { content:""; position:absolute; left:-1px; top:5px; width:1px; height:9px;
         background:var(--edge); box-shadow:1px 0 #777 }
       button:last-child svg { box-shadow:inset -2px 0 #0073e606 }`, 1,
    );
    const rgb = (control: number, column: number, y: number) => {
      const { left, top } = buttons[control].rect;
      const i = ((top + 8 + y) * image.width + column * 144 + Math.round(left + 28)) * 4;
      return Array.from(image.data.subarray(i, i + 3));
    };
    for (let y = 0; y < 9; y++) {
      expect(rgb(0, 3, y)).toEqual([250, 251, 251]);
      expect(rgb(0, 1, y)).toEqual(rgb(0, 3, y));
      expect(rgb(0, 2, y)).toEqual([187, 188, 188]); // 63
      expect(rgb(1, 2, y)).toEqual([186, 187, 187]); // 64
      expect(rgb(2, 2, y)).toEqual([185, 186, 186]); // 65
      expect(rgb(1, 0, y)).toEqual(rgb(1, 2, y));
      expect(rgb(1, 1, y)).toEqual(rgb(1, 3, y));
      expect(rgb(3, 2, y)).toEqual(rgb(0, 2, y));
      expect(rgb(3, 1, y)).toEqual([244, 248, 250]);
      expect(rgb(3, 0, y)).toEqual([184, 186, 187]); // mixed, solved text ≈ 63.77
    }
    const truth = buttons.map(a => reference(image, a, false, 1));
    expect(truth.map(t => t.gap)).toEqual([1, 0, 0, 1]);
    expect(truth.every(t => t.overlap === 0)).toBe(true);
    expect(measurements.map(m => m.metrics.iconTextRowGap)).toEqual([1, 0, 0, undefined]);
    expect(contacts.map(f => f.subject.id)).toEqual([buttons[1].id, buttons[2].id]);
  });

  it('separates the two antialiased contributions at fractional DPR', async () => {
    const { buttons, image, contacts } = await scan([
      button(3, square, 'Buy', 'flex-direction:row-reverse'),
      button(-3.5, outlineOnly, 'Help'),
    ], '', 1.5, [1 / 1.5, -1 / 1.5]);
    expect(reference(image, buttons[0], true, 1.5)).toEqual({ gap: 1 / 1.5, overlap: 0 });
    const covered = reference(image, buttons[1], false, 1.5);
    expect(covered.gap).toBe(-1 / 1.5);
    expect(covered.overlap).toBeGreaterThan(0);
    expect(contacts.map(f => f.subject.id)).toEqual([buttons[1].id]);
  });

  it('reports only contact when independent layers overlap by one physical pixel', async () => {
    const { buttons, contacts, image } = await scan([
      button(-4, square, 'Help'), button(4, square, 'Help', 'flex-direction:row-reverse'),
    ], '', 2, [-0.5, -0.5]);
    for (const [i, atom] of buttons.entries()) {
      const truth = reference(image, atom, i === 1);
      expect(truth.gap).toBe(-0.5);
      expect(truth.overlap).toBeGreaterThan(0);
    }
    expect(contacts.map(f => f.deltaPx)).toEqual([0, 0]);
  });

  it('rejects invalid hint geometry and colors before measuring or reporting contact', async () => {
    const { buttons: [atom], image } = await scan([button(-6)]);
    const hint = atom.iconTextHint!;
    const verify = (invalid: unknown, field: string) => {
      const bad = { ...atom, iconTextHint: invalid } as VisualAtom;
      const viewport = { width: image.width / 2, height: image.height / 2 };
      expect(() => measurePillOpticalInImage(bad, image, 2, 'px', { bgDiffThreshold: 16, inkDiffThreshold: 28 }))
        .toThrow(field);
      expect(() => analyzePillOpticalAlignment([bad], image, 2)).toThrow(field);
      expect(() => analyzePillOpticalAlignment([{ ...bad, controlTag: 'icon-button' }], image, 2)).toThrow(field);
      expect(() => analyzeAtomsAndOptical({ atoms: [bad], viewport, scaleFactor: 2, decodedScreenshot: image }))
        .toThrow(field);
      expect(() => analyzeAtomsAndOptical({ atoms: [bad], viewport })).toThrow(field);
    };
    for (const key of ['icon', 'text'] as const) {
      for (const patch of [{ height: -1 }, { left: NaN }, { midY: Infinity }, { midX: 1 }, { width: 4 }]) {
        verify({ ...hint, [key]: { ...hint[key], ...patch } }, 'iconTextHint.' + key);
      }
    }
    for (const key of ['textColor', 'strokeColor']) {
      for (const color of [null, [], Array(3), [0, 0, 0, 0], [0, '0', 0], [-1, 0, 0], [0, 256, 0], [0, 0, NaN], [0, 1.5, 2]]) {
        verify({ ...hint, [key]: color }, 'iconTextHint.' + key);
      }
    }
    const outlinedHint = { ...hint, strokeColor: hint.textColor };
    const rect = { strokeWidthPx: 1, fillColor: [0, 115, 230] };
    verify({ ...hint, outlinedRect: rect }, 'outlinedRect');
    verify({ ...outlinedHint, outlinedRect: null }, 'outlinedRect');
    verify({ ...outlinedHint, outlinedRect: { ...rect, fillColor: hint.textColor } }, 'outlinedRect.fillColor');
    verify({ ...outlinedHint, outlinedRect: { ...rect, fillColor: [0, 256, 0] } }, 'outlinedRect.fillColor');
    for (const strokeWidthPx of [NaN, Infinity, -1, 0, '1', hint.icon.width]) {
      verify({ ...outlinedHint, outlinedRect: { ...rect, strokeWidthPx } }, 'outlinedRect.strokeWidthPx');
    }
  });

  it('uses rendered sprite and scaled run positions, including a trailing icon', async () => {
    const { buttons, image, contacts } = await scan([
      button(-6, use),
      button(-6, `<g transform="translate(2 2)"><g transform="scale(.8)">${square}</g></g>`),
      button(-6, square, '<b style="display:block;transform-origin:left;transform:scaleX(.9)">Select</b>'),
      button(-6, square, 'Select', 'transform:scale(1.25);transform-origin:left'),
      button(6, square, 'Select', 'flex-direction:row-reverse'),
    ], 'button { color:#1a1e23 }');
    expect(buttons.map(b => b.iconTextHint?.icon.width)).toEqual([15, 12, 15, 18.75, 15]);
    expect(buttons[2].iconTextHint!.text.width).toBeLessThan(buttons[0].iconTextHint!.text.width);
    expect(contacts.map(f => f.subject.id)).toEqual(buttons.map(b => b.id));
    for (const [i, atom] of buttons.entries()) expect(reference(image, atom, i === 4).overlap).toBeGreaterThan(0);
    const en = analyzePillOpticalAlignment(buttons, image, 2, 'px', { lang: 'en' });
    expect(en.findings.some(f => f.rule === 'icon-text-contact' && /likely.*overlap/i.test(f.message))).toBe(true);
  });

  it('rejects hidden or clipped labels, transparent decoration and ambiguous ink', async () => {
    const { buttons, image, measurements, contacts } = await scan([
      button(-6, square, '<b style="visibility:hidden">Select</b>'),
      button(-6, square, '<b style="opacity:0">Select</b>'),
      button(-6, square, '<b style="display:block;overflow:hidden;width:38px;text-indent:42px">Select</b>'),
      button(-6, square, '<b style="display:block;overflow:clip;width:28px">Select</b>'),
      button(-6, square.replace('#0073e6', 'transparent')),
      button(-6, use),
      button(-6, square.replace('#0073e6', '#1a1e23')),
      button(-6, '<rect width="8" height="18" fill="#0073e6"/>'),
      button(-6, '<path d="M0 0 H20 V2 H8 V19 H0Z" fill="#0073e6"/>'),
      button(-6, square, 'Select', 'color:transparent'),
    ], 'use { opacity:0 }');
    expect(buttons.slice(0, 3).every(a => a.controlTag === 'icon-button')).toBe(true);
    expect(buttons.slice(0, 6).every(a => a.iconTextHint === undefined)).toBe(true);
    expect(buttons[3].text).toBe('Select');
    expect(measurements.some(m => m.atom === buttons[3])).toBe(true);
    expect(buttons[8].iconTextHint!.icon.right).toBeGreaterThan(buttons[8].iconTextHint!.text.left);
    expect(reference(image, buttons[8]).gap).toBeGreaterThan(0);
    expect(contacts).toEqual([]);
  });
});
