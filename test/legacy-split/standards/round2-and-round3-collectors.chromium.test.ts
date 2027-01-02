import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { evaluateColorSignals } from '../../../src/core/advisories/color.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';

const extractorSource = Function.prototype.toString.call(extractVisualAtomsInBrowser);

describe('Standards Browser Collectors — Round 2 & Round 3 Chromium Edge Cases', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('passes all Round 2 Chromium edge cases: 500-span style budget, linear 400-sibling selectors, 257-pair form cap, inert/disabled/50-50 drawers, overflow:visible nav, 4+1-only KPI, and 2-row mixed form', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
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
      expect(decodedSpan.workspace).toBeDefined();
      expect(decodedSpan.workspace!.truncated).toBe(true);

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
      expect(sibReads.childrenGets).toBeLessThan(2000);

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
      expect(decoded257.workspace).toBeDefined();
      expect(decoded257.workspace!.formLabelGroups).toHaveLength(1);
      expect(decoded257.workspace!.formLabelGroups[0]!.pairCount).toBe(256);
      expect(decoded257.workspace!.truncated).toBe(true);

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
            <input value="Editable" /><div><button>Cancel</button><button type="submit">Save</button></div>
          </section>
          <section id="hidden-drawer" class="drawer" role="dialog" aria-modal="true" aria-hidden="true">
            <input value="Editable" /><div><button>Cancel</button><button type="submit">Save</button></div>
          </section>
          <section id="disabled-drawer" class="drawer" role="dialog" aria-modal="true">
            <input value="Editable" /><div><button disabled>Cancel</button><button disabled>Save</button></div>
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
      expect(decoded9.workspace).toBeDefined();
      const ws9 = decoded9.workspace!;

      expect(ws9.actionBars.find((b) => b.containerId === '#inert-drawer')).toBeUndefined();
      expect(ws9.actionBars.find((b) => b.containerId === '#hidden-drawer')).toBeUndefined();
      expect(ws9.actionBars.find((b) => b.containerId === '#disabled-drawer')).toBeUndefined();

      const stretchBar = ws9.actionBars.find((b) => b.containerId === '#stretch-modal');
      expect(stretchBar).toBeDefined();
      expect(stretchBar!.physicalSlot).toBe('footer-stretch');
      expect(stretchBar!.logicalSlot).toBe('footer-stretch');

      const craft9 = analyzeAdvisories({ mode: 'craft', workspace: ws9 });
      expect(craft9).toBeDefined();
      expect(craft9!.state).toBe('measured');
      if (craft9!.state !== 'measured' || craft9!.mode !== 'craft') {
        throw new Error('expected measured round 2 craft advisory');
      }
      expect(craft9!.items).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('passes all Round 3 Chromium edge cases: inline lowercase <svg>, duplicate data-testid disambiguation, staircase linear walk, 1000-child grid, 16 hidden dialogs, fieldset disabled, deep inert, and 513-char id cap', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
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
      expect(svgDecoded.styles).toBeDefined();
      expect(svgDecoded.styles!.iconCardGroups).toHaveLength(1);
      expect(svgDecoded.styles!.iconCardGroups[0]!.cardCount).toBe(3);
      const svgAdv = analyzeAdvisories({
        mode: 'ai-slop',
        surface: 'marketing-landing',
        styles: svgDecoded.styles,
        workspace: svgDecoded.workspace,
      });
      expect(svgAdv).toBeDefined();
      expect(svgAdv!.state).toBe('measured');
      if (svgAdv!.state !== 'measured' || svgAdv!.mode !== 'ai-slop') {
        throw new Error('expected measured round 3 ai-slop advisory');
      }
      expect(svgAdv!.items).toHaveLength(1);
      expect(svgAdv!.items[0]!.signals.map((s) => s.id)).toEqual(expect.arrayContaining(['S5', 'S8', 'S9']));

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
      expect(dupDecoded.styles).toBeDefined();
      const gradIds = dupDecoded.styles!.gradientSurfaceAtomIds;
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
      expect(decoded500Link.styles).toBeDefined();
      expect(decoded500Link.styles!.truncated).toBe(true);
      expect(decoded500Link.workspace).toBeDefined();
      expect(decoded500Link.workspace!.truncated).toBe(true);

      const gridItems1000 = Array.from({ length: 1000 }, (_, i) => `<div>${i}</div>`).join('');
      const g1000Res = await measureTargetReads(
        `<!doctype html><html><body style="margin:0;"><div id="g1000" style="display:grid;grid-template-columns:repeat(4,1fr);">${gridItems1000}</div></body></html>`,
        'g1000',
        { rootSelector: 'body', includeWorkspace: true, includeStyles: true, maxDomNodesVisited: 100, returnJsonString: true },
      );
      const decodedG1000 = decodeDomExtractResult(g1000Res.payload);
      expect(g1000Res.childrenReads + g1000Res.childNodeReads).toBeLessThanOrEqual(250);
      expect(decodedG1000.styles).toBeDefined();
      expect(decodedG1000.styles!.truncated).toBe(true);
      expect(decodedG1000.workspace).toBeDefined();
      expect(decodedG1000.workspace!.truncated).toBe(true);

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
        expect(decodedTpl.workspace).toBeDefined();
        expect(decodedTpl.workspace!.truncated).toBe(true);
        if (includeStyles) {
          expect(decodedTpl.styles).toBeDefined();
          expect(decodedTpl.styles!.truncated).toBe(true);
        } else {
          expect(decodedTpl.styles).toBeUndefined();
        }
      }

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
      expect(combinedDecoded.workspace).toBeDefined();
      expect(combinedDecoded.workspace!.actionBars.some((b) => b.containerId === '#visible-after-16')).toBe(true);
      expect(combinedDecoded.workspace!.actionBars.some((b) => b.containerId === '#fieldset-disabled-drawer')).toBe(false);
      expect(combinedDecoded.workspace!.actionBars.some((b) => b.containerId === '#deep-inert-drawer')).toBe(false);
      expect(combinedDecoded.styles).toBeDefined();
      expect(combinedDecoded.styles!.gradientSurfaceAtomIds.every((id) => id.length <= 512)).toBe(true);
      expect(combinedDecoded.styles!.truncated).toBe(true);
    } finally {
      await page.close();
    }
  });
});
