# 性能验收

先安装锁定依赖和对应的 Chromium。记录提交、环境和负载，避免在同一台机器上同时启动其他测试或构建。

```sh
git rev-parse HEAD
node -v && pnpm -v && uptime
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm test
```

## 默认门槛

`pnpm test` 和 `pnpm exec vitest run` 走同一份 [Vitest 配置](../vitest.config.ts)。CI、发布验证和 prepublishOnly 均沿用 `pnpm test`。Vitest 按 `sequence.groupOrder` 等待每组结束，依次运行 rails、spacing-and-mobile-rules、browser.integration 三个原文件，之后并行运行其余文件。最后一组沿用 Vitest 默认发现规则并排除上述文件。这样每条测试只注册一次，新文件也会自动进入并行组。

隔离单位是文件。同文件的功能用例也占用串行时间，尤其是 Chromium 集成测试。其他进程、系统调度、GC 和硬件差异仍可能影响墙钟耗时。各文件沿用原用例顺序和输入，没有额外预热、择优或失败重试。

| 场景 | 输入及核验 | 本地 | CI |
| --- | --- | ---: | ---: |
| `rails.grid`、`combined.grid` | 250 行 × 8 列，2,000 个判定、8,000 条对齐边、0 条问题 | < 80 ms | < 250 ms |
| `rails.dense`、`combined.dense` | 1,200 张密集重叠卡片，1,200 个判定、4,800 条对齐边、300 条保留问题，联合分析须含 `element-overlap` | < 80 ms | < 250 ms |
| `browser.virtual` | 400 个隐藏节点、200 个虚拟项，剪枝有效、实际采样 1–20 项、原子少于 60，保留规则、导航失败、截图和报告校验 | < 50 ms | < 50 ms |

合成数据沿用原来的 `process.env.CI` 真值判断，本地复测应取消该变量，字符串 `false` 也是真值。每个样本独立断言严格小于预算，等于预算即失败。软断言允许记录同一用例的下一段，任何断言失败仍会使 Vitest 非零退出。

## 复测与读数

```sh
pnpm test:perf
pnpm test:perf --reporter=json > perf.json
pnpm test test/rails.test.ts -t 'scales cleanly'
pnpm exec vitest run test/browser.integration.test.ts -t 'caps div virtual lists'
pnpm exec vitest list --json=test-list.json
```

[五轮基准](../vitest.perf.config.ts)用五个 Vitest 项目串行执行同三条计时用例，每轮按文件隔离，首轮计入。只筛选这三条，Vitest 会将其余用例标为 skipped。完整验收仍须跑默认命令。定向和五轮运行缺少同文件前序功能用例的影响，宜在相同入口下比较。

### 完整性与筛选

- `pnpm test:perf` 固定要求 `round-1` 至 `round-5` 每轮各有五个场景，每个场景恰好一次。即使指定文件、`-t`、`--project` 或更换报告器，缺轮、错轮、漏样、重复或失败都会使进程非零退出。只选 rails 会得到 10/25。
- `pnpm test` 和 `pnpm exec vitest run` 全量运行时，按[固定清单](../test/performance-gate.ts)核对 5 个唯一场景。即使 Vitest 未发现整份计时文件，分母仍为 5。仅缺 rails 或 spacing 时为 3/5，仅缺 browser 时为 4/5，均非零退出。
- 显式按文件、`-t` 或 `--project` 定向运行时，仅核对所选范围。单选 rails 计时用例预期 2 个样本，单选普通功能用例无需样本。`vitest list` 只收集清单。文件筛选读取 Vitest 3 运行时的内部字段 `filenamePattern`，升级 Vitest 时可用 `pnpm test test/performance-gate.test.ts` 检查筛选行为和缺文件反证。该[回归测试](../test/performance-gate.test.ts)在临时目录运行真实 Vitest CLI，使用合成样本，不重复压测。
- [用例结束时](../test/performance.ts)核对场景清单，漏样和重复会在 Vitest JSON 中显示为断言失败。所有项目共用[同一个插件](../test/performance-reporter.ts)，在 Vitest 解析报告器选项后注册一次。运行结束时，默认报告与 JSON 共用同一份校验结果。JSON 模式下，失败汇总和缺失项写入 stderr，stdout 保留原生 JSON。**自动化必须检查命令退出码**。整份文件或整轮未运行时，JSON 的 `success` 可能为 `true`，它只反映 Vitest 实际运行的测试结果。

默认报告中的 `[perf]` 记录 Node、Vitest、Playwright、平台、逻辑 CPU 数和 CI 状态。每个样本含场景、项目、`analysisTimeMs`、`budgetMs`、采样时的一分钟系统负载 `load1m`、原子/判定/问题数及通过状态。负载是系统近期平均值，无法据此推算某个样本被抢占的时间。浏览器另列 DOM 提取耗时、访问、剪枝和虚拟项计数。使用 Vitest JSON reporter 时可从 `assertionResults[].meta.measurements` 读取计时数据，并检查用例最终状态。

- 导轨计时来自 `analyzeRailGrid`。联合及浏览器场景读取流水线累计的导轨、间距和 DOM 规则耗时。这些场景没有浮层。输入构造、Chromium 启动、导航、DOM 提取、截图、像素光学和报告写入均在预算之外。Vitest 的用例总耗时另列。
- 报告以预期样本数为分母，只有唯一且通过的样本计入分子。浏览器样本还要求整条集成用例成功。五轮报告只对各轮恰有一个样本的场景给出通过数、中位数和最小至最大值，超预算样本也参与统计。中位数仅供诊断。
- 修改调度时，可在基线和候选版本各运行一次 `vitest list`，比较排序后的相对文件路径与完整名称，忽略新增的项目名。保留首次验收的完整输出与退出码。若要比较版本，在相同环境交替测量，单独记录外部负载和异常。

## 首次验收记录

2026-12-13，基于 `12f4464` 的调度改动。macOS arm64，18 个逻辑 CPU，Node v26.13.1、pnpm 12.16.1、Vitest 3.2.7、Playwright 1.64.0，未设 CI。五轮基准与一次全量验收先后运行，采样时一分钟负载分别为 48.41–51.81 和 43.97–46.49。机器同时有其他任务，本次仅验证门槛和记录机制，无法推断算法提速或外部抢占概率。

| 场景 | 五轮原始分析耗时（ms） | 中位数（ms） | 范围（ms） | 全量验收（ms） |
| --- | --- | ---: | --- | ---: |
| rails.grid | 15.55, 14.08, 14.76, 18.42, 14.15 | 14.76 | 14.08–18.42 | 9.76 |
| rails.dense | 9.78, 9.50, 10.67, 11.92, 10.33 | 10.33 | 9.50–11.92 | 11.75 |
| combined.grid | 20.71, 24.30, 37.77, 25.08, 23.29 | 24.30 | 20.71–37.77 | 17.23 |
| combined.dense | 13.53, 15.17, 17.09, 14.57, 16.00 | 15.17 | 13.53–17.09 | 15.65 |
| browser.virtual | 7.07, 6.72, 6.74, 7.92, 6.43 | 6.74 | 6.43–7.92 | 6.85 |

独立基准通过 25/25 个样本。全量验收通过 5/5 个样本及 16 个文件的 375/375 条用例，文件与用例名清单逐项匹配基线。总耗时 89.98 秒，其中串行的浏览器文件占 21.76 秒。两种入口下浏览器均访问 242 个节点、剪枝 198 处、采样 4 项、提取 21 个原子并报告 8 条问题。

在临时目录用合成结果分别触发严格预算边界（80、250、50 ms）、缺少重叠规则和五轮缺样，命令均以 1 退出。首段超时后仍记录第二段的独立结果。

## 完整性回归记录

2026-12-13，基于 `de55d91`。macOS 27.2 arm64，Apple M5 Pro，18 个逻辑 CPU，Node v26.13.1、pnpm 12.16.1、Vitest 3.2.7、Playwright 1.64.0，未设 CI。临时副本沿用锁定依赖，每次只改表中指定条件，使用真实 CLI，逐次解析 JSON 标准输出。

| 条件 | 观察结果 | 退出码 |
| --- | --- | ---: |
| 基线 `pnpm test:perf test/rails.test.ts -t 'scales cleanly' --reporter=json` | 仅 10 个样本 | 0 |
| 修复后同样筛选，分别用默认和 JSON 报告器 | 10/25，列出缺失的 15 项 | 均为 1 |
| 五轮 JSON 只选 `--project round-3` | 5 个样本，缺 4 轮 | 1 |
| 五轮 JSON 仅在第 3 轮去掉 `rails.dense` | 24 个样本，1 条用例失败 | 1 |
| 仅第 2 轮重复 `rails.dense`，分别用默认和 JSON 报告器 | 26 个样本，重复项未计入通过数，JSON 有 1 条用例失败 | 均为 1 |
| 五轮 JSON 把第 5 个项目改名为 `round-6` | 共 25 个样本，逐项报告缺失第 5 轮和多出第 6 轮 | 1 |
| 五轮 JSON 仅将第 1 轮 `rails.dense` 预算设为 0 | 收齐 25 个样本，指定样本失败 | 1 |
| 默认全套移除 `rails.dense` 计时点 | 4/5，374 条通过，1 条失败 | 1 |

以上反证中还出现了独立的超时。重复样本的默认报告中 `combined.grid` 用时 82.84 ms，最终为 23/25。错轮和人为超预算的两次运行分别另有 4 个和 8 个超预算样本，最高 310.29 ms。保留这些失败，不重跑择优。

未注入故障的工作树依次执行以下命令，各跑一次，退出码均为 0。

| 入口 | 结果 | 采样时一分钟负载 |
| --- | --- | --- |
| `pnpm test` | 16 个文件，375/375 条通过，5/5 个样本，87.08 秒 | 55.63–56.39 |
| `pnpm test:perf` | 15/15 条通过，25/25 个样本，15.96 秒 | 34.19–38.98 |
| `pnpm test:perf --reporter=json` | JSON 可解析，15/15 条通过，25 个项目与场景组合各一次 | 37.19–39.77 |

排序后的相对文件路径、完整测试名和项目名与基线逐项一致。普通入口按文件运行 rails 通过 19 条，按名称单选计时用例通过 2/2 个样本，单选功能用例仅运行 1 条且无需计时样本。
