import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';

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
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/extended') {
        res.end(EXTENDED_RULES_HTML);
      } else if (req.url === '/layers') {
        res.end(MULTI_LAYER_HTML);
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

  it('detects cards without data-slot, rejects overflow-clipped buttons, caps div virtual lists, and preserves partial results on navigation error', async () => {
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
    expect(analysis.perf.analysisTimeMs).toBeLessThan(50);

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
      waitAfterLoadMs: 50,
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
      waitAfterLoadMs: 50,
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

  it('handles initial visible dialog isolation, nested submenu LIFO discovery, option>button deduplication, strict trigger filtering, and non-Escape recovery', async () => {
    const advOutDir = resolve(tempOutDir, 'layers-advanced');
    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-advanced`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: advOutDir,
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 10,
      waitAfterLoadMs: 50,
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
        waitAfterLoadMs: 30,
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
    const svgSquare = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#2563eb"/></svg>')}`;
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
        <img class="stretched-img" src="${svgSquare}" alt="Stretched Avatar" />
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
        waitAfterLoadMs: 30,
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
        waitAfterLoadMs: 30,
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
});
