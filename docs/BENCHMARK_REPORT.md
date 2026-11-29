# UI Caliper 评测基准与真实世界回测报告

> 本报告系统汇总了 **`ui-caliper`** 在 **200 题多视口盲测基准集**、**12 题真实 Issue 与高难算法专项集**、**11 个主流开源生产站点实扫** 以及 **30 条主流组件库真实 GitHub Issue 覆盖调研** 中的实测结果，方便直观了解工具的检出精度、抗误报能力、覆盖边界与运行性能。

---

## 核心指标总览

| 评测维度 | 数据规模 | 核心结果 | 备注 |
| :--- | :---: | :---: | :--- |
| **200 题全量盲测基准集**（`case-001`..`case-200`） | 140 缺陷页 + 60 干净页（6 视口 + 多图层） | **总召回 95.1%（176/185）** · **干净页零告警 88.3%（53/60）** | 32/38 条规则达到 **0 误报**，29/38 条达到 **100% 召回** |
| └ **Batch 2 未知泛化集**（`case-101`..`case-200`） | 65 缺陷页 + 35 干净页（含 15 高难陷阱） | **召回 97.5%（77/79）** · **整题全命中 96.9%（63/65）** | 独立盲写，未参与规则调参 |
| └ **Batch 1 干净页集**（`case-076`..`case-100`） | 25 个真实风格干净页 | **零告警 96%（24/25）** · **零 Error 100%（25/25）** | 平均每页仅 0.04 条告警 |
| **12 题真实 Issue & 高难算法专项集**（`rw-001`..`rw-012`） | 8 真实缺陷 + 4 复杂干净页 | **Bug 召回 100%（8/8）** · **干净页零告警 75%（3/4，总 FP=1）** | 覆盖 2D 遮挡射线、45° OBB+SAT、拆分表头、下伸字母质心 |
| **11 个主流开源生产站点实扫** | 11 个线上真实页面（`1280×800`） | **0 崩溃，共 23 条告警**（`shadcn`/`playwright` 达 100 分） | 实测抓出 Vite 图片 `1.64×` 拉伸、AntD/Element Plus/Tailwind WCAG 对比度不足、shadcn 右缘漂移等真实线上问题 |
| **自动化单测与 Chromium 集成测试** | 8 个测试文件 | **82/82 全部通过** | 含核心层零反向依赖检查、PNG/XML 安全边界、多图层真机回归 |
| **纯计算内核性能**（5 轮均值） | 80 / 2,000 / 1,200 原子 | **0.50ms** / **4.36ms** / **6.34ms** | STR 静态 R-Tree + OBB/SAT，全量压测远低于 80ms 预算 |

---

## 一、11 个主流开源生产站点实扫记录

以 `1280×800`（`13inch`）视口直接实扫 11 个头部开源组件库官网、设计系统示例页与知名开发工具站点（零定向适配、零站点白名单，全量 63.7s 完成，单页内核分析均在 `0.11ms ~ 6.13ms`）：

| # | 实扫站点 | 提取原子数 | 分析耗时 | 得分 | 告警数 (E/W) | 实测发现与定性 |
| :-: | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `https://ui.shadcn.com/examples/dashboard` | 24 | 6.13ms | **100** | 0 (0/0) | 零误报通过 |
| 2 | `https://ui.shadcn.com/examples/playground` | 21 | 0.53ms | **100** | 0 (0/0) | 零误报通过 |
| 3 | `https://playwright.dev/` | 7 | 0.27ms | **100** | 0 (0/0) | 零误报通过 |
| 4 | `https://mui.com/material-ui/getting-started/templates/dashboard/` | 3 | 0.26ms | **100** | 0 (0/0) | 页面主体在独立 iframe 内（外层壳 0 误报） |
| 5 | `https://tailwindcss.com/` | 4 | 0.11ms | **97.5** | 1 (0/1) | **真实问题**：`Quick search ⌘K` 按钮实测像素 WCAG 对比度 **3.79:1**（低于 AA 标准 4.5:1） |
| 6 | `https://vite.dev/` | 11 | 0.49ms | **94.0** | 1 (1/0) | **真实问题**：首页内联图标 `img` 原始尺寸 `246×150` 被直接渲染为 `20×20px`（**`1.64×` 纵横比拉伸变形**，缺少 `object-fit: cover/contain`） |
| 7 | `https://ui.shadcn.com/examples/tasks` | 28 | 0.84ms | **87.2** | 2 (2/0) | **真实问题**：右上 `#theme-selector` (`Neutral▼`) 右缘 `1184px` 相对下方 `Open menu` (`1191.89px`) 偏左 **`-7.89px`**；`Priority` 按钮左缘相对 `View` 偏右 `+3.53px` |
| 8 | `https://www.radix-ui.com/themes/playground` | 17 | 0.25ms | **87.7** | 3 (0/3) | 组件库文档刻意并排展示 `24px / 32px / 40px / 48px` 四档尺寸阶梯按钮，触发 `row-height-inconsistent`（预期行为） |
| 9 | `https://github.com/features` | 13 | 0.26ms | **88.0** | 2 (2/0) | `Search or jump to...`（左图标 + 右 `/` 快捷键徽标）触发横向留白差 `8.5px`；`Sign up`（含下伸字母 `g/p`）实测上留白 `11.5px` vs 下 `7px` |
| 10 | `https://element-plus.org/en-US/component/overview.html` | 18 | 0.39ms | **76.0** | 4 (4/0) | **真实问题**：版本号胶囊 `2.14.8`、`2.3.0`、侧栏激活项 `Overview` 与计数胶囊 `12` 实测像素 WCAG 对比度 **2.53:1 ~ 2.78:1**（低于 AA 标准 4.5:1） |
| 11 | `https://ant.design/components/overview` | 20 | 0.58ms | **57.5** | 10 (5/5) | **真实问题**：① 版本胶囊 `v6.7.2` / `6.0.0` 实测 WCAG **2.21:1**；② 顶栏小号版本选择器 `6.7.2` (`24px`) 与同行搜索框/切换按钮 (`32px`) 高度相差 `8px`；③ 搜索输入框内文字视觉下沉（上 `11.5px` vs 下 `6.5px`、上 `9px` vs 下 `3.5px`） |

### 实扫倒逼沉淀的 5 项通用工程抽象（无站点特判）

首轮实扫这 11 个线上站点时，总告警为 **39 条**；分析发现其中 16 条来自真实世界高频但合成页面罕见的通用前端写法，抽象修复后总告警降至 **23 条（-41%）**，且 200 题盲测召回与零误报同步提升：

1. **复合包裹输入框攀爬**：识别 AntD（`ant-input-affix-wrapper` / `ant-select-selector`）、MUI（`OutlinedInput`）、Element Plus（`el-input__wrapper`）中“内层透明无边框 `<input>` + 外层带框/底色包装容器”结构，消除内层 `22px` 裸输入框引发的假焦点环裁切与贴边误报。
2. **无盒壁透明幽灵按钮语义**：为控件记录 `hasDistinctSurface`，无边框/无底色/无阴影的透明导航按钮与表格排序幽灵按钮豁免 `element-crowded` 及壁面居中规则，但继续执行 WCAG 对比度与图文对齐检查。
3. **跨形态控件隔离**：宽体命令面板搜索触发器（~`240px`）不再与方型图标按钮（`32×32`）或紧凑链接胶囊（`New` / `Sign in`）强行比对行高和胶囊内边距。
4. **左对齐侧栏导航 & `<aside>` 卡片分层**：`<nav>`/`<aside>` 内块级/Flex 左对齐导航链接豁免水平居中检测，侧栏迷你卡片（如配额卡）与主内容区卡片分桶比对内边距。
5. **旋转徽标按局部未旋转尺寸提取**：对 CSS `rotate()`/`skew()` 元素采用 `offsetWidth × offsetHeight` 判定徽标提取边界，并由 OBB+SAT 精准执行碰撞检测。

---

## 二、12 题真实 GitHub Issue 与高难算法专项盲测集（`rw-001`..`rw-012`）

该专项集全部基于真实开源组件库 Issue 与核心几何/光学算法边界条件独立编写，用于专门验证“传统 AABB / 简单启发式必然出错”的高难场景。

**汇总结果：缺陷召回 `8/8 (100%)` · 干净页零告警 `3/4`（总误报仅 1 条）**

| 编号 | 类型 | 场景说明与考察重点 | 预期规则 | 实测结果 |
| :---: | :---: | :--- | :--- | :---: |
| `rw-001` | 缺陷 | 固定顶栏（`0..64px`）因 `<main>` 漏留 `padding-top` 遮挡 `<h1>` 与 CTA（考验 **2D `elementsFromPoint` 遮挡射线**） | `element-overlap` | **PASS**（精准仅报 1 项） |
| `rw-002` | 缺陷 | 固定底栏（`736..800px`）遮挡表单提交按钮下半部 22px | `element-overlap` | **PASS**（精准仅报 1 项） |
| `rw-003` | 干净 | 正确预留顶部空间的 Sticky Header 页面（防遮挡误报） | 无告警 | **PASS**（0 告警） |
| `rw-004` | 干净 | **45° 旋转柱状图 X 轴标签**（AABB 轴对齐框重叠 ~31px，但真实旋转矩形平行间隙 ~14px，考验 **OBB + SAT 窄相碰撞**） | 无告警 | **PASS**（0 告警） |
| `rw-005` | 缺陷 | **35° 旋转 `POPULAR` 角标丝带**压住定价卡 `Pro Team` 标题（真实交叉面积 ~998px²，考验旋转徽标提取 + OBB+SAT 真碰撞） | `element-overlap` | **PASS**（命中） |
| `rw-006` | 缺陷 | AntD / MUI X **拆分表头表格**表头整体偏移 `translateX(7px)`（对应 AntD #11635 / #54894 / #36127） | `table-header-cell-misalign` | **PASS**（命中） |
| `rw-007` | 缺陷 | Flex 子项漏写 `min-width: 0` 导致长 `nowrap` Webhook URL 冲出卡片右缘（对应 MUI X #3587） | `content-clipped-or-overflow` | **PASS**（精准仅报 1 项） |
| `rw-008` | 干净 | 复杂 **shadcn 风格 Dashboard**（240px 固定侧栏 + 12px 内边距配额卡 + 24px 主卡片 + 居中列变宽状态胶囊表格） | 无告警 | **PASS**（0 告警） |
| `rw-009` | 缺陷 | `overflow: hidden` 卡片无提示裁断内部非 Portal 下拉面板底部 86px（对应 AntD #33608 / shadcn #9678） | `content-clipped-or-overflow` | **PASS**（命中） |
| `rw-010` | 缺陷 | **下伸字母精度陷阱**：3 枚含 `g/p/y` 的正常居中胶囊 + 第 4 枚贴底异常胶囊 `Deploying`（考验 **x-height 核心带 + 墨迹质心**） | `pill-text-vertical-asymmetry` | **PASS**（仅报第 4 枚） |
| `rw-011` | 缺陷 | 4 个纵排纯文本输入框，前 3 个 `padding-left: 12px`、第 4 个 `24px`（考验 **DOM 图标先验**防误把首字母拆成图标） | `field-group-text-inset-drift` | **PASS**（精准仅报 1 项） |
| `rw-012` | 干净 | 复杂 **AntD 运营控制台**（220px 左对齐侧栏导航 + 顶栏分段控件 + 筛选卡 + 6 行表格） | 无告警 | **FP (1)**（仅剩 1 条右对齐短按钮 `查询` 相对上方长按钮 `新建任务` 的左缘参考漂移） |

---

## 三、200 题多视口盲测基准集（`case-001`..`case-200`）

### 3.1 题库构成与覆盖维度

200 题分为 **Batch 1（`case-001`..`case-100`）** 与 **Batch 2 未知泛化集（`case-101`..`case-200`）**，所有 HTML 均为独立自包含真实风格页面（SaaS 仪表盘、ERP 审批台、电商购物车、定价页、暗色 DevOps 控制台、移动端列表与抽屉等）：

- **题型分布**：单规则/常规缺陷页（Group A：**125 题**）、多缺陷组合/对抗页（Group C：**15 题**）、零缺陷干净对照页（Group B：**60 题**）。
- **视口覆盖**：`13inch` (`1280×800`, 156 题)、`iphone-15` (`393×852`, 15 题)、`pixel-8` (`412×915`, 9 题)、`14inch` (`1440×900`, 9 题)、`27inch-1080p` (`1920×1080`, 8 题)、`27inch-2k` (`2560×1440`, 3 题)。
- **专项模式**：开启多图层自动巡检（`exploreLayers: true`）**36 题**；开启严格 8px 网格节奏（`gridStepPx: 8`）**3 题**。
- **场景类别**：表格（12）、区块间距（12）、导轨对齐（10）、表单（10）、像素光学（10）、多图层浮层（18）、溢出裁切（6）、组合对抗（17）、移动端专项（15）、超宽屏（10）、长尾细粒度规则（20）、各类干净页与误报陷阱（60：常规 25 + 陷阱 15 + 干净多图层 10 + 干净移动 5 + 干净宽屏 5）。

### 3.2 分批汇总成绩

| 评测集 | 题数 (缺陷 / 干净) | 规则级召回 (Recall) | 整题全命中率 | 干净页零告警率 | 干净页零 Error 率 | 干净页总误报 (均值) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **全量 200 题** | 200 (140 / 60) | **176/185 (95.1%)** | **131/140 (93.6%)** | **53/60 (88.3%)** | **55/60 (91.7%)** | **11 (0.18/页)** |
| └ Batch 1 (`001..100`) | 100 (75 / 25) | 99/106 (93.4%) | 68/75 (90.7%) | **24/25 (96.0%)** | **25/25 (100%)** | **1 (0.04/页)** |
| └ Batch 2 未知泛化 (`101..200`) | 100 (65 / 35) | **77/79 (97.5%)** | **63/65 (96.9%)** | 29/35 (82.9%) | 30/35 (85.7%) | 10 (0.29/页) |

### 3.3 逐规则召回率与干净页误报明细（38 条 Web 规则实测）

> 注：其余 3 条为移动端原生专项规则（`safe-area-violation`、`touch-target-too-small` 与离线红线路径），在 `test/spacing-and-mobile-rules.test.ts` 与 `test/mobile-and-optical.test.ts` 中覆盖。

| 规则 ID | 召回率 (Hit / Expected) | 干净页误报数 (60 页) | 表现评级 |
| :--- | :---: | :---: | :---: |
| `content-clipped-or-overflow` | **18/18 (100%)** | **0** | 满分 |
| `control-unexpected-wrap` | **10/10 (100%)** | **0** | 满分 |
| `image-aspect-distortion` | **10/10 (100%)** | **0** | 满分 |
| `low-contrast-text` | **8/8 (100%)** | **0** | 满分 |
| `card-padding-vertical-asymmetry` | **6/6 (100%)** | **0** | 满分 |
| `horizontal-page-overflow` | **5/5 (100%)** | **0** | 满分 |
| `popover-anchor-gap` | **5/5 (100%)** | **0** | 满分 |
| `popover-anchor-misalign` | **5/5 (100%)** | **0** | 满分 |
| `y-rail-row-misalign` | **5/5 (100%)** | **0** | 满分 |
| `element-overlap` | **4/4 (100%)** | **0** | 满分 |
| `focus-ring-clipped` | **4/4 (100%)** | **0** | 满分 |
| `grid-column-width-drift` | **4/4 (100%)** | **0** | 满分 |
| `popover-viewport-overflow` | **4/4 (100%)** | **0** | 满分 |
| `responsive-stretch-overflow` | **4/4 (100%)** | **0** | 满分 |
| `surface-boundary-invisible` | **4/4 (100%)** | **0** | 满分 |
| `table-header-cell-misalign` | **4/4 (100%)** | **0** | 满分 |
| `card-padding-asymmetry` | **3/3 (100%)** | **0** | 满分 |
| `card-padding-inconsistent` | **3/3 (100%)** | **0** | 满分 |
| `container-center-drift` | **3/3 (100%)** | **0** | 满分 |
| `icon-text-misalign` | **3/3 (100%)** | **0** | 满分 |
| `row-height-inconsistent` | **3/3 (100%)** | **0** | 满分 |
| `y-rail-card-bottom-drift` | **3/3 (100%)** | **0** | 满分 |
| `field-group-text-inset-drift` | **2/2 (100%)** | **0** | 满分 |
| `field-text-optical-drift` | **2/2 (100%)** | **0** | 满分 |
| `icon-text-gap-drift` | **2/2 (100%)** | **0** | 满分 |
| `pill-text-horizontal-asymmetry` | **2/2 (100%)** | **0** | 满分 |
| `spacing-off-grid` | **2/2 (100%)** | **0** | 满分 |
| `y-rail-card-top-drift` | **2/2 (100%)** | **0** | 满分 |
| `sibling-gap-inconsistent` | **8/8 (100%)** | 1 | 优秀 |
| `x-rail-right-drift` | **6/6 (100%)** | 2 | 优秀 |
| `pill-text-vertical-asymmetry` | **4/4 (100%)** | 3 | 良好 |
| `heading-proximity-violation` | **3/3 (100%)** | 1 | 优秀 |
| `block-gap-collapsed` | 11/13 (85%) | **0** | 优秀 |
| `form-label-control-misalign` | 5/6 (83%) | 1 | 良好 |
| `element-crowded` | 4/5 (80%) | **0** | 优秀 |
| `x-rail-left-drift` | 2/3 (67%) | 3 | 待优化 |
| `viewport-edge-flush` | 2/4 (50%) | **0** | 窄屏场景被 `horizontal-page-overflow` 替代命中 |
| `viewport-margin-asymmetry` | 1/2 (50%) | **0** | 窄内容区触发门槛较严 |
| `pill-group-text-padding-drift` | 0/1 (0%) | **0** | 单题被更具体的单胶囊 `pill-text-vertical-asymmetry` 抢先去重命中 |

---

## 四、30 条主流开源组件库真实 GitHub Issue 覆盖调研

从 **`shadcn-ui/ui`、`ant-design/ant-design`、`mui/material-ui`、`mui/mui-x`、`radix-ui/primitives`、`element-plus/element-plus`** 6 个仓库采集并核验了 30 条真实 UI 布局/定位 Bug Issue，归纳出 7 大跨框架高频根因聚类及当前覆盖状态：

| # | 高频真实缺陷聚类 | 占比 | 代表 Issue | `ui-caliper` 覆盖情况 |
| :-: | :--- | :---: | :--- | :--- |
| 1 | **浮层/Portal 坐标系错位**（偏移、遮挡锚点、跨屏） | 7/30 | `shadcn#6736`, `mui#32754/#41233/#25204`, `radix#2868/#2331` | **已覆盖**（多图层 `popover-anchor-misalign` / `popover-anchor-gap` / `popover-viewport-overflow`） |
| 2 | **拆分表头/表体列宽脱节**（Sticky / 横滚 / 缩放 / 虚拟列表） | 5/30 | `antd#11635/#54894/#36127/#25207`, `mui-x#12290` | **已覆盖**（`table-header-cell-misalign` 支持拆分表头与内边距偏移，`rw-006` 实测命中） |
| 3 | **`overflow: hidden` 裁断浮层/角标/分隔线/焦点环** | 5/30 | `shadcn#9678/#9003`, `antd#33608`, `mui-x#14593/#9021` | **已覆盖**（`focus-ring-clipped` + `content-clipped-or-overflow`，`rw-009` 实测命中） |
| 4 | **滚动锁/滚动条消失引发页面横跳（Layout Shift）** | 4/30 | `shadcn#4227`, `radix#2722`, `antd#43381`, `element-plus#13663` | **路线图空白**：计划在多图层展开前后增加 base 层元素坐标 diff 检测横跳 |
| 5 | **Flex 漏写 `min-width: 0` 与文本截断失效** | 3/30 | `mui-x#3587/#23332`, `element-plus#12068` | **已覆盖**（`content-clipped-or-overflow` + `popover-viewport-overflow`，`rw-007` 实测命中） |
| 6 | **固定高度抽屉/浮层无滚动导致底部按钮不可达** | 3/30 | `shadcn#2820`, `mui#32829`, `mui-x#9021` | **已覆盖**（`popover-viewport-overflow` + `content-clipped-or-overflow`） |
| 7 | **移动端视口与触摸滚动溢出** | 3/30 | `shadcn#3575`, `mui#29887`, `element-plus#9857` | **部分覆盖**（静态移动端溢出错位已覆盖，动态软键盘/触摸惯性滚动暂未覆盖） |

---

## 五、核心计算引擎性能基准

采用零第三方依赖的 **STR 静态 R-Tree 空间索引（`src/core/spatial-index.ts`）+ OBB/SAT 窄相碰撞 + 解析圆角 SDF（`sdRoundedBox`）**，在 Mac 本地 Node 环境下对 `analyzeRailGrid + analyzeSpacingAndGeometry` 联合流水线连续 5 轮取均值：

| 场景规模 | 视口 | 联合分析耗时（均值） | 预算红线 |
| :--- | :---: | :---: | :---: |
| 常规业务页面（80 原子） | `1280×800` | **0.50 ms** | `< 10 ms` |
| 大型数据网格（2,000 原子） | `2560×1440` | **4.36 ms** | `< 80 ms` |
| 高密度重叠卡片（1,200 密集碰撞原子） | `1280×800` | **6.34 ms** | `< 80 ms` |

---

## 六、已知边界与后续演进方向

1. **展开前后布局横跳（Layout Shift on Overlay Open）**：针对上述 Top 4 真实 GitHub Issue 聚类（如 Radix/AntD 打开 Select/Dialog 后滚动条消失导致页面横移 15px），后续可在多图层巡检中记录展开前后的 base 层坐标差值。
2. **Iframe 嵌入式页面深入扫描**：如 MUI Dashboard 模板页将示例渲染在同源/异源 `<iframe>` 中，当前默认仅扫描顶层文档，后续可按需支持 `--include-iframes`。
3. **复杂右对齐工具栏 X 导轨微调**：针对如 `rw-012` / `case-176` 中“两行均右对齐、仅因按钮文字长短不同导致左缘相差 4~5px”的场景，进一步完善右缘已锁定时的左缘豁免条件。
