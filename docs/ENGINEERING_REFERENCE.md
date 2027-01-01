# UI Caliper 工程参考

[项目工程护栏](../AGENTS.md)保留跨模块硬约束和验证入口。修改下列模块时，按对应章节核对平台细节与例外。

## 平台规范与项目规格

- T1 由 `src/core/guideline-catalog.ts` 的 `GUIDELINE_CATALOG` 独立版本化。`guidelines` 默认 `off`，`auto` 按平台选取规范。共 12 条（5 条几何/热区 + 5 条四端可读字号 `web-minimum-readable-font-size` / `prose-line-height-and-measure` / `ios-hig-typography-minimum` / `material3-typography-minimum` / `macos-hig-typography-minimum` + `inline-control-visual-height-range` + `icon-control-accessible-name`），均为 `info`、`autoFix: false` 的复核提示。每视图合计最多 20 条，`coverage.truncated` 累计超限提示数和因候选截断跳过的规则数。任一规则已评估即为 `measured`，逐条跳过原因见 `ruleSkips`。全部跳过时返回 `skipped` 和 `skipReason`。
  - Android（`material3`）的 `compact-body-margin` 在宽度 <600 dp 的紧凑单栏基础视图参考 16 dp 正文起止边距。`android-touch-target-spacing` 独立检查相邻实测 `hitRect` 间距，仅提示正间距 <8 dp 的热区对，排除推断、回退、相接与重叠。
  - Web（`web-wcag`）的 `web-target-size-minimum` 按 WCAG 2.2 SC 2.5.8 复核 24×24 CSS px 最小目标及直径 24 CSS px 的间距圆例外，允许相切。未核实同页等效控件、浏览器默认控件、必要呈现等例外，禁止宣称合规认证。
  - iOS（`ios-hig`）的 `ios-layout-margins` 仅比较单栏基础视图中已提供的 UIKit 水平指南边距。`analyzerOptions.layoutMargins` 优先于快照的 `layoutMargins`，按方向将物理边映射为起止边。无可用指南边距时以 `missing-layout-margins-guide` 跳过，禁止猜测 16 或 20 pt。
  - macOS（`macos-hig`）的 `macos-pointer-target-size` 按 Apple HIG 最小值 20×20 pt 复核，默认建议为 28×28 pt。提示的 `measured.bounds` 必须区分实测、推断与缺少 `hitRect` 时的布局框回退。
- `src/core/guidelines.ts` 校验并执行 T2 `layoutSpec` 与 T1，将目标尺寸和间距交给 `src/core/target-guidelines.ts`。Web 与 Android 的空间索引邻域查询截断或预算耗尽时，整条目标规则以 `candidates-truncated` 跳过。项目规则按逻辑起止边与方向判断，`safeContentPane` 必须有受约束物理边的可信 inset，不能以默认估算补齐。输出独立的 `specViolations` 与按需提供的 `specSkips`，仅通过的项目规则可按覆盖边抑制 T1 正文边距提示。两层都禁止混入 `RULE_CATALOG`、`LayoutFinding`、`gridScore`、红线裁图或 `--fail-on-finding` 门禁。

## 碰撞、卡片与导航识别

- **两阶段游戏引擎式碰撞管线（STR R-Tree + OBB/SAT）**：`element-overlap`、`element-crowded` 与区块碰撞必须使用零依赖静态 **STR-packed R-Tree（`buildSpatialIndex`）** 粗筛（跨区全局覆盖，无视口尺度依赖）+ **OBB/SAT 窄相检验（`obbIntersects`）** 处理旋转/斜切元素（`orientedQuad`），配合有序无重复对与单元素比较上限保证近线性耗时；`heading-proximity-violation` 通过 R-Tree 4 向最近可见邻居（`queryNearestInDirection`）实现 `O(log N)` 查询；Web 端额外结合 `elementsFromPoint` 2D 射线探测固定/粘性遮挡（`src/core/rules/dom/`）并在像素层通过 `hasVisualOverlapInk` 过滤纯透明空盒。
- **嵌套与侧栏卡片隔离**：每个原子仅归属**最近卡片祖先**（最深嵌套、最小面积）；`card-padding-inconsistent` 按卡片嵌套深度、`<aside>` 归属（`inAsideContainer`）、浮层与是否含非标签、非胶囊控件分层，排除祖先-后代卡片对，仅合并有序主体、锚点与带符号偏差均相同的多边告警；无盒壁透明导航按钮（`hasDistinctSurface === false` 且在导航容器内）豁免 `element-crowded`；自动互补无缝拼接卡片（`block-gap-collapsed` 豁免）必须校验同直接父容器（`directParentId`）与上下互补圆角（`topBorderRadiusPx`/`bottomBorderRadiusPx`），严禁仅因单侧圆角放行独立卡片；单元格内多列兄弟间距按 `tableCellId` 隔离，纵向堆叠项通过 `isVerticallyStackedInCell` 防误报，标题下方真实可见视觉间距通过 `visualBelowGapPx`（含 `tablist`/副标题/列表）校验。
- **移动端导航栏安全区豁免**：Android（`Toolbar`/`BottomNavigationView`/`TabLayout`/`NavigationBar` 等）、iOS（`NavigationBar`/`TabBar`/`Toolbar`）与 Web（`nav`/`[role="navigation"]`）必须在适配器遍历阶段向下传播 `VisualAtom.inNavContainer`，在 `safe-area-violation` 中豁免导航栏子树。

## Web 提取与像素隔离

- 任何传入 `page.evaluate(fn, arg)` 的浏览器执行函数（如 `extractVisualAtomsInBrowser`、`renderRailCanvasOverlayInBrowser`、`clearRailCanvasOverlayInBrowser`、`isolateWatermarkOverlaysInBrowser`、`restoreWatermarkOverlaysInBrowser` 以及 `browser.ts` 中所有辅助探针函数）**严禁引用函数外部的模块导入变量或闭包 helper**，且只接收单个可序列化参数对象，避免序列化后在浏览器报 `ReferenceError`。
- `src/adapters/web/extractor/`（链接入口 `src/adapters/web/programs/extractVisualAtomsInBrowser.ts`）中 `extractVisualAtomsInBrowser` 必须能作为单个函数直接序列化，兼容 `tsc` 构建和 `tsx` 直跑，不依赖页面预装 `__name`。基础页与浮层均经 `returnJsonString: true` 传输，由 Node 侧 `decodeDomExtractResult`（`src/adapters/web/extractor/wire/`）解包并校验几何、集合上限、探针 ID 与采样停止原因。对象返回路径也必须校验，不得用类型断言绕过。
- Web T1（`auto` / `web-wcag`）从同一次有界遍历独立采样小目标，完成 T0 投影后才收集 `webTargets`，不得改变 T0 原子与指标。排除正文行内链接、禁用和不可交互目标，按可见范围裁切。每次提取最多 **2048 次尝试 / 2560 条射线**，每次先预留中心及四边共 5 条射线，中心被挡再探边，完全遮挡的尝试也计入预算。目标上限或探测预算导致截断时标记 `webTargetsTruncated`，探测预算不足时另附 `webTargetBudget`，Node 侧须校验计数。
- 用指针命中结果识别 `showModal()` 自动禁用的背景，弹窗叠放时还须排除已失活的下层弹窗。按 `fixedOverlayGroupId` 隔离对话框、打开的 popover 和浮动 `menu` / `listbox`，保留组内兄弟比较，禁止跨组与触发器配对。仅浮动列表本身或浮动外壳形成独立菜单组，查找外壳止于主区、导航等地标，不能仅凭菜单项绝对定位或固定导航栏拆组。
- 使用 `TreeWalker` + `FILTER_REJECT` 剪枝 `display: none`、脚本、样式与视口外裁切子树。有界遍历开放 Shadow DOM（深度上限 6），延后检查 `visibility: hidden` 下重新可见的后代，保留 SVG `foreignObject` 内 HTML 且嵌套内容只计一次。主遍历、可见性与补充检查分别记录预算，探针只记录实际探测的目标。可见性判定必须计算全部 `overflow: auto/scroll/hidden/clip` 祖先交集，并对表格行与 `div` 虚拟列表项执行 `maxRowsPerTable` 采样上限；仅剪枝瞬态轻量 fixed Toast，**严禁剪枝持久 `role="alert"` 错误横幅或表单/主区/弹窗内提示条**。
- 复合包裹输入框（透明无边框 `<input>` 位于带框/底色容器内）支持向上最多 **3 层**攀爬至视觉外框（兼容单输入与 `RangePicker` / `DateRangePicker` / 3 层宽 Select 复合多输入外壳）；跨框架占位符检测覆盖 `RangePicker`、`combobox`、多 `<span>` 与 `data-placeholder`，且绝不误豁免高饱和低对比危险按钮；表格横向固定列遮挡窗口仅扣除 `position: sticky` 且 `left`/`right !== 'auto'` 的列（严禁误扣纯纵向 `top: 0` 粘性表头）；旋转/斜切徽标按未旋转 `offsetWidth × offsetHeight` 判定提取尺寸并输出 `orientedQuad`；固定/粘性顶部与底部遮挡通过 `elementsFromPoint` 2D 射线只读探测。
- 光学截图阶段默认启用 `isolateWatermarkOverlays`：通过向 `<head>` 及匹配的 `ShadowRoot` 注入结构路径 `<style data-lrp-wm-shield>` 隐藏全屏 `pointer-events: none` 平铺/旋转水印（不修改水印 DOM 节点自身属性/内联样式，绕过防篡改 `MutationObserver`），同时严格保护合法 `<canvas>`/`<svg>` 图表叠加层；清理必须在 `try/finally` 内经 `window.__lrpWmShields` 完成 `O(k)` 精准移除，并记录 `perf.watermarksIsolated`。

## 覆盖率与原生采集

- CLI（`--json` 与文本）与 MCP 直接输出 `coverageSummary`，SDK 扫描返回值（如 `scanMacOSWindow`）不含 `coverageSummary` 字段而由调用方经 `summarizeReportCoverage(result.results)` / `summarizeViewCoverage` 计算，三端共享覆盖率单源真相（`completeCoverageClaimed: false`），严格区分 `measured`、`not-run`（`no-screenshot` / `optical-disabled` / `occlusion-limit-exceeded`）与 `unknown`（缺失或历史视图绝不伪造 `0`），不宣称完整热区测定；未显式指定单位时按平台归一为 `web: px` / `ios: pt` / `android: dp` / `macos: pt`。
- 原生安全区来源优先级为 `explicit-config` > `window-insets`（通过 `MobileScanOptions['nativeMeasurements']` 传入，包顶层未导出 `NativeCaptureMeasurements`）> `accessibility-tree`（仅采信贴边系统栏，严禁将 IME/键盘、应用导航栏、刘海、灵动岛或 iOS Home Indicator 猜为安全区）> `heuristic-default`（`confirmed: false`，所有已知边均为估算时汇总为 `inferred-default`）；`macos` 为 `not-applicable`。
- 混合来源通过 `snapshot.safeArea.edgeSources` 逐边区分窗口与无障碍树，按 `coverage.safeArea` 各边的 `source`、`confirmed` 解读。仅上下边有默认估算，混合状态 `mixed` 不得覆盖单边证据。
- `touch-target-too-small` 默认采用 iOS 推荐值 44×44pt（Apple HIG 最小尺寸 28×28pt）与 Android 建议值 48×48dp。判定、红线、裁图和报告坐标统一优先 `hitRect`，缺失回退 `rect`。区分实测、`heuristic-default` 推断和布局回退，只有实测热区写入 `spacingMetrics.measuredPx`。
- Android / iOS 适配器离线读取前 `stat()` 限制文件大小（树 `<= 20 MiB`，截图 `<= 64 MiB`）。XML 扫描器在解析时限制节点数（`50,000`）与嵌套深度（`128`），支持单/双引号属性并在 EOF 校验未闭合标签。iOS JSON 字符串先校验 UTF-8 字节数，再由 `JSON.parse` 完整解析。随后 `normalizeJsonNode` 在控件树归一化阶段最多保留 50,000 个节点、128 层（根深度为 0），跳过超限节点。这两项限制不约束 JSON 解析本身。**屏幕视口尺寸只能从显式参数、截图或非浮层主应用窗口推断，严禁用越界浮层坐标撑大 viewport**。
- iOS 在线采集按驱动选择截图途径（`idb` 优先 `idb screenshot`，仅 Simulator 回退 `simctl`），截图失败时保留已获取的控件树继续完成导轨分析并记录 `deviceInfo.screenshotError`。
- **macOS 原生窗口采集安全与隐私边界（`tools/macos-capture/`, `src/adapters/macos/`）**：独立 Swift Package 按需自建（macOS 14.0+，Protocol `1.0.0`，零默认 `npm`/`pnpm` 安装开销）；在线模式必须显式指定单个目标窗口（`--pid`/`--bundle-id`/`--window-id`），**严禁无显式目标的全局应用/窗口枚举、读取无关窗口详情或采集桌面与非目标窗口**；仅为明确单窗目标允许系统接口所必需的目录查询和即时 PID/窗口 ID 过滤（`--window-id` 走单窗查询；仅传 `--pid`/`--bundle-id` 时的 CoreGraphics 屏幕窗口目录与截图时的 `ScreenCaptureKit` 可共享窗口查询均须即时按目标 PID/窗口 ID 过滤），目标不匹配或存在歧义一律拒绝（`pid_window_mismatch`/`window_ambiguous`，禁止按顺序猜测），且不读取或保留任何无关窗口信息；严禁弹窗请求/修改辅助功能与录屏权限（录屏拒绝优雅降级为纯几何）。`caliper macos` 不支持 `--geometry-only`，默认纯几何（可用 `--include-screenshot` 开启或 `--no-include-screenshot` / `--include-screenshot=false` 显式关闭）；而独立 Swift helper `ui-caliper-macos-capture capture` 直接运行时默认尝试截图（`--geometry-only` 默认为 `false`，纯几何须显式传 `--geometry-only`）。AX 文本脱敏（`AXSecureTextField` 恒脱敏，可编辑输入框默认脱敏）仅保护 JSON 字段与子树、不改变 `ScreenCaptureKit` PNG 像素；离线模式跨平台运行且 `screenshot.filePath` 仅作元数据不自动读盘；MCP `layout_probe_macos_scan` 严格白名单拒绝可执行路径覆写与移动端专属参数。

## 目录与测试索引

```text
src/
├── core/                         # 100% 平台无关纯计算内核（只允许 node: 与内核内部相对导入）
│   ├── types/                    # 核心分层数据结构（base/bounds/atom/l0/l1/l2/l3/observation/analysis/scan）
│   ├── version.ts                # 包版本单一真源（UI_CALIPER_VERSION）
│   ├── url-sanitize.ts           # URL/凭据/敏感查询参数脱敏与本地 CDP 校验单一真源
│   ├── options-validation.ts     # 扫描选项默认值、白名单与互斥单一真源
│   ├── rule-catalog.ts           # T0 50 条缺陷规则（46 核心 + 4 扩展）及运行时元数据单一真源
│   ├── typography-roles.ts       # 四端字号语义角色、文字脚本分类与 peerKey（含 headingLevel）单一真源
│   ├── control-visual-metrics.ts # 四端单行紧凑控件视觉高度上限与虚胖判定单一真源
│   ├── guideline-catalog.ts      # T1 版本化平台参考（12 条）与可信来源链接
│   ├── guidelines.ts             # T1 参考与 T2 项目边距规格的校验、测量和跳过原因
│   ├── target-guidelines.ts      # T1 Web / macOS 目标尺寸、Web 间距例外与 Android 实测热区间距
│   ├── geometry.ts               # 几何校验、2D 矩形并集、视口预设与颜色亮度
│   ├── finding-collector.ts      # 确定性排序、截断优先级和编号
│   ├── spatial-index.ts          # 零依赖 STR 静态 R-Tree 空间索引 + 4 向最近可见邻居 + OBB/SAT 窄相碰撞 + 解析圆角 SDF (`sdRoundedBox`)
│   ├── rails/                    # 纯数学稀疏导轨引擎（O(N log N) 聚类 + 二分查找 + 分片扫描线 + 指标 + OverlayDto）
│   ├── rules/spacing/            # 纯数学跨端间距/区块零缝隙/标题亲密性/四边边距/R-Tree+OBB碰撞/网格列宽/居中/表单标签/大屏拉伸/移动端安全区与热区引擎
│   ├── rules/typography/         # 四端字号同侪漂移、标题倒挂、行盒挤压与同列控件视觉高度一致规则引擎
│   ├── rules/dom/                # 纯数学 DOM 排版完整性与遮挡规则引擎（意外折行、横向滚动溢出、拆分表头列错位、图片拉伸/裂图、焦点环裁切、粘性/固定遮挡）
│   ├── i18n.ts                   # 零依赖中英双语（zh/en）文案选择与参数校验
│   ├── layer-rules.ts            # 纯数学跨图层浮层锚点对齐、间隙/遮挡与视口溢出检测引擎
│   ├── dynamic/                  # 跨断点扫掠字阶/最窄端退化、热切肤回归与跨态锚点稳定性内核
│   ├── optical/                  # 跨端 SDF 像素墨迹质心光学对齐 + WCAG/APCA v2 对比度 + Halo 列索引 + 局部 ROI 暗色亮块 + 表面可见性引擎
│   ├── evidence/                 # 原生边界/安全区来源证据与遮挡上限（MAX_OPTICAL_OCCLUSIONS=256）校验
│   ├── crops.ts                  # 问题区域局部裁剪规划器（联合包围盒留白 + 视口钳制 + 高重叠合并 + 上限保护）
│   ├── png-codec.ts              # 零第三方依赖 PNG 编解码与像素裁剪器（node:zlib + CRC32 + tRNS + OOM/zip-bomb 防护）
│   ├── redline-badge-layout.ts   # 离屏红线标签避让布局算法（浏览器内 `src/adapters/web/redline/page/render.ts` 保持同步镜像实现）
│   ├── offscreen-redline.ts      # 平台无关 Node 端离线红线合成器（蓝/红框、虚线导轨、间距/内边距/光学标尺、重叠红区、安全区线与局部裁剪）
│   └── pipeline/                 # 统一平台无关核心分析流水线（analyzeAtomsAndOptical / run-l0 / assemble）
├── runtime/                      # Node 运行态管线与受保护有界 I/O（node-pipeline.ts, safe-fs.ts）
├── adapters/                     # 平台采集适配层（统一产出 CaptureSnapshot 调用 core）
│   ├── web/
│   │   ├── extractor/            # Web 浏览器运行态只读提取器（page/ 遍历 + wire/ 单平铺 DomExtractResult 编解码与限额）
│   │   ├── redline/page/         # Web 单 <canvas> 蓝/红双色全屏与局部聚焦红线渲染器（支持顶层 <dialog> 避让）
│   │   ├── layers/page/          # 浏览器内图层与触发器探测
│   │   ├── shields/page/         # 水印与图层像素隔离、恢复
│   │   ├── page-shared/          # 10 个链接浏览器程序共享 DOM/哈希/叠层/可见性/边框工具库
│   │   ├── programs/             # 10 个经 scripts/link-browser.cjs 链接的独立浏览器入口
│   │   ├── scan/                 # 统一 Web 扫描编排器（runner.ts + 只读回环 CDP cdp-runner.ts）
│   │   ├── browser.ts            # Web Playwright 扫描高层入口与安全多图层自动巡检
│   │   └── dev-runner.ts         # 一键拉起开发服 -> 等就绪 -> 扫描 -> 自动销毁进程树
│   ├── android/                  # 原生 Android 适配器（extract/layers/parse/offline/adb -> dp 归一 + 嵌套浮层拆分）
│   ├── ios/                      # 原生 iOS 适配器（extract/layers/json/xml/offline/drivers -> pt + 嵌套浮层拆分）
│   ├── macos/                    # 原生 macOS 适配器（Protocol 1.0.0 有界解析 -> pt + 单窗 helper 客户端 + scanMacOSWindow）
│   ├── native-xml-scanner.ts     # 有界 XML 扫描与文件读取
│   ├── native-layer-occlusions.ts # 原生图层遮挡掩码
│   ├── native-bounds-evidence.ts # Android/iOS 原生安全区与视图边界证据提取与校验
│   └── mobile.ts                 # 移动端统一扫描编排入口（单/多图层隔离分析与离线多帧合并）
├── report/
│   ├── html-report.ts            # 自包含交互式双语 HTML 报告生成器入口（配套 report/html/*）
│   ├── finding-evidence.ts       # 告警证据、紧凑投影与跨扫描目标核验
│   ├── diff-core.ts              # 跨次扫描槽位/覆盖率/provenance Diff 单一真源（配套 diff-helpers.ts 与 dynamic/cross-state-diff.ts）
│   └── coverage/                 # 跨端运行时覆盖率、单位与安全区证据单源摘要
├── interfaces/
│   ├── cli.ts                    # 全局 CLI 入口（按子命令懒加载：scan / dev / mobile / macos / tokens / consistency / doctor / init / mcp）
│   ├── request-schema.ts         # 公共参数、配置白名单与范围校验
│   ├── coverage-output.ts        # CLI / MCP 紧凑覆盖率与单位输出投影
│   └── mcp/                      # 零额外依赖 stdio JSON-RPC MCP Server（Web + Diff + Mobile + macOS + Doctor）
└── index.ts                      # 库公共导出（内核层、报告层、平台适配器层与接口层清晰分层）
tools/                            # 按需自建的 macOS 14+ Swift 采集 helper（macos-capture/）与原生验证样例（native-fixtures/）
evaluation/                       # 确定性跨端单变量故障注入合成评测（3 端默认 + 可选离线 macOS 4 端预设；合成几何分数不代表实站准确率）
docs/
├── BENCHMARK_REPORT.md           # 200+12 盲测基准集、11 生产站点实扫与 30 条真实 GitHub Issue 覆盖调研报告
└── ...                           # 证据/性能/实站回归/原生验证文档（含 MACOS_USAGE、MACOS_CAPTURE、INTERFACE_COVERAGE、NATIVE_BOUNDS、CROSS_PLATFORM_EVALUATION、NATIVE_STATE_MATRIX、IOS/ANDROID_FIXTURE_VALIDATION）
test/
├── web-peer-precision.test.ts      # Chromium 混色复扫、分段轨道、分隔线、flex 换行与网格回归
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
