import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { createCaliperSession } from '../../../src/core/advisories/consistency.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';

const extractorSource = Function.prototype.toString.call(extractVisualAtomsInBrowser);

describe('Standards Browser Collectors in Unshimmed Chromium', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('fires 1 co-occurring L3 advisory on an AI-slop landing page and 0 on a clean minimal landing page', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html>
        <html>
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 16px; background: #0f1024; color: #fff; }
          @keyframes ping { 0% { transform: scale(1); } 100% { transform: scale(1.6); opacity: 0; } }
          .orb { position: fixed; width: 240px; height: 240px; border-radius: 50%; filter: blur(48px); background: #6366f1; }
          .orb1 { left: 20px; top: 20px; } .orb2 { right: 20px; top: 80px; }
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
          <div class="orb orb1"></div><div class="orb orb2"></div>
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

      const slopDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const slopAdvisory = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: slopDecoded.styles,
        workspace: slopDecoded.workspace,
      });
      expect(slopAdvisory).toBeDefined();
      expect(slopAdvisory!.state).toBe('measured');
      if (slopAdvisory!.state !== 'measured' || slopAdvisory!.mode !== 'ai-slop') {
        throw new Error('expected measured ai-slop advisory');
      }
      expect(slopAdvisory!.items).toHaveLength(1);
      expect(slopAdvisory!.items[0]!.signals.length).toBeGreaterThanOrEqual(3);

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

      const cleanDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const cleanAdvisory = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: cleanDecoded.styles,
        workspace: cleanDecoded.workspace,
      });
      expect(cleanAdvisory).toBeDefined();
      expect(cleanAdvisory!.state).toBe('measured');
      if (cleanAdvisory!.state !== 'measured' || cleanAdvisory!.mode !== 'ai-slop') {
        throw new Error('expected measured clean ai-slop advisory');
      }
      expect(cleanAdvisory!.items).toEqual([]);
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
          .filters { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; background: #fff; padding: 12px; margin-bottom: 16px; }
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
              <a href="#1">Overview</a><a href="#2">Accounts</a>
              <a href="#3" id="nav-truncated">Enterprise Security &amp; Compliance Governance</a>
              <a href="#4">Settings</a>
            </aside>
            <div class="content">
              <div class="filters" id="filter-bar">
                <input placeholder="ID" /><input placeholder="Name" /><input placeholder="Dept" />
                <input placeholder="Role" /><input placeholder="Status" />
                <label for="f-owner">Owner</label><input id="f-owner" />
              </div>
              <div class="kpis" id="kpi-grid">
                <div class="kpi"><div>Revenue</div><strong>12,480</strong></div>
                <div class="kpi"><div>Orders</div><strong>3,210</strong></div>
                <div class="kpi"><div>Users</div><strong>980</strong></div>
                <div class="kpi"><div>Latency</div><strong>42ms</strong></div>
                <div class="kpi"><div>Errors</div><strong>3</strong></div>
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

      const decoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(decoded.workspace).toBeDefined();
      const ws = decoded.workspace!;
      const craft = analyzeAdvisories({ mode: 'craft', workspace: ws });
      expect(craft).toBeDefined();
      expect(craft!.state).toBe('measured');
      if (craft!.state !== 'measured' || craft!.mode !== 'craft') {
        throw new Error('expected measured craft advisory');
      }
      expect(craft!.items.map((i) => i.id)).toEqual([
        'peer-filter-label-inconsistency',
        'kpi-orphan-last-row',
        'desktop-primary-nav-ellipsis',
      ]);

      const drawerBar = ws.actionBars.find((b) => b.containerKind === 'drawer');
      expect(drawerBar).toMatchObject({
        archetype: 'drawer-form',
        direction: 'ltr',
        physicalSlot: 'inline-form-left',
        logicalSlot: 'inline-form-start',
        primaryPhysicalSide: 'right',
        primaryLogicalSide: 'end',
        gapPx: 0,
      });

      const selfRootDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: '#member-drawer',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(selfRootDecoded.workspace).toBeDefined();
      expect(selfRootDecoded.workspace!.actionBars).toHaveLength(1);
      expect(selfRootDecoded.workspace!.actionBars[0]!.containerId).toBe('#member-drawer');

      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        designTokens: [],
        conventions: {
          drawerActions: {
            platform: 'web',
            unit: 'px',
            slot: 'footer-right',
            primarySide: 'right',
            minGapPx: 8,
            tolerance: 0.5,
          },
          formLabels: { layout: 'horizontal-end', colon: 'required' },
        },
      };
      const l2 = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1440,
        viewKey: 'admin-member-drawer',
        scopeId: 'doc:0',
        actionBars: ws.actionBars,
        formLabels: ws.formLabelGroups,
      });
      expect(l2.violations.map((v) => v.metric)).toEqual(['slot', 'minGap']);

      const session = createCaliperSession();
      expect(
        session.recordFromWorkspaceFacts(
          {
            viewId: 'v-1440',
            pageKey: '/account/members',
            templateKey: 'MemberEditDrawer',
            platform: 'web',
            viewportWidth: 1440,
          },
          ws,
        ),
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it('enforces bounded DOM walk over 900 buttons AND caps 66 ellipsized nav items at 64 with truncated=true (Blocker #2)', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      const buttonsHtml = Array.from({ length: 900 }, (_, i) => `<button id="b${i}">Btn ${i}</button>`).join('');
      await page.setContent(`<!doctype html><html><body>${buttonsHtml}</body></html>`);

      const { payload, rectReads } = await page.evaluate(
        ({ src }) => {
          let reads = 0;
          const orig = Element.prototype.getBoundingClientRect;
          Element.prototype.getBoundingClientRect = function patched() {
            reads++;
            return orig.call(this);
          };
          try {
            const fn = (0, eval)(`(${src})`) as (arg: object) => unknown;
            const res = fn({
              rootSelector: 'body',
              includeWorkspace: true,
              includeStyles: true,
              maxDomNodesVisited: 100,
              returnJsonString: true,
            });
            return { payload: res, rectReads: reads };
          } finally {
            Element.prototype.getBoundingClientRect = orig;
          }
        },
        { src: extractorSource },
      );

      const decodedBounded = decodeDomExtractResult(payload);
      expect(rectReads).toBeLessThanOrEqual(700);
      expect(decodedBounded.workspace).toBeDefined();
      expect(decodedBounded.workspace!.nodesVisited).toBeLessThanOrEqual(100);
      expect(decodedBounded.workspace!.truncated).toBe(true);
      expect(decodedBounded.workspace!.totalInteractiveCount).toBeLessThanOrEqual(100);

      const navLinks = (prefix: string) =>
        Array.from(
          { length: 33 },
          (_, i) =>
            `<a href="#${prefix}${i}" style="display:block;width:90px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Very Long Enterprise Navigation Label ${prefix}-${i}</a>`,
        ).join('');
      await page.setContent(`<!doctype html><html><body style="margin:0;display:flex;gap:16px;">
        <aside style="width:160px;height:900px;">${navLinks('a')}</aside>
        <aside style="position:fixed;right:0;top:0;width:160px;height:900px;">${navLinks('b')}</aside>
      </body></html>`);

      const raw66 = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        rootSelector: 'body',
        includeWorkspace: true,
        includeStyles: true,
        returnJsonString: true as const,
      });
      const decoded66 = decodeDomExtractResult(raw66);
      expect(decoded66.workspace).toBeDefined();
      expect(decoded66.workspace!.desktopPrimaryNavEllipsis.length).toBe(64);
      expect(decoded66.workspace!.truncated).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('handles readonly detail drawers, centered buttons, offscreen action bars, RTL labels, and craft negative controls (Blockers #9 & #10)', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html>
        <html>
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 14px; }
          .drawer { position: fixed; top: 0; width: 420px; height: 900px; background: #fff; padding: 24px; }
          #ro-drawer { right: 0; } #offscreen-drawer { left: -2000px; }
          #centered-modal { position: fixed; left: 460px; top: 200px; width: 520px; height: 320px; background: #fff; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
          .center-actions { display: flex; justify-content: center; gap: 12px; }
          .center-actions button { width: 88px; height: 32px; }
          .boxes-3plus1 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; width: 600px; }
          .boxes-3plus1 > div { height: 80px; border: 1px solid #ccc; }
          .regular-form { width: 420px; display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
          .regular-form input { height: 32px; width: 180px; }
          nav.top-nav { width: 600px; display: flex; gap: 16px; }
          nav.top-nav a.after-link { display: inline-block; width: 100px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          nav.top-nav a.after-link::after { content: ""; display: inline-block; width: 160px; height: 1px; }
          form.rtl-form { direction: rtl; width: 320px; }
          form.rtl-form .r { display: flex; align-items: center; margin-bottom: 8px; }
          form.rtl-form label { width: 110px; text-align: right; }
          form.rtl-form input { width: 160px; height: 28px; }
        </style></head>
        <body>
          <nav class="top-nav" aria-label="Primary"><a class="after-link" href="#hi">Hi</a><a href="#docs">Docs</a></nav>
          <div class="boxes-3plus1"><div>Alpha</div><div>Beta</div><div>Gamma</div><div>Delta</div></div>
          <form class="regular-form">
            <input placeholder="A" /><input placeholder="B" /><input placeholder="C" /><input placeholder="D" />
            <div><label for="last-f">Notes</label><input id="last-f" /></div>
          </form>
          <form class="rtl-form" id="rtl-form">
            <div class="r"><label for="r1">الاسم:</label><input id="r1" /></div>
            <div class="r"><label for="r2">البريد الإلكتروني:</label><input id="r2" /></div>
          </form>
          <section id="ro-drawer" class="drawer" role="dialog" aria-modal="true">
            <input readonly value="Read only 1" /><input readonly value="Read only 2" />
            <div style="margin-top:40px;"><button>Close</button><button>Copy</button></div>
          </section>
          <section id="offscreen-drawer" class="drawer" role="dialog" aria-modal="true">
            <input value="Hidden" /><div><button>Cancel</button><button type="submit">Save</button></div>
          </section>
          <section id="centered-modal" role="dialog" aria-modal="true">
            <p>Confirm operation?</p>
            <div class="center-actions">
              <button style="background:#fff;border:1px solid #ccc;">Cancel</button>
              <button style="background:#4753db;color:#fff;border:none;">Confirm</button>
            </div>
          </section>
        </body></html>`);

      const decoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(decoded.workspace).toBeDefined();
      const ws = decoded.workspace!;

      const roBar = ws.actionBars.find((b) => b.containerId === '#ro-drawer');
      expect(roBar).toBeDefined();
      expect(roBar!.archetype).toBe('detail-drawer');

      const modalBar = ws.actionBars.find((b) => b.containerId === '#centered-modal');
      expect(modalBar).toBeDefined();
      expect(modalBar!.physicalSlot).toBe('footer-center');
      expect(modalBar!.logicalSlot).toBe('footer-center');

      expect(ws.actionBars.find((b) => b.containerId === '#offscreen-drawer')).toBeUndefined();

      const rtlForm = ws.formLabelGroups.find((f) => f.containerId === '#rtl-form');
      expect(rtlForm).toBeDefined();
      expect(rtlForm!.layout).toBe('horizontal-start');

      const craft = analyzeAdvisories({ mode: 'craft', workspace: ws });
      expect(craft).toBeDefined();
      expect(craft!.state).toBe('measured');
      if (craft!.state !== 'measured' || craft!.mode !== 'craft') {
        throw new Error('expected measured negative-control craft advisory');
      }
      expect(craft!.items).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
