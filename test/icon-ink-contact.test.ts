import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/dom-extractor.js';
import { analyzePillOpticalAlignment } from '../src/core/pill-optical.js';
import { decodePng, type PixelImage } from '../src/core/png-codec.js';
import type { VisualAtom } from '../src/core/types.js';

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

const square = '<rect x="2.5" y="2.5" width="15" height="15" rx="3" fill="#0073e6"/>';
const use = '<use href="#square" width="20" height="20"/>';
const button = (offset: number, shape = square, label = 'Select', style = '') =>
  `<button style="${style}"><svg width="20" height="20" aria-hidden="true">${shape}</svg>` +
  `<span style="left:${offset}px">${label}</span></button>`;

async function scan(controls: string[], css = '') {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 2, offline: true });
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
    </defs></svg>
    <main>${['both', 'icon', 'text', 'blank'].map(name =>
      `<section class="${name}">${controls.join('')}</section>`).join('')}</main>`);
    const before = await page.screenshot();
    const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect((await page.screenshot()).equals(before)).toBe(true);
    const buttons = atoms.filter(a => a.tag === 'button' && a.rect.left < 144);
    expect(buttons).toHaveLength(controls.length);
    const image = decodePng(before);
    const { measurements, findings } = analyzePillOpticalAlignment(buttons, image, 2);
    const contacts = findings.filter(f => f.rule === 'icon-text-contact');
    return { buttons, image, measurements, contacts, findings };
  } finally {
    await page.close();
  }
}

// Three static copies share the original's subpixel origin. Compare each layer
// against the empty control independently of the analyzer's hints and colors.
function reference(image: PixelImage, atom: VisualAtom) {
  const r = atom.rect;
  let gap = Infinity;
  let overlap = 0;
  for (let y = Math.round(r.top * 2); y < Math.round(r.bottom * 2); y++) {
    let end = -Infinity;
    let first = Infinity;
    for (let x = Math.round(r.left * 2); x < Math.round(r.right * 2); x++) {
      const i = (y * image.width + x) * 4;
      const stride = 144 * 2 * 4;
      const painted = (column: number) => [0, 1, 2].some(c =>
        Math.abs(image.data[i + column * stride + c] - image.data[i + 3 * stride + c]) >= 64);
      const icon = painted(1);
      const text = painted(2);
      if (icon) end = x + 1;
      if (text) first = Math.min(x, first);
      if (icon && text) overlap++;
    }
    gap = Math.min(gap, first - end);
  }
  return { gap: gap / 2, overlap };
}

describe('icon and label contact', () => {
  it('distinguishes positive gaps, contact and likely overlap without inventing a group gap', async () => {
    // Compensate for the installed font's side bearing using only the isolated layers.
    const calibration = await scan([button(-3.5)]);
    const bearing = reference(calibration.image, calibration.buttons[0]).gap;
    const offsets = [-2, -3, -3.5, -6].map(dx => button(dx - bearing));
    const { buttons, image, measurements, contacts, findings } = await scan(offsets);
    const truth = buttons.map(a => reference(image, a));
    expect(truth.map(t => t.gap)).toEqual([1.5, 0.5, 0, -2.5]);
    expect(truth.slice(0, 3).every(t => !t.overlap)).toBe(true);
    expect(truth[3].overlap).toBeGreaterThan(0);
    expect(measurements.map(m => m.metrics.iconTextRowGap)).toEqual(truth.map(t => t.gap));
    expect(measurements.every(m => m.metrics.iconTextGap === undefined)).toBe(true);
    expect(contacts.map(f => [f.subject.id, f.deltaPx])).toEqual([[buttons[2].id, 0], [buttons[3].id, -2.5]]);
    expect(contacts[0].message).not.toContain('重叠');
    expect(contacts[1].message).toContain('疑似重叠');
    expect(findings.some(f => f.subject === buttons[3] && f.rule === 'pill-text-horizontal-asymmetry')).toBe(true);

    const archived = buttons.map(({ iconTextHint, ...atom }) => atom);
    const legacy = analyzePillOpticalAlignment(archived, image, 2);
    expect(legacy.measurements).toHaveLength(4);
    expect(legacy.findings.some(f => f.rule === 'icon-text-contact')).toBe(false);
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
    for (const button of buttons.slice(0, 4)) expect(reference(image, button).overlap).toBeGreaterThan(0);
    const en = analyzePillOpticalAlignment(buttons, image, 2, 'px', { lang: 'en' });
    expect(en.findings.some(f => f.rule === 'icon-text-contact' && /likely.*overlap/i.test(f.message))).toBe(true);
  });

  it('rejects hidden or clipped labels, transparent decoration and ambiguous ink', async () => {
    const { buttons, measurements, contacts } = await scan([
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
    expect(contacts).toEqual([]);
  });
});
