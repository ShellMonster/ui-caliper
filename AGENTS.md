# AGENTS.md

本文件为所有参与 **`ui-caliper`**（UI Caliper · 跨端全局隐形像素导轨几何布局、像素墨迹光学与多图层测量引擎 · TypeScript + Playwright + Vitest）开发的 AI 助手与开发者提供强制工程护栏、四层架构单向依赖铁律、算法与性能不变量以及修改后必跑验证命令。产品介绍与使用说明见 `README.md`。

## 1. 项目定位与强制工程红线

- **跨端运行态几何 + 像素光学 + 多图层测量，框架无关**：
  - 面向 **Web（React / Vue / 原生 HTML / Electron / Wails）+ 原生 Android + 原生 iOS**，通过真实屏幕逻辑坐标（Web `px` / iOS `pt` / Android `dp`）与高清截图局部像素墨迹，统一检测 41 条布局、区块间距、光学对比度、碰撞溢出、排版媒体、移动端规范与多图层规则，并支持 `--lang zh|en` 双语诊断与报告。
  - **严禁耦合业务项目假设**：`src/adapters/web/dom-extractor.ts` 中禁止写死业务项目的 Tailwind 类名或私有 `data-*` 属性作为唯一识别路径；任何卡片、标题栏、分段控件、胶囊、下拉项与表单控件识别都必须具备跨框架通用启发式（AntD / MUI / Element / Radix / shadcn / 原生 HTML / ARIA role），并支持通过 options 扩展自定义选择器。
- **四层架构单向依赖铁律（`core / adapters / report / interfaces`）**：
  - **`src/core/` 必须保持 100% 平台无关与零反向依赖**：`src/core/` 下所有文件**只允许导入 `node:*` 与 `./*`**，严禁任何 `../adapters`、`../report`、`../interfaces` 导入！
  - Web / Android / iOS 适配器统一将采集结果归一为 `CaptureSnapshot`，调用 `src/core/` 完成分析与离线红线渲染；报告生成与落盘归属 `src/report/`；CLI / MCP 归属 `src/interfaces/`。
- **零兼容包袱**：修改类型定义、CLI 参数、目录结构、报告结构或数学接口时一步到位，禁止保留废弃旧别名或双轨转发壳。
- **Playwright 浏览器函数严格自包含**：
  - 任何传入 `page.evaluate(fn, arg)` 的浏览器执行函数（如 `extractVisualAtomsInBrowser`、`renderRailCanvasOverlayInBrowser`、`clearRailCanvasOverlayInBrowser` 以及 `browser.ts` 中所有辅助探针函数）**严禁引用函数外部的模块导入变量或闭包 helper**，且只接收单个可序列化参数对象，避免序列化后在浏览器报 `ReferenceError`。

## 2. 数学模型、光学引擎与多图层不变量

- **稀疏导轨与确定性有界聚类（`src/core/rails.ts`）**：
  - 严禁按屏幕宽/高分配稠密像素数组（如 `2560 × 1440`）；导轨仅针对实际存在的元素边缘按坐标排序生成。
  - `buildSparseRails` 必须保持有界直径（`maxDiameter = alignTolerancePx * 2`）与中位数中心，防止连续漂移链（如 `0, 1.4, 2.8, 4.2`）被串联吞并成单条巨轨。
  - 每个元素边缘必须明确归类为 `aligned`、`off_rail` 或 `new_rail`；X 轴与 Y 轴共用同一套兼容同行资格判定（严格排除祖先-后代包含关系）；`bottom` 与 `midY` 的脱轨归属、目标导轨（`YB-*` vs `YM-*`）与偏差像素必须独立记录与计算。
  - 跨区域 X 导轨对比必须强制要求相同 `subKind`、采用更紧捕获半径（默认 `crossRegionXCaptureRadiusPx = 8px`），并对非卡片元素要求多区域共识锚点（`>= 2` 兼容成员且分布于 `>= 2` 区域）。
  - `GridMetrics` 必须同时输出 `railCoverageRatio`、`offRailRatio` 与 `gridScore`，避免零对齐混乱页面显示 100 满分。
- **间距、边距、碰撞与移动端规则不变量（`src/core/spacing-rules.ts`）**：
  - **二维 X 空间分桶碰撞检测**：`element-overlap` 与 `element-crowded` 必须采用全局水平分桶（`BUCKET_W = 160`）+ 按 `rect.bottom` 最小值驱逐策略（**严禁仅按 `regionId` 分片漏检跨区重叠，严禁 FIFO `shift()` 挤掉长跨度高大控件**），并配合 `seenPeers` 去重与单元素比较上限保证近线性耗时。
  - **嵌套卡片隔离**：每个原子仅归属**最近卡片祖先**（最深嵌套、最小面积）；`card-padding-inconsistent` 按卡片嵌套深度分层比较并排除祖先-后代卡片对。
  - **兄弟间距与可选网格**：保留 `gap === 0` 参与 `sibling-gap-inconsistent`；`spacing-off-grid` 默认关闭（显式传 `gridStepPx` 才开启），并覆盖 `>= 2` 元素相邻间距与卡片内边距。
  - **移动端导航栏安全区豁免**：Android（`Toolbar`/`BottomNavigationView`/`TabLayout`/`NavigationBar` 等）、iOS（`NavigationBar`/`TabBar`/`Toolbar`）与 Web（`nav`/`[role="navigation"]`）必须在适配器遍历阶段向下传播 `VisualAtom.inNavContainer`，在 `safe-area-violation` 中豁免导航栏子树。
- **像素墨迹光学检测不变量（`src/core/pill-optical.ts`）**：
  - 必须采用**逐行圆角轮廓裁剪**（排除全圆角胶囊四角露白，同时兼容深色底白字胶囊）与**壁厚探测**（支持纯描边白底输入框）；自动精修视觉胶囊边界消除 iOS 44pt 扩大热区干扰。
  - 被视口边裁断的半截胶囊/按钮/输入框必须跳过，严禁误报；拉丁下伸字母（`g, j, p, q, y`）自动放宽垂直不对称容差；像素侧 `content-clipped-or-overflow` 与水平不对称互斥防重报。
- **多图层隔离与安全自动展开护栏（`src/core/layer-rules.ts`, `src/adapters/web/browser.ts`, `src/adapters/android/index.ts`, `src/adapters/ios/index.ts`）**：
  - Web 多图层模式下 `base` 层与所有父浮层必须启用 `excludeOverlays: true`（剪枝 `el !== rootScope` 的子孙可见 `dialog`/`alertdialog`/`drawer`/`listbox`/`menu`），确保内外层严格 disjoint、无跨层重叠误报；`includeOverlayOptions` 下记录 `option`/`menuitem` 后跳过其后代内嵌交互控件防重复提取。
  - Web 自动触发器发现仅允许明确只读语义（`combobox`、`listbox`、`menu`、未选中 `tab`、指向菜单/列表框的 `aria-controls`），**禁止自动点击泛化 `[aria-haspopup="true"]` 与危险动作词按钮**；每层结束后必须按 `Escape → toggle → 安全空白点击 → 基线重载` 分级恢复并验证状态。
  - Android / iOS 原生浮层拆分必须递归收集嵌套浮层并过滤同框结构壳（`PopupDecorView > DropDownListView` / 同尺寸嵌套 `XCUIElementTypePopover`），确保每层 `atoms` 严格隔离；`popover-anchor-misalign` 与 `popover-anchor-gap` 仅作用于贴靠型浮层（`dropdown`/`menu`/`popover`），`popover-viewport-overflow` 作用于全部浮层。

## 3. 性能、虚拟列表与低 CPU/内存硬边界

- **严禁 `O(N²)` 退化与无上限遍历**：
  - `src/core/rails.ts` 与 `src/core/spacing-rules.ts` 必须对活动窗口、单轨成员检查、单元素碰撞比较次数、最大原子数（`HARD_MAX_ATOMS`）与最大 findings 数（`MAX_FINDINGS`）施加硬上限；`test/rails.test.ts` 与 `test/spacing-and-mobile-rules.test.ts` 中的 **2,000 网格原子 + 1,200 密集重叠卡片** 压测必须保持 `< 80ms`。
- **单次只读 DOM 提取与子树剪枝（`src/adapters/web/dom-extractor.ts`）**：
  - 提取阶段严禁任何 DOM 写操作（零 Layout Thrashing）；每个节点的 `getBoundingClientRect()` 与 `getComputedStyle()` 必须经 `WeakMap` 缓存复用。
  - 必须使用 `TreeWalker` + `FILTER_REJECT` 在 `O(1)` 剪枝 `hidden`、`display: none`、`visibility: hidden`、`<svg>`/`<script>`/`<style>` 与视口外裁切容器子树；可见性判定必须计算全部 `overflow: auto/scroll/hidden/clip` 祖先交集，并对表格行与 `div` 虚拟列表项执行 `maxRowsPerTable` 采样上限。
- **轻量 Overlay 与零原生依赖离线合成（`src/adapters/web/redline-overlay.ts`, `src/core/offscreen-redline.ts`）**：
  - Web 透视层统一使用**单个固定定位 HiDPI `<canvas>` 节点**绘制，传输载荷必须走 `buildOverlayDto(analysis)` 最小化 DTO。
  - Node 端离线红线合成基于纯 TS `png-codec.ts` + `offscreen-redline.ts`，零第三方原生编译依赖，位图字体按 Unicode code points 测宽并按 `focusClip` 宽度自动截断 badge。

## 4. 安全、健壮性与资源清理边界

- **统一参数与几何校验**：
  - 所有核心公共入口（`analyzeRailGrid`、`analyzeSpacingAndGeometry`、`analyzeAtomsAndOptical`、`analyzeLayerAnchorRules`）必须共享 `validateViewportDimensions`（`200..7680` × `200..4320`）；`AnalyzerOptions`、`BoxRect`（含 `width/height/midX/midY` 几何自洽）、`LayerMeta`、`scaleFactor`/`density`、`timeoutMs`、`waitAfterLoadMs`、`exploreLayers`/`maxLayersPerPage`/`layerInteractions` 与 CLI/MCP 参数必须拒绝 `NaN`、`Infinity`、负数与越界值，抛出明确 `RangeError`/`TypeError`。
- **PNG 与原生树解析安全上限（防 OOM / Zip-Bomb / 畸形输入）**：
  - `src/core/png-codec.ts` 必须执行全 chunk CRC32 校验、chunk 顺序与 `colorType/bitDepth` 合法组合校验、Grayscale/RGB/Indexed `tRNS` 支持、40M 总像素上限、`64MB` 输入 / `48MB` IDAT 上限与 `inflateSync({ maxOutputLength })` 防 zip-bomb。
  - Android / iOS 适配器离线读取前 `stat()` 限制文件大小（树 `<= 20MB`，截图 `<= 64MB`）；XML/JSON 解析阶段即施加最大节点数（`50,000`）与最大嵌套深度（`128`）硬上限，XML 扫描器支持单/双引号属性并在 EOF 校验未闭合标签；**屏幕视口尺寸只能从显式参数、截图或非浮层主应用窗口推断，严禁用越界浮层坐标撑大 viewport**。
  - iOS 在线采集按驱动选择截图途径（`idb` 优先 `idb screenshot`，仅 Simulator 回退 `simctl`），截图失败时保留已获取的控件树继续完成导轨分析并记录 `deviceInfo.screenshotError`。
- **异常清理与报告落盘保障**：
  - Web `<canvas>` 叠加与截图必须包裹在内层 `try/finally` 中确保移除叠加层；`scanUrls` 的 `browser.close()` 与报告落盘必须采用嵌套 `try/catch/finally` 隔离，关闭失败绝不阻断报告写入；`writeScanReportFiles` 分别写入 `report.json` 与 `report.html` 并显式返回 `errors`（禁止静默吞错）。
- **HTML 报告防 XSS（`src/report/html-report.ts`）**：
  - 所有动态文本、URL、selector、标题、图层标签、错误信息必须经过 `escapeHtml`，截图路径必须经过 `basename`，样式类（如 `severity`、`platform`、`unit`、`layerKind`）必须通过严格白名单函数映射。

## 5. 目录结构速览

```text
src/
├── core/                         # 100% 平台无关纯计算内核（严禁任何 ../ 跨层导入）
│   ├── types.ts                  # 核心数据结构（VisualAtom, PixelRail, OpticalTextMetrics, SpacingAnnotation, LayerMeta, CaptureSnapshot, OverlayDto）
│   ├── rails.ts                  # 纯数学稀疏导轨引擎（O(N log N) 聚类 + 二分查找 + 分片扫描线 + 指标 + 额外规则合并）
│   ├── spacing-rules.ts          # 纯数学跨端间距/区块零缝隙/标题亲密性/四边边距/二维X分桶碰撞/网格列宽/居中/表单标签/大屏拉伸/移动端安全区与热区引擎
│   ├── dom-rules.ts              # 纯数学 DOM 排版完整性规则引擎（意外折行、横向滚动溢出、表头列错位、图片拉伸/裂图、焦点环裁切）
│   ├── i18n.ts                   # 零依赖中英双语（zh/en）文案选择与参数校验
│   ├── layer-rules.ts            # 纯数学跨图层浮层锚点对齐、间隙/遮挡与视口溢出检测引擎
│   ├── pill-optical.ts           # 跨端胶囊/按钮/输入框像素墨迹光学对齐 + 真实像素 WCAG 对比度 + 卡片表面边界可见性引擎
│   ├── crops.ts                  # 问题区域局部裁剪规划器（联合包围盒留白 + 视口钳制 + 高重叠合并 + 上限保护）
│   ├── png-codec.ts              # 零第三方依赖 PNG 编解码与像素裁剪器（node:zlib + CRC32 + tRNS + OOM/zip-bomb 防护）
│   ├── offscreen-redline.ts      # 平台无关 Node 端离线红线合成器（蓝/红框、虚线导轨、间距/内边距/光学标尺、重叠红区、安全区线与局部裁剪）
│   └── pipeline.ts               # 统一平台无关核心分析流水线（analyzeAtomsAndOptical / analyzeCaptureSnapshot）
├── adapters/                     # 平台采集适配层（统一产出 CaptureSnapshot 调用 core）
│   ├── web/
│   │   ├── dom-extractor.ts      # Web 浏览器运行态只读提取器（WeakMap 缓存 + TreeWalker 剪枝 + 虚拟列表采样 + 胶囊/浮层选项提取）
│   │   ├── redline-overlay.ts    # Web 单 <canvas> 蓝/红双色全屏与局部聚焦红线渲染器（严格自包含）
│   │   ├── browser.ts            # Web Playwright 扫描编排器（桌面+移动视口、2x Retina 局部裁剪、安全多图层自动巡检）
│   │   └── dev-runner.ts         # 一键拉起开发服 -> 等就绪 -> 扫描 -> 自动销毁进程树
│   ├── android/
│   │   └── index.ts              # 原生 Android 适配器（UIAutomator XML 有界解析 -> dp 归一 + 嵌套浮层拆分 + ADB 在线/离线抓取）
│   ├── ios/
│   │   └── index.ts              # 原生 iOS 适配器（WDA JSON/XML & idb JSON 有界解析 -> pt + 嵌套浮层拆分 + WDA/idb/simctl 抓取）
│   └── mobile.ts                 # 移动端统一扫描编排入口（单/多图层隔离分析与离线多帧合并）
├── report/
│   └── html-report.ts            # 自包含交互式中文 HTML 报告生成器与独立落盘（report.json / report.html，含平台/图层徽章、特写并列墙）
├── interfaces/
│   ├── cli.ts                    # 全局 CLI 入口（caliper scan / dev / mobile / doctor / init / mcp）
│   └── mcp.ts                    # 零额外依赖 stdio JSON-RPC MCP Server（Web + Mobile）与跨端 doctor 诊断
└── index.ts                      # 库公共导出（内核层、报告层、平台适配器层与接口层清晰分层）
test/
├── rails.test.ts                   # 导轨纯数学单测、三态评估、边界校验、2000 网格 + 1200 重叠性能压测、XSS 测试
├── spacing-and-mobile-rules.test.ts # 间距/边距/二维碰撞/溢出/移动端安全区与热区/网格节奏单测、回归测试与联合性能压测
├── crops-cli-mcp.test.ts           # 局部裁剪规划、并列报告墙 XSS 防护、MCP JSON-RPC 协议测试
├── mobile-and-optical.test.ts      # PNG 编解码安全边界、胶囊/图标/输入框光学检测、Android/iOS 适配器、离线红线端到端与 MCP 测试
├── layers.test.ts                  # 跨图层锚点规则、几何自洽校验、Android/iOS 嵌套浮层与同框壳拆分、移动端多帧合并测试
└── browser.integration.test.ts     # 真机 Chromium 集成测试（通用卡片、滚动裁剪、虚拟列表、11 项间距光学规则、多图层下拉/Tab/alertdialog/嵌套浮层巡检与容错）
```

## 6. 修改后必跑验证命令

```bash
# 1. 核心层零反向依赖检查 + 干净构建 + 类型检查 + 全部 62 项单元与 Chromium 集成测试（任何源码改动必跑）
! grep -rnE "from ['\"]\.\./" src/core/ && rm -rf dist && pnpm typecheck && pnpm build && pnpm test

# 2. 可选：CLI 帮助与跨端环境体检
node dist/interfaces/cli.js --help && node dist/interfaces/cli.js doctor

# 3. 可选：针对本地运行态前端做真机 CLI 试扫（含多图层下拉巡检）
pnpm scan http://127.0.0.1:4173/ --viewports 13inch,27inch-1080p --explore-layers --out ./reports/check
```

## 7. 依赖与 pnpm 注意事项

- 本机使用 `pnpm` v12，已通过 `pnpm-workspace.yaml` 配置 `allowBuilds: { esbuild: true }`。
- `playwright` 版本与本机缓存的 Chromium 保持对齐；变更测试或依赖前勿随意大版本升级导致重复下载浏览器二进制。
- 核心 PNG 编解码、离线红线绘制、XML 解析与 MCP 服务均保持零额外第三方依赖，严禁随意引入需要本地编译的原生 addon。
