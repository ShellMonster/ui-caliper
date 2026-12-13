import { describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS, type ScanTargetOptions } from '../src/adapters/web/browser.js';

async function scan(html: string, options: Partial<ScanTargetOptions> = {}) {
  const { results } = await scanUrls({
    urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(
      '<!doctype html><style>body,ul{margin:0;padding:0}button,a{font:16px Arial;height:40px}</style>' + html,
    )],
    viewports: [VIEWPORT_PRESETS['14inch']],
    exploreLayers: true,
    captureScreenshots: 'never',
    checkPillOptical: false,
    ...options,
  });
  expect(results.map((r) => r.error).filter(Boolean)).toEqual([]);
  return results;
}

function overflows(results: Awaited<ReturnType<typeof scan>>) {
  return results.flatMap((r) => r.analysis.findings
    .filter((f) => f.rule === 'popover-viewport-overflow')
    .map((f) => f.deltaPx));
}

describe('initial web layer discovery', () => {
  const documentMenu = `
    <main style="padding-top:1200px;height:2000px">
      <div style="width:320px;background:white;box-shadow:0 1px 4px #aaa">
        <ul role="menu" style="position:relative"><li role="menuitem"><button id="demo">Copy</button></li></ul>
      </div>
    </main>`;

  it('does not spend the initial layer budget on an offscreen example or collapsed navigation', async () => {
    const results = await scan(documentMenu + `
      <aside style="position:fixed;top:0;width:250px;transform:translateX(-250px)">
        <nav><ul role="menu"><li><a href="#">Home</a></li></ul></nav>
      </aside>
      <div role="dialog" aria-label="Notice" style="position:fixed;top:12px;left:24px">
        <button>OK</button>
      </div>`, { maxLayersPerPage: 1 });
    expect(overflows(results)).toEqual([]);
    expect(results.map((r) => r.layer?.kind)).toEqual(['base', 'dialog']);
  });

  it('keeps scrolled inline controls in base and measures the actual portal in viewport coordinates', async () => {
    const results = await scan(documentMenu + `
      <div style="position:absolute;left:100px;top:1830px;width:200px">
        <ul role="menu" aria-label="Actions" style="height:110px">
          <li role="menuitem" id="action" style="height:36px">Edit</li>
        </ul>
      </div>`, { beforeScan: async (page) => { await page.evaluate(() => scrollTo(0, 1000)); } });
    expect(results.map((r) => r.layer?.label)).toEqual(['主页面', 'Actions']);
    expect(results[0].analysis.decisions.map((d) => d.selector)).toContain('#demo');
    expect(results[0].analysis.decisions.map((d) => d.selector)).not.toContain('#action');
    expect(results[1].analysis.decisions.map((d) => d.selector)).toContain('#action');
    expect(results[1].layer?.anchor?.surfaceRect).toMatchObject({ top: 830, bottom: 940 });
    expect(overflows(results)).toEqual([40]);
  });

  it('checks visible selected navigation links in base and ignores the translated mobile sidebar', async () => {
    const results = await scan(`
      <style>
        aside {position:fixed;inset:0 auto 0 0;width:250px;background:#343a40}
        nav {margin:100px 8px} a {display:block;color:white;background:#007bff;border-radius:4px;
          text-align:center;line-height:40px;text-decoration:none}
        @media (max-width:600px) {aside {transform:translateX(-250px)}}
      </style>
      <aside><nav><ul role="menu"><li><a id="selected" aria-current="page" href="#">Dashboard</a></li></ul></nav></aside>`, {
      viewports: [VIEWPORT_PRESETS['14inch'], VIEWPORT_PRESETS['iphone-15']],
      checkPillOptical: true,
    });
    expect(overflows(results)).toEqual([]);
    expect(results.map((r) => r.layer?.kind)).toEqual(['base', 'base']);
    expect(results[0].analysis.findings).toContainEqual(expect.objectContaining({
      rule: 'low-contrast-text', subject: expect.objectContaining({ selector: '#selected' }),
    }));
    expect(results[1].analysis.decisions.map((d) => d.selector)).not.toContain('#selected');
  });

  it('rejects fully clipped and translated surfaces but reports a partially visible drawer', async () => {
    const results = await scan(`
      <div style="overflow:hidden;width:400px;height:100px">
        <div role="menu" style="position:relative;top:150px;width:120px;height:40px" data-state="open"></div>
      </div>
      <div role="dialog" style="position:fixed;left:-300px;top:0;width:250px;height:400px"></div>
      <div data-drawer-stack-layer="true" style="position:fixed;top:0;left:-12px;width:240px;height:400px"></div>`);
    expect(results.map((r) => r.layer?.kind)).toEqual(['base', 'drawer']);
    expect(overflows(results)).toEqual([12]);
  });

  it('keeps an expanded menu and remeasures other initial surfaces after nested exploration', async () => {
    const results = await scan(`
      <button disabled aria-controls="commands" aria-expanded="true">Commands</button>
      <div id="commands" role="menu" aria-label="Commands">
        <button aria-haspopup="menu" aria-controls="more" onclick="showMore()">More</button>
      </div>
      <div id="more" hidden role="menu" style="position:fixed;left:200px;top:50px;width:160px;height:60px"></div>
      <div id="moving" role="listbox" aria-label="Colors" style="position:fixed;left:500px;top:100px;width:120px;height:100px"></div>
      <div id="closing" role="menu" aria-label="Dismissed" style="position:fixed;left:800px;top:100px;width:120px;height:100px"></div>
      <script>
        function showMore() {
          document.getElementById('more').hidden = false;
          document.getElementById('moving').style.top = '830px';
          document.getElementById('closing').style.left = '-200px';
        }
        onkeydown = e => { if (e.key === 'Escape') document.getElementById('more').hidden = true };
      </script>`);
    expect(results.map((r) => r.layer?.label)).toEqual(['主页面', 'Commands', 'More', 'Colors']);
    expect(overflows(results)).toEqual([30]);
  });

  it('retains fully offscreen overflow after an explicit interaction', async () => {
    const results = await scan(`
      <button id="open" onclick="document.querySelector('#panel').hidden=false">Show</button>
      <div id="panel" role="menu" hidden style="position:fixed;top:920px;left:100px;width:180px;height:100px"></div>
      <script>onkeydown = e => { if (e.key === 'Escape') document.querySelector('#panel').hidden=true }</script>`, {
      layerInteractions: [{ triggerSelector: '#open', surfaceSelector: '#panel', kind: 'menu', label: 'Commands' }],
    });
    expect(results[1].layer?.anchor?.triggerSelector).toBe('#open');
    expect(overflows(results)).toEqual([120]);
  });
});
