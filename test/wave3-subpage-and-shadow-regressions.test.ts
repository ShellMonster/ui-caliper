import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { isolateOtherOverlaySurfacesInBrowser } from '../src/adapters/web/programs/isolateOtherOverlaySurfacesInBrowser.js';
import {
  analyzeAtomsAndOptical,
  analyzePillOpticalAlignment,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  createPixelImage,
  decodePng,
  encodePng,
  scanUrls,
  type BoxRect,
  type VisualAtom,
} from '../src/index.js';

function rect(left: number, top: number, width: number, height: number): BoxRect {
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
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: rect(left, top, width, height),
    ...overrides,
  };
}

function fillPixelRect(
  img: ReturnType<typeof createPixelImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, Math.round(x0 + w));
  const yEnd = Math.min(img.height, Math.round(y0 + h));
  for (let y = Math.max(0, Math.round(y0)); y < yEnd; y++) {
    for (let x = Math.max(0, Math.round(x0)); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

function drawBorderedRect(
  img: ReturnType<typeof createPixelImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  fill: [number, number, number, number],
  border: [number, number, number, number],
): void {
  fillPixelRect(img, x0, y0, w, h, border);
  fillPixelRect(img, x0 + 1, y0 + 1, w - 2, h - 2, fill);
}

function makeSolidPngDataUrl(width: number, height: number, rgba: [number, number, number, number]): string {
  const img = createPixelImage(width, height, rgba);
  return `data:image/png;base64,${encodePng(img).toString('base64')}`;
}

describe('Wave 3 pure core regressions (W3-1, W3-3, W3-5, W3-6, W3-7)', () => {
  it('W3-1: deduplicates N×M same-row conflicts to per-outlier findings, stratifies primary vs utility nav tiers, and preserves Steam/CanIUse/Python TP guards', () => {
    // 1a. Same-font N×M scenario (10 links at 24px vs 3 links at 15px in same group):
    //     MUST collapse 30 height + 18 y-rail pairs to at most 3 height + 3 y-rail (1 per outlier).
    const sameFontRow: VisualAtom[] = [
      ...Array.from({ length: 10 }, (_, i) =>
        makeAtom(`nav-${i}`, 80 + i * 70, 17, 56, 24.3, {
          subKind: 'nav-link',
          tag: 'a',
          regionId: 'hdr',
          inPageHeader: true,
          controlGroupId: 'grp-same',
          fontSizePx: 14,
        }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeAtom(`aux-${i}`, 820 + i * 70, 18, 56, 15, {
          subKind: 'nav-link',
          tag: 'a',
          regionId: 'hdr',
          inPageHeader: true,
          controlGroupId: 'grp-same',
          fontSizePx: 14,
        }),
      ),
    ];
    const dedupRes = analyzeRailGrid(sameFontRow, { width: 1280, height: 800 });
    expect(dedupRes.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(3);
    expect(dedupRes.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(3);

    // 1b. Primary nav vs smaller-font utility nav in distinct semantic groups (shmetro pattern): 0 cross-tier findings
    const stratifiedRow: VisualAtom[] = sameFontRow.map((a) =>
      a.id.startsWith('aux-')
        ? { ...a, controlGroupId: 'grp-util', fontSizePx: 13 }
        : { ...a, controlGroupId: 'grp-primary', fontSizePx: 14.3 },
    );
    const stratifiedRes = analyzeRailGrid(stratifiedRow, { width: 1280, height: 800 });
    expect(stratifiedRes.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
    expect(stratifiedRes.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);

    // 1c. TP-2 Guard (Steam 2 vs 2 equal-sized groups in same container & same font): MUST still report outliers clearly!
    const steamRow: VisualAtom[] = [
      makeAtom('store', 220, 0, 70, 72.5, { subKind: 'nav-link', tag: 'a', regionId: 'hdr', controlGroupId: 'grp-steam', fontSizePx: 16 }),
      makeAtom('community', 300, 0, 100, 72.5, { subKind: 'nav-link', tag: 'a', regionId: 'hdr', controlGroupId: 'grp-steam', fontSizePx: 16 }),
      makeAtom('about', 419, 0, 69, 68, { subKind: 'nav-link', tag: 'a', regionId: 'hdr', controlGroupId: 'grp-steam', fontSizePx: 16 }),
      makeAtom('support', 488, 0, 87, 68, { subKind: 'nav-link', tag: 'a', regionId: 'hdr', controlGroupId: 'grp-steam', fontSizePx: 16 }),
    ];
    const steamRes = analyzeRailGrid(steamRow, { width: 1280, height: 800 });
    expect(steamRes.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(2);
    expect(steamRes.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(2);

    // 1d. TP-4 Guard (CanIUse input vs Settings): MUST still fire y-rail-row-misalign!
    const caniuseRow: VisualAtom[] = [
      makeAtom('search', 406, 92, 478, 61, { subKind: 'field', tag: 'input', regionId: 'bar' }),
      makeAtom('settings', 900, 90, 96, 58.61, { subKind: 'button', tag: 'button', regionId: 'bar' }),
    ];
    const caniuseRes = analyzeRailGrid(caniuseRow, { width: 1280, height: 800 });
    expect(caniuseRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });

  it('W3-3: reuses heading textLineRects in element-crowded and exempts tight primary+subtitle heading lockups while preserving real defects', () => {
    // 3a. flex:1 heading box touches Filter button (0px box gap), but real text ends 70px earlier -> 0 element-crowded
    const cleanCrowded = analyzeSpacingAndGeometry(
      [
        makeAtom('h1-themes', 16, 76, 292, 36, {
          kind: 'heading',
          subKind: 'heading',
          tag: 'h1',
          textLineRects: [rect(16, 80, 222, 28)],
        }),
        makeAtom('btn-filter', 308, 82, 61, 25, { subKind: 'button', hasDistinctSurface: true }),
      ],
      { width: 390, height: 844 },
    );
    expect(cleanCrowded.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    // 3b. Negative guard: heading real text DOES end 1px from Filter button -> MUST still flag element-crowded
    const realCrowded = analyzeSpacingAndGeometry(
      [
        makeAtom('h1-long', 16, 76, 292, 36, {
          kind: 'heading',
          subKind: 'heading',
          tag: 'h1',
          textLineRects: [rect(16, 80, 291, 28)],
        }),
        makeAtom('btn-filter', 308, 82, 61, 25, { subKind: 'button', hasDistinctSurface: true }),
      ],
      { width: 390, height: 844 },
    );
    expect(realCrowded.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(1);

    // 3c. Primary + subtitle lockup (h1 -> 8px -> h2 -> 40px -> button) -> 0 heading-proximity-violation
    const subtitleRes = analyzeSpacingAndGeometry(
      [
        makeAtom('h1', 58, 100, 384, 30, { kind: 'heading', subKind: 'heading', tag: 'h1' }),
        makeAtom('h2', 58, 138, 384, 19, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
        makeAtom('btn', 58, 197, 384, 40, { subKind: 'button', hasDistinctSurface: true }),
      ],
      { width: 1280, height: 800 },
    );
    expect(subtitleRes.findings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);

    // 3d. Negative guard: heading closer to unrelated upper card (6px) than to its own content below (24px) -> MUST fire!
    const invertedRes = analyzeSpacingAndGeometry(
      [
        makeAtom('upper-card', 58, 40, 384, 100, { kind: 'card', subKind: 'card', tag: 'div' }),
        makeAtom('sec-h2', 58, 146, 384, 24, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
        makeAtom('lower-card', 58, 194, 384, 100, { kind: 'card', subKind: 'card', tag: 'div' }),
      ],
      { width: 1280, height: 800 },
    );
    expect(invertedRes.findings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(1);
  });

  it('W3-5: excludes activeElement from field-group-text-inset-drift and prevents cross-column Y-rail misalignment across independent vertical columns', () => {
    // 5a. Two stacked fields: top field has autofocus (isActiveElement: true, inset=2px from focus ring),
    //     bottom field has normal inset=10px -> 0 field-group-text-inset-drift
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    drawBorderedRect(img, 40, 20, 240, 36, [255, 255, 255, 255], [160, 160, 160, 255]);
    fillPixelRect(img, 43, 28, 70, 16, [20, 40, 200, 255]); // simulated inset focus ring + text at 2px
    drawBorderedRect(img, 40, 80, 240, 36, [255, 255, 255, 255], [160, 160, 160, 255]);
    fillPixelRect(img, 51, 88, 70, 16, [30, 30, 30, 255]); // text at 10px

    const focusedAtoms: VisualAtom[] = [
      makeAtom('f-user', 40, 20, 240, 36, { subKind: 'field', tag: 'input', controlTag: 'input', isActiveElement: true }),
      makeAtom('f-pass', 40, 80, 240, 36, { subKind: 'field', tag: 'input', controlTag: 'input' }),
    ];
    const focusOpt = analyzePillOpticalAlignment(focusedAtoms, img, 1, 'px');
    expect(focusOpt.findings.filter((f) => f.rule === 'field-group-text-inset-drift')).toHaveLength(0);

    // Negative guard: when NEITHER field is focused, the exact same 8px inset mismatch MUST fire!
    const unfocusedAtoms = focusedAtoms.map((a) => ({ ...a, isActiveElement: undefined }));
    const unfocusedOpt = analyzePillOpticalAlignment(unfocusedAtoms, img, 1, 'px');
    expect(unfocusedOpt.findings.filter((f) => f.rule === 'field-group-text-inset-drift')).toHaveLength(1);

    // 5b. Multi-column independent vertical columns (bootstrap-checkout pattern): 0 y-rail-row-misalign
    const multiColRes = analyzeRailGrid(
      [
        makeAtom('addr', 172, 634, 608, 38, { subKind: 'field', tag: 'input', formId: 'form-2', columnGroupId: 'col-left' }),
        makeAtom('promo', 837, 641.5, 177, 38, { subKind: 'field', tag: 'input', formId: 'form-1', columnGroupId: 'col-right' }),
        makeAtom('redeem', 1014, 641.5, 86, 38, { subKind: 'button', tag: 'button', formId: 'form-1', columnGroupId: 'col-right' }),
      ],
      { width: 1280, height: 800 },
    );
    expect(multiColRes.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);
  });

  it('W3-6: buckets icon-text-gap-drift by controlGroupId, exempts left-aligned auto-width stacked buttons from x-rail-right-drift, and exempts edge carousel arrows while preserving searchbox TP-6', () => {
    // 6a. Heterogeneous filter groups (Tasks 18px icon-gap vs Libraries 10px icon-gap) in same regionId -> 0 icon-text-gap-drift
    const img = createPixelImage(400, 260, [255, 255, 255, 255]);
    const drawChip = (x: number, y: number, gap: number) => {
      drawBorderedRect(img, x, y, 160, 28, [248, 250, 252, 255], [203, 213, 225, 255]);
      fillPixelRect(img, x + 8, y + 8, 12, 12, [37, 99, 235, 255]);
      fillPixelRect(img, x + 20 + gap, y + 8, 60, 12, [15, 23, 42, 255]);
    };
    drawChip(16, 20, 14);
    drawChip(16, 56, 14);
    drawChip(16, 120, 6);
    drawChip(16, 156, 6);

    const groupedAtoms: VisualAtom[] = [
      makeAtom('t1', 16, 20, 160, 28, { subKind: 'pill', isPillCandidate: true, hasLeadingIcon: true, controlGroupId: 'grp-tasks' }),
      makeAtom('t2', 16, 56, 160, 28, { subKind: 'pill', isPillCandidate: true, hasLeadingIcon: true, controlGroupId: 'grp-tasks' }),
      makeAtom('l1', 16, 120, 160, 28, { subKind: 'pill', isPillCandidate: true, hasLeadingIcon: true, controlGroupId: 'grp-libs' }),
      makeAtom('l2', 16, 156, 160, 28, { subKind: 'pill', isPillCandidate: true, hasLeadingIcon: true, controlGroupId: 'grp-libs' }),
    ];
    const bucketRes = analyzePillOpticalAlignment(groupedAtoms, img, 1, 'px');
    expect(bucketRes.findings.filter((f) => f.rule === 'icon-text-gap-drift')).toHaveLength(0);

    // 6b. Vertically stacked left-aligned auto-width buttons (nhs-uk pattern) -> 0 x-rail-right-drift
    const nhsRes = analyzeRailGrid(
      [
        makeAtom('accept', 16, 260, 217.36, 48, { subKind: 'button', text: 'Accept analytics cookies' }),
        makeAtom('reject', 16, 317, 212.05, 48, { subKind: 'button', text: 'Reject analytics cookies' }),
      ],
      { width: 393, height: 852 },
    );
    expect(nhsRes.findings.filter((f) => f.rule === 'x-rail-right-drift')).toHaveLength(0);

    // 6c. Edge-docked carousel arrows (ocw-mit) exempted, while topbar flush search input (ts-tsconfig-ref TP-6) MUST fire!
    const edgeRes = analyzeSpacingAndGeometry(
      [
        makeAtom('prev', 0, 575, 60, 67, { subKind: 'button', tag: 'a', label: 'a "keyboard_arrow_left"', text: 'keyboard_arrow_left' }),
        makeAtom('next', 1220, 575, 60, 67, { subKind: 'button', tag: 'a', label: 'a "keyboard_arrow_right"', text: 'keyboard_arrow_right' }),
        makeAtom('ts-search', 1130, 96, 150, 48, { subKind: 'field', tag: 'input', label: 'input "Search Docs"' }),
      ],
      { width: 1280, height: 800 },
    );
    const flushFindings = edgeRes.findings.filter((f) => f.rule === 'viewport-edge-flush');
    expect(flushFindings).toHaveLength(1);
    expect(flushFindings[0].subject.id).toBe('ts-search');
  });

  it('W3-7: exempts embeddedInControlId dismiss overlap and isBrandLogo contrast while preserving real low-contrast controls', () => {
    const overlapRes = analyzeSpacingAndGeometry(
      [
        makeAtom('banner', 517, 34, 246, 48, { subKind: 'button', hasDistinctSurface: true }),
        makeAtom('close', 726, 45, 25, 26, { subKind: 'button', controlTag: 'icon-button', embeddedInControlId: 'banner' }),
      ],
      { width: 1280, height: 800 },
    );
    expect(overlapRes.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const img = createPixelImage(400, 120, [255, 255, 255, 255]);
    // Cyan brand logo (~3.9:1 on white) + real low-contrast gray button (~2.2:1 on white)
    fillPixelRect(img, 24, 16, 32, 32, [8, 126, 164, 255]);
    drawBorderedRect(img, 120, 16, 180, 40, [245, 245, 245, 255], [220, 220, 220, 255]);
    fillPixelRect(img, 150, 28, 120, 14, [155, 155, 155, 255]);

    const optRes = analyzePillOpticalAlignment(
      [
        makeAtom('react-logo', 16, 8, 48, 48, { subKind: 'nav-link', tag: 'a', isBrandLogo: true, hasDistinctSurface: false }),
        makeAtom('brew-search', 120, 16, 180, 40, { subKind: 'button', text: 'Search (Command+K)', isPillCandidate: true, hasDistinctSurface: true }),
      ],
      img,
      1,
      'px',
    );
    const lowContrastIds = optRes.findings
      .filter((f) => f.rule === 'low-contrast-text')
      .map((f) => f.subject.id);
    expect(lowContrastIds).not.toContain('react-logo');
    expect(lowContrastIds).toContain('brew-search');
  });
});

describe('Wave 3 Chromium DOM & Shadow DOM integration regressions (W3-2, W3-3, W3-4, W3-5, W3-7, W3-8)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  }, 30000);

  afterAll(async () => {
    await browser?.close();
  });

  async function extractAndAnalyze(
    html: string,
    viewport = { width: 1280, height: 800 },
    extractOptions: { excludeOverlays?: boolean } = {},
  ) {
    await page.setViewportSize(viewport);
    await page.setContent(html, { waitUntil: 'load' });
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, extractOptions);
    const shotBuf = await page.screenshot({ type: 'png' });
    const decoded = decodePng(shotBuf);
    const analysis = analyzeAtomsAndOptical({
      atoms: extracted.atoms,
      viewport: extracted.viewport,
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      pageMeta: extracted.pageMeta,
      opticalOcclusions: extracted.opticalOcclusions,
      decodedScreenshot: decoded,
    });
    return { extracted, analysis };
  }

  it('W3-2: ignores sr-only hidden spans in control-unexpected-wrap and skips opacity:0 / transparent native <select> overlays', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 24px; font-family: sans-serif; }
      .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); border: 0; }
      .pill { display: inline-flex; align-items: center; padding: 8px 16px; border-radius: 999px; background: #1d4ed8; color: #fff; text-decoration: none; white-space: nowrap; }
      .select-wrap { position: relative; display: inline-block; width: 160px; height: 40px; margin-left: 24px; }
      .select-label { display: flex; align-items: center; padding: 0 12px; width: 160px; height: 40px; background: #f1f5f9; color: #0f172a; box-sizing: border-box; }
      .native-overlay { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; }
      .transparent-overlay { position: absolute; inset: 0; width: 100%; height: 100%; background: transparent; border: 0; color: transparent; appearance: none; }
      .bad-wrap { display: inline-block; width: 64px; padding: 6px 10px; border-radius: 6px; background: #0f172a; color: #fff; }
    </style></head><body>
      <a href="#" class="pill" id="donate">Donate<span class="sr-only"> now to support our mission</span></a>
      <div class="select-wrap">
        <label class="select-label">Charges</label>
        <select id="sel-op0" class="native-overlay"><option>Charges</option><option>Refunds</option></select>
      </div>
      <div class="select-wrap">
        <label class="select-label">Invoices</label>
        <select id="sel-trans" class="transparent-overlay"><option>Invoices</option></select>
      </div>
      <button id="real-wrap" class="bad-wrap">Submit Order Now</button>
    </body></html>`;

    const { extracted, analysis } = await extractAndAnalyze(html);
    expect(extracted.atoms.some((a) => a.selector === '#sel-op0')).toBe(false);
    expect(extracted.atoms.some((a) => a.selector === '#sel-trans')).toBe(false);

    const wraps = analysis.findings.filter((f) => f.rule === 'control-unexpected-wrap');
    expect(wraps.some((f) => f.subject.selector === '#donate')).toBe(false);
    expect(wraps.some((f) => f.subject.selector === '#real-wrap')).toBe(true);
    expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
  });

  it('W3-3 & W3-4: handles full-bleed top cover media, ul outside bullets, multi-line bare callout text, list metadata visualBelowGapPx, and preserves Stripe TP-5 vertical asymmetry', async () => {
    const coverPng = makeSolidPngDataUrl(360, 140, [30, 100, 160, 255]);
    const html = `<!doctype html><html><head><style>
      body { margin: 24px; font-family: sans-serif; background: #f8fafc; }
      .row { display: flex; gap: 20px; align-items: flex-start; }
      .media-card { width: 320px; border-radius: 8px; background: #fff; border: 1px solid #cbd5e1; overflow: hidden; padding-bottom: 12px; }
      .media-card figure { margin: 0; }
      .media-card img { display: block; width: 100%; height: 120px; }
      .media-card p { margin: 12px 16px 0; }
      .list-card { width: 320px; border-radius: 8px; background: #fff; border: 1px solid #cbd5e1; padding: 15px 15px 15px 15px; box-sizing: border-box; }
      .list-card > div { margin-left: 15px; }
      .list-card ul { margin: 0; padding-left: 16px; list-style: disc outside; }
      .callout { width: 520px; margin-top: 20px; padding: 16px; border-radius: 8px; background: #fef3c7; border: 1px solid #f59e0b; line-height: 20px; font-size: 14px; }
      .stripe-tp5 { width: 420px; margin-top: 20px; padding: 32px 24px 40px 24px; border-radius: 8px; background: #fff; border: 1px solid #cbd5e1; }
      .stripe-tp5 p { margin: 0; }
      .issue-list { list-style: none; padding: 0; margin: 20px 0 0; width: 420px; }
      .issue-list li { padding: 10px 0; border-bottom: 1px solid #e2e8f0; }
      .issue-list h3 { margin: 0; font-size: 15px; }
      .issue-meta { margin-top: 4px; font-size: 12px; color: #475569; }
    </style></head><body>
      <div class="row">
        <div id="media-card" class="media-card">
          <figure><img src="${coverPng}" alt="Cover" /></figure>
          <p>Medical reference overview</p>
        </div>
        <div id="list-card" class="list-card">
          <div><div><ul><li>Thousands of topics</li><li>Clinical calculators</li><li>Animations</li></ul></div></div>
        </div>
      </div>
      <div id="callout" class="callout"><strong>Warning!</strong> This is a demo website for testing multi-line bare text inside callout banners so bottom padding reflects the final line accurately.</div>
      <div id="stripe-tp5" class="stripe-tp5"><p>Contact sales form card with asymmetric vertical padding (32px top vs 40px bottom).</p></div>
      <ul class="issue-list">
        <li><div><h3 id="issue-1">Stack overflow in type instantiation</h3></div><div class="issue-meta">#61234 opened 2h ago</div></li>
        <li><div><h3 id="issue-2">Regression in TS 7.1 inference</h3></div><div class="issue-meta">#61235 opened 3h ago</div></li>
      </ul>
    </body></html>`;

    const { extracted, analysis } = await extractAndAnalyze(html);
    const vAsym = analysis.findings.filter((f) => f.rule === 'card-padding-vertical-asymmetry');
    const hAsym = analysis.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    expect(vAsym.some((f) => f.subject.selector === '#media-card')).toBe(false);
    expect(vAsym.some((f) => f.subject.selector === '#callout')).toBe(false);
    expect(hAsym.some((f) => f.subject.selector === '#list-card')).toBe(false);
    // TP-5 guard: Stripe asymmetric card (32px top vs 40px bottom) MUST still fire!
    expect(vAsym.some((f) => f.subject.selector === '#stripe-tp5')).toBe(true);

    const h3 = extracted.atoms.find((a) => a.selector === '#issue-1');
    expect(h3?.visualBelowGapPx).toBeDefined();
    expect(h3!.visualBelowGapPx!).toBeLessThanOrEqual(8);
  });

  it('W3-5 & W3-7: detects labeled "or" dividers, suppresses phantom occluded 0x0 broken images while preserving distorted images, and links dismissible pill close buttons + brand SVG logos', async () => {
    const validPng = makeSolidPngDataUrl(184, 123, [30, 64, 175, 255]);
    const html = `<!doctype html><html><head><style>
      body { margin: 20px; font-family: sans-serif; background: #fff; }
      header { display: flex; align-items: center; gap: 16px; height: 56px; }
      #logo-link { display: inline-flex; width: 48px; height: 48px; align-items: center; justify-content: center; }
      .notif-wrap { position: relative; display: inline-flex; align-items: center; }
      #notif-pill { width: 240px; height: 44px; padding: 0 40px 0 12px; border-radius: 22px; background: #1e40af; color: #fff; border: 0; text-align: left; }
      #notif-close { position: absolute; right: 10px; top: 9px; width: 26px; height: 26px; border-radius: 13px; border: 0; background: rgba(255,255,255,0.2); color: #fff; }
      .auth { width: 320px; margin-top: 24px; display: flex; flex-direction: column; }
      .auth button { width: 320px; height: 40px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; }
      .divider { position: relative; display: flex; justify-content: center; align-items: center; margin: 20px 0; height: 21px; }
      .divider::after { content: ""; position: absolute; left: 0; right: 0; top: 10px; height: 1px; background: #cbd5e1; }
      .divider span { position: relative; z-index: 1; background: #fff; padding: 0 8px; }
      .hero-stack { position: relative; width: 200px; height: 120px; margin-top: 20px; }
      .hero-stack img { position: absolute; inset: 0; width: 200px; height: 120px; }
      #distorted-thumb { display: block; margin-top: 16px; width: 116px; height: 65px; }
    </style></head><body>
      <header>
        <a id="logo-link" href="/" aria-label="Brand">
          <svg width="36" height="36" viewBox="0 0 36 36"><title>Brand</title><circle cx="18" cy="18" r="14" fill="#087ea4"/></svg>
        </a>
        <div class="notif-wrap">
          <button id="notif-pill">Closures & Updates</button>
          <button id="notif-close" aria-label="Close notification">×</button>
        </div>
      </header>
      <div class="auth">
        <button id="b-signin">Sign in</button>
        <div class="divider"><span>or</span></div>
        <button id="b-google">Continue with Google</button>
        <button id="b-apple" style="margin-top:8px">Continue with Apple</button>
        <button id="b-passkey" style="margin-top:57px">Sign in with passkey</button>
      </div>
      <div class="hero-stack">
        <img id="hidden-broken" src="data:image/png;base64,invalid" alt="fallback" />
        <img id="cover-ok" src="${validPng}" alt="cover" />
      </div>
      <img id="distorted-thumb" src="${validPng}" alt="stretched" />
    </body></html>`;

    const { extracted, analysis } = await extractAndAnalyze(html);
    // Labeled "or" divider recorded -> splits sibling-gap-inconsistent
    expect((extracted.pageMeta?.separatorRects ?? []).length).toBeGreaterThanOrEqual(1);
    expect(analysis.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // Dismissible notification pill: embedded close button linked & no overlap/horiz-asymmetry FP
    const closeAtom = extracted.atoms.find((a) => a.selector === '#notif-close');
    const pillAtom = extracted.atoms.find((a) => a.selector === '#notif-pill');
    expect(closeAtom?.embeddedInControlId).toBe(pillAtom?.id);
    expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    // Pure-SVG topbar brand logo marked isBrandLogo -> exempt from 4.5:1 text contrast
    const logoAtom = extracted.atoms.find((a) => a.selector === '#logo-link');
    expect(logoAtom?.isBrandLogo).toBe(true);
    expect(
      analysis.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#logo-link'),
    ).toBe(false);

    // Occluded 0x0 fallback img suppressed; real stretched img (184x123 -> 116x65 = 1.19x) MUST still fire!
    const imgFindings = analysis.findings.filter((f) => f.rule === 'image-aspect-distortion');
    expect(imgFindings.some((f) => f.subject.selector === '#hidden-broken')).toBe(false);
    expect(imgFindings.some((f) => f.subject.selector === '#distorted-thumb')).toBe(true);
  });

  it('W3-8: penetrates nested open ShadowRoots with slotted content, ignores offscreen closed role="dialog" drawers, and never misflags Shadow hosts as occluders', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; font-family: sans-serif; background: #fff; }
      #offscreen-drawer { position: fixed; top: 48px; left: 1280px; width: 500px; height: 700px; background: #fff; z-index: 99; }
    </style></head><body>
      <div id="offscreen-drawer" role="dialog"><span>Closed Drawer</span></div>
      <polaris-shell id="shell">
        <span slot="cta-label">Slotted Action</span>
      </polaris-shell>
      <script>
        class PolarisShell extends HTMLElement {
          constructor() {
            super();
            const root = this.attachShadow({ mode: 'open' });
            root.innerHTML = \`
              <style>
                .wrap { padding: 24px; background: #ffffff; }
                .bar { display: flex; gap: 12px; align-items: flex-start; margin-top: 16px; }
                button { height: 36px; padding: 0 16px; border-radius: 6px; border: 1px solid #cbd5e1; background: #0f172a; color: #fff; }
                #drifted { margin-top: 6px; }
              </style>
              <div class="wrap">
                <h1 id="sh-title">Polaris Data Table</h1>
                <div class="bar">
                  <button id="sh-btn-1"><slot name="cta-label"></slot></button>
                  <button id="drifted">Export CSV</button>
                  <nested-badge id="inner-host"></nested-badge>
                </div>
              </div>
            \`;
            const inner = root.getElementById('inner-host');
            const innerRoot = inner.attachShadow({ mode: 'open' });
            innerRoot.innerHTML = \`
              <style>
                button { height: 36px; padding: 0 14px; border-radius: 999px; background: #1d4ed8; color: #fff; border: 0; }
              </style>
              <button id="nested-shadow-btn">Nested Shadow Button</button>
            \`;
          }
        }
        customElements.define('polaris-shell', PolarisShell);
      </script>
    </body></html>`;

    const { extracted, analysis } = await extractAndAnalyze(html);
    // Off-screen closed drawer at left=1280 did NOT hijack rootScope -> Shadow DOM atoms extracted!
    expect(extracted.atoms.length).toBeGreaterThanOrEqual(4);
    expect(extracted.atoms.some((a) => a.selector === '#sh-title')).toBe(true);
    expect(extracted.atoms.some((a) => a.selector === '#sh-btn-1')).toBe(true);
    expect(extracted.atoms.some((a) => a.selector === '#drifted')).toBe(true);
    expect(extracted.atoms.some((a) => a.selector === '#nested-shadow-btn')).toBe(true);

    // Shadow host was NOT mistaken for an external occluder, AND real 6px misalignment inside Shadow DOM IS caught!
    expect(analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(false);
    expect(analysis.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });

  it('MF-1: preserves flat-tree slot ancestry for Shadow cards/clipping, prunes unslotted children, and guards >>> selectors in multi-layer pixel isolation', async () => {
    const html = `<!doctype html><html><head><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; background: #f8fafc; }
      .scrim { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.25); z-index: 10; }
      .dialog-box { position: fixed; top: 80px; left: 540px; width: 320px; padding: 20px; background: #fff; border: 1px solid #cbd5e1; z-index: 20; }
      my-card { display: block; width: 320px; position: relative; z-index: 15; }
    </style></head><body>
      <my-card>
        <button style="display: block; height: 34px; padding: 0 12px;">Slotted CTA</button>
        <button style="display: block; margin-top: 220px; height: 34px; padding: 0 12px;">Clipped Slotted CTA</button>
        <span slot="unassigned">Unslotted Hidden Child</span>
      </my-card>
      <div class="scrim" id="bg-scrim"></div>
      <div role="dialog" aria-modal="true" class="dialog-box">
        <h2>Confirm</h2>
        <button>Close</button>
      </div>
      <script>
        class MyCard extends HTMLElement {
          constructor() {
            super();
            const root = this.attachShadow({ mode: 'open' });
            root.innerHTML = \`
              <style>
                .card-box {
                  width: 300px;
                  height: 170px;
                  padding: 16px;
                  overflow: hidden;
                  background: #ffffff;
                  border: 1px solid #cbd5e1;
                  border-radius: 10px;
                }
                .slot-clip {
                  height: 44px;
                  overflow: hidden;
                  margin-top: 10px;
                }
                .shadow-actions { margin-top: 12px; }
                button {
                  height: 36px;
                  padding: 0 14px;
                  border-radius: 6px;
                  border: 1px solid #1e293b;
                  background: #0f172a;
                  color: #ffffff;
                }
              </style>
              <div class="card-box">
                <h3>Slotted Card Title</h3>
                <div class="slot-clip">
                  <slot></slot>
                </div>
                <div class="shadow-actions">
                  <button>Shadow No-ID Action</button>
                </div>
              </div>
            \`;
          }
        }
        customElements.define('my-card', MyCard);
      </script>
    </body></html>`;

    const { extracted, analysis } = await extractAndAnalyze(
      html,
      { width: 1280, height: 800 },
      { excludeOverlays: true },
    );
    // 1) Slotted visible CTA extracted, clipped slotted CTA & unslotted child pruned
    const slottedBtn = extracted.atoms.find((a) => a.text === 'Slotted CTA');
    const cardAtom = extracted.atoms.find((a) => a.kind === 'card');
    expect(slottedBtn).toBeDefined();
    expect(cardAtom).toBeDefined();
    expect(slottedBtn!.ancestorAtomIds).toContain(cardAtom!.id);
    expect(extracted.atoms.some((a) => a.text === 'Clipped Slotted CTA')).toBe(false);
    expect(extracted.atoms.some((a) => a.text === 'Unslotted Hidden Child')).toBe(false);
    // Flat-tree ancestry prevents false element-overlap between Shadow .card-box and slotted Light DOM button
    expect(analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(false);

    // 2) Shadow button without ID produces a `>>>` selector; multi-layer pixel isolation must pierce open ShadowRoot without DOMException
    const shadowNoIdBtn = extracted.atoms.find((a) => a.text === 'Shadow No-ID Action');
    expect(shadowNoIdBtn).toBeDefined();
    expect(shadowNoIdBtn!.selector).toContain('>>>');

    const isolationOutcome = await page.evaluate(
      (probe) => {
        const scrim = document.getElementById('bg-scrim');
        (window as unknown as { __lrpScrims?: Array<{ mask: Element; pseudo: null }> }).__lrpScrims =
          scrim ? [{ mask: scrim, pseudo: null }] : [];
        return ({ probeSelector: probe.selector, probeRect: probe.rect });
      },
      { selector: shadowNoIdBtn!.selector, rect: shadowNoIdBtn!.rect },
    );
    const shieldOutcome = await page.evaluate(isolateOtherOverlaySurfacesInBrowser, {
      shieldId: 'mf1-test-shield',
      probes: [{ selector: isolationOutcome.probeSelector, rect: isolationOutcome.probeRect }],
      knownSurfaceSelectors: ['[role="dialog"]'],
    });
    expect(shieldOutcome).not.toBe('layer-isolation-failed');
    expect(shieldOutcome).not.toBe('backdrop');

    // 3) End-to-end scanUrls with exploreLayers: true must not degrade optical checks via layer-isolation-failed
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    const report = await scanUrls({
      urls: [dataUrl],
      viewports: [{ id: 'desk', label: 'Desktop', width: 1280, height: 800 }],
      exploreLayers: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    expect(report.results.length).toBeGreaterThanOrEqual(1);
    for (const view of report.results) {
      expect(view.opticalSkipReason).not.toBe('layer-isolation-failed');
    }
  });
});
