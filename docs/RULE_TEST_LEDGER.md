# `ui-caliper` 110 检测单元五证覆盖台账（Rule & Capability Test Ledger）

本台账是 `ui-caliper` 全量 **110 个检测单元**（**50 条 L0 规则 + 12 条 L1 平台指南 + 14 个 L2 规格与 Token 子域 + 20 个 L3 设计建议与跨视图共识 + 9 条 `--root-cause` CSS 根因归因 + 5 个动态探针与跨态/回归 Diff**）的唯一测试覆盖与演进责任真源。五证定义、四元组标准与双向变异门禁规范见 [`docs/TESTING_ARCHITECTURE.md`](./TESTING_ARCHITECTURE.md)。

> [!NOTE]
> **台账判读与路径约定**：
> - **基线快照**：表中「现网五证与跨端状态」列记录 `v0.10.1`（提交 `4d867d8`，即 Wave 1 合入前）的代码级实测真值，禁止未经树外双向变异反证擅自将 `❌` / `◐` 改为 `✅`。
> - **状态符号**：`✅` 已具备强契约覆盖；`◐` 仅部分覆盖（如缺精确 `{subject, anchor, delta}`、缺单侧刀锋、仅纯色假像素或仅单端覆盖）；`❌` 现网为 `0`（完全缺失）；`N/A` 该维度按架构设计不适用该平台/单元。
> - **原生三端列格式**：`And / iOS / Mac` 表示经真实原生树解析器（`src/adapters/android/parse.ts`、`src/adapters/ios/{json,xml}.ts`、`src/adapters/macos/mapper/snapshot.ts`）覆盖状态；仅手造内存 `VisualAtom` 不计为原生协议覆盖。
> - **路径前缀**：不带 `planned:` 的路径均为 `v0.10.1` 真实存在路径；带 `planned:` 的路径为对应波次的目标交付路径。

---

## 0. 全局盘点汇总与三波次（Wave 1 / 2 / 3）责任总览

| 检测单元分族 | 单元总数 | 权威目录/类型真源 | `v0.10.1` 完全零单测数 | `v0.10.1` Web `RealChr=0` 数 | `v0.10.1` `macos` 适用但 `0` 单测数 | Wave 1 主责赛道（纯 Node 四元组 + 原生三端 + 真 Bug 止血） | Wave 2 主责赛道（真实 Chromium 池化 E2E + 四态真实语料 + AST 门禁） | Wave 3 收口目标 |
| :--- | ---: | :--- | ---: | ---: | ---: | :--- | :--- | :--- |
| **1. L0 稀疏导轨与同行尺寸** | **6** | `src/core/rule-catalog.ts` | **2** (`#004,#005`) | 2 (`#004,#005`) | 4 | `W1-3`（补齐 6 条四元组与四端解析） | `W2-1`（卡片顶底漂移等 Chromium E2E）+ `W2-3`（四态回放） | 全仓双向变异 `>=92%` + 240 视图自然留出 |
| **2. L0 间距、卡片、碰撞与移动** | **18** | `src/core/rule-catalog.ts` | 0 | **4** (`#013,#018,#019,#021`) | 13 | `W1-1`（修 macOS 叠层碰撞 FP）+ `W1-3`（18 条四元组与原生三端） | `W2-1`（清零 4 条 `RealChr=0`）+ `W2-3`（日历/表单/遮罩四态） | 同上 |
| **3. L0 像素墨迹光学与对比度** | **10** | `src/core/rule-catalog.ts` | 0 | **2** (`#028,#029`) | 9 | `W1-1`（修 macOS 无名图文钮弱墨迹）+ `W1-2`（8×8 SSAA）+ `W1-4`（10 条四元组） | `W2-1`（清零 `RealChr=0` + 内联微字库真实光栅微切片矩阵）+ `W2-3` | 跨 OS 参考帧持续刷新 + 双向变异 `>=92%` |
| **4. L0 Web DOM 布局与媒体** | **5** | `src/core/rule-catalog.ts` | 0 | 0（但 `#035` 仅 2 块） | N/A | `W1-5`（置换/截断/契约不变量） | `W2-1`（`planned:test/matrix/l0-dom-layers/` 完整四元组与多语种/多级表头 Chromium 矩阵）+ `W2-3` | 千站分布漂移监测 + 双向变异 `>=90%` |
| **5. L0 多图层贴靠与越界** | **3** | `src/core/rule-catalog.ts` | 0 | 0（`#042` 仅 1 块） | 3 | `W1-5`（层间契约） | `W2-1`（Flip 自动翻转良性态、四端浮层与 Chromium 多层矩阵）+ `W2-3` | 全量多步浮层序列 Shrink + 双向变异 `>=90%` |
| **6. L0 排版一致性与同列控件高** | **4** | `src/core/rule-catalog.ts` | 0 | 0 | 4 | `W1-1`（修 `\|` 碰撞、同坐标乱序、getter）+ `W1-4`（4 条四元组与原生三端） | `W2-1` / `W2-3`（复杂卡片主副文案与真实站点四态注入） | 双向变异 `>=92%` |
| **7. L0 `--extended-checks` 扩展** | **4** | `src/core/rule-catalog.ts` | 0 | 0 | N/A | `W1-5`（Wire/截断预算性质） | `W2-1`（渐变淡出罩/欧式货币/Sparkline/双向 Sticky 列 Chromium 四元组） | 双向变异 `>=90%` |
| **8. L1 平台参考指南** | **12** | `src/core/guideline-catalog.ts` | 0 | **2** (`#056,#061`) | 0（单测极薄） | `W1-4`（12 条全满配四元组 + T2 物理边抑制 + RTL 镜像） | `W2-1`（清零 `#056,#061` `RealChr=0` 及 24px 间距圆真实射线边界） | 双向变异 `>=90%` |
| **9. L2 `LayoutSpec` v2 与 DTCG** | **14** | `src/core/types/l2/{spec,tokens}.ts` | 0 | **6** (`#066,#069..#071,#073,#074`) | 9（缺原生链路） | `W1-5`（`passedProofs` 截断禁发与四层隔离契约） | `W2-2`（14 子域完整四元组 + 清零 6 个 `RealChr=0` + 全 `fact` 防越权矩阵） | 双向变异 `>=90%` |
| **10. L3 设计建议与跨视图共识** | **20** | `src/core/advisories/catalog.ts` | 0 | **12**（6 `S*` + 6 `craft`） | 4（新解锁端薄） | `W1-5`（BH 跨视图乱序不变性与四层绝对零污染锁） | `W2-2`（20 单元完整四元组 + `HN-16` 编辑风对抗 + 清零 12 个 `RealChr=0`） | 240 视图设计取舍校准 + 双向变异 `>=88%` |
| **11. `--root-cause` CSS 归因** | **9** | `src/core/attribution/catalog.ts` | 0 | **6** (`#097,#100..#104`) | N/A | — | `W2-1`（清零 6 条 `RealChr=0` + `order: 0..8` 并发决胜 + ID 零改写 Chromium 矩阵） | 双向变异 `>=90%` |
| **12. 动态探针与跨态/回归 Diff** | **5** | `src/core/dynamic/compare.ts`, `src/report/diff-core.ts` | 0 | **1** (`cross-state-diff`) | 0（`#109,#110` 离线跨态为 `◐`） | `W1-1`（修 Diff 跨组碰撞与稀疏 `rolesCovered`）+ `W1-5`（跨卡防串配与安全早拒契约） | `W2-2`（5 单元四元组 + `A->B->A'` Chromium 探针与 `cross-state-diff` 真页闭环）+ `W2-3` | 10,000 种子状态机收缩 + 双向变异 `>=92%` |
| **合计** | **110** | — | **2** | **35** | **46** | **`W1-1 ~ W1-6` 六轨并行** | **`W2-1 ~ W2-4` 四轨互斥 + 独立 QA** | **`W3` 全量 5× 闭环** |

---

## 1. L0 缺陷规则五证台账（`001` – `050`，共 50 条）

### 1.1 稀疏导轨与同行尺寸对齐（`001` – `006`，6 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `001` | `x-rail-left-drift` | `src/core/rails/x.ts` | Web/iOS/And/Mac | `test/rails.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ◐ (`HN-08`薄) | ✅ / ✅ / ❌ | ✅ (5) | ◐ | ❌ | **W1**: `W1-3` 补 macOS 解析与 `HN-08` 右锁齐长短钮矩阵 → **W2**: `W2-3` 注入回放 → **W3**: `W3` 全仓变异 |
| `002` | `x-rail-right-drift` | `src/core/rails/x.ts` | Web/iOS/And/Mac | `test/rails.test.ts`, `test/android-control-states.test.ts` | ✅ | ◐ | ◐ | ✅ / ✅ / ❌ | ◐ (1) | ◐ | ❌ | **W1**: `W1-3` 补 macOS、刀锋与居中胶囊豁免 → **W2**: `W2-1`/`W2-3` 扩 Chromium 与回放 → **W3**: `W3` 变异 |
| `003` | `y-rail-row-misalign` | `src/core/rails/y.ts` | Web/iOS/And/Mac | `test/rails.test.ts`, `test/macos-evaluation.test.ts` | ✅ | ✅ | ◐ | ✅ / ✅ / ◐ | ✅ (3) | ◐ | ❌ | **W1**: `W1-3` 补 `YB-*` vs `YM-*` 独立归属与表头混排 HN → **W2**: `W2-3` 四态回放 → **W3**: `W3` 变异 |
| `004` | `y-rail-card-top-drift` | `src/core/rails/y.ts` | Web/iOS/And/Mac | `0`（仅 `test/fixtures/public-api.json` 目录名） | ❌ | ❌ | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ❌ | ❌ | **W1**: `W1-3` **清零盲区**（`1.99/2/16/16.01` 刀锋、`HN-07`、四端解析）→ **W2**: `W2-1` Chromium E2E → **W3**: `W3` 变异 |
| `005` | `y-rail-card-bottom-drift` | `src/core/rails/y.ts` | Web/iOS/And/Mac | `0`（仅 `test/fixtures/public-api.json` 目录名） | ❌ | ❌ | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ❌ | ❌ | **W1**: `W1-3` **清零盲区**（`14/14.01` 刀锋、双边同移报两条、`HN-07` 瀑布流 0 FP、四端）→ **W2**: `W2-1` Chromium E2E → **W3**: `W3` 变异 |
| `006` | `row-height-inconsistent` | `src/core/rails/y.ts`, `src/core/rails/row-conflicts.ts` | Web/iOS/And/Mac | `test/rails.test.ts`, `test/v0101-native-fp-regressions.test.ts` | ✅ | ◐ | ✅ (`HN-01`) | ◐ / ◐ / ✅ | ✅ (4) | ◐ | ❌ | **W1**: `W1-3` 补分段/胶囊同类隔离、紧凑步进器与四端刀锋 → **W2**: `W2-3` 日历/工具栏四态 → **W3**: `W3` 变异 |

### 1.2 间距、区块呼吸、内边距、碰撞、网格与移动端规则（`007` – `024`，18 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `007` | `sibling-gap-inconsistent` | `src/core/rules/spacing/gaps.ts` | Web/iOS/And/Mac | `test/spacing-and-mobile-rules.test.ts`, `test/browser.integration.test.ts` | ✅ | ✅ | ◐ | ✅ / ✅ / ❌ | ✅ (6) | ◐ | ❌ | **W1**: `W1-3` 补 macOS `AXSplitter`/可见分隔线切断与 `gap===0` 保留 → **W2**: `W2-3` 四态回放 → **W3**: `W3` 变异 |
| `008` | `block-gap-collapsed` | `src/core/rules/spacing/blocks.ts` | Web/iOS/And/Mac | `test/spacing-and-mobile-rules.test.ts`, `test/cross-platform-evaluation.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ (仅Eval) | ✅ (3) | ◐ | ❌ | **W1**: `W1-3` 补原生三端真实解析与互补圆角零缝卡豁免对 → **W2**: `W2-3` 卡片流四态 → **W3**: `W3` 变异 |
| `009` | `heading-proximity-violation` | `src/core/rules/spacing/heading.ts` | Web/iOS/And/Mac | `test/layout-integrity-rules.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-3` 补原生三端 0 覆盖空白与 `visualBelowGapPx` 刀锋 → **W2**: `W2-1`/`W2-3` 真实像素间距核实 → **W3**: `W3` 变异 |
| `010` | `card-padding-asymmetry` | `src/core/rules/spacing/card-padding.ts` | Web/iOS/And/Mac | `test/web-card-padding.test.ts`, `test/spacing-and-mobile-rules.test.ts` | ✅ | ◐ | ✅ (`HN-04`) | ❌ / ❌ / ❌ (仅Eval) | ✅ (6) | ◐ | ❌ | **W1**: `W1-3` 补原生三端解析与 `isCornerDismissButton` 内交边界 `0.15/0.85` → **W2**: `W2-3` 卡片四态 → **W3**: `W3` 变异 |
| `011` | `card-padding-vertical-asymmetry` | `src/core/rules/spacing/card-padding.ts` | Web/iOS/And/Mac | `test/web-card-padding.test.ts`, `test/layout-integrity-rules.test.ts` | ✅ | ◐ | ✅ (`HN-04`) | ❌ / ❌ / ❌ | ✅ (6) | ◐ | ❌ | **W1**: `W1-3` 补原生三端解析与单向滚动/角标豁免刀锋 → **W2**: `W2-3` 卡片四态 → **W3**: `W3` 变异 |
| `012` | `card-padding-inconsistent` | `src/core/rules/spacing/card-peers.ts`, `src/core/rules/spacing/card-owner.ts` | Web/iOS/And/Mac | `test/layout-integrity-rules.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ✅ (`HN-12`) | ❌ / ❌ / ❌ | ✅ (3) | ◐ | ❌ | **W1**: `W1-3` 补原生三端深度/侧栏/浮层/纯标签卡分层隔离 → **W2**: `W2-3` 工作台四态 → **W3**: `W3` 变异 |
| `013` | `viewport-margin-asymmetry` | `src/core/rules/spacing/viewport.ts` | Web/iOS/And/Mac | `test/spacing-and-mobile-rules.test.ts`, `test/native-state-matrix.test.ts` | ✅ | ◐ | ◐ | ✅ / ◐ / ❌ | ❌ (0) | ◐ | ❌ | **W1**: `W1-3` 补 macOS 解析与刀锋 → **W2**: `W2-1` **清零 `RealChr=0`**（含滚动条/侧栏扣除真实 DOM）→ **W3**: `W3` 变异 |
| `014` | `viewport-edge-flush` | `src/core/rules/spacing/viewport.ts` | Web/iOS/And/Mac | `test/layout-integrity-rules.test.ts`, `test/crops-cli-mcp.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-3` 补原生三端、全出血媒体豁免与页面横溢优先级边界 → **W2**: `W2-3` 四态回放 → **W3**: `W3` 变异 |
| `015` | `element-overlap` | `src/core/rules/spacing/collision.ts`, `src/core/rules/spacing/overlap-exact.ts` | Web/iOS/And/Mac | `test/spatial-collision.test.ts`, `test/v0101-native-fp-regressions.test.ts` | ✅ | ✅ | ◐ (漏Mac叠窗) | ✅ / ✅ / ◐ | ✅ (22) | ✅ | ❌ | **W1**: `W1-1` **修 macOS `AXSheet`/`AXPopover` 跨层误报** + `W1-3` OBB/SAT 旋转与复合输入框矩阵 → **W2**: `W2-3` 遮罩四态 → **W3**: `W3` 变异 |
| `016` | `element-crowded` | `src/core/rules/spacing/collision.ts`, `src/core/rules/coverage/glued-buttons.ts` | Web/iOS/And/Mac | `test/spacing-and-mobile-rules.test.ts`, `test/v0101-r1-blind-review-regressions.test.ts` | ✅ | ✅ | ◐ | ✅ / ✅ / ❌ | ✅ (9) | ◐ | ❌ | **W1**: `W1-3` 补 macOS 紧凑工具栏、`HN-01` 7×6 日历与 `HN-03` 双 V 粘连按钮矩阵 → **W2**: `W2-1`/`W2-3` Chromium 双 V 与四态 → **W3**: `W3` 变异 |
| `017` | `content-clipped-or-overflow` | `src/core/rules/spacing/collision.ts`, `src/core/optical/single.ts` | Web/iOS/And/Mac | `test/browser.integration.test.ts`, `test/macos-adapter.test.ts` | ✅ | ✅ | ✅ | ◐ / ◐ / ✅ | ✅ (13) | ✅ | ❌ | **W1**: `W1-3` 补移动双端嵌套裁剪与水平光学不对称互斥锁 → **W2**: `W2-3` 裁切注入四态 → **W3**: `W3` 变异 |
| `018` | `grid-column-width-drift` | `src/core/rules/spacing/grid-columns.ts` | Web/iOS/And/Mac | `test/layout-integrity-rules.test.ts`, `test/v092-pr1-core-p2.test.ts` | ◐ | ❌ | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ❌ | ❌ | **W1**: `W1-3` 补四元组刀锋、Bento 跨列豁免与原生三端 → **W2**: `W2-1` **清零 `RealChr=0`**（真实 CSS Grid/Subgrid）→ **W3**: `W3` 变异 |
| `019` | `container-center-drift` | `src/core/rules/spacing/center.ts` | Web/iOS/And/Mac | `test/step-p1-center-drift-bounds.test.ts`, `test/layout-integrity-rules.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ❌ (0) | ◐ | ❌ | **W1**: `W1-3` 补原生三端与非对称主侧栏豁免 → **W2**: `W2-1` **清零 `RealChr=0`**（真实 `margin:0 auto` + 经典滚动条槽）→ **W3**: `W3` 变异 |
| `020` | `form-label-control-misalign` | `src/core/rules/spacing/forms.ts` | Web/iOS/And/Mac | `test/layout-integrity-rules.test.ts`, `test/v0100-pr2-form-id.integration.test.ts` | ✅ | ◐ | ◐ | ◐ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-3` 补 iOS/macOS 水平表单配对、有界双向匹配与多行文本域顶对齐豁免 → **W2**: `W2-3` 表单四态 → **W3**: `W3` 变异 |
| `021` | `responsive-stretch-overflow` | `src/core/rules/spacing/stretch.ts` | Web/Mac | `test/astra-a1-core-correctness-perf.test.ts`, `test/macos-adapter.test.ts` | ◐ | ❌ | ◐ | N/A / N/A / ✅ | ❌ (0) | ◐ | ❌ | **W1**: `W1-3` 补 Web/macOS 刀锋与移动平台 `not-applicable` 锁 → **W2**: `W2-1` **清零 `RealChr=0`**（宽屏 Flex/Grid 拉伸真 DOM）→ **W3**: `W3` 变异 |
| `022` | `safe-area-violation` | `src/core/rules/spacing/mobile.ts`, `src/core/evidence/safe-area.ts` | iOS/And | `test/native-bounds-evidence.test.ts`, `test/android-control-states.test.ts` | ✅ | ✅ | ✅ (`inNavContainer`) | ✅ / ✅ / N/A | N/A | ✅ | ❌ | **W1**: `W1-3` 补 `edgeSources` 混合证据、`heuristic-default` 仅上下边与导航子树豁免全表 → **W2**: `W2-3` 移动四态 → **W3**: `W3` 变异 |
| `023` | `touch-target-too-small` | `src/core/rules/spacing/mobile.ts`, `src/core/evidence/bounds.ts` | iOS/And | `test/native-bounds-evidence.test.ts`, `test/ios-control-states.test.ts` | ✅ | ✅ | ✅ (`HN-15`) | ✅ / ✅ / N/A | N/A | ✅ | ❌ | **W1**: `W1-3` 补 `44pt`/`48dp` 刀锋、`hitRect` 优先与仅实测写 `measuredPx` 铁律 → **W2**: `W2-3` 移动四态 → **W3**: `W3` 变异 |
| `024` | `spacing-off-grid` | `src/core/rules/spacing/off-grid.ts` | Web/iOS/And/Mac | `test/spacing-and-mobile-rules.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-3` 补默认关闭锁、原生三端 `4dp/8pt` 量化容差耦合与跨行共享网格预算 → **W2**: `W2-3` 回放 → **W3**: `W3` 变异 |

### 1.3 像素墨迹光学居中、实测对比度与表面可见性（`025` – `034`，10 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `025` | `pill-text-vertical-asymmetry` | `src/core/optical/single.ts`, `src/core/optical/text-band.ts` | Web/iOS/And/Mac | `test/web-control-optics.test.ts`, `test/real-site-regression.test.ts` | ✅ | ◐ | ✅ (`HN-09`) | ✅ / ✅ / ❌ | ✅ (6) | ◐ | ❌ | **W1**: `W1-4` 补 8×8 SSAA 下伸 `gjpqy`、短数字胶囊 `max(常规,1.5)`、幽灵钮豁免与 macOS → **W2**: `W2-1` 微字库真光栅切片 → **W3**: `W3` 变异 |
| `026` | `pill-group-text-padding-drift` | `src/core/optical/peers.ts` | Web/iOS/And/Mac | `test/web-peer-precision.test.ts`, `test/real-site-regression.test.ts` | ✅ | ◐ | ◐ | ◐ / ◐ / ❌ | ✅ (3) | ◐ | ❌ | **W1**: `W1-4` 补同行宽比 `<=3`/高差 `<=4` 资格边界、与单胶囊去重优先级及 macOS → **W2**: `W2-1` 真光栅对拍 → **W3**: `W3` 变异 |
| `027` | `pill-text-horizontal-asymmetry` | `src/core/optical/single.ts`, `src/core/optical/measure-pill.ts` | Web/iOS/And/Mac | `test/web-control-optics.test.ts`, `test/android-control-states.test.ts` | ✅ | ✅ | ◐ (缺Mac箭头钮) | ✅ / ✅ / ❌ | ✅ (10) | ◐ | ❌ | **W1**: `W1-4` 补 macOS `AXPopUpButton` 右侧原生箭头豁免、圆角 SDF 露白剔除、与裁切互斥 → **W2**: `W2-1` CoreText 切片 → **W3**: `W3` 变异 |
| `028` | `icon-text-misalign` | `src/core/optical/single.ts`, `src/core/optical/v2/icon-centroid.ts` | Web/iOS/And/Mac | `test/icon-text-optics.test.ts`, `test/mobile-and-optical.test.ts` | ◐ | ❌ | ◐ | ◐ / ◐ / ❌ | ❌ (0) | ◐ | ❌ | **W1**: `W1-4` 补偏心矢量图标 `▶` 2D 质心、抗锯齿刀锋与 macOS → **W2**: `W2-1` **清零 `RealChr=0`**（SVG+WebFont 真渲染）→ **W3**: `W3` 变异 |
| `029` | `icon-text-gap-drift` | `src/core/optical/peers.ts` | Web/iOS/And/Mac | `test/icon-text-optics.test.ts`, `test/mobile-and-optical.test.ts` | ◐ | ❌ | ◐ | ◐ / ❌ / ❌ | ❌ (0) | ◐ | ❌ | **W1**: `W1-4` 补 iOS/macOS 原生映射、同组图文间距离群刀锋 → **W2**: `W2-1` **清零 `RealChr=0`**（同排 SVG 菜单项真渲染）→ **W3**: `W3` 变异 |
| `030` | `icon-text-contact` | `src/core/optical/icon-contact.ts` | Web/iOS/And/Mac | `test/icon-ink-contact.test.ts`, `test/icon-contact-report.test.ts` | ◐ | ❌ | ◐ | ❌ / ❌ / ❌ | ◐ (1) | ◐ | ❌ | **W1**: `W1-4` 补原生三端 0 覆盖空白及抗锯齿灰阶紧挨 `1px` vs 真粘连刀锋 → **W2**: `W2-1` Chromium 图标字粘连对拍 → **W3**: `W3` 变异 |
| `031` | `field-text-optical-drift` | `src/core/optical/single.ts` | Web/iOS/And/Mac | `test/web-control-optics.test.ts`, `test/mobile-and-optical.test.ts` | ✅ | ◐ | ✅ (`HN-02`) | ◐ / ❌ / ❌ | ✅ (4) | ◐ | ❌ | **W1**: `W1-4` 补 iOS/macOS 描边输入框、无边框上溯 3 层复合壳与占位符边界 → **W2**: `W2-1` 四端输入框微切片 → **W3**: `W3` 变异 |
| `032` | `field-group-text-inset-drift` | `src/core/optical/peers.ts` | Web/iOS/And/Mac | `test/browser.integration.test.ts`, `test/mobile-and-optical.test.ts` | ✅ | ◐ | ◐ | ◐ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-4` 补 iOS/macOS 及带前导搜索图标与无图标输入框同组隔离 HN → **W2**: `W2-1`/`W2-3` 表单四态 → **W3**: `W3` 变异 |
| `033` | `low-contrast-text` | `src/core/optical/contrast-wcag.ts`, `src/core/optical/v2/{apca,halo,run}.ts` | Web/iOS/And/Mac | `test/web-pseudo-scrim.test.ts`, `test/track2/node/optical-v2.test.ts` | ✅ | ◐ | ◐ (漏Mac无名钮) | ✅ / ✅ / ◐ | ✅ (43) | ✅ | ❌ | **W1**: `W1-1` **修 macOS 无名图文钮弱墨迹漏测** + `W1-4` 锁 `4.494 vs 4.502` 未舍入、`<2/3` 分箱禁写 pass ID、封闭字怀 Halo → **W2**: `W2-1`/`W2-3` 真切片与四态 → **W3**: `W3` 变异 |
| `034` | `surface-boundary-invisible` | `src/core/optical/card-surface.ts` | Web/iOS/And/Mac | `test/capture-evidence.test.ts`, `test/browser.integration.test.ts` | ◐ | ◐ | ◐ (`HN-14`薄) | ❌ / ❌ / ❌ | ◐ (1) | ◐ | ❌ | **W1**: `W1-4` 补原生三端与柔和阴影无描边现代白卡 `0 FP` vs 融底真盲卡 → **W2**: `W2-1` Chromium 真实 `box-shadow` 光栅对拍 → **W3**: `W3` 变异 |

### 1.4 Web DOM 布局完整性与媒体规则（`035` – `039`，5 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `035` | `control-unexpected-wrap` | `src/core/rules/dom/wrap.ts` | Web | `test/astra-a1-core-correctness-perf.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ◐ | N/A | ◐ (2) | ◐ | ❌ | **W1**: `W1-5` 置换与截断性质 → **W2**: `W2-1` 补真实 Chromium CJK/德文长词/有意多行操作卡 vs 按钮挤压意外折行四元组 → **W3**: `W3` 变异 |
| `036` | `horizontal-page-overflow` | `src/core/rules/dom/overflow.ts`, `src/core/rules/dom/page.ts` | Web | `test/real-site-regression.test.ts`, `test/browser.integration.test.ts` | ✅ | ✅ | ◐ | N/A | ✅ (3) | ✅ (`finding-collector`) | ❌ | **W1**: `W1-5` 阶段截断高优保留不变量 → **W2**: `W2-1` 补 `100vw` 经典滚动条、`overflow-x: clip` 与合法局部横滚轮播 HN 矩阵 → **W3**: `W3` 变异 |
| `037` | `table-header-cell-misalign` | `src/core/rules/dom/table.ts` | Web | `test/astra-a1-core-correctness-perf.test.ts`, `test/browser.integration.test.ts` | ✅ | ◐ | ◐ (`HN-06`薄) | N/A | ✅ (3) | ◐ | ❌ | **W1**: `W1-5` 高优保留与乱序性质 → **W2**: `W2-1` 补 `colspan/rowspan` 多级表头、Sticky 拆分表头与无框排序钮 Chromium 四元组 → **W3**: `W3` 变异 |
| `038` | `image-aspect-distortion` | `src/core/rules/dom/media.ts` | Web | `test/browser.integration.test.ts`, `test/finding-evidence.test.ts` | ✅ | ✅ | ◐ | N/A | ✅ (4) | ◐ | ❌ | **W2**: `W2-1` 补响应式 `<picture>`、`object-fit: cover/contain`、无固有尺寸内联 Data SVG 豁免与 `--root-cause` 联动四元组 → **W3**: `W3` 变异 |
| `039` | `focus-ring-clipped` | `src/core/rules/dom/focus.ts` | Web | `test/browser.integration.test.ts`, `test/track2/integration/dynamic-probes.test.ts` | ✅ | ◐ | ◐ (`HN-02`) | N/A | ✅ (3) | ◐ (`static-focus`) | ❌ | **W2**: `W2-1` 补内描边 `outline-offset: -2px`、复合输入外壳委托 `:focus-within` 0 FP 与外扩 `box-shadow` 祖先硬裁切四元组 → **W3**: `W3` 变异 |

### 1.5 多图层贴靠与视口越界规则（`040` – `042`，3 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `040` | `popover-anchor-misalign` | `src/core/layer-rules.ts` | Web/iOS/And/Mac | `test/layers.test.ts`, `test/web-layer-discovery.test.ts` | ✅ | ◐ | ◐ (`HN-11`) | ✅ / ✅ / ❌ | ✅ (5) | ◐ | ❌ | **W2**: `W2-1` 补贴靠右对齐/居中对齐、视口边缘碰撞 Flip/Shift 良性偏移 0 FP、只作用于贴靠层（排除 `dialog`/`drawer`）与 macOS 层契约 → **W3**: `W3` 变异 |
| `041` | `popover-anchor-gap` | `src/core/layer-rules.ts` | Web/iOS/And/Mac | `test/layers.test.ts`, `test/web-layer-discovery.test.ts` | ✅ | ◐ | ◐ (`HN-11`) | ◐ / ◐ / ❌ | ✅ (4) | ◐ | ❌ | **W2**: `W2-1` 补带三角箭头 `8..12px` 正常偏移豁免、底部空间不足自动 Flip 向上展开负样本与四端层隔离矩阵 → **W3**: `W3` 变异 |
| `042` | `popover-viewport-overflow` | `src/core/layer-rules.ts` | Web/iOS/And/Mac | `test/layers.test.ts`, `test/native-layer-evidence.test.ts` | ✅ | ◐ | ◐ | ✅ / ✅ / ❌ | ◐ (1) | ✅ (`256`掩码上限) | ❌ | **W1**: `W1-5` 锁 `MAX_OPTICAL_OCCLUSIONS` `256/257` 降级保留几何契约 → **W2**: `W2-1` 补真实 Chromium `showModal()`/Popover 越界与恢复矩阵 → **W3**: `W3` 变异 |

### 1.6 排版一致性与同列控件视觉高度规则（`043` – `046`，4 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `043` | `peer-font-size-drift` | `src/core/rules/typography/peer-drift.ts`, `src/core/typography-roles.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.test.ts`, `test/v0100-pr5-calibration.test.ts` | ✅ | ◐ | ◐ (存`\|`碰撞) | ❌ / ✅ / ❌ | ✅ (4) | ◐ | ❌ | **W1**: `W1-1` **根治 `\|` 跨组键碰撞与 getter** + `W1-4` 补全 7 角色参数化、Android/macOS、选中态放大豁免与单位不混算 → **W2**: `W2-3` 四态 → **W3**: `W3` 变异 |
| `044` | `heading-size-inversion` | `src/core/rules/typography/heading-inversion.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.test.ts`, `test/v0100-pr1-review-r4.test.ts` | ✅ | ◐ | ◐ (存乱序/碰撞) | ❌ / ❌ / ❌ | ◐ (2) | ◐ | ❌ | **W1**: `W1-1` **根治 `\|` 碰撞与同坐标输入顺序依赖** + `W1-4` 补原生三端、单行短眉标豁免 vs 缺 `lineCount` 必报 → **W2**: `W2-3` 移卡防假 `resolved` 四态 → **W3**: `W3` 变异 |
| `045` | `text-line-box-cramped` | `src/core/rules/typography/line-box.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.integration.test.ts`, `test/v0100-pr5-calibration.test.ts` | ✅ | ✅ | ✅ | ❌ / ❌ / ❌ | ✅ (8) | ◐ | ❌ | **W1**: `W1-4` 补原生三端行高遥测映射、大展示标题 `<0.90F` vs 正文 `24/22` 必报、圆点徽标 vs 方形 `"OK"` 必报 → **W2**: `W2-3` 多语种四态 → **W3**: `W3` 变异 |
| `046` | `column-control-height-inconsistent` | `src/core/rules/typography/column-height.ts`, `src/core/control-visual-metrics.ts` | Web/iOS/And/Mac | `test/v0100-pr2-native-and-heights.test.ts`, `test/v0100-pr2-form-id.integration.test.ts` | ✅ | ◐ | ✅ | ✅ / ❌ / ❌ | ✅ (4) | ◐ | ❌ | **W1**: `W1-4` 补 iOS/macOS 原生映射、`visualHeight` vs `hitHeight` 分离与日历块/Logo 链接排除矩阵 → **W2**: `W2-3` 表单列四态 → **W3**: `W3` 变异 |

### 1.7 `--extended-checks` Web 扩展规则（`047` – `050`，4 条）

| # | 规则 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `047` | `sibling-text-occluded` | `src/core/rules/coverage/sibling-text-occluded.ts` | Web | `test/track1/node/coverage-rules.test.ts`, `test/step-c2-e2e-chromium.test.ts` | ✅ | ◐ | ◐ (`HN-05`薄) | N/A | ✅ (4) | ✅ (`probeVerdicts`) | ❌ | **W2**: `W2-1` 补底部渐变淡出截断罩（Fade-out Mask）0 FP vs 真兄弟不透明块压字四元组与 witness Diff 消解核验 → **W3**: `W3` 变异 |
| `048` | `empty-chart-canvas` | `src/core/rules/coverage/empty-chart-canvas.ts` | Web | `test/step-c-part1-chromium-regressions.test.ts`, `test/track1/node/coverage-rules.test.ts` | ✅ | ✅ | ✅ (`HN-14`) | N/A | ✅ (9) | ✅ | ❌ | **W2**: `W2-1` 补极细 1px Sparkline、暗色主题极暗网格线 vs 真无数据空白坐标轴 Chromium 刀锋对 → **W3**: `W3` 变异 |
| `049` | `token-mid-break` | `src/core/rules/coverage/token-mid-break.ts` | Web | `test/step-c-part1-chromium-regressions.test.ts`, `test/track1/node/coverage-rules.test.ts` | ✅ | ◐ | ◐ (`HN-09`) | N/A | ✅ (4) | ✅ | ❌ | **W2**: `W2-1` 补欧式货币 `1.234,56 €`、CJK 日期、Semver 词中断行必报 vs 长 SHA256 `break-all` 容器良性豁免矩阵 → **W3**: `W3` 变异 |
| `050` | `sticky-column-mid-clip` | `src/core/rules/coverage/sticky-column-mid-clip.ts` | Web | `test/step-c2-e2e-chromium.test.ts`, `test/track1/node/coverage-rules.test.ts` | ✅ | ◐ | ◐ (`HN-06`) | N/A | ✅ (3) | ✅ | ❌ | **W2**: `W2-1` 补仅 `sticky` 且 `left/right !== auto` 生效锁、双侧固定列 + 边缘投影装饰条 0 FP vs 初始滚动切表头真缺陷 → **W3**: `W3` 变异 |

---

## 2. L1 平台参考指南五证台账（`051` – `062`，共 12 条）

所有 L1 单元由 `src/core/guideline-catalog.ts` 注册，仅输出 `level: 'info', autoFix: false, affectsScore: false, affectsGate: false`，每视图上限 `MAX_GUIDELINE_ITEMS = 20`。

| # | 指南 ID | 实现真源路径 | 适用平台 (`profile`) | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `051` | `compact-body-margin` | `src/core/guidelines.ts` | Android (`material3`) | `test/astra-b2-p1-guidelines-spec.test.ts`, `test/astra-c-p2-industry-guidelines.test.ts` | ✅ | ◐ | ◐ | ✅ / N/A / N/A | N/A | ✅ | ❌ | **W1**: `W1-4` 补 `<600dp` vs `600dp` 刀锋、`16dp` 起止边、RTL 镜像下 T2 单边规格通过精准抑制物理边矩阵 → **W3**: `W3` 变异 |
| `052` | `web-target-size-minimum` | `src/core/target-guidelines.ts`, `src/core/guidelines.ts` | Web (`web-wcag`) | `test/astra-c-p2-industry-guidelines.test.ts`, `test/astra-c-p2-web-targets.test.ts` | ✅ | ✅ | ✅ | N/A | ✅ | ✅ (`2048/2560`预算) | ❌ | **W1**: `W1-4` 补直径 `24px` 间距圆恰好相切豁免 vs `0.2px` 相交必报、正文内联链接排除与模态框 `<6` T0 原子仍可测契约 → **W3**: `W3` 变异 |
| `053` | `android-touch-target-spacing` | `src/core/target-guidelines.ts`, `src/core/guidelines.ts` | Android (`material3`) | `test/astra-c-p2-industry-guidelines.test.ts`, `test/step-p2-spatial-bounds.test.ts` | ✅ | ◐ | ✅ | ✅ / N/A / N/A | N/A | ✅ (`candidates-truncated`) | ❌ | **W1**: `W1-4` 补实测 `hitRect` 正间距 `7.9dp` 提示 vs `8.0dp` 静默、以及 `0dp` 相接/负间距重叠严格排除防跨层重报 → **W3**: `W3` 变异 |
| `054` | `ios-layout-margins` | `src/core/guidelines.ts` | iOS (`ios-hig`) | `test/astra-c-p2-industry-guidelines.test.ts` | ✅ | ❌ | ◐ | N/A / ✅ / N/A | N/A | ✅ (`missing-layout-margins-guide`) | ❌ | **W1**: `W1-4` 补 `analyzerOptions.layoutMargins` 优先于快照、缺指南跳过、T2 单边覆盖与 `viewport-edge-flush` 互斥抑制全表 → **W3**: `W3` 变异 |
| `055` | `macos-pointer-target-size` | `src/core/target-guidelines.ts`, `src/core/guidelines.ts` | macOS (`macos-hig`) | `test/astra-c-p2-industry-guidelines.test.ts`, `test/v0100-pr2-native-and-heights.test.ts` | ✅ | ◐ | ◐ | N/A / N/A / ✅ | N/A | ✅ (`missing-measured-hit-rect`) | ❌ | **W1**: `W1-4` 补 `20×20pt` 最小与 `28×28pt` 建议双阈值、实测/推断/布局回退三态严格区分 → **W2**: `W2-4` `macos-14` CI 验证 → **W3**: `W3` 变异 |
| `056` | `web-minimum-readable-font-size` | `src/core/guidelines.ts` | Web (`web-wcag`) | `test/v0100-pr1-typography.test.ts` | ◐ | ❌ | ◐ | N/A | ❌ (0) | ◐ | ❌ | **W1**: `W1-4` 补 CJK `11.9/12.0px` 与 Latin `10.9/11.0px` 刀锋、角标/代码/脚注豁免 → **W2**: `W2-1` **清零 `RealChr=0`** → **W3**: `W3` 变异 |
| `057` | `prose-line-height-and-measure` | `src/core/guidelines.ts` | Web (`web-wcag`) | `test/v0100-pr1-review-fixes.integration.test.ts`, `test/v0100-pr1-review-r2.integration.test.ts` | ✅ | ◐ | ✅ | N/A | ✅ | ◐ | ❌ | **W1**: `W1-4` 补 Latin `[1.35, 2.2]` 与 CJK/mixed `[1.45, 2.2]` 四端点刀锋、单行段落/表格单元格不触发锁 → **W3**: `W3` 变异 |
| `058` | `ios-hig-typography-minimum` | `src/core/guidelines.ts` | iOS (`ios-hig`) | `test/v0100-pr2-native-and-heights.test.ts` | ◐ | ❌ | ❌ | N/A / ◐ / N/A | N/A | ◐ | ❌ | **W1**: `W1-4` 补 `10.9pt vs 11.0pt` 刀锋、真实 iOS JSON 字号遥测解析、装饰角标豁免与 `typographyTruncated` 跳过 → **W3**: `W3` 变异 |
| `059` | `material3-typography-minimum` | `src/core/guidelines.ts` | Android (`material3`) | `test/v0100-pr2-native-and-heights.test.ts`, `test/astra-c-p2-industry-guidelines.test.ts` | ◐ | ❌ | ◐ | ◐ / N/A / N/A | N/A | ◐ | ❌ | **W1**: `W1-4` 补 `10.9 vs 11.0 dp/sp` 刀锋、Android `fontScale` 换算与装饰文本豁免 → **W3**: `W3` 变异 |
| `060` | `macos-hig-typography-minimum` | `src/core/guidelines.ts` | macOS (`macos-hig`) | `test/v0100-pr2-native-and-heights.test.ts` | ◐ | ❌ | ❌ | N/A / N/A / ◐ | N/A | ◐ | ❌ | **W1**: `W1-4` 补 Latin `9.9/10.0pt` 与 CJK `10.9/11.0pt` 双脚本刀锋及真实 macOS AX 快照解析 → **W3**: `W3` 变异 |
| `061` | `inline-control-visual-height-range` | `src/core/guidelines.ts`, `src/core/control-visual-metrics.ts` | Web/iOS/And/Mac (`auto`) | `test/v0100-pr2-native-and-heights.test.ts`, `test/v0100-pr2-review-fixes.test.ts` | ✅ | ◐ | ✅ (`HN-15`) | ✅ / ✅ / ✅ | ❌ (0) | ◐ | ❌ | **W1**: `W1-4` 补四端平台 `maxCompact` 刀锋、缺字号证据必跳过、44pt 透明热区包 28pt 视觉框 0 FP → **W2**: `W2-1` **清零 `RealChr=0`** → **W3**: `W3` 变异 |
| `062` | `icon-control-accessible-name` | `src/core/target-guidelines.ts`, `src/core/guidelines.ts` | Web/iOS/And/Mac (`auto`) | `test/v0100-pr4-blind-review-regressions.test.ts`, `test/v0100-pr4-browser.integration.test.ts` | ✅ | ✅ | ✅ | ✅ / ✅ / ✅ | ✅ | ✅ (`redacted`/截断) | ❌ | **W1**: `W1-4` 补 W3C AccName 优先级（`aria-label` > `<svg><title>`）、`aria-hidden` 装饰图标排除与脱敏状态跳过全表 → **W3**: `W3` 变异 |

---

## 3. L2 项目规格（`LayoutSpec` v2）、站点约定与 DTCG 编译台账（`063` – `076`，共 14 项）

所有 L2 单元统一由 `parseLayoutSpec`（`src/core/tokens/v2/validate.ts`）校验输入，严禁进入 L0 `LayoutFinding` 或 `gridScore`。

| # | L2 子域 / 能力单元 | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/截断 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `063` | `rules[].pageMargin` | `src/core/guidelines.ts`, `src/core/spec-validation.ts` | Web/iOS/And/Mac | `test/astra-b2-p1-guidelines-spec.test.ts`, `test/track3/node/tokens-v2.test.ts` | ✅ | ✅ | ✅ | ✅ / ✅ / ◐ | ✅ | ✅ (`safeContentPane`缺边) | ❌ | **W2**: `W2-2` 补 macOS、`safeContentPane` 单边未确认安全区跳过、RTL 规则覆盖页面方向及仅通过边抑制 T1 矩阵 → **W3**: `W3` 变异 |
| `064` | `designTokens` (`spacing/borderRadius/fontSize/controlHeight/brandColors`) | `src/core/tokens/v2/evaluate.ts`, `src/core/tokens/v2/nearest.ts` | Web/iOS/And/Mac | `test/track3/node/tokens-v2.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ✅ | ◐ | ◐ / ◐ / ❌ | ✅ | ✅ | ❌ | **W2**: `W2-2` 补 `scheme: light\|dark` 分主题匹配、最近邻等距稳定决胜、四端原生单位校验与 `brandColors` 归一化刀锋 → **W3**: `W3` 变异 |
| `065` | `conventions.drawerActions` | `src/core/tokens/v2/evaluate-conventions.ts` | Web/iOS/And/Mac | `test/track3/node/tokens-v2.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ✅ | ◐ | ❌ | **W2**: `W2-2` 补 `ACTION_BAR_SLOTS` 逻辑起止槽位（`footer-end` RTL 镜像）、主次按钮顺序与 `minGapPx/maxGapPx` 四元组 → **W3**: `W3` 变异 |
| `066` | `conventions.modalActions` | `src/core/tokens/v2/evaluate-conventions.ts` | Web/iOS/And/Mac | `test/track3/node/tokens-v2.test.ts`, `test/track3/node/dogfood-fixes-node.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 `showModal()`/`role="dialog"` 底栏槽位提取与抽屉隔离）+ 原生浮层映射 → **W3**: `W3` 变异 |
| `067` | `conventions.formLabels` | `src/core/tokens/v2/evaluate-conventions.ts` | Web/iOS/And/Mac | `test/track3/node/tokens-v2.test.ts`, `test/track3/integration/dogfood-fixes-chromium.test.ts` | ✅ | ◐ | ✅ | ❌ / ❌ / ❌ | ✅ | ◐ | ❌ | **W2**: `W2-2` 补 `horizontal-start/end` vs `vertical-top`、`colon: required\|forbidden` 全角/半角冒号与无标签筛选行排除矩阵 → **W3**: `W3` 变异 |
| `068` | `conventions.typographyRoles` | `src/core/tokens/v2/evaluate-conventions.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.test.ts`, `test/v0100-pr1-review-r3.integration.test.ts` | ✅ | ✅ | ◐ | ◐ / ◐ / ❌ | ✅ | ✅ | ❌ | **W2**: `W2-2` 补四端全语义角色 `allowedFontSizes`/`allowedFontWeights`/`minLineHeightRatio` 组合刀锋与 `fontSize` proof 产出核验 → **W3**: `W3` 变异 |
| `069` | `conventions.controlHeights` | `src/core/tokens/v2/evaluate-control-heights.ts` | Web/iOS/And/Mac | `test/v0100-pr2-native-and-heights.test.ts`, `test/v0100-pr2-review-fixes.test.ts` | ✅ | ◐ | ✅ (`HN-15`) | ✅ / ✅ / ✅ | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 DOM 按钮/输入框可见框高 vs 透明外扩热区）+ 产 `controlHeight` proof 豁免 L3 闭环 → **W3**: `W3` 变异 |
| `070` | `conventions.siblingSpacing` | `src/core/tokens/v2/evaluate-surface-conventions.ts` | Web/iOS/And/Mac | `test/v0100-pr4-standards-and-glare.test.ts`, `test/v0100-pr4-r2-blind-review.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ❌ (0) | ✅ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`** + 补 `minSeparatorClearance` 分隔线净距、横纵轴切换、原生三端及豁免 L3 `vertical-rhythm-gap-outlier` → **W3**: `W3` 变异 |
| `071` | `conventions.maxTextLines` | `src/core/tokens/v2/evaluate-surface-conventions.ts` | Web/iOS/And/Mac | `test/v0100-pr4-standards-and-glare.test.ts`, `test/v0100-pr4-blind-review-regressions.test.ts` | ✅ | ◐ | ◐ | ❌ / ❌ / ❌ | ❌ (0) | ✅ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 CSS `-webkit-line-clamp` 截断 vs 超行数溢出）+ `maxLines` 整数刀锋与原生行数映射 → **W3**: `W3` 变异 |
| `072` | `conventions.edgeToEdgeSurfaces` | `src/core/tokens/v2/evaluate-surface-conventions.ts` | iOS/And (需确认安全区) | `test/v0100-pr4-standards-and-glare.test.ts` | ◐ | ❌ | ❌ | ◐ / ◐ / N/A | N/A (`safe-area-not-applicable`) | ✅ (`unconfirmed-safe-area`) | ❌ | **W2**: `W2-2` 补移动双端沉浸式顶图/底栏四边 `tolerance` 刀锋、未确认 `heuristic-default` 安全区严禁误报/误发 proof、Web/macOS 诚实跳过 → **W3**: `W3` 变异 |
| `073` | `conventions.darkSurfaceSlots` | `src/core/tokens/v2/evaluate-surface-conventions.ts` | Web/iOS/And/Mac | `test/v0100-pr4-standards-and-glare.test.ts`, `test/v0100-pr4-r2-blind-review.test.ts` | ✅ | ✅ (`0.1049 vs 0.1`) | ◐ (`HN-14`) | ❌ / ❌ / ❌ | ❌ (0) | ✅ (缺截图skip且禁发proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实暗色页槽位截图采样）+ 原生三端 + 通过时产 `darkSurfaceSlot` proof 豁免 L3 `#095` 闭环 → **W3**: `W3` 变异 |
| `074` | `conventions.equalWidthGroups` | `src/core/tokens/v2/evaluate-surface-conventions.ts` | Web/iOS/And/Mac | `test/v0100-pr4-standards-and-glare.test.ts` | ◐ | ❌ | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实双按钮底栏/分段 Tab 等宽组）+ `minGroupSize`、`tolerance` 刀锋与跨容器防误归组 HN → **W3**: `W3` 变异 |
| `075` | `passedProofs` (L2→L3 作用域豁免门控) | `src/core/tokens/v2/proofs.ts`, `src/core/advisories/run.ts` | Web/iOS/And/Mac | `test/track3/node/isolation.test.ts`, `test/v0100-pr4-r2-blind-review.test.ts` | ✅ | ✅ | ✅ | ◐ / ◐ / ◐ | ◐ | ✅ (`ambiguous/truncated`禁发) | ❌ | **W1**: `W1-5` 预算截断零伪造 proof 性质 → **W2**: `W2-2` 补齐全部 11 种 `PassedSpecProof['fact']` 枚举的正向豁免与跨 `viewKey`/`scopeId` 越权拦截矩阵 → **W3**: `W3` 变异 |
| `076` | `dtcg-tokens-import` (`caliper tokens import` DTCG 2025.10) | `src/core/tokens/v2/{dtcg,compile}.ts`, `src/interfaces/tokens/import.ts` | Web/iOS/And/Mac (CLI/SDK) | `test/track3/node/tokens-v2.test.ts`, `test/track3/node/audit-group-c.test.ts` | ✅ | ✅ (32跳上限) | ✅ | N/A | N/A | ✅ (`O_NOFOLLOW`/软链拒绝) | ❌ | **W1**: `W1-5` `safe-fs` 软链/覆写防护契约 → **W2**: `W2-2` 补复合 `$type: "typography"` 单位换算、别名环检测、`realpath(cwd)` 输出逃逸拦截全表 → **W3**: `W3` 变异 |

---

## 4. L3 设计品味建议与跨视图一致性台账（`077` – `096`，共 20 项）

所有 L3 单元均通过 `--advisories` 或 `caliper consistency` 显式开启，严格保持 `autoFix: false, affectsScore: false, affectsGate: false`。`S1..S10` 另受 `applyCoOccurrenceGate`（`src/core/advisories/gate.ts`）共现门控与 `--surface` 场景门控保护。

### 4.1 `ai-slop` 十大信号（`077` – `086`，10 项）

| # | 信号 ID | 实现真源路径 | 适用平台与场景约束 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(`HN-16`) | E4 原生 | E4 RealChr | E5 缺证/豁免 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `077` | `S1` (OKLCH 靛紫垄断+叠渐变) | `src/core/advisories/color.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ◐ (`0.72`/`n>=24`) | ✅ (`brandColor` proof) | N/A | ✅ | ✅ | ❌ | **W2**: `W2-2` 补 `0.71 vs 0.72` 与 `sampleSize 23 vs 24` 双刀锋、T2 `brandColors` 授权紫色品牌站 `excludedBySpec` 0 误伤 → **W3**: `W3` 变异 |
| `078` | `S2` (渐变裁字标题+渐变主按钮) | `src/core/advisories/color.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/v092-pr1-core-p2.test.ts` | ✅ | ◐ | ◐ | N/A | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 `-webkit-background-clip: text` + 渐变 CTA vs 单纯色 CTA 编辑风页 `0 FP`）→ **W3**: `W3` 变异 |
| `079` | `S3` (重复大模糊光斑/霓虹发光) | `src/core/advisories/color.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/v092-pr1-core-p2.test.ts` | ✅ | ◐ (`1 vs 2`处) | ◐ | N/A | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 `filter: blur(80px)` 光球与静态彩色 `box-shadow` vs 正常卡片中性阴影 `0 FP`）→ **W3**: `W3` 变异 |
| `080` | `S4` (`>=3` 层卡套卡套卡) | `src/core/advisories/structure.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/track3/node/audit-group-c.test.ts` | ✅ | ◐ (`2层 vs 3层`) | ◐ | N/A | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实三层有独立边框/底色套娃卡 vs 正常卡片内嵌代码块/输入框外壳 `0 FP`）→ **W3**: `W3` 变异 |
| `081` | `S5` (`>=3` 同构图标特性卡矩阵) | `src/core/advisories/structure.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ◐ (`2张 vs 3张`) | ◐ (`HN-16`) | N/A | ✅ | ◐ | ❌ | **W2**: `W2-2` 补非对称 Bento 特性区、真实产品截图卡片与数据指标卡 `0 FP` 对抗矩阵 → **W3**: `W3` 变异 |
| `082` | `S6` (眉标胶囊+无限脉冲圆点) | `src/core/advisories/structure.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts` | ◐ | ❌ | ❌ | N/A | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（真实 `@keyframes ping` 装饰眉标 vs 运维监控台真实在线状态指示器 `0 FP`）→ **W3**: `W3` 变异 |
| `083` | `S7` (模板化居中首屏五槽 `>=4/5`) | `src/core/advisories/structure.ts` | Web (`app-workspace` 禁用) | `test/track3/node/advisories.test.ts` | ◐ | ❌ (`3/5 vs 4/5`) | ❌ (`HN-16`) | N/A | ❌ (0) | ✅ (`disabledOnAppWorkspace`) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（居中五槽模板落地页 vs 左对齐/分栏编辑风首屏与 `app-workspace` 自动跳过）→ **W3**: `W3` 变异 |
| `084` | `S8` (结构化 UI 控件槽高频 Emoji `>=3`) | `src/core/advisories/typography.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ◐ (`2 vs 3`处) | ◐ | N/A | ✅ | ◐ | ❌ | **W2**: `W2-2` 补用户正文/聊天表情选择器/国旗选择器良性豁免 vs 导航/按钮/卡头硬塞 Emoji 真信号 → **W3**: `W3` 变异 |
| `085` | `S9` (标题正文比 `<2.1x` 或多段长文居中) | `src/core/advisories/typography.ts` | Web (`app-workspace` 禁用) | `test/track3/node/advisories.test.ts`, `test/track3/integration/standards-chromium.test.ts` | ✅ | ◐ (`2.09 vs 2.11`) | ◐ | N/A | ✅ | ✅ (`fontSize` proof/`app-workspace`) | ❌ | **W2**: `W2-2` 补 `2.1x` 比例刀锋、短引语居中豁免 vs 多段长正文居中及 T2 `fontSize` proof 排除矩阵 → **W3**: `W3` 变异 |
| `086` | `S10` (`[10,16]px` 圆角趋同+非同心嵌套圆角) | `src/core/advisories/typography.ts` | Web (`all surfaces`) | `test/track3/node/advisories.test.ts` | ◐ | ❌ (`0.84 vs 0.85`) | ❌ | N/A | ❌ (0) | ✅ (`borderRadius` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（外内圆角相等非同心套娃 vs 遵循 $R_{\text{outer}} = R_{\text{inner}} + \text{padding}$ 同心圆角 `0 FP` + T2 `borderRadius` proof 豁免）→ **W3**: `W3` 变异 |

### 4.2 `craft` 九条工艺建议与离线 `consistency` 共识（`087` – `096`，10 项）

| # | 建议 / 共识 ID | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 缺证/豁免 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `087` | `peer-filter-label-inconsistency` | `src/core/advisories/craft.ts` | Web (`workspace`) | `test/step-c2-e2e-chromium.test.ts`, `test/step-c-part1-chromium-regressions.test.ts` | ✅ | ✅ | ✅ | N/A | ✅ | ✅ (`workspace-facts-truncated`) | ❌ | **W2**: `W2-2` 补全带标签 vs 全占位符无标签 `0 FP`、仅孤立单控件裸露外置标签命中与截断跳过四元组 → **W3**: `W3` 变异 |
| `088` | `kpi-orphan-last-row` | `src/core/advisories/craft.ts` | Web (`workspace`) | `test/step-c2-e2e-chromium.test.ts`, `test/step-c-part1-chromium-regressions.test.ts` | ✅ | ✅ | ✅ | N/A | ✅ | ✅ | ❌ | **W2**: `W2-2` 补 4+1 等宽静态 KPI 孤儿卡必报 vs 动态可增删卡片流/末行跨列宽卡 Bento 布局 `0 FP` → **W3**: `W3` 变异 |
| `089` | `desktop-primary-nav-ellipsis` | `src/core/advisories/craft.ts` | Web (`workspace`) | `test/step-c-part1-chromium-regressions.test.ts`, `test/step-c1-wire-and-catalog.test.ts` | ✅ | ◐ | ✅ | N/A | ✅ | ✅ | ❌ | **W2**: `W2-2` 补宽桌面顶栏一级导航 `text-overflow: ellipsis` 必报 vs 侧栏用户长文件名/面包屑末级截断 `0 FP` → **W3**: `W3` 变异 |
| `090` | `type-scale-sprawl` | `src/core/advisories/craft-typography.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.test.ts` | ◐ | ❌ (`8/10/12`档) | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ◐ (`fontSize` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`** + 补工作台 `8` 档 / 落地页 `10` 档 / 极端 `12` 档、`0.75..1.5u` 冲突对刀锋、四端原生与 T2 `fontSize` proof 豁免 → **W3**: `W3` 变异 |
| `091` | `workspace-heading-body-scale-imbalance` | `src/core/advisories/craft-typography.ts` | Web/iOS/And/Mac (`app-workspace`) | `test/v0100-pr1-typography.test.ts` | ◐ | ❌ (`1.12 / 2.8`) | ❌ | ❌ / ❌ / ❌ | ❌ (0) | ◐ | ❌ | **W2**: `W2-2` **清零 `RealChr=0`** + 补 `<1.12` 与 `>2.8` 双侧刀锋、`marketing-landing` 不误报及四端原生字号遥测 → **W3**: `W3` 变异 |
| `092` | `control-font-proportion-imbalance` | `src/core/advisories/craft-typography.ts`, `src/core/control-visual-metrics.ts` | Web/iOS/And/Mac | `test/v0100-pr1-typography.test.ts`, `test/v0100-pr2-native-and-heights.test.ts` | ✅ | ◐ (`3.0x/3.6x`) | ✅ | ✅ / ✅ / ✅ | ❌ (0) | ✅ (`controlHeight` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`** + 补前导图标比 `[0.65, 2.4]` 刀锋、全宽主 CTA/多行控件豁免、与 `#094` `boxedRowControlIds` 去重锁 → **W3**: `W3` 变异 |
| `093` | `vertical-rhythm-gap-outlier` | `src/core/advisories/craft-layout.ts` | Web/iOS/And/Mac | `test/v0100-pr4-blind-review-regressions.test.ts`, `test/v0100-pr4-r2-blind-review.test.ts` | ✅ | ◐ (`>=5`项/MAD) | ✅ | ❌ / ❌ / ❌ | ❌ (0) | ✅ (`siblingSpacing` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`** + 补与 L0 `sibling-gap-inconsistent` 精确对去重、中间夹标题/分隔线合法分段 `0 FP` 及四端原生 → **W3**: `W3` 变异 |
| `094` | `mobile-list-row-boxed-control-bloat` | `src/core/advisories/craft-layout.ts` | iOS/And (+窄屏移动视图) | `test/v0100-pr4-standards-and-glare.test.ts`, `test/v0100-pr4-blind-review-regressions.test.ts` | ✅ | ◐ (`pitch>60`/`>=3.8x`) | ✅ (`switch/checkbox`排除) | ✅ / ✅ / N/A | ❌ (0) | ✅ (`controlHeight` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（移动仿真设置页）+ 补 `>=3` 连续单行设置行、含副标题双行列表 `0 FP` 与 T2 proof 豁免 → **W3**: `W3` 变异 |
| `095` | `dark-icon-glare-patch` | `src/core/advisories/craft-layout.ts`, `src/core/optical/dark-surface-glare.ts` | Web/iOS/And/Mac | `test/v0100-pr4-standards-and-glare.test.ts` | ◐ | ❌ | ◐ (`HN-14`) | ❌ / ❌ / ❌ | ❌ (0) | ✅ (`darkSurfaceSlot` proof) | ❌ | **W2**: `W2-2` **清零 `RealChr=0`**（暗色画布 JPEG 白底贴纸图标 vs 透明底高亮线性图标/圆角照片 Avatar `0 FP`）+ 四端原生 PNG + T2 proof 豁免 → **W3**: `W3` 变异 |
| `096` | `cross-view-action-bar-inconsistency` (+ 11 维跨界面字号共识 `caliper consistency`) | `src/core/advisories/{consistency,bh-consensus,binomial,consistency-typography}.ts` | Web/iOS/And/Mac (离线多视图) | `test/track3/node/consistency.test.ts`, `test/v0100-pr3-consistency-sweep.test.ts`, `test/v0100-pr3-r2-regressions.test.ts` | ✅ | ✅ (精确对数二项+BH) | ✅ (同模板去重防刷票) | ✅ / ✅ / ✅ | ◐ (1) | ✅ | ❌ | **W1**: `W1-5` 多视图输入随机乱序字节恒等性质 → **W2**: `W2-2` 补 CLI `caliper consistency` 多报告端到端、无关分桶加入后完整 family BH 稳定性与截断视图排除矩阵 → **W3**: `W3` 变异 |

---

## 5. `--root-cause` 确定性 CSS 根因归因台账（`097` – `105`，共 9 条）

9 条归因仅适用于 Web（需 `collectDynamic` 采集作者/计算 CSS 信号），在 L0 Finding ID 分配完成后按 `order: 0..8` 确定性附加（`src/core/attribution/resolve.ts`），**严禁新增、删除、重排或改写任何 L0 Finding**。

| # | 归因 Pattern ID (`order`) | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋/优先级 | E3 反例(HN) | E4 原生 | E4 RealChr | E5 缺信号不臆测 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `097` | `flex-min-width-auto-overflow` (`0`) | `src/core/attribution/patterns.ts`, `src/core/attribution/resolve.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（真实 Flex 子项未设 `min-width: 0` 长内容撑破 vs 已设 `min-width: 0` 另因溢出不误归因 + `order 0` 优先决胜）→ **W3**: `W3` 变异 |
| `098` | `grid-1fr-min-width-auto-overflow` (`1`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts`, `test/v092-pr1-browser-regressions.integration.test.ts` | ✅ | ◐ | ✅ | N/A | ✅ | ✅ | ❌ | **W2**: `W2-1` 补 `grid-template-columns: 240px 1fr` vs `minmax(0, 1fr)` 真实 Chromium 对照与 `order 0 vs 1` 决胜 → **W3**: `W3` 变异 |
| `099` | `flex-shrink-crushing` (`2`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts`, `test/v092-pr1-browser-regressions.integration.test.ts` | ✅ | ◐ | ✅ | N/A | ✅ | ✅ | ❌ | **W2**: `W2-1` 补 `flex-wrap: nowrap` + `flex-shrink: 1` 按钮挤压折行真 DOM vs `flex-shrink: 0` 负对照 → **W3**: `W3` 变异 |
| `100` | `vw100-scrollbar-overflow` (`3`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（强制经典非悬浮滚动条下 `width: 100vw` 引发与滚动条等宽横溢 vs `width: 100%` 0 溢出）→ **W3**: `W3` 变异 |
| `101` | `fixed-height-content-clip` (`4`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（固定 `height` + `overflow: hidden` 垂直切字 vs `min-height` / 有意单行省略号不误归因）→ **W3**: `W3` 变异 |
| `102` | `non-portal-ancestor-overflow-clip` (`5`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（卡片 `overflow: hidden` 截断内部下拉框/外扩焦点环 vs Top-Layer `[popover]`/`showModal()` 0 裁切）→ **W3**: `W3` 变异 |
| `103` | `line-height-padding-vertical-drift` (`6`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（`padding-top: 12px; padding-bottom: 4px` 胶囊偏心真渲染命中归因 vs 对称 padding 不误归因）→ **W3**: `W3` 变异 |
| `104` | `missing-scrollbar-gutter-shift` (`7`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts` | ◐ (纯Node) | ❌ | ◐ | N/A | ❌ (0) | ✅ | ❌ | **W2**: `W2-1` **清零 `RealChr=0`**（弹窗锁滚 `overflow: hidden` 未设 `scrollbar-gutter: stable` 触发地标横跳归因 vs 设 `stable` 0 横跳）→ **W3**: `W3` 变异 |
| `105` | `missing-object-fit` (`8`) | `src/core/attribution/patterns.ts` | Web | `test/track2/node/attribution.test.ts`, `test/track3/integration/pr3-p1-dynamic-cli-provenance.test.ts` | ✅ | ✅ | ✅ | N/A | ✅ | ✅ | ❌ | **W2**: `W2-1` 补 `object-fit: fill` 变形命中 vs `object-fit: cover` 0 告警及双语 `suggestedCssFix` 完整性校验 → **W3**: `W3` 变异 |

---

## 6. 动态探针与跨态 / 回归 Diff 台账（`106` – `110`，共 5 项）

| # | 动态探针 / Diff 单元 | 实现真源路径 | 适用平台 | 现网代表测试路径 | E1 正例 | E2 刀锋 | E3 反例(HN) | E4 原生(And/iOS/Mac) | E4 RealChr | E5 截断/恢复/防伪造 | 双向变异 | 波次责任归属 (W1 → W2 → W3) |
| :-: | :--- | :--- | :---: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `106` | `focus-probe` (`--focus-probe` CDP `:focus-visible` `A->B->A'`) | `src/core/dynamic/focus.ts`, `src/adapters/web/dynamic/focus.ts` | Web (自有 Chromium，与 `--cdp-url` 互斥) | `test/track2/integration/dynamic-probes.test.ts`, `test/track2/node/compare.test.ts` | ✅ | ✅ | ✅ (`outline-offset:-2px`) | N/A | ✅ | ✅ (`<=12`候选/`finally`清理/0 focus事件) | ❌ | **W2**: `W2-2` 补 `12/13` 候选截断证据（禁空数组静默通过）、Shadow DOM 焦点目标与抛错强制恢复矩阵 → **W3**: `W3` 变异 |
| `107` | `responsive-sweep` (`--responsive-sweep` `1440..320` + `@media ±1` + 结构空洞/层级比较) | `src/core/dynamic/{sweep,sweep-diagnostics,grid,heading}.ts`, `src/adapters/web/dynamic/{sweep,sweep-overflow-probe}.ts` | Web (+纯内核四端结构比较) | `test/v0100-pr3-sweep.integration.test.ts`, `test/track2/integration/dynamic-probes.test.ts` | ✅ | ◐ | ◐ (存在空entries可过弱断言) | ◐ (纯内核) | ✅ | ◐ (`folds>1`/`exploreLayers`/`cdpUrl`互斥) | ❌ | **W2**: `W2-2` 收紧 `entries` 非空存在性断言、补 `@media ±1px` 窄区间断裂（`small-range-fracture`）、非单调挤压（`non-monotonic-crush`）、最窄端退化与跨断点字阶倒挂四元组 → **W3**: `W3` 变异 |
| `108` | `overlay-scroll-lock-shift` (`before -> open -> restored` 锁滚地标横跳探针) | `src/core/dynamic/lock-shift.ts`, `src/adapters/web/dynamic/lock-shift.ts` | Web | `test/track2/integration/dynamic-probes.test.ts`, `test/track2/node/compare.test.ts` | ✅ | ◐ | ✅ (`scrollbar-gutter:stable`) | N/A | ✅ | ✅ (`A->B->A'`恢复) | ❌ | **W2**: `W2-2` 补居中容器半宽横跳（`Δx = scrollbarWidth / 2`）刀锋、顶栏 `position: fixed; right: 0` 全宽横跳与关闭未恢复泄漏检测 → **W3**: `W3` 变异 |
| `109` | `theme-switch-probe` (`--theme-switch-probe` 同页浅↔深热切肤 `A->B->A'`) | `src/core/dynamic/theme-regression.ts`, `src/adapters/web/dynamic/theme-switch.ts` | Web (+离线四端快照对 `compareThemeSwitch`) | `test/v0100-pr4-browser.integration.test.ts`, `test/v0100-pr4-dynamic-and-cross-state.test.ts` | ✅ | ◐ | ✅ (有意深色Hero卡) | ◐ (离线快照) | ✅ | ✅ (`--cdp-url`互斥/`A'`回退验证) | ❌ | **W2**: `W2-2` 补仅热切肤残留浅色背景（冷启动深色正常 vs 热切肤 `frozenSurface`）、CSS 变量过渡稳定等待与 `A'` 污染检出矩阵 → **W3**: `W3` 变异 |
| `110` | `cross-state-and-regression-diff` (`compareCrossStateViews` / `anchor-stability` + `diffScanFindings` / MCP `layout_probe_diff`) | `src/core/dynamic/anchor-stability.ts`, `src/report/dynamic/cross-state-diff.ts`, `src/report/{diff-core,diff-helpers}.ts`, `src/interfaces/mcp/diff/handle.ts` | Web/iOS/And/Mac | `test/track2/node/mcp-diff-identity.test.ts`, `test/v0100-pr4-dynamic-and-cross-state.test.ts`, `test/step-c-part2-round3-chromium.test.ts` | ✅ | ◐ | ◐ (存`\|`碰撞/稀疏`rolesCovered`) | ✅ / ✅ / ◐ | ❌ (`cross-state` RealChr=0) | ✅ (无provenance禁`resolved`/基线同inode早拒) | ❌ | **W1**: `W1-1` **根治 `\|` 碰撞与稀疏 `rolesCovered` 伪 `resolved`** + `W1-5` 跨卡/跨表单位置选择器防串配与 `O_NOFOLLOW` 早拒矩阵 → **W2**: `W2-2` **打通 `cross-state-diff` 真实 Chromium 展开/键盘/切肤锚点漂移闭环** → **W3**: `W3` 变异 |

---

## 7. 台账维护与准入铁律

1. **禁止“只增代码不更台账”或“虚标绿勾”**：后续每一波（Wave 1 合入后、Wave 2 合入后、Wave 3 合入后）更新本台账状态时，必须在提交说明或复核报告中附带对应测试文件路径与**树外双向变异杀死记录**。
2. **目录与总数一致性**：若未来版本新增或调整 L0（`src/core/rule-catalog.ts`）、L1（`src/core/guideline-catalog.ts`）、L2（`src/core/types/l2/spec.ts`）、L3（`src/core/advisories/catalog.ts`）、`--root-cause`（`src/core/attribution/catalog.ts`）或动态/Diff 能力，必须同步更新本台账与 `test/fixtures/public-api.json`。
