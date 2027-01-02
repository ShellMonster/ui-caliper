import { afterAll, describe, expect, it } from 'vitest';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import { closeSharedBrowser, runBatchStaticCases } from '../../kit/browser-pool/index.js';
import { expectCleanWithExecutionProof } from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'phase-b-desktop',
  label: 'Phase B Desktop 1280x800',
  width: 1280,
  height: 800,
};

const BASE_CSS =
  '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, sans-serif; font-size: 14px; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Phase B Real Chromium E2E Regressions (#7, #5, #12, #6)', () => {
  it('#7 sticky-column-mid-clip: split-header overflow:hidden + overflow-x:auto body (32px header clip & body fallback) TP vs clean & static HN', async () => {
    const results = await runBatchStaticCases(
      [
        {
          // Split-header architecture: header table inside overflow:hidden, body table inside overflow-x:auto.
          // Total table width 1120px inside 1000px container; right sticky column (120px) sits at x=912..1032
          // and slices ~32px into th#sliced-settlement (left=854..944, text "结算金额(元)" extends past 912).
          id: 'split-sticky-header-tp',
          html: `<div style="padding:32px;">
            <div id="split-grid" style="width:1000px;border:1px solid #cbd5e1;background:#fff;">
              <div id="hdr-clip" style="width:1000px;overflow:hidden;">
                <table id="hdr-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <thead>
                    <tr>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">渠道名称</th>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">媒体主体</th>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">结算周期</th>
                      <th style="width:160px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">账单状态</th>
                      <th style="width:122px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">预估收入</th>
                      <th id="sliced-settlement" style="width:90px;height:44px;padding:0 8px;text-align:left;white-space:nowrap;background:#fafafa;">结算金额(元)</th>
                      <th style="width:88px;height:44px;padding:0 8px;text-align:left;white-space:nowrap;background:#fafafa;">税率</th>
                      <th id="pin-op-hdr" style="width:120px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#fafafa;z-index:2;border-left:1px solid #cbd5e1;">操作</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div id="body-scroll" style="width:1000px;overflow-x:auto;">
                <table id="body-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <tbody>
                    <tr aria-hidden="true" style="height:0;font-size:0;"><td colspan="8" style="padding:0;height:0;"></td></tr>
                    <tr>
                      <td style="width:180px;height:44px;padding:0 12px;">渠道A</td>
                      <td style="width:180px;height:44px;padding:0 12px;">SSP 脱敏数据</td>
                      <td style="width:180px;height:44px;padding:0 12px;">2026-03</td>
                      <td style="width:160px;height:44px;padding:0 12px;">待初审</td>
                      <td style="width:122px;height:44px;padding:0 12px;">102.40</td>
                      <td style="width:90px;height:44px;padding:0 8px;text-align:right;">81.75</td>
                      <td style="width:88px;height:44px;padding:0 8px;">6%</td>
                      <td style="width:120px;height:44px;padding:0 12px;position:sticky;right:0;background:#ffffff;z-index:2;border-left:1px solid #cbd5e1;">审核</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>`,
        },
        {
          // Short left-aligned header "金额" does NOT reach pinEdge (x=912),
          // while first-row right-aligned numeric cell "81.75" IS bisected by sticky right td!
          id: 'split-sticky-body-fallback-tp',
          html: `<div style="padding:32px;">
            <div style="width:1000px;border:1px solid #cbd5e1;background:#fff;">
              <div style="width:1000px;overflow:hidden;">
                <table id="fb-hdr-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <thead>
                    <tr>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">渠道</th>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">媒体</th>
                      <th style="width:180px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">周期</th>
                      <th style="width:160px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">状态</th>
                      <th style="width:122px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">预估</th>
                      <th id="short-hdr" style="width:90px;height:44px;padding:0 8px;text-align:left;white-space:nowrap;background:#fafafa;">金额</th>
                      <th style="width:88px;height:44px;padding:0 8px;text-align:left;white-space:nowrap;background:#fafafa;">税率</th>
                      <th style="width:120px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#fafafa;z-index:2;border-left:1px solid #cbd5e1;">操作</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div style="width:1000px;overflow-x:auto;">
                <table id="fb-body-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <tbody>
                    <tr>
                      <td style="width:180px;height:44px;padding:0 12px;">渠道A</td>
                      <td style="width:180px;height:44px;padding:0 12px;">SSP 数据</td>
                      <td style="width:180px;height:44px;padding:0 12px;">2026-03</td>
                      <td style="width:160px;height:44px;padding:0 12px;">待审</td>
                      <td style="width:122px;height:44px;padding:0 12px;">102.40</td>
                      <td id="sliced-num-td" style="width:90px;height:44px;padding:0 6px;text-align:right;white-space:nowrap;">18,881.75</td>
                      <td style="width:88px;height:44px;padding:0 8px;">6%</td>
                      <td id="pin-op-td" style="width:120px;height:44px;padding:0 12px;position:sticky;right:0;background:#ffffff;z-index:2;border-left:1px solid #cbd5e1;">审核</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>`,
        },
        {
          // Clean split-header table: sticky column edge falls purely in blank whitespace
          id: 'split-sticky-clean-hn',
          html: `<div style="padding:32px;">
            <div style="width:960px;border:1px solid #cbd5e1;background:#fff;">
              <div style="width:960px;overflow:hidden;">
                <table id="clean-hdr-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <thead>
                    <tr>
                      <th style="width:200px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">名称</th>
                      <th style="width:200px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">状态</th>
                      <th style="width:200px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">说明</th>
                      <th style="width:240px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">日期</th>
                      <th style="width:160px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">备注</th>
                      <th style="width:120px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#fafafa;z-index:2;border-left:1px solid #cbd5e1;">操作</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div style="width:960px;overflow-x:auto;">
                <table id="clean-body-tbl" style="width:1120px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                  <tbody>
                    <tr>
                      <td style="width:200px;height:44px;padding:0 12px;">条目A</td>
                      <td style="width:200px;height:44px;padding:0 12px;">正常</td>
                      <td style="width:200px;height:44px;padding:0 12px;">详情</td>
                      <td style="width:240px;height:44px;padding:0 12px;">2026-03</td>
                      <td style="width:160px;height:44px;padding:0 12px;">无</td>
                      <td style="width:120px;height:44px;padding:0 12px;position:sticky;right:0;background:#ffffff;z-index:2;border-left:1px solid #cbd5e1;">查看</td>
                    </tr>
                    <tr>
                      <td style="width:200px;height:44px;padding:0 12px;">条目B</td>
                      <td style="width:200px;height:44px;padding:0 12px;">正常</td>
                      <td style="width:200px;height:44px;padding:0 12px;">详情</td>
                      <td style="width:240px;height:44px;padding:0 12px;">2026-03</td>
                      <td style="width:160px;height:44px;padding:0 12px;">无</td>
                      <td style="width:120px;height:44px;padding:0 12px;position:sticky;right:0;background:#ffffff;z-index:2;border-left:1px solid #cbd5e1;">查看</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>`,
        },
        {
          // Static non-scrollable overflow:hidden table WITHOUT a paired scrollable body -> 0 FP
          id: 'static-overflow-hidden-hn',
          html: `<div style="padding:32px;">
            <h3 id="static-title" style="font-size:16px;margin-bottom:12px;">静态展示表</h3>
            <div style="width:420px;overflow:hidden;border:1px solid #cbd5e1;background:#fff;">
              <table id="static-tbl" style="width:540px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                <thead>
                  <tr>
                    <th style="width:200px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;background:#fafafa;">静态名称</th>
                    <th style="width:140px;height:44px;padding:0 8px;text-align:left;white-space:nowrap;background:#fafafa;">超长静态表头文案</th>
                    <th style="width:200px;height:44px;padding:0 12px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#fafafa;">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style="width:200px;height:44px;padding:0 12px;">静态行1</td>
                    <td style="width:140px;height:44px;padding:0 8px;">静态内容</td>
                    <td style="width:200px;height:44px;padding:0 12px;position:sticky;right:0;background:#fff;">查看</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, extendedChecks: true },
      },
    );

    const headerClipFindings = results
      .get('split-sticky-header-tp')!
      .analysis.findings.filter((f) => f.rule === 'sticky-column-mid-clip');
    expect(headerClipFindings).toHaveLength(1);
    expect(headerClipFindings[0].severity).toBe('error');
    expect(headerClipFindings[0].subject.selector).toContain('#sliced-settlement');
    expect(headerClipFindings[0].anchor.selector).toContain('#pin-op-hdr');
    expect(headerClipFindings[0].deltaPx).toBeGreaterThan(2);

    const bodyFallbackFindings = results
      .get('split-sticky-body-fallback-tp')!
      .analysis.findings.filter((f) => f.rule === 'sticky-column-mid-clip');
    expect(bodyFallbackFindings).toHaveLength(1);
    expect(bodyFallbackFindings[0].severity).toBe('error');
    expect(bodyFallbackFindings[0].subject.selector).toContain('#sliced-num-td');
    expect(bodyFallbackFindings[0].anchor.selector).toContain('#pin-op-td');

    expectCleanWithExecutionProof(results.get('split-sticky-clean-hn')!.analysis, {
      expectedTargets: ['#clean-body-tbl'],
      forbidRules: ['sticky-column-mid-clip'],
    });
    expectCleanWithExecutionProof(results.get('static-overflow-hidden-hn')!.analysis, {
      expectedTargets: ['#static-title'],
      forbidRules: ['sticky-column-mid-clip'],
    });
  });

  it('#5 card-padding-vertical-asymmetry: flex-centered direct Text flush header & wrapped split columns HN vs real cramped top & standalone TP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          // Exact modal-report-custom-charts reproduction: equal-height 2-column flex stretch,
          // left pane flush header has ONLY a direct Text node vertically centered by flex.
          id: 'modal-direct-text-header-hn',
          html: `<div style="padding:40px;">
            <div role="dialog" style="width:760px;padding:20px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
              <div style="display:flex;gap:16px;align-items:stretch;">
                <div id="left-pane" style="flex:1;border:1px solid #e2e8f0;border-radius:6px;background:#fff;">
                  <div style="display:flex;align-items:center;height:40px;padding:0 16px;border-bottom:1px solid #e2e8f0;font-weight:600;">1. 勾选需要显示的指标</div>
                  <div style="padding:16px 16px 16px 16px;">
                    <label style="display:block;margin-bottom:10px;"><input type="checkbox" checked /> 曝光量</label>
                    <label style="display:block;margin-bottom:10px;"><input type="checkbox" checked /> 点击量</label>
                    <label style="display:block;"><input type="checkbox" /> 点击率</label>
                  </div>
                </div>
                <div id="right-pane" style="flex:1;border:1px solid #e2e8f0;border-radius:6px;background:#fff;">
                  <div style="display:flex;align-items:center;height:40px;padding:0 16px;border-bottom:1px solid #e2e8f0;font-weight:600;">2. 拖动调整指标显示顺序</div>
                  <div style="padding:16px;">
                    <div style="height:28px;margin-bottom:8px;">曝光量</div>
                    <div style="height:28px;margin-bottom:8px;">点击量</div>
                    <div style="height:28px;margin-bottom:8px;">点击率</div>
                    <div style="height:28px;margin-bottom:8px;">收益(元)</div>
                    <div style="height:28px;">eCPM</div>
                  </div>
                </div>
              </div>
            </div>
          </div>`,
        },
        {
          // Single-child column wrapper pass-through: right peer has no border (not a card atom),
          // left bordered card sits inside a 1-child column wrapper stretched by outer flex row.
          id: 'wrapped-col-stretch-hn',
          html: `<div style="padding:40px;">
            <div style="display:flex;gap:16px;align-items:stretch;width:720px;">
              <div class="col-shell" style="flex:1;display:flex;flex-direction:column;">
                <div id="wrapped-card" style="height:100%;border:1px solid #cbd5e1;border-radius:6px;background:#fff;">
                  <div style="display:flex;align-items:center;height:40px;padding:0 16px;border-bottom:1px solid #e2e8f0;">左侧筛选栏</div>
                  <div style="padding:16px;"><p>已选 2 项</p></div>
                </div>
              </div>
              <div class="col-shell-plain" style="flex:1;padding:12px;">
                <div style="height:150px;">右侧明细列表内容</div>
              </div>
            </div>
          </div>`,
        },
        {
          // Anti-FN 1: genuinely cramped top edge (padTop=1px, text glued to top border)
          id: 'cramped-top-tp',
          html: `<div style="padding:40px;">
            <div id="cramped-card" style="width:360px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;padding:0 16px 24px 16px;">
              <p style="margin:0;line-height:20px;">顶边贴边文本</p>
            </div>
          </div>`,
        },
        {
          // Anti-FN 2: standalone card (no stretched peer) with padTop=10px vs padBottom=32px
          id: 'standalone-vert-asym-tp',
          html: `<div style="padding:40px;">
            <div id="asym-vert-card" style="width:360px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;padding:10px 16px 32px 16px;">
              <h3 style="margin:0 0 8px 0;font-size:16px;">独立卡片</h3>
              <p style="margin:0;">下方多出 22px 留白</p>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    expectCleanWithExecutionProof(results.get('modal-direct-text-header-hn')!.analysis, {
      expectedTargets: ['#left-pane', '#right-pane'],
      forbidRules: ['card-padding-vertical-asymmetry'],
    });
    expectCleanWithExecutionProof(results.get('wrapped-col-stretch-hn')!.analysis, {
      expectedTargets: ['#wrapped-card'],
      forbidRules: ['card-padding-vertical-asymmetry'],
    });

    const cramped = results
      .get('cramped-top-tp')!
      .analysis.findings.filter((f) => f.rule === 'card-padding-vertical-asymmetry');
    expect(cramped).toHaveLength(1);
    expect(cramped[0].severity).toBe('error');
    expect(cramped[0].subject.selector).toContain('#cramped-card');

    const standalone = results
      .get('standalone-vert-asym-tp')!
      .analysis.findings.filter((f) => f.rule === 'card-padding-vertical-asymmetry');
    expect(standalone).toHaveLength(1);
    expect(standalone[0].subject.selector).toContain('#asym-vert-card');
  });

  it('#12 & #6 E2E: flex-wrap filter + chart card HN vs grid right-pad TP; borderless text buttons & cross-group X-rail HN vs TP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          // #12 HN: flex-wrap:wrap filter card (pad=12px + 1px border = 13px; inner=894px).
          // Row 1 sums to 200+8+200+8+200+8+185+8+64 = 881px -> padRight = 26px (diff = 13px, squarely inside
          // BOTH card-padding-asymmetry [2.5,24] AND card-padding-inconsistent [2.5,16] windows!).
          // [清空] (64px) wraps onto row 2; healthy chart card below has symmetric 13px padding.
          id: 'flex-wrap-filter-hn',
          html: `<div style="padding:24px;">
            <div id="wrap-filter-card" style="width:920px;padding:12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
              <input type="text" placeholder="媒体" style="width:200px;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:4px;" />
              <input type="text" placeholder="应用" style="width:200px;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:4px;" />
              <input type="text" placeholder="广告位" style="width:200px;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:4px;" />
              <input type="text" placeholder="渠道" style="width:185px;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:4px;" />
              <button type="button" style="width:64px;height:32px;border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:4px;">查询</button>
              <button type="button" style="width:64px;height:32px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:4px;">清空</button>
            </div>
            <div id="healthy-chart-card" style="width:920px;padding:12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="font-weight:600;">设备趋势</span>
                <button type="button" style="width:72px;height:32px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">导出</button>
              </div>
              <div style="height:120px;margin-top:12px;background:#f1f5f9;"></div>
            </div>
          </div>`,
        },
        {
          // #12 TP: non-wrapping 2x2 CSS Grid card with genuine wrong padding-right (12px vs 30px)
          id: 'grid-right-pad-tp',
          html: `<div style="padding:24px;">
            <div id="bad-grid-card" style="width:600px;padding:12px 30px 12px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <input type="text" placeholder="字段1" style="height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
              <input type="text" placeholder="字段2" style="height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
              <input type="text" placeholder="字段3" style="height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
              <input type="text" placeholder="字段4" style="height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
            </div>
          </div>`,
        },
        {
          // #6-② HN vs TP: borderless padded text buttons (0 FP) vs zero-pad text buttons & solid glued buttons (TP)
          id: 'borderless-buttons-matrix',
          html: `<div style="padding:32px;display:flex;flex-direction:column;gap:28px;">
            <div id="modal-text-group" style="display:inline-flex;gap:0;">
              <button id="tb-all" type="button" style="border:0;background:transparent;padding:4px 8px;height:28px;color:#2563eb;">全选</button>
              <button id="tb-inv" type="button" style="border:0;background:transparent;padding:4px 8px;height:28px;color:#2563eb;">反选</button>
              <button id="tb-def" type="button" style="border:0;background:transparent;padding:4px 8px;height:28px;color:#2563eb;">默认</button>
            </div>
            <div id="zero-pad-group" style="display:inline-flex;gap:0;">
              <button id="zp-left" type="button" style="border:0;background:transparent;padding:0;height:24px;color:#2563eb;">编辑</button>
              <button id="zp-right" type="button" style="border:0;background:transparent;padding:0;height:24px;color:#2563eb;">删除</button>
            </div>
            <div id="solid-glued-group" style="display:inline-flex;gap:0;">
              <button id="sg-left" type="button" style="border:1px solid #cbd5e1;background:#fff;border-radius:6px;padding:0 12px;height:32px;">取消</button>
              <button id="sg-right" type="button" style="border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:6px;padding:0 12px;height:32px;">确定</button>
            </div>
          </div>`,
        },
        {
          // #6-① HN: Filter form mid-flow [查询] (left=845) above right-aligned table toolbar [导出] (left=841, -4px) -> 0 FP
          id: 'cross-group-flow-anchor-hn',
          html: `<div style="padding:24px;">
            <div id="workspace-card" style="width:1120px;padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;">
              <form id="filter-form" style="display:flex;gap:12px;align-items:center;margin-bottom:24px;">
                <input type="text" placeholder="日期范围" style="width:520px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
                <input type="text" placeholder="状态" style="width:260px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
                <button id="f-query" type="button" style="width:64px;height:32px;border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:4px;">查询</button>
                <button id="f-reset" type="button" style="width:64px;height:32px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">清空</button>
              </form>
              <div id="tbl-toolbar" style="display:flex;justify-content:flex-end;gap:8px;align-items:center;">
                <button id="t-export" type="button" style="width:64px;height:32px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">导出</button>
                <button id="t-refresh" type="button" style="width:106px;height:32px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">刷新状态</button>
                <button id="t-more" type="button" style="width:100px;height:32px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">列设置</button>
              </div>
            </div>
          </div>`,
        },
        {
          // #6-① TP: Same-form row 2 field #2 drifts +5px right from row 1 field #2 -> MUST fire x-rail drift
          id: 'same-form-drift-tp',
          html: `<div style="padding:24px;">
            <form id="same-form-box" style="width:720px;padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;">
              <div style="display:flex;gap:12px;margin-bottom:16px;">
                <input id="sf-r1-c0" type="text" placeholder="列1" style="width:200px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
                <input id="sf-r1-c1" type="text" placeholder="列2" style="width:200px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
                <input id="sf-r1-c2" type="text" placeholder="列3" style="width:200px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
              </div>
              <div style="display:flex;gap:17px;">
                <input id="sf-r2-c0" type="text" placeholder="行2列1" style="width:200px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
                <input id="sf-r2-c1" type="text" placeholder="行2列2" style="width:200px;height:32px;border:1px solid #cbd5e1;padding:0 8px;" />
              </div>
            </form>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    expectCleanWithExecutionProof(results.get('flex-wrap-filter-hn')!.analysis, {
      expectedTargets: ['#wrap-filter-card', '#healthy-chart-card'],
      forbidRules: ['card-padding-asymmetry', 'card-padding-inconsistent'],
    });

    const badGridAsym = results
      .get('grid-right-pad-tp')!
      .analysis.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    expect(badGridAsym).toHaveLength(1);
    expect(badGridAsym[0].subject.selector).toContain('#bad-grid-card');

    const crowded = results
      .get('borderless-buttons-matrix')!
      .analysis.findings.filter((f) => f.rule === 'element-crowded');
    expect(crowded.some((f) => f.subject.selector.includes('#tb-'))).toBe(false);
    expect(crowded.some((f) => f.subject.selector.includes('#zp-right'))).toBe(true);
    expect(crowded.some((f) => f.subject.selector.includes('#sg-right'))).toBe(true);

    expectCleanWithExecutionProof(results.get('cross-group-flow-anchor-hn')!.analysis, {
      expectedTargets: ['#f-query', '#t-export'],
      forbidRules: ['x-rail-left-drift', 'x-rail-right-drift'],
    });

    const sameFormDrifts = results
      .get('same-form-drift-tp')!
      .analysis.findings.filter(
        (f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift',
      );
    expect(sameFormDrifts.some((f) => f.subject.selector.includes('#sf-r2-c1'))).toBe(true);
  });
});
