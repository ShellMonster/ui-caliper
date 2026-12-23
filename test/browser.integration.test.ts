import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPerformance } from './performance.js';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';

// Intentionally ZERO `data-slot="card"` attributes to prove cross-framework generic card detection!
const FIXTURE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Generic React/HTML Layout Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; }
    main { max-width: 1100px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .panel { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .row { display: flex; align-items: flex-end; gap: 12px; }
    .toolbar { display: flex; align-items: center; gap: 12px; }
    .field { height: 32px; border: 1px solid #94a3b8; border-radius: 6px; padding: 0 10px; width: 320px; }
    .btn { height: 32px; border: 1px solid #2563eb; background: #2563eb; color: #fff; border-radius: 6px; padding: 0 14px; }
    .btn-sm { height: 28px; border: 1px solid #cbd5e1; background: #fff; border-radius: 6px; padding: 0 10px; }
    .bug-5px { margin-bottom: 5px; }
    .card-right-row { display: flex; justify-content: flex-end; }
    .bug-right-4px { margin-right: 4px; }
    /* Inner overflow-clipped scroll container: item 2 sits inside window height, but outside container clip! */
    .scroll-box { height: 60px; overflow: auto; border: 1px solid #e2e8f0; padding: 8px; }
    /* Div-based virtualized list with transform: translateY */
    .vlist { position: relative; height: 140px; overflow: auto; border: 1px solid #e2e8f0; }
    .vitem { position: absolute; left: 0; right: 0; height: 36px; display: flex; align-items: center; gap: 8px; padding: 0 8px; }
    .pill-row { display: flex; align-items: center; gap: 12px; }
    .pill-ok { display: inline-flex; align-items: center; justify-content: center; height: 28px; padding: 0 14px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
    .pill-bad { display: inline-block; height: 28px; padding: 11px 14px 1px 14px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
  </style>
</head>
<body>
  <main>
    <div class="panel">
      <div class="row">
        <div>
          <label style="display:block;font-size:12px;margin-bottom:4px;">参保城市</label>
          <input aria-label="城市搜索框" class="field bug-5px" value="北京" />
        </div>
        <button type="button" class="btn">一键套用至算薪参数</button>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <input aria-label="关键词筛选" class="field" placeholder="搜索员工..." />
        <button type="button" class="btn-sm">在职筛选</button>
      </div>
      <div class="pill-row" style="margin-top:10px;">
        <span class="pill-ok" data-testid="pill-balanced">全部商品</span>
        <span class="pill-bad" data-testid="pill-uneven">热销推荐</span>
      </div>
    </div>

    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn">保存配置 A</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 A</div>
    </div>
    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn">保存配置 B</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 B</div>
    </div>
    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn bug-right-4px">保存配置 C</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 C</div>
    </div>

    <div class="panel">
      <div class="scroll-box">
        <button type="button" class="btn">可见容器按钮</button>
        <div style="height:120px;"></div>
        <button type="button" class="btn" data-testid="clipped-inner-btn">被内部滚动容器裁掉的按钮</button>
      </div>
      <div class="vlist" role="list" id="vlist"></div>
    </div>

    <div hidden id="hidden-subtree"></div>
  </main>
  <script>
    const hidden = document.getElementById('hidden-subtree');
    for (let i = 0; i < 400; i++) {
      const b = document.createElement('button');
      b.textContent = 'hidden-' + i;
      hidden.appendChild(b);
    }
    const vlist = document.getElementById('vlist');
    for (let i = 0; i < 200; i++) {
      const row = document.createElement('div');
      row.className = 'vitem';
      row.setAttribute('role', 'listitem');
      row.style.transform = 'translateY(' + (i * 36) + 'px)';
      row.innerHTML = '<span>虚拟项 ' + i + '</span><button type="button" class="btn-sm">操作</button>';
      vlist.appendChild(row);
    }
  </script>
</body>
</html>`;

const EXTENDED_RULES_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Extended Spacing & Optical Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 20px; background: #ffffff; }
    main { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .card-asym { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px 26px 16px 16px; }
    .card-wide-pad { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px 16px 16px 24px; }
    .btn { height: 32px; border: 1px solid #2563eb; background: #2563eb; color: #fff; border-radius: 6px; padding: 0 14px; font-size: 13px; }
    .gap-row { display: flex; align-items: center; }
    .pill-hbad { display: inline-flex; align-items: center; height: 28px; padding: 0 6px 0 24px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
    .field-stack { display: flex; flex-direction: column; gap: 12px; }
    .wfield { width: 280px; height: 34px; border: 1px solid #94a3b8; border-radius: 6px; background: #fff; color: #0f172a; font-size: 13px; padding: 0 10px; }
    .wfield-inset { padding-left: 20px; }
    .wfield-vdrift { padding-top: 12px; padding-bottom: 0; line-height: 1; }
    .ov-wrap { position: relative; height: 48px; }
    .crowded-row { display: flex; align-items: center; margin-top: 8px; }
  </style>
</head>
<body>
  <main>
    <!-- 1. Uneven horizontal sibling gaps (12, 12, 20) + horizontal pill asymmetry -->
    <div class="card">
      <div class="gap-row">
        <button type="button" class="btn" style="margin-right:12px;">操作一</button>
        <button type="button" class="btn" style="margin-right:12px;">操作二</button>
        <button type="button" class="btn" style="margin-right:20px;">操作三</button>
        <button type="button" class="btn">操作四</button>
      </div>
      <div style="margin-top:12px;">
        <span class="pill-hbad" data-testid="pill-horiz-bad">不对称胶囊</span>
      </div>
    </div>

    <!-- 2. Asymmetric card padding (16px left vs 26px right) -->
    <div class="card-asym" data-testid="card-asym">
      <input class="wfield" style="width:100%;" value="铺满输入框" />
      <div style="font-size:12px;color:#64748b;margin-top:6px;">不对称卡片</div>
    </div>

    <!-- 3. Cross-card inconsistent left padding (24px vs 16px) + stacked white bordered fields -->
    <div class="card-wide-pad" data-testid="card-wide-pad">
      <div class="field-stack">
        <input class="wfield" data-testid="wf-1" value="标准左内边距" />
        <input class="wfield wfield-vdrift" data-testid="wf-2" value="垂直偏下文字" />
        <input class="wfield wfield-inset" data-testid="wf-3" value="左缩进偏右文字" />
      </div>
    </div>

    <!-- 4. Overlap, crowded buttons, and child overflowing parent card -->
    <div class="card" style="width:260px;" data-testid="card-collision">
      <div class="ov-wrap">
        <button type="button" class="btn" style="position:absolute;left:0;top:4px;width:100px;">按钮A</button>
        <button type="button" class="btn" style="position:absolute;left:80px;top:10px;width:100px;">按钮B</button>
      </div>
      <div class="crowded-row">
        <button type="button" class="btn" style="margin-right:1px;">紧贴一</button>
        <button type="button" class="btn">紧贴二</button>
      </div>
      <div style="margin-top:10px;">
        <button type="button" class="btn" style="width:280px;" data-testid="overflow-child">越界溢出卡片按钮</button>
      </div>
    </div>
  </main>
</body>
</html>`;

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
    /* Deliberately shifted 5px left vs trigger, with 6px gap below trigger, overlapping underlying base buttons! */
    .listbox {
      position: absolute;
      left: -5px;
      top: 42px;
      width: 220px;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
      z-index: 100;
      display: none;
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
        <button
          type="button"
          id="city-trigger"
          class="trigger-btn"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-controls="city-listbox"
          aria-label="城市选择"
        >选择参保城市</button>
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
      if (e.key === 'Escape') {
        listbox.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
      }
    });
    document.getElementById('danger-menu').addEventListener('click', () => {
      window.__dangerClicked = true;
    });
    const tab1 = document.getElementById('tab-1');
    const tab2 = document.getElementById('tab-2');
    const panel1 = document.getElementById('panel-1');
    const panel2 = document.getElementById('panel-2');
    tab1.addEventListener('click', () => {
      tab1.setAttribute('aria-selected', 'true');
      tab2.setAttribute('aria-selected', 'false');
      panel1.hidden = false;
      panel2.hidden = true;
    });
    tab2.addEventListener('click', () => {
      tab1.setAttribute('aria-selected', 'false');
      tab2.setAttribute('aria-selected', 'true');
      panel1.hidden = true;
      panel2.hidden = false;
    });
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
      position: fixed;
      left: 40px;
      top: 120px;
      width: 220px;
      height: 44px;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      background: #ffffff;
      color: #b8b8b8;
      font-size: 14px;
    }
    #next-trigger {
      position: fixed;
      left: 40px;
      top: 40px;
      height: 36px;
      border: 1px solid #2563eb;
      border-radius: 6px;
      background: #2563eb;
      color: #ffffff;
    }
    #initial-cover, #next-layer {
      position: fixed;
      left: 40px;
      top: 110px;
      width: 240px;
      height: 110px;
      padding: 12px;
      border: 1px solid #0f172a;
      border-radius: 8px;
    }
    #initial-cover {
      z-index: 40;
      background: #0f172a;
      color: #ffffff;
    }
    #next-layer {
      z-index: 30;
      display: none;
      background: #ffffff;
      color: #111827;
    }
    #next-layer.open { display: block; }
  </style>
</head>
<body>
  <button id="next-trigger" type="button" role="combobox" aria-haspopup="listbox"
    aria-expanded="false" aria-controls="next-layer" aria-label="下一层">Open next layer</button>
  <button id="base-low-contrast" type="button">Base low contrast</button>

  <div id="initial-cover" role="listbox" aria-label="遮挡层">
    <div role="option">Initial overlay</div>
  </div>

  <div id="next-layer" role="listbox" aria-label="下一层">
    <button id="next-low-contrast" type="button">Next low contrast</button>
  </div>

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
    .menu-box, .sub-box, .stubborn-box, .optbtn-box {
      position: absolute;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px;
      z-index: 60;
      display: none;
    }
    .open { display: block; }
    .opt-row { height: 32px; display: flex; align-items: center; margin-bottom: 6px; }
    .opt-inner-btn { width: 100%; height: 28px; border: 0; background: #f1f5f9; border-radius: 4px; text-align: left; padding: 0 8px; cursor: pointer; }
    .initial-dialog {
      position: fixed;
      right: 24px;
      top: 24px;
      width: 240px;
      background: #fff;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      padding: 12px;
      z-index: 50;
    }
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

    <!-- 1. Nested menu -> submenu (LIFO close) -->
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

    <!-- 2. Option containing nested <button> (must NOT double-extract!) -->
    <div class="panel">
      <button type="button" id="optbtn-trigger" class="btn" role="combobox" aria-haspopup="listbox" aria-controls="optbtn-listbox">模板选择</button>
      <div id="optbtn-listbox" role="listbox" class="optbtn-box" style="left:16px; top:58px; width:220px;">
        <div role="option" class="opt-row"><button type="button" class="opt-inner-btn">标准模板</button></div>
        <div role="option" class="opt-row"><button type="button" class="opt-inner-btn">精简模板</button></div>
      </div>
    </div>

    <!-- 3. Stubborn popover that ignores Escape and closes only via trigger toggle or outside click -->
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

    <!-- 4. Unsafe / generic triggers that MUST be skipped -->
    <div class="panel">
      <button type="button" id="generic-haspopup" class="btn" aria-haspopup="true">通用弹层按钮</button>
      <button type="button" id="archive-btn" class="btn" aria-haspopup="menu">Archive 项目</button>
      <button type="button" id="reset-btn" class="btn" aria-haspopup="menu">重置全部</button>
      <button type="button" id="apply-btn" class="btn" aria-haspopup="menu">Apply Changes</button>
      <button type="button" id="confirm-btn" class="btn" aria-haspopup="menu">确认发布</button>
    </div>
  </main>

  <!-- Initially visible dialog on page load (must be excluded from base layer & scanned as its own layer) -->
  <div role="dialog" aria-label="初始公告弹窗" class="initial-dialog" data-testid="init-dialog">
    <h3 style="margin:0 0 8px 0;">版本公告</h3>
    <button type="button" class="btn" data-testid="init-dialog-btn">知道了</button>
  </div>

  <script>
    const outerBtn = document.getElementById('outer-menu-btn');
    const outerMenu = document.getElementById('outer-menu');
    const subTrig = document.getElementById('nested-sub-trigger');
    const innerSub = document.getElementById('inner-submenu');
    outerBtn.addEventListener('click', () => {
      outerMenu.classList.toggle('open');
      if (!outerMenu.classList.contains('open')) innerSub.classList.remove('open');
    });
    subTrig.addEventListener('click', (e) => {
      e.stopPropagation();
      innerSub.classList.toggle('open');
    });

    const optBtnTrig = document.getElementById('optbtn-trigger');
    const optBtnList = document.getElementById('optbtn-listbox');
    optBtnTrig.addEventListener('click', () => optBtnList.classList.toggle('open'));

    // Stubborn popover: intentionally ignores Escape, only closes via trigger toggle!
    const stubbornTrig = document.getElementById('stubborn-trigger');
    const stubbornList = document.getElementById('stubborn-list');
    stubbornTrig.addEventListener('click', () => stubbornList.classList.toggle('open'));

    const afterTrig = document.getElementById('after-stubborn-trigger');
    const afterList = document.getElementById('after-stubborn-list');
    afterTrig.addEventListener('click', () => afterList.classList.toggle('open'));

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      // LIFO close: close inner submenu first, then outer menu on second Escape
      if (innerSub.classList.contains('open')) {
        innerSub.classList.remove('open');
      } else if (outerMenu.classList.contains('open')) {
        outerMenu.classList.remove('open');
      }
      optBtnList.classList.remove('open');
      afterList.classList.remove('open');
      // Deliberately do NOT close stubbornList on Escape!
    });
  </script>
</body>
</html>`;

describe('browser integration: cross-framework cards, overflow clipping, virtual lists & error resilience', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let tempOutDir: string;

  beforeAll(async () => {
    tempOutDir = await mkdtemp(resolve(tmpdir(), 'lrp-test-'));
    server = createServer((req, res) => {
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
        const front = `<div id="front" ${mode === 'popover' ? 'popover="manual"' : `role="${role}"`}>
          <button id="details">Details</button></div>`;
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
      if (req.url === '/extended') {
        res.end(EXTENDED_RULES_HTML);
      } else if (req.url === '/layers') {
        res.end(MULTI_LAYER_HTML);
      } else if (req.url === '/layers-pixel-isolation') {
        res.end(PIXEL_LAYER_ISOLATION_HTML);
      } else if (req.url === '/layers-advanced') {
        res.end(ADVANCED_LAYERS_HTML);
      } else {
        res.end(FIXTURE_HTML);
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}/`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(tempOutDir, { recursive: true, force: true });
  });

  it('detects cards without data-slot, rejects overflow-clipped buttons, caps div virtual lists, and preserves partial results on navigation error', async ({ task }) => {
    const { results, reportJsonPath, reportHtmlPath } = await scanUrls({
      urls: [baseUrl, 'http://127.0.0.1:1/unreachable-port'],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: tempOutDir,
      captureScreenshots: 'always',
      waitAfterLoadMs: 50,
    });

    expect(results).toHaveLength(2);
    const [okRes, errRes] = results;

    expect(okRes.error).toBeUndefined();
    expect(errRes.error).toBeTruthy();

    const { analysis, screenshotPath } = okRes;
    checkPerformance(task, 'browser.virtual', analysis, 50);
    const rules = analysis.findings.map((f) => f.rule);

    expect(rules).toContain('y-rail-row-misalign');
    expect(rules).toContain('row-height-inconsistent');
    expect(rules).toContain('x-rail-right-drift');
    expect(rules).toContain('pill-text-vertical-asymmetry');

    const pillFinding = analysis.findings.find((f) => f.rule === 'pill-text-vertical-asymmetry')!;
    expect(pillFinding.subject.selector).toContain('pill-uneven');
    expect(pillFinding.opticalMetrics?.topGap).toBeGreaterThan(pillFinding.opticalMetrics?.bottomGap ?? 0);

    // Inner overflow-clipped button must NOT be extracted even though inside browser window height
    expect(analysis.decisions.some((d) => d.selector.includes('clipped-inner-btn'))).toBe(false);

    // 400 hidden nodes + 200 div virtual list items were pruned/capped!
    expect(analysis.perf.prunedSubtrees).toBeGreaterThan(0);
    expect(analysis.perf.virtualItemsSampled).toBeLessThanOrEqual(20);
    expect(analysis.perf.atomsExtracted).toBeLessThan(60);
    expect(analysis.perf.virtualItemsSampled).toBeGreaterThan(0);

    expect(reportJsonPath && existsSync(reportJsonPath)).toBe(true);
    expect(reportHtmlPath && existsSync(reportHtmlPath)).toBe(true);
    expect(screenshotPath && existsSync(screenshotPath)).toBe(true);

    // Zoomed local redline crops must be generated on disk, attached to findings, and embedded side-by-side in HTML
    expect(okRes.crops && okRes.crops.length).toBeGreaterThanOrEqual(2);
    for (const crop of okRes.crops ?? []) {
      expect(existsSync(crop.screenshotPath)).toBe(true);
    }
    expect(analysis.findings.some((f) => Boolean(f.cropScreenshotPath))).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('class="crop-grid"');
    expect(html).toContain('screenshots/crops/');
  }, 30_000);

  it('detects spacing, card padding, overlap, crowded, overflow, horizontal pill & field optical rules end-to-end in Chromium', async () => {
    const extOutDir = resolve(tempOutDir, 'extended');
    const { results, reportHtmlPath } = await scanUrls({
      urls: [`${baseUrl}extended`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: extOutDir,
      captureScreenshots: 'always',
      analyzerOptions: { gridStepPx: 8 },
      waitForReady: page => page.waitForLoadState('load'),
    });

    expect(results).toHaveLength(1);
    const res = results[0];
    expect(res.error).toBeUndefined();
    const rules = new Set(res.analysis.findings.map((f) => f.rule));

    expect(rules.has('sibling-gap-inconsistent')).toBe(true);
    expect(rules.has('card-padding-asymmetry')).toBe(true);
    expect(rules.has('card-padding-inconsistent')).toBe(true);
    expect(rules.has('element-overlap')).toBe(true);
    expect(rules.has('element-crowded')).toBe(true);
    expect(rules.has('content-clipped-or-overflow')).toBe(true);
    expect(rules.has('pill-text-horizontal-asymmetry')).toBe(true);
    expect(rules.has('field-group-text-inset-drift')).toBe(true);
    expect(rules.has('field-text-optical-drift')).toBe(true);
    expect(rules.has('spacing-off-grid')).toBe(true);

    // Web platform must never emit mobile-only rules
    expect(rules.has('safe-area-violation')).toBe(false);
    expect(rules.has('touch-target-too-small')).toBe(false);

    expect(reportHtmlPath && existsSync(reportHtmlPath)).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('spacing:');
    expect(html).toContain('左留白');
  }, 30_000);

  it('safely explores dropdown & tab-panel layers in Chromium, catches popover-anchor-misalign & internal dropdown defects without cross-layer false overlaps', async () => {
    const layerOutDir = resolve(tempOutDir, 'layers');
    const { results, reportHtmlPath } = await scanUrls({
      urls: [`${baseUrl}layers`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: layerOutDir,
      captureScreenshots: 'always',
      exploreLayers: true,
      maxLayersPerPage: 6,
      waitForReady: page => page.waitForLoadState('load'),
    });

    // Base page + dropdown listbox + inactive tab-panel (dangerous "删除账号" button must be skipped!)
    expect(results).toHaveLength(3);
    const [baseRes, dropdownRes, tabRes] = results;

    expect(baseRes.layer?.kind).toBe('base');
    expect(baseRes.layer?.index).toBe(0);

    expect(dropdownRes.layer?.kind).toBe('dropdown');
    expect(dropdownRes.layer?.index).toBe(1);
    expect(dropdownRes.layer?.label).toBe('城市选择');
    expect(dropdownRes.layer?.anchor?.triggerRect).toBeDefined();
    expect(dropdownRes.layer?.anchor?.surfaceRect).toBeDefined();

    // Dropdown layer must catch cross-layer misalignment (-5px) AND internal uneven option gap + option overflow
    const dropdownRules = new Set(dropdownRes.analysis.findings.map((f) => f.rule));
    expect(dropdownRules.has('popover-anchor-misalign')).toBe(true);
    expect(dropdownRules.has('sibling-gap-inconsistent')).toBe(true);
    expect(dropdownRules.has('content-clipped-or-overflow')).toBe(true);
    // Strict layer isolation: underlying base buttons MUST NOT cause false element-overlap inside dropdown
    expect(dropdownRules.has('element-overlap')).toBe(false);
    expect(
      dropdownRes.analysis.decisions.some((d) => d.selector.includes('under-btn-1')),
    ).toBe(false);

    const alignFinding = dropdownRes.analysis.findings.find(
      (f) => f.rule === 'popover-anchor-misalign',
    )!;
    expect(alignFinding.severity).toBe('error');
    expect(Math.abs(alignFinding.deltaPx + 5)).toBeLessThanOrEqual(1);

    // Local redline crops must be produced for the dropdown layer
    expect(dropdownRes.crops && dropdownRes.crops.length).toBeGreaterThanOrEqual(1);
    for (const crop of dropdownRes.crops ?? []) {
      expect(existsSync(crop.screenshotPath)).toBe(true);
    }

    // Tab-panel layer must be explored cleanly with zero false anchor misalign/gap findings
    expect(tabRes.layer?.kind).toBe('tab-panel');
    expect(tabRes.layer?.index).toBe(2);
    expect(tabRes.layer?.label).toBe('高级参数');
    const tabRules = new Set(tabRes.analysis.findings.map((f) => f.rule));
    expect(tabRules.has('popover-anchor-misalign')).toBe(false);
    expect(tabRules.has('popover-anchor-gap')).toBe(false);

    // HTML report must display layer badges for all 3 layers
    expect(reportHtmlPath && existsSync(reportHtmlPath)).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('Layer 0 · base');
    expect(html).toContain('Layer 1 · dropdown · 城市选择');
    expect(html).toContain('Layer 2 · tab-panel · 高级参数');
    expect(html).not.toContain('删除账号');
  }, 30_000);

  it('isolates known overlay pixels for base and opened layers, then restores the page for the next layer', async () => {
    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-pixel-isolation`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 4,
      isolateWatermarks: false,
      waitForReady: page => page.waitForLoadState('load'),
    });

    const base = results.find((result) => result.layer?.kind === 'base');
    const initialOverlay = results.find((result) => result.layer?.label === '遮挡层');
    const nextLayer = results.find((result) => result.layer?.label === '下一层');

    expect(base).toBeDefined();
    expect(initialOverlay).toBeDefined();
    expect(nextLayer).toBeDefined();

    expect(
      base!.analysis.findings.some(
        (finding) =>
          finding.rule === 'low-contrast-text' &&
          finding.subject.selector === '#base-low-contrast',
      ),
    ).toBe(true);
    expect(
      nextLayer!.analysis.findings.some(
        (finding) =>
          finding.rule === 'low-contrast-text' &&
          finding.subject.selector === '#next-low-contrast',
      ),
    ).toBe(true);
  }, 30_000);

  // The static optics fixtures share only the read-only HTTP server. Each scan owns its browser.
  it.concurrent.each([
    ['csp', 1], ['csp', 2], ['ordinary', 1], ['ordinary', 2],
    ['pseudo', 1], ['pseudo', 2], ['direction', 2], ['radial', 2], ['conic', 2],
    ['gradient-mixed', 2], ['gradient-faint', 2],
    ['gradient', 1], ['gradient', 2], ['gradient-parent', 2], ['empty', 2], ['outside', 2],
    ['menu', 1], ['menu', 2], ['listbox', 2], ['popover', 2], ['behind', 2], ['stacked', 2], ['uncertain', 1],
    ['parent', 1], ['parent', 2], ['sibling', 1], ['sibling', 2], ['clear', 1],
  ] as const)('checks actual pixel isolation for %s with a budget of %i', async (mode, limit) => {
    const restored: string[] = [];
    const { results } = await scanUrls({
      urls: [`${baseUrl}optics/${mode}`],
      waitForReady: page => page.waitForLoadState('load'),
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: limit,
      isolateWatermarks: false,
      beforeScan: async page => {
        page.on('console', msg => {
          if (msg.text().startsWith('restored:')) restored.push(msg.text());
        });
      },
    });
    const dialogs = mode === 'csp' || mode === 'ordinary';
    const scrim = ['parent', 'sibling', 'menu', 'listbox', 'popover', 'uncertain'].includes(mode) ||
      mode.startsWith('gradient');
    const foreground = mode === 'listbox' ? 'dropdown' : mode === 'popover' ? 'popover' :
      mode === 'menu' || mode === 'behind' ? 'menu' : 'dialog';
    const skip = mode === 'csp' ? 'layer-isolation-failed' : scrim ? 'backdrop' : undefined;
    expect(results.map(r => r.error)).toEqual(Array(limit + 1).fill(undefined));
    expect(results.map(r => r.layer?.kind)).toEqual(
      ['base', dialogs ? 'dialog' : 'menu', foreground].slice(0, limit + 1));
    expect(results.map(r => r.opticalSkipReason)).toEqual(
      [skip, skip, mode === 'csp' ? skip : undefined].slice(0, limit + 1));
    expect(results[0].analysis.decisions.map(d => d.selector)).toContain('#base-blue');
    expect(results[1].analysis.decisions.map(d => d.selector)).toContain('#blue');
    expect(results[1].analysis.findings.filter(f => f.subject.selector === '#blue' && f.opticalMetrics)).toEqual([]);
    const contrast = results.flatMap(r => r.analysis.findings
      .filter(f => f.rule === 'low-contrast-text').map(f => f.subject.selector));
    expect(contrast).toEqual([
      ...(!skip ? ['#page', '#weak'] : []),
      ...(limit === 2 && mode !== 'csp' ? ['#details'] : []),
    ]);
    expect(restored).toEqual(Array(scrim ? limit - 1 : limit + 1).fill('restored:1:0:0'));
  });

  it('falls back to precise layer pixel cleanup when primary restoration fails', async () => {
    let restoreCalls = 0;
    let primaryRestoreFailed = false;
    let stylePresentBeforeNextLayer = false;

    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-pixel-isolation`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 4,
      isolateWatermarks: false,
      waitForReady: page => page.waitForLoadState('load'),
      beforeScan: async (page) => {
        const originalEvaluate = page.evaluate.bind(page);
        page.evaluate = ((pageFunction: unknown, arg?: unknown) => {
          const functionName =
            typeof pageFunction === 'function' ? pageFunction.name : '';
          if (functionName === 'restoreOtherOverlaySurfacesInBrowser') {
            restoreCalls += 1;
            if (restoreCalls === 2) {
              primaryRestoreFailed = true;
              return Promise.reject(new Error('forced primary layer restore failure')) as never;
            }
          }

          const result = originalEvaluate(pageFunction as never, arg as never);
          if (functionName === 'locateOpenedLayerSurfaceInBrowser' && primaryRestoreFailed) {
            return result.then(async (value) => {
              stylePresentBeforeNextLayer =
                (await page.locator('style[data-lrp-layer-pixel-shield]').count()) > 0;
              return value;
            }) as never;
          }
          return result;
        }) as typeof page.evaluate;
      },
    });

    expect(restoreCalls).toBeGreaterThanOrEqual(2);
    expect(primaryRestoreFailed).toBe(true);
    expect(stylePresentBeforeNextLayer).toBe(false);
    expect(results.some((result) => result.layer?.label === '下一层')).toBe(true);
  }, 30_000);

  it('handles initial visible dialog isolation, nested submenu LIFO discovery, option>button deduplication, strict trigger filtering, and non-Escape recovery', async () => {
    const advOutDir = resolve(tempOutDir, 'layers-advanced');
    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-advanced`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: advOutDir,
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 10,
      waitForReady: page => page.waitForLoadState('load'),
    });

    // 1. Base layer keeps real underlying main page buttons & excludes the initially visible dialog!
    const baseRes = results.find((r) => r.layer?.kind === 'base');
    expect(baseRes).toBeDefined();
    expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('base-underlying-a'))).toBe(true);
    expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('init-dialog-btn'))).toBe(false);

    // Initially visible dialog is scanned as its own isolated layer
    const initDialogRes = results.find(
      (r) => r.layer?.kind === 'dialog' && r.layer.label === '初始公告弹窗',
    );
    expect(initDialogRes).toBeDefined();
    expect(
      initDialogRes!.analysis.decisions.some((d) => d.selector.includes('init-dialog-btn')),
    ).toBe(true);

    // 2. Nested menu -> submenu both discovered & analyzed
    const outerMenuRes = results.find((r) => r.layer?.label === '视图菜单');
    const innerSubRes = results.find((r) => r.layer?.label === '更多列设置');
    expect(outerMenuRes?.layer?.kind).toBe('menu');
    expect(innerSubRes?.layer?.kind).toBe('menu');
    expect(
      innerSubRes!.analysis.decisions.some((d) => d.label.includes('显示编号')),
    ).toBe(true);

    // 3. `listbox > option > button` is NOT double-extracted (only 2 option controls + 1 listbox card = 3 atoms)
    const optBtnRes = results.find((r) => r.layer?.label === '模板选择');
    expect(optBtnRes).toBeDefined();
    const controlDecisions = optBtnRes!.analysis.decisions.filter((d) => d.kind === 'control');
    expect(controlDecisions).toHaveLength(2);

    // 4. Stubborn popover ignoring Escape recovered via trigger toggle so subsequent layer ("排序方式") is still cleanly scanned
    const stubbornRes = results.find((r) => r.layer?.label === '筛选条件');
    const afterStubbornRes = results.find((r) => r.layer?.label === '排序方式');
    expect(stubbornRes).toBeDefined();
    expect(afterStubbornRes).toBeDefined();
    expect(
      afterStubbornRes!.analysis.decisions.some((d) => d.label.includes('按时间')),
    ).toBe(true);

    // 5. Generic `[aria-haspopup="true"]` and dangerous triggers (archive/reset/apply/confirm) MUST NOT be explored
    const exploredLabels = results.map((r) => r.layer?.label ?? '');
    expect(exploredLabels).not.toContain('通用弹层按钮');
    expect(exploredLabels).not.toContain('Archive 项目');
    expect(exploredLabels).not.toContain('重置全部');
    expect(exploredLabels).not.toContain('Apply Changes');
    expect(exploredLabels).not.toContain('确认发布');
  }, 30_000);

  it('isolates alertdialog inside <main> from base layer and keeps initially visible nested dialog > menu strictly disjoint', async () => {
    const nestedInitialServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>AlertDialog & Nested Initial Overlay Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; }
    main { max-width: 960px; margin: 0 auto; position: relative; }
    .btn { height: 36px; border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #fff; padding: 0 14px; }
    .alert-box { position: fixed; left: 40px; top: 140px; width: 280px; background: #fff; border: 1px solid #dc2626; border-radius: 8px; padding: 12px; z-index: 40; }
    .dialog-box { position: fixed; right: 40px; top: 140px; width: 320px; background: #fff; border: 1px solid #94a3b8; border-radius: 8px; padding: 14px; z-index: 50; }
    .nested-menu { margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px; background: #f8fafc; }
    .menu-item { height: 30px; display: flex; align-items: center; padding: 0 8px; margin-bottom: 4px; background: #fff; border-radius: 4px; }
  </style>
</head>
<body>
  <main>
    <div style="display:flex; gap:12px;">
      <button type="button" class="btn" data-testid="main-base-btn">主页面按钮</button>
    </div>

    <!-- Visible alertdialog inside <main>: must be excluded from base and extracted as independent dialog layer -->
    <div role="alertdialog" aria-label="系统警告弹窗" class="alert-box">
      <button type="button" class="btn" data-testid="alertdialog-action">了解风险</button>
    </div>

    <!-- Visible dialog containing visible nested menu: outer dialog MUST NOT duplicate inner menu items -->
    <div role="dialog" aria-label="嵌套菜单弹窗" class="dialog-box">
      <button type="button" class="btn" data-testid="outer-dialog-btn">弹窗操作</button>
      <div role="menu" aria-label="内嵌可见菜单" class="nested-menu">
        <div role="menuitem" class="menu-item" data-testid="nested-menu-item-1">菜单项甲</div>
        <div role="menuitem" class="menu-item" data-testid="nested-menu-item-2">菜单项乙</div>
      </div>
    </div>
  </main>
</body>
</html>`);
    });

    await new Promise<void>((r) => nestedInitialServer.listen(0, '127.0.0.1', () => r()));
    const addr = nestedInitialServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind nested fixture server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        exploreLayers: true,
        maxLayersPerPage: 8,
        waitForReady: page => page.waitForLoadState('load'),
      });

      const baseRes = results.find((r) => r.layer?.kind === 'base');
      const alertRes = results.find(
        (r) => r.layer?.kind === 'dialog' && r.layer.label === '系统警告弹窗',
      );
      const outerDialogRes = results.find(
        (r) => r.layer?.kind === 'dialog' && r.layer.label === '嵌套菜单弹窗',
      );
      const nestedMenuRes = results.find(
        (r) => r.layer?.kind === 'menu' && r.layer.label === '内嵌可见菜单',
      );

      expect(baseRes).toBeDefined();
      expect(alertRes).toBeDefined();
      expect(outerDialogRes).toBeDefined();
      expect(nestedMenuRes).toBeDefined();

      // 1. Base layer keeps main button, excludes alertdialog / dialog / menu buttons
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('main-base-btn'))).toBe(true);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('alertdialog-action'))).toBe(false);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('outer-dialog-btn'))).toBe(false);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(false);

      // alertdialog is its own dialog layer
      expect(alertRes!.analysis.decisions.some((d) => d.selector.includes('alertdialog-action'))).toBe(true);

      // 2. Outer dialog layer contains ONLY its own button, NOT inner menu items (strictly disjoint!)
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('outer-dialog-btn'))).toBe(true);
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(false);
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-2'))).toBe(false);

      // Inner menu layer contains the menu items
      expect(nestedMenuRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(true);
      expect(nestedMenuRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-2'))).toBe(true);
    } finally {
      await new Promise<void>((r) => nestedInitialServer.close(() => r()));
    }
  }, 30_000);

  it('detects layout integrity & optical rules end-to-end in Chromium (block-gap-collapsed, unexpected wrap, page overflow, stretched image, focus-ring-clipped, low contrast, and English report)', async () => {
    const pngSquare = `data:image/png;base64,${encodePng(createPixelImage(120, 120, [37, 99, 235, 255])).toString('base64')}`;
    const p0p3Html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Layout Integrity Integration Fixture</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 40px; font-family: Arial, sans-serif; background: #f1f5f9; color: #0f172a; }
  .top-block {
    background: #fff; border: 1px solid #cbd5e1; border-radius: 10px;
    padding: 14px 20px; width: 900px; height: 64px;
    display: flex; align-items: center; justify-content: space-between;
    margin-bottom: 0; /* BUG: 0px collapsed gap directly onto card below! */
  }
  .below-block {
    background: #fff; border: 1px solid #cbd5e1; border-radius: 10px;
    padding: 18px 20px; width: 900px; margin-bottom: 24px;
  }
  .row { display: flex; align-items: center; gap: 16px; margin-top: 12px; }
  .wrap-btn {
    width: 66px; height: 42px; padding: 4px 8px;
    background: #2563eb; color: #fff; border: none; border-radius: 8px;
    font-size: 13px; line-height: 1.2;
  }
  .low-contrast-pill {
    display: inline-flex; align-items: center; justify-content: center;
    height: 32px; padding: 0 14px; border-radius: 999px;
    background: #f1f5f9; color: #bcc6d4; font-size: 13px;
  }
  .clip-wrap {
    display: inline-flex; overflow: hidden; padding: 0; border-radius: 6px;
  }
  .clip-btn {
    height: 34px; padding: 0 14px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a;
  }
  .stretched-img { width: 180px; height: 60px; display: block; }
  .overflow-bar { width: 1420px; height: 24px; background: #e2e8f0; margin-top: 16px; }
</style>
</head>
<body>
  <main>
    <section class="top-block" data-slot="card">
      <h2>Top Header Block</h2>
      <button type="button" class="clip-btn">Action</button>
    </section>
    <section class="below-block" data-slot="card">
      <h3>Main Content Block</h3>
      <div class="row">
        <button type="button" class="wrap-btn">Save Profile</button>
        <span class="low-contrast-pill">Low Contrast</span>
        <div class="clip-wrap"><button type="button" class="clip-btn">Clipped Focus</button></div>
        <img class="stretched-img" src="${pngSquare}" alt="Stretched Avatar" />
      </div>
    </section>
    <div class="overflow-bar">Overflow Banner</div>
  </main>
</body>
</html>`;

    const p0p3Server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(p0p3Html);
    });
    await new Promise<void>((r) => p0p3Server.listen(0, '127.0.0.1', () => r()));
    const addr = p0p3Server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind layout-integrity server');
    const url = `http://127.0.0.1:${addr.port}/`;
    const tmpOut = await mkdtemp(resolve(tmpdir(), 'caliper-p0p3-en-'));

    try {
      const { results, reportHtmlPath } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir: tmpOut,
        lang: 'en',
        captureScreenshots: 'never',
        checkPillOptical: true,
        waitForReady: page => page.waitForLoadState('load'),
      });

      const findings = results[0].analysis.findings;
      const rules = new Set(findings.map((f) => f.rule));
      expect(rules.has('block-gap-collapsed')).toBe(true);
      expect(rules.has('control-unexpected-wrap')).toBe(true);
      expect(rules.has('horizontal-page-overflow')).toBe(true);
      expect(rules.has('image-aspect-distortion')).toBe(true);
      expect(rules.has('focus-ring-clipped')).toBe(true);
      expect(rules.has('low-contrast-text')).toBe(true);

      // Verify English diagnostic messages & HTML report
      for (const f of findings) {
        expect(/[\u4e00-\u9fff]/.test(f.message)).toBe(false);
      }
      expect(reportHtmlPath).toBeTruthy();
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('Cross-Platform Pixel-Rail');
      expect(html).not.toContain('扫描视图数');
    } finally {
      await new Promise<void>((r) => p0p3Server.close(() => r()));
      await rm(tmpOut, { recursive: true, force: true });
    }
  }, 30_000);

  it('catches text protruding outside cards/cells, table rows spilling out of cards, and silent hard-clipping while exempting valid ellipsis & scrollable table wrappers', async () => {
    const overflowHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Container Text & Row Overflow Fixture</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 40px; font-family: Arial, sans-serif; background: #f8fafc; color: #0f172a; }
  .card {
    background: #fff; border: 1px solid #cbd5e1; border-radius: 10px;
    padding: 16px; width: 320px; margin-bottom: 20px;
  }
  .protruding-text {
    white-space: nowrap; font-size: 14px; margin: 0;
  }
  .silent-clip-box {
    width: 120px; overflow: hidden; white-space: nowrap; font-size: 14px;
  }
  .valid-ellipsis-box {
    width: 120px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 14px;
  }
  .valid-clamp-box {
    width: 180px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-size: 13px; line-height: 1.4;
  }
  table.wide-spill { width: 460px; border-collapse: collapse; }
  table.wide-spill td, table.wide-spill th { border: 1px solid #e2e8f0; padding: 6px 10px; white-space: nowrap; }
  .scroll-wrap { overflow-x: auto; width: 100%; }
</style>
</head>
<body>
  <main>
    <section class="card" id="text-spill-card" data-slot="card">
      <p id="spill-p" class="protruding-text">https://example.com/very-long-unbroken-token-that-protrudes-outside-card-right-edge</p>
    </section>

    <section class="card" id="table-spill-card" data-slot="card">
      <table id="spill-table" class="wide-spill">
        <thead><tr><th>Order ID</th><th>Customer</th><th>Billing Address</th></tr></thead>
        <tbody><tr><td>ORD-9001</td><td>Alice Johnson</td><td>1234 Market Street Suite 900 San Francisco</td></tr></tbody>
      </table>
    </section>

    <section class="card" id="clip-card" data-slot="card">
      <div id="bad-silent-clip" class="silent-clip-box">This text is silently clipped without any ellipsis indicator</div>
      <div id="ok-ellipsis" class="valid-ellipsis-box">This text properly truncates with CSS text-overflow ellipsis</div>
      <div id="ok-line-clamp" class="valid-clamp-box">This multi-line paragraph uses standard webkit-line-clamp to truncate cleanly after two lines without triggering silent clip errors.</div>
    </section>

    <section class="card" id="safe-scroll-card" data-slot="card">
      <div class="scroll-wrap">
        <table id="safe-scroll-table" class="wide-spill">
          <thead><tr><th>ID</th><th>Description</th><th>Extra Column</th></tr></thead>
          <tbody><tr><td>1</td><td>Intentionally horizontally scrollable table</td><td>OK</td></tr></tbody>
        </table>
      </div>
    </section>
  </main>
</body>
</html>`;

    const ovServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(overflowHtml);
    });
    await new Promise<void>((r) => ovServer.listen(0, '127.0.0.1', () => r()));
    const addr = ovServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind overflow server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: false,
        waitForReady: page => page.waitForLoadState('load'),
      });

      const overflows = results[0].analysis.findings.filter(
        (f) => f.rule === 'content-clipped-or-overflow',
      );
      // 1. Text protruding outside #text-spill-card
      expect(overflows.some((f) => f.subject.selector === '#spill-p' && f.anchor.selector === '#text-spill-card')).toBe(true);
      // 2. Wide table spilling out of non-scrolling #table-spill-card
      expect(overflows.some((f) => f.anchor.selector === '#table-spill-card')).toBe(true);
      // 3. Silent hard-clipping without ellipsis on #bad-silent-clip
      expect(overflows.some((f) => f.subject.selector === '#bad-silent-clip')).toBe(true);
      // 4. Anti-false-positive guards: valid ellipsis, valid line-clamp, and overflow-x:auto table wrapper MUST NOT trigger
      expect(overflows.some((f) => f.subject.selector === '#ok-ellipsis')).toBe(false);
      expect(overflows.some((f) => f.subject.selector === '#ok-line-clamp')).toBe(false);
      expect(overflows.some((f) => f.anchor.selector === '#safe-scroll-card')).toBe(false);
    } finally {
      await new Promise<void>((r) => ovServer.close(() => r()));
    }
  }, 30_000);

  it('Wave 1-3 Chromium E2E: MutationObserver watermark shield, RangePicker shell climb, sticky/measure-row table, combobox/dialog placeholder, flush card header, tablist h2, inline aside submenu & fixed status toast', async () => {
    const waveHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>Wave 1-3 Comprehensive E2E Fixture</title>
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  body { margin: 0; background: #f5f7fa; color: #1f2937; display: flex; min-height: 100vh; }
  aside { width: 200px; background: #ffffff; border-right: 1px solid #e5e7eb; padding: 12px 0; flex-shrink: 0; }
  /* W2.3 + TP9: Inline submenu ul[role="menu"] inside aside, same white bg, no border/shadow, asymmetric 14px vs 4px padding */
  aside ul[role="menu"] {
    list-style: none; margin: 0; padding: 8px 4px 8px 14px; background: #ffffff;
  }
  aside ul[role="menu"] li {
    height: 32px; line-height: 32px; padding: 0 8px; font-size: 13px; color: #1f2937; cursor: pointer;
  }
  main { flex: 1; padding: 20px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .topbar { display: flex; align-items: center; justify-content: space-between; height: 48px; }
  .topbar h2 { margin: 0; font-size: 18px; line-height: 26px; }
  [role="tablist"] { display: flex; gap: 16px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
  [role="tab"] { font-size: 14px; color: #374151; padding: 4px 8px; }
  .card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding-bottom: 16px; }
  /* W2.4: Flush full-width gray header bar with proper 14px top/bottom padding over non-flush 16px bottom card */
  .card-flush-head {
    background: #f3f4f6; border-bottom: 1px solid #e5e7eb; padding: 14px 16px;
    font-size: 14px; font-weight: 600; border-radius: 7px 7px 0 0;
  }
  .card-body { padding: 16px 16px 0; display: flex; flex-direction: column; gap: 12px; }
  .filter-row { display: flex; align-items: center; gap: 12px; }
  /* W1.1: Composite 2-input RangePicker shell (32px tall, borderless 22px inner inputs) */
  .range-shell {
    display: inline-flex; align-items: center; gap: 4px; height: 32px; width: 220px;
    border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 8px;
  }
  .range-shell input {
    border: none; background: transparent; outline: none; height: 22px; width: 84px; font-size: 13px; color: #111827;
  }
  /* W1.1 + W1.4 + FP-7: Composite Combobox with borderless inner <input role="combobox"> */
  .combo-shell {
    position: relative; display: inline-flex; align-items: center; height: 32px; width: 160px;
    border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 28px 0 12px;
  }
  .combo-shell input[role="combobox"] {
    border: none; background: transparent; outline: none; height: 22px; width: 100%; font-size: 13px;
  }
  .combo-placeholder {
    position: absolute; left: 12px; color: rgba(0, 0, 0, 0.25); font-size: 13px; pointer-events: none;
  }
  .combo-dropdown {
    display: none; position: fixed; width: 160px; background: #ffffff;
    border: 1px solid #d1d5db; border-radius: 6px; padding: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); z-index: 50;
  }
  .combo-dropdown.open { display: block; }
  .combo-dropdown [role="option"] { height: 28px; line-height: 28px; padding: 0 8px; font-size: 13px; }
  /* W1.4 + W1.6: flex:1 left-aligned dialog picker button with muted placeholder */
  .picker-btn {
    display: inline-flex; align-items: center; justify-content: center; width: 160px; height: 32px;
    border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 10px; font-size: 13px;
  }
  .picker-btn > .picker-txt { flex: 1 1 auto; text-align: start; color: rgba(0, 0, 0, 0.25); }
  .picker-btn > .picker-arrow { width: 12px; height: 12px; color: #9ca3af; }
  /* TP11: Low-contrast red danger link button (MUST still trigger low-contrast-text!) */
  .danger-link-tp11 {
    border: none; background: transparent; color: #ff7875; height: 32px; padding: 0 8px; font-size: 13px; cursor: pointer;
  }
  /* W1.3 + W2.2 + W2.5: Horizontally scrollable table with 0px measure row, sticky right col with ::after 30px shadow, and TP5 real silent clip */
  .tbl-scroll { width: 520px; overflow-x: auto; border: 1px solid #e5e7eb; border-radius: 6px; background: #ffffff; }
  table.data-tbl { width: 760px; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
  table.data-tbl th, table.data-tbl td {
    padding: 8px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #f1f5f9;
    white-space: nowrap; overflow: hidden;
  }
  table.data-tbl tr.measure-row td { height: 0; padding: 0 8px; border: none; font-size: 0; line-height: 0; }
  table.data-tbl th.sticky-r, table.data-tbl td.sticky-r {
    position: sticky; right: 0; background: #ffffff; z-index: 2;
  }
  /* W2.5: 30px decorative ::after shadow that inflates scrollWidth on spacious td "合计" */
  table.data-tbl td.has-decor-shadow { position: relative; }
  table.data-tbl td.has-decor-shadow::after {
    content: ""; position: absolute; top: 0; bottom: 0; left: 100%; width: 30px; pointer-events: none;
    box-shadow: inset 10px 0 8px -8px rgba(0, 0, 0, 0.12);
  }
  .tbl-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e0f2fe; color: #0369a1; font-size: 12px; }
  .tbl-act-btn { height: 24px; padding: 0 8px; border: 1px solid #d1d5db; border-radius: 4px; background: #ffffff; font-size: 12px; color: #111827; }
  /* W2.2: Fixed transient status toast overlapping content area */
  .toast-bubble {
    position: fixed; top: 24px; left: 420px; width: 220px; height: 36px; z-index: 90;
    background: #ffffff; border: 1px solid #e5e7eb; border-radius: 6px; padding: 0 12px;
    display: flex; align-items: center; font-size: 13px; color: #111827;
  }
  /* W1.2: Fullscreen tiled watermark guarded by MutationObserver */
  .wm-overlay {
    position: fixed; inset: 0; pointer-events: none; z-index: 999; background-color: transparent;
    background-repeat: repeat;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='80'%3E%3Ctext x='10' y='45' fill='rgba(0,0,0,0.08)' font-size='14' transform='rotate(-22 60 40)'%3ECONFIDENTIAL%3C/text%3E%3C/svg%3E");
  }
</style>
</head>
<body>
  <div id="wm-shield-target" class="wm-overlay"></div>
  <div id="transient-toast" class="toast-bubble" role="status" aria-live="polite">
    <button type="button" style="height:24px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">撤销</button>
  </div>
  <aside>
    <ul id="inline-submenu" role="menu">
      <li role="menuitem">广告位管理</li>
      <li role="menuitem">底价策略</li>
    </ul>
  </aside>
  <main>
    <div class="topbar">
      <h2 id="page-h2">广告报表中心</h2>
    </div>
    <div role="tablist" aria-label="报表维度">
      <div role="tab" aria-selected="true">综合概览</div>
      <div role="tab" aria-selected="false">渠道明细</div>
    </div>

    <section class="card" id="flush-header-card" data-slot="card">
      <div class="card-flush-head">筛选条件</div>
      <div class="card-body">
        <div class="filter-row">
          <div id="range-picker" class="range-shell">
            <input type="text" value="2026-11-01" aria-label="开始日期" />
            <span>-</span>
            <input type="text" value="2026-11-30" aria-label="结束日期" />
          </div>
          <div id="combo-wrap" class="combo-shell">
            <span class="combo-placeholder">请选择状态</span>
            <input id="combo-input" role="combobox" aria-expanded="false" aria-controls="combo-list" readonly />
          </div>
          <button id="dialog-picker" type="button" class="picker-btn" aria-haspopup="dialog">
            <span class="picker-txt">请选择开发者</span>
            <span class="picker-arrow">▾</span>
          </button>
          <button id="tp11-delete" type="button" class="danger-link-tp11">删除</button>
        </div>

        <div class="tbl-scroll">
          <table id="sticky-tbl" class="data-tbl">
            <thead>
              <tr>
                <th style="width:120px;">汇总</th>
                <th style="width:120px;">预算策略</th>
                <th style="width:200px;">渠道</th>
                <th style="width:200px;">状态</th>
                <th class="sticky-r" style="width:120px;">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr class="measure-row" aria-hidden="true"><td></td><td></td><td></td><td></td><td></td></tr>
              <tr>
                <td id="td-summary-shadow" class="has-decor-shadow">合计</td>
                <td id="td-tp5-clip">下载类预算开启，频控策略已生效</td>
                <td>穿山甲</td>
                <td><span class="tbl-pill">运行中</span></td>
                <td class="sticky-r"><button type="button" class="tbl-act-btn">编辑</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  </main>

  <div id="combo-list" class="combo-dropdown" role="listbox">
    <div role="option">启用中</div>
    <div role="option">已暂停</div>
  </div>

  <script>
    window.__wmMutationCount = 0;
    const wm = document.getElementById('wm-shield-target');
    const obs = new MutationObserver(() => {
      window.__wmMutationCount++;
      wm.style.opacity = '1';
      wm.style.visibility = 'visible';
    });
    obs.observe(wm, { attributes: true, childList: true, subtree: true });

    const comboWrap = document.getElementById('combo-wrap');
    const comboInput = document.getElementById('combo-input');
    const comboList = document.getElementById('combo-list');
    comboInput.addEventListener('click', () => {
      const open = !comboList.classList.contains('open');
      comboList.classList.toggle('open', open);
      comboInput.setAttribute('aria-expanded', String(open));
      if (open) {
        const r = comboWrap.getBoundingClientRect();
        comboList.style.left = r.left + 'px';
        comboList.style.top = (r.bottom + 4) + 'px';
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        comboList.classList.remove('open');
        comboInput.setAttribute('aria-expanded', 'false');
      }
    });
  </script>
</body>
</html>`;

    const waveServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(waveHtml);
    });
    await new Promise<void>((r) => waveServer.listen(0, '127.0.0.1', () => r()));
    const addr = waveServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind wave server');
    const url = `http://127.0.0.1:${addr.port}/`;

    let wmMutationsAfterScan = -1;
    let wmVisibleAfterScan = false;
    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: true,
        isolateWatermarks: true,
        exploreLayers: true,
        maxLayersPerPage: 4,
        waitForReady: page => page.waitForLoadState('load'),
        beforeScan: async (page) => {
          // Verify baseline watermark is present before scan
          await page.waitForSelector('#wm-shield-target');
        },
      });

      const base = results.find((r) => r.layer?.kind === 'base')!;
      expect(base).toBeDefined();
      const baseFindings = base.analysis.findings;

      // W1.1: Dual-input RangePicker climbed into single 32px field -> 0 row-height & 0 sibling-gap FP
      expect(baseFindings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
      expect(baseFindings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

      // W1.3: 0px measure row & sticky column -> 0 table-header-cell-misalign
      expect(baseFindings.filter((f) => f.rule === 'table-header-cell-misalign')).toHaveLength(0);

      // W1.4 + W1.6: Combobox & flex:1 dialog picker placeholder -> 0 low-contrast / 0 pill-horiz FP;
      // TP11 red danger button -> MUST fire low-contrast-text!
      expect(
        baseFindings.some(
          (f) =>
            f.rule === 'low-contrast-text' &&
            (f.subject.selector === '#combo-wrap' || f.subject.selector === '#dialog-picker'),
        ),
      ).toBe(false);
      expect(
        baseFindings.some(
          (f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.selector === '#dialog-picker',
        ),
      ).toBe(false);
      expect(
        baseFindings.some(
          (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#tp11-delete',
        ),
      ).toBe(true);

      // W2.2: Sticky col occlusion & fixed status toast -> 0 element-overlap FP
      expect(baseFindings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

      // W2.4: Flush full-width gray header card -> 0 card-padding-vertical-asymmetry FP
      expect(
        baseFindings.filter(
          (f) => f.rule === 'card-padding-vertical-asymmetry' && f.subject.selector === '#flush-header-card',
        ),
      ).toHaveLength(0);

      // W2.5: td "合计" with ::after 30px shadow -> 0 false clip; TP5 real silent clip -> MUST fire!
      expect(
        baseFindings.some(
          (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#td-summary-shadow',
        ),
      ).toBe(false);
      expect(
        baseFindings.some(
          (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#td-tp5-clip',
        ),
      ).toBe(true);

      // W3.4: h2 above tablist -> 0 heading-proximity-violation
      expect(baseFindings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);

      // W1.1 (FP-7): Opened combobox dropdown layer aligned to outer 160x32 shell -> 0 popover-anchor-misalign
      const dropdownLayer = results.find((r) => r.layer?.kind === 'dropdown');
      expect(dropdownLayer).toBeDefined();
      expect(
        dropdownLayer!.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign'),
      ).toHaveLength(0);

      // W2.3 + TP9: Inline sidebar submenu layer -> 0 surface-boundary-invisible AND catches card-padding-asymmetry (14px vs 4px)
      const submenuLayer = results.find((r) => r.layer?.kind === 'menu');
      expect(submenuLayer).toBeDefined();
      expect(
        submenuLayer!.analysis.findings.filter((f) => f.rule === 'surface-boundary-invisible'),
      ).toHaveLength(0);
      expect(
        submenuLayer!.analysis.findings.filter((f) => f.rule === 'card-padding-asymmetry').length,
      ).toBeGreaterThanOrEqual(1);

      // Verify W1.2 watermark shield zero-mutation & atomic restoration via direct analyzeOpenPage
      const { chromium } = await import('playwright');
      const { analyzeOpenPage } = await import('../src/adapters/web/browser.js');
      const { extractVisualAtomsInBrowser } = await import('../src/adapters/web/programs/extractVisualAtomsInBrowser.js');
      const br = await chromium.launch({ headless: true });
      try {
        const page = await br.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], {
          checkPillOptical: true,
          isolateWatermarks: true,
        });
        const state = await page.evaluate(() => {
          const el = document.getElementById('wm-shield-target')!;
          const cs = window.getComputedStyle(el);
          return {
            mutations: (window as unknown as { __wmMutationCount: number }).__wmMutationCount,
            shieldPresent: document.querySelectorAll('style[data-lrp-wm-shield="1"]').length,
            visible: cs.visibility === 'visible' && Number.parseFloat(cs.opacity) >= 0.99,
          };
        });
        wmMutationsAfterScan = state.mutations;
        wmVisibleAfterScan = state.visible && state.shieldPresent === 0;
      } finally {
        await br.close();
      }
      expect(wmMutationsAfterScan).toBe(0);
      expect(wmVisibleAfterScan).toBe(true);
    } finally {
      await new Promise<void>((r) => waveServer.close(() => r()));
    }
  }, 45_000);

  it('Codex review regressions (H1-H8, M11): sticky top header, split-header 41px shift, fixed role=alert banner, >5000-node ShadowRoot shield, legitimate canvas/svg overlay, AntD watermark count, multi-span placeholder, standalone single-rounded card, and toolbar/3-level wide Select', async () => {
    const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8" />
<style data-lrp-wm-shield="1" id="preexisting-page-shield">
  /* Pre-existing user page style with colliding attribute - MUST NEVER be deleted! */
  .keep-me { outline: 0; }
</style>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, sans-serif; background: #f8fafc; color: #111827; padding: 20px; }
  /* H6: Legitimate fullscreen transparent canvas & svg decoration overlays (NO watermark evidence) */
  #decor-canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 25; background: transparent; }
  #decor-svg { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 24; background: transparent; }
  /* H2: Horizontally scrollable table with ONLY vertical sticky header (top: 0, left/right: auto) */
  .vsticky-wrap { width: 420px; overflow-x: auto; border: 1px solid #e5e7eb; background: #fff; margin-bottom: 16px; }
  table.vsticky { width: 640px; border-collapse: collapse; table-layout: fixed; }
  table.vsticky th { position: sticky; top: 0; background: #f1f5f9; padding: 8px; text-align: left; }
  table.vsticky td { padding: 8px; }
  /* H3: Horizontally scrollable split-header table with genuine 41px shift on a 50px column */
  .split-tbl-wrap { width: 420px; overflow-x: auto; border: 1px solid #e5e7eb; background: #fff; margin-bottom: 16px; }
  table.split-head, table.split-body { width: 560px; border-collapse: collapse; table-layout: fixed; }
  table.split-head th, table.split-body td { padding: 6px 4px; text-align: left; font-size: 12px; }
  /* H4: Persistent fixed form error banner with role="alert" */
  .fixed-form-alert {
    position: fixed; bottom: 16px; left: 24px; width: 380px; height: 48px; z-index: 80;
    background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 0 12px;
    display: flex; align-items: center; justify-content: space-between;
  }
  /* H8: Multi-span combobox placeholder & filled value + muted suffix */
  .combo-h8 {
    display: inline-flex; align-items: center; gap: 6px; width: 220px; height: 32px;
    border: 1px solid #d1d5db; border-radius: 6px; background: #fff; padding: 0 10px; font-size: 13px;
  }
  .combo-h8 input { border: none; background: transparent; outline: none; width: 2px; height: 20px; }
  .muted-txt { color: rgba(0, 0, 0, 0.25); }
  .normal-txt { color: #111827; }
  /* M11: Standalone top-rounded card stuck at 0px above independent full-rounded card */
  .m11-top { width: 360px; height: 64px; background: #fff; border: 1px solid #d1d5db; border-radius: 8px 8px 0 0; padding: 12px; }
  .m11-bot { width: 360px; height: 64px; background: #fff; border: 1px solid #d1d5db; border-radius: 8px; padding: 12px; }
  /* H1a: Horizontal toolbar with borderless input-less combobox + action button (MUST NOT merge!) */
  .toolbar-h1 {
    display: flex; align-items: center; gap: 12px; width: 420px; height: 40px;
    background: #fff; border: 1px solid #e5e7eb; border-radius: 6px; padding: 0 12px; margin: 16px 0;
  }
  .toolbar-combo { display: inline-flex; align-items: center; width: 120px; height: 26px; cursor: pointer; font-size: 13px; }
  .toolbar-btn { width: 80px; height: 28px; border: 1px solid #d1d5db; background: #fff; border-radius: 4px; }
  /* H1b: 3-level nested wide (>520px) AntD-style Select where inner <input> midX is -9px off outer shell */
  .antd-select-wide {
    position: relative; display: inline-flex; align-items: center; width: 620px; height: 32px;
    border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; margin-bottom: 16px;
  }
  .antd-select-selector {
    display: flex; align-items: center; width: 100%; height: 100%; padding: 0 29px 0 11px;
  }
  .antd-select-search { display: flex; flex: 1; height: 100%; align-items: center; }
  .antd-select-search input { border: none; background: transparent; outline: none; width: 100%; height: 24px; font-size: 13px; }
  .popup-dd {
    display: none; position: fixed; background: #fff; border: 1px solid #d1d5db; border-radius: 6px;
    padding: 4px; z-index: 60;
  }
  .popup-dd.open { display: block; }
  .popup-dd [role="option"] { height: 28px; line-height: 28px; padding: 0 8px; font-size: 13px; }
</style>
</head>
<body>
  <canvas id="decor-canvas" width="1280" height="800"></canvas>
  <svg id="decor-svg" viewBox="0 0 1280 800"><line x1="0" y1="400" x2="1280" y2="400" stroke="rgba(0,0,0,0.06)" /></svg>

  <!-- H2: Vertical-only sticky header table -->
  <div class="vsticky-wrap">
    <table id="vsticky-tbl" class="vsticky">
      <thead><tr><th style="width:160px;">名称</th><th style="width:240px;">操作</th><th style="width:240px;">备注</th></tr></thead>
      <tbody><tr><td><button id="vsticky-cell-btn" type="button" style="height:26px;padding:0 8px;">查看详情</button></td><td>正常</td><td>说明</td></tr></tbody>
    </table>
  </div>

  <!-- H3: Horizontally scrollable split-header table with 41px real shift on 50px column #2 -->
  <div class="split-tbl-wrap">
    <table id="split-head-tbl" class="split-head">
      <thead><tr><th style="width:50px;">ID</th><th style="width:50px;">状态</th><th style="width:460px;">描述</th></tr></thead>
    </table>
    <table id="split-body-tbl" class="split-body">
      <tbody><tr><td style="width:91px;">1</td><td style="width:50px;">有效</td><td style="width:419px;">正文内容</td></tr></tbody>
    </table>
  </div>

  <!-- H4: Persistent fixed form role="alert" error banner -->
  <form id="err-form">
    <div id="persistent-form-alert" class="fixed-form-alert" role="alert">
      <span>请修正以下必填项</span>
      <button id="alert-fix-btn" type="button" style="height:26px;padding:0 8px;">定位错误</button>
    </div>
  </form>

  <!-- H8: Multi-span placeholder vs filled value + light-gray unit suffix -->
  <div style="display:flex;gap:12px;margin-bottom:16px;">
    <div id="combo-h8-placeholder" class="combo-h8">
      <span aria-hidden="true">🔍</span>
      <span>▾</span>
      <span class="muted-txt">请选择应用分类</span>
      <input role="combobox" aria-label="应用分类" readonly />
    </div>
    <div id="combo-h8-filled-suffix" class="combo-h8">
      <span class="normal-txt">100</span>
      <span class="muted-txt">元/天</span>
      <input role="combobox" aria-label="日预算" readonly />
    </div>
  </div>

  <!-- M11: Standalone top-rounded card stuck at 0px above independent full-rounded card -->
  <div style="margin-bottom:16px;">
    <div id="m11-card-top" class="m11-top"><p>顶部单侧圆角卡</p></div>
    <div id="m11-card-bot" class="m11-bot"><p>独立圆角卡贴死</p></div>
  </div>

  <!-- H1a: Horizontal toolbar with borderless 0-input combobox + wide button -->
  <div id="toolbar-h1" class="toolbar-h1">
    <div id="toolbar-combo" class="toolbar-combo" role="combobox" aria-expanded="false" aria-controls="toolbar-dd" tabindex="0">按状态筛选</div>
    <button type="button" class="toolbar-btn">导出</button>
  </div>
  <div id="toolbar-dd" class="popup-dd" role="listbox" style="width:120px;">
    <div role="option">全部</div>
    <div role="option">启用</div>
  </div>

  <!-- H1b: 3-level nested wide (>520px) AntD-style Select -->
  <div id="antd-wide-select" class="antd-select-wide">
    <div class="antd-select-selector">
      <span class="antd-select-search">
        <input id="antd-wide-input" role="combobox" aria-label="所属开发者" aria-expanded="false" aria-controls="antd-wide-dd" readonly />
      </span>
    </div>
  </div>
  <div id="antd-wide-dd" class="popup-dd" role="listbox" style="width:620px;">
    <div role="option">开发者 A</div>
    <div role="option">开发者 B</div>
  </div>

  <script>
    const bindPopup = (triggerEl, anchorEl, ddEl) => {
      triggerEl.addEventListener('click', () => {
        const open = !ddEl.classList.contains('open');
        ddEl.classList.toggle('open', open);
        triggerEl.setAttribute('aria-expanded', String(open));
        if (open) {
          const r = anchorEl.getBoundingClientRect();
          ddEl.style.left = r.left + 'px';
          ddEl.style.top = (r.bottom + 4) + 'px';
        }
      });
    };
    bindPopup(
      document.getElementById('toolbar-combo'),
      document.getElementById('toolbar-combo'),
      document.getElementById('toolbar-dd'),
    );
    bindPopup(
      document.getElementById('antd-wide-input'),
      document.getElementById('antd-wide-select'),
      document.getElementById('antd-wide-dd'),
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.popup-dd').forEach((d) => d.classList.remove('open'));
      }
    });
  </script>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind codex review server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      // Part A: Full scan on page with legitimate canvas/svg overlays (0 watermarks) + H1/H2/H3/H4/H8/M11
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: true,
        isolateWatermarks: true,
        exploreLayers: true,
        maxLayersPerPage: 4,
        waitForReady: page => page.waitForLoadState('load'),
      });

      const base = results.find((r) => r.layer?.kind === 'base')!;
      expect(base).toBeDefined();

      // H6: Legitimate fullscreen transparent <canvas> and <svg> MUST NOT be hidden as watermarks
      expect(base.analysis.perf.watermarksIsolated).toBe(0);

      // H2: Pure vertical sticky header (`top: 0`, `left/right: auto`) MUST NOT clip non-sticky body cell buttons
      expect(base.analysis.decisions.some((d) => d.selector === '#vsticky-cell-btn')).toBe(true);

      // H3: Horizontally scrollable split-header 50px column with 41px real shift MUST fire table-header-cell-misalign
      expect(
        base.analysis.findings.some(
          (f) => f.rule === 'table-header-cell-misalign' && Math.abs(f.deltaPx) >= 35,
        ),
      ).toBe(true);

      // H4: Persistent fixed form role="alert" error banner MUST NOT be pruned
      expect(base.analysis.decisions.some((d) => d.selector === '#alert-fix-btn')).toBe(true);

      // M11: Standalone single-sided rounded card sticking at 0px above independent rounded card MUST fire block-gap-collapsed
      expect(
        base.analysis.findings.some(
          (f) => f.rule === 'block-gap-collapsed' && f.subject.selector === '#m11-card-bot',
        ),
      ).toBe(true);

      // H1a & H1b: Both dropdown layers (toolbar 0-input combobox + 3-level wide 620px Select) MUST align with 0 popover-anchor-misalign
      const dropdownLayers = results.filter((r) => r.layer?.kind === 'dropdown');
      expect(dropdownLayers.length).toBeGreaterThanOrEqual(2);
      const toolbarLayer = dropdownLayers.find((dl) => dl.layer?.anchor?.triggerSelector === '#toolbar-combo');
      const wideSelectLayer = dropdownLayers.find((dl) => dl.layer?.anchor?.triggerSelector === '#antd-wide-input');
      expect(toolbarLayer).toBeDefined();
      expect(wideSelectLayer).toBeDefined();
      // H1a: 0-input combobox MUST NOT merge into 420px horizontal toolbar
      expect(toolbarLayer!.layer!.anchor!.triggerRect!.width).toBeLessThanOrEqual(125);
      // H1b: 3-level wide Select MUST climb to 620px outer shell (not stay on ~580px inner <input>)
      expect(wideSelectLayer!.layer!.anchor!.triggerRect!.width).toBeGreaterThanOrEqual(615);
      for (const dl of dropdownLayers) {
        expect(
          dl.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign'),
        ).toHaveLength(0);
      }

      // Part B: Direct Chromium checks for H5 (>5000-node ShadowRoot + pre-existing shield style),
      // H7 (AntD-style position:absolute z-index:9 repeat watermark -> watermarksIsolated >= 1), and H8 (isPlaceholder flags)
      const { chromium } = await import('playwright');
      const { analyzeOpenPage } = await import('../src/adapters/web/browser.js');
      const { extractVisualAtomsInBrowser } = await import('../src/adapters/web/programs/extractVisualAtomsInBrowser.js');
      const br = await chromium.launch({ headless: true });
      try {
        const page = await br.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        // H8: Verify extracted VisualAtom.isPlaceholder directly
        const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
        const h8PlaceholderAtom = extracted.atoms.find((a) => a.selector === '#combo-h8-placeholder');
        const h8FilledSuffixAtom = extracted.atoms.find((a) => a.selector === '#combo-h8-filled-suffix');
        expect(h8PlaceholderAtom?.isPlaceholder).toBe(true);
        expect(h8FilledSuffixAtom?.isPlaceholder).toBeFalsy();

        // Inject 5200 filler nodes + deep ShadowRoot watermark + AntD-style position:absolute z-index:9 repeat watermark
        await page.evaluate(() => {
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 5200; i++) {
            const d = document.createElement('div');
            d.style.display = 'none';
            frag.appendChild(d);
          }
          document.body.appendChild(frag);

          const host = document.createElement('div');
          host.id = 'deep-shadow-wm-host';
          const shadow = host.attachShadow({ mode: 'open' });
          const shadowWm = document.createElement('div');
          shadowWm.style.cssText =
            'position:fixed;inset:0;pointer-events:none;z-index:99;background-color:transparent;background-repeat:repeat;background-image:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");';
          shadow.appendChild(shadowWm);
          document.body.appendChild(host);

          // AntD-style position:absolute; z-index:9; pointer-events:none; background-repeat:repeat; visibility:visible !important
          const antdWrap = document.createElement('div');
          antdWrap.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9;overflow:hidden;';
          const antdWm = document.createElement('div');
          antdWm.setAttribute(
            'style',
            'z-index:9;position:absolute;left:0px;top:0px;width:100%;height:100%;pointer-events:none;background-repeat:repeat;background-image:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");visibility:visible !important;',
          );
          antdWrap.appendChild(antdWm);
          document.body.appendChild(antdWrap);
        });

        const openRes = await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], {
          checkPillOptical: true,
          isolateWatermarks: true,
        });
        // Both deep ShadowRoot watermark (past 5200 nodes) AND AntD absolute z-index:9 watermark MUST be isolated
        expect(openRes.analysis.perf.watermarksIsolated).toBeGreaterThanOrEqual(2);

        const afterState = await page.evaluate(() => {
          const preexisting = document.getElementById('preexisting-page-shield');
          const host = document.getElementById('deep-shadow-wm-host')!;
          const leakedShadowStyles = host.shadowRoot!.querySelectorAll('style[data-lrp-wm-shield]').length;
          const leakedDocStyles = Array.from(
            document.querySelectorAll('style[data-lrp-wm-shield]'),
          ).filter((s) => s.id !== 'preexisting-page-shield').length;
          const registryKeys = Object.keys(
            (window as unknown as { __lrpWmShields?: Record<string, unknown> }).__lrpWmShields ?? {},
          ).length;
          return {
            preexistingIntact: preexisting !== null,
            leakedShadowStyles,
            leakedDocStyles,
            registryKeys,
          };
        });
        expect(afterState.preexistingIntact).toBe(true);
        expect(afterState.leakedShadowStyles).toBe(0);
        expect(afterState.leakedDocStyles).toBe(0);
        expect(afterState.registryKeys).toBe(0);

        // Round-2 review regressions:
        // (1) H6: Fullscreen transparent SVG with 16 rotated low-opacity <g> decorative shapes MUST NOT be hidden by isRotatedTextGrid
        // (2) H4: Fixed role="status" banner containing descendant <form> or [data-error-summary] MUST NOT be pruned
        // (3) H1: 500px bordered form row containing <label> + single borderless combobox input MUST NOT be climbed as trigger shell
        const r2Url = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><body style="margin:0;padding:40px;font-family:sans-serif;background:#fff;">
          <svg id="rot-svg-decor" style="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20;background:transparent;" viewBox="0 0 1280 800">
            ${Array.from({ length: 16 }, (_, i) => `<g style="opacity:0.2;transform:rotate(-20deg);pointer-events:none;"><rect x="${(i % 4) * 300}" y="${Math.floor(i / 4) * 180}" width="40" height="40" fill="#cbd5e1"/></g>`).join('')}
          </svg>
          <div id="fixed-status-with-summary" role="status" aria-live="polite" style="position:fixed;top:16px;right:16px;width:280px;height:56px;background:#fef2f2;border:1px solid #fecaca;display:flex;align-items:center;padding:0 12px;">
            <span data-error-summary="true" style="color:#991b1b;font-size:13px;">Validation summary: 2 errors</span>
            <button id="summary-fix-btn" style="margin-left:auto;height:28px;padding:0 10px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">Fix</button>
          </div>
          <div id="form-row-with-label" style="width:500px;height:44px;border:1px solid #d9d9d9;background:#fff;display:flex;align-items:center;padding:0 12px;gap:16px;">
            <label for="row-combo-inp" style="width:120px;font-size:14px;">Field Label</label>
            <input id="row-combo-inp" role="combobox" aria-expanded="false" aria-controls="row-combo-lb" style="width:200px;height:26px;border:0;outline:none;background:transparent;" />
          </div>
          <div id="row-combo-lb" role="listbox" style="display:none;position:fixed;left:188px;top:92px;width:200px;background:#fff;border:1px solid #d9d9d9;">
            <div role="option" style="padding:6px 10px;">Opt A</div>
          </div>
          <script>
            document.getElementById('row-combo-inp').addEventListener('click', () => {
              const lb = document.getElementById('row-combo-lb');
              const inp = document.getElementById('row-combo-inp');
              const open = lb.style.display === 'block';
              lb.style.display = open ? 'none' : 'block';
              inp.setAttribute('aria-expanded', open ? 'false' : 'true');
            });
          </script>
        </body></html>`)}`;
        await page.goto(r2Url, { waitUntil: 'domcontentloaded' });
        const r2Open = await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], {
          checkPillOptical: true,
          isolateWatermarks: true,
        });
        // H6: rotated <g> decorative SVG must NOT be treated as watermark
        expect(r2Open.analysis.perf.watermarksIsolated).toBe(0);
        // H4: button inside fixed role="status" containing [data-error-summary] must NOT be pruned
        const r2Extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
        expect(r2Extracted.atoms.some((a) => a.selector === '#summary-fix-btn')).toBe(true);
        // H1: combobox inside 500px form row with <label> must NOT climb to the 500px form row
        const r2Scan = await scanUrls({
          urls: [r2Url],
          viewports: [VIEWPORT_PRESETS['13inch']],
          captureScreenshots: 'never',
          exploreLayers: true,
          maxLayersPerPage: 2,
          waitForReady: page => page.waitForLoadState('load'),
        });
        const r2Drop = r2Scan.results.find((r) => r.layer?.kind === 'dropdown');
        expect(r2Drop).toBeDefined();
        expect(r2Drop!.layer?.anchor?.triggerRect?.width).toBeLessThanOrEqual(210);
        expect(
          r2Drop!.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign'),
        ).toHaveLength(0);
      } finally {
        await br.close();
      }
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 45_000);

  it('Real-world desktop & Base UI FP reductions (6 fixes) E2E in Chromium: scrolling listbox popup, specular-lip button, floating corner badge, alignItemWithTrigger Select, right-aligned numeric column & frameless titlebar', async () => {
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Desktop Base UI FP Regression Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    html, body { margin: 0; padding: 0; height: 100%; background: #f3f4f6; color: #0f172a; }
    .app-shell { display: flex; flex-direction: column; height: 800px; width: 1280px; overflow: hidden; }
    /* 6. Frameless 30px desktop titlebar right above <main> inset workspace canvas */
    header.titlebar {
      display: flex; align-items: center; justify-content: flex-end; gap: 6px;
      height: 30px; padding: 0 12px; background: #f3f4f6; flex-shrink: 0;
    }
    .icon-btn {
      position: relative; width: 26px; height: 26px; border-radius: 6px;
      border: 1px solid #e2e8f0; background: #ffffff; color: #334155;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    /* 3. Floating corner counter badge on icon button */
    .corner-badge {
      position: absolute; right: -2px; top: -2px; min-width: 14px; height: 14px;
      padding: 0 3px; border-radius: 999px; background: #dc2626; color: #ffffff;
      font-size: 9px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center;
      pointer-events: none;
    }
    main { flex: 1; min-height: 0; padding: 0 6px 6px 228px; display: flex; flex-direction: column; }
    .inset-canvas {
      flex: 1; min-height: 0; background: #ffffff; border: 1px solid #cbd5e1;
      border-radius: 8px; padding: 16px 20px; display: flex; flex-direction: column; gap: 14px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
    }
    /* 2. Primary button with 1px top specular lip (inset 0 1px 0) */
    .btn-primary-lip {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid transparent;
      background: #4f46e5; color: #ffffff; font-size: 13px; font-weight: 500;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 1px 2px rgba(20, 30, 60, 0.20);
      cursor: pointer;
    }
    /* Negative 2: genuine low-contrast primary button */
    .btn-bad-contrast {
      display: inline-flex; align-items: center; justify-content: center;
      height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid transparent;
      background: #4f46e5; color: #7570e8; font-size: 13px; font-weight: 500;
    }
    .row-actions { display: flex; align-items: center; gap: 12px; }
    /* 1 & 4. Dropdown triggers & popups */
    .trigger-shell {
      width: 240px; height: 32px; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #ffffff; display: inline-flex; align-items: center; justify-content: space-between;
      padding: 0 10px; font-size: 13px; cursor: pointer;
    }
    .scroll-popup {
      display: none; position: fixed; left: 248px; top: 83px; width: 240px;
      max-height: 220px; overflow-y: auto; padding: 4px;
      background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px;
      box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60;
    }
    .scroll-popup.open { display: block; }
    .scroll-empty { padding: 8px 10px; font-size: 12px; color: #64748b; }
    .scroll-list { display: flex; flex-direction: column; gap: 2px; }
    .opt-item {
      height: 32px; padding: 0 10px; border-radius: 4px; display: flex; align-items: center;
      font-size: 13px; color: #0f172a; background: #ffffff; flex-shrink: 0;
    }
    .opt-item[aria-selected="true"] { background: #eef2ff; color: #3730a3; font-weight: 500; }
    /* 4. alignItemWithTrigger Select popup (2nd option aligned directly over trigger at y=47..79) */
    .item-aligned-popup {
      display: none; position: fixed; left: 500px; top: 11px; width: 240px;
      padding: 4px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px;
      box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60;
    }
    .item-aligned-popup.open { display: block; }
    /* Negative 4: genuine buggy popup colliding over an <input> combobox (y=47..79 -> partial overlap at y=62) */
    .bad-overlap-popup {
      display: none; position: fixed; left: 752px; top: 62px; width: 200px;
      padding: 4px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px;
      box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60;
    }
    .bad-overlap-popup.open { display: block; }
    /* 5. Right-aligned numeric table column */
    .data-table { width: 100%; border-collapse: collapse; }
    .data-table th, .data-table td { padding: 8px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    .num-cell { text-align: right; }
    .rate-pill {
      display: inline-flex; align-items: center; justify-content: center;
      height: 22px; padding: 0 8px; border-radius: 999px;
      background: #ecfdf5; color: #065f46; font-size: 12px; font-weight: 500;
    }
    /* Negative 6: two real content cards stuck 0px inside <main> */
    .inner-stuck-wrap { display: flex; flex-direction: column; gap: 0; }
    .inner-card {
      background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px;
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="titlebar">
      <button type="button" id="hdr-notices" class="icon-btn" aria-label="提醒中心">
        <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="#334155"/></svg>
        <span aria-hidden="true" class="corner-badge">6</span>
      </button>
    </header>
    <main>
      <div class="inset-canvas" data-testid="app-inset-canvas">
        <div class="row-actions">
          <button type="button" id="city-combo-trigger" class="trigger-shell" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="city-listbox" aria-label="选择参保城市">北京市</button>
          <button type="button" id="year-select-trigger" class="trigger-shell" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="year-listbox" aria-label="选择年度">2026 年度</button>
          <input id="bad-combo-input" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="bad-listbox" aria-label="异常遮挡输入" value="上海" style="width:200px;height:32px;border:1px solid #cbd5e1;border-radius:6px;padding:0 10px;background:#fff;" />
          <button type="button" id="primary-lip-btn" class="btn-primary-lip">保存邮箱配置</button>
          <button type="button" id="bad-contrast-btn" class="btn-bad-contrast">低对比主按钮</button>
        </div>

        <table class="data-table">
          <thead><tr><th>员工</th><th class="num-cell">出勤率</th></tr></thead>
          <tbody>
            <tr><td>张明</td><td class="num-cell"><span class="rate-pill" id="rate-100">100.00%</span></td></tr>
            <tr><td>李华</td><td class="num-cell"><span class="rate-pill" id="rate-97">97.10%</span></td></tr>
            <tr><td>王芳</td><td class="num-cell"><span class="rate-pill" id="rate-100b">100.00%</span></td></tr>
          </tbody>
        </table>

        <div class="inner-stuck-wrap">
          <section id="real-stuck-top" class="inner-card" data-slot="card">
            <div style="font-weight:600;">区块一</div>
            <div style="font-size:12px;color:#64748b;">正文内容 A</div>
          </section>
          <section id="real-stuck-bot" class="inner-card" data-slot="card">
            <div style="font-weight:600;">区块二</div>
            <div style="font-size:12px;color:#64748b;">正文内容 B</div>
          </section>
        </div>
      </div>
    </main>
  </div>

  <!-- 1. Scrolling Popup (220px tall, completely in viewport) wrapping tall unclipped role="listbox" (~700px) -->
  <div id="city-popup" class="scroll-popup" data-floating-popup="true">
    <div class="scroll-empty">搜索城市结果</div>
    <div id="city-listbox" class="scroll-list" role="listbox" aria-label="参保城市列表">
      ${Array.from({ length: 22 }, (_, i) => `<div role="option" class="opt-item">城市选项 ${i + 1}</div>`).join('')}
    </div>
  </div>

  <!-- 4. alignItemWithTrigger Select popup: 2nd option ("2026 年度") sits directly over #year-select-trigger -->
  <div id="year-popup" class="item-aligned-popup" data-floating-popup="true">
    <div id="year-listbox" role="listbox" aria-label="年度列表">
      <div role="option" class="opt-item" aria-selected="false">2025 年度</div>
      <div role="option" class="opt-item" aria-selected="true" data-selected="">2026 年度</div>
      <div role="option" class="opt-item" aria-selected="false">2027 年度</div>
    </div>
  </div>

  <!-- Negative 4: Buggy popup overlapping half of #bad-combo-input -->
  <div id="bad-popup" class="bad-overlap-popup" data-floating-popup="true">
    <div id="bad-listbox" role="listbox" aria-label="异常列表">
      <div role="option" class="opt-item">上海</div>
      <div role="option" class="opt-item">杭州</div>
    </div>
  </div>

  <script>
    const wire = (trigId, popId) => {
      const t = document.getElementById(trigId);
      const p = document.getElementById(popId);
      t.addEventListener('click', () => {
        const next = !p.classList.contains('open');
        p.classList.toggle('open', next);
        t.setAttribute('aria-expanded', next ? 'true' : 'false');
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          p.classList.remove('open');
          t.setAttribute('aria-expanded', 'false');
        }
      });
    };
    wire('city-combo-trigger', 'city-popup');
    wire('year-select-trigger', 'year-popup');
    wire('bad-combo-input', 'bad-popup');
  </script>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: true,
        exploreLayers: true,
        maxLayersPerPage: 5,
        waitForReady: page => page.waitForLoadState('load'),
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      const baseFindings = base!.analysis.findings;

      // Fix 2: Specular-lip primary button (#primary-lip-btn) has ZERO optical/contrast/clipping findings,
      // while genuine low-contrast button (#bad-contrast-btn) STILL fires low-contrast-text!
      expect(baseFindings.filter((f) => f.subject.selector === '#primary-lip-btn')).toHaveLength(0);
      expect(
        baseFindings.some(
          (f) => f.subject.selector === '#bad-contrast-btn' && f.rule === 'low-contrast-text',
        ),
      ).toBe(true);

      // Fix 3: Icon button with floating corner badge (#hdr-notices) has ZERO optical asymmetry findings!
      expect(baseFindings.filter((f) => f.subject.selector === '#hdr-notices')).toHaveLength(0);

      // Fix 5: Right-aligned numeric column (#rate-97 vs #rate-100) has ZERO x-rail-left-drift!
      expect(
        baseFindings.some(
          (f) => f.subject.selector === '#rate-97' && f.rule === 'x-rail-left-drift',
        ),
      ).toBe(false);

      // Fix 6: Frameless <header> titlebar above <main> inset canvas has ZERO block-gap-collapsed,
      // while genuine stuck content cards inside <main> (#real-stuck-top / #real-stuck-bot) STILL fire!
      expect(
        baseFindings.some(
          (f) => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#hdr-notices',
        ),
      ).toBe(false);
      expect(
        baseFindings.some(
          (f) =>
            f.rule === 'block-gap-collapsed' &&
            f.anchor.selector === '#real-stuck-top' &&
            f.subject.selector === '#real-stuck-bot',
        ),
      ).toBe(true);

      // Fix 1: Scrolling listbox inside max-height:220px overflow-y:auto Popup has ZERO
      // popover-viewport-overflow and ZERO popover-anchor-gap!
      const cityLayer = results.find((r) => r.layer?.label === '选择参保城市');
      expect(cityLayer).toBeDefined();
      expect(cityLayer!.layer!.anchor!.surfaceRect.height).toBeLessThanOrEqual(225);
      expect(
        cityLayer!.analysis.findings.filter(
          (f) => f.rule === 'popover-viewport-overflow' || f.rule === 'popover-anchor-gap',
        ),
      ).toHaveLength(0);

      // Fix 4: alignItemWithTrigger Select ("选择年度") has ZERO popover-anchor-gap overlap error,
      // while buggy colliding popup over <input> ("异常遮挡输入") STILL fires popover-anchor-gap error!
      const yearLayer = results.find((r) => r.layer?.label === '选择年度');
      expect(yearLayer).toBeDefined();
      expect(yearLayer!.layer!.anchor!.alignedWithTriggerItem).toBe(true);
      expect(
        yearLayer!.analysis.findings.filter((f) => f.rule === 'popover-anchor-gap'),
      ).toHaveLength(0);

      const badLayer = results.find((r) => r.layer?.label === '异常遮挡输入');
      expect(badLayer).toBeDefined();
      expect(
        badLayer!.analysis.findings.some(
          (f) => f.rule === 'popover-anchor-gap' && f.severity === 'error',
        ),
      ).toBe(true);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 30_000);

  it('PR #1 review negative regressions in Chromium: shared initial overlay shell dedup, base-layer pruning of card-slotted overlay shells, positioned icon not masked as floatingBadgeRects, and right-overflowing text not marked isRightAlignedText', async () => {
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>PR #1 Review Negative Regressions</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    html, body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    /* 1. Shared 220x80 fixed shell wrapping BOTH role="listbox" and role="menu" */
    #shared-shell {
      position: fixed; left: 40px; top: 260px; width: 220px; height: 80px;
      overflow-y: auto; background: #ffffff; border: 1px solid #cbd5e1;
      border-radius: 8px; padding: 4px; z-index: 40;
    }
    /* 2. 220x80 overflow:hidden data-slot="card" fixed shell wrapping role="listbox" */
    #card-shell {
      position: fixed; left: 300px; top: 260px; width: 220px; height: 80px;
      overflow: hidden; background: #ffffff; border: 1px solid #cbd5e1;
      border-radius: 8px; padding: 4px; z-index: 40;
    }
    .ov-item {
      height: 28px; padding: 0 8px; display: flex; align-items: center;
      font-size: 13px; color: #0f172a;
    }
    /* 3. 100x32 button with normal absolute left icon (left:-1px, top:6px, 16x16) */
    #icon-pos-btn {
      position: relative; width: 100px; height: 32px; padding-left: 22px;
      border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff;
      color: #0f172a; font-size: 13px; display: inline-flex; align-items: center;
    }
    #normal-abs-icon {
      position: absolute; left: -1px; top: 6px; width: 16px; height: 16px;
      display: inline-flex; align-items: center; justify-content: center;
    }
    /* 4. Right-aligned container whose child overflows to the right */
    .right-box {
      margin-top: 20px; width: 100px; padding-right: 4px; text-align: right;
      border: 1px solid #cbd5e1; background: #ffffff;
    }
    #overflow-right-pill {
      display: inline-block; width: 160px; height: 24px; line-height: 24px;
      background: #e0f2fe; color: #0369a1; border-radius: 999px; font-size: 12px;
      white-space: nowrap;
    }
    /* 4b. Subtle 4px right overflow (within 1-8px band): box inner width is 94px, pill is 98px -> +4px past inner right */
    #overflow-right-4px-pill {
      display: inline-block; width: 98px; height: 24px; line-height: 24px;
      background: #e0f2fe; color: #0369a1; border-radius: 999px; font-size: 12px;
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <main>
    <button type="button" id="icon-pos-btn">
      <span id="normal-abs-icon" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="#334155"/></svg>
      </span>
      普通按钮
    </button>

    <div class="right-box">
      <span id="overflow-right-pill">超出容器右边界的长文本</span>
    </div>
    <div class="right-box">
      <span id="overflow-right-4px-pill">微溢出四像素</span>
    </div>
  </main>

  <div id="shared-shell">
    <div id="shared-listbox" role="listbox" aria-label="共享壳列表">
      <div role="option" class="ov-item">列表项 A</div>
      <div role="option" class="ov-item">列表项 B</div>
      <div role="option" class="ov-item">列表项 C</div>
    </div>
    <div id="shared-menu" role="menu" aria-label="共享壳菜单">
      <div role="menuitem" class="ov-item">菜单项 X</div>
      <div role="menuitem" class="ov-item">菜单项 Y</div>
    </div>
  </div>

  <div id="card-shell" data-slot="card">
    <div id="card-shell-listbox" role="listbox" aria-label="卡片壳下拉">
      <div role="option" class="ov-item">选项一</div>
      <div role="option" class="ov-item">选项二</div>
      <div role="option" class="ov-item">选项三</div>
      <div role="option" class="ov-item">选项四</div>
    </div>
  </div>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { extractVisualAtomsInBrowser } = await import('../src/adapters/web/programs/extractVisualAtomsInBrowser.js');
      let extractedBaseAtoms: Awaited<ReturnType<typeof extractVisualAtomsInBrowser>>['atoms'] = [];
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: false,
        exploreLayers: true,
        maxLayersPerPage: 6,
        waitForReady: page => page.waitForLoadState('load'),
        beforeScan: async (page) => {
          const ext = await page.evaluate(extractVisualAtomsInBrowser, { excludeOverlays: true });
          extractedBaseAtoms = ext.atoms;
        },
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      const overlayLayers = results.filter((r) => r.layer && r.layer.kind !== 'base');

      // 1. Shared 220x80 fixed shell (#shared-shell) containing both listbox and menu MUST be
      //    deduplicated to a single non-empty overlay layer (total 2 overlay layers: #shared-shell + #card-shell).
      expect(overlayLayers).toHaveLength(2);
      for (const ov of overlayLayers) {
        expect(ov.analysis.decisions.length).toBeGreaterThan(0);
      }
      const sharedShellLayers = overlayLayers.filter((ov) =>
        ov.analysis.decisions.some((d) => d.selector === '#shared-shell'),
      );
      expect(sharedShellLayers).toHaveLength(1);

      // 2. #card-shell (220x80 overflow:hidden data-slot="card" wrapping listbox) MUST be strictly
      //    pruned from base layer decisions and appear ONLY in its own overlay layer!
      expect(base!.analysis.decisions.some((d) => d.selector === '#card-shell')).toBe(false);
      expect(base!.analysis.decisions.some((d) => d.selector === '#shared-shell')).toBe(false);
      const cardShellLayers = overlayLayers.filter((ov) =>
        ov.analysis.decisions.some((d) => d.selector === '#card-shell'),
      );
      expect(cardShellLayers).toHaveLength(1);

      // 3. 100x32 button with normal absolute icon (left:-1px, top:6px, 16x16) MUST NOT produce floatingBadgeRects!
      const iconBtnAtom = extractedBaseAtoms.find((a) => a.selector === '#icon-pos-btn');
      expect(iconBtnAtom).toBeDefined();
      expect(iconBtnAtom!.floatingBadgeRects).toBeUndefined();

      // 4. Right-overflowing pills (both large overflow and subtle 4px overflow in 1-8px band)
      //    inside a right-aligned parent MUST NOT be marked isRightAlignedText=true!
      const overflowAtom = extractedBaseAtoms.find((a) => a.selector === '#overflow-right-pill');
      expect(overflowAtom).toBeDefined();
      expect(overflowAtom!.isRightAlignedText).not.toBe(true);
      const overflow4pxAtom = extractedBaseAtoms.find(
        (a) => a.selector === '#overflow-right-4px-pill',
      );
      expect(overflow4pxAtom).toBeDefined();
      expect(overflow4pxAtom!.isRightAlignedText).not.toBe(true);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 30_000);

  it('Blocker 5: bounds DOM traversal on 5,000-SVG buttons and 5,000-row tables without full querySelectorAll materialization', async () => {
    const { chromium } = await import('playwright');
    const { extractVisualAtomsInBrowser } = await import(
      '../src/adapters/web/programs/extractVisualAtomsInBrowser.js'
    );
    const br = await chromium.launch({ headless: true });
    try {
      const page = await br.newPage({ viewport: { width: 1280, height: 800 } });
      await page.setContent(`<!doctype html>
        <style>
          body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; }
          #svg-btn { display: inline-flex; align-items: center; width: 160px; height: 32px; overflow: hidden; }
          #svg-btn svg { width: 10px; height: 10px; flex-shrink: 0; }
          .tbl-wrap { width: 400px; height: 220px; overflow: auto; }
          table { width: 640px; border-collapse: collapse; }
          th, td { padding: 4px 8px; white-space: nowrap; }
          th:first-child, td:first-child { position: sticky; left: 0; background: #fff; }
        </style>
        <button id="svg-btn">Rating</button>
        <div class="tbl-wrap">
          <table id="big-tbl">
            <thead><tr><th>Col 1</th><th>Col 2</th><th>Col 3</th></tr></thead>
            <tbody id="big-tbody"></tbody>
          </table>
        </div>
        <script>
          const btn = document.getElementById('svg-btn');
          const svgFrag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            s.setAttribute('viewBox', '0 0 10 10');
            svgFrag.appendChild(s);
          }
          btn.appendChild(svgFrag);

          const tb = document.getElementById('big-tbody');
          const rowFrag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>R' + i + '</td><td>V' + i + '</td><td>X</td>';
            rowFrag.appendChild(tr);
          }
          tb.appendChild(rowFrag);

          // Instrument querySelectorAll on #svg-btn and #big-tbl to verify zero full-list materialization
          window.__qsaViolations = [];
          const origQsa = Element.prototype.querySelectorAll;
          Element.prototype.querySelectorAll = function(sel) {
            if (
              (this.id === 'svg-btn' && sel === 'svg') ||
              (this.id === 'big-tbl' && sel.includes('tbody tr'))
            ) {
              window.__qsaViolations.push({ id: this.id, sel });
            }
            return origQsa.call(this, sel);
          };
        </script>
      `);
      const extracted = await page.evaluate(extractVisualAtomsInBrowser, { maxRowsPerTable: 20 });
      const violations = await page.evaluate(
        () => (window as unknown as { __qsaViolations: unknown[] }).__qsaViolations,
      );
      expect(violations).toEqual([]);
      expect(extracted.atoms.some((a) => a.selector === '#svg-btn')).toBe(true);
      expect(extracted.stats.extractTimeMs).toBeLessThan(1500);

      // Edge Cases 3 & 4a: SVG <text> stars, 257-space-padded stars, and 5,000 empty <tbody> elements
      await page.setContent(`<!doctype html>
        <style>
          body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; }
          button { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; margin-right: 12px; }
          .tbl-wrap { width: 400px; height: 200px; overflow: auto; margin-top: 16px; }
          table { width: 640px; border-collapse: collapse; }
          th, td { padding: 4px 8px; }
          th:first-child, td:first-child { position: sticky; left: 0; background: #fff; }
        </style>
        <button id="svg-text-stars">Rate <svg width="48" height="16"><text y="12">★★★</text></svg></button>
        <button id="ws-padded-stars"></button>
        <button id="plain-rate">Rate</button>
        <div class="tbl-wrap"><table id="empty-bodies-tbl"></table></div>
        <script>
          document.getElementById('ws-padded-stars').textContent = 'Rate' + ' '.repeat(257) + '★★★';
          const tbl = document.getElementById('empty-bodies-tbl');
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            frag.appendChild(document.createElement('tbody'));
          }
          const dataBody = document.createElement('tbody');
          dataBody.innerHTML = '<tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr>';
          frag.appendChild(dataBody);
          tbl.appendChild(frag);

          window.__tbodyRowsReads = 0;
          const desc = Object.getOwnPropertyDescriptor(HTMLTableSectionElement.prototype, 'rows');
          Object.defineProperty(HTMLTableSectionElement.prototype, 'rows', {
            configurable: true,
            get() {
              window.__tbodyRowsReads++;
              return desc.get.call(this);
            },
          });
        </script>
      `);
      const edgeExtracted = await page.evaluate(extractVisualAtomsInBrowser, { maxRowsPerTable: 20 });
      const rowsReads = await page.evaluate(
        () => (window as unknown as { __tbodyRowsReads: number }).__tbodyRowsReads,
      );
      expect(edgeExtracted.atoms.find((a) => a.selector === '#svg-text-stars')?.isRatingBadge).toBe(true);
      expect(edgeExtracted.atoms.find((a) => a.selector === '#ws-padded-stars')?.isRatingBadge).toBe(true);
      expect(edgeExtracted.atoms.find((a) => a.selector === '#plain-rate')?.isRatingBadge).not.toBe(true);
      expect(rowsReads).toBeLessThanOrEqual(40);
    } finally {
      await br.close();
    }
  }, 30_000);
});
