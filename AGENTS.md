# AGENTS.md

本文件为所有参与 **`ui-caliper`**（UI Caliper · 跨端全局隐形像素导轨几何布局、像素墨迹光学与多图层测量引擎 · TypeScript + Playwright + Vitest）开发的 AI 助手与开发者提供强制工程护栏、架构单向依赖铁律、算法与性能不变量以及修改后必跑验证命令。产品介绍与使用说明见 `README.md`。

## 1. 项目定位与强制工程红线

- **跨端运行态几何 + 像素光学 + 多图层测量，框架无关**：
  - 面向 **Web（React / Vue / 原生 HTML / Electron / Wails）+ 原生 Android + 原生 iOS + 原生 macOS 14+ 窗口**（`package.json` 版本基线 `0.7.0`，以下约束对应当前源码），通过真实屏幕逻辑坐标（Web `px` / iOS `pt` / Android `dp` / macOS `pt`）与高清截图局部像素墨迹，统一检测 42 条布局、区块间距、光学对比度、碰撞溢出、排版媒体、移动端规范与多图层规则（`macos` 禁用 Web 专属与移动端专属规则），并支持 `--lang zh|en` 双语诊断与报告。
  - **严禁耦合业务项目假设**：`src/adapters/web/dom-extractor.ts` 中禁止写死业务项目的 Tailwind 类名或私有 `data-*` 属性作为唯一识别路径；任何卡片、标题栏、分段控件、胶囊、下拉项与表单控件识别都必须具备跨框架通用启发式（AntD / MUI / Element / Radix / shadcn / 原生 HTML / ARIA role），并支持通过 options 扩展自定义选择器。
- **架构单向依赖铁律（`core / runtime / adapters / report / interfaces`）**：
  - **`src/core/` 零反向依赖**。只允许导入 `node:` 模块和解析后仍在 `src/core/` 内的相对路径（允许子目录引用 `../geometry.js`）。`test/architecture-ssot.test.ts` 递归分析 TypeScript AST，覆盖类型、动态导入与跨层模块扩充，并守卫 `src/interfaces/request-schema.ts` 不导入适配器。
  - Web 直接调用 `analyzeAtomsAndOptical`，Android / iOS / macOS 将 `CaptureSnapshot` 交给 `src/runtime/node-pipeline.ts` 的 `analyzeCaptureSnapshot` 进入同一内核。`src/report/` 负责报告渲染、证据与覆盖率，运行时负责原生图像和受输入保护的报告写入。CLI / MCP 属于 `src/interfaces/`。
- **三层输出严格隔离**。
  - T0 的 42 条缺陷规则以 `src/core/rule-catalog.ts` 的 `FINDING_RULES` 与 `RULE_CATALOG` 为单一真源。规则适用端、轴、偏差类型与证据须同步。`responsive-stretch-overflow` 仅限 Web 和 macOS。
  - T1 由 `src/core/guideline-catalog.ts` 的 `GUIDELINE_CATALOG` 独立版本化。`guidelines` 默认 `off`，`auto` 按平台选取规范。v1 共 5 条，均为 `info`、`autoFix: false` 的复核提示。每视图合计最多 20 条，`coverage.truncated` 累计超限提示数和因候选截断跳过的规则数。任一规则已评估即为 `measured`，逐条跳过原因见 `ruleSkips`。全部跳过时返回 `skipped` 和 `skipReason`。
    - Android（`material3`）的 `compact-body-margin` 在宽度 <600 dp 的紧凑单栏基础视图参考 16 dp 正文起止边距。`android-touch-target-spacing` 独立检查相邻实测 `hitRect` 间距，仅提示正间距 <8 dp 的热区对，排除推断、回退、相接与重叠。
    - Web（`web-wcag`）的 `web-target-size-minimum` 按 WCAG 2.2 SC 2.5.8 复核 24×24 CSS px 最小目标及直径 24 CSS px 的间距圆例外，允许相切。未核实同页等效控件、浏览器默认控件、必要呈现等例外，禁止宣称合规认证。
    - iOS（`ios-hig`）的 `ios-layout-margins` 仅比较单栏基础视图中已提供的 UIKit 水平指南边距。`analyzerOptions.layoutMargins` 优先于快照的 `layoutMargins`，按方向将物理边映射为起止边。无可用指南边距时以 `missing-layout-margins-guide` 跳过，禁止猜测 16 或 20 pt。
    - macOS（`macos-hig`）的 `macos-pointer-target-size` 按 Apple HIG 最小值 20×20 pt 复核，默认建议为 28×28 pt。提示的 `measured.bounds` 必须区分实测、推断与缺少 `hitRect` 时的布局框回退。
  - `src/core/guidelines.ts` 校验并执行 T2 `layoutSpec` 与 T1，将目标尺寸和间距交给 `src/core/target-guidelines.ts`。Web 与 Android 的空间索引邻域查询截断或预算耗尽时，整条目标规则以 `candidates-truncated` 跳过。项目规则按逻辑起止边与方向判断，`safeContentPane` 必须有受约束物理边的可信 inset，不能以默认估算补齐。输出独立的 `specViolations` 与按需提供的 `specSkips`，仅通过的项目规则可按覆盖边抑制 T1 正文边距提示。两层都禁止混入 `RULE_CATALOG`、`LayoutFinding`、`gridScore`、红线裁图或 `--fail-on-finding` 门禁。
- **零兼容包袱**：修改类型定义、CLI 参数、目录结构、报告结构或数学接口时一步到位，禁止保留废弃旧别名或双轨转发壳。
- **Playwright 浏览器函数严格自包含**：
  - 任何传入 `page.evaluate(fn, arg)` 的浏览器执行函数（如 `extractVisualAtomsInBrowser`、`renderRailCanvasOverlayInBrowser`、`clearRailCanvasOverlayInBrowser`、`isolateWatermarkOverlaysInBrowser`、`restoreWatermarkOverlaysInBrowser` 以及 `browser.ts` 中所有辅助探针函数）**严禁引用函数外部的模块导入变量或闭包 helper**，且只接收单个可序列化参数对象，避免序列化后在浏览器报 `ReferenceError`。
  - `src/adapters/web/dom-extractor.ts` 中 `extractVisualAtomsInBrowser` 必须能作为单个函数直接序列化，兼容 `tsc` 构建和 `tsx` 直跑，不依赖页面预装 `__name`。基础页与浮层均经 `returnJsonString: true` 传输，由 Node 侧 `unpackExtractedVisualAtomsResult` 解包并校验几何、集合上限、探针 ID 与采样停止原因。对象返回路径也必须校验，不得用类型断言绕过。

## 2. 数学模型、光学引擎与多图层不变量

- **稀疏导轨与确定性有界聚类（`src/core/rails.ts`）**：
  - 严禁按屏幕宽/高分配稠密像素数组（如 `2560 × 1440`）；导轨仅针对实际存在的元素边缘按坐标排序生成。
  - `buildSparseRails` 必须保持有界直径（`maxDiameter = alignTolerancePx * 2`）与中位数中心，防止连续漂移链（如 `0, 1.4, 2.8, 4.2`）被串联吞并成单条巨轨。
  - 每个元素边缘必须明确归类为 `aligned`、`off_rail` 或 `new_rail`；X 轴与 Y 轴共用同一套兼容同行资格判定（严格排除祖先-后代包含关系）；`bottom` 与 `midY` 的脱轨归属、目标导轨（`YB-*` vs `YM-*`）与偏差像素必须独立记录与计算。
  - 跨区域 X 导轨对比必须强制要求相同 `subKind`、采用更紧捕获半径（默认 `crossRegionXCaptureRadiusPx = 8px`），并对非卡片元素要求多区域共识锚点（`>= 2` 兼容成员且分布于 `>= 2` 区域）；表格居中列中的变宽胶囊（`midX` 已对齐）豁免左右缘漂移，`row-height-inconsistent` 豁免宽比悬殊的方型 `icon-button` / 紧凑 Web `pill` 与宽体搜索按钮对比。
  - `GridMetrics` 必须同时输出 `railCoverageRatio`、`offRailRatio` 与 `gridScore`，避免零对齐混乱页面显示 100 满分。
- **空间索引、间距、碰撞与移动端规则不变量（`src/core/spatial-index.ts`, `src/core/spacing-rules.ts`）**：
  - **两阶段游戏引擎式碰撞管线（STR R-Tree + OBB/SAT）**：`element-overlap`、`element-crowded` 与区块碰撞必须使用零依赖静态 **STR-packed R-Tree（`buildSpatialIndex`）** 粗筛（跨区全局覆盖，无视口尺度依赖）+ **OBB/SAT 窄相检验（`obbIntersects`）** 处理旋转/斜切元素（`orientedQuad`），配合有序无重复对与单元素比较上限保证近线性耗时；`heading-proximity-violation` 通过 R-Tree 4 向最近可见邻居（`queryNearestInDirection`）实现 `O(log N)` 查询；Web 端额外结合 `elementsFromPoint` 2D 射线探测固定/粘性遮挡（`dom-rules.ts`）并在像素层通过 `hasVisualOverlapInk` 过滤纯透明空盒。
  - **嵌套与侧栏卡片隔离**：每个原子仅归属**最近卡片祖先**（最深嵌套、最小面积）；`card-padding-inconsistent` 按卡片嵌套深度及 `<aside>` 侧栏归属（`inAsideContainer`）分层比较并排除祖先-后代卡片对；无盒壁透明导航按钮（`hasDistinctSurface === false` 且在导航容器内）豁免 `element-crowded`；自动互补无缝拼接卡片（`block-gap-collapsed` 豁免）必须校验同直接父容器（`directParentId`）与上下互补圆角（`topBorderRadiusPx`/`bottomBorderRadiusPx`），严禁仅因单侧圆角放行独立卡片；单元格内多列兄弟间距按 `tableCellId` 隔离，纵向堆叠项通过 `isVerticallyStackedInCell` 防误报，标题下方真实可见视觉间距通过 `visualBelowGapPx`（含 `tablist`/副标题/列表）校验。
  - **兄弟间距与可选网格**：保留 `gap === 0` 参与 `sibling-gap-inconsistent`；`spacing-off-grid` 默认关闭（显式传 `gridStepPx` 才开启），并覆盖 `>= 2` 元素相邻间距与卡片内边距。
  - **移动端导航栏安全区豁免**：Android（`Toolbar`/`BottomNavigationView`/`TabLayout`/`NavigationBar` 等）、iOS（`NavigationBar`/`TabBar`/`Toolbar`）与 Web（`nav`/`[role="navigation"]`）必须在适配器遍历阶段向下传播 `VisualAtom.inNavContainer`，在 `safe-area-violation` 中豁免导航栏子树。
- **像素墨迹光学检测不变量（`src/core/pill-optical.ts`）**：
  - 必须采用**解析圆角欧氏 SDF（`sdRoundedBox`）+ 逐行轮廓裁剪**（排除全圆角胶囊四角露白，同时兼容深色底白字与纯描边白底输入框）与**壁厚探测**；自动精修视觉胶囊边界消除 iOS 44pt 扩大热区干扰。
  - 垂直居中采用 **x-height 密集核心带 + 墨迹质心（`inkCentroidOffsetY`）** 双重确认，配合拉丁下伸字母（`g, j, p, q, y`）容差与 DOM 图标先验（`hasLeadingIcon`/`hasTrailingIcon`）防误报；被视口边裁断的半截控件、旋转元素（`orientedQuad`）与无可见盒壁的透明幽灵按钮（`hasDistinctSurface === false`）跳过壁面光学检查（幽灵按钮仍保留对比度与图文对齐）；像素侧 `content-clipped-or-overflow` 与水平不对称互斥防重报。
  - `low-contrast-text` 的正文与大字阈值分别为 4.5:1、3:1。Web 按 WCAG 2.2 1.4.3 换算，常规 ≥24 CSS px，粗体（字重 ≥700）≥14 × 96/72 CSS px，原生端分别为 18 与 14 pt/sp。禁用控件保留几何检测，豁免文字对比度与移动热区规则。
- **多图层隔离与安全自动展开护栏（`src/core/layer-rules.ts`, `src/adapters/web/browser.ts`, `src/adapters/android/index.ts`, `src/adapters/ios/index.ts`）**：
  - Web 多图层模式下 `base` 层与所有父浮层必须启用 `excludeOverlays: true`（剪枝 `el !== rootScope` 的子孙可见 `dialog`/`alertdialog`/`drawer`/`listbox`/`menu`），确保内外层严格 disjoint、无跨层重叠误报；`includeOverlayOptions` 下记录 `option`/`menuitem` 后跳过其后代内嵌交互控件防重复提取。
  - Web 自动触发器发现仅允许明确只读语义（`combobox`、`listbox`、`menu`、未选中 `tab`、指向菜单/列表框的 `aria-controls`），**禁止自动点击泛化 `[aria-haspopup="true"]` 与危险动作词按钮**；每层结束后必须验证恢复状态，浮层按 `Escape 或指定关闭键 → 原触发器切换 → 基线重载` 分级恢复，Tab 优先恢复原选项，禁止按坐标点击空白处。
  - Android / iOS 原生浮层拆分必须递归收集嵌套浮层并过滤同框结构壳（`PopupDecorView > DropDownListView` / 同尺寸嵌套 `XCUIElementTypePopover`），确保每层 `atoms` 严格隔离；`popover-anchor-misalign` 与 `popover-anchor-gap` 仅作用于贴靠型浮层（`dropdown`/`menu`/`popover`），`popover-viewport-overflow` 作用于全部浮层。
- **覆盖率摘要、原生边界/安全区证据与超限降级（`src/core/capture-evidence.ts`, `src/adapters/native-bounds-evidence.ts`, `src/report/coverage-summary.ts`）**：
  - CLI（`--json` 与文本）与 MCP 直接输出 `coverageSummary`，SDK 扫描返回值（如 `scanMacOSWindow`）不含 `coverageSummary` 字段而由调用方经 `summarizeReportCoverage(result.results)` / `summarizeViewCoverage` 计算，三端共享覆盖率单源真相（`completeCoverageClaimed: false`），严格区分 `measured`、`not-run`（`no-screenshot` / `optical-disabled` / `occlusion-limit-exceeded`）与 `unknown`（缺失或历史视图绝不伪造 `0`），不宣称完整热区测定；未显式指定单位时按平台归一为 `web: px` / `ios: pt` / `android: dp` / `macos: pt`。
  - 原生安全区来源优先级为 `explicit-config` > `window-insets`（通过 `MobileScanOptions['nativeMeasurements']` 传入，包顶层未导出 `NativeCaptureMeasurements`）> `accessibility-tree`（仅采信贴边系统栏，严禁将 IME/键盘、应用导航栏、刘海、灵动岛或 iOS Home Indicator 猜为安全区）> `heuristic-default`（`confirmed: false`，所有已知边均为估算时汇总为 `inferred-default`）；`macos` 为 `not-applicable`。
  - 混合来源通过 `snapshot.safeArea.edgeSources` 逐边区分窗口与无障碍树，按 `coverage.safeArea` 各边的 `source`、`confirmed` 解读。仅上下边有默认估算，混合状态 `mixed` 不得覆盖单边证据。
  - `touch-target-too-small` 默认采用 iOS 推荐值 44×44pt（Apple HIG 最小尺寸 28×28pt）与 Android 建议值 48×48dp。判定、红线、裁图和报告坐标统一优先 `hitRect`，缺失回退 `rect`。区分实测、`heuristic-default` 推断和布局回退，只有实测热区写入 `spacingMetrics.measuredPx`。
  - `diffScanFindings` 只比较完整扫描，复核配置、视图覆盖、主体和锚点。位置选择器还须匹配类型与归一化非空标签。消失的对比度问题仅在原目标有探针、复扫同目标有 `contrastPassedAtomIds` 像素通过证据时才可能标为 `resolved`。不得从同位置其他控件或可见性探针推断已修复。
  - 当原生图层生成的遮挡掩码超过 `MAX_OPTICAL_OCCLUSIONS`（256）时，必须保守降级为 `not-run`（`disabledReason: 'occlusion-limit-exceeded'`，保留 `occlusionCount`/`occlusionLimit`），保留几何检测而光学缺陷保持未验证。

## 3. 性能、虚拟列表与低 CPU/内存硬边界

- **严禁 `O(N²)` 退化与无上限遍历**：
  - `src/core/rails.ts` 与 `src/core/spacing-rules.ts` 必须对活动窗口、单轨成员检查、单元素碰撞比较次数、最大原子数（`HARD_MAX_ATOMS`）与最大 findings 数（`MAX_FINDINGS`）施加硬上限；`test/rails.test.ts` 与 `test/spacing-and-mobile-rules.test.ts` 中的 **2,000 网格原子 + 1,200 密集重叠卡片** 压测本地必须保持 `< 80ms`（CI 为 `< 250ms`）。
  - `src/core/finding-collector.ts` 按确定性顺序保留并编号，合并截断时优先保留页面溢出、表头错位和页面级遮挡信号。区分阶段预算耗尽、已知丢弃量与最终合并截断。表单双向匹配与密集导航搜索必须有界，不能把未完成搜索当作已证实匹配。
- **单次只读 DOM 提取与子树剪枝（`src/adapters/web/dom-extractor.ts`）**：
  - 提取阶段严禁任何 DOM 写操作（零 Layout Thrashing）；每个节点的 `getBoundingClientRect()` 与 `getComputedStyle()` 必须经 `WeakMap` 缓存复用。
  - Web T1（`auto` / `web-wcag`）从同一次有界遍历独立采样小目标，完成 T0 投影后才收集 `webTargets`，不得改变 T0 原子与指标。排除正文行内链接、禁用和不可交互目标，按可见范围裁切。每次提取最多 **2048 次尝试 / 2560 条射线**，每次先预留中心及四边共 5 条射线，中心被挡再探边，完全遮挡的尝试也计入预算。目标上限或探测预算导致截断时标记 `webTargetsTruncated`，探测预算不足时另附 `webTargetBudget`，Node 侧须校验计数。
  - 用指针命中结果识别 `showModal()` 自动禁用的背景，弹窗叠放时还须排除已失活的下层弹窗。按 `fixedOverlayGroupId` 隔离对话框、打开的 popover 和浮动 `menu` / `listbox`，保留组内兄弟比较，禁止跨组与触发器配对。仅浮动列表本身或浮动外壳形成独立菜单组，查找外壳止于主区、导航等地标，不能仅凭菜单项绝对定位或固定导航栏拆组。
  - 使用 `TreeWalker` + `FILTER_REJECT` 剪枝 `display: none`、脚本、样式与视口外裁切子树。有界遍历开放 Shadow DOM（深度上限 6），延后检查 `visibility: hidden` 下重新可见的后代，保留 SVG `foreignObject` 内 HTML 且嵌套内容只计一次。主遍历、可见性与补充检查分别记录预算，探针只记录实际探测的目标。可见性判定必须计算全部 `overflow: auto/scroll/hidden/clip` 祖先交集，并对表格行与 `div` 虚拟列表项执行 `maxRowsPerTable` 采样上限；仅剪枝瞬态轻量 fixed Toast，**严禁剪枝持久 `role="alert"` 错误横幅或表单/主区/弹窗内提示条**。
  - 复合包裹输入框（透明无边框 `<input>` 位于带框/底色容器内）支持向上最多 **3 层**攀爬至视觉外框（兼容单输入与 `RangePicker` / `DateRangePicker` / 3 层宽 Select 复合多输入外壳）；跨框架占位符检测覆盖 `RangePicker`、`combobox`、多 `<span>` 与 `data-placeholder`，且绝不误豁免高饱和低对比危险按钮；表格横向固定列遮挡窗口仅扣除 `position: sticky` 且 `left`/`right !== 'auto'` 的列（严禁误扣纯纵向 `top: 0` 粘性表头）；旋转/斜切徽标按未旋转 `offsetWidth × offsetHeight` 判定提取尺寸并输出 `orientedQuad`；固定/粘性顶部与底部遮挡通过 `elementsFromPoint` 2D 射线只读探测。
- **非侵入式水印隔离盾（`src/adapters/web/pixel-shields.ts`）**：
  - 光学截图阶段默认启用 `isolateWatermarkOverlays`：通过向 `<head>` 及匹配的 `ShadowRoot` 注入结构路径 `<style data-lrp-wm-shield>` 隐藏全屏 `pointer-events: none` 平铺/旋转水印（不修改水印 DOM 节点自身属性/内联样式，绕过防篡改 `MutationObserver`），同时严格保护合法 `<canvas>`/`<svg>` 图表叠加层；清理必须在 `try/finally` 内经 `window.__lrpWmShields` 完成 `O(k)` 精准移除，并记录 `perf.watermarksIsolated`。
- **轻量 Overlay 与零原生依赖离线合成（`src/adapters/web/redline-overlay.ts`, `src/core/offscreen-redline.ts`）**：
  - Web 透视层统一使用**单个固定定位 HiDPI `<canvas>` 节点**绘制，传输载荷必须走 `buildOverlayDto(analysis)` 最小化 DTO。
  - Node 端离线红线合成基于纯 TS `png-codec.ts` + `offscreen-redline.ts`，零第三方原生编译依赖，位图字体按 Unicode code points 测宽并按 `focusClip` 宽度自动截断 badge。

## 4. 安全、健壮性与资源清理边界

- **统一参数与几何校验**：
  - 所有核心公共入口（`analyzeRailGrid`、`analyzeSpacingAndGeometry`、`analyzeAtomsAndOptical`、`analyzeLayerAnchorRules`）必须共享 `validateViewportDimensions`（`200..7680` × `200..4320`）；`AnalyzerOptions`、`BoxRect`（含 `width/height/midX/midY` 几何自洽）、`LayerMeta`、`scaleFactor`/`density`、`timeoutMs`、`waitAfterLoadMs`、`exploreLayers`/`maxLayersPerPage`/`layerInteractions` 与 CLI/MCP 参数必须拒绝 `NaN`、`Infinity`、负数与越界值，抛出明确 `RangeError`/`TypeError`。
- **PNG 与原生树解析安全上限（防 OOM / Zip-Bomb / 畸形输入）**：
  - `src/core/png-codec.ts` 必须执行全 chunk CRC32 校验、chunk 顺序与 `colorType/bitDepth` 合法组合校验、Grayscale/RGB/Indexed `tRNS` 支持、40M 总像素上限、64 MiB 输入 / 48 MiB IDAT / 256 MiB 解压扫描线上限与 `inflateSync({ maxOutputLength })` 防 zip-bomb。反滤波仅轮换当前行与上一行。Android、iOS、macOS 同帧复用已校验的解码像素，移动端处理完同帧图层后释放缓存。`renderFindingCropPngFromImage` 只在局部 ROI 绘制裁图，不为每个特写复制整帧。
  - Android / iOS 适配器离线读取前 `stat()` 限制文件大小（树 `<= 20 MiB`，截图 `<= 64 MiB`）。XML 扫描器在解析时限制节点数（`50,000`）与嵌套深度（`128`），支持单/双引号属性并在 EOF 校验未闭合标签。iOS JSON 字符串先校验 UTF-8 字节数，再由 `JSON.parse` 完整解析。随后 `normalizeJsonNode` 在控件树归一化阶段最多保留 50,000 个节点、128 层（根深度为 0），跳过超限节点。这两项限制不约束 JSON 解析本身。**屏幕视口尺寸只能从显式参数、截图或非浮层主应用窗口推断，严禁用越界浮层坐标撑大 viewport**。
  - iOS 在线采集按驱动选择截图途径（`idb` 优先 `idb screenshot`，仅 Simulator 回退 `simctl`），截图失败时保留已获取的控件树继续完成导轨分析并记录 `deviceInfo.screenshotError`。
  - **macOS 原生窗口采集安全与隐私边界（`tools/macos-capture/`, `src/adapters/macos/`）**：独立 Swift Package 按需自建（macOS 14.0+，Protocol `1.0.0`，零默认 `npm`/`pnpm` 安装开销）；在线模式必须显式指定单个目标窗口（`--pid`/`--bundle-id`/`--window-id`），**严禁无显式目标的全局应用/窗口枚举、读取无关窗口详情或采集桌面与非目标窗口**；仅为明确单窗目标允许系统接口所必需的目录查询和即时 PID/窗口 ID 过滤（`--window-id` 走单窗查询；仅传 `--pid`/`--bundle-id` 时的 CoreGraphics 屏幕窗口目录与截图时的 `ScreenCaptureKit` 可共享窗口查询均须即时按目标 PID/窗口 ID 过滤），目标不匹配或存在歧义一律拒绝（`pid_window_mismatch`/`window_ambiguous`，禁止按顺序猜测），且不读取或保留任何无关窗口信息；严禁弹窗请求/修改辅助功能与录屏权限（录屏拒绝优雅降级为纯几何）。`caliper macos` 不支持 `--geometry-only`，默认纯几何（可用 `--include-screenshot` 开启或 `--no-include-screenshot` / `--include-screenshot=false` 显式关闭）；而独立 Swift helper `ui-caliper-macos-capture capture` 直接运行时默认尝试截图（`--geometry-only` 默认为 `false`，纯几何须显式传 `--geometry-only`）。AX 文本脱敏（`AXSecureTextField` 恒脱敏，可编辑输入框默认脱敏）仅保护 JSON 字段与子树、不改变 `ScreenCaptureKit` PNG 像素；离线模式跨平台运行且 `screenshot.filePath` 仅作元数据不自动读盘；MCP `layout_probe_macos_scan` 严格白名单拒绝可执行路径覆写与移动端专属参数。
- **异常清理与报告落盘保障**：
  - `scanUrls` 默认按 URL × 视口隔离 `BrowserContext`，并发 1–4（默认 1），同时约束 DPR 2 像素总量并保持结果顺序。`sharedSession` 按浏览器配置串行复用页面，SDK 提供 `localStorageInit` 时默认共享。主文档提交与就绪后均校验导航结果，单页预算覆盖图层和截图，超时后禁止迟到截图覆盖后续扫描。`dev-runner.ts` 在退出、异常、`SIGINT` / `SIGTERM` 时清理自己启动的进程树，POSIX 使用独立进程组，必要时从 `SIGTERM` 升级为 `SIGKILL`，最终移除信号监听。
  - **防止输出覆盖输入**。原生树、采集 JSON、截图与 CLI `--layout-spec` 均须保护。规格在读取时记录 `dev/ino`、原路径与规范路径，发布各产物前重新检查两个路径。原生图像和受保护报告须先打开输出文件描述符，校验普通文件和输入身份（含硬链接与符号链接）后才允许在同一描述符上截断与写入，写后复核路径身份。Web 截图用独立临时文件，检查目标后再重命名。两份报告各自尝试写入。
  - MCP 标准输入按行限 1 MiB，串行处理并等待输出背压。`maxFindings`（1–10000）和 `findingOffset` 对所有视图的 T0 紧凑投影分页，不截断落盘报告。每次调用重新扫描。
  - Web `<canvas>` 叠加与截图必须包裹在内层 `try/finally` 中确保移除叠加层；`scanUrls` 的 `browser.close()` 与报告落盘必须采用嵌套 `try/catch/finally` 隔离，关闭失败绝不阻断报告写入；`writeScanReportFiles` 分别写入 `report.json` 与 `report.html` 并显式返回 `errors`（禁止静默吞错）。
- **HTML 报告防 XSS（`src/report/html-report.ts`）**：
  - 所有动态文本、URL、selector、标题、图层标签、错误信息必须经过 `escapeHtml`，截图路径必须经过 `basename`，样式类（如 `severity`、`platform`、`unit`、`layerKind`）必须通过严格白名单函数映射。

## 5. 目录结构速览

```text
src/
├── core/                         # 100% 平台无关纯计算内核（只允许 node: 与内核内部相对导入）
│   ├── types.ts                  # 核心数据结构（VisualAtom, PixelRail, OpticalTextMetrics, SpacingAnnotation, LayerMeta, CaptureSnapshot, OverlayDto）
│   ├── rule-catalog.ts           # T0 缺陷规则及运行时元数据单一真源
│   ├── guideline-catalog.ts      # T1 版本化平台参考与可信来源链接
│   ├── guidelines.ts             # T1 参考与 T2 项目边距规格的校验、测量和跳过原因
│   ├── target-guidelines.ts      # T1 Web / macOS 目标尺寸、Web 间距例外与 Android 实测热区间距
│   ├── geometry.ts               # 几何校验、视口预设与颜色亮度
│   ├── finding-collector.ts      # 确定性排序、截断优先级和编号
│   ├── spatial-index.ts          # 零依赖 STR 静态 R-Tree 空间索引 + 4 向最近可见邻居 + OBB/SAT 窄相碰撞 + 解析圆角 SDF (`sdRoundedBox`)
│   ├── rails.ts                  # 纯数学稀疏导轨引擎（O(N log N) 聚类 + 二分查找 + 分片扫描线 + 指标 + 额外规则合并）
│   ├── spacing-rules.ts          # 纯数学跨端间距/区块零缝隙/标题亲密性/四边边距/R-Tree+OBB碰撞/网格列宽/居中/表单标签/大屏拉伸/移动端安全区与热区引擎
│   ├── dom-rules.ts              # 纯数学 DOM 排版完整性与遮挡规则引擎（意外折行、横向滚动溢出、拆分表头列错位、图片拉伸/裂图、焦点环裁切、粘性/固定遮挡）
│   ├── i18n.ts                   # 零依赖中英双语（zh/en）文案选择与参数校验
│   ├── layer-rules.ts            # 纯数学跨图层浮层锚点对齐、间隙/遮挡与视口溢出检测引擎
│   ├── pill-optical.ts           # 跨端胶囊/按钮/输入框 SDF 像素墨迹质心光学对齐 + 像素级重叠墨迹确认 + WCAG 对比度 + 卡片表面边界可见性引擎
│   ├── capture-evidence.ts       # 原生边界/安全区来源证据与遮挡上限（MAX_OPTICAL_OCCLUSIONS=256）校验
│   ├── crops.ts                  # 问题区域局部裁剪规划器（联合包围盒留白 + 视口钳制 + 高重叠合并 + 上限保护）
│   ├── png-codec.ts              # 零第三方依赖 PNG 编解码与像素裁剪器（node:zlib + CRC32 + tRNS + OOM/zip-bomb 防护）
│   ├── offscreen-redline.ts      # 平台无关 Node 端离线红线合成器（蓝/红框、虚线导轨、间距/内边距/光学标尺、重叠红区、安全区线与局部裁剪）
│   └── pipeline.ts               # 统一平台无关核心分析流水线（analyzeAtomsAndOptical）
├── runtime/node-pipeline.ts       # Node 快照编排与红线图、裁剪图落盘（analyzeCaptureSnapshot）
├── adapters/                     # 平台采集适配层（统一产出 CaptureSnapshot 调用 core）
│   ├── web/
│   │   ├── dom-extractor.ts      # Web 浏览器运行态只读提取器（WeakMap 缓存 + TreeWalker 剪枝 + 3 层单/多输入壳攀爬 + 粘性列窗扣除 + 旋转 quad + 2D 遮挡探针 + 虚拟列表采样）
│   │   ├── redline-overlay.ts    # Web 单 <canvas> 蓝/红双色全屏与局部聚焦红线渲染器（严格自包含）
│   │   ├── layer-browser-probe.ts # 浏览器内图层与触发器探测
│   │   ├── pixel-shields.ts      # 水印与图层像素隔离、恢复
│   │   ├── browser.ts            # Web Playwright 扫描编排器（桌面+移动视口、MutationObserver/ShadowRoot 水印隔离盾、2x Retina 局部裁剪、安全多图层自动巡检）
│   │   └── dev-runner.ts         # 一键拉起开发服 -> 等就绪 -> 扫描 -> 自动销毁进程树
│   ├── android/
│   │   └── index.ts              # 原生 Android 适配器（UIAutomator XML 有界解析 -> dp 归一 + 嵌套浮层拆分 + ADB 在线/离线抓取）
│   ├── ios/
│   │   └── index.ts              # 原生 iOS 适配器（WDA XML 有界解析、WDA/idb JSON 解析后有界归一化 -> pt + 嵌套浮层拆分 + WDA/idb/simctl 抓取）
│   ├── macos/                    # 原生 macOS 适配器（Protocol 1.0.0 有界解析 -> pt + 单窗 helper 客户端 + scanMacOSWindow）
│   ├── native-xml-scanner.ts     # 有界 XML 扫描与文件读取
│   ├── native-layer-occlusions.ts # 原生图层遮挡掩码
│   ├── native-bounds-evidence.ts # Android/iOS 原生安全区与视图边界证据提取与校验
│   └── mobile.ts                 # 移动端统一扫描编排入口（单/多图层隔离分析与离线多帧合并）
├── report/
│   ├── html-report.ts            # 自包含交互式双语 HTML 报告生成器与独立落盘（report.json / report.html，含平台/图层徽章、特写并列墙）
│   ├── finding-evidence.ts       # 告警证据、紧凑投影与跨扫描目标核验
│   └── coverage-summary.ts       # 跨端运行时覆盖率、单位与安全区证据单源摘要
├── interfaces/
│   ├── cli.ts                    # 全局 CLI 入口（caliper scan / dev / mobile / macos / doctor / init / mcp）
│   ├── request-schema.ts         # 公共参数、配置白名单与范围校验
│   ├── coverage-output.ts        # CLI / MCP 紧凑覆盖率与单位输出投影
│   └── mcp.ts                    # 零额外依赖 stdio JSON-RPC MCP Server（Web + Mobile + macOS）与跨端 doctor 诊断
└── index.ts                      # 库公共导出（内核层、报告层、平台适配器层与接口层清晰分层）
tools/                            # 按需自建的 macOS 14+ Swift 采集 helper（macos-capture/）与原生验证样例（native-fixtures/）
evaluation/                       # 确定性跨端单变量故障注入合成评测（3 端默认 + 可选离线 macOS 4 端预设；合成几何分数不代表实站准确率）
docs/
├── BENCHMARK_REPORT.md           # 200+12 盲测基准集、11 生产站点实扫与 30 条真实 GitHub Issue 覆盖调研报告
└── ...                           # 证据/性能/实站回归/原生验证文档（含 MACOS_USAGE、MACOS_CAPTURE、INTERFACE_COVERAGE、NATIVE_BOUNDS、CROSS_PLATFORM_EVALUATION、NATIVE_STATE_MATRIX、IOS/ANDROID_FIXTURE_VALIDATION）
test/
├── architecture-ssot.test.ts       # 递归 AST 架构检查、规则目录、英文文案和语料同步
├── astra-a*.test.ts                # 内核预算、原生图像、DOM IPC、Web 与 MCP 可靠性
├── astra-integration-glue.test.ts  # 跨层采集、目标证据与复扫
├── astra-b*.test.ts                # 移动与光学校准、三层规范及输入文件保护
├── astra-c-p2-industry-guidelines.test.ts # 四端 T1 参考、证据、跳过统计、报告与门禁隔离
├── astra-c-p2-web-targets.test.ts  # Web T1 命中、浮层分组、探测预算与 IPC 校验
├── rails.test.ts                   # 导轨纯数学单测、三态评估、居中胶囊与跨形态隔离、2000 网格 + 1200 重叠性能压测、XSS 测试
├── spacing-and-mobile-rules.test.ts # 间距/边距/R-Tree碰撞/透明导航与侧栏隔离/移动端安全区与热区/网格节奏单测、回归与联合性能压测
├── spatial-collision.test.ts       # STR R-Tree、4 向最近邻、OBB/SAT 旋转碰撞、解析圆角 SDF、像素级重叠墨迹与 2D 遮挡射线单测
├── layout-integrity-rules.test.ts  # 区块零缝隙、标题亲密性、排版折行、拆分表头、图片变形、焦点环裁切与双语规则单测
├── crops-cli-mcp.test.ts           # 局部裁剪规划、并列报告墙 XSS 防护、MCP JSON-RPC 协议测试
├── mobile-and-optical.test.ts      # PNG 编解码安全边界、胶囊/图标/输入框光学检测、Android/iOS 适配器、离线红线端到端与 MCP 测试
├── layers.test.ts                  # 跨图层锚点规则、几何自洽校验、Android/iOS 嵌套浮层与同框壳拆分、移动端多帧合并测试
└── browser.integration.test.ts     # 真机 Chromium 集成测试（通用卡片、滚动裁剪、虚拟列表、间距光学与排版规则、多图层下拉/Tab/alertdialog/嵌套浮层巡检与容错）
```

## 6. 修改后必跑验证命令

当前 macOS 测试收集基线（`pnpm exec vitest list --json`）为 53 个文件、985 个用例，其中两个 `astra-c-p2-*.test.ts` 文件共 37 个用例。收集数量不代表测试已通过。

```bash
# 1. 源码改动必跑。tsconfig.typecheck.json 覆盖 src、evaluation、test，pnpm test 含递归 AST 守卫与 Chromium 集成测试
rm -rf dist && pnpm typecheck && pnpm build && pnpm test
pnpm corpus:check  # 校验 339 站清单与生成文档同步，另有 160 个未入库候选

# 可单独执行架构检查与五轮性能验证
pnpm test test/architecture-ssot.test.ts
pnpm test:perf

# 2. 可选：CLI 帮助与跨端环境体检
node dist/interfaces/cli.js --help && node dist/interfaces/cli.js doctor

# 3. 可选：针对本地运行态前端做真机 CLI 试扫（含多图层下拉巡检）
pnpm scan http://127.0.0.1:4173/ --viewports 13inch,27inch-1080p --explore-layers --out ./reports/check
```

## 7. 依赖与 pnpm 注意事项

- 本机使用 `pnpm` v12，已通过 `pnpm-workspace.yaml` 配置 `allowBuilds: { esbuild: true }`。
- `playwright` 版本与本机缓存的 Chromium 保持对齐；变更测试或依赖前勿随意大版本升级导致重复下载浏览器二进制。
- 核心 PNG 编解码、离线红线绘制、XML 解析与 MCP 服务均保持零额外第三方依赖，严禁随意引入需要本地编译的原生 addon。
