import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { createCaliperSession } from '../../../src/core/advisories/consistency.js';
import { evaluateColorSignals } from '../../../src/core/advisories/color.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpecV2Document } from '../../../src/core/tokens/v2/types.js';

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
      expect(slopAdvisory?.state).toBe('measured');
      if (slopAdvisory?.state === 'measured' && slopAdvisory.mode === 'ai-slop') {
        expect(slopAdvisory.items).toHaveLength(1);
        expect(slopAdvisory.items[0]?.signals.length).toBeGreaterThanOrEqual(3);
      }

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
      const craft = analyzeAdvisories({ mode: 'craft', workspace: decoded.workspace });
      expect(craft?.state).toBe('measured');
      if (craft?.state === 'measured' && craft.mode === 'craft') {
        expect(craft.items.map((i) => i.id)).toEqual([
          'peer-filter-label-inconsistency',
          'kpi-orphan-last-row',
          'desktop-primary-nav-ellipsis',
        ]);
      }

      const drawerBar = decoded.workspace?.actionBars.find((b) => b.containerKind === 'drawer');
      expect(drawerBar).toMatchObject({
        archetype: 'drawer-form',
        direction: 'ltr',
        physicalSlot: 'inline-form-left',
        logicalSlot: 'inline-form-start',
        primaryPhysicalSide: 'right',
        primaryLogicalSide: 'end',
        gapPx: 0,
      });

      // Blocker #9: rootSelector matching the drawer element ITSELF MUST still extract the drawer actionBar!
      const selfRootDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: '#member-drawer',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(selfRootDecoded.workspace?.actionBars).toHaveLength(1);
      expect(selfRootDecoded.workspace?.actionBars[0]?.containerId).toBe('#member-drawer');

      const spec: LayoutSpecV2Document = {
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
        actionBars: decoded.workspace?.actionBars,
        formLabels: decoded.workspace?.formLabelGroups,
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
          decoded.workspace!,
        ),
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it('enforces bounded DOM walk over 900 buttons AND caps 66 ellipsized nav items at 64 with truncated=true (Blocker #2)', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // 1. 900 buttons with maxDomNodesVisited=100 -> bounded nodesVisited <= 100, truncated=true, and total reads bounded by main + supplemental budget (100 + 512)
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
      expect(decodedBounded.workspace?.nodesVisited).toBeLessThanOrEqual(100);
      expect(decodedBounded.workspace?.truncated).toBe(true);
      expect(decodedBounded.workspace?.totalInteractiveCount).toBeLessThanOrEqual(100);

      // 2. Two navs x 33 ellipsized items (= 66) -> capped at 64 with truncated=true, passes decodeDomExtractResult!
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
      expect(decoded66.workspace?.desktopPrimaryNavEllipsis.length).toBe(64);
      expect(decoded66.workspace?.truncated).toBe(true);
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
          #ro-drawer { right: 0; }
          #offscreen-drawer { left: -2000px; }
          #centered-modal { position: fixed; left: 460px; top: 200px; width: 520px; height: 320px; background: #fff; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
          .center-actions { display: flex; justify-content: center; gap: 12px; }
          .center-actions button { width: 88px; height: 32px; }
          /* Negative controls for Blocker #10 */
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
          <nav class="top-nav" aria-label="Primary">
            <a class="after-link" href="#hi">Hi</a>
            <a href="#docs">Docs</a>
          </nav>

          <div class="boxes-3plus1">
            <div>Alpha</div><div>Beta</div><div>Gamma</div><div>Delta</div>
          </div>

          <form class="regular-form">
            <input placeholder="A" />
            <input placeholder="B" />
            <input placeholder="C" />
            <input placeholder="D" />
            <div><label for="last-f">Notes</label><input id="last-f" /></div>
          </form>

          <form class="rtl-form" id="rtl-form">
            <div class="r"><label for="r1">الاسم:</label><input id="r1" /></div>
            <div class="r"><label for="r2">البريد الإلكتروني:</label><input id="r2" /></div>
          </form>

          <section id="ro-drawer" class="drawer" role="dialog" aria-modal="true">
            <input readonly value="Read only 1" />
            <input readonly value="Read only 2" />
            <div style="margin-top:40px;"><button>Close</button><button>Copy</button></div>
          </section>

          <section id="offscreen-drawer" class="drawer" role="dialog" aria-modal="true">
            <input value="Hidden" />
            <div><button>Cancel</button><button type="submit">Save</button></div>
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
      const ws = decoded.workspace!;

      // Blocker #9a: readonly-only drawer is detail-drawer, NOT drawer-form
      const roBar = ws.actionBars.find((b) => b.containerId === '#ro-drawer');
      expect(roBar?.archetype).toBe('detail-drawer');

      // Blocker #9b: centered dual buttons -> footer-center (NOT footer-left!)
      const modalBar = ws.actionBars.find((b) => b.containerId === '#centered-modal');
      expect(modalBar?.physicalSlot).toBe('footer-center');
      expect(modalBar?.logicalSlot).toBe('footer-center');

      // Blocker #9c: offscreen drawer MUST NOT appear in actionBars / cast votes
      expect(ws.actionBars.find((b) => b.containerId === '#offscreen-drawer')).toBeUndefined();

      // Blocker #9e: RTL text-align:right labels -> horizontal-start (NOT horizontal-end!)
      const rtlForm = ws.formLabelGroups.find((f) => f.containerId === '#rtl-form');
      expect(rtlForm?.layout).toBe('horizontal-start');

      // Blocker #10: 3+1 boxes, 2+2+1 regular form, and ::after-widened "Hi" link emit ZERO craft advisories!
      const craft = analyzeAdvisories({ mode: 'craft', workspace: ws });
      expect(craft?.state).toBe('measured');
      if (craft?.state === 'measured' && craft.mode === 'craft') {
        expect(craft.items).toEqual([]);
      }
    } finally {
      await page.close();
    }
  });

  it('passes all Round 2 Chromium edge cases: 500-span style budget, linear 400-sibling selectors, 257-pair form cap, inert/disabled/50-50 drawers, overflow:visible nav, 4+1-only KPI, and 2-row mixed form', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // 1. Blocker #2b: <nav> with 2 links where 2nd link has 900 <span> descendants and maxDomNodesVisited=100 -> bounded style reads <= 700 (never 900+)!
      const spans900 = Array.from({ length: 900 }, (_, i) => `<span>s${i}</span>`).join('');
      await page.setContent(`<!doctype html><html><body style="margin:0;">
        <nav style="width:600px;display:flex;"><a href="#1">Home</a><a href="#2" style="width:80px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${spans900}</a></nav>
      </body></html>`);

      const spanBudget = await page.evaluate(
        ({ src }) => {
          let styleCalls = 0;
          const orig = window.getComputedStyle;
          window.getComputedStyle = function patched(el: Element, pseudo?: string | null) {
            styleCalls++;
            return orig.call(window, el, pseudo);
          } as typeof window.getComputedStyle;
          try {
            const fn = (0, eval)(`(${src})`) as (arg: object) => unknown;
            const res = fn({
              rootSelector: 'body',
              includeWorkspace: true,
              includeStyles: true,
              maxDomNodesVisited: 100,
              returnJsonString: true,
            });
            return { payload: res, styleCalls };
          } finally {
            window.getComputedStyle = orig;
          }
        },
        { src: extractorSource },
      );
      const decodedSpan = decodeDomExtractResult(spanBudget.payload);
      expect(spanBudget.styleCalls).toBeLessThanOrEqual(700);
      expect(decodedSpan.workspace?.truncated).toBe(true);

      // 2. Blocker #2c: 400 ID-less sibling buttons -> O(N) children reads (NOT O(N^2) = 160,400!)
      const btns400 = Array.from({ length: 400 }, (_, i) => `<button>B${i}</button>`).join('');
      await page.setContent(`<!doctype html><html><body><div id="host">${btns400}</div></body></html>`);
      const sibReads = await page.evaluate(
        ({ src }) => {
          const host = document.getElementById('host')!;
          let childrenGets = 0;
          const origDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'children')!;
          Object.defineProperty(host, 'children', {
            configurable: true,
            get() {
              childrenGets++;
              return origDesc.get!.call(this);
            },
          });
          const fn = (0, eval)(`(${src})`) as (arg: object) => unknown;
          const payload = fn({
            rootSelector: 'body',
            includeWorkspace: true,
            includeStyles: true,
            maxDomNodesVisited: 600,
            returnJsonString: true,
          });
          return { payload, childrenGets };
        },
        { src: extractorSource },
      );
      decodeDomExtractResult(sibReads.payload);
      // Must be strictly linear O(N) across 400 siblings (never quadratic ~160,400)!
      expect(sibReads.childrenGets).toBeLessThan(2000);

      // 3. Blocker #3c: 257 label+input pairs in a single form -> pairCount capped at 256, truncated=true, passes decodeDomExtractResult!
      const rows257 = Array.from(
        { length: 257 },
        (_, i) =>
          `<div style="display:flex;align-items:center;"><label for="p${i}" style="width:80px;text-align:right;">Field ${i}:</label><input id="p${i}" style="width:120px;height:20px;" /></div>`,
      ).join('');
      await page.setContent(`<!doctype html><html><body style="margin:0;"><form id="big-form">${rows257}</form></body></html>`);
      const decoded257 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          maxDomNodesVisited: 2000,
          viewportOnly: false,
          returnJsonString: true as const,
        }),
      );
      expect(decoded257.workspace?.formLabelGroups[0]?.pairCount).toBe(256);
      expect(decoded257.workspace?.truncated).toBe(true);

      // 4. Blocker #9: inert/aria-hidden/all-disabled drawers, 50/50 stretch footer, overflow:visible nav,
      //    4-unlabeled-row1 + 1-labeled-row2 form, and 5+1 / 4+4+1 KPI negative controls!
      await page.setContent(`<!doctype html>
        <html><head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 14px; }
          .drawer { position: fixed; right: 0; top: 0; width: 440px; height: 900px; background: #fff; padding: 24px; }
          nav.vis-nav { width: 600px; display: flex; gap: 16px; }
          nav.vis-nav a { display: inline-block; width: 80px; white-space: nowrap; text-overflow: ellipsis; overflow: visible; }
          .mixed-two-row { width: 520px; }
          .mixed-two-row .r1 { display: flex; gap: 8px; margin-bottom: 8px; }
          .mixed-two-row .r1 input { width: 110px; height: 28px; }
          .mixed-two-row .r2 { display: flex; gap: 8px; align-items: center; }
          .mixed-two-row .r2 input { width: 110px; height: 28px; }
          .kpi-5plus1 { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; width: 700px; }
          .kpi-5plus1 > div { height: 72px; border: 1px solid #ccc; }
          .kpi-441 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; width: 600px; }
          .kpi-441 > div { height: 72px; border: 1px solid #ccc; }
          #stretch-modal { position: fixed; left: 420px; top: 200px; width: 520px; height: 320px; background: #fff; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
          .slab { display: flex; width: 100%; }
          .slab button { flex: 1; height: 44px; }
        </style></head>
        <body>
          <nav class="vis-nav" aria-label="Primary">
            <a href="#1">Very Long Unclipped Overflow Visible Link Label</a>
            <a href="#2">Short</a>
          </nav>

          <form class="mixed-two-row">
            <div class="r1"><input /><input /><input /><input /></div>
            <div class="r2"><label for="m5">Extra</label><input id="m5" /></div>
          </form>

          <div class="kpi-5plus1">
            <div>M1 100</div><div>M2 200</div><div>M3 300</div><div>M4 400</div><div>M5 500</div><div>M6 600</div>
          </div>
          <div class="kpi-441">
            <div>K1 1</div><div>K2 2</div><div>K3 3</div><div>K4 4</div>
            <div>K5 5</div><div>K6 6</div><div>K7 7</div><div>K8 8</div>
            <div>K9 9</div>
          </div>

          <section id="inert-drawer" class="drawer" role="dialog" aria-modal="true" inert>
            <input value="Editable" />
            <div><button>Cancel</button><button type="submit">Save</button></div>
          </section>

          <section id="hidden-drawer" class="drawer" role="dialog" aria-modal="true" aria-hidden="true">
            <input value="Editable" />
            <div><button>Cancel</button><button type="submit">Save</button></div>
          </section>

          <section id="disabled-drawer" class="drawer" role="dialog" aria-modal="true">
            <input value="Editable" />
            <div><button disabled>Cancel</button><button disabled>Save</button></div>
          </section>

          <section id="stretch-modal" role="dialog" aria-modal="true">
            <p>Full-width 50/50 split action buttons</p>
            <div class="slab">
              <button style="background:#fff;border:1px solid #ccc;">Cancel</button>
              <button style="background:#4753db;color:#fff;border:none;">Confirm</button>
            </div>
          </section>
        </body></html>`);

      const decoded9 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const ws9 = decoded9.workspace!;

      // inert, aria-hidden, and all-disabled drawers MUST NOT emit actionBars
      expect(ws9.actionBars.find((b) => b.containerId === '#inert-drawer')).toBeUndefined();
      expect(ws9.actionBars.find((b) => b.containerId === '#hidden-drawer')).toBeUndefined();
      expect(ws9.actionBars.find((b) => b.containerId === '#disabled-drawer')).toBeUndefined();

      // 50/50 full-width buttons -> footer-stretch (NOT footer-left!)
      const stretchBar = ws9.actionBars.find((b) => b.containerId === '#stretch-modal');
      expect(stretchBar?.physicalSlot).toBe('footer-stretch');
      expect(stretchBar?.logicalSlot).toBe('footer-stretch');

      // overflow:visible nav, 2-row 4+1 mixed form, 5+1 KPI, and 4+4+1 KPI -> ZERO craft advisories!
      const craft9 = analyzeAdvisories({ mode: 'craft', workspace: ws9 });
      expect(craft9?.state).toBe('measured');
      if (craft9?.state === 'measured' && craft9.mode === 'craft') {
        expect(craft9.items).toEqual([]);
      }
    } finally {
      await page.close();
    }
  });

  it('passes all Round 3 Chromium edge cases: inline lowercase <svg>, duplicate data-testid disambiguation, staircase linear walk, 1000-child grid, 16 hidden dialogs, fieldset disabled, deep inert, and 513-char id cap', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // 1. Round 3 Blocker #1: inline lowercase <svg> icons in 3 feature cards + S8 emoji + S9 flat type scale
      await page.setContent(`<!doctype html><html><body style="margin:0;font-size:16px;">
        <h1 style="font-size:24px;">🚀 Launch Faster</h1>
        <div style="display:flex;gap:16px;padding:16px;">
          <div style="width:260px;height:140px;border:1px solid #cbd5e1;border-radius:12px;padding:16px;">
            <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>
            <h3>✨ Speed</h3>
          </div>
          <div style="width:260px;height:140px;border:1px solid #cbd5e1;border-radius:12px;padding:16px;">
            <svg width="24" height="24" viewBox="0 0 24 24"><rect width="20" height="20"/></svg>
            <h3>🔥 Scale</h3>
          </div>
          <div style="width:260px;height:140px;border:1px solid #cbd5e1;border-radius:12px;padding:16px;">
            <svg width="24" height="24" viewBox="0 0 24 24"><path d="M2 2 L20 20"/></svg>
            <h3>🎯 Precision</h3>
          </div>
        </div>
      </body></html>`);
      const svgDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(svgDecoded.styles?.iconCardGroups).toHaveLength(1);
      expect(svgDecoded.styles?.iconCardGroups[0]?.cardCount).toBe(3);
      const svgAdv = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: svgDecoded.styles,
        workspace: svgDecoded.workspace,
      });
      expect(svgAdv?.state).toBe('measured');
      if (svgAdv?.state === 'measured' && svgAdv.mode === 'ai-slop') {
        expect(svgAdv.items).toHaveLength(1);
        expect(svgAdv.items[0]?.signals.map((s) => s.id)).toEqual(expect.arrayContaining(['S5', 'S8', 'S9']));
      }

      // 2. Round 3 Blocker #2: two sibling gradient divs BOTH with data-testid="card" get DISTINCT selectors;
      //    giving ONLY the first one a #6366f1 proof MUST NOT exempt the whole 4096-px frame or erase S1!
      await page.setContent(`<!doctype html><html><body style="margin:0;">
        <main>
          <div data-testid="card" style="width:200px;height:200px;background:linear-gradient(135deg,#6366f1,#8b5cf6);"></div>
          <div data-testid="card" style="width:200px;height:200px;background:linear-gradient(135deg,#6366f1,#8b5cf6);"></div>
        </main>
      </body></html>`);
      const dupDecoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const gradIds = dupDecoded.styles?.gradientSurfaceAtomIds ?? [];
      expect(gradIds).toHaveLength(2);
      expect(gradIds[0]).not.toBe(gradIds[1]);
      const indigoFrame = {
        width: 120,
        height: 120,
        data: (() => {
          const buf = new Uint8ClampedArray(120 * 120 * 4);
          for (let i = 0; i < 120 * 120; i++) {
            buf[i * 4] = 0x63;
            buf[i * 4 + 1] = 0x66;
            buf[i * 4 + 2] = 0xf1;
            buf[i * 4 + 3] = 255;
          }
          return buf;
        })(),
      };
      const dupColor = evaluateColorSignals(dupDecoded.styles!, indigoFrame, [
        {
          viewKey: 'v-dup',
          scopeId: 'doc:0',
          ruleId: 'brand-first-only',
          fact: 'brandColor',
          value: '#6366f1',
          atomIds: [gradIds[0]],
          state: 'passed',
        },
      ]);
      expect(dupColor.signals.some((s) => s.id === 'S1')).toBe(true);

      // 3. Round 3 Blocker #3a: staircase tree (N levels x N-1 siblings, maxNodes=N) stays O(N), NOT O(N^2)!
      const staircaseReads = await page.evaluate(
        ({ src }) => {
          const fn = (0, eval)(`(${src})`) as (arg: object) => unknown;
          const results: number[] = [];
          for (const N of [50, 100, 200]) {
            document.body.innerHTML = '';
            let cur: HTMLElement = document.body;
            for (let level = 0; level < N; level++) {
              const next = document.createElement('div');
              cur.appendChild(next);
              for (let s = 0; s < N - 2; s++) {
                cur.appendChild(document.createElement('span'));
              }
              cur = next;
            }
            let itemReads = 0;
            const origGetter = Object.getOwnPropertyDescriptor(HTMLCollection.prototype, 'length');
            const origChildren = Object.getOwnPropertyDescriptor(Element.prototype, 'children')!;
            Object.defineProperty(Element.prototype, 'children', {
              configurable: true,
              get() {
                const col = origChildren.get!.call(this) as HTMLCollection;
                return new Proxy(col, {
                  get(target, prop) {
                    if (typeof prop === 'string' && /^\d+$/.test(prop)) itemReads++;
                    const v = Reflect.get(target, prop, target);
                    return typeof v === 'function' ? v.bind(target) : v;
                  },
                });
              },
            });
            try {
              fn({ rootSelector: 'body', includeWorkspace: true, maxDomNodesVisited: Math.max(100, N) });
            } finally {
              Object.defineProperty(Element.prototype, 'children', origChildren);
              if (origGetter) Object.defineProperty(HTMLCollection.prototype, 'length', origGetter);
            }
            results.push(itemReads);
          }
          return results;
        },
        { src: extractorSource },
      );
      expect(staircaseReads[0]).toBeLessThanOrEqual(400);
      expect(staircaseReads[1]).toBeLessThanOrEqual(400);
      expect(staircaseReads[2]).toBeLessThanOrEqual(800);

      // 4. Round 3/4: count BOTH children & childNodes numeric accesses under unified walk
      //    on 500-span link, 1000-child grid, and 1000-<template> + <span>
      const measureTargetReads = async (html: string, targetId: string | null, opts: Record<string, unknown>) => {
        await page.setContent(html);
        return page.evaluate(({ src, id, callOpts }) => {
          const target = id ? document.getElementById(id)! : document.body;
          let childrenReads = 0;
          let childNodeReads = 0;
          const wrap = (proto: object, key: 'children' | 'childNodes', bump: () => void) => {
            const orig = Object.getOwnPropertyDescriptor(proto, key)!;
            Object.defineProperty(target, key, {
              configurable: true,
              get() {
                const col = orig.get!.call(this) as object;
                return new Proxy(col, {
                  get(t, p) {
                    if (typeof p === 'string' && /^\d+$/.test(p)) bump();
                    const v = Reflect.get(t, p, t);
                    return typeof v === 'function' ? v.bind(t) : v;
                  },
                });
              },
            });
          };
          wrap(Element.prototype, 'children', () => { childrenReads++; });
          wrap(Node.prototype, 'childNodes', () => { childNodeReads++; });
          const fn = (0, eval)(`(${src})`) as (arg: object) => unknown;
          return { payload: fn(callOpts), childrenReads, childNodeReads };
        }, { src: extractorSource, id: targetId, callOpts: opts });
      };

      const spans1200Text = Array.from({ length: 1200 }, (_, i) => `<span>item${i}</span>`).join('');
      const spanRes = await measureTargetReads(
        `<!doctype html><html><body style="margin:0;"><nav style="width:600px;display:flex;"><a href="#1">Home</a><a id="a500" href="#2" style="display:inline-block;width:80px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${spans1200Text}</a></nav></body></html>`,
        'a500',
        { rootSelector: 'body', includeWorkspace: true, includeStyles: true, maxDomNodesVisited: 100, returnJsonString: true },
      );
      const decoded500Link = decodeDomExtractResult(spanRes.payload);
      expect(spanRes.childrenReads + spanRes.childNodeReads).toBeLessThanOrEqual(750);
      expect(decoded500Link.styles?.truncated).toBe(true);
      expect(decoded500Link.workspace?.truncated).toBe(true);

      const gridItems1000 = Array.from({ length: 1000 }, (_, i) => `<div>${i}</div>`).join('');
      const g1000Res = await measureTargetReads(
        `<!doctype html><html><body style="margin:0;"><div id="g1000" style="display:grid;grid-template-columns:repeat(4,1fr);">${gridItems1000}</div></body></html>`,
        'g1000',
        { rootSelector: 'body', includeWorkspace: true, includeStyles: true, maxDomNodesVisited: 100, returnJsonString: true },
      );
      const decodedG1000 = decodeDomExtractResult(g1000Res.payload);
      expect(g1000Res.childrenReads + g1000Res.childNodeReads).toBeLessThanOrEqual(250);
      expect(decodedG1000.styles?.truncated).toBe(true);
      expect(decodedG1000.workspace?.truncated).toBe(true);

      const templatesHtml = `<!doctype html><html><body style="margin:0;">${'<template></template>'.repeat(1000)}<span>tail</span></body></html>`;
      for (const includeStyles of [false, true]) {
        const tplRes = await measureTargetReads(templatesHtml, null, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles,
          maxDomNodesVisited: 100,
          returnJsonString: true,
        });
        const decodedTpl = decodeDomExtractResult(tplRes.payload);
        expect(tplRes.childrenReads + tplRes.childNodeReads).toBeLessThanOrEqual(250);
        expect(decodedTpl.workspace?.truncated).toBe(true);
        if (includeStyles) expect(decodedTpl.styles?.truncated).toBe(true);
      }

      // 16 hidden dialogs before 1 visible drawer + fieldset-disabled drawer + 18-div-nested [inert] drawer + 513-char id!
      const hiddenDialogs16 = Array.from({ length: 16 }, (_, i) => `<dialog open hidden id="hd-${i}"></dialog>`).join('');
      const openWrap18 = '<div>'.repeat(18);
      const closeWrap18 = '</div>'.repeat(18);
      const longId513 = 'x'.repeat(513);
      await page.setContent(`<!doctype html><html><body style="margin:0;">
        ${hiddenDialogs16}
        <section id="visible-after-16" role="dialog" style="box-sizing:border-box;position:fixed;right:0;top:0;width:440px;height:900px;background:#fff;padding:24px;display:flex;flex-direction:column;justify-content:space-between;">
          <input value="Edit" />
          <div style="display:flex;justify-content:flex-end;gap:8px;"><button>Cancel</button><button type="submit" style="background:#4753db;color:#fff;">Save</button></div>
        </section>
        <section id="fieldset-disabled-drawer" role="dialog" style="position:fixed;right:0;top:0;width:440px;height:900px;background:#fff;padding:24px;">
          <input value="Edit" />
          <fieldset disabled><button>Cancel</button><button type="submit">Save</button></fieldset>
        </section>
        <div inert>${openWrap18}
          <section id="deep-inert-drawer" role="dialog" style="position:fixed;right:0;top:0;width:440px;height:900px;background:#fff;padding:24px;">
            <input value="Edit" />
            <div><button>Cancel</button><button type="submit">Save</button></div>
          </section>
        ${closeWrap18}</div>
        <div id="${longId513}" style="width:120px;height:80px;background:linear-gradient(135deg,#6366f1,#8b5cf6);"></div>
      </body></html>`);

      const combinedRaw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        rootSelector: 'body',
        includeWorkspace: true,
        includeStyles: true,
        returnJsonString: true as const,
      });
      const combinedDecoded = decodeDomExtractResult(combinedRaw);
      expect(combinedDecoded.workspace?.actionBars.some((b) => b.containerId === '#visible-after-16')).toBe(true);
      expect(combinedDecoded.workspace?.actionBars.some((b) => b.containerId === '#fieldset-disabled-drawer')).toBe(false);
      expect(combinedDecoded.workspace?.actionBars.some((b) => b.containerId === '#deep-inert-drawer')).toBe(false);
      expect(combinedDecoded.styles?.gradientSurfaceAtomIds.every((id) => id.length <= 512)).toBe(true);
      expect(combinedDecoded.styles?.truncated).toBe(true);
    } finally {
      await page.close();
    }
  });
});
