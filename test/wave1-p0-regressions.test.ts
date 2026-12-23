import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { decodePng, type PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { mergeAdditionalFindings } from '../src/core/rails/score.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'reg-1',
    ancestorAtomIds: [],
    rect: box(left, top, width, height),
    ...overrides,
  };
}

function createCanvas(width: number, height: number, bg: [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function fillRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number],
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

describe('Wave 1 P0 pure core regressions (Packs 2, 3, 4)', () => {
  it('P0-Pack 2 (C3): exempts left-aligned borderless heading right edges and variable-width flow-wrapped button rows while catching row-start drift', () => {
    const atoms: VisualAtom[] = [
      // Left-aligned borderless headings with different text widths -> 0 x-rail-right-drift
      makeAtom('h1-title', 80, 40, 200, 36, {
        kind: 'heading',
        subKind: 'heading',
        tag: 'h1',
        hasDistinctSurface: false,
      }),
      makeAtom('h2-usage', 80, 96, 208, 28, {
        kind: 'heading',
        subKind: 'heading',
        tag: 'h2',
        hasDistinctSurface: false,
      }),
      // Row 1: [Default (82)] [Primary (86)] [Success (88)] gap=12
      makeAtom('r1-b1', 80, 160, 82, 32),
      makeAtom('r1-b2', 174, 160, 86, 32),
      makeAtom('r1-b3', 272, 160, 88, 32),
      // Row 2: [Plain (66)] [Primary (86)] [Success (88)] gap=12 (left-aligned at 80)
      makeAtom('r2-b1', 80, 208, 66, 32),
      makeAtom('r2-b2', 158, 208, 86, 32),
      makeAtom('r2-b3', 256, 208, 88, 32),
      // Row 3: [Round (74)] [Primary (86)] [Success (88)] gap=12 (left-aligned at 80)
      makeAtom('r3-b1', 80, 256, 74, 32),
      makeAtom('r3-b2', 166, 256, 86, 32),
      makeAtom('r3-b3', 264, 256, 88, 32),
      // Row 4: row-start button intentionally drifted +5px right -> MUST still catch x-rail-left-drift!
      makeAtom('r4-b1-drifted', 85, 304, 70, 32),
      makeAtom('r4-b2', 167, 304, 86, 32),
    ];

    const res = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const xDrifts = res.findings.filter(
      (f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift',
    );
    expect(xDrifts.some((f) => f.subject.id === 'h1-title' || f.subject.id === 'h2-usage')).toBe(false);
    expect(
      xDrifts.some((f) =>
        ['r1-b1', 'r1-b2', 'r1-b3', 'r2-b1', 'r2-b2', 'r2-b3', 'r3-b1', 'r3-b2', 'r3-b3', 'r4-b2'].includes(
          f.subject.id,
        ),
      ),
    ).toBe(false);
    expect(
      xDrifts.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'r4-b1-drifted'),
    ).toBe(true);
  });

  it('P0-Pack 2 (C6): splits sibling-gap-inconsistent runs across horizontal and vertical separators', () => {
    const atoms: VisualAtom[] = [
      // Vertical menu with 4 items and a horizontal separator between item 3 and item 4
      makeAtom('m1', 100, 100, 180, 32),
      makeAtom('m2', 100, 136, 180, 32), // gap 4
      makeAtom('m3', 100, 172, 180, 32), // gap 4
      // separator at y=208..209
      makeAtom('m4', 100, 217, 180, 32), // gap 13 across separator -> should NOT flag
      // Horizontal toolbar with 3 buttons and a vertical divider between t2 and t3
      makeAtom('t1', 400, 100, 36, 36),
      makeAtom('t2', 440, 100, 36, 36), // gap 4
      // vertical separator at x=488..489
      makeAtom('t3', 501, 100, 64, 36), // gap 25 across separator -> should NOT flag
    ];

    const separators: BoxRect[] = [
      box(104, 208, 172, 1),
      box(488, 106, 1, 24),
    ];

    const withSep = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }, { separators });
    expect(withSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // Without separators, the uneven gap is still caught
    const withoutSep = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(withoutSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent').length).toBeGreaterThanOrEqual(1);
  });

  it('P0-Pack 2 (C7f/C7h): exempts header flush slot and borderless centered header icon buttons while keeping TP-3 margin asymmetry and TP-4/TP-5 header y-rail misalign', () => {
    const atoms: VisualAtom[] = [
      // Top header flush right slot + two borderless centered icon buttons (36px vs 40px, touching at 0px)
      makeAtom('hdr-search', 280, 12, 36, 36, {
        inPageHeader: true,
        hasDistinctSurface: false,
        controlTag: 'icon-button',
      }),
      makeAtom('hdr-menu', 316, 10, 40, 40, {
        inPageHeader: true,
        hasDistinctSurface: false,
        controlTag: 'icon-button',
      }),
      makeAtom('hdr-flush', 353, 10, 40, 40, {
        inPageHeader: true,
        hasDistinctSurface: false,
        controlTag: 'icon-button',
      }),
      // Main content card touching left viewport edge -> MUST STILL fire viewport-edge-flush
      makeAtom('main-card-flush', 0, 120, 320, 180, {
        kind: 'card',
        subKind: 'card',
        tag: 'section',
        regionId: 'reg-main',
      }),
      // Header controls with genuine +6px vertical drop (TP-4/TP-5 pattern) -> MUST STILL fire y-rail-row-misalign
      makeAtom('dt-search', 20, 12, 140, 32, {
        inPageHeader: true,
        hasDistinctSurface: true,
        regionId: 'reg-hdr2',
      }),
      makeAtom('dt-drop', 180, 18, 100, 32, {
        inPageHeader: true,
        hasDistinctSurface: true,
        regionId: 'reg-hdr2',
      }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 393, height: 852 },
      checkPillOptical: false,
    });
    expect(
      res.findings.some((f) => f.rule === 'viewport-edge-flush' && f.subject.id === 'hdr-flush'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.rule === 'viewport-edge-flush' && f.subject.id === 'main-card-flush'),
    ).toBe(true);
    expect(
      res.findings.some((f) => f.rule === 'row-height-inconsistent' && f.subject.id === 'hdr-menu'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.rule === 'element-crowded' && f.subject.id === 'hdr-menu'),
    ).toBe(false);
    expect(
      res.findings.some(
        (f) =>
          f.rule === 'y-rail-row-misalign' &&
          (f.subject.id === 'dt-drop' || f.subject.id === 'dt-search'),
      ),
    ).toBe(true);
  });

  it('P0-Pack 3 (C4/C7d/C7e/C7g): optical icon compensation, outer ring-1 boundary, borderless field exemption, and TP-10 jammed-edge preservation', () => {
    const img = createCanvas(600, 400, [255, 255, 255]);
    // Ensure rendered variance across the screenshot so surface-boundary-invisible activates
    fillRect(img, 0, 300, 600, 100, [241, 245, 249]);

    // 1. Leading-icon chip (left gap 7px, right gap 11px -> delta -4px, optical icon compensation) -> 0 FP
    fillRect(img, 20, 20, 120, 32, [241, 245, 249]);
    fillRect(img, 27, 30, 12, 12, [30, 41, 59]); // leading icon at left+7
    fillRect(img, 45, 30, 84, 12, [30, 41, 59]); // text ending at right-11 (20+120-11=129)

    // 2. TP-10 pattern: severe jammed-left button (left gap 2.5px, right gap 21px -> delta -18.5px) -> MUST fire!
    fillRect(img, 170, 20, 110, 32, [241, 245, 249]);
    fillRect(img, 173, 30, 12, 12, [30, 41, 59]);
    fillRect(img, 191, 30, 68, 12, [30, 41, 59]); // ends at 259 -> right gap = 21px

    // 3. Borderless input field (`hasDistinctSurface: false`) with asymmetric text -> 0 field-text-optical-drift
    fillRect(img, 20, 80, 180, 34, [255, 255, 255]);
    fillRect(img, 32, 98, 90, 12, [30, 41, 59]); // sits low

    // 4. White popover card with outer 1px ring (`ring-1` at 1px outside box) -> 0 surface-boundary-invisible
    fillRect(img, 29, 149, 162, 102, [215, 219, 224]); // 1px outer ring around [30, 150, 160, 100]
    fillRect(img, 30, 150, 160, 100, [255, 255, 255]);

    // 5. Truly invisible white-on-white card (no border, no ring, no shadow) -> MUST fire surface-boundary-invisible
    fillRect(img, 230, 150, 160, 100, [255, 255, 255]);

    // 6. Centered "Sign up" button with descender tail extending lower (top 11px, core 11..21px, descender tail 22..25px)
    fillRect(img, 320, 20, 100, 32, [30, 41, 59]); // pill y=20..52 (midY=36)
    fillRect(img, 340, 31, 60, 10, [255, 255, 255]); // cap-to-baseline body y=31..41 (midY=36 -> dead center!)
    fillRect(img, 355, 41, 8, 4, [255, 255, 255]); // g descender tail y=41..45 (bottom gap = 7px vs top 11px)

    const atoms: VisualAtom[] = [
      makeAtom('icon-chip', 20, 20, 120, 32, {
        subKind: 'pill',
        isPillCandidate: true,
        hasDistinctSurface: true,
        hasLeadingIcon: true,
        hasTrailingIcon: false,
        text: 'Edit this page',
      }),
      makeAtom('tp10-jammed', 170, 20, 110, 32, {
        subKind: 'button',
        isPillCandidate: true,
        hasDistinctSurface: true,
        hasLeadingIcon: true,
        hasTrailingIcon: false,
        text: 'Changelog',
      }),
      makeAtom('borderless-field', 20, 80, 180, 34, {
        subKind: 'field',
        tag: 'input',
        hasDistinctSurface: false,
        text: 'Search',
      }),
      makeAtom('ring-popover', 30, 150, 160, 100, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        hasDistinctSurface: true,
      }),
      makeAtom('ghost-card', 230, 150, 160, 100, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        hasDistinctSurface: true,
      }),
      makeAtom('signup-desc', 320, 20, 100, 32, {
        subKind: 'button',
        isPillCandidate: true,
        hasDistinctSurface: true,
        text: 'Sign up',
      }),
    ];

    const res = analyzePillOpticalAlignment(atoms, img, 1);
    expect(
      res.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'icon-chip'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'tp10-jammed'),
    ).toBe(true);
    expect(
      res.findings.some((f) => f.rule === 'field-text-optical-drift' && f.subject.id === 'borderless-field'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'ring-popover'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'ghost-card'),
    ).toBe(true);
    expect(
      res.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry' && f.subject.id === 'signup-desc'),
    ).toBe(false);
  });

  it('P0-Pack 4 (C2): exempts disabled controls from low-contrast-text and caps repeated brand-color contrast score penalty', () => {
    const img = createCanvas(400, 120, [255, 255, 255]);
    // Disabled low-contrast button (#b8b8b8 on #f5f5f5)
    fillRect(img, 20, 20, 120, 34, [245, 245, 245]);
    fillRect(img, 36, 31, 88, 12, [184, 184, 184]);
    // Active severe low-contrast badge (#94a3b8 on #e2e8f0 -> ~2.0:1, TP-7/8/9 pattern)
    fillRect(img, 180, 20, 120, 34, [226, 232, 240]);
    fillRect(img, 196, 31, 88, 12, [148, 163, 184]);

    const optRes = analyzePillOpticalAlignment(
      [
        makeAtom('disabled-btn', 20, 20, 120, 34, {
          isPillCandidate: true,
          isDisabled: true,
          hasDistinctSurface: true,
          text: 'Disabled',
        }),
        makeAtom('active-low-contrast', 180, 20, 120, 34, {
          isPillCandidate: true,
          hasDistinctSurface: true,
          text: 'PREVIEW',
        }),
      ],
      img,
      1,
    );
    expect(
      optRes.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'disabled-btn'),
    ).toBe(false);
    expect(
      optRes.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'active-low-contrast'),
    ).toBe(true);

    // 20 identical brand-color low-contrast findings must all be preserved without collapsing clean gridScore to 0
    const alignedAtoms = Array.from({ length: 20 }, (_, i) =>
      makeAtom(`brand-${i}`, 80 + (i % 5) * 110, 80 + Math.floor(i / 5) * 50, 90, 32),
    );
    const base = analyzeRailGrid(alignedAtoms, { width: 1280, height: 800 });
    expect(base.metrics.gridScore).toBe(100);
    const repeatedContrast: LayoutFinding[] = alignedAtoms.map((atom, i) => ({
      id: `OPT-${i + 1}`,
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: atom,
      anchor: atom,
      deltaPx: -1.72,
      crossRegion: false,
      opticalMetrics: {
        pillRect: atom.rect,
        inkRect: atom.rect,
        topGap: 8,
        bottomGap: 8,
        asymmetry: 0,
        leftGap: 12,
        rightGap: 12,
        horizontalAsymmetry: 0,
        textLeftInset: 12,
        hasDescender: false,
        contrastRatio: 2.78,
        unit: 'px',
      },
      message: 'low contrast brand button',
    }));
    const merged = mergeAdditionalFindings(base, repeatedContrast);
    expect(merged.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(20);
    expect(merged.metrics.gridScore).toBeGreaterThanOrEqual(82);
  });
});

describe('Wave 1 P0 Chromium regressions (Packs 1, 2, 3, 4)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  });
  afterAll(async () => {
    await browser?.close();
  });

  it('P0-Pack 1 (C1): culls reveal-footer links fully covered behind an opaque <main> while preserving real sibling overlaps', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      main { position: relative; z-index: 2; background: #ffffff; min-height: 1200px; padding: 40px; }
      footer { position: fixed; left: 0; right: 0; bottom: 0; height: 260px; z-index: 0; background: #f8fafc; padding: 40px; }
      .btn { display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #2563eb; color: #fff; text-decoration: none; font: 500 14px Arial; }
    </style>
    <main>
      <div style="margin-top:520px;display:flex;gap:12px;">
        <button id="fg-1" class="btn">Primary</button>
        <button id="fg-2" class="btn">Secondary</button>
      </div>
    </main>
    <footer>
      <a id="hidden-footer-link" class="btn" href="#discord" style="margin-top:40px;">Join Discord</a>
    </footer>`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect(extracted.atoms.some((a) => a.selector === '#hidden-footer-link')).toBe(false);
    expect(extracted.atoms.some((a) => a.selector === '#fg-1')).toBe(true);
    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    expect(res.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
  });

  it('P0-Pack 1 (C5): tags controls inside a compact fixed FAB container as isFloatingTool and exempts control-control and control-card overlaps', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      .card { margin: 560px 24px 0; height: 220px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; padding: 20px; }
      .fab-wrap { position: fixed; right: 20px; bottom: 20px; z-index: 50; }
      .fab-btn { height: 40px; padding: 0 14px; border: 0; border-radius: 999px; background: #4f46e5; color: #fff; font: 600 14px Arial; }
    </style>
    <section class="card">
      <h2 id="under-h2" style="margin-top:140px;text-align:right;font:600 20px Arial;">Section</h2>
    </section>
    <div class="fab-wrap"><button id="fab-customize" class="fab-btn">Customize</button></div>`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const fab = extracted.atoms.find((a) => a.selector === '#fab-customize');
    expect(fab?.isFloatingTool).toBe(true);
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    expect(res.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
  });

  it('P0-Pack 1 (C8): extracts atoms inside full-screen absolute app shell when body has overflow:hidden and height:0', async () => {
    await page.setContent(`<!doctype html><style>
      html { overflow: visible; }
      body { margin: 0; overflow: hidden; }
      .root-shell { position: absolute; inset: 0; overflow: hidden; background: #fff; padding: 40px; }
      button { height: 34px; padding: 0 14px; border: 1px solid #d1d5db; border-radius: 6px; background: #fff; font: 14px Arial; }
    </style>
    <div id="app">
      <div class="root-shell">
        <button id="shell-btn-1">Default</button>
        <button id="shell-btn-2" style="margin-left:12px;">Primary</button>
      </div>
    </div>`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect(extracted.atoms.map((a) => a.selector)).toEqual(
      expect.arrayContaining(['#shell-btn-1', '#shell-btn-2']),
    );
  });

  it('P0-Pack 1 (C8): retries SPA cold-start hydration when initial pass finds 0 atoms on a scripted page', async () => {
    const html = `<!doctype html><body><div id="root"></div><script>
      setTimeout(() => {
        document.getElementById('root').innerHTML =
          '<main style="padding:40px"><button id="hydrated-a" style="height:36px;padding:0 16px;border:1px solid #cbd5e1;background:#fff">Save</button>' +
          '<button id="hydrated-b" style="height:36px;margin-left:12px;padding:0 16px;border:1px solid #cbd5e1;background:#fff">Cancel</button></main>';
      }, 350);
    </script></body>`;
    const { results } = await scanUrls({
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(html)],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      checkPillOptical: false,
      waitAfterLoadMs: 0,
    });
    expect(results[0]?.error).toBeUndefined();
    expect(results[0]?.analysis.metrics.totalAtoms).toBeGreaterThanOrEqual(2);
  });

  it('P0-Pack 1 (C8): normalizes ephemeral per-mount framework IDs across multi-layer reload without duplicate visits', async () => {
    const html = `<!doctype html><style>button{height:36px;padding:0 12px;font:14px Arial}</style>
      <div id="mount"></div>
      <script>
        const rand = Math.random().toString(36).slice(2, 11) + '9';
        const mount = document.getElementById('mount');
        mount.innerHTML =
          '<div role="tablist"><button role="tab" id="mantine-' + rand + '-tab-a" aria-selected="true">Demo.tsx</button>' +
          '<button role="tab" id="mantine-' + rand + '-tab-b" aria-selected="false">Styles.css</button></div>' +
          '<button id="mantine-' + rand + '" aria-haspopup="menu" aria-controls="mantine-' + rand + '-dd">v9.9.1</button>' +
          '<div id="mantine-' + rand + '-dd" role="menu" hidden style="width:160px;height:90px;border:1px solid #ccc;background:#fff"><div role="menuitem">v9.9.0</div></div>';
        const trigger = document.getElementById('mantine-' + rand);
        const menu = document.getElementById('mantine-' + rand + '-dd');
        // Stubborn menu forces a reload recovery
        trigger.onclick = () => { menu.hidden = false; };
      </script>`;
    const { results } = await scanUrls({
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(html)],
      viewports: [VIEWPORT_PRESETS['13inch']],
      exploreLayers: true,
      maxLayersPerPage: 3,
      captureScreenshots: 'never',
      checkPillOptical: false,
      waitAfterLoadMs: 0,
    });
    expect(results.map((r) => r.error).filter(Boolean)).toEqual([]);
    const menuLayers = results.filter((r) => r.layer?.label === 'v9.9.1');
    expect(menuLayers).toHaveLength(1);
  });

  it('P0-Pack 3 & 4 (C2/C4/C7d): extracts split <kbd> search triggers as placeholder+left-aligned, borderless inputs as hasDistinctSurface:false, and disabled controls as isDisabled:true', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { background: #fff; padding: 32px; display: flex; gap: 16px; align-items: center; font: 14px Arial; }
      #kbd-search { display: inline-flex; align-items: center; gap: 16px; width: 180px; height: 36px; padding: 0 8px 0 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; color: #8c95a3; }
      #kbd-search kbd { font-size: 11px; padding: 2px 5px; border: 1px solid #cbd5e1; border-radius: 4px; margin-left: auto; }
      #borderless-in { width: 180px; height: 34px; border: none; background: #fff; color: #111; }
      #disabled-btn { height: 34px; padding: 0 14px; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; color: #cbd5e1; }
      #disabled-chip { display: inline-flex; align-items: center; height: 28px; padding: 0 12px; border: 1px solid #e2e8f0; border-radius: 999px; background: #f8fafc; color: #94a3b8; opacity: 0.45; pointer-events: none; }
    </style>
    <button id="kbd-search"><span>Quick search</span><kbd>⌘K</kbd></button>
    <input id="borderless-in" value="Query" />
    <button id="disabled-btn" disabled>Disabled Action</button>
    <span id="disabled-chip" aria-disabled="true">Copy Markdown</span>`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const searchBtn = extracted.atoms.find((a) => a.selector === '#kbd-search');
    const borderless = extracted.atoms.find((a) => a.selector === '#borderless-in');
    const disabledBtn = extracted.atoms.find((a) => a.selector === '#disabled-btn');
    const disabledChip = extracted.atoms.find((a) => a.selector === '#disabled-chip');

    expect(searchBtn?.isLeftAlignedContent).toBe(true);
    expect(searchBtn?.isPlaceholder).toBe(true);
    expect(borderless?.hasDistinctSurface).toBe(false);
    expect(disabledBtn?.isDisabled).toBe(true);
    expect(disabledChip?.isDisabled).toBe(true);

    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    expect(
      res.findings.some((f) => f.subject.selector === '#kbd-search' && (f.rule === 'low-contrast-text' || f.rule === 'pill-text-horizontal-asymmetry')),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.subject.selector === '#borderless-in' && f.rule === 'field-text-optical-drift'),
    ).toBe(false);
    expect(
      res.findings.some((f) => (f.subject.selector === '#disabled-btn' || f.subject.selector === '#disabled-chip') && f.rule === 'low-contrast-text'),
    ).toBe(false);
  });
});
