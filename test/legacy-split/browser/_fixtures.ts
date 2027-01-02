import { createServer } from 'node:http';

const MULTI_LAYER_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Multi-Layer Dropdown & Tab Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; }
    main { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .panel { position: relative; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .combo-wrap { position: relative; display: inline-block; }
    .trigger-btn { width: 220px; height: 36px; border: 1px solid #94a3b8; border-radius: 6px; background: #fff; padding: 0 12px; text-align: left; cursor: pointer; }
    .danger-btn { margin-left: 12px; height: 36px; border: 1px solid #dc2626; border-radius: 6px; background: #fee2e2; color: #b91c1c; padding: 0 12px; cursor: pointer; }
    .base-btn { height: 36px; border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #fff; padding: 0 16px; }
    .listbox {
      position: absolute; left: -5px; top: 42px; width: 220px; background: #fff;
      border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14); z-index: 100; display: none;
    }
    .listbox.open { display: block; }
    .opt { height: 32px; display: flex; align-items: center; padding: 0 10px; border-radius: 6px; background: #f1f5f9; cursor: pointer; font-size: 13px; }
    .tablist { display: flex; gap: 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 12px; }
    .tab-btn { height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; }
    .tab-btn[aria-selected="true"] { background: #2563eb; color: #fff; border-color: #2563eb; }
    .tabpanel { padding: 12px; border: 1px solid #e2e8f0; border-radius: 6px; }
    .tabpanel[hidden] { display: none; }
  </style>
</head>
<body>
  <main>
    <div class="panel">
      <div class="combo-wrap">
        <button type="button" id="city-trigger" class="trigger-btn" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="city-listbox" aria-label="城市选择">选择参保城市</button>
        <div id="city-listbox" class="listbox" role="listbox" aria-label="城市列表">
          <div role="option" class="opt" style="margin-bottom:4px;">北京</div>
          <div role="option" class="opt" style="margin-bottom:4px;">上海</div>
          <div role="option" class="opt" style="margin-bottom:14px;">深圳</div>
          <div role="option" class="opt" style="width:240px;">超宽溢出选项杭州</div>
        </div>
      </div>
      <button type="button" id="danger-menu" class="danger-btn" aria-haspopup="menu">删除账号</button>
      <div style="margin-top:16px; display:flex; gap:12px;">
        <button type="button" class="base-btn" data-testid="under-btn-1">底层操作一</button>
        <button type="button" class="base-btn" data-testid="under-btn-2">底层操作二</button>
      </div>
    </div>
    <div class="panel">
      <div role="tablist" class="tablist">
        <button type="button" id="tab-1" role="tab" class="tab-btn" aria-selected="true" aria-controls="panel-1">基础配置</button>
        <button type="button" id="tab-2" role="tab" class="tab-btn" aria-selected="false" aria-controls="panel-2">高级参数</button>
      </div>
      <div id="panel-1" role="tabpanel" class="tabpanel" aria-labelledby="tab-1">
        <button type="button" class="base-btn">默认面板按钮</button>
      </div>
      <div id="panel-2" role="tabpanel" class="tabpanel" aria-labelledby="tab-2" hidden>
        <div style="display:flex; gap:12px;">
          <button type="button" class="base-btn">高级按钮一</button>
          <button type="button" class="base-btn">高级按钮二</button>
        </div>
      </div>
    </div>
  </main>
  <script>
    window.__dangerClicked = false;
    const trigger = document.getElementById('city-trigger');
    const listbox = document.getElementById('city-listbox');
    trigger.addEventListener('click', () => {
      const open = listbox.classList.toggle('open');
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { listbox.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false'); }
    });
    document.getElementById('danger-menu').addEventListener('click', () => { window.__dangerClicked = true; });
    const tab1 = document.getElementById('tab-1'), tab2 = document.getElementById('tab-2');
    const panel1 = document.getElementById('panel-1'), panel2 = document.getElementById('panel-2');
    tab1.addEventListener('click', () => { tab1.setAttribute('aria-selected', 'true'); tab2.setAttribute('aria-selected', 'false'); panel1.hidden = false; panel2.hidden = true; });
    tab2.addEventListener('click', () => { tab1.setAttribute('aria-selected', 'false'); tab2.setAttribute('aria-selected', 'true'); panel1.hidden = true; panel2.hidden = false; });
  </script>
</body>
</html>`;

const PIXEL_LAYER_ISOLATION_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Layer Pixel Isolation Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; background: #ffffff; color: #111827; }
    #base-low-contrast, #next-low-contrast {
      position: fixed; left: 40px; top: 120px; width: 220px; height: 44px;
      border: 1px solid #e5e7eb; border-radius: 8px; background: #ffffff; color: #b8b8b8; font-size: 14px;
    }
    #next-trigger {
      position: fixed; left: 40px; top: 40px; height: 36px;
      border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #ffffff;
    }
    #initial-cover, #next-layer {
      position: fixed; left: 40px; top: 110px; width: 240px; height: 110px;
      padding: 12px; border: 1px solid #0f172a; border-radius: 8px;
    }
    #initial-cover { z-index: 40; background: #0f172a; color: #ffffff; }
    #next-layer { z-index: 30; display: none; background: #ffffff; color: #111827; }
    #next-layer.open { display: block; }
  </style>
</head>
<body>
  <button id="next-trigger" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="next-layer" aria-label="下一层">Open next layer</button>
  <button id="base-low-contrast" type="button">Base low contrast</button>
  <div id="initial-cover" role="listbox" aria-label="遮挡层"><div role="option">Initial overlay</div></div>
  <div id="next-layer" role="listbox" aria-label="下一层"><button id="next-low-contrast" type="button">Next low contrast</button></div>
  <script>
    const trigger = document.getElementById('next-trigger');
    const nextLayer = document.getElementById('next-layer');
    trigger.addEventListener('click', () => {
      const open = !nextLayer.classList.contains('open');
      nextLayer.classList.toggle('open', open);
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      nextLayer.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
    });
  </script>
</body>
</html>`;

const ADVANCED_LAYERS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Advanced Multi-Layer Regression Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; }
    main { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .panel { position: relative; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .btn { height: 36px; border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #fff; padding: 0 14px; cursor: pointer; }
    .menu-box, .sub-box, .stubborn-box, .optbtn-box { position: absolute; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; z-index: 60; display: none; }
    .open { display: block; }
    .opt-row { height: 32px; display: flex; align-items: center; margin-bottom: 6px; }
    .opt-inner-btn { width: 100%; height: 28px; border: 0; background: #f1f5f9; border-radius: 4px; text-align: left; padding: 0 8px; cursor: pointer; }
    .initial-dialog { position: fixed; right: 24px; top: 24px; width: 240px; background: #fff; border: 1px solid #94a3b8; border-radius: 8px; padding: 12px; z-index: 50; }
  </style>
</head>
<body>
  <main>
    <div class="panel">
      <div style="display:flex; gap:12px; align-items:center;">
        <button type="button" class="btn" data-testid="base-underlying-a">底层主按钮A</button>
        <button type="button" class="btn" data-testid="base-underlying-b">底层主按钮B</button>
      </div>
    </div>
    <div class="panel">
      <button type="button" id="outer-menu-btn" class="btn" aria-haspopup="menu" aria-controls="outer-menu">视图菜单</button>
      <div id="outer-menu" role="menu" class="menu-box" style="left:16px; top:58px; width:200px;">
        <div role="menuitem" class="opt-row">普通视图</div>
        <div role="menuitem" id="nested-sub-trigger" class="opt-row" aria-haspopup="menu" aria-controls="inner-submenu">更多列设置</div>
      </div>
      <div id="inner-submenu" role="menu" class="sub-box" style="left:222px; top:96px; width:180px;">
        <div role="menuitem" class="opt-row">显示编号</div>
        <div role="menuitem" class="opt-row">显示时间</div>
      </div>
    </div>
    <div class="panel">
      <button type="button" id="optbtn-trigger" class="btn" role="combobox" aria-haspopup="listbox" aria-controls="optbtn-listbox">模板选择</button>
      <div id="optbtn-listbox" role="listbox" class="optbtn-box" style="left:16px; top:58px; width:220px;">
        <div role="option" class="opt-row"><button type="button" class="opt-inner-btn">标准模板</button></div>
        <div role="option" class="opt-row"><button type="button" class="opt-inner-btn">精简模板</button></div>
      </div>
    </div>
    <div class="panel">
      <button type="button" id="stubborn-trigger" class="btn" aria-haspopup="listbox" aria-controls="stubborn-list">筛选条件</button>
      <div id="stubborn-list" role="listbox" class="stubborn-box" style="left:16px; top:58px; width:200px;">
        <div role="option" class="opt-row">全部记录</div>
        <div role="option" class="opt-row">近七天</div>
      </div>
      <button type="button" id="after-stubborn-trigger" class="btn" style="margin-left:12px;" aria-haspopup="listbox" aria-controls="after-stubborn-list">排序方式</button>
      <div id="after-stubborn-list" role="listbox" class="stubborn-box" style="left:120px; top:58px; width:200px;">
        <div role="option" class="opt-row">按时间</div>
        <div role="option" class="opt-row">按名称</div>
      </div>
    </div>
    <div class="panel">
      <button type="button" id="generic-haspopup" class="btn" aria-haspopup="true">通用弹层按钮</button>
      <button type="button" id="archive-btn" class="btn" aria-haspopup="menu">Archive 项目</button>
      <button type="button" id="reset-btn" class="btn" aria-haspopup="menu">重置全部</button>
      <button type="button" id="apply-btn" class="btn" aria-haspopup="menu">Apply Changes</button>
      <button type="button" id="confirm-btn" class="btn" aria-haspopup="menu">确认发布</button>
    </div>
  </main>
  <div role="dialog" aria-label="初始公告弹窗" class="initial-dialog" data-testid="init-dialog">
    <h3 style="margin:0 0 8px 0;">版本公告</h3>
    <button type="button" class="btn" data-testid="init-dialog-btn">知道了</button>
  </div>
  <script>
    const outerBtn = document.getElementById('outer-menu-btn'), outerMenu = document.getElementById('outer-menu');
    const subTrig = document.getElementById('nested-sub-trigger'), innerSub = document.getElementById('inner-submenu');
    outerBtn.addEventListener('click', () => { outerMenu.classList.toggle('open'); if (!outerMenu.classList.contains('open')) innerSub.classList.remove('open'); });
    subTrig.addEventListener('click', (e) => { e.stopPropagation(); innerSub.classList.toggle('open'); });
    const optBtnList = document.getElementById('optbtn-listbox');
    document.getElementById('optbtn-trigger').addEventListener('click', () => optBtnList.classList.toggle('open'));
    const stubbornList = document.getElementById('stubborn-list');
    document.getElementById('stubborn-trigger').addEventListener('click', () => stubbornList.classList.toggle('open'));
    const afterList = document.getElementById('after-stubborn-list');
    document.getElementById('after-stubborn-trigger').addEventListener('click', () => afterList.classList.toggle('open'));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (innerSub.classList.contains('open')) innerSub.classList.remove('open');
      else if (outerMenu.classList.contains('open')) outerMenu.classList.remove('open');
      optBtnList.classList.remove('open');
      afterList.classList.remove('open');
    });
  </script>
</body>
</html>`;

export async function startLayerFixtureServer(): Promise<{ server: ReturnType<typeof createServer>; baseUrl: string }> {
  const server = createServer((req, res) => {
    if (req.url === '/optics.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end(`
        body {margin:0}
        button {font:16px Arial;width:140px;height:40px;border:0;background:white;color:#999}
        [role] {position:fixed;left:80px;top:120px;width:340px;height:120px;background:white;z-index:1}
        #front {left:160px;top:110px;background:red;z-index:3}
        #blue, #base-blue {background:#0052cc;color:white}
        .scrim, .pseudo::before {position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2}
        .gradient, .gradient-parent, .outside {background:linear-gradient(#000b,#0008)}
        .pseudo {position:static;background:none}
        .pseudo::before {content:"";background:linear-gradient(90deg,transparent,transparent)}
        .pseudo.gradient-mixed::before {background:linear-gradient(to right,transparent,#0009,transparent)}
        .direction {background:linear-gradient(to top right,transparent 4px,#fff0 90%)}
        .radial {background:repeating-radial-gradient(circle at left top,#fff0 0px,transparent 12px)}
        .conic {background:conic-gradient(from 30deg at 20% 40%,transparent 0deg,#fff0 1turn)}
        .gradient-faint {background:linear-gradient(transparent,rgba(0,0,0,.01),transparent)}
        .outside {transform:translateX(100%)}
        .empty {background:none,none}
        .behind {z-index:-1}
        .uncertain {pointer-events:none}
        #front[popover] {position:fixed;inset:110px auto auto 160px;margin:0}
      `);
      return;
    }
    if (req.url?.startsWith('/optics/')) {
      const mode = req.url.slice('/optics/'.length);
      if (mode === 'csp') res.setHeader('Content-Security-Policy', "style-src 'self'");
      const dialogs = mode === 'csp' || mode === 'ordinary';
      const scrimClass = mode === 'popover' ? 'gradient' : mode === 'gradient-mixed' ? 'gradient-mixed pseudo' : mode;
      const role = mode === 'menu' || mode === 'behind' ? 'menu' : mode === 'listbox' ? 'listbox' : 'dialog';
      const front = `<div id="front" ${mode === 'popover' ? 'popover="manual"' : `role="${role}"`}><button id="details">Details</button></div>`;
      res.end(`<!doctype html><link rel="stylesheet" href="/optics.css">
        ${mode === 'stacked' ? '<div style="position:relative;z-index:4">' : ''}
        <button id="page">Account</button><button id="base-blue">Save</button>
        <div role="${dialogs ? 'dialog' : 'menu'}"><button id="blue">Continue</button><button id="weak">Review</button></div>
        ${mode === 'stacked' ? '</div>' : ''}
        ${mode === 'parent' || mode === 'gradient-parent' ? `<div class="scrim ${scrimClass}">${front}</div>` :
          (dialogs || mode === 'clear' ? '' : `<div class="scrim ${scrimClass}"></div>`) + front}
        <script>
          document.querySelector('#front[popover]')?.showPopover();
          new MutationObserver(records => {
            for (const record of records) for (const node of record.removedNodes) {
              if (node.matches?.('[data-lrp-layer-pixel-shield]')) {
                console.log('restored:' + getComputedStyle(document.querySelector('#front')).opacity +
                  ':' + document.querySelectorAll('[data-lrp-layer-pixel-shield]').length +
                  ':' + Object.keys(window.__lrpLayerPixelShields).length);
              }
            }
          }).observe(document.head, {childList:true});
        </script>`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/layers') res.end(MULTI_LAYER_HTML);
    else if (req.url === '/layers-pixel-isolation') res.end(PIXEL_LAYER_ISOLATION_HTML);
    else res.end(ADVANCED_LAYERS_HTML);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}/` };
}
