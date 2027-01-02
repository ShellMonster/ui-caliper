# AGENTS.md

`ui-caliper` 用 TypeScript、Playwright、Vitest 检查 Web（px）、Android（dp）、iOS 与 macOS 14+ 单窗（pt）的运行态几何、截图墨迹和多图层布局。诊断和报告支持 `--lang zh|en`。用法见 [README](README.md)，平台细则与目录见[工程参考](docs/ENGINEERING_REFERENCE.md)。本文件保持精简，详述移至 `docs/`，UTF-8 上限 28 KiB。

## 1. 项目定位与强制工程红线

- **框架无关**。Web 识别须有通用结构、视觉或 ARIA 依据并支持 options 自定义选择器。禁止仅靠业务 Tailwind 类名或私有 `data-*`。宽分段轨道须有选择关系或可信活动项，禁止把工具栏或仅等宽相邻的命令合并。
- **架构与依赖**
  - `src/core/` 仅可导入 `node:` 和解析后仍在内核内的相对路径，含类型和动态导入。禁止跨层模块扩充。`src/interfaces/request-schema.ts` 禁止导入适配器。递归 AST 守卫见 `test/architecture-ssot.test.ts`。
  - `src/adapters/` 的 Web 直接调用 `analyzeAtomsAndOptical`。原生端经 `src/runtime/node-pipeline.ts` 的 `analyzeCaptureSnapshot` 传入同一内核。runtime 负责原生图像及保护输入的报告写入，report 负责渲染、证据与覆盖率，interfaces 提供 CLI、MCP，`src/index.ts` 导出 SDK。
- **四层输出严格隔离（L0 / L1 / L2 / L3）**。
  - T0/L0 共 50 条规则（46 核心 `CORE_FINDING_RULES`，含字号同侪漂移/标题倒挂/行盒挤压/同列控件视觉高度一致 4 条 + 4 `--extended-checks` 扩展 `EXTENDED_ONLY_FINDING_RULES`），以 `src/core/rule-catalog.ts` 与 `rule-copy.ts` 为真源；适用端、轴、偏差类型与证据须同步；`responsive-stretch-overflow` 仅限 Web/macOS。
  - T1/L1 独立版本化，`GUIDELINE_CATALOG` 共 12 条（5 几何/热区 + 5 四端可读字号 + `inline-control-visual-height-range` + `icon-control-accessible-name`，另含 v2 焦点/APCA 参考），默认 off，auto 按平台选取；仅 info、`autoFix: false`，不作合规认证；每视图上限 20，超限与截断跳过计入 `coverage.truncated`；评估任一条即 measured 并留 `ruleSkips`，全跳过须 skipped 与 `skipReason`。
  - 四端 T1 平台参考值与跳过边界（Android `<600 dp` 16 dp 正文边距与实测正间距 `<8 dp`；Web WCAG 2.2 SC 2.5.8 24×24 CSS px 及直径 24 px 间距圆；iOS 仅实测 `layoutMargins`，缺指南以 `missing-layout-margins-guide` 跳过；macOS 20/28 pt 区分实测/推断/回退；候选截断以 `candidates-truncated` 跳过）详见[平台细则](docs/ENGINEERING_REFERENCE.md#平台规范与项目规格)。
  - T2 统一单一 `LayoutSpec`（`version: 2`，唯一校验 `parseLayoutSpec`；含边距 `rules`、`designTokens`、`drawerActions`/`modalActions`/`formLabels`/`typographyRoles`/`controlHeights`/`siblingSpacing`/`maxTextLines`/`edgeToEdgeSurfaces`/`darkSurfaceSlots`/`equalWidthGroups` 及作用域限定 T2→T3 `passedProofs`）；`caliper tokens import` 编译 DTCG 2025.10（含复合 `$type: "typography"`，32 跳上限、全路径无软链 + `O_NOFOLLOW` 读写，cwd 相对输出另验 `realpath(cwd)`）。目标检查交 `target-guidelines.ts`；T2 按逻辑起止边与方向判断，`safeContentPane` 受约束边须有可信 inset；仅通过规格可按覆盖边抑制 T1 正文边距提示。
  - T3/L3 通过 `--advisories off|craft|ai-slop|all`（`craft` 已解锁移动/macOS，新增字阶泛滥/控件视觉虚胖/垂直节奏/局部 ROI 暗色亮块等 6 条建议）+ `--surface auto|marketing-landing|app-workspace` 与离线 `caliper consistency`（分层、顺序无关、BH 校正精确对数二项检验 + 11 维跨界面字号共识）输出独立建议。L1/L2/L3 与 `comparisons` 均不得进入 T0 目录、`LayoutFinding`、`findingCount`、`gridScore`、红线/裁图、`--screenshots on-finding`、MCP 传统分页或 `--fail-on-finding`，且绝不隐式开启额外 T0 检查或改动 UA。
- **统一 Web Runner、光学 v2、动态探针与 MCP `layout_probe_diff`**：
  - CLI 优先级严格为 `显式 CLI > caliper.config.json > 固定默认值`（区分 `false`/`0`/`undefined`，布尔配 `--no-*`）；SDK `scanUrls` 仅用显式入参、不读 cwd 配置；禁静默忽略未实现或跨端选项。`scan/runner.ts` 与 `scan/cdp-runner.ts` 共用计划/落盘/provenance 终结器，产出 `provenance.reportSchemaVersion: 2`，版本号必须读 `src/core/version.ts`（`UI_CALIPER_VERSION`），禁硬编码。
  - 增强模式（`--coverage-mode enhanced`、`--folds 1..8`、`--full-page` 上限 5、`--color-scheme light|dark|both` 独立上下文、`--consent-mode isolate|dismiss`、`--[no-]mobile-emulation`、`--storage-state` 有界 `O_NOFOLLOW` 受保护输入、`--max-observations`、`--budget-ms`）支持同源 `<iframe>`（深 2）、SPA LIFO 恢复与 0-DOM `pixel-fallback`；全链脱敏凭据/Token/userinfo/敏感查询/非路由 fragment 与 `/devtools/browser/<secret>`，永不采集输入框 `.value`（含 `one-time-code`）；`consent.ts` 遇变更性原生/非原生控件须保证 0 点击（含 `window` 捕获监听）。
  - `--cdp-url` 经只读本地回环 CDP 代理（`cdp-proxy.ts`，跨 Linux/CI 须用 `node:http` `agent: false` 并在非 200/302 立即销毁 socket，禁 `undici` keep-alive）借用单标签页（每 URL 1 槽），与写操作/滚动/视口或配色修改/`dismiss`/`exploreLayers`/`focusProbe`/`responsiveSweep` 互斥，绝不发 `Browser.close`/`Page.setFontFamilies`，断开后原页存活。
  - `--optical-v2`（APCA Lc + Halo P15 + 2D 图标质心，不替 WCAG；`halo.ts`/`run.ts` 区分封闭空洞防高对比误报 `Lc=0`）、`--focus-probe`（自有 Chromium CDP `:focus-visible` ≤12 候选 + A/B/A'）、`--responsive-sweep`（单自有页 1440..320 + `@media` ±1 + 跨断点字阶与最窄端退化，与 `folds>1`/`exploreLayers` 互斥）、`--theme-switch-probe`（同页浅↔深热切肤 `A->B->A'`，与 `--cdp-url` 互斥）、`--root-cause`（9 条确定性 CSS 归因在 ID 分配后附加，零改写）。
  - MCP 注册 `layout_probe_diff`（`mode: "regression"|"cross-state"`，保留 4 工具、`protocolVersion`、1 MiB 上限与 `callback+drain` 背压）；`scan` 沿用 MCP Web 白名单（禁 `cdpUrl`/`storageState`/`dismiss`/脚本/可执行路径），`O_NONBLOCK|O_NOFOLLOW` 根目录约束与基线覆写防护，无 provenance 报告永不误标 `resolved`。
- **单 Schema Wire、浏览器链接与规模守卫**：`src/**/*.ts` 与全部 `test/**/*.test.ts` 单文件 `<= 800` 行（0 豁免）；10 个浏览器程序经 `scripts/link-browser.cjs` 链接（仅导 `**/page/**`/`page-shared/*`/`extractor/wire/limits.ts`，单可序列化入参，禁外部闭包/`__name`）。DOM 提取统一单平铺 `DomExtractResult`/`decodeDomExtractResult`（`returnJsonString: true`，原型安全字节预算与 own-data-descriptor 校验），单一 API 黄金快照 `test/fixtures/public-api.json`。`test/architecture-ssot.test.ts` 守卫 0 豁免、0 环、禁 `adapters -> report`、四层闭合、SSOT、语料/指标文档自动同步（`--check-docs`）与 `AGENTS.md <= 28 KiB`。
- **零兼容包袱**：修改类型、CLI、目录、报告或数学接口一步到位，禁留废弃别名或转发壳。
- **单一真源（SSOT）强制红线与权威注册表**：`>= 2` 处复用的脱敏、选项校验、有界 I/O、Diff 身份、几何并集、DOM 状态、Wire 限额或脚本环境须下沉至五层 DAG 最低公共层唯一真源，禁在调用处复制副本。
  | 共享领域概念 | 唯一权威真源路径 | 层级与边界约束 |
  | --- | --- | --- |
  | 版本号与 URL 脱敏/本地 CDP 校验 | `src/core/version.ts`, `src/core/url-sanitize.ts` | Tier-neutral（零 `node:*`），全五层共用 |
  | 2D 矩形并集、包围盒与范围校验 | `src/core/geometry.ts` | Tier-neutral，统一遮挡/焦点/图表排除区并集 |
  | 扫描选项默认值、白名单与互斥 | `src/core/options-validation.ts` | Tier-neutral，CLI/Config/SDK/MCP/Planner 共用 |
  | T0/L0 50 条规则元数据与双语文案 | `src/core/rule-catalog.ts`, `src/core/rule-copy.ts` | L0 唯一真源；报告/Diff/HTML 统一查 `RULE_CATALOG` |
  | 受保护有界 fd 读写与软链/路径防护 | `src/runtime/safe-fs.ts` | 唯一 `O_NONBLOCK\|O_NOFOLLOW` 读写入口 |
  | 跨次扫描槽位/覆盖率/provenance Diff | `src/report/diff-core.ts`, `src/report/diff-helpers.ts` | `diffScanFindings` 与 `diffExtendedScanViews` 共用 |
  | 光学 Halo 列索引与红线避让布局 | `src/core/optical/v2/halo-column-index.ts`, `src/core/redline-badge-layout.ts` | L0 内核；Halo 列分段索引，离屏红线标签避让布局（`src/adapters/web/redline/page/render.ts` 保持同步镜像） |
  | L2 规格/Token/约定文本与 HTML 格式化 | `src/report/standards/tokens.ts` | CLI 摘要与 HTML 共用 |
  | Web DOM 可见性/哈希/叠层/边框/跨 realm | `src/adapters/web/page-shared/*`（含 `hash.ts`/`stacking.ts`） | 10 个链接浏览器程序唯一共享库 |
  | Web 覆盖率域遍历与动态采集（`@media`/地标） | `src/adapters/web/extractor/page/coverage/index.ts`, `src/adapters/web/extractor/page/dynamic/{media-queries,landmarks}.ts` | `extractVisualAtomsInBrowser` 与 `dynamic/*` 复用 |
  | Browser<->Node Wire 限额与字节预算 | `src/adapters/web/extractor/wire/{limits,record}.ts` | 前后端共用限额，Node 共用 `assertWirePayloadByteBudget` |
  | 离线打包环境与 SDK 严格 TS 消费者验证 | `scripts/lib/pack-env.mjs` | `smoke-pack`/`check-product`/`sdk-surface`/`architecture-ssot` 共用 |
  | 跨视图 BH 共识、11 维字号与跨断点扫查 | `src/core/advisories/{bh-consensus,consistency-typography}.ts`, `src/core/dynamic/sweep-diagnostics.ts` | L3/比较纯内核，Web/原生共用 |
  | 热切肤、跨态锚点、暗色 ROI 与跨态 Diff | `src/core/dynamic/{theme-regression,anchor-stability}.ts`, `src/core/optical/dark-surface-glare.ts`, `src/report/dynamic/cross-state-diff.ts` | 四端比较/光学/跨态 Diff，不改动 L0/回归 Diff |

## 2. 数学模型、光学引擎与多图层不变量

- **稀疏导轨与确定性有界聚类（`src/core/rails/*`）**：
  - 严禁按屏幕宽/高分配稠密像素数组（如 `2560 × 1440`）；导轨仅针对实际存在的元素边缘按坐标排序生成。
  - `buildSparseRails` 必须保持有界直径（`maxDiameter = alignTolerancePx * 2`）与中位数中心，防止连续漂移链（如 `0, 1.4, 2.8, 4.2`）被串联吞并成单条巨轨。
  - 每个元素边缘必须明确归类为 `aligned`、`off_rail` 或 `new_rail`；X 轴与 Y 轴共用同一套兼容同行资格判定（严格排除祖先-后代包含关系）；`bottom` 与 `midY` 的脱轨归属、目标导轨（`YB-*` vs `YM-*`）与偏差像素必须独立记录与计算。
  - 跨区域 X 导轨对比必须强制要求相同 `subKind`、采用更紧捕获半径（默认 `crossRegionXCaptureRadiusPx = 8px`），并对非卡片元素要求多区域共识锚点（`>= 2` 兼容成员且分布于 `>= 2` 区域）；表格居中列中的变宽胶囊（`midX` 已对齐）豁免左右缘漂移，`row-height-inconsistent` 保留同行输入框与按钮比较，豁免宽比悬殊的方型 `icon-button` 与宽体按钮。分段控件（`subKind` 为 `segmented`）与胶囊（`controlTag` 为 `pill`）各自只比较同类。两按钮分属不同已知组且任一带换行轴时跳过。
  - `GridMetrics` 必须同时输出 `railCoverageRatio`、`offRailRatio` 与 `gridScore`，避免零对齐混乱页面显示 100 满分。除对比度外，规则、严重度、区域、浮层、主体类型与组（`controlGroupId` 缺失时取 `directParentId`）均相同时按全额、½、¼ 等递减扣分，无组时全额扣分。对比度按严重度与对比度区间独立计分，累计最多扣 18 分。
- **空间索引、间距、碰撞与移动端规则不变量（`src/core/spatial-index.ts`, `src/core/rules/spacing/*`）**：
  - 碰撞用零依赖 STR R-Tree（`buildSpatialIndex`）+ OBB/SAT（`obbIntersects`）检验旋转/斜切四边形，有序去重并限单元素比较次数；标题亲密性用 `queryNearestInDirection` 四向 `O(log N)` 查询；Web 以 `elementsFromPoint` 探测固定/粘性遮挡，`hasVisualOverlapInk` 排除透明空盒。
  - 原子仅归属最深最小卡片；`card-padding-inconsistent` 按深度、侧栏、浮层和控件类型分层并排除祖孙卡；透明导航按钮豁免拥挤，卡片零缝豁免须同父且上下圆角互补，表格同胞按 `tableCellId` 隔离，标题下方用 `visualBelowGapPx` 核实；三端须传播 `inNavContainer` 豁免 `safe-area-violation`。详见[碰撞与导航细则](docs/ENGINEERING_REFERENCE.md#碰撞卡片与导航识别)。
  - **兄弟间距与可选网格**：保留 `gap === 0` 参与 `sibling-gap-inconsistent`；不同已知组、可见分隔线（须有可见颜色并与视口/裁剪祖先求交，禁按变换盒底推断）及 flex 换行交叉轴切断中位数序列；`spacing-off-grid` 默认关闭（显式 `gridStepPx` 才开启），覆盖 `>= 2` 间距与卡片内边距并共用网格预算。
- **像素墨迹光学检测不变量（`src/core/optical/*`）**：
  - 必须采用**解析圆角欧氏 SDF（`sdRoundedBox`）+ 逐行轮廓裁剪**（排除全圆角胶囊四角露白，同时兼容深色底白字与纯描边白底输入框）与**壁厚探测**；自动精修视觉胶囊边界消除 iOS 44pt 扩大热区干扰。
  - 垂直居中采用 **x-height 密集核心带 + 墨迹质心（`inkCentroidOffsetY`）** 双重确认，配合拉丁下伸字母（`g, j, p, q, y`）容差与 DOM 图标先验（`hasLeadingIcon`/`hasTrailingIcon`）防误报；被视口边裁断的半截控件、旋转元素（`orientedQuad`）与无可见盒壁的透明幽灵按钮（`hasDistinctSurface === false`）跳过壁面光学检查（幽灵按钮仍保留对比度与图文对齐）；像素侧 `content-clipped-or-overflow` 与水平不对称互斥防重报。
  - 非输入框同行光学留白比较须同区域、浮层、子类型、控件标签与组，宽比 ≤3、高差 ≤4、纵向重叠 ≥ 较矮高度的一半。短数字胶囊（2–5 个 ASCII 字母、数字或句点，至少含一个数字，上下留白均 ≥3）的质心阈值取常规阈值与 1.5 中的较大值。
  - 横向每个有墨迹的分箱只贡献一个峰值颜色，支持同一前景色的分箱不足三分之二时不得记录对比度通过证据。此时若全部峰值低于适用阈值，仍按最高实测对比度告警。选峰、阈值和通过判定均使用未舍入比值，展示时不得把失败值舍入为达标。`low-contrast-text` 的正文与大字阈值分别为 4.5:1、3:1。Web 按 WCAG 2.2 1.4.3 换算，常规 ≥24 CSS px，粗体（字重 ≥700）≥14 × 96/72 CSS px，原生端分别为 18 与 14 pt/sp。禁用控件保留几何检测，豁免文字对比度与移动热区规则。
- **多图层隔离与安全自动展开护栏（`src/core/layer-rules.ts`, `src/adapters/web/browser.ts`, `src/adapters/android/layers.ts`, `src/adapters/ios/layers.ts`）**：
  - Web 多图层模式下 `base` 层与所有父浮层必须启用 `excludeOverlays: true`（剪枝 `el !== rootScope` 的子孙可见 `dialog`/`alertdialog`/`drawer`/`listbox`/`menu`），确保内外层严格 disjoint、无跨层重叠误报；`includeOverlayOptions` 下记录 `option`/`menuitem` 后跳过其后代内嵌交互控件防重复提取。
  - Web 自动触发器发现仅允许明确只读语义（`combobox`、`listbox`、`menu`、未选中 `tab`、指向菜单/列表框的 `aria-controls`），**禁止自动点击泛化 `[aria-haspopup="true"]` 与危险动作词按钮**；每层结束后必须验证恢复状态，浮层按 `Escape 或指定关闭键 → 原触发器切换 → 基线重载` 分级恢复，Tab 优先恢复原选项，禁止按坐标点击空白处。
  - Android / iOS 原生浮层拆分必须递归收集嵌套浮层并过滤同框结构壳（`PopupDecorView > DropDownListView` / 同尺寸嵌套 `XCUIElementTypePopover`），确保每层 `atoms` 严格隔离；`popover-anchor-misalign` 与 `popover-anchor-gap` 仅作用于贴靠型浮层（`dropdown`/`menu`/`popover`），`popover-viewport-overflow` 作用于全部浮层。
- **覆盖率摘要、原生边界/安全区证据与超限降级（`src/core/evidence/*`, `src/adapters/native-bounds-evidence.ts`, `src/report/coverage/*`）**：
  - CLI/MCP 直接输出 `coverageSummary`，SDK 经 `summarizeReportCoverage`/`summarizeViewCoverage` 共享单源计算（`completeCoverageClaimed: false`），严格区分 `measured`/`not-run`/`unknown`，禁填 0；原生安全区按 `explicit-config > window-insets > accessibility-tree > heuristic-default` 逐边保留 `edgeSources`（macOS 为 `not-applicable`）；`touch-target-too-small`（iOS 44pt / Android 48dp）优先 `hitRect`，仅实测热区写 `spacingMetrics.measuredPx`。详见[覆盖率与原生采集](docs/ENGINEERING_REFERENCE.md#覆盖率与原生采集)。
  - `diffScanFindings` 与 `diffExtendedScanViews` 共用整份计划 v2 provenance 可比性校验并复核主体/锚点；消失的 T0 对比度问题仅在复扫有 `contrastPassedAtomIds` 像素通过证据时可标 `resolved`（不借 `probeVerdicts`）；带 `witnessId` 扩展项按同作用域 `probeVerdicts` 核验。
  - 原生图层遮挡掩码超 `MAX_OPTICAL_OCCLUSIONS`（256）时须降级 `not-run`（`disabledReason: 'occlusion-limit-exceeded'`），保留几何检测而光学保持未验证。

## 3. 性能、虚拟列表与低 CPU/内存硬边界

- **严禁 `O(N²)` 退化与无上限遍历**：
  - `src/core/rails/*` 与 `src/core/rules/spacing/*` 须对活动窗口、单轨成员检查、单元素碰撞比较次数、`HARD_MAX_ATOMS` 与 `MAX_FINDINGS` 施加硬上限；`test/rails.test.ts` 与 `test/spacing-and-mobile-rules.test.ts` 的 2,000 网格原子 + 1,200 重叠卡片压测本地须 `< 80ms`（CI `< 250ms`）。
  - `src/core/finding-collector.ts` 按确定性顺序保留编号，合并截断优先保留页面溢出、表头错位与页面级遮挡信号，区分阶段预算耗尽、已知丢弃量与最终合并截断；表单双向匹配与密集导航搜索须有界。
- **单次只读 DOM 提取与子树剪枝（`src/adapters/web/extractor/page/*`）**：
  - 提取阶段严禁任何 DOM 写操作（零 Layout Thrashing），`getBoundingClientRect()` 与 `getComputedStyle()` 须经 `WeakMap` 复用；Web T1 在完成 T0 投影后独立采样 `webTargets`（上限 **2048 尝试 / 2560 射线**，超限标 `webTargetsTruncated` 并附 `webTargetBudget`），不得改变 T0 原子与指标。
  - 经指针命中识别 `showModal()` 失活背景并按 `fixedOverlayGroupId` 隔离浮层组；`TreeWalker` + `FILTER_REJECT` 剪枝不可见/视口外子树（开放 Shadow DOM 深 ≤6，保留持久 `role="alert"` 与 `foreignObject`）；无边框输入框最多上溯 3 层复合外壳；按钮命名按 W3C AccName，角标关闭图标须严格内交 `(0.15, 0.85)` 并以 `VisualAtom.isCornerDismissButton` 仅豁免 `card-padding.ts`；仅 `sticky` 横向列扣遮挡，旋转徽标按未变换尺寸输出 `orientedQuad`。详见[Web 提取细则](docs/ENGINEERING_REFERENCE.md#web-提取与像素隔离)。
- **非侵入式水印隔离盾（`src/adapters/web/shields/page/*`）**：默认启用 `isolateWatermarkOverlays`，仅向 head 与匹配 ShadowRoot 注入结构路径样式隔离全屏 `pointer-events:none` 水印，保护合法 canvas/svg，于 `try/finally` 按 O(k) 清理 `window.__lrpWmShields` 并记录 `perf.watermarksIsolated`。
- **轻量 Overlay 与离线红线合成（`src/adapters/web/redline/page/*`, `src/core/offscreen-redline.ts`）**：Web 透视层用单固定 HiDPI `<canvas>` 并走 `buildOverlayDto(analysis)`；Node 端纯 TS `png-codec.ts` 零原生依赖，按 Unicode code points 测宽并按 `focusClip` 截断 badge。

## 4. 安全、健壮性与资源清理边界

- **统一参数与几何校验**：
  - 所有核心公共入口（`analyzeRailGrid`、`analyzeSpacingAndGeometry`、`analyzeAtomsAndOptical`、`analyzeLayerAnchorRules`）必须共享 `validateViewportDimensions`（`200..7680` × `200..4320`）；`AnalyzerOptions`、`BoxRect`（含 `width/height/midX/midY` 几何自洽）、`LayerMeta`、`scaleFactor`/`density`、`timeoutMs`、`waitAfterLoadMs`、`exploreLayers`/`maxLayersPerPage`/`layerInteractions` 与 CLI/MCP 参数必须拒绝 `NaN`、`Infinity`、负数与越界值，抛出明确 `RangeError`/`TypeError`。
- **PNG 与原生树解析安全上限（防 OOM / Zip-Bomb / 畸形输入）**：
  - `src/core/png-codec.ts` 必须执行全 chunk CRC32 校验、chunk 顺序与 `colorType/bitDepth` 合法组合校验、Grayscale/RGB/Indexed `tRNS` 支持、40M 总像素上限、64 MiB 输入 / 48 MiB IDAT / 256 MiB 解压扫描线上限与 `inflateSync({ maxOutputLength })` 防 zip-bomb。反滤波仅轮换当前行与上一行。Android、iOS、macOS 同帧复用已校验的解码像素，移动端处理完同帧图层后释放缓存。`renderFindingCropPngFromImage` 只在局部 ROI 绘制裁图，不为每个特写复制整帧。
  - Android/iOS 离线经 `safe-fs.ts` 有界 `O_NONBLOCK|O_NOFOLLOW` 读取（树 ≤20 MiB，图 ≤64 MiB；XML/JSON 归一限 50,000 节点、128 层），视口禁由越界浮层撑大；iOS 在线按驱动截图失败时保留控件树并记 `screenshotError`。
  - **macOS 14+ 单窗隐私**：Swift helper（协议 1.0.0）按需构建；在线须显式指定 `--pid`/`--bundle-id`/`--window-id`，严禁无目标枚举、读取无关窗口或截取桌面，歧义即拒、禁弹窗改权限（录屏拒则降级纯几何）。`caliper macos` 默认纯几何（`--include-screenshot` 开启），独立 helper 默认截图（`--geometry-only` 关闭）；AX 脱敏仅改 JSON 不改 PNG，离线禁按 `screenshot.filePath` 自动读盘，MCP 拒可执行路径覆写。详见[采集细则](docs/ENGINEERING_REFERENCE.md#覆盖率与原生采集)。
- **异常清理与报告落盘保障**：
  - `scanUrls` 默认按 URL × 视口隔离 `BrowserContext`，并发 1–4（默认 1），同时约束 DPR 2 像素总量并保持结果顺序。`sharedSession` 按浏览器配置串行复用页面，SDK 提供 `localStorageInit` 时默认共享。主文档提交与就绪后均校验导航结果，单页预算覆盖图层和截图，超时后禁止迟到截图覆盖后续扫描。`dev-runner.ts` 在退出、异常、`SIGINT` / `SIGTERM` 时清理自己启动的进程树，POSIX 使用独立进程组，必要时从 `SIGTERM` 升级为 `SIGKILL`，最终移除信号监听。
  - **防止输出覆盖输入与原始路径校验（`src/runtime/safe-fs.ts`）**：须在 `path.resolve()` 之前按原始未规范路径逐段检验软链（跨 `..` 追踪 `missingDepth`，POSIX 仅按 `/` 分段、`win32` 按 `/\`）。原生树（含 `extraLayers`）、采集 JSON、截图、`--storage-state`、MCP 基线与 DTCG 输入均经 `O_NONBLOCK|O_NOFOLLOW` 有界 fd 即时锁定 `dev/ino`、原路径与规范路径；`--layout-spec` 走有界 fd（允许叶软链并同时锁定原/规范路径）。报告与 DTCG 输出核验祖先无软链、`realpath` 一致、`O_NOFOLLOW` 普通文件与输入非冲突及写后 `lstat`；cwd 内相对输出另检 `realpath(cwd)`，MCP 另检 `allowedRoots`。Web 截图用独立临时文件校验后重命名；`browser.close()` 与落盘嵌套 `try/catch/finally` 隔离，Linux/CI 下分离 Chromium 测试 teardown 须清理进程组并对 `rmSync` 重试 `ENOTEMPTY`。
  - MCP 标准输入按行与队列限 1 MiB，串行处理并等待 `callback+drain` 背压；`maxFindings`（1–10000）与 `findingOffset` 仅对紧凑投影分页，不截断落盘报告，每次调用重扫。
- **HTML 报告防 XSS（`src/report/html/*`）**：所有动态文本、URL、selector、标题、图层标签、错误信息须经 `escapeHtml`，截图路径须经 `basename`，样式类（`severity`/`platform`/`unit`/`layerKind`）须经白名单函数映射。

## 5. 修改后必跑验证命令

```bash
rm -rf dist && pnpm typecheck && pnpm build && node scripts/sdk-surface.mjs && node scripts/check-product.mjs && node scripts/smoke-pack.mjs && pnpm test
pnpm corpus:check && node scripts/report-test-metrics.mjs --check-docs && pnpm test test/architecture-ssot.test.ts && pnpm test:perf
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled
for shard in node integration layers reliability ipc layout interfaces; do
  CI=true node --import tsx scripts/ci-tests.mjs "$shard" 7 || break
done
npm pack --dry-run
```

## 6. 依赖与 pnpm 注意事项

- 本机 `pnpm` v12，已通过 `pnpm-workspace.yaml` 配置 `allowBuilds: { esbuild: true }`；`playwright` 与本机缓存 Chromium 对齐，勿随意跨大版本升级。
- PNG 编解码、离线红线、XML 解析与 MCP 均零额外第三方依赖，严禁引入原生 addon。
