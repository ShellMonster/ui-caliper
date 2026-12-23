import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/dom-extractor.js';
import { analyzePillOpticalAlignment } from '../src/core/pill-optical.js';
import { decodePng } from '../src/core/png-codec.js';
import { analyzeSpacingAndGeometry } from '../src/core/spacing-rules.js';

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
    expect(analyzeSpacingAndGeometry(atoms, viewport).findings.some(f => f.rule === 'element-crowded')).toBe(false);
  } finally {
    await browser.close();
  }
});
