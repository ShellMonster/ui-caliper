import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';

describe('v0.9.2 PR 2 — Codex Review Adversarial Boundary Regressions (Chromium)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('[Review #1] frame scope.id redacts URL-like name, keeps srcdoc secret-invariant, and keeps about:blank & >32-char IDs order-independent', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // ① name with secret query/fragment -> zero plaintext leak, same hash for ONE vs TWO
      const extractNameScopeId = async (nameVal: string) => {
        await page.setContent(`<!doctype html><body style="margin:0">
          <iframe name="${nameVal}" width="200" height="80" srcdoc="<!doctype html><body><button>Ok</button></body>"></iframe>
        </body>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        });
        const dec = decodeDomExtractResult(raw);
        return dec.scopes?.find((s) => s.kind === 'frame')?.id ?? '';
      };
      const n1 = await extractNameScopeId('/reports?token=ONE#PRIVATE');
      const n2 = await extractNameScopeId('/reports?token=TWO#OTHER');
      expect(n1).toMatch(/^doc:0\/frame:name-h-[0-9a-f]{16}$/);
      expect(n1).not.toContain('ONE');
      expect(n1).not.toContain('PRIVATE');
      expect(n1).not.toContain('token');
      expect(n1).toBe(n2);

      // ② srcdoc with link query token ONE vs TWO -> identical structural hash
      const extractSrcdocScopeId = async (tok: string) => {
        await page.setContent(`<!doctype html><body style="margin:0">
          <iframe width="200" height="80" srcdoc='<!doctype html><body><a href="/auth?token=${tok}">Sign in</a></body>'></iframe>
        </body>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        });
        return decodeDomExtractResult(raw).scopes?.find((s) => s.kind === 'frame')?.id ?? '';
      };
      const sd1 = await extractSrcdocScopeId('ONE');
      const sd2 = await extractSrcdocScopeId('TWO');
      expect(sd1).toMatch(/^doc:0\/frame:srcdoc-[0-9a-f]{16}$/);
      expect(sd1).toBe(sd2);

      // ③ Two about:blank frames distinguished only by title A/B: swapping DOM order preserves each scope.id
      const extractBlankOrder = async (firstTitle: string, secondTitle: string) => {
        await page.setContent(`<!doctype html><body style="margin:0">
          <iframe width="200" height="80"></iframe>
          <iframe width="200" height="80"></iframe>
        </body>`);
        await page.evaluate(
          ([t1, t2]) => {
            const iframes = Array.from(document.querySelectorAll('iframe'));
            iframes[0].contentDocument!.title = t1;
            iframes[0].contentDocument!.body.innerHTML = `<button>${t1}</button>`;
            iframes[1].contentDocument!.title = t2;
            iframes[1].contentDocument!.body.innerHTML = `<button>${t2}</button>`;
          },
          [firstTitle, secondTitle],
        );
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        });
        const dec = decodeDomExtractResult(raw);
        const byLabel = new Map<string, string>();
        for (const w of dec.witnesses ?? []) {
          if (w.kind === 'action' && w.subject.label) {
            byLabel.set(w.subject.label, w.subject.scope);
          }
        }
        return byLabel;
      };
      const blankAB = await extractBlankOrder('FrameA', 'FrameB');
      const blankBA = await extractBlankOrder('FrameB', 'FrameA');
      expect(blankAB.get('FrameA')).toBe(blankBA.get('FrameA'));
      expect(blankAB.get('FrameB')).toBe(blankBA.get('FrameB'));
      expect(blankAB.get('FrameA')).not.toBe(blankAB.get('FrameB'));

      // ④ Two >32-char IDs sharing 32-char prefix: full 64-bit hash -> zero collision & order-independent
      const idA = `${'a'.repeat(32)}A`;
      const idB = `${'a'.repeat(32)}B`;
      const extractLongIds = async (first: string, second: string) => {
        await page.setContent(`<!doctype html><body style="margin:0">
          <iframe id="${first}" width="200" height="80" srcdoc="<!doctype html><body><button>${first.slice(-1)}</button></body>"></iframe>
          <iframe id="${second}" width="200" height="80" srcdoc="<!doctype html><body><button>${second.slice(-1)}</button></body>"></iframe>
        </body>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        });
        const dec = decodeDomExtractResult(raw);
        const byLabel = new Map<string, string>();
        for (const w of dec.witnesses ?? []) {
          if (w.kind === 'action' && w.subject.label) {
            byLabel.set(w.subject.label, w.subject.scope);
          }
        }
        return byLabel;
      };
      const longAB = await extractLongIds(idA, idB);
      const longBA = await extractLongIds(idB, idA);
      expect(longAB.get('A')).toMatch(/^doc:0\/frame:id-h-[0-9a-f]{16}$/);
      expect(longAB.get('B')).toMatch(/^doc:0\/frame:id-h-[0-9a-f]{16}$/);
      expect(longAB.get('A')).toBe(longBA.get('A'));
      expect(longAB.get('B')).toBe(longBA.get('B'));
      expect(longAB.get('A')).not.toBe(longAB.get('B'));
    } finally {
      await page.close();
    }
  }, 15_000);

  it('[Review #2] 300 buttons covered by fullscreen inset:0 white curtain are ALL culled with O(1) rays while higher-z button survives', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .grid { display: grid; grid-template-columns: repeat(20, 60px); grid-auto-rows: 42px; }
        .btn { width: 52px; height: 32px; background: #eee; border: 1px solid #333; }
        #curtain { position: absolute; inset: 0; background: #ffffff; z-index: 10; }
      </style>
      <div class="grid" id="g"></div>
      <div id="curtain"></div>
      <script>
        const g = document.getElementById('g');
        for (let i = 0; i < 300; i++) {
          const b = document.createElement('button');
          b.className = 'btn';
          b.textContent = 'B' + i;
          g.appendChild(b);
        }
      </script>`);

      const { raw, rays } = await page.evaluate(
        (fnSrc) => {
          const orig = document.elementsFromPoint.bind(document);
          let count = 0;
          document.elementsFromPoint = ((x: number, y: number) => {
            count++;
            return orig(x, y);
          }) as typeof document.elementsFromPoint;
          const fn = new Function(`return (${fnSrc})`)() as typeof extractVisualAtomsInBrowser;
          const res = fn({ returnJsonString: true });
          document.elementsFromPoint = orig;
          return { raw: res, rays: count };
        },
        extractVisualAtomsInBrowser.toString(),
      );
      const dec = decodeDomExtractResult(raw);
      const buttons = dec.atoms.filter((a) => a.subKind === 'button');
      expect(buttons).toHaveLength(0);
      // 3 verification rays for button #0 + 0 rays for buttons #1..#299 (plus at most a few mask rays)
      expect(rays).toBeLessThan(30);

      // Control check: a button with z-index:20 above the z-index:10 curtain MUST survive!
      await page.evaluate(() => {
        const topBtn = document.createElement('button');
        topBtn.id = 'above-curtain';
        topBtn.textContent = 'Above';
        topBtn.style.cssText = 'position:absolute;left:40px;top:40px;width:90px;height:36px;z-index:20;';
        document.body.appendChild(topBtn);
      });
      const dec2 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(dec2.atoms.filter((a) => a.subKind === 'button').map((a) => a.selector)).toEqual([
        '#above-curtain',
      ]);
    } finally {
      await page.close();
    }
  });

  it('[Review #3] 2,000 buttons in a single 4px row band stay strictly sub-quadratic in buildFlushTabSet', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; position: relative; width: 6190px; height: 720px; }
        button { position: absolute; width: 24px; border: 1px solid #333; border-radius: 0; background: #fff; padding: 0; font-size: 8px; }
      </style><div id="host"></div>
      <script>
        const host = document.getElementById('host');
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 2000; i++) {
          const j = Math.floor(i / 2);
          const b = document.createElement('button');
          b.style.left = (60 * (j % 100) + 24 * (i % 2)) + 'px';
          b.style.top = (0.5 * (j % 8)) + 'px';
          b.style.height = (24 + 0.5 * Math.floor(j / 8)) + 'px';
          b.textContent = String(i % 10);
          frag.appendChild(b);
        }
        host.appendChild(frag);
      </script>`);

      const { absCalls, elapsedMs, atomsCount } = await page.evaluate(
        (fnSrc) => {
          const origAbs = Math.abs;
          let count = 0;
          Math.abs = ((x: number) => {
            count++;
            return origAbs(x);
          }) as typeof Math.abs;
          const fn = new Function(`return (${fnSrc})`)() as typeof extractVisualAtomsInBrowser;
          const t0 = performance.now();
          const res = fn({
            maxAtoms: 2500,
            maxDomNodesVisited: 10000,
            viewportOnly: false,
            returnJsonString: false,
          });
          const dt = performance.now() - t0;
          Math.abs = origAbs;
          return { absCalls: count, elapsedMs: dt, atomsCount: res.atoms.length };
        },
        extractVisualAtomsInBrowser.toString(),
      );

      expect(atomsCount).toBe(2000);
      // Previously 3,667,000 Math.abs calls (O(N^2)); now strictly linear/sub-quadratic (< 250,000)
      expect(absCalls).toBeLessThan(250_000);
      expect(elapsedMs).toBeLessThan(2500);
    } finally {
      await page.close();
    }
  }, 15_000);

  it('[Review #4] deferredFixed rescues fixed button past 1,023 filler nodes AND strictly accounts & bounds 20,000 filler nodes', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      // ① 1,023 <i> + fixed button inside 0x0 overflow:hidden under default budget -> button MUST be found!
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .z { width: 0; height: 0; overflow: hidden; }
        #fix-btn { position: fixed; left: 40px; top: 40px; width: 100px; height: 36px; }
      </style><div class="z" id="z"></div>
      <script>(() => {
        const z = document.getElementById('z');
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 1023; i++) frag.appendChild(document.createElement('i'));
        const btn = document.createElement('button');
        btn.id = 'fix-btn';
        btn.textContent = 'Rescued';
        frag.appendChild(btn);
        z.appendChild(frag);
      })();</script>`);

      const dec1 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeWebTargets: true,
          returnJsonString: true as const,
        }),
      );
      expect(dec1.atoms.some((a) => a.selector === '#fix-btn')).toBe(true);
      expect(dec1.webTargets?.some((t) => t.selector === '#fix-btn')).toBe(true);
      expect(dec1.stats.stopReason).toBe('complete');

      // ② 20,000 <i> inside 0x0 overflow:hidden with maxDomNodesVisited=500 -> stops at budget, accurate domNodesVisited
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .z { width: 0; height: 0; overflow: hidden; }
      </style><div class="z" id="z"></div>
      <script>(() => {
        const z = document.getElementById('z');
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 20000; i++) frag.appendChild(document.createElement('i'));
        const btn = document.createElement('button');
        btn.style.cssText = 'position:fixed;left:40px;top:40px;width:100px;height:36px;';
        btn.textContent = 'TooDeep';
        frag.appendChild(btn);
        z.appendChild(frag);
      })();</script>`);

      const { raw: raw2, walkerSteps } = await page.evaluate(
        (fnSrc) => {
          const origCreate = document.createTreeWalker.bind(document);
          let steps = 0;
          document.createTreeWalker = ((root: Node, whatToShow?: number, filter?: NodeFilter | null) => {
            const wrappedFilter =
              filter && typeof filter === 'object' && typeof filter.acceptNode === 'function'
                ? {
                    acceptNode(node: Node) {
                      steps++;
                      return filter.acceptNode(node);
                    },
                  }
                : filter;
            return origCreate(root, whatToShow, wrappedFilter);
          }) as typeof document.createTreeWalker;
          const fn = new Function(`return (${fnSrc})`)() as typeof extractVisualAtomsInBrowser;
          const res = fn({ maxDomNodesVisited: 500, returnJsonString: true });
          document.createTreeWalker = origCreate;
          return { raw: res, walkerSteps: steps };
        },
        extractVisualAtomsInBrowser.toString(),
      );
      const dec2 = decodeDomExtractResult(raw2);
      expect(dec2.stats.stopReason).toBe('max-dom-nodes');
      expect(dec2.stats.budgetReached).toBe(true);
      expect(dec2.stats.domNodesVisited).toBeGreaterThanOrEqual(500);
      // Never walked all 20,000 <i> nodes!
      expect(walkerSteps).toBeLessThan(1200);
    } finally {
      await page.close();
    }
  });

  it('[Review #5] CSS Transforms L2 (translate/scale) establishes fixed CB while container-type:inline-size does NOT (buttons & iframes)', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .clip-translate { position: absolute; left: 20px; top: 20px; width: 60px; height: 50px; overflow: hidden; translate: 0px; }
        .clip-scale { position: absolute; left: 20px; top: 100px; width: 60px; height: 50px; overflow: hidden; scale: 1; }
        .no-cb-container { position: absolute; left: 20px; top: 180px; width: 60px; height: 50px; overflow: hidden; container-type: inline-size; }
        .fx-btn { position: fixed; left: 200px; width: 100px; height: 32px; }
        .fx-iframe { position: fixed; left: 360px; width: 140px; height: 50px; border: 0; }
      </style>
      <div class="clip-translate">
        <button id="btn-tr" class="fx-btn" style="top:20px;">Tr</button>
        <iframe id="ifr-tr" class="fx-iframe" style="top:20px;" srcdoc='<!doctype html><body style="margin:0"><button id="a-tr">TrAct</button></body>'></iframe>
      </div>
      <div class="clip-scale">
        <button id="btn-sc" class="fx-btn" style="top:100px;">Sc</button>
        <iframe id="ifr-sc" class="fx-iframe" style="top:100px;" srcdoc='<!doctype html><body style="margin:0"><button id="a-sc">ScAct</button></body>'></iframe>
      </div>
      <div class="no-cb-container">
        <button id="btn-ct" class="fx-btn" style="top:180px;">Ct</button>
        <iframe id="ifr-ct" class="fx-iframe" style="top:180px;" srcdoc='<!doctype html><body style="margin:0"><button id="a-ct">CtAct</button></body>'></iframe>
      </div>`);

      await page.frameLocator('#ifr-ct').locator('#a-ct').waitFor({ state: 'visible' });

      const dec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        }),
      );
      const actions = (dec.witnesses ?? []).filter((w) => w.kind === 'action');
      const skips = dec.coverage?.frameSkips ?? [];

      // translate: 0px & scale: 1 establish fixed CB -> button & iframe clipped out
      expect(dec.atoms.some((a) => a.selector === '#btn-tr')).toBe(false);
      expect(dec.atoms.some((a) => a.selector === '#btn-sc')).toBe(false);
      expect(actions.some((a) => a.subject.selector === '#a-tr')).toBe(false);
      expect(actions.some((a) => a.subject.selector === '#a-sc')).toBe(false);
      expect(skips.some((s) => s.selector === '#ifr-tr' && s.reason === 'hidden')).toBe(true);
      expect(skips.some((s) => s.selector === '#ifr-sc' && s.reason === 'hidden')).toBe(true);

      // container-type: inline-size does NOT establish fixed CB -> button & iframe remain visible
      expect(dec.atoms.some((a) => a.selector === '#btn-ct')).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#a-ct')).toBe(true);
      expect(skips.some((s) => s.selector === '#ifr-ct')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('[Review #6] pointer-events:none heading stacking comparison handles z-index:auto header AND transform-trapped parent stacking context', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // ① fixed header (z-index: auto) vs pointer-events:none fixed h2 (z-index: 10) -> h2 is ABOVE header (0 occlusion)
      await page.setContent(`<!doctype html><style>body{margin:0}</style>
        <header id="hdr-auto" style="position:fixed;top:0;left:0;width:1280px;height:64px;background:#222;"></header>
        <h2 id="h2-above" style="position:fixed;left:40px;top:16px;z-index:10;pointer-events:none;color:#fff;margin:0;">AboveAuto</h2>`);
      const dec1 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(
        dec1.pageMeta?.occludedControls?.some((o) => o.occludedSelector === '#h2-above') ?? false,
      ).toBe(false);

      // ② fixed header (z-index: 2) vs <main style="transform:translateX(0)"><h2 z-index:10 pointer-events:none> -> h2 trapped in main (z=0 < 2), MUST flag occluded!
      await page.setContent(`<!doctype html><style>body{margin:0}</style>
        <header id="hdr-z2" style="position:fixed;top:0;left:0;width:1280px;height:64px;background:#222;z-index:2;"></header>
        <main style="transform:translateX(0);width:1280px;height:400px;">
          <h2 id="h2-trapped" style="position:fixed;left:40px;top:16px;z-index:10;pointer-events:none;color:#111;margin:0;">Trapped</h2>
        </main>`);
      const dec2 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(
        dec2.pageMeta?.occludedControls?.some(
          (o) => o.occludedSelector === '#h2-trapped' && o.occluderSelector === '#hdr-z2',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('[Review #8] 360px data-segmented-control=true with two plain Edit/Delete buttons stays two independent buttons', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .pair { display: flex; width: 360px; height: 36px; border: 1px solid #999; margin: 20px; }
        .pair button { width: 180px; height: 34px; border: 1px solid #666; background: #fff; }
      </style>
      <div class="pair" data-segmented-control="true">
        <button id="btn-edit">Edit</button>
        <button id="btn-delete">Delete</button>
      </div>`);

      const dec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(dec.atoms.some((a) => a.subKind === 'segmented')).toBe(false);
      expect(dec.atoms.some((a) => a.selector === '#btn-edit' && a.subKind === 'button')).toBe(true);
      expect(dec.atoms.some((a) => a.selector === '#btn-delete' && a.subKind === 'button')).toBe(true);
    } finally {
      await page.close();
    }
  });
});
