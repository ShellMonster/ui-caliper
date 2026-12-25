# UI Caliper（`ui-caliper` / `caliper`）

[![CI](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml/badge.svg)](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/ui-caliper)](https://www.npmjs.com/package/ui-caliper)
[![Release](https://img.shields.io/github/v/release/ShellMonster/ui-caliper)](https://github.com/ShellMonster/ui-caliper/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English](./README.md) | **简体中文** | [1,216 站线上站点语料库](./docs/ONLINE_SITE_CORPUS.md) | [跨端合成评测](./docs/CROSS_PLATFORM_EVALUATION.md) | [历史评测报告（200+12 题与 11 个线上页面）](./docs/BENCHMARK_REPORT.md)

面向 **Web（React / Vue / 原生 HTML / Electron / Wails）+ 原生 iOS + 原生 Android + 原生 macOS 14+ 窗口** 的**全局隐形像素导轨、像素墨迹光学与多图层布局测量工具**（CLI · stdio MCP Server · TypeScript SDK）。

> **版本范围（`v0.9.2`）**：`ui-caliper@0.9.2` 基于五层零豁免架构 DAG（L0 统一 46 条规则目录、L1 几何、L2 单一 `LayoutSpec` v2 与 W3C DTCG 2025.10 令牌导入、L3 AI Slop/Craft/跨页一致性共识引擎）与全仓 SSOT 防腐守卫，提供 Web（`px`）、iOS（`pt`）、Android（`dp`）与原生 macOS 14+ 窗口扫描（`pt`），统一单 Schema DOM Wire（`DomExtractResult`）与统一 Web 扫描引擎（`scan/runner.ts` + 零依赖只读 loopback CDP `scan/cdp-runner.ts`），支持 CLI 子命令懒加载与原生参数严格校验、`--extended-checks` 扩展实检、二代零依赖光学（APCA/Halo/图标质心）与动态探针（`:focus-visible`/断点扫掠/浮层与网格）、9 类确定性 CSS 根因归因与 `layout_probe_diff` MCP 工具。

> **npm 包内容说明**：npm tarball 仅包含 `dist/`（四端编译产物：`caliper` CLI、stdio MCP Server 与 SDK 的 JS/TS 入口）、`README.md`、`README.zh-CN.md`、`LICENSE` 与 `package.json`。源码仓库另提供 tarball 未附带的内容：[`tools/macos-capture/`](./tools/macos-capture/) 下按需自建的 Swift 采集 helper（在线 macOS 窗口采集必需；离线 `caliper macos --capture` 不依赖它）、[`tools/native-fixtures/`](./tools/native-fixtures/) 下的原生样例、[`evaluation/`](./evaluation/) 下的确定性四端合成评测框架（[文档](./docs/CROSS_PLATFORM_EVALUATION.md)）、1,216 站线上语料库（[`docs/ONLINE_SITE_CORPUS.md`](./docs/ONLINE_SITE_CORPUS.md) / [`docs/corpus/sites.json`](./docs/corpus/sites.json)）、[`scripts/`](./scripts/) 下的语料批跑与同步脚本以及完整测试套件。获取 `v0.9.2` 对应源码：`git clone --depth 1 --branch v0.9.2 https://github.com/ShellMonster/ui-caliper.git` 或下载 [v0.9.2.tar.gz](https://github.com/ShellMonster/ui-caliper/archive/refs/tags/v0.9.2.tar.gz)；`npm pack ui-caliper@0.9.2` 与 Release 附件 `ui-caliper-0.9.2.tgz` 仅为安装包，不包含源码树（不含 `docs/corpus/` 与 `scripts/`）。

不依赖脆弱的整页像素 diff，直接基于**运行态真实逻辑坐标（`px` / `pt` / `dp`）+ 高清截图局部像素墨迹**，自动捕捉肉眼看着别扭但人工走查耗时的问题：微偏 2~10px 的对齐漂移、兄弟间距不匀、卡片内边距不对称、胶囊/按钮/输入框文字上下或左右偏位、图文不居中、元素碰撞溢出、下拉浮层错位、以及移动端安全区与触控热区违规，并自动生成带**问题局部高清红线特写并列墙**的中文 HTML 报告。

---

## 快速开始

### 安装与环境体检

```bash
# 方式一：直接从 npm 全局安装
npm i -g ui-caliper

# 方式二：从 GitHub Release 安装指定版本
npm i -g https://github.com/ShellMonster/ui-caliper/releases/download/v0.9.2/ui-caliper-0.9.2.tgz

# 方式三：在当前源码目录安装依赖、构建并全局链接 `caliper` 命令
pnpm install && pnpm build && npm link

# 首次使用 UI Caliper v0.9.2 扫描 Web 页面前，安装匹配的 Chromium
npx playwright@1.64.0 install chromium

# 一键体检 Node / Playwright Chromium / adb / xcrun simctl / idb / WDA 环境
caliper doctor
```

> **CLI 子命令懒加载与原生参数校验**：`caliper` 按子命令懒加载，`--version`、`--help` 与参数错误退出时完全不导入 Playwright；`caliper mobile` 与 `caliper macos` 严格执行按端参数白名单校验，遇到 Web/Dev/跨端选项或多余位置参数直接拒绝而非静默忽略。

### 1. Web 页面扫描（支持多视口、多图层自动展开与严格网格）

```bash
# 扫描在线页面或本地开发服，自动打开带局部红线特写墙的报告
caliper scan http://127.0.0.1:5173/#/dashboard http://127.0.0.1:5173/#/settings \
  --viewports 13inch,27inch-1080p,iphone-15 \
  --explore-layers \
  --max-layers 6 \
  --grid-step 8 \
  --lang zh \
  --out ./reports/web-check \
  --open

# 一键自动拉起本地前端服务 -> 等待就绪 -> 扫描全部路由 -> 自动关闭进程树
caliper dev "pnpm preview --host 127.0.0.1 --port 4173" \
  --port 4173 \
  --routes "#/dashboard,#/settings" \
  --viewports 13inch,27inch-1080p \
  --explore-layers \
  --open
```

内置视口预设：`13inch`（1280×800）、`14inch`（1440×900）、`27inch-1080p`（1920×1080）、`27inch-2k`（2560×1440）、`iphone-15`（393×852）、`pixel-8`（412×915），也支持任意 `WxH`（如 `1024x768`）。

每次自动交互后，`--explore-layers` 会核对网址、选中的标签页、控件状态和可见浮层。若恢复失败，会重新加载页面。若仍无法确认已恢复初始状态，则停止探索。

#### Web 就绪与会话隔离

| CLI（`scan` / `dev`） | MCP（`layout_probe_scan`） | 未覆盖配置时的行为 |
| --- | --- | --- |
| `--ready-selector <css>` | `readySelector` | 等待首个匹配元素可见，跳过默认的 `networkidle` 等待（最多尝试 5 秒）。 |
| `--wait <ms>` | `waitAfterLoadMs` | 就绪后额外等待 0–60000 ms，默认 300。 |
| `--wait-for-fonts` | `waitForFonts` | 随后等待 `document.fonts.ready`，最多 1500 ms。 |
| `--timeout <ms>` | `timeoutMs` | 每个 URL 和视口组合的总预算，含图层探索，范围 1000–120000 ms。`scan` 和 MCP 默认 25000，`dev` 默认 30000，开发服启动另用同样的时限。 |
| `--allow-http-error-status` | `allowHttpErrorStatus` | 主动测量 HTTP 错误页。默认要求已提交的 HTTP 主文档状态码在 200–399 之间。导航失败或缺失响应仍报错。 |
| `--allow-service-workers` | `allowServiceWorkers` | 显式允许页面注册 Service Worker（如本地 MSW mock 应用）；默认 `false` 阻止 Service Worker。 |
| `--concurrency <n>` | `concurrency` | 独立页面并发上限为整数 1–4，默认 1，另受像素预算限制。每个目标独享 `BrowserContext`，同视口结果保持输入顺序。 |
| `--shared-session` | `sharedSession` | 串行扫描，在同一浏览器配置下复用页面。 |
| `--mobile-emulation` | `mobileEmulation` | 仅为 `iphone-15` 与 `pixel-8` 启用触摸、移动布局和移动 UA，仍按 Web `px` 测量。 |

解读零告警前，先检查 CLI JSON 或 MCP 的 `partial`、`allFailed` 和 `failures`。可按视图查看 `httpStatus`、`phase`、`timings`、`layerAttempts` 与 `imageErrors`。截图失败或画面超限时仍可保留几何结果，`opticalSkipReason` 分别记录 `screenshot-failed` 或 `pixel-limit-exceeded`。

#### 增强覆盖、会话模式、光学 v2 与动态探针

CLI 参数严格按 **`显式 CLI 参数 > caliper.config.json > 固定默认值`** 生效（明确区分 `false`、`0` 与 `undefined`，全部布尔项均提供 `--no-*` 反向开关）。CLI 会自动加载当前工作目录的 `caliper.config.json`（包含 `advisories` 与 `surface` 等配置），而编程 SDK（`scanUrls`）仅接收显式传入参数、**不会**自动读取当前工作目录的 `caliper.config.json`。默认 `standard` 与 `enhanced` Web 扫描均输出轻量 `provenance.reportSchemaVersion: 2`，记录脱敏后的计划与配置身份及完整性（默认 `standard` 扫描零额外等待与截图开销）。所有凭据、userinfo、敏感查询参数（auth/token/secret/key/PII/高熵不透明 Token 等）、非路由 fragment 与 `/devtools/browser/<secret>` 路径均统一脱敏：普通非敏感查询参数（如 `?sort=asc`）在 `provenance` 中保留，而展示 URL、错误摘要与 `redirectedFrom` 会直接去除查询串。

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
| `--[no-]responsive-sweep` | 单自有页面多宽扫描（`1440..320` + 同源 `@media` ±1，最多 12 个宽度；与 `folds > 1` 或 `exploreLayers` 互斥）。 |
| `--[no-]root-cause` | 在告警 ID 分配完成后，附加 9 种确定性 CSS 根因归因作为可选 `rootCause` 装饰；零自动改写。 |

#### Web 提取

- **开放 `ShadowRoot` 有界穿透**：支持递归穿透开放 Web Components（深度 `<= 6`），完整保留 `<slot>` 扁平树父链与滚动裁切，支持跨 Shadow 遮挡探测与多图层像素隔离。
- **多语种与 RTL（`dir="rtl"`）精度增强**：RTL 容器自动切换右锚定镜像 X 导轨与右置表单标签配对，并对阿拉伯/波斯文及全下伸短词增加光学质心补偿。
- **非 `<dialog>` 固定浮层隔离与遮挡剔除**：自动将固定 Cookie/Consent 横幅与全屏引导遮罩按 `fixedOverlayGroupId` 子树隔离，避免与底页跨层碰撞或光学混组；同时执行背面隐藏剔除与前景遮挡掩码记录（`opticalOcclusions`）。
- **覆盖置信度、SPA 冷启动重试与 `tsx` 兼容**：输出 `extractionConfidence`（`'normal' | 'low-coverage' | 'unscorable'`）分层，首次提取 0 原子时自动重试 SPA 水合，并完整兼容 `tsx` 直接执行。
- **报告写入**失败时返回 `reportWriteErrors`，CLI 非零退出，MCP 标记 `isError: true`。

### 2. 原生 Android / iOS 扫描（在线真机/模拟器 + 离线 Dump）

```bash
# 原生 Android（在线 ADB 设备或模拟器，自动换算逻辑 dp 并离线合成红线 PNG）
caliper mobile --platform android --out ./reports/android --open

# 原生 iOS（通过 WebDriverAgent 或 Meta idb + simctl，逻辑 pt）
caliper mobile --platform ios \
  --udid booted \
  --wda-url http://127.0.0.1:8100 \
  --out ./reports/ios \
  --open

# 离线模式（直接消费导出的 UIAutomator XML / WDA JSON / idb JSON + 截图 PNG，适合 CI/Appium）
caliper mobile --platform android \
  --tree ./window_dump.xml \
  --screenshot ./screen.png \
  --density 3 \
  --min-touch-target 48 \
  --out ./reports/android-ci
```

### 2b. 原生 macOS 窗口扫描

```bash
# 离线模式（Linux / macOS / Windows 均可运行，无需 Swift；Protocol 1.0.0 JSON + 可选显式 PNG）
caliper macos --capture ./capture.json --screenshot ./window.png --out ./reports/macos-offline --lang zh

# 在线 macOS 14+ 单窗扫描（仅采集目标窗口；默认纯几何，不弹窗请求权限）
caliper macos --bundle-id com.example.App --window-title "Settings" --out ./reports/macos-live

# 在线 macOS 14+ 显式开启截图光学检查（可用 --include-screenshot=false / --no-include-screenshot 显式关闭；caliper macos 不支持 --geometry-only）
caliper macos --pid 12345 --window-id 4096 --include-screenshot --out ./reports/macos-optical
```

- **按需自建 Swift Helper（与 `caliper macos` 默认行为及参数区分）**：在线采集依赖 `tools/macos-capture/` 中的独立 Swift Package（`ui-caliper-macos-capture`，macOS 14.0+，Protocol `1.0.0`，逻辑 `pt`），仅需时自行编译，默认 `npm`/`pnpm` 安装不引入 Swift/Xcode 依赖。`caliper macos` **不支持** `--geometry-only`，默认即纯几何（显式传入 `--include-screenshot` 才开启截图，或通过 `--no-include-screenshot` / `--include-screenshot=false` 显式关闭）；而直接运行独立 Swift helper `ui-caliper-macos-capture capture` 时默认会尝试截图（`--geometry-only` 默认为 `false`），直接调用 helper 须显式传 `--geometry-only` 才会跳过 `ScreenCaptureKit`。
- **显式单窗与隐私边界**：在线模式仅采集显式指定的单个目标窗口（`--pid`、`--bundle-id` 或 `--window-id`），绝不主动申请或修改辅助功能/录屏权限（录屏拒绝时自动降级为纯几何结果）。传入 `--window-id` 时走 CoreGraphics 单窗查询；仅传 `--pid` / `--bundle-id`（无 `--window-id`）时，CoreGraphics 会先读取屏幕窗口目录再按目标 PID 过滤，然后仅采集目标窗口。辅助功能文本脱敏（`AXSecureTextField` 恒脱敏，可编辑输入框默认脱敏）仅保护 JSON 字段与子树，**不会**改变或遮挡 `ScreenCaptureKit` 生成的 PNG 截图像素——有像素级隐私要求时请保持 `caliper macos` 默认纯几何 / `--no-include-screenshot`（直接运行 Swift helper 时传 `--geometry-only`）。离线模式下 JSON 内的 `screenshot.filePath` 仅作元数据，绝不会自动读盘。详见 [macOS 使用说明](./docs/MACOS_USAGE.md) 与 [macOS 采集 Helper 说明](./docs/MACOS_CAPTURE.md)。

### 3. CI 门禁与初始化配置

```bash
# 在当前项目生成 caliper.config.json 默认配置
caliper init

# 检出 T0 缺陷或扫描异常时退出码为 1
caliper scan http://127.0.0.1:4173/ --json --fail-on-finding
```

### 4. 四层严格隔离的布局检查（L0 / L1 / L2 / L3）

| 层级 | 启用方式 | 每个视图的输出 |
| --- | --- | --- |
| T0 / L0 · 缺陷 | 默认分析（42 条核心规则）+ 可选 `--extended-checks`（+4 条扩展规则，`RULE_CATALOG` 共 46 条） | `findings[]` 记录几何、图层及有像素证据的光学缺陷。仅 L0 影响 `gridScore`、红线/裁图与 `--fail-on-finding`。 |
| T1 / L1 · 平台参考 | `--guidelines <profile>`（默认 `off`） | `guidelines.items[]` 仅供复核（`level: "info"`、`autoFix: false`，含可选 v2 焦点/APCA 参考），跳过时返回 `state: "skipped"` 与 `skipReason`。 |
| T2 / L2 · 项目规格 | `--layout-spec <path>`（`LayoutSpec` `version: 2`） | `specViolations[]` 记录边距/令牌/组件约定偏差、`specSkips`，以及作用域限定的 `passedProofs`（T2→T3）。 |
| T3 / L3 · 工艺与设计建议 | `--advisories off\|craft\|ai-slop\|all` + `--surface auto\|marketing-landing\|app-workspace` | `advisories` 独立通道（非扣分工艺建议 / 10 信号 S1–S10 `ai-slop` 共现门控），另支持离线跨视图 `caliper consistency`。 |

全部可选层级与动态观测（`comparisons` 通道：`overlay-scroll-lock-shift`、`heading-hierarchy-inversion`、`grid-unexpected-hole`，以及 `--focus-probe` 与 `--responsive-sweep` 观测——均不属于 L0 扩展规则）**与 L0 彻底隔离**：绝不污染 `findings`、`findingCount`、`gridScore`、红线/裁图、`--screenshots on-finding`、MCP 传统分页或 `--fail-on-finding` 退出码；开启 `--advisories`、`--guidelines` 或 `LayoutSpec` 绝不会隐式开启额外 T0 检查或改动 UA。CLI 中 `advisories` 与 `surface` 亦可在 `caliper.config.json` 中配置（`--guidelines`、`--layout-spec` 通过 CLI 参数传入）；SDK（`scanUrls`）则通过 `analyzerOptions` 显式传入，不会自动读取 `caliper.config.json`。

#### T1 平台参考

可选 `--guidelines off|auto|material3|ios-hig|web-wcag|macos-hig`。`auto` 按平台选择下表中的规范。手机视口的网页仍使用 `web-wcag`。

| 平台与规范 | 规则 | 复核内容 |
| --- | --- | --- |
| Android · `material3` | `compact-body-margin` | 视口宽度小于 **600 dp** 的紧凑单栏基础视图，按 [Material 3](https://developer.android.com/design/ui/mobile/guides/layout-and-content/content-structure) 的 **16 dp** 参考值复核正文起止边距。 |
| Android · `material3` | `android-touch-target-spacing` | [Google 无障碍指南](https://support.google.com/accessibility/android/answer/7101858)建议相邻触控热区间距至少为 **8 dp**。没有处于启用状态的非标签控件时，这条规则不计入 `eligible` 或 `skipped`。有候选控件时，实测 `hitRect` 目标不足两个或候选搜索被截断则跳过。比较时排除缺失或推断的热区，以及相接或重叠的热区对。 |
| Web · `web-wcag` | `web-target-size-minimum` | [W3C WCAG 2.2 SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) 的最小目标尺寸为 **24×24 CSS px**。对尺寸不足的目标，以其中心画一个直径为 **24 CSS px** 的圆。该圆与其他目标及其他小目标的圆均不重叠时，适用间距例外，允许相切。 |
| iOS · `ios-hig` | `ios-layout-margins` | 按 [UIKit](https://developer.apple.com/documentation/uikit/uiview/layoutmargins) 的 `layoutMarginsGuide` 或 `readableContentGuide` 实测值复核基础视图的单栏正文边距。未提供水平指南边距时以 `missing-layout-margins-guide` 跳过，不猜测 16 或 20 pt。 |
| macOS · `macos-hig` | `macos-pointer-target-size` | [Apple HIG 无障碍指南](https://developer.apple.com/design/human-interface-guidelines/accessibility)默认建议 **28×28 pt**，本规则按最小值 **20×20 pt** 复核。缺失 `hitRect` 时，提示以 `measured.bounds: "layout"` 标明布局框回退，推断的命中框标为 `"estimated"`。 |

**Web 检查范围。** 浏览器排除行内正文链接和被同层非浮层元素完全遮挡的目标。多图层扫描时，基础层会忽略已排除浮层造成的遮挡，以便独立测量底层页面。独立浮层内外的目标不互相比对。每次提取最多执行 2,048 次命中测试、发出 2,560 条射线。采样截断时以 `candidates-truncated` 跳过。同页等效控件、浏览器默认控件、必要呈现等例外仍需人工复核，检查结果不能作为 WCAG 合规认证。

**正文边距。** 测量基准为内容面板（默认视口）。通过的项目规则仅抑制匹配且已覆盖的边。iOS 可在 JSON 树对象或快照中提供以 pt 为单位的物理边距，例如 `layoutMargins: { left: 20, right: 20, source: 'layout-margins-guide' }`。SDK 的 `analyzerOptions.layoutMargins` 优先于快照。仅比较已提供的 `left` 和 `right` 边。可选的 `source` 接受 `layout-margins-guide`、`readable-content-guide` 或 `explicit`。

**结果解读。** 每个视图的 T1 规则合计最多展示 20 条提示。`guidelines.coverage` 统计候选规则数 `eligible`、已评估数 `evaluated` 和跳过数 `skipped`。`truncated` 合计因候选截断而跳过的规则数和超出展示上限的提示数。只要有一条规则完成评估，`state` 就是 `"measured"`，其他规则仍可能跳过。全部跳过时查看 `guidelines.skipReason`。当显式传入跨端规范（例如在 Web 上传入 `--guidelines material3`）或单位与当前平台不匹配时，整个视图跳过全部 T1 检查：`guidelines.state` 为 `"skipped"`，`guidelines.skipReason` 报告 `profile-mismatch` 或 `unit-mismatch`，且不输出 `ruleSkips`。其他情况下，若有规则跳过，`guidelines.ruleSkips[]` 会逐条列出 `ruleId` 和 `skipReason`。

#### T2 项目规格示例

将下例保存为 `layout.json`。它要求 Android 视口宽度小于 600 dp 时，正文起止边距均至少为 16 dp。示例假定导出树的密度倍率为 3。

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
caliper mobile --platform android --tree ./window_dump.xml --density 3 \
  --guidelines auto --layout-spec ./layout.json --json --fail-on-finding
```

`LayoutSpec`（`version: 2`）的 `rules` 最多接受 256 条边距规则，ID 必须唯一（且 `rules`、`designTokens`、`conventions` 三者至少须定义一项非空节）。同平台同作用域下，视口 `width` 区间（含 `min`，不含 `maxExclusive`）不得重叠。可用 `scope: "main"`，或唯一匹配已采集的值，如 `{"testId":"orders"}`、`{"regionId":"body"}` 或 `{"selector":"#orders"}`。选择器按已存元数据匹配。

- `reference` 可选 `viewport`、`contentPane` 或 `safeContentPane`。最后一种取面板与安全区交集，受约束的边缺少可信 inset 时跳过。可用 `direction` 指定阅读方向（`ltr` 或 `rtl`）。
- `pageMargin.unit` 须匹配平台（Web `px`、Android `dp`、iOS/macOS `pt`）。可用 `exact` 同时指定两边，或从 `startMin`、`startMax`、`endMin`、`endMax` 中选一项或多项。可选的 `tolerance` 默认为 0。

#### T2 `LayoutSpec`（version 2）、DTCG 令牌导入与 T3 离线一致性

`LayoutSpec`（`version: 2`）统一了边距 `rules`、`designTokens`（间距/圆角/字号/控件高度/品牌色）、单视图 `drawerActions` / `modalActions` / `formLabels` 约定，以及作用域限定的 T2→T3 品牌证明（例如在 `--advisories ai-slop` 中豁免已声明的品牌配色信号）。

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

---

## AI Agent / MCP Server 接入

内置零额外依赖的 stdio JSON-RPC MCP Server（`caliper mcp`），可直接接入 Claude Code、Cursor、Codex、T3 Code 等客户端，让 AI 改完 UI 后自动跑几何与光学自检：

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

暴露的 MCP 工具：
- `layout_probe_scan`：扫描一个或多个 Web URL（必填 `urls`，支持安全 Web 选项：`viewports`、`coverageMode`、`folds`、`fullPage`、`colorScheme`、`maxObservations`、`budgetMs`、`extendedChecks`、`opticalV2`、`focusProbe`、`responsiveSweep`、`rootCause`、`exploreLayers`、`maxLayersPerPage`、`checkPillOptical`、`captureCrops`、`waitAfterLoadMs`、`timeoutMs`、`gridStep`、`guidelines`、`layoutSpec`（`version: 2`）、`advisories`、`surface`、`outDir`、`lang`）。严格拒绝特权参数（`cdpUrl`、`storageState`、`consentMode: 'dismiss'`、任意脚本及可执行路径）。
- `layout_probe_diff`：将已有 `beforeReportJsonPath` 与本次 Web `scan` 复扫做严格差异对比（`{ beforeReportJsonPath, scan, maxChanges?, changeOffset?, statusFilter?, lang? }`，分页 `1..10000` 默认 `200`）。以 `O_NONBLOCK | O_NOFOLLOW` 限制在授权根目录内读取基线（拒绝 FIFO/符号链接），阻止覆写基线报告，`scan` 严格沿用 MCP Web 安全白名单，并校验完整 provenance 可比性（无 provenance 的 0.8.1 历史报告返回 `comparable: false` 与 `unverified`，绝不误标 `resolved`）。
- `layout_probe_mobile_scan`：必填 `platform`（`ios` 或 `android`）。离线扫描传入 `treePath`，可选配同帧 `screenshotPath`。支持 `density`、`minTouchTarget`、`safeAreaTop`、`safeAreaBottom`、`gridStep`、`checkPillOptical`、`captureCrops`、`timeoutMs`、`outDir` 和 `lang`。
- `layout_probe_macos_scan`：扫描 macOS Protocol `1.0.0` 离线采集文件（`captureJsonPath`，可选显式 `screenshotPath`）或显式单窗在线采集（`pid` / `bundleId` / `windowId`，可选 `windowTitle`，默认 `includeScreenshot: false`），拒绝可执行路径覆写及移动端专属参数。
- `layout_probe_doctor`：检查 Node、Playwright Chromium 与 `adb`/`simctl`/`idb`/`WDA` 移动端工具链状态（并包含 macOS 采集 Helper 与只读权限诊断）。

全部扫描工具均执行严格参数白名单校验，返回紧凑的视图级与顶层 `coverageSummary`（`web` / `ios` / `android` / `macos` 默认单位分别为 `px` / `pt` / `dp` / `pt`），并在报告落盘失败时透传 `reportWriteErrors` 与 `isError: true`。详见[接口覆盖率契约](./docs/INTERFACE_COVERAGE.md)。

### 紧凑响应与分页

三个扫描工具均接受 `guidelines` 和内联 `layoutSpec` 对象。扫描同一份 Android 导出树时，`tools/call` 的参数如下。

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

将 `result.content[0].text` 解析为 JSON。`views[].findings[]` 提供 `axis`、`deltaKind`、`subjectRect`、选择器及可用的 `testId` / `anchorTestId` 等紧凑证据。全部视图失败或报告写入失败时，扫描返回 `isError: true`。局部失败请查看 `partial`。

- `maxFindings` 限制**所有视图合计**返回的 T0 告警数（整数 1–10000，省略时返回全部保留的告警）。`findingOffset` 为非负整数，默认 0。检查 `totalFindings` 与 `truncated`，若有 `nextFindingOffset`，将其作为下次的 `findingOffset`。
- 每次翻页都会重新扫描，动态页面的结果可能变化。偏移量大于 0 时，即便到达末页，`truncated` 仍为真。指定 `outDir` 可保存单次扫描的完整报告。

### 比较两次扫描（MCP `layout_probe_diff` 与 SDK）

自动化场景可直接调用 MCP `layout_probe_diff` 完成基线与复扫对比；或在 SDK 中确认配置一致后，对**完整扫描结果**调用 `diffScanFindings(before.results, after.results, { sameConfiguration: true })`。两者均先匹配可比视图，再核对规则、轴及主体和锚点的 `testId` 或选择器。位置型选择器还要求类型一致且归一化后的非空标签相同。重复匹配标记为 `ambiguous`，身份缺失或覆盖不足标记为 `unverified`。当**双方均缺** v2 `provenance`（如历史 0.8.1 报告）时，SDK `diffScanFindings(..., { sameConfiguration: true })` 允许依赖调用方显式担保的 `sameConfiguration: true` 执行对比；而 MCP `layout_probe_diff`（`diffExtendedScanViews`）严格要求双方均带 v2 `provenance`，缺省即返回 `comparable: false` 与 `unverified`（绝不误标 `resolved`）；仅单侧缺 provenance 在两端均判不可比。

`low-contrast-text` 消失后，只有同一目标在前次被探测、复扫时通过像素对比度检查，才可标为 `resolved`（通过各自的决策记录映射 `coverage.optical.probedOpticalAtomIds` 与 `contrastPassedAtomIds`）。仅可见、获得豁免或同位置另一控件通过都无法确认修复。其他仅出现于单次扫描的像素告警仍为 `unverified`。经验证的变化还可标记为 `new` 或 `persisting`。

[![MCP Server](https://glama.ai/mcp/servers/badge/ShellMonster/ui-caliper)](https://glama.ai/mcp/servers/ShellMonster/ui-caliper)

---

## 实测效果展示

### 交互式 HTML 报告 · 问题局部红线特写并列对比墙

![HTML 报告局部红线特写并列对比墙](docs/assets/demo-report-wall.png)

### 典型检测场景局部高清红线特写（均由本工具实测生成）

| 跨卡片隐形 X 导轨漂移（`x-rail-right-drift` / `x-rail-left-drift`） | 同行底边错位 & 高度不统一（`y-rail-row-misalign` / `row-height-inconsistent`） |
| :---: | :---: |
| ![跨卡片右边缘漂移](docs/assets/demo-cross-card-drift.png) | ![同行底边错位与高度不一致](docs/assets/demo-row-misalign.png) |
| **胶囊内文字上下视觉间距不均（`pill-text-vertical-asymmetry`）** | **兄弟元素间距不均匀（`sibling-gap-inconsistent`）** |
| ![胶囊文字像素墨迹上下留白检测](docs/assets/demo-pill-optical.png) | ![同行兄弟间距不均匀](docs/assets/demo-sibling-gap.png) |
| **下拉选择器多图层自动展开巡检（`popover-anchor-misalign` + 浮层内选项间距）** | **红线图例说明** |
| ![下拉选择器浮层错位与内部选项间距](docs/assets/demo-dropdown-layer.png) | <ul><li><strong>蓝色框</strong>：参考基准元素 / 视觉胶囊外框 / 浮层触发器</li><li><strong>红色 / 琥珀框</strong>：偏离脱轨元素 / 真实文字墨迹框 / 错位浮层</li><li><strong>虚线导轨 &amp; 标尺</strong>：隐形像素导轨、上下留白与间隙偏差数值</li></ul> |

### iOS 与 Android 原生布局红线示例

我们根据[匿名原生布局样本](docs/NATIVE_VALIDATION.md)离线重建界面，并刻意调整点击区域。以下红线由 UI Caliper 扫描合成页面及对应控件树生成。

**iOS · 设置列表两行重叠 6 pt**（`element-overlap`）

![红色横带标出“通知”与“声音与触感”两行点击区域重叠的 6 pt](docs/assets/demo-ios-overlap.png)

**Android · 底部导航出现 8 dp 间隙**（`sibling-gap-inconsistent`）

![“计时器”与“秒表”的点击区域相隔 8 dp，其余相邻区域均无间隙](docs/assets/demo-android-gap.png)

---

## 实测基准与真实站点回测

[历史评测](./docs/BENCHMARK_REPORT.md)覆盖 200 题盲测、12 题专项测试及 11 个线上页面。下表数据仅适用于当时的样本与规则集。

| 评测集 | 核心实测结果 |
| :--- | :--- |
| **200 题盲测基准集**（140 缺陷页 + 60 干净页，6 视口 + 多图层） | **总召回 95.1%（176/185）** · **干净页零告警 88.3%（53/60）** · **32/38 条规则 0 误报** |
| └ **Batch 2 未知泛化集**（100 题独立盲写） | **召回 97.5%（77/79）** · **整题全命中 96.9%（63/65）** |
| **12 题真实 Issue 与高难算法专项集**（固定栏遮挡、45° OBB+SAT、拆分表头、下伸字母） | **Bug 召回 100%（8/8）** · **4 个复杂干净控制台总误报仅 1 条** |
| **纯 TS 内核计算性能**（80 / 2,000 网格 / 1,200 密集重叠原子） | **0.50ms** / **4.36ms** / **6.34ms**（STR 静态 R-Tree + OBB/SAT） |

`pnpm test` 包含[实站离线回归](./docs/REAL_SITE_REGRESSION.md)，重建了 7 次真实命中、4 次历史误报和 1 组漏采，另有 1 个合成漏检对照。不能据这些精选样本推算整体准确率或召回率。[原生离线复验](./docs/NATIVE_VALIDATION.md)用模拟器观察结果重建最小控件树，仅核对几何，未验证物理真机或驱动在线采集。

新增评测与原生样例记录：
- **1,216 站线上语料库与 Wave 1–4 实站精度治理**（[docs/ONLINE_SITE_CORPUS.md](./docs/ONLINE_SITE_CORPUS.md)）：以单一真源清单 [`docs/corpus/sites.json`](./docs/corpus/sites.json) 驱动（**1,216 站 = 1,203 `active` + 13 `blocked-waf`**，覆盖 18 个行业分类、18 种语言标识含 8 个 `ar`/`he`/`fa` RTL 站点及 Tier 0–3 分层。`rejectedCandidates` 另计 **741 条未入库候选记录**）。经 Wave 1–4 四轮线上盲扫沉淀为 `test/wave1-p0-regressions.test.ts` 至 `test/wave4-r3-algorithm-regressions.test.ts` 回归集，并附零依赖批跑脚本 `node scripts/run-corpus-benchmark.mjs`。
- **跨端合成故障注入评测**（[docs/CROSS_PLATFORM_EVALUATION.md](./docs/CROSS_PLATFORM_EVALUATION.md)）：覆盖 Web / Android / iOS 默认三端（`300` / 扩展 `1,500` 用例）与四端扩展预设（`--preset four-platform-scaled`，含离线 macOS Protocol `1.0.0`，文档记录的合成几何基线捕获 **`1,940/1,940` 用例**）。**合成几何分数不代表实站或真机准确率**（仅测纯几何、单图层、合成控件树）。
- **原生跨状态离线回归矩阵**（[docs/NATIVE_STATE_MATRIX.md](./docs/NATIVE_STATE_MATRIX.md)）：23 项离线测试，基于手工重建的 Android XML 与 iOS WDA/idb 树覆盖语义合并、RTL/大字号控件、滚动复用、横竖屏与非整数缩放。
- **原生样例验证记录**：[iOS SwiftUI 模拟器样例验证](./docs/IOS_FIXTURE_VALIDATION.md)（[样例 README](./tools/native-fixtures/ios/README.md)）在 iOS 模拟器上通过 `agent-device` 原始树内存重建完成验证，**并非直接在线 WDA 或 `idb` 采集**；[Android View 样例验证](./docs/ANDROID_FIXTURE_VALIDATION.md)（[样例 README](./tools/native-fixtures/android/README.md)）已在 Android 14 模拟器上对自建 View 样例完成 18 次点击，并由 `agent-device` 原始树重建 XML 完成离线复核，**未验证直接 UIAutomator dump、Jetpack Compose 或实体设备**，且不宣称完整热区测定。

---

## 架构总览

Web 直接调用 `analyzeAtomsAndOptical`。原生适配器将 `CaptureSnapshot` 交给 `src/runtime/node-pipeline.ts` 的 `analyzeCaptureSnapshot`，复用同一内核。Android、iOS 和 macOS 在同帧分析、红线与局部裁图中复用已解码像素。递归 AST 检查只允许内核导入 `node:` 模块及解析后仍位于 `src/core/` 内的相对路径。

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
│  rule-catalog.ts   46 条规则（42 核心 + 4 扩展）运行时单一真源元数据目录             │
│  guideline-catalog.ts / guidelines.ts  独立版本化 T1 平台参考与 T2 项目规格检查   │
│  target-guidelines.ts  Web、Android 和 macOS 的 T1 目标尺寸与间距检查             │
│  geometry.ts       基础几何、BoxRect 校验、视口预设与 IEC WCAG 亮度单一真源          │
│  spatial-index.ts  零依赖 STR 静态 R-Tree、4 向最近邻、OBB/SAT 碰撞与解析圆角 SDF     │
│  rails/            稀疏全局隐形像素导轨（O(N log N) 有界聚类 + 三态评估）              │
│  rules/spacing/    间距/边距/R-Tree+OBB碰撞/溢出/移动端安全区与热区/可选网格节奏       │
│  rules/dom/        意外折行、横向滚动、拆分表头、图片变形、焦点环与粘性/固定遮挡        │
│  layer-rules.ts    跨图层浮层锚点对齐、遮挡/间隙与四边视口溢出                         │
│  optical/          SDF + 墨迹质心光学居中、WCAG/APCA v2 对比度、Halo 与表面可见性    │
│  evidence/         边界/安全区来源证据、extractionConfidence 与遮挡上限降级           │
│  crops.ts          联合包围盒局部特写规划（留白 + 钳制 + 重叠合并）                    │
│  png-codec.ts      零依赖 PNG 编解码（node:zlib + CRC32 + tRNS + OOM 防护）          │
│  offscreen-redline Node 端纯像素离线红线合成与裁剪（1x/2x/3x 通用）                    │
│  i18n.ts / pipeline/  双语（zh/en）文案引擎与统一共享分析流水线                      │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## 检测规则全景（46 条规则：42 核心 + 4 扩展）

桌面端 `macos`（`pt`）复用平台无关的导轨、间距、光学（提供显式截图时）与浮层规则，并禁用 Web 专属 DOM 规则以及移动端专属的 `safe-area-violation` 与 `touch-target-too-small`。

**分数比较。** 除文字对比度外，`gridScore` 对规则、严重度、区域、浮层、主体类型和分组均相同的告警依次按全额、½、¼ 等比例扣分。分组优先使用 `controlGroupId`，缺失时使用 `directParentId`，两者均缺失时每条全额扣分。文字对比度按严重度和对比度区间单独分组，累计最多扣 18 分。折扣保留每条告警，历史分数宜在相同分析器版本和配置下比较。

### 1. 稀疏导轨与尺寸对齐（6 条 · `src/core/rails/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `x-rail-left-drift` | Web / iOS / Android / macOS | 同区域或跨卡片左边缘偏离全局 X 导轨（默认区内 2–10 px/pt/dp，跨区 2–8；RTL 容器自动镜像至右锚定对齐） |
| `x-rail-right-drift` | Web / iOS / Android / macOS | 同区域或跨卡片右边缘偏离全局 X 导轨（支持 RTL 右锚定镜像对齐） |
| `y-rail-row-misalign` | Web / iOS / Android / macOS | 同一视觉行内控件底边与中线未共线 |
| `y-rail-card-top-drift` | Web / iOS / Android / macOS | 并排卡片顶边轻微错位 |
| `y-rail-card-bottom-drift` | Web / iOS / Android / macOS | 并排卡片底边差一点对齐 |
| `row-height-inconsistent` | Web / iOS / Android / macOS | 比较同行控件高度，包含输入框与按钮。分段控件、胶囊各自只与同类比较。两按钮分属不同已知组且任一带换行轴时跳过。 |

### 2. 外部间距、区块呼吸感、边距、碰撞溢出、网格与移动端规范（18 条 · `src/core/rules/spacing/`）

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
| `form-label-control-misalign` | Web / iOS / Android / macOS | 表单 `<label>` 与配对输入框（支持 LTR/RTL）垂直中线错位或同列标签-控件水平间距不统一 |
| `responsive-stretch-overflow` | Web / macOS | 视口宽 ≥1600，输入框宽 ≥1200 且占视口宽度 ≥72%，高 ≤56（Web px 或 macOS pt）。 |
| `safe-area-violation` | iOS / Android | 控件侵入安全区超过 1 个逻辑单位，豁免导航栏子树。请逐边核对来源与确认状态，复核估算值。 |
| `touch-target-too-small` | iOS / Android | 有效命中框（优先 `hitRect`，缺失时回退布局框 `rect`）任一维度比阈值小超过 0.5 个逻辑单位。默认采用 iOS 推荐 `44×44pt`（Apple HIG 最小 `28×28pt`）和 Android 建议 `48×48dp`，可用 `--min-touch-target`（16–96）覆盖。 |
| `spacing-off-grid` | Web / iOS / Android / macOS | **默认关闭。** `--grid-step <n>` 检查卡片内边距和相邻间距，两个元素即可检查。同组跨行的有效间距仍参与检查，可见分隔线会切断该间距。 |

触控告警仅在命中框实测时填写 `spacingMetrics.measuredPx`。若 `hitRect` 的 `boundsEvidence.hit` 为 `heuristic-default`，则标记为估算（`isInferred: true`）。仅有布局框时实际热区未知。红线和裁图使用相同的有效边界。

窗口与无障碍树混合提供 inset 时，快照通过 `snapshot.safeArea.edgeSources` 逐边标注。查看 `coverage.safeArea` 各边的 `source` 和 `confirmed`。显式配置和实测边优先，缺失的上下边采用未确认的 `heuristic-default` 估算，缺失的左右边保持未知。

### 3. 胶囊 / 按钮 / 输入框像素墨迹光学对齐、真实对比度与边界可见性（10 条 · `src/core/optical/`）

圆角 SDF 裁剪与墨迹质心帮助区分可见文字和控件留白。`scanUrls` 默认开启光学检测，通过 Chromium 的 `--disable-lcd-text` 请求灰度文字抗锯齿，报告截图也会受影响。`analyzeOpenPage`、外部截图与原生采集沿用原渲染，LCD 抗锯齿可能导致[图文接触检测](./docs/OPTICAL_CONTACT.md)误报或漏报。

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `pill-text-vertical-asymmetry` | Web / iOS / Android / macOS | 检查文字上下留白。由 2–5 个 ASCII 字母、数字或句点组成且含数字的胶囊，上下留白均至少为 3 个单位时，质心偏移阈值取常规阈值与 1.5 个单位中的较大值。 |
| `pill-group-text-padding-drift` | Web / iOS / Android / macOS | 在同区域、同浮层内比较子类型、控件标签和分组相同的同行文字留白。宽度比 ≤3，高度差 ≤4 个单位，纵向重叠至少为较矮控件高度的一半。 |
| `pill-text-horizontal-asymmetry` | Web / iOS / Android / macOS | 胶囊/按钮内容（图标+文字整框）左右视觉留白不对称 |
| `icon-text-misalign` | Web / iOS / Android / macOS | 胶囊/按钮内图标与文字视觉中心线未垂直对齐 |
| `icon-text-gap-drift` | Web / iOS / Android / macOS | 同区域多个带图标元素的图文间距不统一 |
| `icon-text-contact` | Web / iOS / Android / macOS | 需要 `iconTextHint`。检查按钮图标和文字在同一扫描行的墨迹。`opticalMetrics.iconTextRowGap` 为 0 表示实测紧贴，负值估计疑似重叠深度，正值不告警。缺少证据时无法判断接触。 |
| `field-text-optical-drift` | Web / iOS / Android / macOS | 输入框/搜索框（含纯描边白底输入框）内文字垂直偏位 |
| `field-group-text-inset-drift` | Web / iOS / Android / macOS | 同列外框左对齐的多个输入框，内部文字左内边距不齐 |
| `low-contrast-text` | Web / iOS / Android / macOS | 对比度 >1.05:1 的合格文字样本按正文 4.5:1、大字 3:1 检查。按 WCAG 2.2 1.4.3 换算，Web 大字为常规 ≥24 CSS px，粗体（字重 ≥700）≥14 × 96/72 ≈ 18.67 CSS px。原生端常规 ≥18 pt/sp，粗体 ≥14 pt/sp。阈值按未舍入比值判断。若四舍五入会将未达标的比值显示为达标，报告向下截取两位小数。每个有墨迹的横向分箱只取一个峰值颜色。若支持同一前景色的分箱不足三分之二，复扫不记录对比度通过证据。若所有峰值都低于适用阈值，仍按最高实测对比度告警。 |
| `surface-boundary-invisible` | Web / iOS / Android / macOS | 浅底卡片与页面背景亮度融化（`>= 3/4` 边无可见边框或底色对比） |

### 4. Web DOM 排版完整性与媒体规则（5 条 · `src/core/rules/dom/`）

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `control-unexpected-wrap` | Web | 按钮/胶囊短文案意外折成多行（只读 `Range.getClientRects()` 精准判定） |
| `horizontal-page-overflow` | Web | 整页 `scrollWidth` 超出视口宽度，产生意外横向滚动条 |
| `table-header-cell-misalign` | Web | 表格列头 `<th>` 与首行数据格 `<td>` 左右边缘错开（`>= 2px`） |
| `image-aspect-distortion` | Web | `<img>` 加载失败（`naturalWidth === 0`）或宽高比变形 `>= 1.18×`。变形检查跳过 SVG 来源以及 `object-fit` 为 `cover`、`contain`、`scale-down`、`none` 的图片。 |
| `focus-ring-clipped` | Web | 控件靠近裁切容器边缘，焦点环有静态裁切风险。需用键盘聚焦控件，确认实际描边是否被裁切。 |

### 5. 多图层 / 下拉选择器与浮层跨层规则（3 条 · `src/core/layer-rules.ts`）

Web 自动巡检恢复页面时会验证原控件状态，必要时重载基线页面，绝不按坐标点击空白处。若遮罩或页面样式限制使图层无法可靠隔离，保留几何结果，并在 `opticalSkipReason` 中记录跳过光学检测的原因。

对同级遮罩，Chromium 在光学候选控件中心检查叠放顺序。底图位于控件后方时继续测量。若遮罩覆盖控件、命中结果不足以判断前后关系，或检查超限（每帧最多 32 个候选遮罩、64 个候选控件），该帧保留几何结果并记录 `backdrop`。

分层扫描按图层拆分元素并校验浮层几何。原生多层可能共用一张合成截图，被遮挡区域的像素可能来自上层。当原生图层生成的遮挡掩码数量超过 `MAX_OPTICAL_OCCLUSIONS`（256）时，该层像素光学检测会保守降级为 `not-run` 并记录 `disabledReason: 'occlusion-limit-exceeded'`（含 `occlusionCount` / `occlusionLimit`），保留几何检测而光学缺陷保持未验证。

| 规则 ID | 适用端 | 检测内容 |
| :--- | :---: | :--- |
| `popover-anchor-misalign` | Web / iOS / Android / macOS | 下拉框/菜单/浮层边缘与触发器左/右/居中参考线近失偏位（2~16px/pt/dp） |
| `popover-anchor-gap` | Web / iOS / Android / macOS | 下拉框/菜单/浮层遮挡触发器、贴死无间隙或间距异常过大 |
| `popover-viewport-overflow` | Web / iOS / Android / macOS | 浮层/弹窗/抽屉/Sheet 展开后超出视口任意四边被截断 |

---

## TypeScript SDK 编程式调用

在项目中安装 `ui-caliper`，使用 Node ESM。Web 示例需要本地服务监听 5173 端口。快照函数无需浏览器，像素检测需要快照包含 `rawScreenshotPng`。

```ts
import {
  analyzeCaptureSnapshot,
  scanUrls,
  type CaptureSnapshot,
  VIEWPORT_PRESETS,
} from 'ui-caliper';

// 1. Web 多图层扫描（支持自定义声明式交互步骤打开业务弹窗/抽屉）
const webReport = await scanUrls({
  urls: ['http://127.0.0.1:5173/'],
  viewports: [VIEWPORT_PRESETS['13inch']],
  exploreLayers: true,
  maxLayersPerPage: 6,
  analyzerOptions: { gridStepPx: 8 },
  outDir: './reports/web',
});
console.log(webReport.reportHtmlPath, webReport.reportWriteErrors);

// 2. 在 Node 中分析自定义平台快照
export function analyzeSnapshot(snapshot: CaptureSnapshot) {
  return analyzeCaptureSnapshot(snapshot, {
    outDir: './reports/custom',
    checkPillOptical: true,
  });
}
```

直接调用 `analyzePillOpticalAlignment` 时，按输入顺序取前 `maxPillsChecked` 个合格候选。统一入口 `analyzeAtomsAndOptical` 和 `analyzeCaptureSnapshot` 会先对原子规范排序。

在 `scanUrls` 中，匹配 `extractOptions.cardSelectors` 的元素仍须通过卡片的可见性和几何条件检查。

SDK 还导出 `UI_CALIPER_VERSION`（包版本单一真源）、`parseLayoutSpec`（`LayoutSpec` `version: 2`）、`parseDtcgTokens`（W3C DTCG 2025.10 编译器）、`analyzeCrossViewConsistency`（离线跨视图一致性引擎）、统一 46 条规则目录及共享辅助函数（`CORE_FINDING_RULES`、`EXTENDED_ONLY_FINDING_RULES`、`FINDING_RULES`、`RULE_CATALOG`、`deriveExtractionConfidence`、`formatConfidenceScoreLabel`、`parseViewportSpec`）、`scanMacOSWindow`（离线 Protocol `1.0.0` 与在线 macOS `pt`，见 [macOS 使用说明](./docs/MACOS_USAGE.md)）、调用方原生测量输入 `MobileScanOptions['nativeMeasurements']`（包顶层未导出 `NativeCaptureMeasurements` 类型，用于传入 Android/iOS 安全区与视图边界，见[原生安全区与边界证据](./docs/NATIVE_BOUNDS.md)），以及共享覆盖率辅助函数（`summarizeViewCoverage`、`summarizeReportCoverage`、`safePlatformLabel`、`safeUnitLabel`、`formatEvidenceSource`、`coverageDisclaimer`，见[接口覆盖率契约](./docs/INTERFACE_COVERAGE.md)）。`scanMacOSWindow` 的返回值 `MacOSScanOutcome` 不含 `coverageSummary` 字段，需调用 `summarizeReportCoverage(result.results)` 计算（仅 CLI `--json`/文本与 MCP 直接包含 `coverageSummary`）：

```ts
import {
  scanMacOSWindow,
  scanMobileTarget,
  summarizeReportCoverage,
  type MobileScanOptions,
} from 'ui-caliper';

const nativeMeasurements: MobileScanOptions['nativeMeasurements'] = {
  windowSafeAreaInsets: { top: 44, bottom: 34 },
};
const mobileResult = await scanMobileTarget({
  platform: 'ios',
  treePath: './tree.json',
  nativeMeasurements,
});
const macosResult = await scanMacOSWindow({ captureJsonPath: './capture.json' });
const coverage = summarizeReportCoverage(macosResult.results);
console.log(mobileResult.results.length, coverage.completeCoverageClaimed);
```

### 升级注意（v0.6.0 → v0.7.0）

- **Web 实站提取与精度升级**：新增开放 `ShadowRoot` 有界穿透（深度 `<= 6`、`<slot>` 扁平树父链）、RTL（`dir="rtl"`）右锚定镜像 X 导轨与表单标签配对、阿拉伯/波斯文及全下伸短词光学补偿、非 `<dialog>` 固定 Cookie/遮罩子树隔离（`fixedOverlayGroupId`）、`extractionConfidence` 分层、SPA 冷启动水合重试以及 `tsx` 直跑兼容。
- **单一真源与严格接口契约**：SDK 新增导出 `FINDING_RULES`、`RULE_CATALOG`、`deriveExtractionConfidence`、`formatConfidenceScoreLabel` 与 `parseViewportSpec`；全部 MCP 扫描工具执行严格参数白名单校验，`caliper scan --timeout` 覆盖导航，`reportWriteErrors` 在 CLI 触发非零退出并在 MCP 返回 `isError: true`。
- **四端禁用控件统一口径**：可见禁用控件现在四端统一保留几何对齐与间距检测，同时豁免 `low-contrast-text` 与移动端 `touch-target-too-small`。

### 升级注意（v0.5.0 → v0.6.0）

- 新增 `macos` 平台、`caliper macos` 命令、`layout_probe_macos_scan` MCP 工具与 `scanMacOSWindow` SDK API。在线采集仅针对显式指定的单个窗口，绝不弹窗请求权限。
- CLI（`--json` 与文本）与 MCP 扫描响应现在包含 `coverageSummary`（`completeCoverageClaimed: false`）；SDK 扫描结果通过 `summarizeReportCoverage(result.results)` 计算。

### 升级注意（v0.4.3 → v0.5.0）

- `report.json` 和 CLI/MCP 摘要中的告警可包含证据与人工复核元数据。`deltaPx: null` 表示未知，应与实测零值区分。例如，焦点净距未知且用 0 占位，或 `icon-text-contact` 缺少净距时，都会返回 `null`。即使缺少可选明细，已有的明确偏差值也可能保留。
- 新增光学与证据分类（包括图文接触检查）可能让此前看似干净的页面出现新增 finding。
- 光学指标仍是基于可见墨迹与几何的估计；边界 case 仍应结合截图与局部特写做人工复核。

### R-Tree 迁移（v0.4.1 → v0.4.3）

**直接调用 `buildSpatialIndex` 时有破坏性变更**。每个 `SpatialItem` 现在都必须提供稳定且在同一索引内唯一的 `orderKey`。键可以是非空字符串或有限数值。数值会通过 `String()` 转为字符串，因此 `1` 和 `"1"` 会被判为重复键。

```ts
import { buildSpatialIndex } from 'ui-caliper';

const item = { minX: 0, minY: 0, maxX: 40, maxY: 20, value: { id: 'save' } };
const index = buildSpatialIndex([{ ...item, orderKey: item.value.id }]);
```

---

## 报告产物

- `report.json` 是视图数组，每个视图含 `analysis.metrics`、`analysis.perf` 和 `analysis.findings[]`。CLI `--json` 与 MCP 摘要使用 `views[].findings[]`。每条告警含 `evidence.measurement`、`evidence.limitations` 和 `reviewStatus`（初始为 `unreviewed`）。`spacingMetrics`、`opticalMetrics` 和带来源的人工复核 `review` 均为可选字段。
- 报告和摘要的 `deltaPx` 可为 `null`，例如图文接触净距未知，或焦点净距缺失且内核用 0 占位。焦点净距 `spacingMetrics.measuredPx` 实测为 0 时，相对建议值 3 px 的偏差为 −3。对比度偏差则是比值之差。详见[告警证据与人工复核](./docs/FINDING_EVIDENCE.md)。
- 请将 `report.html` 与 `screenshots/` 一起保留。视图的 `screenshotPath` 指向全览图，通过 `crops[].findingIds` 关联告警及其 `cropScreenshotPath`。多条告警可共用一张裁图，也可能无图（默认每视图最多 12 张裁图）。默认 `--screenshots on-finding` 仅为有告警的视图保存截图。`--screenshots never` 关闭截图保存，`--no-pill-optical` 关闭光学检测。Web 图层隔离失败时保留几何结果，视图的 `opticalSkipReason` 记录跳过原因。
- **运行时覆盖率与安全区证据**：CLI（`--json` 与文本）与 MCP 直接输出 `coverageSummary`（`completeCoverageClaimed: false`）；SDK 扫描返回值（如 `scanMacOSWindow`）不含 `coverageSummary` 字段，需调用 `summarizeReportCoverage(result.results)`（或 `summarizeViewCoverage(view)`）。覆盖率明确区分 `measured`、`not-run`（`no-screenshot`、`optical-disabled`、`occlusion-limit-exceeded`）与 `unknown`（缺失或历史数据绝不伪造 `0`），且不宣称完整热区测定。原生安全区优先级为 `explicit-config` > `window-insets` > `accessibility-tree`（仅采信贴边系统栏，绝不猜测输入法键盘、应用导航栏、刘海、灵动岛或 iOS Home Indicator）> `heuristic-default`（`confirmed: false`）。已知边全为估算时汇总为 `inferred-default`，配置、实测、估算类别混用时汇总为 `mixed`。`macos` 为 `not-applicable`。详见[接口覆盖率契约](./docs/INTERFACE_COVERAGE.md)与[原生安全区与边界证据](./docs/NATIVE_BOUNDS.md)。

## 开发与验证

```bash
# 干净构建 + 全仓类型检查 + SDK/产物/离线打包校验 + 全部单元测试与 Chromium 集成测试
rm -rf dist && pnpm typecheck && pnpm build && node scripts/sdk-surface.mjs && node scripts/check-product.mjs && node scripts/smoke-pack.mjs && pnpm test
pnpm test:perf

# 校验 1,216 站线上语料库 JSON 与 Markdown 逐字节同步（或重新生成统计与文档）
pnpm corpus:check
pnpm corpus:sync

# 复现四端合成几何基线
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled

# 针对 Tier 0 黄金站点运行有界线上冒烟基准
node scripts/run-corpus-benchmark.mjs --tier tier0-golden --limit 5
```

`test/architecture-ssot.test.ts` 已在 `pnpm test` 中自动运行，递归检查 `src/core/` 零反向依赖、46 条规则 `RULE_CATALOG` 对齐、`--lang en` 下的英文标签与说明以及 `docs/corpus/sites.json` 与 `docs/ONLINE_SITE_CORPUS.md` 同步一致。

逐条检查**退出码**。全量测试要求 8 个唯一性能样本，`pnpm test:perf` 要求五轮共 40 个样本。本地内核网格与密集重叠场景须 <80 ms，Chromium 虚拟列表与 5,000 原子表单索引检查须 <50 ms，5,000 卡片跨态对比须 <40 ms。漏样、重复或失败都会导致非零退出，即使 Vitest JSON 显示 `success: true` 也应判失败。详见[性能预算与验收](./docs/PERFORMANCE.md)。

## 开源协议

[MIT](./LICENSE) © 2026 ShellMonster
