# UI Caliper

[English](./README.md) | **简体中文**

[![CI](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml/badge.svg)](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/ui-caliper)](https://www.npmjs.com/package/ui-caliper) [![Release](https://img.shields.io/github/v/release/ShellMonster/ui-caliper)](https://github.com/ShellMonster/ui-caliper/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![MCP Server](https://glama.ai/mcp/servers/badge/ShellMonster/ui-caliper)](https://glama.ai/mcp/servers/ShellMonster/ui-caliper)

**面向前端工程师与 AI Coding Agent 的确定性 UI 布局与视觉卡尺——零 LLM 幻觉，告别脆弱的整页像素 diff。** 直接测量 **Web、iOS、Android 与 macOS 14+** 的运行态逻辑坐标（`px` / `pt` / `dp`）与局部像素墨迹，像卡尺一样精准检出微偏错位、间距不均、重叠溢出、按钮/胶囊文字偏心与低对比度，并自动画红线输出像素级证据报告（`ui-caliper` / `caliper` · CLI · stdio MCP Server · TypeScript SDK）。

![UI Caliper 交互式 HTML 报告局部红线特写并列对比墙](docs/assets/demo-report-wall.png)

> **红线图例：** **蓝色框** = 参考基准元素 / 视觉胶囊外框 / 浮层触发器 · **红色 / 琥珀框** = 偏离脱轨元素 / 真实文字墨迹框 / 错位浮层 · **虚线导轨 & 标尺** = 自动标注的像素级偏差数值与局部特写证据。

<details>
<summary><strong>更多红线特写：Web 对齐漂移、光学居中、下拉多图层与原生 iOS / Android 示例</strong></summary>

#### Web 典型检测局部高清红线特写（均由本工具实测生成）

| 跨卡片隐形 X 导轨漂移（`x-rail-right-drift` / `x-rail-left-drift`） | 同行底边错位 & 高度不统一（`y-rail-row-misalign` / `row-height-inconsistent`） |
| :---: | :---: |
| ![跨卡片右边缘漂移](docs/assets/demo-cross-card-drift.png) | ![同行底边错位与高度不一致](docs/assets/demo-row-misalign.png) |
| **胶囊内文字上下视觉间距不均（`pill-text-vertical-asymmetry`）** | **兄弟元素间距不均匀（`sibling-gap-inconsistent`）** |
| ![胶囊文字像素墨迹上下留白检测](docs/assets/demo-pill-optical.png) | ![同行兄弟间距不均匀](docs/assets/demo-sibling-gap.png) |
| **下拉选择器多图层自动展开巡检（`popover-anchor-misalign` + 选项间距）** | **红线图例说明** |
| ![下拉选择器浮层错位与内部选项间距](docs/assets/demo-dropdown-layer.png) | <ul><li><strong>蓝色框</strong>：参考基准元素 / 视觉胶囊外框 / 浮层触发器</li><li><strong>红色 / 琥珀框</strong>：偏离脱轨元素 / 真实文字墨迹框 / 错位浮层</li><li><strong>虚线导轨 &amp; 标尺</strong>：隐形像素导轨、上下留白与间隙偏差数值</li></ul> |

#### iOS 与 Android 原生布局红线示例

根据[匿名原生布局样本](./docs/NATIVE_VALIDATION.md)离线重建界面并刻意调整点击区域，由 UI Caliper 扫描合成页面及对应控件树生成。

| iOS · 设置列表两行重叠 6 pt（`element-overlap`） | Android · 底部导航出现 8 dp 间隙（`sibling-gap-inconsistent`） |
| :---: | :---: |
| ![红色横带标出“通知”与“声音与触感”两行点击区域重叠的 6 pt](docs/assets/demo-ios-overlap.png) | ![“计时器”与“秒表”的点击区域相隔 8 dp，其余相邻区域均无间隙](docs/assets/demo-android-gap.png) |

</details>

---

## 30 秒快速上手

### 1. CLI 一键开扫

```bash
# 直接运行（首次 Web 扫描前先安装匹配的 Chromium）
npx playwright@1.64.0 install chromium
npx ui-caliper scan http://127.0.0.1:5173/ --viewports 13inch,iphone-15 --explore-layers --open

# 或全局安装（`caliper`）并体检本地环境
npm i -g ui-caliper
caliper doctor
```

常用工作流命令：

```bash
# 自动拉起本地开发服 -> 等待就绪 -> 扫描全部路由 -> 自动关闭进程树
caliper dev "pnpm preview --host 127.0.0.1 --port 4173" \
  --port 4173 --routes "#/dashboard,#/settings" --viewports 13inch,27inch-1080p --explore-layers --open

# CI 门禁：生成默认 caliper.config.json，检出任意 T0 缺陷或扫描异常即返回退出码 1
caliper init
caliper scan http://127.0.0.1:4173/ --json --fail-on-finding
```

内置视口预设：`13inch`（1280×800）、`14inch`（1440×900）、`27inch-1080p`（1920×1080）、`27inch-2k`（2560×1440）、`iphone-15`（393×852）、`pixel-8`（412×915），也支持任意 `WxH`（如 `1024x768`）。

> **其他安装方式与懒加载 CLI**：支持从 Release 安装（`npm i -g https://github.com/ShellMonster/ui-caliper/releases/download/v0.10.2/ui-caliper-0.10.2.tgz`）或源码链接（`pnpm install && pnpm build && npm link`）。`caliper` 按子命令懒加载（`--version`/`--help` 绝不导入 Playwright），`caliper mobile` 与 `caliper macos` 严格执行按端参数白名单校验。

### 2. AI Coding Agent / MCP 一键接入

内置零额外依赖的 stdio JSON-RPC MCP Server（`caliper mcp`），直接接入 **Claude Code、Cursor、Codex、T3 Code** 等客户端，让 AI 改完 UI 后自动执行几何与像素对比度自检：

```json
{
  "mcpServers": {
    "ui-caliper": {
      "command": "caliper",
      "args": ["mcp"]
    }
  }
}
```

| MCP 工具 | 用途 |
| :--- | :--- |
| `layout_probe_scan` | 扫描 Web URL（支持安全选项：`viewports`、`coverageMode`、`folds`、`fullPage`、`colorScheme`、`extendedChecks`、`opticalV2`、`focusProbe`、`responsiveSweep`、`themeSwitchProbe`、`rootCause`、`exploreLayers`、`guidelines`、`layoutSpec` v2、`advisories`、`surface`、`outDir`、`lang`）。严格拒绝特权参数（`cdpUrl`、`storageState`、`consentMode: 'dismiss'`、脚本及可执行路径）。 |
| `layout_probe_diff` | 将已有 `beforeReportJsonPath` 与本次 Web `scan` 复扫做严格差异对比（`mode`: 默认 `"regression"` 严格回归，或 `"cross-state"` 配对锚点稳定性与热切肤跨状态对比；`maxChanges` 1–10000 默认 200、`changeOffset`、`statusFilter`）。以 `O_NONBLOCK \| O_NOFOLLOW` 在授权根目录内读取基线，阻止覆写基线，并强制校验双方 v2 provenance 可比性。 |
| `layout_probe_mobile_scan` | 扫描原生 `ios` 或 `android` 目标（在线或离线 `treePath` + 可选 `screenshotPath`、`density`、`minTouchTarget`、`safeAreaTop`/`Bottom`、`guidelines`、`layoutSpec`、`advisories: "craft"`）。 |
| `layout_probe_macos_scan` | 扫描 macOS Protocol `1.0.0` 离线采集（`captureJsonPath`，可选显式 `screenshotPath`）或显式单窗在线采集（`pid` / `bundleId` / `windowId`，默认 `includeScreenshot: false`，支持 `guidelines`、`layoutSpec`、`advisories: "craft"`）。 |
| `layout_probe_doctor` | 检查 Node、Playwright Chromium、`adb` / `simctl` / `idb` / `WDA` 以及 macOS 采集 Helper 与只读权限状态。 |

<details>
<summary><strong>MCP 紧凑响应、分页参数与内联 LayoutSpec 示例</strong></summary>

三个扫描工具均接受 `guidelines` 与内联 `layoutSpec`（`version: 2`），执行严格参数白名单校验，返回视图级与顶层 `coverageSummary`（`px` / `pt` / `dp` / `pt`），全部视图失败或发生 `reportWriteErrors` 时返回 `isError: true`（局部失败请检查 `partial`）：

```json
{
  "name": "layout_probe_mobile_scan",
  "arguments": {
    "platform": "android", "treePath": "./window_dump.xml", "density": 3,
    "guidelines": "auto", "maxFindings": 20, "findingOffset": 0,
    "layoutSpec": {
      "version": 2,
      "rules": [{
        "id": "orders", "platform": "android", "scope": "main",
        "reference": "viewport", "width": { "maxExclusive": 600 },
        "pageMargin": { "unit": "dp", "startMin": 16, "endMin": 16 }
      }]
    }
  }
}
```

- 将 `result.content[0].text` 解析为 JSON，`views[].findings[]` 返回紧凑证据（`axis`、`deltaKind`、`subjectRect`、选择器、`testId` / `anchorTestId`）。
- `maxFindings` 限制**所有视图合计**返回的 T0 告警数（整数 1–10000，省略则返回全部保留告警）；`findingOffset` 默认 0；结合 `totalFindings`、`truncated` 与 `nextFindingOffset` 翻页。
- 每次翻页都会重新扫描（偏移量大于 0 时即便到达末页 `truncated` 仍为真）。指定 `outDir` 可保存单次扫描的完整报告。详见[接口覆盖率契约](./docs/INTERFACE_COVERAGE.md)。

</details>

---

## 能查什么问题

### 50 条确定性 L0 规则（46 核心 + 4 `--extended-checks` 扩展）

| 检测维度 | 规则数 | 适用端 | 典型可检出的问题 |
| :--- | :---: | :---: | :--- |
| **稀疏导轨与同行对齐** | 6 | Web / iOS / Android / macOS | 跨卡片 2–10 px 隐形 X 导轨漂移（支持 LTR/RTL）、同行底边/中线错位、同行控件高度不统一（`x-rail-left-drift`、`y-rail-row-misalign`、`row-height-inconsistent`） |
| **间距、边距、碰撞与移动端规范** | 18 | Web / iOS / Android / macOS* | 兄弟间距不匀、区块紧贴塌陷、卡片内边距不对称/不一致、STR R-Tree + OBB/SAT 重叠碰撞、元素拥挤、越界裁切、表单标签-输入框/芯片错位、可选 `--grid-step` 网格节奏，以及 iOS/Android 安全区与触控热区检查 |
| **字号一致性与同列控件视觉高度** | 4 | Web / iOS / Android / macOS | 同容器结构化同侪字号漂移（`peer-font-size-drift`）、上下级标题字号倒挂（`heading-size-inversion`）、多行行高/单行盒式控件挤压（`text-line-box-cramped`）、同列结构化控件视觉高度漂移（`column-control-height-inconsistent`） |
| **像素墨迹光学与真实对比度** | 10 | Web / iOS / Android / macOS | 圆角 SDF + 墨迹质心检测胶囊/按钮/输入框文字偏心、图文不居中/紧贴接触、真实像素 WCAG 2.2 `low-contrast-text`（4.5:1 / 3:1）、卡片边界融化不可见 |
| **Web DOM 排版与媒体完整度** | 5 | Web | 按钮/胶囊短文案意外折行、页面横向溢出、表格 `<th>`/`<td>` 列错位、破损或宽高比变形图片（`>= 1.18×`）、焦点环静态裁切风险 |
| **多图层浮层与下拉巡检** | 3 | Web / iOS / Android / macOS | 下拉框/浮层与触发器错位、贴死或遮挡触发器、浮层超出视口四边（`popover-anchor-misalign`、`popover-anchor-gap`、`popover-viewport-overflow`） |
| **扩展实检（`--extended-checks`）** | 4 | Web | `sibling-text-occluded`、`empty-chart-canvas`、`token-mid-break`（含单位数值如 `1234.0 MB`）、`sticky-column-mid-clip`，另含扩展无边框动作链接对比度（`low-contrast-text`）与抽屉双 V 粘连按钮检测（`element-crowded`） |

*\* `responsive-stretch-overflow` 仅限 Web/macOS；`safe-area-violation` 与 `touch-target-too-small` 仅限 iOS/Android。*

<details>
<summary><strong>完整 50 条规则目录、计分衰减口径及字号/光学/多图层细则</strong></summary>

桌面端 `macos`（`pt`）复用平台无关的导轨、间距、光学（提供显式截图时）与浮层规则，并禁用 Web 专属 DOM 规则以及移动端专属的 `safe-area-violation` 与 `touch-target-too-small`。

**分数比较。** 除文字对比度外，`gridScore` 对规则、严重度、区域、浮层、主体类型和分组均相同的告警依次按全额、½、¼ 等比例扣分。分组优先使用 `controlGroupId`，缺失时使用 `directParentId`，两者均缺失时每条全额扣分。文字对比度按严重度和对比度区间单独分组，累计最多扣 18 分。折扣保留每条告警，历史分数宜在相同分析器版本和配置下比较。

#### 1. 稀疏导轨与尺寸对齐（6 条 · `src/core/rails/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `x-rail-left-drift` | Web / iOS / Android / macOS | 同区域或跨卡片左边缘偏离全局 X 导轨（默认区内 2–10 px/pt/dp，跨区 2–8；RTL 容器自动镜像至右锚定对齐） |
| `x-rail-right-drift` | Web / iOS / Android / macOS | 同区域或跨卡片右边缘偏离全局 X 导轨（支持 RTL 右锚定镜像对齐） |
| `y-rail-row-misalign` | Web / iOS / Android / macOS | 同一视觉行内控件底边与中线未共线 |
| `y-rail-card-top-drift` | Web / iOS / Android / macOS | 并排卡片顶边轻微错位 |
| `y-rail-card-bottom-drift` | Web / iOS / Android / macOS | 并排卡片底边差一点对齐 |
| `row-height-inconsistent` | Web / iOS / Android / macOS | 比较同行控件高度，包含输入框与按钮。分段控件、胶囊各自只与同类比较。两按钮分属不同已知组且任一带换行轴时跳过。 |

#### 2. 外部间距、区块呼吸感、边距、碰撞溢出、网格与移动端规范（18 条 · `src/core/rules/spacing/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `sibling-gap-inconsistent` | Web / iOS / Android / macOS | 比较同行或同列相邻间距，保留零间距。不同控件组、可见分隔线和可换行 flex 容器的交叉轴会切断序列。Web 仅对流内子项按书写模式和 flex 方向推断交叉轴。 |
| `block-gap-collapsed` | Web / iOS / Android / macOS | 上下或并排独立区块（顶部栏↔下方卡片、卡片↔卡片、卡片↔表格）零缝隙/紧贴（`0 ≤ gap < 4` 个逻辑单位），自动豁免刻意拼接列表与全宽方形顶栏 |
| `heading-proximity-violation` | Web / iOS / Android / macOS | 标题亲密性倒挂（标题距上方无关块比距下方所属内容更近）或紧贴下方区块（`< 2px`） |
| `card-padding-asymmetry` | Web / iOS / Android / macOS | 单张卡片/区块左右内边距不对称 |
| `card-padding-vertical-asymmetry` | Web / iOS / Android / macOS | 单张卡片/区块上下内边距不对称或某一边内容贴死（`< 4px` vs 对侧 `>= 10px`） |
| `card-padding-inconsistent` | Web / iOS / Android / macOS | 按嵌套深度、侧栏、浮层及是否含标签和胶囊以外的控件分层，逐边比较。仅当主体、锚点及带符号偏差都相同时合并，互换主体与锚点分开报告。 |
| `viewport-margin-asymmetry` | Web / iOS / Android / macOS | 主内容区距视口左右边缘留白不对称 |
| `viewport-edge-flush` | Web / iOS / Android / macOS | 非全宽卡片/表格/控件直接 `0–1.5px` 贴死视口左/右边缘 |
| `element-overlap` | Web / iOS / Android / macOS | 非父子控件或区块（`control`/`heading`/`card`/`table`）重叠碰撞（STR R-Tree 粗筛 + 旋转元素 OBB/SAT 窄相 + 仅 Web 使用 `elementsFromPoint` 固定/粘性遮挡探针） |
| `element-crowded` | Web / iOS / Android / macOS | 同行按钮/胶囊/标题之间异常紧贴（`< 2px/pt/dp`） |
| `content-clipped-or-overflow` | Web / iOS / Android / macOS | 子元素越出父容器边界（几何侧）、Web DOM 文本/表格伸出与静默硬裁切（`Range` 测量）或文字贴边裁切（像素侧） |
| `grid-column-width-drift` | Web / iOS / Android / macOS | 并排看似等宽的卡片列宽微差（`3–24px`，如漏加 `min-w-0` 导致撑宽） |
| `container-center-drift` | Web / iOS / Android / macOS | 卡片内独占一行的居中标题/按钮相对父容器水平中心偏位（`3–20px`） |
| `form-label-control-misalign` | Web / iOS / Android / macOS | 表单 `<label>` 与配对输入框或居中芯片（支持 LTR/RTL）垂直中线错位，或同列标签-控件水平间距不统一 |
| `responsive-stretch-overflow` | Web / macOS | 视口宽 ≥1600，输入框宽 ≥1200 且占视口宽度 ≥72%，高 ≤56（Web px 或 macOS pt）。 |
| `safe-area-violation` | iOS / Android | 控件侵入安全区超过 1 个逻辑单位，豁免导航栏子树。请逐边核对来源与确认状态，复核估算值。 |
| `touch-target-too-small` | iOS / Android | 有效命中框（优先 `hitRect`，缺失时回退布局框 `rect`）任一维度比阈值小超过 0.5 个逻辑单位。默认采用 iOS 推荐 `44×44pt`（Apple HIG 最小 `28×28pt`）和 Android 建议 `48×48dp`，可用 `--min-touch-target`（16–96）覆盖。 |
| `spacing-off-grid` | Web / iOS / Android / macOS | **默认关闭。** `--grid-step <n>` 检查卡片内边距和相邻间距，两个元素即可检查。同组跨行的有效间距仍参与检查，可见分隔线会切断该间距。 |

触控告警仅在命中框实测时填写 `spacingMetrics.measuredPx`；`hitRect` 的 `boundsEvidence.hit` 为 `heuristic-default` 时标记为估算（`isInferred: true`），仅有布局框时实际热区未知，红线和裁图共用相同有效边界。窗口与无障碍树混合提供 inset 时通过 `snapshot.safeArea.edgeSources` 逐边标注（见 `coverage.safeArea` 的 `source` 与 `confirmed`）。

#### 3. 胶囊 / 按钮 / 输入框像素墨迹光学对齐、真实对比度与边界可见性（10 条 · `src/core/optical/`）

`scanUrls` 默认开启光学检测，通过 Chromium 的 `--disable-lcd-text` 请求灰度文字抗锯齿（报告截图亦受影响）。`analyzeOpenPage`、外部截图与原生采集沿用原渲染，LCD 抗锯齿可能导致[图文接触检测](./docs/OPTICAL_CONTACT.md)误报或漏报。

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `pill-text-vertical-asymmetry` | Web / iOS / Android / macOS | 检查文字上下留白。由 2–5 个 ASCII 字母、数字或句点组成且含数字的胶囊，上下留白均至少为 3 个单位时，质心偏移阈值取常规阈值与 1.5 个单位中的较大值。 |
| `pill-group-text-padding-drift` | Web / iOS / Android / macOS | 在同区域、同浮层内比较子类型、控件标签和分组相同的同行文字留白。宽度比 ≤3，高度差 ≤4 个单位，纵向重叠至少为较矮控件高度的一半。 |
| `pill-text-horizontal-asymmetry` | Web / iOS / Android / macOS | 胶囊/按钮内容（图标+文字整框）左右视觉留白不对称 |
| `icon-text-misalign` | Web / iOS / Android / macOS | 胶囊/按钮内图标与文字视觉中心线未垂直对齐 |
| `icon-text-gap-drift` | Web / iOS / Android / macOS | 同区域多个带图标元素的图文间距不统一 |
| `icon-text-contact` | Web / iOS / Android / macOS | 需要 `iconTextHint`。检查按钮图标和文字在同一扫描行的墨迹（`iconTextRowGap` 为 0 表示实测紧贴，负值估计疑似重叠深度，正值不告警；缺少证据时无法判断接触）。 |
| `field-text-optical-drift` | Web / iOS / Android / macOS | 输入框/搜索框（含纯描边白底输入框）内文字垂直偏位 |
| `field-group-text-inset-drift` | Web / iOS / Android / macOS | 同列外框左对齐的多个输入框，内部文字左内边距不齐 |
| `low-contrast-text` | Web / iOS / Android / macOS | 对比度 >1.05:1 的合格文字样本按正文 4.5:1、大字 3:1 检查（Web 按 WCAG 2.2 1.4.3：常规 ≥24 CSS px 或粗体 ≥700 且 ≥14 × 96/72 ≈ 18.67 CSS px；原生端常规 ≥18 pt/sp 或粗体 ≥14 pt/sp）。阈值按未舍入比值判断（避免四舍五入把未达标显示为达标）。每个有墨迹的横向分箱取一个峰值颜色，支持同一前景色的分箱不足三分之二时不记录通过证据；全部峰值均低于阈值时按最高实测比值告警。 |
| `surface-boundary-invisible` | Web / iOS / Android / macOS | 浅底卡片与页面背景亮度融化（`>= 3/4` 边无可见边框或底色对比） |

#### 4. Web DOM 排版完整性与媒体规则（5 核心 + 4 扩展 · `src/core/rules/dom/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `control-unexpected-wrap` | Web | 按钮/胶囊短文案意外折成多行（只读 `Range.getClientRects()` 精准判定） |
| `horizontal-page-overflow` | Web | 整页 `scrollWidth` 超出视口宽度，产生意外横向滚动条 |
| `table-header-cell-misalign` | Web | 表格列头 `<th>` 与首行数据格 `<td>` 左右边缘错开（`>= 2px`） |
| `image-aspect-distortion` | Web | `<img>` 加载失败（`naturalWidth === 0`）或宽高比变形 `>= 1.18×`（跳过 SVG 及 `object-fit` 为 `cover`/`contain`/`scale-down`/`none`） |
| `focus-ring-clipped` | Web | 控件靠近裁切容器边缘，焦点环有静态裁切风险。需用键盘聚焦控件确认实际描边。 |
| `sibling-text-occluded` *（扩展）* | Web | 通过 `--extended-checks` 开启：相邻元素遮挡同级文本 |
| `empty-chart-canvas` *（扩展）* | Web | 通过 `--extended-checks` 开启：视觉上为空白内容的图表 `<canvas>` |
| `token-mid-break` *（扩展）* | Web | 通过 `--extended-checks` 开启：紧凑令牌/芯片内容及结构化单位数值（如 `1234.0 MB`）中途断行 |
| `sticky-column-mid-clip` *（扩展）* | Web | 通过 `--extended-checks` 开启：粘性表格列在字符中途裁切内容 |

#### 5. 多图层 / 下拉选择器与浮层跨层规则（3 条 · `src/core/layer-rules.ts`）

Web 自动巡检恢复页面时会验证原控件状态，必要时重载基线页面，绝不按坐标点击空白处。对同级遮罩，Chromium 在光学候选控件中心检查叠放顺序（每帧最多 32 个候选遮罩、64 个候选控件；遮罩覆盖或超限时保留几何结果并记录 `opticalSkipReason: 'backdrop'`）。当原生图层生成的遮挡掩码超过 `MAX_OPTICAL_OCCLUSIONS`（256）时，光学检测保守降级为 `not-run`（`disabledReason: 'occlusion-limit-exceeded'`）。

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `popover-anchor-misalign` | Web / iOS / Android / macOS | 下拉框/菜单/浮层边缘与触发器左/右/居中参考线近失偏位（2~16px/pt/dp） |
| `popover-anchor-gap` | Web / iOS / Android / macOS | 下拉框/菜单/浮层遮挡触发器、贴死无间隙或间距异常过大 |
| `popover-viewport-overflow` | Web / iOS / Android / macOS | 浮层/弹窗/抽屉/Sheet 展开后超出视口任意四边被截断 |

#### 6. 字号一致性与同列控件视觉高度（4 条 · `src/core/rules/typography/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `peer-font-size-drift` | Web / iOS / Android / macOS | 同容器结构化同侪字号漂移（分段标签、按钮、导航项、表单标签、输入值、表头、卡片标题、列表主文案及按 `headingLevel` 与表面奇偶严格隔离的同级标题；豁免唯一选中放大 Tab 与 CJK/纯大写 ASCII 光学补偿） |
| `heading-size-inversion` | Web / iOS / Android / macOS | 同容器上级标题字号小于紧邻下级标题（豁免短单行眉标与 `>= 32` 展示大标题正上方 `>= 2.0×` 展示眉标） |
| `text-line-box-cramped` | Web / iOS / Android / macOS | 多行行高过紧（常规 `< 24` 要求 `< 1.05×` 且净差 `>= 0.5`；展示大字号 `>= 24` 仅 `< 0.90×` 且净差 `>= 1.0` 报硬挤压）或单行盒式控件高度过紧（`< 1.15×`），自动跳过 `sr-only` 视觉隐藏文本与 `<= 16×16` 轮播圆点 |
| `column-control-height-inconsistent` | Web / iOS / Android / macOS | 同表单/同容器内纵向对齐的结构化表单与动作控件（`button`/`select`/`input`/`segmented` 及原生控件）绘制视觉高度漂移 |

</details>

### 四层严格隔离（L0 / L1 / L2 / L3）

| 层级 | 启用方式 | 每个视图的输出 |
| :--- | :--- | :--- |
| **T0 / L0 · 缺陷** | 默认分析（46 条核心规则）+ 可选 `--extended-checks`（+4 条扩展规则，`RULE_CATALOG` 共 50 条） | `findings[]` 记录几何、字号、图层及像素证据。**仅 L0 影响 `gridScore`、红线/裁图与 `--fail-on-finding`。** |
| **T1 / L1 · 平台参考** | `--guidelines off\|auto\|material3\|ios-hig\|web-wcag\|macos-hig`（默认 `off`） | `guidelines.items[]` 覆盖 12 条目录检查（5 条边距/热区 + 5 条四端可读字号 + `inline-control-visual-height-range` + `icon-control-accessible-name`，含可选 v2 焦点/APCA 参考），仅 `level: "info"`、`autoFix: false`，跳过时返回 `state: "skipped"` 与 `skipReason`。 |
| **T2 / L2 · 项目规格** | `--layout-spec <path>`（`LayoutSpec` `version: 2`）+ `caliper tokens import` | `specViolations[]` 记录边距/令牌（含 DTCG 复合 `$type: "typography"`）/组件约定（`typographyRoles`、`controlHeights`、`siblingSpacing`、`maxTextLines`、`edgeToEdgeSurfaces`、`darkSurfaceSlots`、`equalWidthGroups` 与抽屉/弹窗/表单）偏差、`specSkips` 及作用域限定 `passedProofs`（T2→T3）。 |
| **T3 / L3 · 工艺与设计建议** | `--advisories off\|craft\|ai-slop\|all`（`craft` 已解锁 Web/移动/macOS）+ `--surface auto\|marketing-landing\|app-workspace` | `advisories` 独立通道（非扣分工艺建议含 `type-scale-sprawl`、`workspace-heading-body-scale-imbalance`、`control-font-proportion-imbalance`、`vertical-rhythm-gap-outlier`、`mobile-list-row-boxed-control-bloat`、`dark-icon-glare-patch` 及 10 信号 S1–S10 `ai-slop` 共现门控），另支持离线跨视图 `caliper consistency`（含 11 维跨界面字号共识）。 |

全部可选层级与动态观测（`comparisons` 通道：`overlay-scroll-lock-shift`、`heading-hierarchy-inversion`、`grid-unexpected-hole`，以及 `--focus-probe` 与 `--responsive-sweep`——均不属于 L0 扩展规则）**与 L0 彻底隔离**：绝不污染 `findings`、`findingCount`、`gridScore`、红线/裁图、`--screenshots on-finding`、MCP 传统分页或 `--fail-on-finding` 退出码，且绝不隐式开启额外 T0 检查或改动浏览器 UA。CLI 中 `advisories` 与 `surface` 亦可在 `caliper.config.json` 中配置（`--guidelines`、`--layout-spec` 通过 CLI 参数传入）；SDK（`scanUrls`）通过 `analyzerOptions` 显式传入。

<details>
<summary><strong>T1 平台参考明细、T2 LayoutSpec v2 / DTCG 令牌导入与 T3 离线一致性命令</strong></summary>

#### T1 平台参考（`--guidelines`）

`auto` 按平台自动选取规范（手机视口的网页仍使用 `web-wcag`）。每视图 T1 合计上限 20 条（`guidelines.coverage` 统计 `eligible`、`evaluated`、`skipped`、`truncated`）。任一条规则评估即 `state: "measured"`；跨端规范/单位失配则整视图跳过（`profile-mismatch` / `unit-mismatch`，不输出 `ruleSkips`）。

| 平台与规范 | 规则 | 复核内容 |
| :--- | :--- | :--- |
| Android · `material3` | `compact-body-margin` | 视口宽度 `< 600 dp` 紧凑单栏基础视图，按 [Material 3](https://developer.android.com/design/ui/mobile/guides/layout-and-content/content-structure) **16 dp** 参考值复核正文起止边距。 |
| Android · `material3` | `android-touch-target-spacing` | [Google 无障碍指南](https://support.google.com/accessibility/android/answer/7101858)建议相邻实测 `hitRect` 触控热区间距至少 **8 dp**（不足两个或截断则跳过，排除推断边界及相接/重叠对）。 |
| Web · `web-wcag` | `web-target-size-minimum` | [W3C WCAG 2.2 SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) 最小目标尺寸 **24×24 CSS px**，保留直径 **24 CSS px** 间距圆例外（允许相切）。单次提取上限 2,048 次命中测试 / 2,560 条射线（截断以 `candidates-truncated` 跳过），不作为 WCAG 合规认证。 |
| iOS · `ios-hig` | `ios-layout-margins` | 按 [UIKit](https://developer.apple.com/documentation/uikit/uiview/layoutmargins) `layoutMarginsGuide` / `readableContentGuide` 实测值复核单栏正文边距（`analyzerOptions.layoutMargins` 优先于快照；缺失以 `missing-layout-margins-guide` 跳过，绝不猜测 16/20 pt）。 |
| macOS · `macos-hig` | `macos-pointer-target-size` | [Apple HIG 无障碍指南](https://developer.apple.com/design/human-interface-guidelines/accessibility)最小值 **20×20 pt**（推荐 **28×28 pt**），布局回退标 `measured.bounds: "layout"`，推断命中框标 `"estimated"`。 |
| Web · `web-wcag` | `web-minimum-readable-font-size` / `prose-line-height-and-measure` | 对低于阈值的中文（`< 12 px`）/拉丁文（`< 11 px`，豁免脚注）及超范围多行正文行高与行宽输出非扣分复核提示。 |
| iOS / Android / macOS | `ios-hig-typography-minimum` / `material3-typography-minimum` / `macos-hig-typography-minimum` | 当原生快照提供可选 `typography` 遥测时，按各端可读字号参考下限输出复核提示。 |
| 四端通用 | `inline-control-visual-height-range` / `icon-control-accessible-name` | 复核单行紧凑控件绘制视觉高度区间，以及缺失可访问名称的纯图标交互控件。 |

#### T2 `LayoutSpec`（`version: 2`）、W3C DTCG 2025.10 令牌导入与 T3 离线一致性

`LayoutSpec`（`version: 2`）统一了最多 256 条不相交宽度区间的边距 `rules`（`reference` 支持 `viewport`/`contentPane`/`safeContentPane`；`direction` 支持 `ltr`/`rtl`；`pageMargin.unit` 匹配平台）、`designTokens`（间距/圆角/字号/控件高度/品牌色，含 W3C DTCG 2025.10 复合 `$type: "typography"` 编译）、单视图组件约定（`drawerActions`、`modalActions`、`formLabels`、`typographyRoles`、`controlHeights`、`siblingSpacing`、`maxTextLines`、`edgeToEdgeSurfaces`、`darkSurfaceSlots`、`equalWidthGroups`）与作用域限定 T2→T3 证明（三节至少定义一项非空）。通过的项目规格仅抑制匹配覆盖边的 T1 正文边距提示或对应 L3 工艺建议。

```json
{
  "version": 2,
  "rules": [{
    "id": "orders",
    "platform": "android",
    "scope": "main",
    "reference": "viewport",
    "width": { "maxExclusive": 600 },
    "pageMargin": { "unit": "dp", "startMin": 16, "endMin": 16 }
  }]
}
```

```bash
# 将 W3C DTCG 2025.10 令牌编译为受校验的 LayoutSpec (version 2) 文件
caliper tokens import ./design.tokens.json --mapping ./mapping.json --out ./layout-spec.v2.json

# 运行 L2 令牌/约定检查 + L3 ai-slop 建议（对 L0 gridScore 与 --fail-on-finding 零影响）
caliper scan http://127.0.0.1:4173/ \
  --layout-spec ./layout-spec.v2.json \
  --advisories ai-slop \
  --surface marketing-landing \
  --fail-on-finding

# 离线跨视图一致性分析（分层、顺序无关、BH 校正精确对数二项检验）
caliper consistency ./reports/view-a/report.json ./reports/view-b/report.json \
  --out ./reports/consistency \
  --lang zh
```

</details>

---

## 典型工作流

### 1. Web 增强覆盖、光学 v2 与动态探针

CLI 参数严格按 **`显式 CLI 参数 > caliper.config.json > 固定默认值`** 生效（明确区分 `false`、`0` 与 `undefined`，全部布尔项支持 `--no-*`）。CLI 会自动加载当前工作目录的 `caliper.config.json`（包含 `advisories` 与 `surface` 等配置），而编程 SDK（`scanUrls`）仅接收显式传入参数、**不会**自动读取当前工作目录的 `caliper.config.json`。

默认 `standard` 与 `enhanced` Web 扫描均输出轻量 `provenance.reportSchemaVersion: 2`（默认 `standard` 零额外等待与截图开销）。所有凭据、userinfo、敏感查询参数、非路由 fragment 与 `/devtools/browser/<secret>` 路径均统一脱敏：普通非敏感查询参数（如 `?sort=asc`）在 `provenance` 中保留，而展示 URL、错误摘要与 `redirectedFrom` 会直接去除查询串。

```bash
# 多折页增强覆盖 + 光学 v2（APCA / Halo / 图标质心）+ 焦点探针 + CSS 根因归因
caliper scan http://127.0.0.1:5173/ \
  --coverage-mode enhanced --folds 3 --color-scheme both \
  --extended-checks --optical-v2 --focus-probe --root-cause \
  --out ./reports/enhanced --open
```

<details>
<summary><strong>完整 Web CLI 参数表（就绪隔离、增强覆盖、CDP 与探针）及 Web 提取说明</strong></summary>

#### Web 就绪与会话隔离

| CLI（`scan` / `dev`） | MCP（`layout_probe_scan`） | 未覆盖配置时的行为 |
| --- | --- | --- |
| `--ready-selector <css>` | `readySelector` | 等待首个匹配元素可见（跳过默认最多 5 秒的 `networkidle` 等待）。 |
| `--wait <ms>` | `waitAfterLoadMs` | 就绪后额外等待 0–60000 ms，默认 300。 |
| `--wait-for-fonts` | `waitForFonts` | 等待 `document.fonts.ready`，最多 1500 ms。 |
| `--timeout <ms>` | `timeoutMs` | 每个 URL 和视口组合的总预算，含图层探索（1000–120000 ms；`scan`/MCP 默认 25000，`dev` 默认 30000 另用于开发服启动）。 |
| `--allow-http-error-status` | `allowHttpErrorStatus` | 主动测量 HTTP 错误页（默认要求 HTTP 200–399）。 |
| `--allow-service-workers` | `allowServiceWorkers` | 显式允许 Service Worker（如本地 MSW mock 应用）；默认 `false` 阻止。 |
| `--concurrency <n>` | `concurrency` | 1–4 并发独立 `BrowserContext`（默认 1），同视口保持输入顺序。 |
| `--shared-session` | `sharedSession` | 串行扫描，在同一浏览器配置下复用页面。 |
| `--mobile-emulation` | `mobileEmulation` | 仅为 `iphone-15` / `pixel-8` 启用触摸、移动布局与移动 UA（仍按 Web `px` 测量）。 |

解读零告警前，请先检查 `partial`、`allFailed`、`failures`、`httpStatus`、`phase`、`timings`、`layerAttempts`、`imageErrors` 及 `opticalSkipReason`（`screenshot-failed` / `pixel-limit-exceeded`）。报告写入失败返回 `reportWriteErrors`（CLI 非零退出 / MCP `isError: true`）。

#### 增强覆盖、会话模式、光学 v2 与动态探针

| CLI 参数（`scan` / `dev`） | 用途与安全边界 |
| --- | --- |
| `--coverage-mode standard\|enhanced` | 默认 `standard`。`enhanced` 开启静默等待、同源 `<iframe>`（深度 2）、SPA LIFO 恢复与 0-DOM `pixel-fallback`。显式传入 `--coverage-mode standard` 始终优先，保持 `standard` 模式（不会被 `--folds` 或 `--full-page` 隐式提升）。 |
| `--folds <1..8>` / `--[no-]full-page` | 多折页滚动采样（`--full-page` 上限 5 折，与 `--folds` 互斥）。未显式指定 `--coverage-mode` 时，传入 `--folds > 1` 或 `--full-page` 自动进入 `enhanced` 覆盖模式。 |
| `--color-scheme light\|dark\|both` | 每种配色方案在独立 `BrowserContext` 中运行。 |
| `--consent-mode isolate\|dismiss` | 默认 `isolate`（零点击）；`dismiss` 仅在自有页面使用受限的反验证码/反提交安全处理器（绝不暴露给 MCP）。 |
| `--[no-]mobile-emulation` | `enhanced` 模式下手机预设自动开启移动模拟；显式 `--mobile-emulation` 或 `--no-mobile-emulation` 始终优先生效。 |
| `--storage-state <path>` | 以有界 `O_NOFOLLOW` 文件描述符读取 Playwright 会话状态并防止输出覆写（绝不暴露给 MCP）。 |
| `--cdp-url <url>` | 通过零依赖本地回环只读 CDP 过滤代理借用已有 Chromium 标签页。与 `storageState`、`sharedSession`、滚动、视口/配色修改、`dismiss`、`exploreLayers`、`focusProbe`、`responsiveSweep` 严格互斥；绝不发送 `Browser.close` 或 `Page.setFontFamilies`，断开或取消后原用户标签页保持存活（绝不暴露给 MCP）。 |
| `--max-observations <n>` / `--budget-ms <n>` | 限制最大观测槽位数（默认 `32`）与单目标预算（`1000..120000`，默认 `25000`）。 |
| `--extended-checks` | 开启 4 条新增 L0 扩展规则（`sibling-text-occluded`、`empty-chart-canvas`、`token-mid-break`、`sticky-column-mid-clip`），以及扩展的无边框动作链接对比度（`low-contrast-text`）与抽屉双 V 粘连按钮检测（`element-crowded`）。 |
| `--[no-]optical-v2` | 附加实验性 APCA `Lc`、Halo P15 与 2D 图标质心遥测，**绝不替换 WCAG 对比度比值、通过判定或严重度**。 |
| `--[no-]focus-probe` | 仅在自有 Chromium 上执行 CDP `:focus-visible`（WCAG 2.2 SC 2.4.11/2.4.13，`<= 12` 候选，A/B/A' 不变性校验）。 |
| `--[no-]responsive-sweep` | 单自有页面多宽扫描（`1440..320` + 同源 `@media` ±1，最多 12 个宽度），附跨断点字阶缩放与最窄端退化诊断（与 `folds > 1` 或 `exploreLayers` 互斥）。 |
| `--[no-]theme-switch-probe` | 同页浅↔深在线热切肤回归探针（`A -> B -> A'` 并校验状态还原；与 `--cdp-url` 互斥；CLI/SDK/MCP `layout_probe_scan` 均支持）。 |
| `--[no-]root-cause` | 在告警 ID 分配完成后，附加 9 种确定性 CSS 根因归因作为可选 `rootCause` 装饰；零自动改写。 |

#### Web 提取能力亮点

- **开放 `ShadowRoot` 有界穿透**（深度 `<= 6`、`<slot>` 扁平树父链、跨 Shadow 遮挡探测与多图层像素隔离）。
- **多语种与 RTL（`dir="rtl"`）精度增强**（右锚定镜像 X 导轨、右置表单标签配对、阿拉伯/波斯文及全下伸短词光学质心补偿）。
- **非 `<dialog>` 固定浮层隔离与遮挡剔除**（`fixedOverlayGroupId`、背面隐藏剔除、`opticalOcclusions`）。
- **覆盖置信度与 SPA 冷启动重试**：输出 `extractionConfidence`（`'normal' | 'low-coverage' | 'unscorable'`），首次 0 原子自动重试 SPA 水合，完整兼容 `tsx` 直跑。

</details>

### 2. 基线 Diff 回归验证（`layout_probe_diff` 与 SDK）

自动化场景调用 MCP `layout_probe_diff`，或在 SDK 中确认配置一致后对**完整扫描结果**调用 `diffScanFindings(before.results, after.results, { sameConfiguration: true })`：

- 先匹配可比视图，再核对规则、轴及主体/锚点（`testId` 或选择器；位置型选择器还须类型一致且归一化非空标签相同）。重复匹配标 `ambiguous`，身份缺失或覆盖不足标 `unverified`。
- **Provenance 护栏**：当**双方均缺** v2 `provenance`（如历史 0.8.1 报告）时，SDK `diffScanFindings(..., { sameConfiguration: true })` 允许依赖调用方显式担保；而 MCP `layout_probe_diff`（`diffExtendedScanViews`）严格要求双方均带 v2 `provenance`，缺省即返回 `comparable: false` 与 `unverified`——**绝不误标 `resolved`**。仅单侧缺 provenance 在两端均判不可比。
- **对比度修复证明**：`low-contrast-text` 消失后，仅在同一目标前次被探测且复扫通过像素对比度（`probedOpticalAtomIds` 与 `contrastPassedAtomIds`）时可标为 `resolved`；其他单侧像素告警保持 `unverified`。
- **跨状态锚点与热切肤 Diff**：向 `layout_probe_diff` 传入 `mode: "cross-state"`（或在 SDK 调用 `compareCrossStateViews` / `compareAnchorStability` / `compareThemeSwitch`），可验证配对状态间的锚点稳定性与浅↔深切肤回归，不影响默认 `mode: "regression"` 语义。

### 3. 多端扫描：原生 Android / iOS 与 macOS 14+

```bash
# 原生 Android（在线 ADB 逻辑 dp / 离线 UIAutomator XML + PNG）
caliper mobile --platform android --out ./reports/android --open
caliper mobile --platform android --tree ./window_dump.xml --screenshot ./screen.png --density 3 --min-touch-target 48 --out ./reports/android-ci

# 原生 iOS（在线 WebDriverAgent 或 Meta idb + simctl；逻辑 pt）
caliper mobile --platform ios --udid booted --wda-url http://127.0.0.1:8100 --out ./reports/ios --open

# 原生 macOS 离线 Protocol 1.0.0 JSON（Linux / macOS / Windows 均可运行，无需 Swift）
caliper macos --capture ./capture.json --screenshot ./window.png --out ./reports/macos-offline --lang zh

# 原生 macOS 14+ 在线单窗扫描（默认纯几何；显式传 --include-screenshot 开启截图光学检查）
caliper macos --bundle-id com.example.App --window-title "Settings" --out ./reports/macos-live
caliper macos --pid 12345 --window-id 4096 --include-screenshot --out ./reports/macos-optical
```

- **原生三端可选 `typography` 与 `visualBounds` 协议**：Android XML（`font-size`/`font-weight`/`line-height`/`text-color`/`line-count`/`visual-bounds`）、iOS 无障碍 JSON（`typography`/`visualFrame`）与 macOS Protocol `1.0.0`（`typography`/`visualFrameLocalPt`，安全脱敏输入框自动剥离）可全面解锁原生端的 L0 字号规则、L1 可读下限、L2 `typographyRoles`/`controlHeights` 与 L3 `craft` 建议；旧快照省略时 100% 兼容（`coverage.typography.state: "not-run"`）。
- **macOS Helper 与隐私边界**：在线采集依赖 [`tools/macos-capture/`](./tools/macos-capture/) 按需自建的 Swift Package（`ui-caliper-macos-capture`，Protocol `1.0.0`，逻辑 `pt`），默认 `npm`/`pnpm` 安装不引入 Swift/Xcode。`caliper macos` **不支持** `--geometry-only`，默认即纯几何（用 `--include-screenshot` 开启，或 `--no-include-screenshot` / `--include-screenshot=false` 显式关闭）；直接运行 `ui-caliper-macos-capture capture` 则默认截图，须显式传 `--geometry-only` 跳过。在线模式仅采集显式指定的单个窗口、绝不弹窗请求权限（录屏拒绝自动降级为纯几何），且辅助功能文本脱敏仅保护 JSON、**不会**遮挡 PNG 截图像素。离线 JSON 内的 `screenshot.filePath` 仅作元数据，绝不自动读盘。详见 [macOS 使用说明](./docs/MACOS_USAGE.md) 与 [macOS 采集 Helper 说明](./docs/MACOS_CAPTURE.md)。

### 4. TypeScript SDK 编程式调用

```ts
import {
  analyzeCaptureSnapshot,
  scanMacOSWindow,
  scanMobileTarget,
  scanUrls,
  summarizeReportCoverage,
  VIEWPORT_PRESETS,
  type CaptureSnapshot,
  type MobileScanOptions,
} from 'ui-caliper';

// 1. Web 多图层扫描（不会自动读取当前工作目录的 caliper.config.json）
const webReport = await scanUrls({
  urls: ['http://127.0.0.1:5173/'],
  viewports: [VIEWPORT_PRESETS['13inch']],
  exploreLayers: true,
  maxLayersPerPage: 6,
  analyzerOptions: { gridStepPx: 8 },
  outDir: './reports/web',
});

// 2. 原生移动端 / macOS + 共享覆盖率汇总
const nativeMeasurements: MobileScanOptions['nativeMeasurements'] = {
  windowSafeAreaInsets: { top: 44, bottom: 34 },
};
const mobileResult = await scanMobileTarget({ platform: 'ios', treePath: './tree.json', nativeMeasurements });
const macosResult = await scanMacOSWindow({ captureJsonPath: './capture.json' });
const coverage = summarizeReportCoverage(macosResult.results);

// 3. 在 Node 中分析自定义 CaptureSnapshot（像素检测需提供 rawScreenshotPng）
export function analyzeSnapshot(snapshot: CaptureSnapshot) {
  return analyzeCaptureSnapshot(snapshot, { outDir: './reports/custom', checkPillOptical: true });
}
```

> SDK 同时导出 `UI_CALIPER_VERSION`、`parseLayoutSpec`、`parseDtcgTokens`、`analyzeCrossViewConsistency`、`analyzeCrossViewTypographyConsistency`、`buildCrossViewTypographyObservations`、`detectSweepTypographyScaling`、`detectSweepNarrowDegradations`、`runThemeSwitchProbe`、`compareThemeSwitch`、`compareAnchorStability`、`compareCrossStateViews`、`analyzeDarkSurfaceGlare`、`CORE_FINDING_RULES`、`EXTENDED_ONLY_FINDING_RULES`、`FINDING_RULES`、`RULE_CATALOG`、`deriveExtractionConfidence`、`formatConfidenceScoreLabel`、`parseViewportSpec`，以及共享覆盖率辅助函数（`summarizeViewCoverage`、`summarizeReportCoverage`、`safePlatformLabel`、`safeUnitLabel`、`formatEvidenceSource`、`coverageDisclaimer`）。`scanMacOSWindow` 返回的 `MacOSScanOutcome` 不含 `coverageSummary`，请调用 `summarizeReportCoverage(result.results)` 计算。直接调用 `analyzePillOpticalAlignment` 按输入顺序取前 `maxPillsChecked` 个候选（`analyzeAtomsAndOptical` 与 `analyzeCaptureSnapshot` 会先规范排序）；`extractOptions.cardSelectors` 匹配元素仍须通过卡片可见性与几何校验。

---

## 实测基准与真实验证

| 评测集 | 核心结果与口径边界 |
| :--- | :--- |
| **1,216 站线上语料库**（[文档](./docs/ONLINE_SITE_CORPUS.md) / [`sites.json`](./docs/corpus/sites.json)） | **1,216 站 = 1,203 `active` + 13 `blocked-waf`**，覆盖 18 行业、18 种语言（含 8 个 `ar`/`he`/`fa` RTL）及 Tier 0–3（**741 条 `rejectedCandidates`** 另计）。Wave 1–4 实站盲扫已沉淀为 `test/wave1-p0-regressions.test.ts` 至 `wave4-r3-algorithm-regressions.test.ts`，附零依赖批跑脚本 `node scripts/run-corpus-benchmark.mjs`。 |
| **跨端合成故障注入评测**（[文档](./docs/CROSS_PLATFORM_EVALUATION.md)） | Web/Android/iOS 单变量故障注入（`300` / `1,500` 用例）+ 四端扩展预设（`--preset four-platform-scaled`，含离线 macOS Protocol `1.0.0`，文档记录的合成几何基线捕获 **`1,940/1,940`**）。**合成几何分数不代表实站或真机准确率。** |
| **历史基准测试**（[文档](./docs/BENCHMARK_REPORT.md)） | 200 题盲测：**总召回 95.1%（176/185）** · **干净页零告警 88.3%（53/60）** · **32/38 条规则 0 误报**（Batch 2 未知泛化集 **97.5% 召回**）；12 题专项集：**Bug 召回 100%（8/8）**，4 个复杂干净控制台总误报仅 1 条。 |
| **纯 TS 内核性能**（[文档](./docs/PERFORMANCE.md)） | **0.50 ms**（80 原子）/ **4.36 ms**（2,000 网格）/ **6.34 ms**（1,200 密集重叠），基于零依赖 STR R-Tree + OBB/SAT。 |

其他回归与原生样例记录：[实站离线回归](./docs/REAL_SITE_REGRESSION.md)（7 次命中、4 次历史误报、1 组漏采 + 1 个合成对照，不可推算整体准确率/召回率）、[原生几何复验](./docs/NATIVE_VALIDATION.md)、[23 项原生跨状态矩阵](./docs/NATIVE_STATE_MATRIX.md)、[iOS SwiftUI 模拟器样例验证](./docs/IOS_FIXTURE_VALIDATION.md)（[样例](./tools/native-fixtures/ios/README.md)；通过 `agent-device` 原始树内存重建，**非直接在线 WDA/`idb` 采集**）与 [Android View 样例验证](./docs/ANDROID_FIXTURE_VALIDATION.md)（[样例](./tools/native-fixtures/android/README.md)；Android 14 模拟器 18 次点击并离线复核重建 XML——**未验证直接 UIAutomator dump、Jetpack Compose 或实体设备**）。

---

## 文档导航

| 主题 | 文档链接 |
| :--- | :--- |
| 工程规范、平台细则与提取规则 | [docs/ENGINEERING_REFERENCE.md](./docs/ENGINEERING_REFERENCE.md) |
| 1,216 站线上语料库与 Wave 1–4 精度治理 | [docs/ONLINE_SITE_CORPUS.md](./docs/ONLINE_SITE_CORPUS.md) · [docs/corpus/sites.json](./docs/corpus/sites.json) |
| 跨端合成评测与历史评测报告 | [docs/CROSS_PLATFORM_EVALUATION.md](./docs/CROSS_PLATFORM_EVALUATION.md) · [docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md) |
| macOS 使用说明与 Swift 采集 Helper | [docs/MACOS_USAGE.md](./docs/MACOS_USAGE.md) · [docs/MACOS_CAPTURE.md](./docs/MACOS_CAPTURE.md) |
| 覆盖率契约、告警证据、图文接触与原生边界 | [docs/INTERFACE_COVERAGE.md](./docs/INTERFACE_COVERAGE.md) · [docs/FINDING_EVIDENCE.md](./docs/FINDING_EVIDENCE.md) · [docs/OPTICAL_CONTACT.md](./docs/OPTICAL_CONTACT.md) · [docs/NATIVE_BOUNDS.md](./docs/NATIVE_BOUNDS.md) |
| 性能预算与验收 | [docs/PERFORMANCE.md](./docs/PERFORMANCE.md) |

<details>
<summary><strong>架构总览（五层零豁免架构 DAG）</strong></summary>

Web 直接调用 `analyzeAtomsAndOptical`。原生适配器将 `CaptureSnapshot` 交给 `src/runtime/node-pipeline.ts` 的 `analyzeCaptureSnapshot`，复用同一内核。Android、iOS 和 macOS 在同帧分析、红线与局部裁图中复用已解码像素。递归 AST 守卫（`test/architecture-ssot.test.ts`）仅允许 `src/core/` 导入 `node:` 模块及解析后仍位于 `src/core/` 内的相对路径。

```text
                      ┌──────────────────────────────────────────────────┐
                      │              interfaces/ (外部入口层)              │
                      │  cli.ts | mcp/ | request-schema.ts (白名单校验)   │
                      └───────────────────────┬──────────────────────────┘
                                              │
                 ┌────────────────────────────┴────────────────────────────┐
                 ▼                                                         ▼
┌─────────────────────────────────────────────┐       ┌─────────────────────────────────┐
│            adapters/ (平台采集适配层)          │       │         report/ (报告层)         │
│  web/     : Playwright extractor/ (Shadow)  │──────▶│ html-report.ts + html/          │
│             + redline/page/ + layers/page/  │ 产出   │ coverage/ + diff-core.ts        │
│             + shields/page/ (水印/浮层盾)     │ 报告   │ (report.json / report.html 落盘) │
│  android/ : UIAutomator XML + ADB (dp)      │       └─────────────────────────────────┘
│  ios/     : WDA / idb + simctl (pt)         │
│  macos/   : AX Protocol 1.0.0 (pt)          │
│  shared   : native-xml-scanner.ts, mobile.ts│
└────────────────────┬────────────────────────┘
                     │ Web 直达内核，原生端通过 CaptureSnapshot
                     │ runtime/node-pipeline.ts（Node 快照分析与图像落盘）
                     ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│                 core/ (100% 平台无关纯计算内核 · 零反向依赖)                     │
│  rule-catalog.ts   50 条规则（46 核心 + 4 扩展）运行时单一真源元数据目录             │
│  guideline-catalog.ts / guidelines.ts  独立版本化 T1（12 条）平台参考与 T2 规格检查 │
│  typography-roles.ts / control-visual-metrics.ts  四端字号语义与控件视觉高度真源     │
│  target-guidelines.ts  Web、Android 和 macOS 的 T1 目标尺寸与间距检查             │
│  geometry.ts       基础几何、BoxRect 校验、视口预设与 IEC WCAG 亮度单一真源          │
│  spatial-index.ts  零依赖 STR 静态 R-Tree、4 向最近邻、OBB/SAT 碰撞与解析圆角 SDF     │
│  rails/            稀疏全局隐形像素导轨（O(N log N) 有界聚类 + 三态评估）              │
│  rules/spacing/    间距/边距/R-Tree+OBB碰撞/溢出/移动端安全区与热区/可选网格节奏       │
│  rules/typography/ 同侪字号漂移、标题倒挂、行盒挤压与同列控件视觉高度一致              │
│  rules/dom/        意外折行、横向滚动、拆分表头、图片变形、焦点环与粘性/固定遮挡        │
│  layer-rules.ts    跨图层浮层锚点对齐、遮挡/间隙与四边视口溢出                         │
│  dynamic/          跨断点字阶/最窄端退化、热切肤回归与跨态锚点稳定性                   │
│  optical/          SDF + 墨迹质心光学居中、WCAG/APCA v2 对比度、Halo 与局部 ROI 亮块  │
│  evidence/         边界/安全区来源证据、extractionConfidence 与遮挡上限降级           │
│  crops.ts          联合包围盒局部特写规划（留白 + 钳制 + 重叠合并）                    │
│  png-codec.ts      零依赖 PNG 编解码（node:zlib + CRC32 + tRNS + OOM 防护）          │
│  offscreen-redline Node 端纯像素离线红线合成与裁剪（1x/2x/3x 通用）                    │
│  i18n.ts / pipeline/  双语（zh/en）文案引擎与统一共享分析流水线                      │
└───────────────────────────────────────────────────────────────────────────────────┘
```

</details>

<details>
<summary><strong>报告产物、覆盖率证据与开发验证命令</strong></summary>

#### 报告产物

- `report.json` 为视图数组（`analysis.metrics`、`analysis.perf`、`analysis.findings[]`）。告警附 `evidence.measurement`、`evidence.limitations` 与 `reviewStatus`（初始 `unreviewed`），以及可选 `spacingMetrics`、`opticalMetrics` 与 `review`。图文接触净距未知或焦点净距缺失占位时 `deltaPx` 可为 `null`（详见[告警证据与人工复核](./docs/FINDING_EVIDENCE.md)）。
- 请将 `report.html` 与 `screenshots/` 一并保留。默认 `--screenshots on-finding` 仅在有告警视图保存截图（`--screenshots never` 关闭保存；`--no-pill-optical` 关闭光学检测；默认每视图最多 12 张裁图）。
- `coverageSummary`（`completeCoverageClaimed: false`）明确区分 `measured`、`not-run`（`no-screenshot`、`optical-disabled`、`occlusion-limit-exceeded`）与 `unknown`（绝不伪造 `0`）。原生安全区优先级：`explicit-config` > `window-insets` > `accessibility-tree`（仅采信贴边系统栏，绝不猜测键盘/应用栏/刘海/灵动岛/Home Indicator）> `heuristic-default`（`confirmed: false`）；全估算汇总为 `inferred-default`，混用汇总为 `mixed`，`macos` 为 `not-applicable`。

#### 开发与验证

```bash
# 干净构建 + 全仓类型检查 + SDK/产物/离线打包校验 + 单元测试与 Chromium 集成测试
rm -rf dist && pnpm typecheck && pnpm build && node scripts/sdk-surface.mjs && node scripts/check-product.mjs && node scripts/smoke-pack.mjs && pnpm test
pnpm test:perf

# 校验 1,216 站线上语料库 JSON 与 Markdown 逐字节同步（或重新生成统计与文档）
pnpm corpus:check
pnpm corpus:sync

# 复现四端合成几何基线 / 针对 Tier 0 黄金站点运行有界线上冒烟基准
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled
node scripts/run-corpus-benchmark.mjs --tier tier0-golden --limit 5
```

`pnpm test` 自动运行 `test/architecture-ssot.test.ts`（检查 `src/core/` 零反向依赖、50 条规则 `RULE_CATALOG` 对齐、`--lang en` 文案与 `sites.json` ↔ `ONLINE_SITE_CORPUS.md` 同步）。请逐条核对**退出码**：全量测试要求 8 个唯一性能样本，`pnpm test:perf` 要求五轮共 40 个样本（本地预算：内核网格/重叠 `<80 ms`，Chromium 虚拟列表与 5,000 原子表单索引 `<50 ms`，5,000 卡片对比 `<40 ms`）。

</details>

<details>
<summary><strong>版本范围（v0.10.2）、npm 包内容说明与升级迁移记录（v0.4.1 → v0.10.2）</strong></summary>

- **`v0.10.2` 核心更新**：
  - **15 项来自真实大型 React 19 + Ant Design 6 中后台（115 路由 / 230 视图）实扫的通用根因修复**：14px 细笔画中文双通道光学对比度校验（`single.ts` + `v2/action-text.ts`）、32px 分离表头 `overflow:hidden` + `overflow-x:auto` 的 `sticky-column-mid-clip` 漏报修复、单元格双行纵排角色归类、视口边缘裁切与原生 AX 贴边高度豁免、弱底/无边框图标钮与 Switch 同行豁免、`flex-wrap` 尾行非满行误报消除、弹窗直接 `Text` 节点 Range 度量、`LayoutScope` `"*"` 通配符与 `combobox` 表单控件识别、`inline-filter-bar` 识别、遮罩射线与覆盖率配额/目标组隔离与单原子 Fail-Closed Diff，以及 `ScanView.url` 脱敏保参与哈希截图命名。
  - **高信噪比测试体系与架构治理**：420 文件 / 3,009 用例均衡 7 分片 CI、72 簇真实 UI 四态语料 + 24 簇 SHA-256 密封留出集、AST 零违规反水守卫与权重解耦、变异器结果分级硬化，以及 85 项 macOS Swift 原生捕获单元测试。
- **版本范围（`v0.10.0` → `v0.10.1`）**：基于五层零豁免架构 DAG，覆盖 Web（`px`）、iOS（`pt`）、Android（`dp`）与 macOS 14+（`pt`）——L0 统一 50 条规则目录（46 核心 + 4 扩展，新增基于 1,203 站真实语料校准的四端字号一致性与同列控件视觉高度规则）、L1 12 条平台参考（新增四端可读字号、单行控件视觉高度区间与真实空名纯图标可访问名）、L2 `LayoutSpec` v2 支持 W3C DTCG 2025.10 复合 `$type: "typography"` 与 7 项新组件约定（`typographyRoles`、`controlHeights`、`siblingSpacing`、`maxTextLines`、`edgeToEdgeSurfaces`、`darkSurfaceSlots`、`equalWidthGroups`）、L3 `craft` 解锁移动/macOS 并新增字阶泛滥/控件视觉虚胖/局部 ROI 暗色亮块与 11 维跨界面字号一致性共识、原生三端可选 `typography` + `visualBounds` 协议、跨断点字阶与最窄端退化、`--theme-switch-probe` 在线浅↔深热切肤、`layout_probe_diff` `mode: "cross-state"` 跨状态锚点 Diff，以及 `v0.10.1` 二维规则网格 SSOT、模态遮罩光学隔离与 macOS 图标按钮归类。
- **npm 包内容说明**：npm tarball 仅包含 `dist/`、`README.md`、`LICENSE` 与 `package.json`。源码仓库另提供 [`tools/macos-capture/`](./tools/macos-capture/)、[`tools/native-fixtures/`](./tools/native-fixtures/)、[`evaluation/`](./evaluation/)、[`docs/corpus/sites.json`](./docs/corpus/sites.json)、[`scripts/`](./scripts/) 与完整测试。获取 `v0.10.2` 源码：`git clone --depth 1 --branch v0.10.2 https://github.com/ShellMonster/ui-caliper.git` 或 [v0.10.2.tar.gz](https://github.com/ShellMonster/ui-caliper/archive/refs/tags/v0.10.2.tar.gz)（`npm pack ui-caliper@0.10.2` 与 `ui-caliper-0.10.2.tgz` 仅为安装包）。
- **v0.9.0 → v0.9.2**：五层零豁免架构 DAG、单平铺 DOM Wire（`DomExtractResult`）、统一 Web 扫描引擎（`scan/runner.ts` + 只读回环 CDP `scan/cdp-runner.ts`）、CLI 懒加载、`--extended-checks`、光学 v2、动态探针、9 类 CSS 根因归因与 `layout_probe_diff` MCP 工具。
- **v0.6.0 → v0.7.0**：开放 `ShadowRoot` 有界穿透（`depth <= 6`）、RTL 右锚定 X 导轨与表单标签配对、阿拉伯/波斯文与下伸字母光学补偿、`fixedOverlayGroupId`、`extractionConfidence`、SPA 冷启动水合重试、`tsx` 兼容、严格 MCP 参数白名单、`reportWriteErrors` 异常退出，以及四端可见禁用控件统一保留几何检测同时豁免 `low-contrast-text` / `touch-target-too-small`。
- **v0.5.0 → v0.6.0**：新增 `macos` 平台（`caliper macos`、`layout_probe_macos_scan`、`scanMacOSWindow`）与 `coverageSummary`（`completeCoverageClaimed: false`）。
- **v0.4.3 → v0.5.0**：新增证据与复核元数据（`deltaPx: null` 表示未知，区别于实测零值）以及 `icon-text-contact`。
- **v0.4.1 → v0.4.3（R-Tree 破坏性变更）**：直接调用 `buildSpatialIndex` 时，每个 `SpatialItem` 须提供索引内唯一的 `orderKey`（非空字符串或有限数值；数值经 `String()` 转换，`1` 与 `"1"` 会冲突）。

</details>

## 开源协议

[MIT](./LICENSE) © 2026 ShellMonster
