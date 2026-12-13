# 实站复核的离线回归

`pnpm test`、发布工作流和 `prepublishOnly` 都会运行 [这组 Vitest 测试](../test/real-site-regression.test.ts)。只跑本组可用 `pnpm exec vitest run test/real-site-regression.test.ts`。使用项目已有的 Playwright Chromium，浏览器上下文离线，页面由 `setContent` 在内存中创建。

本组锁定 **7 次真实命中、4 次历史误报和 1 组漏采**，另有 1 个合成漏检对照。4 次误报分别来自 DataTables 分页和 GOV.UK 搜索，各 2 次。原批 58 条与补测 11 条的页面和图层策略不同，样本经过挑选，不能据此估算整站准确率或召回率。

## 证据和输入的边界

2026-12-13 复核以原批 `e08069c`、补测 `0fc965a` 的报告及独立取色、几何核对为依据。下文 D 表示 1440×900，M 表示 390×844，单位为 CSS px，均为浏览器视口。F 和 A 为历史报告内的告警和原子编号，只有与站点、视口、图层合用才有意义。默认主层，L1 表示 layer-1。测试按稳定样本 ID 和重建对象定位，允许引擎重新编号。

- [样本参数](../test/fixtures/real-sites/cases.ts)保留控件四边、字号、字重和实测颜色。[绘制器](../test/fixtures/real-sites/paint.ts)在 2× 像素图上绘制纯色表面和简化笔画。引擎只收到像素和原子，重新计算墨迹框和对比度。纯色替代渐变、笔画替代真实字形，无法验证原站字体、抗锯齿、DOM 提取和图层还原。
- 页面溢出、搜索图标和商品行使用独立编写的最小 HTML 片段，调用公开提取器。表格的滚动宽度和超出量由 Chromium 布局和提取器实时测得。商品行简化为两列网格，显式换行以固定两行高度。仓库不分发原站 DOM、截图或第三方资源。
- 四边按左、上、右、下记录。布局边界容差 0.02 px，覆盖 Chromium 的子像素取整。程序生成的墨迹框按 0.5 px 采样格精确匹配，对比度和有符号差值精确到输出的两位小数，整数滚动宽度与超出量精确匹配。

## 真阳性

前六条为 `low-contrast-text`，均为普通文字，按 4.5 判定。复算值来自原图文字区最亮实色与蓝底众数的 sRGB 相对亮度。测试逐项核对主体、参照、墨迹位置、级别、读数和差值，另放置合格对照控件防止错指首项。

|稳定 ID|来源与对象|前景 / 背景|实图复算|期望比值 / 差值|
|---|---|---|---:|---:|
|admin-area-wide|AdminLTE D F-1 A-18 Area|#fff / #007bff|3.9794|3.98 / −0.52|
|admin-area-small|AdminLTE M F-1 A-16 Area|#fff / #007bff|3.9794|3.98 / −0.52|
|admin-nav-wide|AdminLTE D L1 F-1 A-2 Dashboard|#fff / #007bff|3.9794|3.98 / −0.52|
|table-chooser-wide|DataTables D F-1 A-2 页头选择器|#fff / #4588d9|3.6353|3.64 / −0.86|
|table-chooser-small|DataTables M F-2 A-2 页头选择器|#fff / #4386d8|3.7232|3.72 / −0.78|
|tabler-report-wide|Tabler D F-1 A-14 创建报告|#fafafa / #1879d4|4.2586|4.26 / −0.24|

AdminLTE 原截图有标线，三处均从另一层同坐标无遮挡区域核色。DataTables 的取色窗排除箭头，检测框包含箭头。Tabler 排除加号，原渐变上有实心字的各行复算为 4.21–4.46。重建时使用文字区主色。

**table-scroll-small** 对应 DataTables M F-1。实测表格 A-8 四边为 [15, 522.17, 524.2, 1401.17]，根宽 524，视口宽 390。`horizontal-page-overflow` 应向右超出 **134 px**。测试同时核对表格原子、页面级代理主体和高亮框的对应关系，参照为视口。未验证横向滚动后的可达性。

## 误报和漏检对照

|稳定 ID|分类及证据|离线判据|
|---|---|---|
|table-pagination-wide|算法误报，DataTables D F-2、F-3。A-16、A-17 与 A-12 同顶同高，字号和内距相同|三项均有墨迹。数字与两箭头的上距为 11.5、15、15，下距为 11.5、13、13。字形高度不同引起的 +3.5 不触发 `pill-group-text-padding-drift`|
|gov-search-wide、gov-search-small|算法误报，GOV.UK D、M 各 F-4 A-8。复测时 50×50 按钮内只有图标，−5000 px 缩进的名称完全被裁切|保留按钮位置、名称和图标分类。只有另加的可见文字对照触发 `low-contrast-text`，#1d70b8 与 #d2e2f1 为 3.91|
|shop-row-small|漏采，Start Bootstrap M，原提取为首排卡片 0/2、操作 1/2|两张 159 px 宽卡片均保留，间隔 24。两行和单行操作高 62、38，各归属对应卡片。核对四个对象的位置，不把零告警当成覆盖|
|probe-words-down|合成漏检，源自 MUI 图标复核的本地 words-down 探针，650×200|两项图文净距 2.5、2。仅首项触发 `pill-text-vertical-asymmetry`，差值 +7.5，第二项不应被指为组内偏移。此例不计入实站结果|

## 历史未决记录与补证

原批 58 条和补测 11 条在核账时各有 3 条未决。下表保留这 6 条的历史编号，前三条来自原批，后三条来自补测。补证后，MUI 桌面 F-2 已确认为算法误报，由独立测试覆盖，不计入本组的 4 次误报。其余 5 条仍缺完整实站证据，不作为回归判据。

|稳定 ID|历史对象与规则|补证结论与缺口|
|---|---|---|
|github-focus-small|GitHub Docs M F-1 A-4 · focus-ring-clipped|左侧净距 1。离线模拟 `:focus-visible` 时，2 px 内描边（偏移 −2 px）四边完整。仅能判定模拟状态下误报，未验证实站键盘聚焦路径|
|mui-card-wide|MUI D F-2 A-22 · card-padding-vertical-asymmetry|算法误报。加高视口后可见从 y=935 开始的完整卡片。绝对定位的辅助按钮 A-23 占有布局框，但无可见绘制。离线回放时，仅从内距计算中排除该框，上下内距就从 1 / 25 恢复为 25 / 25，告警消失。v0.4.3 已修复，见[卡片内距回归测试](../test/web-card-padding.test.ts)|
|webdev-focus-wide|web.dev D F-1 A-3 · focus-ring-clipped|顶部净距 0，缺聚焦后轮廓|
|table-header-wide|DataTables D F-5 A-2 / A-1 · y-rail-row-misalign|同顶 15，底差 5、中线差 2.5，缺底对齐设计依据|
|table-header-small|DataTables M F-3 A-2 / A-1 · y-rail-row-misalign|同顶 81.17，底差 5、中线差 2.5，缺底对齐设计依据|
|tabler-overlap-small|Tabler M F-2 A-7 / A-5 · element-overlap|外框相交 40×32，缺按钮下方未合成的图表内容。与 F-1 的零缝误报分开判断|

## 核对和维护

下列 SHA-256 前 12 位标识历史证据，供持有归档的复核者核对。链接仅标识页面来源，当前站点可能已变化。测试不读取这些文件。

|页面|D 报告|M 报告|
|---|---|---|
|[AdminLTE](https://adminlte.io/themes/v3/)|60e948e146a8|c945613ae98a|
|[DataTables](https://datatables.net/examples/core/basic_init/zero_configuration.html)|e2fa32fa942e|14d0eb2247cf|
|[Tabler](https://preview.tabler.io/)|e71c8929f498|21cd9f7bea19|
|[GOV.UK](https://www.gov.uk/)|6084246ebbcd|5354128649d5|
|[Start Bootstrap](https://startbootstrap.github.io/startbootstrap-shop-homepage/)|—|DOM be896e15be7f，原子 db98472cd577|
|[GitHub Docs](https://docs.github.com/en)|—|ff4162d55304|
|[MUI](https://mui.com/material-ui/react-menu/)|e011724c87d3|—|
|[web.dev](https://web.dev/)|f569067423e4|—|

新增样本时保留原 ID，注明来源、历史对象、判据和容差。先用独立取色或几何证据确定预期，再构造最小输入。变更真值需同时更新证据和测试，避免直接用当前引擎输出刷新预期。验证时可将测试的公开入口替换为旧构建作对照。`0fc965a` 保留 7 个真阳性，但分页、两端搜索、商店和合成位移共 5 项应失败。
