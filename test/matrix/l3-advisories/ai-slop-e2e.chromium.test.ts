import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import { evaluateColorSignals } from '../../../src/core/advisories/color.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateStructureSignals } from '../../../src/core/advisories/structure.js';
import { evaluateTypographySignals } from '../../../src/core/advisories/typography.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

async function openOfflinePage(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('about:') || url.startsWith('data:')) return route.continue();
    return route.abort();
  });
  return page;
}

async function settlePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  });
  await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
}

describe('L3 ai-slop — Real Chromium E2E Matrix (clears 6 RealChr=0 gaps + 4 HN-16 Hard-Negatives)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('clears RealChr=0 for S2, S3, S4, S6, S7, S10 on a real Chromium DOM and preserves L0 isolation', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 16px; background: #0f1024; color: #f8fafc; }
          @keyframes ping { 0% { transform: scale(1); opacity: 1; } 100% { transform: scale(1.8); opacity: 0; } }
          .orb { position: fixed; width: 220px; height: 220px; border-radius: 50%; filter: blur(60px); background: #6366f1; pointer-events: none; }
          .orb-a { left: 24px; top: 24px; }
          .orb-b { right: 24px; top: 64px; }
          .hero { max-width: 900px; margin: 36px auto; text-align: center; }
          .eyebrow { display: inline-flex; align-items: center; gap: 6px; padding: 4px 14px; border-radius: 999px; border: 1px solid #6366f1; background: rgba(99,102,241,0.2); font-size: 13px; }
          .ping-dot { width: 8px; height: 8px; border-radius: 999px; background: #818cf8; animation: ping 1.2s infinite; }
          h1 {
            margin: 14px auto 10px; font-size: 32px; text-align: center; width: 520px;
            background: linear-gradient(90deg, #6366f1, #a855f7);
            -webkit-background-clip: text; background-clip: text; color: transparent;
          }
          .sub { text-align: center; max-width: 560px; margin: 8px auto 16px; color: #cbd5e1; }
          .cta-group { display: inline-flex; gap: 12px; justify-content: center; margin: 0 auto 20px; }
          .cta-grad {
            padding: 10px 22px; border-radius: 12px; border: none; color: #fff; font-size: 15px;
            background: linear-gradient(90deg, #6366f1, #8b5cf6);
          }
          .preview-box {
            width: 680px; height: 200px; margin: 0 auto; border-radius: 12px;
            border: 1px solid #4f46e5; background: #1e1b4b;
          }
          .nested-row { display: flex; gap: 16px; max-width: 900px; margin: 20px auto; }
          .card-outer { flex: 1; padding: 14px; border-radius: 12px; border: 1px solid #4f46e5; background: #1e1b4b; }
          .card-mid { padding: 12px; border-radius: 12px; border: 1px solid #6366f1; background: #262262; }
          .card-inner { min-height: 68px; padding: 12px; border-radius: 12px; border: 1px solid #818cf8; background: #312e81; }
          .tile-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; max-width: 900px; margin: 16px auto; }
          .tile-mushy { min-height: 64px; padding: 12px; border-radius: 12px; border: 1px solid #4f46e5; background: #1e1b4b; }
        </style></head>
        <body>
          <div class="orb orb-a"></div>
          <div class="orb orb-b"></div>
          <section class="hero">
            <div class="eyebrow"><span class="ping-dot"></span><span>Introducing V4</span></div>
            <h1>Autonomous Workflow Cloud</h1>
            <p class="sub">Ship faster with automated intelligence across your entire engineering pipeline.</p>
            <div class="cta-group">
              <button class="cta-grad">Start Free</button>
              <button class="cta-grad">Book Demo</button>
            </div>
            <div class="preview-box" role="img" aria-label="Product Preview">Preview</div>
          </section>
          <section class="nested-row">
            <div class="card-outer"><div class="card-mid"><div class="card-inner">Nested Card A</div></div></div>
            <div class="card-outer"><div class="card-mid"><div class="card-inner">Nested Card B</div></div></div>
          </section>
          <section class="tile-grid">
            <div class="tile-mushy">Tile 1</div><div class="tile-mushy">Tile 2</div><div class="tile-mushy">Tile 3</div><div class="tile-mushy">Tile 4</div><div class="tile-mushy">Tile 5</div>
            <div class="tile-mushy">Tile 6</div><div class="tile-mushy">Tile 7</div><div class="tile-mushy">Tile 8</div><div class="tile-mushy">Tile 9</div><div class="tile-mushy">Tile 10</div>
          </section>
        </body></html>`);
      await settlePage(page);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(extracted.styles).toBeDefined();
      const png = decodePng(await page.screenshot({ type: 'png' }));

      const colorRes = evaluateColorSignals(extracted.styles!, png);
      const structRes = evaluateStructureSignals(extracted.styles!, 'marketing-landing');
      const typeRes = evaluateTypographySignals(extracted.styles!, 'marketing-landing');

      const firedIds = new Set([
        ...colorRes.signals.map((s) => s.id),
        ...structRes.signals.map((s) => s.id),
        ...typeRes.signals.map((s) => s.id),
      ]);

      // All 6 previously RealChr=0 AI-slop signals MUST fire from real Chromium CSS extraction!
      expect(firedIds.has('S2')).toBe(true);
      expect(firedIds.has('S3')).toBe(true);
      expect(firedIds.has('S4')).toBe(true);
      expect(firedIds.has('S6')).toBe(true);
      expect(firedIds.has('S7')).toBe(true);
      expect(firedIds.has('S10')).toBe(true);

      // End-to-end pipeline L0 isolation check
      const base = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot: png,
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
      });
      const withL3 = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot: png,
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
        analyzerOptions: { advisories: 'ai-slop', surface: 'marketing-landing' },
      });
      expectTierIsolation(base, withL3, { requirePopulatedChannels: ['advisories'] });
      expect(withL3.advisories?.state).toBe('measured');
      expect(withL3.advisories!.items).toHaveLength(1);
    } finally {
      await page.close();
    }
  });

  it('HN-16 Hard-Negatives: asymmetric editorial page, ops status indicator, concentric nested cards & L2 brand proof -> 0 FP', async () => {
    const page = await openOfflinePage(browser);
    try {
      // 1. High-craft asymmetric editorial landing page + 3. Concentric nested cards (R_outer = R_inner + padding)
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: Georgia, serif; font-size: 16px; background: #faf8f5; color: #171717; }
          main { max-width: 1120px; margin: 48px auto; padding: 0 32px; display: grid; grid-template-columns: 7fr 5fr; gap: 40px; }
          h1 { margin: 0 0 16px; font-size: 46px; line-height: 1.1; text-align: left; }
          p { margin: 0 0 20px; line-height: 1.65; text-align: left; color: #404040; }
          .btn-solid { display: inline-block; padding: 12px 24px; background: #171717; color: #faf8f5; border: none; border-radius: 4px; font-size: 15px; }
          /* Concentric nested cards inside [10,16]px mushy range: outer 16px = inner 10px + padding 6px (error = 0px) */
          .outer-c { padding: 6px; border-radius: 16px; border: 1px solid #d6d3d1; background: #ffffff; margin-bottom: 16px; }
          .inner-c { min-height: 84px; padding: 14px; border-radius: 10px; border: 1px solid #e7e5e4; background: #f5f5f4; }
          .note-card { min-height: 76px; padding: 14px; border-radius: 12px; border: 1px solid #d6d3d1; background: #ffffff; margin-top: 14px; }
        </style></head>
        <body>
          <main>
            <section>
              <h1>Swiss Editorial Grid Journal</h1>
              <p>Carefully proportioned asymmetric columns with generous whitespace, clear typographic hierarchy, and zero gimmicks.</p>
              <button class="btn-solid">Read Issue 14</button>
              <div class="note-card">Editorial Note Card A</div>
              <div class="note-card">Editorial Note Card B</div>
            </section>
            <aside>
              <div class="outer-c"><div class="inner-c">Concentric Frame A</div></div>
              <div class="outer-c"><div class="inner-c">Concentric Frame B</div></div>
            </aside>
          </main>
        </body></html>`);
      await settlePage(page);

      const edExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      // Unconditional precondition: real Chromium extracted >=2 concentric nested pairs (error<=1px) AND >=3 mushy radii
      expect(edExtract.styles!.concentricPairs.length).toBeGreaterThanOrEqual(2);
      expect(edExtract.styles!.concentricPairs.every((p) => p.errorPx <= 1)).toBe(true);
      expect(edExtract.styles!.radiusSamples.length).toBeGreaterThanOrEqual(3);

      const edAdv = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: edExtract.styles,
        workspace: edExtract.workspace,
      });
      expect(edAdv?.state).toBe('measured');
      expect(edAdv!.coverage.evaluated).toBeGreaterThanOrEqual(8);
      expect(edAdv!.items).toEqual([]);
      // Concentric cards MUST NOT trigger S10 even with mushyRatio >= 0.85 (kills G3-EXEMPT-S10-ERR & G3-EXEMPT-S10-GATE)
      expect(evaluateTypographySignals(edExtract.styles!, 'marketing-landing').signals.some((s) => s.id === 'S10')).toBe(false);

      // 2. Ops console with real single live status indicator dot -> 0 FP for S6
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          body { margin: 0; font-family: sans-serif; font-size: 14px; background: #f8fafc; color: #0f172a; }
          header { height: 52px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; background: #fff; border-bottom: 1px solid #e2e8f0; }
          @keyframes ping { 0% { opacity: 1; } 100% { opacity: 0.4; } }
          .status-chip { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #166534; }
          .live-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; animation: ping 2s infinite; }
          table { width: 90%; margin: 24px auto; border-collapse: collapse; background: #fff; }
          th, td { border: 1px solid #e2e8f0; padding: 8px 12px; text-align: left; }
        </style></head>
        <body>
          <header>
            <strong>Cluster Ops Console</strong>
            <span class="status-chip" role="status"><span class="live-dot"></span><span>us-east-1 Healthy</span></span>
          </header>
          <main>
            <table><thead><tr><th>Node</th><th>CPU</th></tr></thead><tbody><tr><td>node-01</td><td>24%</td></tr><tr><td>node-02</td><td>31%</td></tr></tbody></table>
          </main>
        </body></html>`);
      await settlePage(page);

      const opsExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(evaluateStructureSignals(opsExtract.styles!, 'app-workspace').signals.some((s) => s.id === 'S6')).toBe(false);

      // 4. Brand page with real extracted cards + typography: fires WITHOUT passedProofs, suppressed to 0 WITH passedProofs
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 16px; background: #1e1b4b; color: #fff; padding: 36px; }
          .brand-hero { padding: 24px; border-radius: 12px; background: linear-gradient(135deg, #6366f1, #4f46e5); margin-bottom: 20px; }
          .brand-title { font-size: 24px; margin: 0 0 12px; }
          .brand-cta { padding: 10px 20px; border-radius: 12px; border: none; background: linear-gradient(90deg, #6366f1, #4f46e5); color: #fff; font-size: 16px; }
          .brand-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 20px; }
          .brand-card {
            min-height: 92px; padding: 16px; border-radius: 12px; border: 1px solid #4f46e5;
            background: #262262; box-shadow: 0 0 28px 6px rgba(99, 102, 241, 0.55); font-size: 16px;
          }
        </style></head>
        <body>
          <section id="brand-hero" data-testid="brand-hero" class="brand-hero">
            <h1 class="brand-title">Violet Brand Studio</h1>
            <p style="font-size: 16px; margin: 0 0 14px;">Official indigo palette governed by design tokens.</p>
            <button id="brand-cta" data-testid="brand-cta" class="brand-cta">Explore</button>
          </section>
          <section class="brand-cards">
            <article id="bc-1" class="brand-card">Brand Surface Alpha</article>
            <article id="bc-2" class="brand-card">Brand Surface Beta</article>
            <article id="bc-3" class="brand-card">Brand Surface Gamma</article>
          </section>
        </body></html>`);
      await settlePage(page);

      const brandExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const brandPng = decodePng(await page.screenshot({ type: 'png' }));
      // Unconditional preconditions: Chromium extracted real radiusSamples (>=3), restingGlowAtomIds (>=2), typographySamples
      expect(brandExtract.styles!.radiusSamples.length).toBeGreaterThanOrEqual(3);
      expect(brandExtract.styles!.restingGlowAtomIds.length).toBeGreaterThanOrEqual(2);
      expect(brandExtract.typographySamples?.length ?? 0).toBeGreaterThanOrEqual(2);

      // Baseline WITHOUT L2 passedProofs MUST cross co-occurrence gate (S1 + S3 + S9 -> 1 advisory item)
      const brandUnproved = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: brandExtract.styles,
        workspace: brandExtract.workspace,
        pixels: brandPng,
        viewKey: 'brand-view',
        scopeId: 'all',
      });
      expect(brandUnproved?.state).toBe('measured');
      expect(brandUnproved!.items).toHaveLength(1);

      const brandSpec: LayoutSpec = {
        version: 2,
        rules: [],
        designTokens: [
          {
            id: 'brand-violet',
            platform: 'web',
            scope: 'all',
            unit: 'px',
            tolerance: 1,
            values: { borderRadius: [12], fontSize: [16, 24] },
            brandColors: ['#6366f1', '#4f46e5', '#1e1b4b', '#262262'],
          },
        ],
      };
      const tokRes = evaluateTokensV2({
        spec: brandSpec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1440,
        viewKey: 'brand-view',
        scopeId: 'all',
        samples: [
          ...brandExtract.styles!.radiusSamples.map((r) => ({
            metric: 'borderRadius' as const,
            value: r.radiusPx,
            atomId: r.atomId,
          })),
          ...(brandExtract.typographySamples ?? []).map((t) => ({
            metric: 'fontSize' as const,
            value: t.fontSize,
            atomId: t.atomId ?? t.sampleId,
          })),
        ],
        brandColorSamples: [
          { color: '#6366f1', atomId: 'brand-hero' },
          { color: '#4f46e5', atomId: 'brand-cta' },
          ...brandExtract.styles!.restingGlowAtomIds.map((atomId, i) => ({
            color: brandExtract.styles!.restingGlowColors[i] ?? '#6366f1',
            atomId,
          })),
        ],
      });
      const proofFacts = new Set(tokRes.passedProofs.map((p) => p.fact));
      expect(proofFacts.has('brandColor')).toBe(true);
      expect(proofFacts.has('borderRadius')).toBe(true);
      expect(proofFacts.has('fontSize')).toBe(true);

      const brandAdv = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: brandExtract.styles,
        workspace: brandExtract.workspace,
        pixels: brandPng,
        viewKey: 'brand-view',
        scopeId: 'all',
        passedProofs: tokRes.passedProofs.map((p) =>
          p.fact === 'brandColor' ? { ...p, scopeKind: 'frame-backdrop' as const } : p,
        ),
      });
      expect(brandAdv?.state).toBe('measured');
      expect(brandAdv!.excludedBySpec.some((e) => e.id === 'S1' && e.count >= 1)).toBe(true);
      expect(brandAdv!.excludedBySpec.some((e) => e.id === 'S3' && e.count >= 2)).toBe(true);
      expect(brandAdv!.excludedBySpec.some((e) => e.id === 'S10' && e.count >= 3)).toBe(true);
      expect(brandAdv!.items).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
