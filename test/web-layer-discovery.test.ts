import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS, type ScanTargetOptions } from '../src/adapters/web/browser.js';

async function scan(html: string, options: Partial<ScanTargetOptions> = {}) {
  const { results } = await scanUrls({
    waitForReady: page => page.waitForLoadState('load'),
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

// Recovery cases own their browser, event log and temporary directory.
describe('web layer recovery', () => {
  const stubborn = `
    <button id="open" style="margin-left:200px" aria-haspopup="menu" aria-controls="panel"
      onclick="panel.hidden=false;console.log('open')">Options</button>
    <button aria-haspopup="menu" aria-controls="nextPanel"
      onclick="console.log('restored='+panel.hidden);nextPanel.hidden=!nextPanel.hidden">Sort</button>
    <div id="panel" hidden role="menu" style="width:180px;height:100px">Menu</div>
    <div id="nextPanel" hidden role="menu" style="width:180px;height:100px">Sort by</div>
    <script>
      document.addEventListener('pointerdown', e => {
        if (!e.target.matches('button[aria-haspopup=menu]')) console.log('unexpected pointer');
      }, true);
    </script>`;

  it.concurrent.each([
    '<button onclick="console.log(1)">Delete</button>',
    '<a href="#" onclick="console.log(1)"><span>Delete</span></a>',
    '<iframe srcdoc="<body style=margin:0 onclick=console.log(1)>Delete"></iframe>',
    '<div onclick="console.log(1)"></div>',
    '',
  ])('reloads without clicking through a stubborn menu over %s', async corner => {
    const events: string[] = [];
    let loads = 0;
    const results = await scan(`
      <style>.corner > * {position:fixed;inset:0 auto auto 0;width:120px;height:60px;padding:0;border:0}
        .corner span {display:block;height:100%}</style>
      <div class="corner">${corner}</div>${stubborn}`, {
      beforeScan: async page => {
        if (++loads === 1) page.on('console', message => events.push(message.text()));
      },
    });
    expect(loads).toBe(2);
    expect(events).toEqual(['open', 'open', 'restored=true', 'restored=true']);
    expect(results.map(r => r.layer?.label)).toEqual(['主页面', 'Options', 'Sort']);
  });

  it('stops exploration if the reloaded page still has the menu open', async () => {
    const events: string[] = [];
    let loads = 0;
    const { results } = await scanUrls({
      waitForReady: page => page.waitForLoadState('load'),
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(stubborn)],
      viewports: [VIEWPORT_PRESETS['14inch']],
      exploreLayers: true, captureScreenshots: 'never', checkPillOptical: false,
      beforeScan: async page => {
        if (++loads === 1) page.on('console', message => events.push(message.text()));
        else await page.locator('#panel').evaluate(el => el.removeAttribute('hidden'));
      },
    });
    expect(results.at(-1)?.error).toContain('Layer recovery failed');
    expect(events).toEqual(['open', 'open']);
  });

  it.concurrent.each(['503', 'abort', 'replaced'])('stops on an unsuccessful or mismatched reload (%s)', async failure => {
    const url = 'http://recovery.invalid/index.html';
    const events: string[] = [];
    let loads = 0;
    let hooks = 0;
    const { results } = await scanUrls({
      waitForReady: page => page.waitForLoadState('load'),
      urls: ['data:text/html,<p>offline</p>', url],
      sharedSession: true, // The first page installs the route handler for the second URL.
      viewports: [VIEWPORT_PRESETS['14inch']],
      exploreLayers: true, captureScreenshots: 'never', checkPillOptical: false,
      beforeScan: async (page, current) => {
        if (current === url) { hooks++; return; }
        await page.context().setOffline(true);
        page.on('console', msg => { if (msg.type() === 'log') events.push(msg.text()); });
        await page.route('**/*', route => {
          if (route.request().url() !== url) return route.abort();
          if (++loads === 1) return route.fulfill({ contentType: 'text/html', body: stubborn });
          if (failure === 'abort') return route.abort('failed');
          return route.fulfill({
            status: failure === '503' ? 503 : 200, contentType: 'text/html',
            body: '<button aria-haspopup="menu" onclick="console.log(1)">Help</button>',
          });
        });
      },
    });
    expect(loads).toBe(2);
    expect(hooks).toBe(failure === 'replaced' ? 2 : 1);
    expect(events).toEqual(['open', 'open']);
    expect(results.at(-1)?.error).toContain('Layer recovery failed');
    const reason = failure === '503' ? 'HTTP 503' : failure === 'abort' ? 'net::ERR_FAILED' : 'controls';
    expect(results.at(-1)?.error).toContain(reason);
  });

  const tabs = (first = 'Summary', second = 'Details') => `
    <section role="tablist"><button role="tab" aria-selected="true">${first}</button>
      <button role="tab" aria-selected="false">${second}</button></section>`;

  it.concurrent.each([
    ['anonymous tab', tabs(), () => {
      document.querySelectorAll('[role=tab]').forEach((el, i) => el.setAttribute('aria-selected', String(i === 1)));
    }],
    ['tab text at the same position', tabs(), () => {
      document.querySelector('[role=tab]')!.textContent = 'Details';
    }],
    ['same name at another position', tabs('Summary', 'Summary'), () => {
      document.querySelectorAll('[role=tab]').forEach((el, i) => el.setAttribute('aria-selected', String(i === 1)));
    }],
    ['same name in another group', tabs() + tabs().replace('true', 'false'), () => {
      document.querySelectorAll('[role=tab]').forEach((el, i) => el.setAttribute('aria-selected', String(i === 2)));
    }],
    ['expanded control', tabs(), () => {
      document.querySelector('#open')!.setAttribute('aria-expanded', 'true');
    }],
  ] as const)('stops when the reload changes the %s', async (_, html, change) => {
    const events: string[] = [];
    let loads = 0;
    const { results } = await scanUrls({
      waitForReady: page => page.waitForLoadState('load'),
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(stubborn + html)],
      viewports: [VIEWPORT_PRESETS['14inch']], maxLayersPerPage: 2,
      exploreLayers: true, captureScreenshots: 'never', checkPillOptical: false,
      beforeScan: async page => {
        if (++loads === 1) page.on('console', message => events.push(message.text()));
        else await page.evaluate(change);
      },
    });
    expect(loads).toBe(2);
    expect(results.at(-1)?.error).toContain('Layer recovery failed');
    expect(events).toEqual(['open', 'open']);
  });

  it('continues after a file reload restores the same anonymous selection', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-recovery-'));
    const events: string[] = [];
    let loads = 0;
    try {
      const file = join(dir, 'index.html');
      await writeFile(file, stubborn + tabs());
      const results = await scan('', {
        urls: [pathToFileURL(file).href], maxLayersPerPage: 2,
        beforeScan: async page => {
          if (++loads === 1) page.on('console', message => events.push(message.text()));
        },
      });
      expect(loads).toBe(2);
      expect(events).toEqual(['open', 'open', 'restored=true', 'restored=true']);
      expect(results.map(r => r.layer?.label)).toEqual(['主页面', 'Options', 'Sort']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.concurrent.each([
    'configured', 'ignored', 'omitted', 'automatic', 'focus moved', 'trigger replaced', 'document replaced',
  ])('recovers a persisted tab selection with the intended interaction only (%s)', async mode => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-tab-'));
    const events: string[] = [];
    let loads = 0;
    try {
      const file = join(dir, 'index.html');
      await writeFile(file, `<!doctype html>
        <div role="tablist">
          <button role="tab" id="summary" aria-selected="true">Summary</button>
          <button role="tab" id="details" aria-selected="false" aria-controls="panel">Details</button>
        </div>
        <div role="tabpanel" id="panel" hidden style="height:120px">Details content</div>
        <button id="sort" aria-haspopup="menu" aria-controls="menu" onclick="menu.hidden=!menu.hidden">Sort</button>
        <div role="menu" id="menu" hidden style="height:120px">Sort by</div>
        <script>
          const mode = ${JSON.stringify(mode)};
          function select(id) {
            panel.hidden = id !== 'details';
            for (const tab of document.querySelectorAll('[role=tab]'))
              tab.setAttribute('aria-selected', String(tab.id === id));
            console.log('selected=' + id);
          }
          select(window.initialTab || 'summary');
          if (!panel.hidden) details.focus();
          document.addEventListener('click', e => {
            console.log('click=' + e.target.id);
            if (!e.target.matches('[role=tab]')) return;
            select(e.target.id);
            if (mode === 'focus moved') sort.focus();
            if (mode === 'trigger replaced') {
              details.replaceWith(details.cloneNode(true));
              details.focus();
            }
            if (mode === 'document replaced') location.reload();
          });
          document.addEventListener('keydown', e => {
            console.log(e.key + '@' + e.target.id);
            if (e.key === 'ArrowLeft' && e.target === details && mode !== 'ignored') {
              summary.focus();
              select('summary');
            }
          });
        </script>`);
      const persistDetails = mode !== 'configured' && mode !== 'automatic';
      const { results } = await scanUrls({
        waitForReady: page => page.waitForLoadState('load'),
        urls: [pathToFileURL(file).href], viewports: [VIEWPORT_PRESETS['14inch']],
        captureScreenshots: 'never', checkPillOptical: false, maxLayersPerPage: 2,
        exploreLayers: mode === 'automatic',
        layerInteractions: mode === 'automatic' ? [] : [
          { label: 'Details', kind: 'tab-panel', triggerSelector: '#details', surfaceSelector: '#panel',
            closeKey: mode === 'omitted' ? undefined : 'ArrowLeft' },
          { label: 'Sort', kind: 'menu', triggerSelector: '#sort', surfaceSelector: '#menu' },
        ],
        beforeScan: async page => {
          await page.context().setOffline(true);
          if (++loads === 1) {
            page.on('console', msg => { if (msg.type() === 'log') events.push(msg.text()); });
            if (persistDetails) await page.addInitScript(() => Reflect.set(window, 'initialTab', 'details'));
          }
        },
      });
      const opened = ['click=details', 'selected=details'];
      if (mode === 'configured' || mode === 'automatic') {
        expect(events).toEqual([...opened, mode === 'automatic' ? 'click=summary' : 'ArrowLeft@details',
          'selected=summary', 'click=sort', 'Escape@sort', 'click=sort']);
        expect(loads).toBe(1);
        expect(results.map(r => r.error || r.layer?.label)).toEqual(['主页面', 'Details', 'Sort']);
      } else {
        expect(events).toEqual([...opened, ...(mode === 'ignored' ? ['ArrowLeft@details'] : []),
          ...(mode === 'document replaced' ? ['selected=details'] : []), 'selected=details']);
        expect(loads).toBe(2);
        expect(results.at(-1)?.error).toContain('Layer recovery failed: selected tabs changed after reload');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.concurrent.each([
    ['fixed', 1, true],
    ['reordered', 1, true],
    ['stable ids', 1, true],
    ['replaced', 2, true],
    ['reused', 2, true],
    ['moved buttons', 2, true],
    ['ambiguous reload', 2, false],
    ['swapped on reload', 2, false],
  ] as const)('keeps recovery in the original tab group (%s)', async (mode, expectedLoads, resume) => {
    const group = (name: string, first: boolean) => `
      <section ${mode === 'ambiguous reload' ? '' : `id="${name}"`}><h2>${name}</h2>
        <div role="tablist" ${mode === 'stable ids' ? `id="${name}-tabs"` : ''}>
          <button role="tab" aria-selected="${first}">Summary</button>
          <button role="tab" aria-selected="${!first}">Details</button>
        </div>
      </section>`;
    const html = `<main>${group('Orders', true)}
      <button aria-haspopup="menu" aria-controls="panel">Sort</button>
      <div id="panel" hidden role="menu" style="width:180px;height:100px">Sort by</div>
      ${group('Invoices', false)}</main>
      <div role="tabpanel" id="details" hidden style="height:100px">Order details</div>
      <script>
        const mode = ${JSON.stringify(mode)};
        const main = document.querySelector('main');
        const [orders, invoices] = document.querySelectorAll('section');
        const selected = section => section.querySelector('[aria-selected=true]').textContent;
        document.addEventListener('click', e => {
          if (!e.isTrusted) return;
          const section = e.target.closest('section');
          if (!section) {
            console.log(e.target.textContent + ' ' + selected(orders) + '/' + selected(invoices));
            panel.hidden = !panel.hidden;
            return;
          }
          console.log(section.querySelector('h2').textContent + ' ' + e.target.textContent);
          for (const tab of section.querySelectorAll('button'))
            tab.setAttribute('aria-selected', String(tab === e.target));
          if (section !== orders || e.target.textContent !== 'Details' || mode === 'fixed') return;
          // On remount, count Details against the layer budget so rediscovery
          // after reload has one slot for Sort and no new Invoices task.
          if (mode !== 'reordered' && mode !== 'stable ids') details.hidden = false;
          if (mode === 'moved buttons') {
            const list = orders.lastElementChild;
            list.replaceChildren(...invoices.querySelectorAll('button'));
            invoices.lastElementChild.append(...Array.from(list.children, el => el.cloneNode(true)));
          } else if (mode === 'reused') {
            const list = orders.lastElementChild;
            orders.append(invoices.lastElementChild);
            invoices.append(list);
          } else {
            main.append(orders);
            if (mode !== 'reordered' && mode !== 'stable ids') {
              for (const list of main.querySelectorAll('[role=tablist]')) list.replaceWith(list.cloneNode(true));
            }
          }
        });
      </script>`;
    const events: string[] = [];
    let loads = 0;
    const { results } = await scanUrls({
      waitForReady: page => page.waitForLoadState('load'),
      urls: ['data:text/html;charset=utf-8,' + encodeURIComponent(html)],
      viewports: [VIEWPORT_PRESETS['14inch']], maxLayersPerPage: 2,
      exploreLayers: true, captureScreenshots: 'never', checkPillOptical: false,
      beforeScan: async page => {
        await page.context().setOffline(true);
        if (++loads === 1) page.on('console', message => events.push(message.text()));
        else if (mode === 'swapped on reload') await page.evaluate(() => {
          const main = document.querySelector('main')!;
          main.append(document.querySelector('#Orders')!);
          for (const tab of document.querySelectorAll('[role=tab]'))
            tab.setAttribute('aria-selected', String(tab.getAttribute('aria-selected') !== 'true'));
        });
      },
    });
    expect(events).toEqual([
      'Orders Details',
      ...(expectedLoads === 1 ? ['Orders Summary'] : []),
      ...(resume ? ['Sort Summary/Details', 'Sort Summary/Details'] : []),
    ]);
    expect(loads).toBe(expectedLoads);
    if (resume) expect(results.map(r => r.error || r.layer?.label)).toEqual(
      expectedLoads === 1 ? ['主页面', 'Sort'] : ['主页面', 'Details', 'Sort'],
    );
    else expect(results.at(-1)?.error).toContain('Layer recovery failed');
  });

  it('restores the original group after a re-render drops probe attributes', async () => {
    const events: string[] = [];
    let loads = 0;
    await scan(`
      <section role="tablist"><button role="tab" aria-selected="true"
        onclick="console.log('wrong group')">Summary</button></section>
      ${tabs()}
      <div role="tabpanel" hidden style="width:200px;height:100px">Details</div>
      <button aria-haspopup="menu" onclick="console.log('sort')">Sort</button>
      <script>
        const group = document.querySelectorAll('section')[1];
        const original = group.innerHTML;
        group.onclick = e => {
          const details = e.target.textContent === 'Details';
          console.log(e.target.textContent);
          group.innerHTML = original;
          group.firstElementChild.setAttribute('aria-selected', String(!details));
          group.lastElementChild.setAttribute('aria-selected', String(details));
          document.querySelector('[role=tabpanel]').hidden = !details;
        };
      </script>`, {
      beforeScan: async page => {
        if (++loads === 1) page.on('console', msg => events.push(msg.text()));
      },
    });
    expect(loads).toBe(1);
    expect(events).toEqual(['Details', 'Summary', 'sort']);
  });
});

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

  it('follows positioning and top-layer boundaries for both surfaces and controls', async () => {
    const results = await scan(`
      <style>
        .clip {overflow:hidden;width:300px;height:60px}
        .panel {position:fixed;inset:830px auto auto 100px;width:200px;height:110px;margin:0;padding:0;border:0}
        .panel button {width:100px}
      </style>
      <div class="clip">
        <div class="panel" role="menu"><button id="item">Edit</button></div>
        <div class="panel" role="menu" style="position:absolute;left:350px"><button id="abs">Copy</button></div>
        <dialog open class="panel" style="left:600px"><button id="ok">OK</button></dialog>
      </div>
      <div class="clip" style="transform:translateZ(0)">
        <div class="panel" role="menu" popover id="pop" style="left:850px"><button id="top">Paste</button></div>
      </div>
      <script>document.querySelector('#pop').showPopover()</script>`, {
      beforeScan: async (page) => {
        expect(await page.evaluate(() =>
          [130, 380, 630, 880].map(x => document.elementFromPoint(x, 850)?.id),
        )).toEqual(['item', 'abs', 'ok', 'top']);
      },
    });
    expect(overflows(results)).toEqual([40, 40, 40, 40]);
    const ids = ['#item', '#abs', '#ok', '#top'];
    expect(results.map(r => r.analysis.decisions.map(d => d.selector).filter(s => ids.includes(s))))
      .toEqual([[], ...ids.map(id => [id])]);
  });

  it('keeps real containing-block clips including zero height, and multiplies opacity up to the root', async () => {
    const results = await scan(`
      <style>
        .clip {overflow:hidden;width:300px;height:60px;transform:translateZ(0)}
        .panel {position:fixed;top:830px;left:100px;width:200px;height:110px}
      </style>
      <div class="clip"><div role="menu" class="panel"></div></div>
      <div class="clip" style="height:0"><div role="menu" class="panel" style="top:0"></div></div>
      <div style="position:relative;height:0;overflow:hidden">
        <div role="menu" class="panel" style="position:absolute;top:0"></div>
      </div>
      <div style="opacity:0.2">
        <div role="menu" class="panel" style="opacity:0.2"></div>
        <div role="menu" class="panel" aria-label="Visible" style="opacity:0.3;left:400px"></div>
      </div>`);
    expect(results.map(r => r.layer?.label)).toEqual(['主页面', 'Visible']);
    expect(overflows(results)).toEqual([40]);
  });

  it('prunes fully clipped inline menus before their descendants exhaust the base scan budget', async () => {
    const results = await scan(`
      <nav style="overflow:hidden;height:0">
        <div role="menu" style="height:40px">${'<span>Hidden</span>'.repeat(120)}</div>
      </nav>
      <button id="after">Visible</button>`, { extractOptions: { maxDomNodesVisited: 100 } });
    expect(results.map(r => r.layer?.kind)).toEqual(['base']);
    expect(results[0].analysis.perf.domNodesVisited).toBeLessThan(100);
    expect(results[0].analysis.decisions.map(d => d.selector)).toContain('#after');
  });

  it('uses the inner clip of bordered navigation without losing escaped surfaces', async () => {
    const results = await scan(`
      <style>
        nav {height:0;overflow:hidden;border:1px solid}
        .panel {position:fixed;inset:830px auto auto 100px;width:200px;height:110px;margin:0;padding:0;border:0}
      </style>
      <nav>
        <ul role="menu" style="height:40px"><li>${'<span>Hidden</span>'.repeat(15050)}</li></ul>
        <div role="menu" data-state="open" class="panel"><button id="fixed">Fixed</button></div>
        <div role="menu" data-state="open" class="panel" style="position:absolute;left:350px"><button id="absolute">Absolute</button></div>
        <button id="escaped" style="position:fixed;left:900px;top:830px">Visible</button>
      </nav>
      <nav style="transform:translateZ(0)">
        <div role="menu" data-state="open" class="panel" style="top:0"><button id="clipped">Clipped</button></div>
        <div popover="manual" id="pop" class="panel" style="left:600px"><button id="top">Top</button></div>
      </nav>
      <button id="after">Visible</button>
      <script>document.getElementById('pop').showPopover()</script>`);
    expect(results[0].analysis.perf.domNodesVisited).toBeLessThan(100);
    expect(results[0].analysis.decisions.map(d => d.selector).sort()).toEqual(['#after', '#escaped']);
    expect(overflows(results)).toEqual([40, 40, 40]);
    expect(results.slice(1).map(r => r.analysis.decisions.map(d => d.selector)))
      .toEqual(['#fixed', '#absolute', '#top'].map(id => expect.arrayContaining([id])));
  });

  it('measures native top-layer surfaces once and respects clips inside a positioned portal', async () => {
    const results = await scan(`
      <style>
        .surface {position:fixed;inset:830px auto auto 100px;width:200px;height:110px;margin:0;padding:0;border:0}
      </style>
      <div style="transform:translateZ(0);overflow:hidden;height:0;opacity:0">
        <div class="surface" popover="manual" id="plain"><button>Save</button></div>
        <div class="surface" popover="manual" id="wrapper" style="left:400px">
          <div role="menu" style="height:110px"><button>Options</button></div>
        </div>
      </div>
      <div class="surface" style="left:700px;overflow:hidden;height:60px">
        <div role="menu" style="position:absolute;width:200px;height:110px"><button>Open</button></div>
      </div>
      <script>document.querySelectorAll('[popover]').forEach(el => el.showPopover())</script>`);
    expect(results.map(r => r.layer?.kind)).toEqual(['base', 'popover', 'menu', 'menu']);
    expect(results[3].layer?.anchor?.surfaceRect).toMatchObject({ top: 830, bottom: 890 });
    expect(overflows(results)).toEqual([40, 40]);
  });

  it('measures inline ARIA menu items once without swallowing native descendants of plain wrappers', async () => {
    const results = await scan(`
      <style>
        [role=menuitem] {display:block;font:16px/40px Arial;height:40px;width:200px;
          background:white;color:#999;text-decoration:none;text-align:center}
      </style>
      <nav><ul role="menu">
        <li id="first" tabindex="0" role="menuitem"><span>Account</span></li>
        <li><a id="second" role="menuitem" href="#">Settings</a></li>
        <li role="menuitem" tabindex="-1"><button id="nested">Nested</button></li>
        <li><button id="native">Native</button></li>
      </ul></nav>`, { checkPillOptical: true });
    expect(results.map(r => r.layer?.kind)).toEqual(['base']);
    const base = results[0].analysis;
    expect(base.decisions.map(d => d.selector)).toEqual(expect.arrayContaining(['#first', '#second', '#native']));
    expect(base.decisions.map(d => d.selector)).not.toContain('#nested');
    expect(base.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.subject.selector).sort())
      .toEqual(['#first', '#second']);
  });

  it('measures an active descendant and a native menu link exactly once each', async () => {
    const results = await scan(`
      <style>[role=menuitem] {display:block;width:200px;height:40px;text-align:center;
        font:16px/40px Arial;background:white;color:#999;text-decoration:none}</style>
      <nav><ul role="menu" tabindex="0" aria-activedescendant="first">
        <li id="first" role="menuitem">Account</li>
        <li role="none"><a id="second" role="menuitem" href="#">Settings</a></li>
      </ul></nav>`, { checkPillOptical: true });
    expect(results.map(r => r.layer?.kind)).toEqual(['base']);
    const base = results[0].analysis;
    expect(base.decisions.map(d => d.selector).sort()).toEqual(['#first', '#second']);
    expect(base.findings.filter(f => f.rule === 'low-contrast-text')
      .map(f => [f.subject.selector, f.message.match(/\d+\.\d+:1/)?.[0]]).sort())
      .toEqual([['#first', '2.85:1'], ['#second', '2.85:1']]);
  });

  it.each([false, true])('isolates native dialog optics and cleans up the shield (modal=%s)', async modal => {
    const shields: string[] = [];
    const results = await scan(`
      <style>
        button {width:140px;background:white;color:#999;border:0}
        dialog {position:fixed;inset:830px auto auto 100px;width:200px;height:110px;margin:0;padding:0;border:0}
      </style>
      <button id="page">Account</button>
      <dialog ${modal ? '' : 'open'}><button id="inside">Details</button></dialog>
      <script>
        ${modal ? "document.querySelector('dialog').showModal()" : ''}
        new MutationObserver(records => {
          for (const record of records) {
            for (const el of [...record.addedNodes, ...record.removedNodes]) {
              if (el.matches?.('style[data-lrp-layer-pixel-shield]')) console.log(el.isConnected ? 'shield' : 'clean');
            }
          }
        }).observe(document.head, {childList:true});
      </script>`, {
      checkPillOptical: true,
      beforeScan: async page => { page.on('console', msg => shields.push(msg.text())); },
    });
    expect(results.map(r => r.layer?.kind)).toEqual(['base', 'dialog']);
    expect(overflows(results)).toEqual([40]);
    expect(results.map(r => r.analysis.findings.filter(f => f.rule === 'low-contrast-text')
      .map(f => [f.subject.selector, f.message.match(/\d+\.\d+:1/)?.[0]])))
      .toEqual([modal ? [] : [['#page', '2.85:1']], [['#inside', '2.85:1']]]);
    expect(shields).toEqual(modal ? [] : ['shield', 'clean']);
  });

  it('recognizes an already expanded labelled menu without clicking generic popup triggers', async () => {
    const clicks: string[] = [];
    const results = await scan(`
      <style>nav {position:fixed;top:830px;left:100px;width:200px;height:110px}</style>
      <button id="tr" aria-expanded="true" aria-haspopup="true">Actions</button>
      <nav role="menu" aria-labelledby="tr"><button id="item">Open</button></nav>
      <button id="other" aria-expanded="false" aria-haspopup="true" aria-controls="links">Other</button>
      <nav role="menu" id="links" aria-labelledby="other" style="left:400px"><button id="home">Home</button></nav>
      <button role="combobox" aria-haspopup="true">Generic</button>
      <script>document.addEventListener('click', e => console.log(e.target.textContent))</script>`, {
      beforeScan: async page => { page.on('console', msg => clicks.push(msg.text())); },
    });
    expect(clicks).toEqual([]);
    expect(results.map(r => r.layer?.label)).toEqual(['主页面', 'Actions']);
    expect(overflows(results)).toEqual([40]);
    expect(results.map(r => r.analysis.decisions.map(d => d.selector).filter(s => ['#item', '#home'].includes(s))))
      .toEqual([['#home'], ['#item']]);
  });

  it('keeps permanent absolute navigation inline while isolating expanded navs and deep portals', async () => {
    const results = await scan(`
      <style>
        .panel {position:absolute;top:830px;left:100px;width:200px;height:110px}
      </style>
      <nav><ul role="menu" class="panel"><li><a role="menuitem" id="home" href="#" style="display:block">Home</a></li></ul></nav>
      <button id="open" aria-expanded="true" aria-haspopup="menu">Commands</button>
      <nav role="menu" class="panel" style="left:350px" aria-labelledby="open"><button id="cmd">Edit</button></nav>
      <nav class="panel" style="left:600px" aria-labelledby="open"><ul role="menu" style="height:110px">
        <li><button id="wrapped">Copy</button></li>
      </ul></nav>
      <div class="panel" style="position:fixed;left:850px"><div><div><div><div>
        <div role="menu" style="height:110px"><button id="deep">Paste</button></div>
      </div></div></div></div></div>
      <nav style="position:fixed;top:0"><ul role="menubar"><li role="menuitem">More
        <ul role="menu" class="panel" style="left:1100px"><li><button id="sub">More</button></li></ul>
      </li></ul></nav>`, { maxLayersPerPage: 4 });
    expect(overflows(results)).toEqual([40, 40, 40, 40]);
    const ids = ['#home', '#cmd', '#wrapped', '#deep', '#sub'];
    expect(results.map(r => r.analysis.decisions.map(d => d.selector).filter(s => ids.includes(s))))
      .toEqual(ids.map(id => [id]));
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
