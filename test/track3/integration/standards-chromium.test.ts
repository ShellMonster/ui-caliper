import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { createCaliperSession } from '../../../src/core/advisories/consistency.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpecV2Document } from '../../../src/core/tokens/v2/types.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';

describe('Standards Browser Collectors in Unshimmed Chromium', () => {
  let browser: Browser;
  const compiled = compileTestBrowserEntry(
    'src/adapters/web/extractor/page/standards/workspace.ts',
    'collectStandards',
  );

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('fires 1 co-occurring L3 advisory on an AI-slop landing page and 0 on a clean minimal landing page', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // 1. AI-slop landing page fixture
      await page.setContent(`<!doctype html>
        <html>
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 16px; background: #0f1024; color: #fff; }
          @keyframes ping { 0% { transform: scale(1); } 100% { transform: scale(1.6); opacity: 0; } }
          .orb { position: fixed; width: 240px; height: 240px; border-radius: 50%; filter: blur(48px); background: #6366f1; }
          .orb1 { left: 20px; top: 20px; }
          .orb2 { right: 20px; top: 80px; }
          .hero { max-width: 960px; margin: 40px auto; text-align: center; }
          .eyebrow { display: inline-flex; align-items: center; gap: 6px; padding: 4px 14px; border-radius: 999px; border: 1px solid #6366f1; background: rgba(99,102,241,0.2); }
          .ping { width: 8px; height: 8px; border-radius: 999px; background: #818cf8; animation: ping 1s infinite; }
          h1 { font-size: 30px; text-align: center; background: linear-gradient(90deg, #6366f1, #a855f7); -webkit-background-clip: text; background-clip: text; color: transparent; }
          .sub { text-align: center; max-width: 600px; margin: 12px auto; }
          .cta-row { display: inline-flex; gap: 12px; justify-content: center; margin: 16px auto; }
          .cta { padding: 10px 24px; border-radius: 12px; border: none; color: #fff; background: linear-gradient(90deg, #6366f1, #8b5cf6); box-shadow: 0 0 24px rgba(99, 102, 241, 0.7); }
          .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; max-width: 960px; margin: 24px auto; }
          .card { padding: 16px; border-radius: 12px; border: 1px solid #4f46e5; background: #1e1b4b; box-shadow: 0 0 20px rgba(139, 92, 246, 0.5); }
          .card-mid { padding: 14px; border-radius: 12px; border: 1px solid #4f46e5; background: #1e1b4b; }
          .card-in { padding: 12px; border-radius: 12px; border: 1px solid #4f46e5; background: #312e81; }
          .prose { text-align: center; max-width: 520px; margin: 12px auto; line-height: 1.6; }
        </style></head>
        <body>
          <div class="orb orb1"></div>
          <div class="orb orb2"></div>
          <section class="hero">
            <div class="eyebrow"><span class="ping"></span><span>🚀 Next-Gen AI Platform</span></div>
            <h1>Build Faster With AI</h1>
            <p class="sub">An all-in-one intelligent workspace designed to automate your entire product lifecycle effortlessly.</p>
            <div class="cta-row"><button class="cta">✨ Start Free</button><button class="cta">⚡ Book Demo</button></div>
          </section>
          <section class="grid">
            <div class="card"><svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg><h3>🔥 Instant Speed</h3><p>Fast</p></div>
            <div class="card"><svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg><h3>🎯 Smart Routing</h3><p>Smart</p></div>
            <div class="card"><svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg><h3>🛡️ Secure Core</h3><p>Safe</p></div>
          </section>
          <div style="display:flex;gap:16px;max-width:960px;margin:20px auto;">
            <div class="card" style="flex:1"><div class="card-mid"><div class="card-in">Nested A</div></div></div>
            <div class="card" style="flex:1"><div class="card-mid"><div class="card-in">Nested B</div></div></div>
          </div>
          <p class="prose">This is a deliberately long centered paragraph of marketing copy that spans multiple lines to verify S9 detection on centered prose blocks.</p>
          <p class="prose">This is a second deliberately long centered paragraph of marketing copy that spans multiple lines to verify S9 detection on centered prose blocks.</p>
          <p class="prose">This is a third deliberately long centered paragraph of marketing copy that spans multiple lines to verify S9 detection on centered prose blocks.</p>
        </body></html>`);

      const rawSlop = await page.evaluate(compiled.fn, {});
      const slopDecoded = decodeStandards(rawSlop);
      const slopAdvisory = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: slopDecoded.styles,
        workspace: slopDecoded.workspace,
      });

      expect(slopAdvisory?.state).toBe('measured');
      if (slopAdvisory?.state === 'measured' && slopAdvisory.mode === 'ai-slop') {
        expect(slopAdvisory.items).toHaveLength(1);
        expect(slopAdvisory.items[0]?.signals.length).toBeGreaterThanOrEqual(3);
      }

      // 2. Clean minimal landing page fixture -> 0 advisories
      await page.setContent(`<!doctype html>
        <html>
        <head><style>
          body { margin: 0; font-family: Georgia, serif; font-size: 16px; background: #faf9f6; color: #1a1a1a; }
          main { max-width: 720px; margin: 64px auto; padding: 0 24px; }
          h1 { font-size: 48px; text-align: left; margin-bottom: 16px; }
          p { text-align: left; line-height: 1.7; max-width: 60ch; }
          a.btn { display: inline-block; padding: 10px 20px; background: #1a1a1a; color: #fff; text-decoration: none; border-radius: 4px; }
        </style></head>
        <body>
          <main>
            <h1>Precision Layout Engineering</h1>
            <p>Measure geometry, alignment rails, and contrast directly from rendered pixels without guesswork.</p>
            <a class="btn" href="#docs">Read Documentation</a>
          </main>
        </body></html>`);

      const rawClean = await page.evaluate(compiled.fn, {});
      const cleanDecoded = decodeStandards(rawClean);
      const cleanAdvisory = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: cleanDecoded.styles,
        workspace: cleanDecoded.workspace,
      });
      expect(cleanAdvisory?.state).toBe('measured');
      if (cleanAdvisory?.state === 'measured' && cleanAdvisory.mode === 'ai-slop') {
        expect(cleanAdvisory.items).toEqual([]);
      }
    } finally {
      await page.close();
    }
  });

  it('extracts workspace craft facts (filters, 4+1 KPI, docked primary sidebar ellipsis) and drawer action bar without framework classes', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html>
        <html>
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 14px; background: #f5f7fa; }
          .shell { display: flex; min-height: 900px; }
          aside { width: 180px; height: 900px; background: #fff; border-right: 1px solid #e5e7eb; padding: 16px 12px; }
          aside a { display: block; width: 150px; padding: 8px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #111; text-decoration: none; }
          .content { flex: 1; padding: 24px; }
          .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: #fff; padding: 12px; margin-bottom: 16px; }
          .filters input { width: 110px; height: 32px; }
          .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
          .kpi { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; height: 96px; }
          .drawer { position: fixed; right: 0; top: 0; width: 560px; height: 900px; background: #fff; border-left: 1px solid #e5e7eb; padding: 24px; }
          .field-row { display: flex; align-items: center; margin-bottom: 16px; }
          .field-row label { width: 100px; text-align: right; margin-right: 12px; }
          .field-row input { flex: 1; height: 32px; }
          .actions { display: flex; gap: 0px; margin-top: 20px; }
          .btn-cancel { width: 68px; height: 32px; background: #fff; border: 1px solid #d9d9d9; border-radius: 6px; color: #222; }
          .btn-submit { width: 96px; height: 32px; background: #4753db; border: 1px solid transparent; border-radius: 6px; color: #fff; }
        </style></head>
        <body>
          <div class="shell">
            <aside aria-label="Primary Navigation">
              <a href="#1">Overview</a>
              <a href="#2">Accounts</a>
              <a href="#3" id="nav-truncated">Enterprise Security &amp; Compliance Governance</a>
              <a href="#4">Settings</a>
            </aside>
            <div class="content">
              <div class="filters" id="filter-bar">
                <input placeholder="ID" />
                <input placeholder="Name" />
                <input placeholder="Dept" />
                <input placeholder="Role" />
                <input placeholder="Status" />
                <label for="f-owner">Owner</label><input id="f-owner" />
              </div>
              <div class="kpis" id="kpi-grid">
                <div class="kpi">KPI 1</div>
                <div class="kpi">KPI 2</div>
                <div class="kpi">KPI 3</div>
                <div class="kpi">KPI 4</div>
                <div class="kpi">KPI 5 (Orphan)</div>
              </div>
            </div>
          </div>
          <section id="member-drawer" class="drawer" role="dialog" aria-modal="true">
            <form id="member-form">
              <div class="field-row"><label for="f1">成员花名：</label><input id="f1" /></div>
              <div class="field-row"><label for="f2">登录账号：</label><input id="f2" /></div>
              <div class="field-row"><label for="f3">所属部门：</label><input id="f3" /></div>
              <div class="field-row"><label for="f4">岗位角色：</label><input id="f4" /></div>
              <div class="actions">
                <button type="button" class="btn-cancel">取 消</button>
                <button type="button" class="btn-submit">编辑成员</button>
              </div>
            </form>
          </section>
        </body></html>`);

      const raw = await page.evaluate(compiled.fn, {});
      const decoded = decodeStandards(raw);
      expect(decoded.workspace).toBeDefined();

      // 1. All 3 workspace craft advisories fire cleanly
      const craft = analyzeAdvisories({ mode: 'craft', workspace: decoded.workspace });
      expect(craft?.state).toBe('measured');
      if (craft?.state === 'measured' && craft.mode === 'craft') {
        expect(craft.items.map((i) => i.id)).toEqual([
          'peer-filter-label-inconsistency',
          'kpi-orphan-last-row',
          'desktop-primary-nav-ellipsis',
        ]);
      }

      // 2. Drawer action bar extracted purely via geometry + surface prominence (0px gap, inline-form-left, primary right)
      const drawerBar = decoded.workspace?.actionBars.find((b) => b.containerKind === 'drawer');
      expect(drawerBar).toBeDefined();
      expect(drawerBar).toMatchObject({
        archetype: 'drawer-form',
        direction: 'ltr',
        physicalSlot: 'inline-form-left',
        logicalSlot: 'inline-form-start',
        primaryPhysicalSide: 'right',
        primaryLogicalSide: 'end',
        gapPx: 0,
      });

      // 3. Single-view L2 conventions catches both wrong slot AND 0px tight gap!
      const spec: LayoutSpecV2Document = {
        version: 2,
        rules: [],
        designTokens: [],
        conventions: {
          drawerActions: {
            slot: 'footer-right',
            primarySide: 'right',
            minGapPx: 8,
            tolerance: 0.5,
          },
          formLabels: {
            layout: 'horizontal-end',
            colon: 'required',
          },
        },
      };
      const l2 = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1440,
        viewKey: 'admin-member-drawer',
        scopeId: 'doc:0',
        actionBars: decoded.workspace?.actionBars.map((b) => ({
          containerKind: b.containerKind,
          containerId: b.containerId,
          direction: b.direction,
          physicalSlot: b.physicalSlot,
          primaryPhysicalSide: b.primaryPhysicalSide,
          gapPx: b.gapPx,
          isSplitBetween: b.isSplitBetween,
          atomIds: b.atomIds,
        })),
        formLabels: decoded.workspace?.formLabelGroups,
      });
      expect(l2.violations.map((v) => (v.basis === 'project-convention-spec' ? v.metric : v.metric))).toEqual([
        'slot',
        'minGap',
      ]);

      // 4. Feed into CaliperSession accumulator cleanly
      const session = createCaliperSession();
      const recorded = session.recordFromWorkspaceFacts(
        { viewId: 'v-1440', pageKey: '/account/members', platform: 'web', viewportWidth: 1440 },
        decoded.workspace!,
      );
      expect(recorded).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });
});
