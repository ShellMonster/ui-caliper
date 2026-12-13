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
pnpm test test/rails.test.ts -t 'scales cleanly'
pnpm exec vitest run test/browser.integration.test.ts -t 'caps div virtual lists'
pnpm exec vitest list --json=test-list.json
```

[五轮基准](../vitest.perf.config.ts)用五个 Vitest 项目串行执行同三条计时用例，每轮按文件隔离，首轮计入。只筛选这三条，Vitest 会将其余用例标为 skipped。完整验收仍须跑默认命令。定向和五轮运行缺少同文件前序功能用例的影响，宜在相同入口下比较。

默认报告中的 `[perf]` 记录 Node、Vitest、Playwright、平台、逻辑 CPU 数和 CI 状态。每个样本含场景、项目、`analysisTimeMs`、`budgetMs`、采样时的一分钟系统负载 `load1m`、原子/判定/问题数及通过状态。负载是系统近期平均值，无法据此推算某个样本被抢占的时间。浏览器另列 DOM 提取耗时、访问、剪枝和虚拟项计数。使用 Vitest JSON reporter 时可从 `assertionResults[].meta.measurements` 读取计时数据，并检查用例最终状态。

- 导轨计时来自 `analyzeRailGrid`。联合及浏览器场景读取流水线累计的导轨、间距和 DOM 规则耗时。这些场景没有浮层。输入构造、Chromium 启动、导航、DOM 提取、截图、像素光学和报告写入均在预算之外。Vitest 的用例总耗时另列。
- 默认报告汇总实际记录的成功样本数，完整运行预期 5 个。浏览器样本还要求整条集成用例成功。五轮报告按场景给出通过数、中位数和最小至最大值，超预算样本也参与统计。缺轮、重复或任一用例失败都会非零退出，中位数仅供诊断。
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
