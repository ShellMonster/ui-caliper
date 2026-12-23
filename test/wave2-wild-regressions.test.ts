import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import {
  analyzeAtomsAndOptical,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  buildHtmlReport,
  buildOverlayDto,
  createPixelImage,
  decodePng,
  encodePng,
  measurePillOpticalInImage,
  summarizeViewCoverage,
  type BoxRect,
  type PageScanResult,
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

function makeSolidPngDataUrl(width: number, height: number, rgba: [number, number, number, number]): string {
  const img = createPixelImage(width, height, rgba);
  return `data:image/png;base64,${encodePng(img).toString('base64')}`;
}

describe('Wave 2 wild-web pure core regressions (W2-F0, F1, F3, F7, F8, F9)', () => {
  it('W2-F0: zero atoms reports railCoverageRatio=0 and extractionConfidence unscorable/low-coverage', () => {
    const emptyRes = analyzeRailGrid([], { width: 1280, height: 800 });
    expect(emptyRes.metrics.railCoverageRatio).toBe(0);

    const unscorable = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 1280, height: 800 },
      stats: { domNodesVisited: 220 },
      checkPillOptical: false,
    });
    expect(unscorable.metrics.railCoverageRatio).toBe(0);
    expect(unscorable.coverage?.extractionConfidence).toBe('unscorable');
    const dtoUnscorable = buildOverlayDto(unscorable);
    expect(dtoUnscorable.metrics.extractionConfidence).toBe('unscorable');
    expect(dtoUnscorable.metrics.totalAtoms).toBe(0);

    const lowCov = analyzeAtomsAndOptical({
      atoms: [makeAtom('a1', 24, 24, 100, 32), makeAtom('a2', 140, 24, 100, 32)],
      viewport: { width: 1280, height: 800 },
      stats: { domNodesVisited: 120 },
      checkPillOptical: false,
    });
    expect(lowCov.coverage?.extractionConfidence).toBe('low-coverage');

    const pageRes: PageScanResult = {
      url: 'https://example.edu/',
      title: 'Example',
      platform: 'web',
      unit: 'px',
      viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
      analysis: unscorable,
      scannedAt: '2026-12-19T00:00:00Z',
    };
    const summary = summarizeViewCoverage(pageRes, 'en');
    expect(summary.extractionConfidence).toBe('unscorable');
    expect(summary.notes.some((n) => n.kind === 'warn' && n.text.includes('Unscorable'))).toBe(true);
    const html = buildHtmlReport([pageRes], { lang: 'en' });
    expect(html).toContain('Unscorable (0 atoms)');
    expect(html).not.toContain('>Score 100<');
  });

  it('W2-F1: exempts embeddedInFieldId and checks heading textLineRects narrow-phase overlap', () => {
    const field = makeAtom('fld-1', 20, 20, 300, 44, { subKind: 'field', tag: 'input' });
    const embeddedBtn = makeAtom('btn-1', 274, 20, 46, 44, {
      subKind: 'button',
      controlTag: 'icon-button',
      embeddedInFieldId: 'fld-1',
    });
    const resEmbedded = analyzeSpacingAndGeometry([field, embeddedBtn], { width: 1280, height: 800 });
    expect(resEmbedded.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    // Negative guard: unembedded overlapping button MUST still fire element-overlap
    const rawOverlapBtn = makeAtom('btn-2', 274, 20, 46, 44, {
      subKind: 'button',
      controlTag: 'icon-button',
    });
    const resRawOverlap = analyzeSpacingAndGeometry([field, rawOverlapBtn], { width: 1280, height: 800 });
    expect(resRawOverlap.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(1);

    // Heading trailing whitespace vs corner close button: 0 overlap when textLineRects stay left of close button
    const headingClean = makeAtom('h2-1', 16, 12, 360, 56, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: [rect(16, 12, 220, 24), rect(16, 40, 310, 24)],
    });
    const closeBtn = makeAtom('close-1', 348, 8, 36, 36, {
      subKind: 'button',
      controlTag: 'icon-button',
      hasDistinctSurface: false,
    });
    const resCleanHeading = analyzeSpacingAndGeometry([headingClean, closeBtn], { width: 393, height: 852 });
    expect(resCleanHeading.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    // Negative guard: first line text actually colliding with close button MUST fire element-overlap
    const headingHit = makeAtom('h2-2', 16, 12, 360, 56, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: [rect(16, 12, 355, 24)],
    });
    const resHitHeading = analyzeSpacingAndGeometry([headingHit, closeBtn], { width: 393, height: 852 });
    expect(resHitHeading.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(1);
  });

  it('W2-F3: measurePillOpticalInImage does not collapse transparent icon-only box (<35% area) into text pill', () => {
    // 36x36 white background with a dark 16x16 square icon centered inside (area ratio = 256/1296 = 19.7% < 35%)
    const img = createPixelImage(120, 120, [255, 255, 255, 255]);
    for (let y = 30; y < 46; y++) {
      for (let x = 30; x < 46; x++) {
        img.data.set([120, 120, 120, 255], (y * 120 + x) * 4);
      }
    }
    const transparentIconBtn = makeAtom('icon-btn', 20, 20, 36, 36, {
      subKind: 'button',
      isPillCandidate: true,
      hasDistinctSurface: false,
      text: undefined,
    });
    const m = measurePillOpticalInImage(transparentIconBtn, img, 1, 'px', {
      bgDiffThreshold: 16,
      inkDiffThreshold: 28,
    });
    expect(m).toBeNull();
  });

  it('W2-F7: viewport-margin-asymmetry separates header/body, drops borderless corner icons & sparse heading columns, keeps real wide card TP', () => {
    // 1. golang pattern: header right button at 16px, body buttons symmetric 24px/24px
    const golangAtoms = [
      makeAtom('hdr-menu', 337, 12, 40, 40, { inPageHeader: true, regionId: 'hdr' }),
      makeAtom('cta-1', 24, 180, 160, 40, { regionId: 'body' }),
      makeAtom('cta-2', 209, 180, 160, 40, { regionId: 'body' }),
    ];
    expect(
      analyzeSpacingAndGeometry(golangAtoms, { width: 393, height: 852 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    // 2. mozilla pattern: banner heading 16px/16px + transparent 36x36 close icon at right 8px
    const mozillaAtoms = [
      makeAtom('banner-h2', 16, 16, 361, 44, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      makeAtom('banner-x', 349, 8, 36, 36, {
        controlTag: 'icon-button',
        hasDistinctSurface: false,
      }),
    ];
    expect(
      analyzeSpacingAndGeometry(mozillaAtoms, { width: 393, height: 852 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    // 3. lobsters pattern: sparse heading-only feed with 36px left vote col and 48px right comment col
    const lobstersAtoms = [1, 2, 3, 4].map((i) =>
      makeAtom(`story-${i}`, 36, 60 + i * 64, 309, 24, {
        kind: 'heading',
        subKind: 'heading',
        tag: 'h2',
        regionId: `li-${i}`,
      }),
    );
    expect(
      analyzeSpacingAndGeometry(lobstersAtoms, { width: 393, height: 852 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    // 4. wikipedia pattern: main h2 (left=53) + aside radio label (right=1220)
    const wikiAtoms = [
      makeAtom('main-h2', 53, 120, 700, 32, { kind: 'heading', subKind: 'heading', tag: 'h2', regionId: 'main' }),
      makeAtom('aside-lbl', 1120, 160, 100, 24, {
        subKind: 'label',
        inAsideContainer: true,
        regionId: 'aside',
      }),
    ];
    expect(
      analyzeSpacingAndGeometry(wikiAtoms, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    // Negative guard: genuine asymmetric wide card (16px left vs 32px right) MUST still fire!
    const realCard = [
      makeAtom('wide-card', 16, 80, 1232, 240, { kind: 'card', subKind: 'card', tag: 'section' }),
    ];
    const realRes = analyzeSpacingAndGeometry(realCard, { width: 1280, height: 800 });
    expect(realRes.findings.filter((f) => f.rule === 'viewport-margin-asymmetry')).toHaveLength(1);
  });

  it('W2-F8: viewport-edge-flush exempts isMainWorkspaceCanvas while flagging regular flush cards', () => {
    const workspace = makeAtom('main-canvas', 360, 0, 920, 780, {
      kind: 'card',
      subKind: 'card',
      tag: 'main',
      isMainWorkspaceCanvas: true,
    });
    expect(
      analyzeSpacingAndGeometry([workspace], { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-edge-flush',
      ),
    ).toHaveLength(0);

    const flushCard = makeAtom('bad-card', 600, 40, 680, 220, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
    });
    expect(
      analyzeSpacingAndGeometry([flushCard], { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-edge-flush',
      ),
    ).toHaveLength(1);
  });

  it('W2-F9: element-crowded exempts borderless large icon buttons & same-form compound input groups, keeps solid button pairs', () => {
    // 1. linear pattern: solid Sign up button next to 64x64 transparent hamburger icon-button
    const signUp = makeAtom('signup', 260, 16, 69, 32, { hasDistinctSurface: true, inPageHeader: true });
    const burger = makeAtom('burger', 329, 0, 64, 64, {
      hasDistinctSurface: false,
      controlTag: 'icon-button',
      inPageHeader: true,
    });
    expect(
      analyzeSpacingAndGeometry([signUp, burger], { width: 393, height: 852 }).findings.filter(
        (f) => f.rule === 'element-crowded',
      ),
    ).toHaveLength(0);

    // 2. sina pattern: same-form category h3 (height 34) + search input (height 34) with 1px gap
    const catHead = makeAtom('cat-h3', 20, 40, 68, 34, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h3',
      formId: 'form-1',
    });
    const searchFld = makeAtom('search-inp', 89, 40, 220, 34, {
      subKind: 'field',
      tag: 'input',
      formId: 'form-1',
    });
    expect(
      analyzeSpacingAndGeometry([catHead, searchFld], { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'element-crowded',
      ),
    ).toHaveLength(0);

    // Negative guard: two solid buttons flush at 0px gap MUST still fire element-crowded!
    const saveBtn = makeAtom('save', 40, 100, 80, 34, { hasDistinctSurface: true });
    const cancelBtn = makeAtom('cancel', 120, 100, 80, 34, { hasDistinctSurface: true });
    expect(
      analyzeSpacingAndGeometry([saveBtn, cancelBtn], { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'element-crowded',
      ),
    ).toHaveLength(1);
  });
});

describe('Wave 2 wild-web Chromium regressions (W2-F0..W2-F10)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('W2-F0: extracts real-website nav links, flat grid cards, bordered transparent callouts, tall H1 and 64px searchbox, catching B1 contrast & B2 nav clip', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { background: #f5f5f5; font-family: Arial, sans-serif; }
      header { display: flex; align-items: center; gap: 20px; height: 52px; padding: 0 32px; background: #f2f2f2; }
      header nav { display: flex; gap: 20px; }
      header nav a { text-decoration: none; color: #111827; font-size: 14px; line-height: 24px; padding: 4px 6px; }
      header nav a#bad-contrast { color: #fefefe; }
      main { padding: 28px 32px; }
      h1 { font-size: 56px; line-height: 72px; margin-bottom: 20px; color: #111; }
      .hero-search { width: 420px; height: 64px; padding: 0 18px; font-size: 16px; border: 1px solid #cbd5e1; background: #fff; margin-bottom: 24px; }
      .callout { border: 2px solid #b91c1c; background: transparent; padding: 16px 20px; margin-bottom: 24px; width: 640px; }
      .grid { display: grid; grid-template-columns: repeat(3, 280px); gap: 16px; }
      .tile { background: #ffffff; border-bottom: 3px solid #991b1b; padding: 16px; height: 110px; }
    </style>
    <header>
      <nav>
        <a href="#1">News</a>
        <a href="#2">Academics</a>
        <a href="#3">Research</a>
        <a href="#4">Campus</a>
        <a href="#5">Admissions</a>
        <a id="bad-contrast" href="#6">Sign In</a>
      </nav>
    </header>
    <main>
      <h1 id="hero-h1">University Portal</h1>
      <input id="big-search" class="hero-search" type="search" placeholder="What are you looking for?" />
      <div id="mit-callout" class="callout"><p>Important campus announcement with four red borders.</p></div>
      <div class="grid">
        <div class="tile"><p>Card 1</p></div>
        <div class="tile"><p>Card 2</p></div>
        <div class="tile"><p>Card 3</p></div>
        <div class="tile"><p>Card 4</p></div>
        <div class="tile"><p>Card 5</p></div>
        <div class="tile"><p>Card 6</p></div>
      </div>
    </main>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const navLinks = extracted.atoms.filter((a) => a.subKind === 'nav-link');
    expect(navLinks.length).toBeGreaterThanOrEqual(6);
    expect(extracted.atoms.some((a) => a.selector === '#hero-h1' && a.kind === 'heading')).toBe(true);
    expect(extracted.atoms.some((a) => a.selector === '#big-search' && a.subKind === 'field')).toBe(true);
    expect(extracted.atoms.some((a) => a.selector === '#mit-callout' && a.kind === 'card')).toBe(true);
    expect(extracted.atoms.filter((a) => a.kind === 'card').length).toBeGreaterThanOrEqual(7);

    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    expect(res.coverage?.extractionConfidence).toBe('normal');
    // B1: white-on-pale-gray nav link MUST trigger low-contrast-text without triggering pill wall centering!
    expect(
      res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#bad-contrast'),
    ).toBe(true);
    expect(
      res.findings.some(
        (f) =>
          (f.rule === 'pill-text-vertical-asymmetry' || f.rule === 'pill-text-horizontal-asymmetry') &&
          f.subject.subKind === 'nav-link',
      ),
    ).toBe(false);

    // B2: mobile top-bar nav link clipped past right viewport edge (`Login` -> `Logi`)
    await page.setViewportSize({ width: 393, height: 852 });
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      html, body { overflow-x: hidden; font-family: Arial, sans-serif; }
      header { display: flex; align-items: center; padding: 8px 8px; white-space: nowrap; }
      header nav { display: flex; gap: 12px; }
      header nav a { color: #111; text-decoration: none; font-size: 16px; padding: 0 2px; }
    </style>
    <header>
      <nav>
        <a href="#1">Active</a>
        <a href="#2">Recent</a>
        <a href="#3">Comments</a>
        <a href="#4">Search</a>
        <a href="#5">Topics</a>
        <a id="clipped-login" href="#6">Login</a>
      </nav>
    </header>`);
    const mobileExtracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const loginAtom = mobileExtracted.atoms.find((a) => a.selector === '#clipped-login');
    expect(loginAtom?.subKind).toBe('nav-link');
    expect(loginAtom!.rect.left).toBeLessThan(393);
    expect(loginAtom!.rect.right).toBeGreaterThan(395);
    const mobileRes = analyzeAtomsAndOptical({ ...mobileExtracted, checkPillOptical: false });
    expect(
      mobileRes.findings.some(
        (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#clipped-login',
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  it('W2-F1: compound searchbox embedded icon button exemption vs unpadded text collision & heading whitespace', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { padding: 24px; font-family: Arial, sans-serif; display: flex; flex-direction: column; gap: 28px; }
      .search-wrap { position: relative; width: 360px; height: 48px; }
      .search-wrap input { width: 100%; height: 48px; border: 1px solid #94a3b8; font-size: 14px; }
      .search-wrap button { position: absolute; top: 0; width: 46px; height: 48px; border: 0; background: transparent; cursor: pointer; }
      .banner { position: relative; width: 360px; padding: 12px 16px; background: #fce7f3; }
      .banner h2 { font-size: 18px; line-height: 28px; }
      .banner .close { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border: 0; background: transparent; }
      .row-bar { display: flex; align-items: center; gap: 8px; }
    </style>
    <form class="search-wrap" id="good-right">
      <input style="padding: 0 52px 0 12px;" type="search" placeholder="Search packages..." />
      <button id="good-right-btn" style="right: 0;" aria-label="Search"><svg width="18" height="18"><circle cx="8" cy="8" r="6" fill="none" stroke="#111" stroke-width="2"/></svg></button>
    </form>
    <form class="search-wrap" id="good-left">
      <input style="padding: 0 12px 0 46px;" type="search" placeholder="Search..." />
      <button id="good-left-btn" style="left: 0;" aria-label="Search"><svg width="18" height="18"><circle cx="8" cy="8" r="6" fill="none" stroke="#111" stroke-width="2"/></svg></button>
    </form>
    <form class="search-wrap" id="bad-nopad">
      <input style="padding: 0 4px;" type="text" value="Long search query text colliding with button" />
      <button id="bad-nopad-btn" style="right: 0;" aria-label="Go"><svg width="18" height="18"><circle cx="8" cy="8" r="6" fill="none" stroke="#111" stroke-width="2"/></svg></button>
    </form>
    <aside class="banner">
      <h2 id="banner-h2">Short line 1<br/>Longer second line below the close button</h2>
      <button id="banner-close" class="close" aria-label="Close">×</button>
    </aside>
    <form class="row-bar">
      <input id="py-input" style="width: 220px; height: 37px; border: 1px solid #ccc; padding: 0 8px;" placeholder="Search" />
      <button id="py-go" style="height: 40px; padding: 0 14px; border: 1px solid #333; background: #2b5b84; color: #fff;">GO</button>
    </form>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    const overlaps = res.findings.filter((f) => f.rule === 'element-overlap');
    expect(overlaps.some((f) => f.subject.selector === '#good-right-btn' || f.anchor.selector === '#good-right-btn')).toBe(false);
    expect(overlaps.some((f) => f.subject.selector === '#good-left-btn' || f.anchor.selector === '#good-left-btn')).toBe(false);
    expect(overlaps.some((f) => f.subject.selector === '#banner-h2' || f.anchor.selector === '#banner-h2')).toBe(false);
    // Negative guard 1: unpadded overlapping button MUST fire element-overlap
    expect(overlaps.some((f) => f.subject.selector === '#bad-nopad-btn' || f.anchor.selector === '#bad-nopad-btn')).toBe(true);
    // Negative guard 2: side-by-side input (37px) vs GO button (40px) MUST fire row-height-inconsistent
    expect(res.findings.some((f) => f.rule === 'row-height-inconsistent' && f.subject.selector === '#py-go')).toBe(true);
  });

  it('W2-F2: Probe C checkBottom verifies real text bounds, exempts mask-image fade & below-fold overscan, keeps real half-glyph cut', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { padding: 24px; font-family: Arial, sans-serif; }
      ul { list-style: none; width: 320px; }
      #sina-li { height: 26px; line-height: 34px; overflow: hidden; font-size: 14px; }
      #real-cut { height: 18px; line-height: 22px; overflow: hidden; font-size: 16px; width: 220px; margin-top: 16px; }
      #mdn-fade {
        width: 280px; height: 46px; overflow: hidden; font-size: 14px; line-height: 20px; margin-top: 16px;
        mask-image: linear-gradient(to bottom, black 60%, transparent);
        -webkit-mask-image: linear-gradient(to bottom, black 60%, transparent);
      }
      #off-vp { position: absolute; top: 860px; left: 24px; width: 200px; height: 18px; overflow: hidden; font-size: 16px; line-height: 22px; }
    </style>
    <ul><li id="sina-li">中文单行新闻标题完整显示无裁切</li></ul>
    <p id="real-cut">First line of text<br/>Second line hard clipped here</p>
    <p id="mdn-fade">Line one summary text here. Line two summary text here. Line three intentionally faded out by CSS mask.</p>
    <p id="off-vp">Off viewport line 1<br/>Off viewport line 2</p>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, { viewportOnly: true });
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    const clips = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
    expect(clips.some((f) => f.subject.selector === '#sina-li')).toBe(false);
    expect(clips.some((f) => f.subject.selector === '#mdn-fade')).toBe(false);
    expect(clips.some((f) => f.subject.selector === '#off-vp')).toBe(false);
    expect(clips.some((f) => f.subject.selector === '#real-cut')).toBe(true);
  });

  it('W2-F3: optical pill checks real surface backdrop, pill DOM icon prior preserves Sign up contrast TP, and icon-only SVG sprite button skips contrast FP', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { background: #f1f5f9; padding: 24px; font-family: Arial, sans-serif; }
      .story-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 24px; width: 460px; display: flex; gap: 16px; align-items: center; }
      #devto-react { display: inline-flex; align-items: center; height: 32px; padding: 2px 8px 8px 4px; background: #ffffff; border-radius: 6px; color: #334155; text-decoration: none; font-size: 14px; }
      #rg-signup { display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 16px; background: #e9573f; border-radius: 6px; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 500; }
      #rg-svg-btn { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border: 0; background: transparent; }
    </style>
    <div class="story-card">
      <a id="devto-react" href="#comments">92 reactions</a>
      <a id="rg-signup" href="#signup">Sign up</a>
      <button id="rg-svg-btn" aria-label="Search"><svg width="18" height="18" viewBox="0 0 24 24"><use href="/assets/sprites.svg#search" /><circle cx="11" cy="11" r="7" fill="none" stroke="#9ca3af" stroke-width="2"/></svg></button>
    </div>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });

    // devto borderless white reaction link on white card -> 0 pill asymmetry FPs
    expect(
      res.findings.some(
        (f) =>
          f.subject.selector === '#devto-react' &&
          (f.rule === 'pill-text-horizontal-asymmetry' || f.rule === 'pill-text-vertical-asymmetry'),
      ),
    ).toBe(false);

    // rubygems Sign up -> hasTrailingIcon: false, 0 vertical asymmetry FP, AND preserves low-contrast-text TP!
    const signupAtom = extracted.atoms.find((a) => a.selector === '#rg-signup');
    expect(signupAtom?.hasTrailingIcon).toBe(false);
    expect(
      res.findings.some((f) => f.subject.selector === '#rg-signup' && f.rule === 'pill-text-vertical-asymmetry'),
    ).toBe(false);
    expect(
      res.findings.some((f) => f.subject.selector === '#rg-signup' && f.rule === 'low-contrast-text'),
    ).toBe(true);

    // rubygems SVG-only external sprite search button -> icon-button, 0 low-contrast-text FP
    const svgBtnAtom = extracted.atoms.find((a) => a.selector === '#rg-svg-btn');
    expect(svgBtnAtom?.controlTag).toBe('icon-button');
    expect(
      res.findings.some((f) => f.subject.selector === '#rg-svg-btn' && f.rule === 'low-contrast-text'),
    ).toBe(false);
  });

  it('W2-F4: Web floating fixed popup (>25% vh) propagates opticalOcclusions and records skippedOccluded >= 1', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { background: #ffffff; padding: 24px; font-family: Arial, sans-serif; }
      .pill { display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 16px; border-radius: 6px; background: #1e293b; color: #ffffff; text-decoration: none; font-size: 14px; }
      #covered-pill { position: absolute; left: 80px; top: 580px; }
      #clear-pill { position: absolute; left: 80px; top: 80px; background: #e9573f; }
      #popup { position: fixed; left: 24px; right: 24px; bottom: 16px; height: 260px; z-index: 999; background: #f8fafc; border: 1px solid #cbd5e1; padding: 24px; color: #0f172a; }
    </style>
    <a id="clear-pill" class="pill" href="#clear">Visible CTA</a>
    <a id="covered-pill" class="pill" href="#covered">GET 30% OFF</a>
    <div id="popup"><p style="margin-top: 20px; font-size: 16px;">Floating fundraiser overlay text covering underlying page link.</p></div>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    expect(extracted.opticalOcclusions && extracted.opticalOcclusions.length).toBeGreaterThanOrEqual(1);
    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({
      ...extracted,
      decodedScreenshot,
      scaleFactor: 2,
    });
    expect(res.coverage?.optical.skippedOccluded).toBeGreaterThanOrEqual(1);
    expect(
      res.findings.some((f) => f.subject.selector === '#covered-pill' && f.axis === 'optical'),
    ).toBe(false);
    // Uncovered pill is still evaluated normally (coral red #e9573f + white text -> low-contrast-text)
    expect(
      res.findings.some((f) => f.subject.selector === '#clear-pill' && f.rule === 'low-contrast-text'),
    ).toBe(true);
  });

  it('W2-F5: image-aspect-distortion exempts SVG <img> while preserving distorted raster PNG detection', async () => {
    const svgDataUrl =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="150" viewBox="0 0 100 150"><rect width="100" height="150" fill="#f59e0b"/></svg>');
    const pngDataUrl = makeSolidPngDataUrl(100, 150, [37, 99, 235, 255]);
    await page.setContent(`<!doctype html><style>
      body { padding: 24px; display: flex; gap: 24px; }
    </style>
    <img id="svg-logo" src="${svgDataUrl}" width="72" height="72" />
    <img id="png-logo" src="${pngDataUrl}" width="72" height="72" />`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    const imgFindings = res.findings.filter((f) => f.rule === 'image-aspect-distortion');
    expect(imgFindings.some((f) => f.subject.selector === '#svg-logo')).toBe(false);
    expect(imgFindings.some((f) => f.subject.selector === '#png-logo')).toBe(true);
  });

  it('W2-F6: looksLikeVisualCard excludes interactive dropdown/combobox controls while keeping real asymmetric cards', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { background: #f8fafc; padding: 24px; font-family: Arial, sans-serif; display: flex; flex-direction: column; gap: 24px; }
      #region-dd { position: relative; width: 349px; height: 42px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; display: flex; align-items: center; padding: 0 12px; }
      #region-dd select { position: absolute; inset: 0; opacity: 0; }
      #real-asym-card { width: 360px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; padding: 26px 16px 2px 16px; }
    </style>
    <div id="region-dd" role="combobox" aria-haspopup="listbox" aria-expanded="false">
      <span>中国大陆</span>
      <select aria-label="Country"><option>中国大陆</option></select>
    </div>
    <div id="real-asym-card">
      <h3>Card Title</h3>
      <p>Body paragraph tightly hitting bottom border.</p>
    </div>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const ddAtom = extracted.atoms.find((a) => a.selector === '#region-dd');
    expect(ddAtom?.kind).not.toBe('card');
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    const cardPadFindings = res.findings.filter((f) => f.rule === 'card-padding-vertical-asymmetry');
    expect(cardPadFindings.some((f) => f.subject.selector === '#region-dd')).toBe(false);
    expect(cardPadFindings.some((f) => f.subject.selector === '#real-asym-card')).toBe(true);
  });

  it('W2-F10: classifies <input type="submit"> as button and preserves 3:1 low-contrast detection for graphic icon submit buttons', async () => {
    const iconSvg =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="#ffffff" stroke-width="3"/><line x1="16" y1="16" x2="22" y2="22" stroke="#ffffff" stroke-width="3"/></svg>');
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0 }
      body { padding: 24px; background: #fff; font-family: Arial, sans-serif; display: flex; gap: 16px; }
      #sina-submit { width: 66px; height: 35px; border: 0; border-radius: 4px; background: #f68200 url("${iconSvg}") no-repeat center / 20px 20px; cursor: pointer; }
      #text-submit { width: 96px; height: 35px; border: 0; border-radius: 4px; background: #1d4ed8; color: #ffffff; font-size: 14px; font-weight: 600; cursor: pointer; }
    </style>
    <form>
      <input id="sina-submit" type="submit" value="" />
      <input id="text-submit" type="submit" value="Search" />
    </form>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const sinaAtom = extracted.atoms.find((a) => a.selector === '#sina-submit');
    const textAtom = extracted.atoms.find((a) => a.selector === '#text-submit');
    expect(sinaAtom?.subKind).toBe('button');
    expect(sinaAtom?.isGraphicControl).toBe(true);
    expect(textAtom?.subKind).toBe('button');
    expect(textAtom?.text).toBe('Search');

    const decodedScreenshot = decodePng(await page.screenshot());
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    // Orange #f68200 + white magnifying glass is ~2.5:1 (< 3.0:1 UI graphic floor) -> MUST still report!
    expect(
      res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#sina-submit'),
    ).toBe(true);
    // High-contrast blue #1d4ed8 + white text -> 0 low-contrast-text
    expect(
      res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#text-submit'),
    ).toBe(false);
  });
});
