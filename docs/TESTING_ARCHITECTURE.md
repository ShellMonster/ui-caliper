# `ui-caliper` 测试体系架构与防凑数质量治理规范

本文档定义 `ui-caliper` 从 `v0.10.1`（基线提交 `4d867d8`）向高信噪比 **3×–5×** 演进的六层正交测试架构、五证/四元组可证伪判据、树外双向语义变异反证规程、三口径核算标准、防“水测试”硬红线与三级 CI 预算。相关工程约束见 [`AGENTS.md`](../AGENTS.md) 与 [`docs/ENGINEERING_REFERENCE.md`](./ENGINEERING_REFERENCE.md)，全量 110 个检测单元的逐条覆盖状态与波次归属见 [`docs/RULE_TEST_LEDGER.md`](./RULE_TEST_LEDGER.md)。

> [!NOTE]
> **路径标识约定**：本文档及 [`docs/RULE_TEST_LEDGER.md`](./RULE_TEST_LEDGER.md) 中，凡**不带** `planned:` 前缀的仓库路径（如 `src/core/rule-catalog.ts`、`test/architecture-ssot.test.ts`、`scripts/ci-tests.mjs`）均为 `v0.10.1` 基线已真实落盘的现存路径；凡带 `planned:` 前缀的路径（如 `planned:test/kit/`、`planned:evaluation/real-corpus/`）为 Wave 1（并行分支合入中）或 Wave 2/3 的目标拓扑路径。

---

## 1. 核心治理原则：以可证伪密度替代行数导向

`ui-caliper` 的架构本质是 **「四端异构 UI 状态提取 → 五层纯函数确定性几何/稀疏导轨/像素墨迹光学内核 → 四层隔离诊断（L0/L1/L2/L3）与跨态可证明 Diff」**。测试扩建的唯一业务目标是**压降复杂真实界面误报（FP）并提升跨端与像素光学真实缺陷检出率（Precision / Recall）**：

1. **禁止以裸 LOC 作为验收指标**：行数仅作为工程容量与维护成本参考；任何测试交付必须指认自己能拦截哪一类既往能逃逸的错误（漏采、错指、阈值漂移、豁免失效、跨组碰撞、截断伪造通过）。
2. **先证被测，再证无误报（Execution-Before-Clean Proof）**：任何“零误报（`0 FP`）”断言之前，必须先断言预期目标已被唯一捕获、平台与逻辑单位匹配、且目标规则/光学探针处于已执行态（`evaluated >= 1`，非空数组、非 `skipped`、非 `truncated`、非 `insufficientEvidence`）。
3. **四层输出绝对隔离**：L1（`src/core/guideline-catalog.ts`）、L2（`src/core/types/l2/spec.ts`）、L3（`src/core/advisories/catalog.ts`）与动态比较（`src/core/dynamic/compare.ts`、`src/report/dynamic/cross-state-diff.ts`）在任何开关组合下均不得改变 L0 `LayoutFinding`、`findingCount`、`gridScore`、红线徽标、裁图或 `--fail-on-finding` 退出码。

---

## 2. 三口径核算基线与实质业务模块达标口径

### 2.1 工程、数据与执行三分离核算

为防止静态 JSON 缩进、Base64 大字符串或重复样板稀释测试含金量，全仓严格区分**可执行代码**、**标注数据资产**与**运行时执行密度**，并固定三条可复验的「测试 : 业务」代码核算口径（基于 `v0.10.1` @ `4d867d8` 去除纯空行后的非空有效行 SLOC）：

| 核算口径 | 分子（可执行测试与验证代码） | 分母（生产业务代码） | `v0.10.1` 基线 SLOC | 基线倍数 | 3×–5× 演进目标说明 |
| :--- | :--- | :--- | ---: | :---: | :--- |
| **口径 A（纯 TS 核心口径）** | `test/**/*.ts`（161 文件：154 个 `*.test.ts` + 7 个 `test/support` & `test/fixtures/real-sites` TS 支撑） | `src/**/*.ts`（391 文件） | `79,092 / 103,118` | **`0.767×`** | 纯 Vitest 可执行测试与 `planned:test/kit/` 生成器相对 TS 生产内核的密度（物理总行口径为 `84,243 / 109,502 = 0.769×`） |
| **口径 B（全 TS 测试+评测口径）** | `test/**/*.ts` + `evaluation/*.ts`（171 文件） | `src/**/*.ts`（391 文件） | `83,158 / 103,118` | **`0.806×`** | 合并四端评测与反事实回放引擎后的全 TS 验证密度（物理总行 `88,560 / 109,502 = 0.809×`；AST 非 trivia 词法行 `80,870 / 98,977 = 0.817×`） |
| **口径 C（全仓可执行全栈口径）** | 口径 B + `tools/macos-capture/Tests/**/*.swift`（1,870）+ `tools/native-fixtures/**` 与 `MacOSCaptureFixtureApp`（1,269）+ 门禁校验脚本 `scripts/*.mjs`（1,708） | `src/**/*.ts`（103,118）+ `tools/macos-capture/Sources/**/*.swift`（3,493）+ 构建链接脚本 `scripts/{build-linked.mjs,link-browser.cjs}`（79） | `88,005 / 106,690` | **`0.825×`** | 覆盖四端采集器、链接器与发包契约的全栈可执行验证规模（5.0× 目标约 `530,000` 可执行 SLOC） |

> [!IMPORTANT]
> **静态数据不折算代码铁律**：`test/fixtures/**/*.{json,xml,png}`（现网 24 个 JSON/XML 共 3,023 行，以及后续新增的脱敏 DOM/AX 快照与光栅微切片）单独按**独立来源簇数、四态对数、规则机会数与字节体积预算**统计，**一律不计入上述 A/B/C 可执行代码 SLOC 口径**，严禁通过格式化展开静态 JSON 充当测试代码量。

### 2.2 实质业务模块达标口径（Substantive Module Parity）

总倍数达标绝不等于质量达标。以下 **14 个实质业务子域**必须各自独立达成五证覆盖与双向变异杀死率门线，禁止用外围低风险模块的测试体量冲抵高危核心模块的空白：

| # | 实质业务子域 | 权威生产源码范围 | 核心风险特征 | 双向变异杀死率门线 |
| :-: | :--- | :--- | :--- | :---: |
| 1 | 稀疏导轨与同行尺寸 | `src/core/rails/*`, `src/core/regular-grid.ts` | 有界聚类直径、卡片顶底对齐、2D 网格豁免、浮点分桶进展性 | `>= 92%` |
| 2 | 间距、碰撞与移动几何 | `src/core/rules/spacing/*`, `src/core/spatial-index.ts`, `src/core/geometry.ts` | STR R-Tree、OBB/SAT、卡片归属分层、热区/安全区、表单配对 | `>= 92%` |
| 3 | 像素墨迹光学 v1/v2 | `src/core/optical/**` | 圆角 SDF、壁厚、x-height 质心、未舍入 WCAG、APCA/Halo 封闭字怀、暗色亮块 | `>= 92%` |
| 4 | 四端排版一致性 | `src/core/rules/typography/*`, `src/core/typography-roles.ts`, `src/core/control-visual-metrics.ts` | 作用域无歧义编码、同坐标确定性决胜、眉标豁免、行盒挤压、视觉高分离 | `>= 92%` |
| 5 | Web DOM、多图层与覆盖率规则 | `src/core/rules/dom/*`, `src/core/layer-rules.ts`, `src/core/rules/coverage/*` | 折行、表头错位、焦点环、贴靠浮层 Flip、双 V 粘连按钮、空图表/断词 | `>= 90%` |
| 6 | L1 平台指南 | `src/core/guidelines.ts`, `src/core/guideline-catalog.ts`, `src/core/target-guidelines.ts` | WCAG 24px 间距圆相切例外、四端字号下限、T2 单边覆盖精准抑制 | `>= 90%` |
| 7 | L2 `LayoutSpec` v2 与 DTCG | `src/core/tokens/v2/*`, `src/core/spec-validation.ts`, `src/interfaces/tokens/import.ts` | 10 类站点约定、作用域限定 `passedProofs`、DTCG 2025.10 32 跳无软链编译 | `>= 90%` |
| 8 | L3 设计建议与跨视图共识 | `src/core/advisories/*` | `S1..S10` 防误伤编辑风设计、9 条四端 `craft`、分层 BH 精确对数二项检验 | `>= 88%` |
| 9 | 动态探针与 CSS 根因归因 | `src/core/dynamic/*`, `src/core/attribution/*`, `src/adapters/web/dynamic/*` | `A->B->A'` 焦点/切肤/锁滚恢复、断点扫查、`0..8` 归因决胜且零改写 ID | `>= 90%` |
| 10 | Web 提取器、Wire 与只读 CDP | `src/adapters/web/{extractor,page-shared,coverage,layer-probe,shields,redline,scan}/**` | 10 个链接程序零闭包泄漏、单次只读遍历、Wire 原型/字节预算、只读 CDP 代理 | `>= 90%` |
| 11 | 原生三端适配器与遮挡证据 | `src/adapters/{android,ios,macos}/*`, `src/adapters/native-*.ts`, `tools/macos-capture/**` | 真实 XML/JSON 解析、`2.625x` 量化、macOS 单窗隐私/叠层 `fixedOverlayGroupId`、256 掩码上限 | `>= 92%` |
| 12 | 证据管道与阶段收集器 | `src/core/pipeline/*`, `src/core/evidence/*`, `src/core/finding-collector.ts` | 自有数据描述符零 getter、阶段截断高优保留、覆盖率三态诚实性 | `>= 92%` |
| 13 | 回归 Diff、跨态 Diff 与报告 | `src/report/**` | v2 provenance 可比性、跨卡/跨表单位置选择器防串配、像素通过证明防伪造 `resolved` | `>= 92%` |
| 14 | 安全文件 I/O 与三端接口 | `src/runtime/*`, `src/interfaces/{cli,mcp,requests}/*`, `src/index.ts` | `O_NONBLOCK\|O_NOFOLLOW`、基线同 inode 覆写早拒、CLI/SDK/MCP 等价与配额隔离 | `>= 90%` |

---

## 3. 六层正交测试金字塔（L-A ~ L-F）

我们将测试体系正交划分为 **6 个职责不重叠、缺陷捕获机制互补的层级**，以 **82%+ 纯 Node 亚毫秒级执行 + <=18% 池化浏览器/跨渲染器真实像素对拍** 兼顾深度与速度：

```mermaid
flowchart TD
    LF["L-F 双向语义变异与测试 AST 防自欺门禁 (5.7%)<br/>树外松/严双向变异 · 豁免分支杀死率 >= 92% · 静态拦截弱断言与条件跳过"]
    LE["L-E 接口契约、安全 I/O 与跨态 Diff 状态机矩阵 (11.3%)<br/>CLI=SDK=MCP 等价 · O_NOFOLLOW 早拒 · 只读 CDP · Diff 防跨卡串配 · 四层零污染"]
    LD["L-D 离线真实 UI 四态标注回放集 (19.8%)<br/>12 高危家族 x 多独立来源 x A/N/B/A' 四态 · GroundTruthManifest v2 · 二部图一对一匹配"]
    LC["L-C 双轨真实像素光学 Ground-Truth 工厂 (16.0%)<br/>独立 8x8 SSAA 解析超采样 PNG 合成器 + 内联确定性微字库 Chromium/CoreText 真实微切片"]
    LB["L-B 共享性质与蜕变测试执行器 (12.3%)<br/>置换/平移镜像 DPR/零 getter/极端有限数终止/分段单调并集/B±1 截断诚实/复杂度斜率"]
    LA["L-A 对抗式正负对比四元组矩阵 (34.9%)<br/>110 检测单元全覆盖: TP-Canonical + θ±ε 刀锋边界 + HN-01..16 良性近邻 + 四端真实解析"]

    LA --> LB --> LC --> LD --> LE --> LF
```

| 层级 | 工程目录落位 | 目标容量占比 | 运行载体与单测耗时预算 | 核心拦截的缺陷类别 |
| :--- | :--- | :---: | :--- | :--- |
| **L-A** | `planned:test/matrix/**` + `planned:test/kit/{scene-dsl,lookalikes}/**` | **34.9%** (`~185K` SLOC) | 75% 纯 Node (`<1ms`/例) + 25% 共享池 Chromium (`<20ms`/例) | 规则阈值回归、错指邻居、跨端解析漏字段、16 类良性 UI 原型误报 |
| **L-B** | `planned:test/properties/**` | **12.3%** (`~65K` SLOC) | 100% 纯 Node 确定性 PRNG + 子进程看门狗 (`<0.5ms`/次) | 输入顺序依赖、DPR 取整跳变、RTL 符号颠倒、`2**52` 死循环、截断伪造 proof、getter/原型污染 |
| **L-C** | `planned:test/kit/pixel-synth/**` + `planned:test/optics-gt/**` + `planned:test/fixtures/optical-chips/**` | **16.0%** (`~85K` SLOC) | 80% 纯 TS 8×8 SSAA 解析合成 + 20% 真实字体光栅对拍 | 抗锯齿灰阶误判、圆角露白、封闭字怀 `Lc=0` 假阳性、未舍入对比度边界、幽灵按钮与裁切双报 |
| **L-D** | `planned:evaluation/real-corpus/**` + `planned:test/fixtures/real-corpus/**` | **19.8%** (`~105K` SLOC) | 90% 离线快照 Node 直跑 + 10% 离线自包含 HTML 重提取 | 真实复杂 DOM/原生控件树噪声下的漏采、自然误报、多故障锚点抢占、状态残留 |
| **L-E** | `planned:test/contracts/**` + `test/track2/node/mcp-diff*.test.ts` | **11.3%** (`~60K` SLOC) | 85% Node / `/tmp` 沙箱 / stdio 内存管道 + 15% Loopback CDP | 配置优先级串味、软链/同 inode 基线覆写、跨卡移组假 `resolved`、CDP 写泄漏、跨层计分污染 |
| **L-F** | `planned:scripts/verify-mutations.mjs` + `planned:scripts/check-test-quality.mjs` | **5.7%** (`~30K` SLOC) | TypeScript AST 树外隔离变异与静态 AST 门禁 | 删除豁免仍全绿的“水测试”、只验 `length > 0` 的橡皮图章断言、条件跳过与硬 `sleep` |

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
   - 每条规则必须绑定至少 3 类高相似真实世界良性结构（选自 `HN-01 ~ HN-16` 标准原型库：紧凑 7×6 日历、复合包裹输入框、分段控件 vs 双 V 粘连按钮、卡片右上角内交关闭钮 `×`、渐变 Scrim 与透明水印、双向 Sticky 表格居中变宽胶囊、自适应高度并排卡片、右锁齐长短按钮栏、拉丁下伸/短数字/CJK/RTL、开放 Shadow DOM 1..6 层、四端模态与 Flip 贴靠浮层、无盒壁幽灵按钮与侧栏紧凑卡、虚拟滚动池、暗色画布柔和阴影卡/Sparkline、iOS 44pt `hitRect` 包 28pt 视觉胶囊、编辑风非对称落地页与 T2 `passedProofs` 授权组件）；
   - **成对防过度豁免**：每个良性豁免样本旁必须配一个仅改动单一关键条件的**邻近真缺陷变体**（例如：单侧圆角不互补的零缝卡片必报、无名父 `AXButton` 含真实可见 `AXStaticText` 弱墨迹必报、非选中态同槽字号离群必报），证明豁免未把整类控件或整张页面一刀切关死。
4. **`E4 · 等价变换与四端真实协议/真实光栅一致性（Invariance & Real Protocol Parity）`**：
   - 输入置换、全局平移（含 macOS 负坐标副屏）、水平镜像 + `ltr <-> rtl`、`scaleFactor ∈ {1, 1.25, 1.5, 2, 2.625, 3}` 下语义恒等；
   - **严禁手造 `VisualAtom` 冒充跨端覆盖**：`RULE_CATALOG` / `GUIDELINE_CATALOG` 声明支持 `android`、`ios`、`macos` 的单元，必须经真实 `src/adapters/android/parse.ts`、`src/adapters/ios/{json,xml}.ts`、`src/adapters/macos/mapper/snapshot.ts` 解析入口测试；声明支持 `web` 的提取耦合单元必须在池化真实 Chromium 下跑通 `extractVisualAtomsInBrowser` / `collectDynamic` 端到端提取。
5. **`E5 · 缺证与预算截断诚实降级（Truncation & Insufficient-Evidence Honesty）`**：
   - 在缺截图（`no-screenshot`）、光学关闭、遮挡掩码超 `MAX_OPTICAL_OCCLUSIONS`（`256`）或兄弟传播超限、原子/字号/Web Targets（`2048 尝试 / 2560 射线`）/L1 20 条上限（`MAX_GUIDELINE_ITEMS`）触发 `B-1 / B / B+1` 边界时，精确断言 `truncated` / `skipReason` / `disabledReason` 与真实计量计数；
   - 任何截断或未完成评估的作用域**严禁产出 `passedProofs`、`contrastPassedAtomIds` 或让 `diffScanFindings` / `layout_probe_diff` 输出虚假 `'resolved'`**。

### 4.2 L-D 离线真实 UI `A / N / B / A'` 四态反事实回放方程

针对离线真实 UI 回放集（`planned:evaluation/real-corpus/`），每个母样本按四态确定性验证：
- **`A`（原始基线态）**：记录经双人独立仲裁的真实基线告警多重集 $E_A$（全站标杆干净视图满足 $E_A = \emptyset$）及 `forbiddenFP` 红线选择器表；
- **`N`（阴性等价微扰态）**：仅做语义无关微扰（如子节点无序属性重排、阈值内 `0.5px` 微调、无关装饰注释变更），要求结果多重集严格等于 $E_A$；
- **`B`（受控反事实注入态）**：注入经独立前置几何/像素读数核实的直接缺陷集 $D$（预先声明几何必然伴随项 $C$ 与被注入按设计消除的旧项 $R$），要求实报多重集在一对一二部图最大匹配（禁止贪心抢占唯一锚点）下严格满足：
  $$F(B) = (E_A \setminus R) \uplus D \uplus C$$
  同时断言未受注入影响的邻近控件零新增告警、零丢失可测资格；
- **`A'`（撤销恢复态）**：撤销注入或完成交互恢复后，要求 $F(A') = E_A$ 且状态零泄漏。

---

## 5. 树外双向语义变异反证规范（Author != Verifier）

为彻底根除“测试表面 100% 通过、实则删掉豁免或改歪阈值依然全绿”的假防线，确立**树外双向变异反证制度**：

### 5.1 为什么必须同时打「往松」与「往严」双向变异？

| 变异方向 | 领域 AST 变异算子 | 典型源码篡改示例 | 专门检验的测试能力 | 若变异存活暴露的测试缺陷 |
| :--- | :--- | :--- | :--- | :--- |
| **方向 1：往松变异**<br>（Loosening / 漏检方向） | `MUT-THRESH-LOOSE`<br>`MUT-DROP-EMIT`<br>`MUT-FORCE-PASS` | - 导轨容差 `1.5 -> 2.5`、卡片顶漂移下界 `2 -> 6`<br>- WCAG 阈值 `4.5 -> 3.8`<br>- 提前 `return []` 或伪造 `contrastPassedAtomIds` / `truncated = false` | 检验 **`E1 TP-Canonical`**、**`E2 θ + ε` 正侧刀锋**、**`E5` 截断防伪造断言**是否真正锁死了检出能力 | 用例缺陷幅度过大（只测了 `+15px` 明显偏移而无刀锋测试）、断言了空结果或漏验 `contrastPassedAtomIds` / `truncated` |
| **方向 2：往严变异**<br>（Tightening / 误报方向） | `MUT-EXEMPT`<br>`MUT-THRESH-TIGHT`<br>`MUT-SIGN-SWAP`<br>`MUT-SCOPE-COLLAPSE` | - 将防误报卫语句 `if (isExempt...) continue` 改为 `if (false)`<br>- 导轨容差 `1.5 -> 0.5`、`<` 翻转为 `<=`<br>- 抹除 `fixedOverlayGroupId` / `tableCellId` 作用域隔离键<br>- 翻转 `deltaPx` 正负号或对调 `subject` ↔ `anchor` | 检验 **`E3 Hard-Negative`** 是否真实走到了豁免分支、**`E2 θ - ε` 负侧刀锋**是否锁住、正例是否锁死符号与归属 | 负样本是空页面/无关元素（根本没触发豁免卫语句）、缺负侧刀锋、或正例只写了 `length > 0` 未验 `subject/anchor/deltaPx` |

### 5.2 树外隔离执行与有效杀死判据

1. **严禁污染工作树（Out-of-Tree Sandbox Only）**：变异运行器（`planned:scripts/verify-mutations.mjs`）及独立 QA 盲审必须在系统临时目录（`os.tmpdir()` 下的隔离副本）构造测试沙箱——软链只读 `node_modules` 等不变目录，仅将目标 `src/` 文件拷贝至临时沙箱变异，执行完毕在 `finally` 中 `rmSync` 彻底清理，工作树 `git status --porcelain` 必须全程保持零脏改动。
2. **浏览器链接程序同步重编规则**：当变异目标位于 `src/adapters/web/**/page/**`、`src/adapters/web/page-shared/**` 或 `src/adapters/web/extractor/wire/limits.ts`（由 `scripts/link-browser.cjs` 链接的 10 个浏览器程序叶子模块）时，沙箱必须在运行测试前重新链接对应程序，严禁加载未变异的旧缓存产物导致假存活或假杀死。
3. **有效杀死（Valid Kill）唯一判据**：
   - **计为杀死（Killed）**：目标源码在 TypeScript 类型与语法上合法可运行，且目标测试套件因 **`AssertionError`（预期业务语义断言失败，进程退出码为 `1`）** 而失败（专门由子进程看门狗测试的死循环终止性变异，以看门狗确定性超时断言失败为准）；
   - **计为无效变异（Invalid / Compile Error，剔除并修正算子）**：因语法破坏、类型擦除失败、`ReferenceError` 或模块解析错误导致的崩溃，**严禁冒充“已杀死”**；
   - **计为存活（Survived，阻塞准入）**：测试退出码仍为 `0`——必须补齐对应象限的刀锋或 Hard-Negative 测试，或清理被证伪的冗余死代码分支。
4. **`Author != Verifier` 独立盲审门禁**：测试作者自跑变异仅作提交前自检；每一波并行赛道合入主干前，必须由**未编写该赛道代码的独立 QA Agent** 按审查清单抽取实质业务文件手工/脚本注入松严双向变异完成反证签字。

---

## 6. 防“水测试”（Anti-Slop / Anti-Rubber-Stamp）十条硬红线

所有新增测试文件除继续接受 `test/architecture-ssot.test.ts` 与 `test/support/architecture.ts` 守卫外，必须遵守以下 **10 条反橡皮图章硬红线**（由 Wave 2 `planned:scripts/check-test-quality.mjs` 纳入 CI AST 自动拦截）：

| 红线编号 | 严禁出现的“水测试”反模式 | 强制执行的正确工程范式 |
| :---: | :--- | :--- |
| **R-01** | **禁止条件包裹断言**：`if (findings.length > 0) { expect(findings[0].deltaPx)... }` 或 `for (const f of findings) { expect(...) }`（空数组时 0 次断言直接绿灯） | 先无条件断言命中集合长度或精确提取目标，再通过 `expectFindingContract` 校验字段 |
| **R-02** | **禁止可选链伪负断言**：`expect(finding?.deltaPx).not.toBe(0)`（当 `finding === undefined` 时 `undefined !== 0` 恒成立！） | 必须先断言 `expect(finding).toBeDefined()`，再对确定存在的属性做精确数值/相等断言 |
| **R-03** | **禁止跳过与聚焦逃逸**：`test.skip`、`it.skip`、`describe.skip`、`it.todo`、`it.only`、`describe.only` | 冻结门禁套件 `100%` 执行；平台特定原生二进制检查仅允许在独立平台作业通过显式环境门控调度 |
| **R-04** | **禁止硬编码睡眠等待**：`setTimeout`、`new Promise(r => setTimeout(r, 200))`、`page.waitForTimeout()` | Web 端统一等待 `document.fonts.ready` + 确定性双 `requestAnimationFrame` 栅栏；异步状态机用显式事件/Barrier 同步 |
| **R-05** | **禁止粗粒度空壳断言**：整块 `it()` 仅包含 `toBeDefined()`、`toBeTruthy()`、`Array.isArray()`、`not.toThrow()` 或 `findings.length > 0` | 正样本必锁 `{ rule, subject, anchor, signedDelta }`；抛错测试必锁错误类型（`RangeError`/`TypeError`）与关键消息片段 |
| **R-06** | **禁止空结果假 `0 FP`**：未验证目标捕获与规则执行计数，直接 `expect(result.findings).toEqual([])` | 使用 `expectCleanWithExecutionProof`：先验预期目标 ID 已全部捕获且 `coverage` 对应域 `evaluated >= 1`、无异常截断 |
| **R-07** | **禁止同源算法自证**：在测试中 `import` 被测 `src/core/optical/*` 或 `src/core/rails/*` 内部辅助函数计算 `expected` | 期望值必须由声明式几何输入解析推导，或由零共享代码的独立 8×8 SSAA 合成器直接给出 |
| **R-08** | **禁止整包脆性快照**：对 `PageScanResult`、`RailGridAnalysis`、双语长段落或全屏截图使用 `.toMatchSnapshot()` | 仅对公共 SDK 导出表面（`test/fixtures/public-api.json`）与极小确定性协议片段锁黄金值，其余一律结构化语义断言 |
| **R-09** | **禁止每用例冷启动浏览器与外网请求**：每个 `it()` 独立 `chromium.launch()` 或加载 `https://fonts.googleapis.com` 等外部 URL | 统一复用 Worker 级共享 Chromium 池（`planned:test/kit/browser-pool/`）与离线内联 WOFF2 微字库，拦截一切非本地请求 |
| **R-10** | **禁止一键覆写真值清单**：编写脚本将引擎当前输出自动写入 `GroundTruthManifest` 或把原始页未知告警一键加白名单 | 所有 `expectedTP` 与 `forbiddenFP` 变更必须附独立几何/取色证据，标注 ID 存侧表不污染 DOM `data-testid` |

---

## 7. 目录拓扑、单文件 `<= 550` 行规约与三级 CI 预算

### 7.1 单文件行数双层规约与领域化目录拓扑

- **架构硬红线（`<= 800` 行）**：`test/support/architecture.ts` 强制所有 `src/**/*.ts` 与非遗留 `test/**/*.test.ts <= 800` 行；现存 19 个 `LEGACY_LONG_TEST_FILES` 永久冻结，严禁向豁免名单追加任何文件，也禁止继续向这 19 个超长文件堆砌新用例。
- **新建文件工程规约（`<= 550` 行）**：为留足后续盲审回归与双向变异补强空间，**Wave 1 起所有新建测试文件、测试工具箱模块与评测扩展模块一律严格控制在 `<= 550` 行**，按规则族拆分为高内聚窄文件，彻底终结按 PR 轮次命名（`v0100-prX-review-rY.test.ts`）的碎片化历史。
- **命名即分片路由契约（Naming-Driven Shard Routing）**：
  - 纯 Node 测试文件统一命名为 `*.test.ts`（严禁包含 `.chromium.` 或 `.integration.`，且静态 AST 禁止出现 `chromium.launch`），自动进入免装浏览器的 `node` 分片；
  - 需要真实 Playwright Chromium 的测试文件统一命名为 `*.chromium.test.ts`（或既有 `*.integration.test.ts`），由升级后的 `scripts/ci-tests.mjs` 自动识别并按实测耗时均衡分配至 Chromium 分片。

```text
test/
├── support/                             # 现存架构守卫 (architecture.ts) 与冻结固件 (step-b-fixtures.ts)
├── fixtures/                            # 现存 API 快照 (public-api.json)、原生状态树与实站回归样本
│   ├── optical-chips/                   # [planned W2-1] 四端真实字体光栅控件微切片 (< 2 KB/张)
│   └── real-corpus/                     # [planned W2-3] 12 家族 x 24+ 独立来源脱敏快照与侧表真值
├── kit/                                 # [planned W1-2 / W2-1] 共享高信噪比测试基础设施 (<= 550 行/文件)
│   ├── scene-dsl/                       # 声明式 SceneSpec -> Web/iOS/Android/macOS 四端原生输入编译器
│   ├── lookalikes/                      # HN-01 ~ HN-16 良性高相似原型 + 配对邻近故障工厂
│   ├── pixel-synth/                     # 零生产耦合 8x8 SSAA 解析超采样 PNG 合成与解析真值直出器
│   ├── contracts/                       # expectFindingContract / expectCleanWithExecutionProof / expectTierIsolation
│   └── browser-pool/                    # [planned W2-1] Worker 级共享 Chromium 池 + 离线内联确定性微字库
├── matrix/                              # [planned W1-3 / W1-4 / W2-1 / W2-2] 110 单元四元组矩阵 (<= 550 行/文件)
│   ├── l0-rails/                        # 6 条导轨规则四元组 + 四端原生解析
│   ├── l0-spacing/                      # 18 条间距/卡片/视口/碰撞/网格/移动端规则四元组 + 四端原生解析
│   ├── l0-optical/                      # 10 条像素光学规则 SSAA 四元组 + 四端原生映射
│   ├── l0-typography/                   # 4 条排版一致性与同列控件视觉高四元组 + 四端原生映射
│   ├── l0-dom-layers/                   # [planned W2-1] 5 条 Web DOM + 3 条多图层 + 4 条扩展 + 双 V 粘连按钮
│   ├── l0-chromium-e2e/                 # [planned W2-1] 消灭 L0/L1 RealChr=0 断层的真实 Chromium 提取矩阵
│   ├── root-cause-e2e/                  # [planned W2-1] 9 条 --root-cause CSS 归因真实 Chromium 采集与优先级决胜
│   ├── l1-guidelines/                   # 12 条 L1 平台指南四元组 + T2 物理边抑制 (含 RTL)
│   ├── l2-specs-tokens/                 # [planned W2-2] 14 个 L2 子域四元组 + 真实 Chromium 提取 + DTCG
│   ├── l3-advisories/                   # [planned W2-2] 20 个 L3 (S1..S10 / 9 craft / consistency) 四元组 + Chromium
│   └── dynamic-attribution/             # [planned W2-2] 5 个动态探针与跨态比较器四元组 + A->B->A' Chromium 状态机
├── optics-gt/                           # [planned W2-1] 真实 Chromium FreeType / CoreText 微切片 vs SSAA 对拍
├── properties/                          # [planned W1-5] L-B 8 类共享性质与蜕变执行器 (MR-1 ~ MR-8)
└── contracts/                           # [planned W1-5 / W2-3 / W2-4] CLI=SDK=MCP 等价、safe-fs、Diff、反橡皮图章门禁
evaluation/
├── ...                                  # 现存四端合成评测引擎 (W1-1 封堵 4 类假通过漏洞)
└── real-corpus/                         # [planned W2-3] GroundTruthManifest v2、A/N/B/A' 四态验证器与二部图匹配器
```

### 7.2 三级 CI 流水线与墙钟预算

依托 `.github/workflows/ci.yml`、`scripts/ci-tests.mjs` 与 `vitest.perf.config.ts` 的既有骨架，在测试规模扩展至 3×–5× 的过程中严守以下三级预算：

| CI 层级 | 触发条件 | 墙钟总预算 | 作业拓扑与核心门禁内容 |
| :--- | :--- | :---: | :--- |
| **Tier 1：PR 快速阻断层** | 每次 `pull_request` / `push` | **`< 2.5 min`**<br>（新增关键路径 P95 `<= 60s`） | 1. **`checks`（Ubuntu, `~35s`）**：`test/architecture-ssot.test.ts` + 反橡皮图章测试 AST 守卫 + `pnpm typecheck` + `pnpm build` + `scripts/sdk-surface.mjs` + `scripts/check-product.mjs` + `pnpm corpus:check` + `scripts/smoke-pack.mjs`；<br>2. **`tests[node]`（Ubuntu, 免装 Chromium, `< 45s`）**：全量纯 Node L-A 四元组、L-B 固定种子 8 类性质、L-C 8×8 SSAA 像素矩阵、L-D 离线四态快照回放（`captureRate = 100%`, `forbiddenFP = 0`）、L-E 接口与安全 I/O 契约；<br>3. **`tests[chromium x 6]`（Ubuntu, 耗时均衡 6 分片, `< 110s`）**：Worker 共享 Chromium 池运行全部 `*.chromium.test.ts` / `*.integration.test.ts`、`evaluation/cli.ts --preset four-platform-scaled` 与产物 CLI `doctor` 冒烟；<br>4. **`macos-native`（`macos-14`, `< 60s`, `[planned W2-4]`）**：执行 `swift test --package-path tools/macos-capture` 跑通 4 套 Swift 采集器单测及 macOS 协议/光学切片验证；<br>5. **`mutation-incremental`（Ubuntu, `< 45s`）**：对 PR 触及的 `src/` 模块运行树外双向 AST 语义变异。 |
| **Tier 2：主干合入与发版层** | 合入 `main` / `v*.*.*` 发布工作流（`.github/workflows/publish.yml`） | **`< 8.0 min`** | - Tier 1 全集（零跳过、零自动重试掩盖首跑失败）；<br>- **`performance`（`pnpm test:perf`）**：`test/performance-gate.ts` 8 个性能场景 × 5 轮 = 40 槽位硬预算（2,000 网格 + 1,200 重叠卡片本地 `< 80ms`、CI `< 250ms`）；<br>- 离线真实 UI Web 语料在真实 Chromium 下的完整重提取核验 + 受影响业务子域全量双向变异扫描。 |
| **Tier 3：夜间模糊与千站飞轮层** | 每日定时 Nightly / RC 发布前巡检 | **`25 ~ 45 min`**<br>（单并行作业硬上限 `30 min`） | - **10,000 随机新种子** L-B 深度蜕变与多预算复合耗尽 Fuzzing，失败自动二分收缩并输出最小可重放 Seed；<br>- **全仓 14 个实质业务子域完整双向 AST 变异矩阵**，输出分模块存活清单驱动测试补强或死代码清理；<br>- `scripts/run-corpus-benchmark.mjs` 扫描 `docs/corpus/sites.json` 活跃站点，监控跨版本分规则告警率分布漂移，将异常样本脱敏导入 L-D 候选复核队列（外网波动绝不阻塞 PR Tier 1）。 |
