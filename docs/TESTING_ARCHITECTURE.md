# `ui-caliper` 测试体系架构与防凑数质量治理规范

本文档定义 `ui-caliper` 的六层正交测试架构、五证/四元组可证伪判据、树外双向语义变异反证规程、三口径核算标准、防“水测试”硬红线与三级 CI 预算。相关工程约束见 [`AGENTS.md`](../AGENTS.md) 与 [`docs/ENGINEERING_REFERENCE.md`](./ENGINEERING_REFERENCE.md)，全量 110 个检测单元的实时平台适用与静态提及明细见 [`docs/RULE_TEST_LEDGER.md`](./RULE_TEST_LEDGER.md)。

> [!IMPORTANT]
> **双架构师独立总审战略收口声明（停止 3×–5× 行数扩张）**：
> 基于 Wave 1–4 合流与 Item 687 根因修复后的全仓实证总审（Codex Astra & Carbon 背靠背独立审查强共识），全仓口径 III 已达 `~1.50×`（核心算法模块已达 `~2.0×`），110/110 检测单元均已有自动化测试覆盖。**即日起正式停止以 3×–5× 测试行数倍数为目标的扩写**（继续硬推 3×–5× 需再增 +160K~+370K SLOC 高耦合 Mock/Fake DOM 样板，边际缺陷检出率趋近于零而重构维护税指数上升）。
> 后续质量演进主航道切换为：**① 扩充 0 代码膨胀的 L-D 真实多态语料（独立来源 + 四态反事实注入 + 封存 Holdout）；② 强化公共契约双向 AST 语义变异（L-F）与多随机种子蜕变属性（L-B）；③ 渐进收敛历史波次命名与重复构造器。**

---

## 1. 核心治理原则：以可证伪密度替代行数导向

`ui-caliper` 的架构本质是 **「四端异构 UI 状态提取 → 五层纯函数确定性几何/稀疏导轨/像素墨迹光学内核 → 四层隔离诊断（L0/L1/L2/L3）与跨态可证明 Diff」**。测试演进的唯一业务目标是**压降复杂真实界面误报（FP）并提升跨端与像素光学真实缺陷检出率（Precision / Recall）**：

1. **禁止以裸 LOC 作为验收指标**：行数与倍数仅作为工程容量与维护成本的中性观测趋势，绝不作为“待补行数任务单”；任何测试交付必须指认自己能拦截哪一类既往能逃逸的错误（漏采、错指、阈值漂移、豁免失效、跨组碰撞、截断伪造通过）。
2. **先证被测，再证无误报（Execution-Before-Clean Proof）**：任何“零误报（`0 FP`）”断言之前，必须先断言预期目标已被唯一捕获、平台与逻辑单位匹配、且目标规则/光学探针处于已执行态（`evaluated >= 1`，非空数组、非 `skipped`、非 `truncated`、非 `insufficientEvidence`）。
3. **四层输出绝对隔离**：L1（`src/core/guideline-catalog.ts`）、L2（`src/core/types/l2/spec.ts`）、L3（`src/core/advisories/catalog.ts`）与动态比较（`src/core/dynamic/compare.ts`、`src/report/dynamic/cross-state-diff.ts`）在任何开关组合下均不得改变 L0 `LayoutFinding`、`findingCount`、`gridScore`、红线徽标、裁图或 `--fail-on-finding` 退出码。

---

## 2. 三口径核算、15 模块实时分布与 110 单元静态提及汇总

<!-- BEGIN AUTO-GENERATED METRICS -->
> 本区块由 `node scripts/report-test-metrics.mjs --sync-docs` 确定性自动生成，并由 `test/architecture-ssot.test.ts` 通过 `--check-docs` 强制字节级一致；严禁手工编辑。

### 2.1 全仓三口径剥离实时核算（中性规模与维护成本趋势）

- 生产 TS 分母（`src/**/*.ts`）：**393** 文件 / **112,398** 物理行 / **105,869** 非空 SLOC
- 全栈原生附注：Swift 生产 **3,702** SLOC、Swift 单测 **4,239** SLOC、构建链接脚本 **79** SLOC
- 静态数据资产（`test/fixtures/**/*.{json,xml,png}`）：**177** 文件 / **1940.4 KB**（计入代码口径 SLOC = **0**，严禁折算测试代码量）

| 核算口径 | TS 文件数 | 非空 SLOC | 物理总行 | 测试 : 业务比 (SLOC) | 统计范围说明 |
| :--- | ---: | ---: | ---: | :---: | :--- |
| **口径 I（All Test & Eval TS）** | 504 | 170,888 | 183,002 | **1.614×** | 全部 `test/**/*.ts` + `evaluation/**/*.ts` |
| **口径 II（剔除 Fixtures TS）** | 499 | 170,054 | 182,132 | **1.606×** | 剔除 `test/fixtures/**/*.ts` 与 `_fixtures.ts` |
| **口径 III（纯实质断言与评测口径）** | 447 | 159,660 | 171,130 | **1.508×** | 进一步剔除 `test/kit/**`、`_helpers.ts` 与架构/性能支撑文件 |

### 2.2 15 大实质业务模块实时分布趋势（按口径 III 密度升序，仅作维护成本观测，非补行任务单）

| # | 实质业务模块 | `src` 文件 | `src` SLOC (`占比`) | 口径 I SLOC (倍数) | 口径 II SLOC (倍数) | 口径 III SLOC (`占比`) | 口径 III 倍数 |
| :-: | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| 1 | `adapters/web` | 141 | 38,394 (36.3%) | 40,708 (1.06×) | 40,426 (1.05×) | 39,273 (24.6%) | **1.02×** |
| 2 | `core/optical` | 22 | 7,173 (6.8%) | 12,895 (1.80×) | 12,895 (1.80×) | 10,705 (6.7%) | **1.49×** |
| 3 | `report/diff` | 23 | 4,503 (4.3%) | 7,276 (1.62×) | 7,276 (1.62×) | 7,225 (4.5%) | **1.60×** |
| 4 | `core/advisories` | 17 | 4,957 (4.7%) | 8,065 (1.63×) | 8,065 (1.63×) | 8,065 (5.1%) | **1.63×** |
| 5 | `core/tokens` | 14 | 4,747 (4.5%) | 7,813 (1.65×) | 7,813 (1.65×) | 7,813 (4.9%) | **1.65×** |
| 6 | `core/dynamic` | 13 | 4,260 (4.0%) | 7,146 (1.68×) | 7,146 (1.68×) | 7,146 (4.5%) | **1.68×** |
| 7 | `interfaces/mcp+cli+sdk` | 26 | 5,692 (5.4%) | 9,713 (1.71×) | 9,713 (1.71×) | 9,713 (6.1%) | **1.71×** |
| 8 | `adapters/android` | 8 | 2,492 (2.4%) | 4,429 (1.78×) | 4,429 (1.78×) | 4,334 (2.7%) | **1.74×** |
| 9 | `adapters/ios` | 8 | 2,244 (2.1%) | 4,003 (1.78×) | 4,003 (1.78×) | 3,907 (2.4%) | **1.74×** |
| 10 | `adapters/macos` | 10 | 3,587 (3.4%) | 7,316 (2.04×) | 7,316 (2.04×) | 6,568 (4.1%) | **1.83×** |
| 11 | `core/rails` | 11 | 3,120 (2.9%) | 6,088 (1.95×) | 5,991 (1.92×) | 5,735 (3.6%) | **1.84×** |
| 12 | `adapters/native-shared` | 6 | 2,457 (2.3%) | 4,928 (2.01×) | 4,928 (2.01×) | 4,698 (2.9%) | **1.91×** |
| 13 | `core/rules` | 54 | 12,366 (11.7%) | 27,705 (2.24×) | 27,705 (2.24×) | 24,180 (15.1%) | **1.96×** |
| 14 | `core/spatial+pipeline+evidence` | 37 | 8,849 (8.4%) | 20,625 (2.33×) | 20,170 (2.28×) | 18,120 (11.3%) | **2.05×** |
| 15 | `runtime` | 3 | 1,028 (1.0%) | 2,179 (2.12×) | 2,179 (2.12×) | 2,179 (1.4%) | **2.12×** |

### 2.3 110 检测单元分族静态提及实时汇总（受权威平台适用性过滤，非用例级动态执行证明）

- 口径声明：本表为**文件级静态提及（已剥离注释，并按 `RULE_CATALOG` / `GUIDELINE_CATALOG` 及能力矩阵过滤不适用平台，不适用项标记 `N/A` 且不计入分子/分母）**，不可等同于用例级动态执行证明或双向变异杀死证明。
- 全仓 110 单元汇总：有测试文件静态提及 **110/110** | Web Chromium 适用静态提及 **99/99** | 原生三端解析器适用静态提及 **71/71**（Android **66/66**、iOS **65/65**、macOS **62/62**）

| 单元分族 | 总数 | 测试静态提及 | Web Chromium (`命中/适用`) | Android 解析 (`命中/适用`) | iOS 解析 (`命中/适用`) | macOS 解析 (`命中/适用`) |
| :--- | ---: | ---: | :---: | :---: | :---: | :---: |
| L0-Core | 46 | 46/46 | 44/44 | 40/40 | 40/40 | 39/39 |
| L0-Extended | 4 | 4/4 | 4/4 | N/A | N/A | N/A |
| L1-Guidelines | 12 | 12/12 | 5/5 | 5/5 | 4/4 | 4/4 |
| L2-Specs-Tokens | 14 | 14/14 | 12/12 | 13/13 | 13/13 | 12/12 |
| L3-Advisories | 20 | 20/20 | 20/20 | 7/7 | 7/7 | 6/6 |
| Root-Cause | 9 | 9/9 | 9/9 | N/A | N/A | N/A |
| Dynamic-Diff | 5 | 5/5 | 5/5 | 1/1 | 1/1 | 1/1 |
<!-- END AUTO-GENERATED METRICS -->

### 2.4 15 大实质业务模块风险特征与双向变异门线

总倍数仅是宏观观测，以下 **15 个实质业务模块**（与 `scripts/report-test-metrics.mjs` 中 `SUBSTANTIVE_MODULES` 1:1 严格对齐）各自独立考核五证覆盖与公共契约双向变异杀死率：

| # | 实质业务模块 | 权威生产源码范围 | 核心风险特征 | 双向变异杀死率门线 |
| :-: | :--- | :--- | :--- | :---: |
| 1 | `core/rules` | `src/core/rules/**`, `src/core/{layer-rules,rule-catalog,rule-copy,guidelines,guideline-catalog,target-guidelines,typography-roles,control-visual-metrics}.ts` | STR R-Tree、OBB/SAT、卡片归属分层、排版一致性、DOM/多图层规则、12 条 L1 平台指南 | `>= 92%` |
| 2 | `core/rails` | `src/core/rails/*`, `src/core/regular-grid.ts`, `src/core/types/l0/rail.ts` | 有界聚类直径、卡片顶底对齐、2D 网格豁免、浮点分桶进展性 | `>= 92%` |
| 3 | `core/optical` | `src/core/optical/**`, `src/core/types/{glare,paint}.ts` | 圆角 SDF、壁厚、x-height 质心、未舍入 WCAG、APCA/Halo 封闭字怀、暗色亮块 | `>= 92%` |
| 4 | `core/tokens` | `src/core/tokens/**`, `src/core/spec-validation.ts`, `src/core/types/l2/*` | 10 类站点约定、作用域限定 `passedProofs`、DTCG 2025.10 32 跳无软链编译 | `>= 90%` |
| 5 | `core/advisories` | `src/core/advisories/*`, `src/core/types/l3/*` | `S1..S10` 防误伤编辑风设计、9 条四端 `craft`、分层 BH 精确对数二项检验 | `>= 88%` |
| 6 | `core/dynamic` | `src/core/dynamic/*`, `src/core/attribution/*`, `src/core/types/signals.ts` | `A->B->A'` 焦点/切肤/锁滚恢复、断点扫查、`0..8` 归因决胜且零改写 ID | `>= 90%` |
| 7 | `core/spatial+pipeline+evidence` | 其余 `src/core/**`（`spatial-index`, `geometry`, `pipeline`, `evidence`, `finding-collector`, `png-codec`, `url-sanitize`） | 自有数据描述符零 getter、阶段截断高优保留、覆盖率三态诚实性、PNG 防 zip-bomb | `>= 92%` |
| 8 | `adapters/web` | `src/adapters/web/**` | 10 个链接程序零闭包泄漏、单次只读遍历、Wire 原型/字节预算、只读 CDP 代理 | `>= 90%` |
| 9 | `adapters/ios` | `src/adapters/ios/**` | 真实 iOS JSON/XML 树解析、嵌套浮层拆分、UIKit 布局指南与热区映射 | `>= 92%` |
| 10 | `adapters/android` | `src/adapters/android/**` | 真实 Android XML 解析、`2.625x` 量化、Material 3 紧凑边距与实测热区间距 | `>= 92%` |
| 11 | `adapters/macos` | `src/adapters/macos/**`（配套 `tools/macos-capture/**`） | macOS 14+ 单窗隐私边界、负坐标副屏、叠层 `fixedOverlayGroupId`、AX 脱敏 | `>= 92%` |
| 12 | `adapters/native-shared` | `src/adapters/{mobile,native-bounds-evidence,native-layer-occlusions,native-xml-scanner}.ts` | 有界 XML 扫描、安全区四级来源 `edgeSources`、256 遮挡掩码超限保守降级 | `>= 92%` |
| 13 | `report/diff` | `src/report/**` | v2 provenance 可比性、跨卡/跨表单位置选择器防串配、像素通过证明防伪造 `resolved`、HTML 防 XSS | `>= 92%` |
| 14 | `interfaces/mcp+cli+sdk` | `src/interfaces/**`, `src/index.ts` | CLI/SDK/MCP 等价与配额隔离、1 MiB 背压、公共 API 黄金表面 | `>= 90%` |
| 15 | `runtime` | `src/runtime/**` | `O_NONBLOCK\|O_NOFOLLOW` 路径防护、基线同 inode 覆写早拒、原子落盘 | `>= 90%` |

---

## 3. 六层正交测试金字塔（L-A ~ L-F）

我们将测试体系正交划分为 **6 个职责不重叠、缺陷捕获机制互补的层级**，以纯 Node 亚毫秒级执行为主、辅以池化真实 Chromium 与跨渲染器光栅对拍：

```mermaid
flowchart TD
    LF["L-F 双向语义变异与测试 AST 防自欺门禁<br/>树外松/严双向变异 · 豁免分支杀死率 · 静态拦截弱断言与条件跳过"]
    LE["L-E 接口契约、安全 I/O 与跨态 Diff 状态机矩阵<br/>CLI=SDK=MCP 等价 · O_NOFOLLOW 早拒 · 只读 CDP · Diff 防跨卡串配 · 四层零污染"]
    LD["L-D 离线真实 UI 四态标注回放集<br/>12 高危家族 x 72 独立来源 (48 Dev + 24 Holdout) x A/N/B/A' 四态 · 二部图一对一匹配"]
    LC["L-C 双轨真实像素光学 Ground-Truth 工厂<br/>独立 8x8 SSAA 解析超采样 PNG 合成器 + 内联确定性微字库 Chromium/CoreText 真实微切片"]
    LB["L-B 共享性质与蜕变测试执行器<br/>置换/平移镜像 DPR/零 getter/极端有限数终止/分段单调并集/B±1 截断诚实/复杂度斜率"]
    LA["L-A 对抗式正负对比四元组矩阵<br/>110 检测单元全覆盖: TP-Canonical + θ±ε 刀锋边界 + HN-01..16 良性近邻 + 四端真实解析"]

    LA --> LB --> LC --> LD --> LE --> LF
```

| 层级 | 现存工程目录落位 | 运行载体与单测耗时预算 | 核心拦截的缺陷类别 |
| :--- | :--- | :--- | :--- |
| **L-A** | `test/matrix/**` + `test/kit/{scene-dsl,lookalikes}/**` | 75% 纯 Node (`<1ms`/例) + 25% 共享池 Chromium (`<20ms`/例) | 规则阈值回归、错指邻居、跨端解析漏字段、16 类良性 UI 原型误报 |
| **L-B** | `test/properties/**` | 100% 纯 Node 确定性 PRNG + 子进程看门狗 (`<0.5ms`/次) | 输入顺序依赖、DPR 取整跳变、RTL 符号颠倒、`2**52` 死循环、截断伪造 proof、getter/原型污染 |
| **L-C** | `test/kit/pixel-synth/**` + `test/optics-gt/**` + `test/fixtures/optical-chips/**` | 80% 纯 TS 8×8 SSAA 解析合成 + 20% 真实字体光栅对拍 | 抗锯齿灰阶误判、圆角露白、封闭字怀 `Lc=0` 假阳性、未舍入对比度边界、幽灵按钮与裁切双报 |
| **L-D** | `evaluation/real-corpus/**` + `test/fixtures/real-corpus{,-holdout}/**` | 90% 离线快照 Node 直跑 + 10% 离线自包含 HTML 重提取 | 真实复杂 DOM/原生控件树噪声下的漏采、自然误报、多故障锚点抢占、状态残留 |
| **L-E** | `test/contracts/**` + `test/track2/node/mcp-diff*.test.ts` | 85% Node / `/tmp` 沙箱 / stdio 内存管道 + 15% Loopback CDP | 配置优先级串味、软链/同 inode 基线覆写、跨卡移组假 `resolved`、CDP 写泄漏、跨层计分污染 |
| **L-F** | `scripts/verify-mutations.mjs` + `scripts/check-test-quality.mjs` | TypeScript AST 树外隔离变异与静态 AST 门禁 | 删除豁免仍全绿的“水测试”、只验 `length > 0` 的橡皮图章断言、条件跳过与硬 `sleep` |

---

## 4. 五证标准（Five Falsifiable Evidences）与四元组协议

### 4.1 每一检测单元必备的「五证」

全仓 **110 个检测单元**（50 L0 + 12 L1 + 14 L2 + 20 L3 + 9 `--root-cause` + 5 动态/Diff）逐条按以下**五种可证伪证据**考核完备度：

1. **`E1 · 强契约正例（TP-Canonical）`**：
   - L0 规则必须精确断言 `{ rule, subject.id, anchor.id, axis, severity, deltaPx, unit }` 及 `evidence.measurement`，禁止仅断言 `findings.some(f => f.rule === ...)` 或 `findings.length === 1`；
   - L1/L2/L3/动态比较必须精确断言命中条目 ID、作用域 `scope`、`atomIds`、实测值/参考值、带符号偏差及 `affectsScore: false, affectsGate: false`。
2. **`E2 · 阈值两侧刀锋对（Knife-Edge Pair, θ ± ε）`**：
   - 对每一处判定阈值 $\theta$（如导轨 `1.5px`、并排卡片顶漂移窗口 `[2, 16]` 与底漂移窗口 `[2, 14]`、跨区捕获半径 `8px`、WCAG 正文 `4.5:1` / 大字 `3.0:1` 未舍入比值、大字字号 `24px@400` / `18.67px@700` / 原生 `18pt` / `14pt@700`、热区 `24px` 间距圆相切 vs `0.2px` 相交、iOS `44pt`、Android `48dp` / `<8dp`、macOS `20pt/28pt`），成对构造 $\theta - \varepsilon$（必不报）与 $\theta + \varepsilon$（必精准报）。
   - 失败比值展示铁律：如实测未舍入对比度 `4.494:1 < 4.5` 必须判失败，且报告格式化文本严禁四舍五入展示为 `"4.50:1"` 伪达标。
3. **`E3 · 困难良性近邻 + 邻近真缺陷对（Hard-Negative Lookalike + Adjacent Fault）`**：
   - 每条规则必须绑定高相似真实世界良性结构（选自 `HN-01 ~ HN-16` 标准原型库：紧凑 7×6 日历、复合包裹输入框、分段控件 vs 双 V 粘连按钮、卡片右上角内交关闭钮 `×`、渐变 Scrim 与透明水印、双向 Sticky 表格居中变宽胶囊、自适应高度并排卡片、右锁齐长短按钮栏、拉丁下伸/短数字/CJK/RTL、开放 Shadow DOM 1..6 层、四端模态与 Flip 贴靠浮层、无盒壁幽灵按钮与侧栏紧凑卡、虚拟滚动池、暗色画布柔和阴影卡/Sparkline、iOS 44pt `hitRect` 包 28pt 视觉胶囊、编辑风非对称落地页与 T2 `passedProofs` 授权组件）；
   - **成对防过度豁免**：每个良性豁免样本旁必须配一个仅改动单一关键条件的**邻近真缺陷变体**，证明豁免未把整类控件或整张页面一刀切关死。
4. **`E4 · 等价变换与四端真实协议/真实光栅一致性（Invariance & Real Protocol Parity）`**：
   - 输入置换、全局平移（含 macOS 负坐标副屏）、水平镜像 + `ltr <-> rtl`、`scaleFactor ∈ {1, 1.25, 1.5, 2, 2.625, 3}` 下语义恒等；
   - **严禁手造 `VisualAtom` 冒充跨端覆盖**：`RULE_CATALOG` / `GUIDELINE_CATALOG` 声明支持 `android`、`ios`、`macos` 的单元，必须经真实 `src/adapters/android/parse.ts`、`src/adapters/ios/{json,xml}.ts`、`src/adapters/macos/mapper/snapshot.ts` 解析入口测试；声明支持 `web` 的提取耦合单元必须在池化真实 Chromium 下跑通 `extractVisualAtomsInBrowser` / `collectDynamic` 端到端提取。
5. **`E5 · 缺证与预算截断诚实降级（Truncation & Insufficient-Evidence Honesty）`**：
   - 在缺截图（`no-screenshot`）、光学关闭、遮挡掩码超 `MAX_OPTICAL_OCCLUSIONS`（`256`）或兄弟传播超限、原子/字号/Web Targets（`2048 尝试 / 2560 射线`）/L1 20 条上限（`MAX_GUIDELINE_ITEMS`）触发 `B-1 / B / B+1` 边界时，精确断言 `truncated` / `skipReason` / `disabledReason` 与真实计量计数；
   - 任何截断或未完成评估的作用域**严禁产出 `passedProofs`、`contrastPassedAtomIds` 或让 `diffScanFindings` / `layout_probe_diff` 输出虚假 `'resolved'`**。

### 4.2 L-D 离线真实 UI `A / N / B / A'` 四态反事实回放方程

针对离线真实 UI 回放集（`evaluation/real-corpus/`），每个母样本按四态确定性验证：
- **`A`（原始基线态）**：记录经独立仲裁的真实基线告警多重集 $E_A$（标杆干净视图满足 $E_A = \emptyset$）及 `forbiddenFP` 红线选择器表；
- **`N`（阴性等价微扰态）**：仅做语义无关微扰（如子节点无序属性重排、阈值内 `0.5px` 微调、无关装饰变更），要求结果多重集严格等于 $E_A$；
- **`B`（受控反事实注入态）**：注入经独立前置几何/像素读数核实的直接缺陷集 $D$（预先声明几何必然伴随项 $C$ 与被注入按设计消除的旧项 $R$），要求实报多重集在一对一二部图最大匹配下严格满足：
  $$F(B) = (E_A \setminus R) \uplus D \uplus C$$
- **`A'`（撤销恢复态）**：撤销注入或完成交互恢复后，要求 $F(A') = E_A$ 且状态零泄漏。

---

## 5. 树外双向语义变异反证规范（Author != Verifier）

为彻底根除“测试表面 100% 通过、实则删掉豁免或改歪阈值依然全绿”的假防线，确立**树外双向变异反证制度**：

### 5.1 双向变异算子方向

| 变异方向 | 领域 AST 变异算子 | 典型源码篡改示例 | 专门检验的测试能力 | 若变异存活暴露的测试缺陷 |
| :--- | :--- | :--- | :--- | :--- |
| **方向 1：往松变异**<br>（Loosening / 漏检方向） | `MUT-THRESH-LOOSE`<br>（规划扩展：`MUT-DROP-EMIT` / `MUT-FORCE-PASS`） | - 导轨容差 `1.5 -> 2.5`、卡片顶漂移下界 `2 -> 6`<br>- WCAG 阈值 `4.5 -> 3.8` | 检验 **`E1 TP-Canonical`**、**`E2 θ + ε` 正侧刀锋**、**`E5` 截断防伪造断言** | 用例缺陷幅度过大而无刀锋测试、或漏验 `contrastPassedAtomIds` / `truncated` |
| **方向 2：往严变异**<br>（Tightening / 误报方向） | `MUT-EXEMPT`<br>`MUT-THRESH-TIGHT`<br>`MUT-SIGN`<br>`MUT-TRUNC` | - 将防误报卫语句 `if (isExempt...) continue` 改为 `if (false)`<br>- 导轨容差 `1.5 -> 0.5`、`<` 翻转为 `<=`<br>- 翻转 `deltaPx` 正负号或截断边界 | 检验 **`E3 Hard-Negative`** 是否真实走到了豁免分支、**`E2 θ - ε` 负侧刀锋**是否锁住、正例是否锁死符号与归属 | 负样本是空页面/无关元素（未触发豁免卫语句）、缺负侧刀锋、或正例未验 `subject/anchor/deltaPx` |

### 5.2 树外隔离执行与有效杀死判据

1. **严禁污染工作树（Out-of-Tree Sandbox Only）**：变异运行器（`scripts/verify-mutations.mjs`）及独立 QA 盲审必须在系统临时目录（`os.tmpdir()`）构造隔离沙箱，执行完毕在 `finally` 中清理，工作树 `git status --porcelain` 全程保持零脏改动。
2. **浏览器链接程序同步重编规则**：当变异目标位于 `src/adapters/web/**/page/**`、`src/adapters/web/page-shared/**` 或 `src/adapters/web/extractor/wire/limits.ts` 时，沙箱必须在运行测试前重新链接对应程序，严禁加载未变异的旧缓存产物。
3. **有效杀死（Valid Kill）唯一判据**：目标源码须类型/语法合法且测试套件因业务语义断言失败而退出；编译错误、运行时基础设施异常（`ReferenceError`/`ENOENT`/`SIGKILL`）或超时绝不可冒充“已杀死”，全超时或 0 可执行变异必须以非零状态报告不完整。
4. **`Author != Verifier` 独立盲审门禁**：重要架构或规则重构合入前，优先通过公共契约入口验证松严双向变异，避免绑定私有内部中间结构体。

---

## 6. 防“水测试”（Anti-Slop / Anti-Rubber-Stamp）十条硬红线

所有新增与严格域测试文件除接受 `test/architecture-ssot.test.ts` 与 `test/support/architecture.ts` 守卫外，必须遵守以下 **10 条反橡皮图章硬红线**（由 `scripts/check-test-quality.mjs` 纳入 CI AST 自动拦截）：

| 红线编号 | 严禁出现的“水测试”反模式 | 强制执行的正确工程范式 |
| :---: | :--- | :--- |
| **R-01** | **禁止条件包裹断言**：`if (findings.length > 0) { expect(...) }` 或空数组 `for` 循环 | 先无条件断言命中集合长度或精确提取目标，再通过 `expectFindingContract` 校验字段 |
| **R-02** | **禁止可选链伪负断言**：`expect(finding?.deltaPx).not.toBe(0)` | 先断言 `expect(finding).toBeDefined()`，再对确定存在的属性做精确断言 |
| **R-03** | **禁止跳过与聚焦逃逸**：`test.skip`、`it.skip`、`describe.skip`、`it.todo`、`it.only`、`describe.only` | 门禁套件 `100%` 执行；平台特定原生二进制检查仅在独立平台作业调度 |
| **R-04** | **禁止硬编码睡眠等待**：`setTimeout`、`new Promise(r => setTimeout(r, 200))`、`page.waitForTimeout()` | Web 端统一等待 `document.fonts.ready` + 确定性双 `requestAnimationFrame` 栅栏；异步状态机用显式事件同步 |
| **R-05** | **禁止粗粒度空壳断言**：整块 `it()` 仅包含 `toBeDefined()`、`toBeTruthy()`、`Array.isArray()`、`not.toThrow()` 或 `findings.length > 0` | 正样本必锁 `{ rule, subject, anchor, signedDelta }`；抛错测试必锁错误类型与关键消息片段 |
| **R-06** | **禁止空结果假 `0 FP`**：未验证目标捕获与规则执行计数，直接 `expect(result.findings).toEqual([])` | 使用 `expectCleanWithExecutionProof`：先验预期目标 ID 已捕获且 `coverage` 对应域 `evaluated >= 1`、无异常截断 |
| **R-07** | **禁止同源算法自证**：在测试中 `import` 被测 `src/core/optical/*` 或 `src/core/rails/*` 内部辅助函数计算 `expected` | 期望值由声明式几何输入解析推导，或由零共享代码的独立 8×8 SSAA 合成器直接给出 |
| **R-08** | **禁止整包脆性快照**：对 `PageScanResult`、`RailGridAnalysis`、双语长段落或全屏截图使用 `.toMatchSnapshot()` | 仅对公共 SDK 导出表面（`test/fixtures/public-api.json`）与极小确定性协议片段锁黄金值 |
| **R-09** | **禁止每用例冷启动浏览器与外网请求**：每个 `it()` 独立 `chromium.launch()` 或加载外部 URL | 统一复用 Worker 级共享 Chromium 池（`test/kit/browser-pool/`）与离线内联微字库，拦截非本地请求 |
| **R-10** | **禁止一键覆写真值清单**：将引擎当前输出自动写入 `GroundTruthManifest` 或一键加白名单 | 所有 `expectedTP` 与 `forbiddenFP` 变更必须附独立几何/取色证据，标注 ID 存侧表不污染 DOM `data-testid` |

---

## 7. 目录拓扑、单文件 `<= 550` 行规约与三级 CI 预算

### 7.1 单文件行数双层规约与现存目录拓扑

- **架构硬红线（`<= 800` 行，0 豁免）**：`test/support/architecture.ts` 中 **`LEGACY_LONG_TEST_FILES.size === 0`（已彻底清零）**，全仓所有 `src/**/*.ts` 与全部 `test/**/*.test.ts` 零例外强制 `<= 800` 行。
- **新建文件工程规约（`<= 550` 行）**：所有新建测试文件、测试工具箱模块与评测扩展模块严格控制在 `<= 550` 行，按产品行为与缺陷域组织，禁止继续按版本/波次/工单命名（如 `v0*`、`wave*`、`*-w4`、`tianmu-phase-*`）。
- **命名即分片路由契约（Naming-Driven Shard Routing）**：
  - 纯 Node 测试文件统一命名为 `*.test.ts`（严禁包含 `.chromium.` 或 `.integration.`，且静态 AST 禁止未路由启动 Chromium），自动进入免装浏览器的 `node` 分片；
  - 需要真实 Playwright Chromium 的测试文件统一命名为 `*.chromium.test.ts`（或既有 `*.integration.test.ts`），由 `scripts/ci-tests.mjs` 与 `scripts/lib/shard-weights.mjs` 自动识别并均衡分配至 6 条 Chromium 分片。

```text
test/
├── support/                             # 架构守卫 (architecture.ts) 与冻结固件 (step-b-fixtures.ts)
├── fixtures/                            # API 黄金快照 (public-api.json)、原生状态树与实站样本
│   ├── optical-chips/                   # 四端真实字体光栅控件微切片 (< 2 KB/张)
│   ├── real-corpus/                     # 12 家族 x 48 独立 Dev 来源脱敏快照与侧表真值
│   └── real-corpus-holdout/             # 12 家族 x 24 封存 Holdout 来源快照与 SHA-256 封印
├── kit/                                 # 共享高信噪比测试基础设施 (<= 550 行/文件)
│   ├── scene-dsl/                       # 声明式 SceneSpec -> Web/iOS/Android/macOS 四端原生输入编译器
│   ├── lookalikes/                      # HN-01 ~ HN-16 良性高相似原型 + 配对邻近故障工厂
│   ├── pixel-synth/                     # 零生产耦合 8x8 SSAA 解析超采样 PNG 合成与解析真值直出器
│   ├── contracts/                       # expectFindingContract / expectCleanWithExecutionProof / expectTierIsolation
│   └── browser-pool/                    # Worker 级共享 Chromium 池 + 离线内联确定性微字库
├── matrix/                              # 110 单元四元组与跨端验证矩阵 (<= 550 行/文件)
│   ├── l0-rails/                        # 6 条导轨规则四元组 + 四端原生解析
│   ├── l0-spacing/                      # 18 条间距/卡片/视口/碰撞/网格/移动端规则四元组 + 四端原生解析
│   ├── l0-optical/ & l0-optical-deep/   # 10 条像素光学规则 SSAA 四元组、光学 v2 与四端原生映射
│   ├── l0-typography/                   # 4 条排版一致性与同列控件视觉高四元组 + 四端原生映射
│   ├── l0-dom-layers/ & l0-chromium-e2e/# Web DOM、多图层、扩展规则与真实 Chromium 提取矩阵
│   ├── root-cause-e2e/                  # 9 条 --root-cause CSS 归因真实 Chromium 采集与优先级决胜
│   ├── l1-guidelines/                   # 12 条 L1 平台指南四元组 + T2 物理边抑制 (含 RTL)
│   ├── l2-specs-tokens/ & tokens-conventions-w4/ # 14 个 L2 子域四元组 + 真实 Chromium + DTCG
│   ├── l3-advisories/                   # 20 个 L3 (S1..S10 / 9 craft / consistency) 四元组 + Chromium
│   ├── dynamic-attribution/ & dynamic-advisories-w4/ & dynamic-tokens-deep/ # 动态探针、归因与共识深度矩阵
│   ├── adapters-web/ & web-extractor-node/ & web-scan-runner-node/ & web-realchr-closure/ # Web 适配器与提取器矩阵
│   ├── adapters-native/ & macos-and-native-w4/ # 原生三端协议解析与安全边界矩阵
│   ├── runtime-and-interfaces/ & runtime-interfaces-w4/ # safe-fs、pipeline、CLI/SDK/MCP 矩阵
│   └── mutation-killers/ & tianmu-phase-a..d/ # 既有变异补强与实站回归（后续按产品行为域渐进收敛）
├── optics-gt/                           # 真实 Chromium FreeType / CoreText 微切片 vs SSAA 对拍
├── properties/                          # L-B 8 类共享性质与蜕变执行器 (MR-1 ~ MR-8)
├── legacy-split/                        # 已拆分至 <= 800 行的存量测试分域（0 条超长豁免）
└── contracts/                           # CLI=SDK=MCP 等价、safe-fs、Diff、真实语料回放、反橡皮图章与指标自检
evaluation/
├── ...                                  # 四端合成评测引擎
└── real-corpus/                         # GroundTruthManifest v2、A/N/B/A' 四态验证器与二部图匹配器
```

### 7.2 三级 CI 流水线与墙钟预算

依托 `.github/workflows/ci.yml`、`scripts/ci-tests.mjs` 与 `vitest.perf.config.ts` 的现网骨架，严守以下三级预算：

| CI 层级 | 触发条件 | 墙钟总预算 | 作业拓扑与核心门禁内容 |
| :--- | :--- | :---: | :--- |
| **Tier 1：PR 快速阻断层** | 每次 `pull_request` / `push` | **`< 2.5 min`**<br>（新增关键路径 P95 `<= 60s`） | 1. **`checks`（Ubuntu, `~35s`）**：`test/architecture-ssot.test.ts`（含 `pnpm corpus:check` 与 `report-test-metrics.mjs --check-docs`）+ `scripts/check-test-quality.mjs` + `pnpm typecheck` + `pnpm build` + `scripts/sdk-surface.mjs` + `scripts/check-product.mjs` + `scripts/smoke-pack.mjs`；<br>2. **`tests[node]`（Ubuntu, 免装 Chromium, `< 45s`）**：全量纯 Node L-A 四元组、L-B 固定种子 8 类性质、L-C 8×8 SSAA 像素矩阵、L-D 72 集群离线四态回放（`captureRate = 100%`, `forbiddenFP = 0`）、L-E 接口与安全 I/O 契约；<br>3. **`tests[chromium x 6]`（Ubuntu, 均衡 6 分片, `< 110s`）**：Worker 共享 Chromium 池运行全部浏览器测试、`evaluation/cli.ts --preset four-platform-scaled` 与产物 CLI `doctor` 冒烟；<br>4. **`macos-native`（`macos-14`, `< 60s`）**：执行 `swift test --package-path tools/macos-capture` 跑通 Swift 采集器单测及 macOS 原生协议验证。 |
| **Tier 2：主干合入与发版层** | 合入 `main` / `v*.*.*` 发布工作流（`.github/workflows/publish.yml`） | **`< 8.0 min`** | - Tier 1 全集（零跳过、零自动重试掩盖首跑失败）；<br>- **`performance`（`pnpm test:perf`）**：`test/performance-gate.ts` 8 个性能场景 × 5 轮 = 40 槽位硬预算（2,000 网格 + 1,200 重叠卡片本地 `< 80ms`、CI `< 250ms`）；<br>- 按需触发针对受影响核心模块的树外双向 AST 变异抽检（`scripts/verify-mutations.mjs`）。 |
| **Tier 3：夜间与发版前深度巡检** | 定时巡检 / RC 发布前 | **`25 ~ 45 min`**<br>（单并行作业硬上限 `30 min`） | - 多种子 L-B 深度蜕变与多预算复合耗尽测试，失败自动输出最小可重放 Seed；<br>- 重点高危核心子域双向 AST 变异扫描，输出分模块存活清单驱动测试补强或死代码清理；<br>- `scripts/run-corpus-benchmark.mjs` 扫描 `docs/corpus/sites.json` 活跃站点，监控跨版本分规则告警率分布漂移，将异常样本脱敏沉淀至 L-D 候选队列（外网波动绝不阻塞 PR Tier 1）。 |
