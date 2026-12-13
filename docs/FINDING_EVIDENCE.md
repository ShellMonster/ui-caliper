# 如何读懂告警证据与人工复核

一次规则命中只计一条告警。先看测量值和证据缺口，再读规则推断，最后查看有来源的人工结论。即使人工判为设计取舍或误报，原始 ID、顺序、规则、严重度、告警数、评分和 `--fail-on-finding` 行为都保持不变。

## 报告字段

在 `report.json` 的每个视图中查看 `analysis.findings[]`。CLI `--json` 和 Web、移动 MCP 摘要在 `views[].findings[]` 提供相同的证据与复核字段。HTML 和 CLI 文本按 `--lang zh|en` 展示。

| 字段 | 含义 |
| --- | --- |
| `evidence.measurement` | `geometry` 表示几何或尺寸实测，`pixels` 表示像素实测，`pixel-estimate` 表示单帧像素估计，`none` 表示缺少对应实测明细，仍可能有有效偏差。 |
| `evidence.limitations` | 本次采集已知的证据缺口，可同时出现多项。空数组也不能证明产品存在缺陷。 |
| `rule`、`message`、`severity` | 规则及其诊断和告警等级。对照 `spacingMetrics`、`opticalMetrics` 或导轨数据核查推断。 |
| `reviewStatus` | 默认 `unreviewed`，待人工复核。记录了人工结论后为 `reviewed`，包括复核后仍证据不足。 |
| `review` | 仅在人工提供时出现，含分类 `outcome` 和非空来源 `source`。 |

- `offscreen-subject` 表示主体与视口没有面积交集。即使有截图路径，也无法核对该处的原始像素。部分入屏只说明矩形相交。
- `no-saved-screenshot` 表示报告没有关联整页图或该条裁图。分析阶段可能已读取像素。报告根据路径记录判断，不检查文件是否仍在磁盘。
- `static-focus` 表示只有静态裁切风险。需实际聚焦核对描边。建议净距为 3 个逻辑单位，实测 0 时偏差为 −3，实测 3 时偏差为 0。
- `unknown-clearance` 表示 `focus-ring-clipped` 缺少实测净距 `spacingMetrics.measuredPx`，包括 SDK 省略整个 `spacingMetrics` 的情况。此时内核的 `deltaPx: 0` 是未知占位，报告与摘要写为 `null`，文本显示 `—`。非零偏差仍按原值保留。若要表达实测净距等于建议值，请保留实测明细。
- `unverified-clipping` 表示几何溢出量无法证明可见文字被硬裁。核对完整截图、末行和隐藏内容后，再判断是否为设计取舍。新证据不会回填原视口的像素。
- `unverified-icon-overlap` 仅用于 `icon-text-contact` 的负净距。单帧无法还原被遮挡的墨迹，图文实际重叠深度未知。此时 `measurement` 为 `pixel-estimate`，`deltaPx` 保留 `opticalMetrics.iconTextRowGap` 的负号。例如红线 `icon-gap est:-2.5px` 表示疑似重叠约 2.5px。

`icon-text-contact` 的报告和摘要以 `opticalMetrics.iconTextRowGap` 为准。即使 SDK 传入的 `deltaPx` 与同行净距冲突，展示的偏差也采用同行净距。净距为 0 时，`pixels` 和红线 `icon-touch:0px` 表示观察到墨迹紧贴。净距缺失或为非有限数时，报告显示 `none` 和 `unknown-clearance`，`deltaPx` 为 `null`，红线标记为 `icon-gap unknown`。红线单位跟随控件。其他规则即使共用这份光学数据，也按各自的测量项判断。

`deltaPx` 沿用各规则的数值定义。对比度从实测 1.57:1 减去阈值 4.5:1 得到偏差 −2.93，SDK 输入省略 `opticalMetrics` 后仍保留该值和原诊断。卡片边界偏差为相对亮度差乘以 100，折行偏差是行数差。请按规则解读，勿统一当作像素距离或置信度。

### 截图与历史数据的边界

多图层扫描可能将同一张合成截图用于基底和浮层。控件树按层拆分后，截图中重叠区域的像素仍可能来自上层。`pixels` 只说明测量使用了像素，无法证明像素归属。请用浮层关闭时的独立截图核对底层控件。

旧版焦点环告警曾以固定的 `measuredPx: 0` 和 `deltaPx: 2` 占位。重写报告保留历史字段，不从旧占位推算真实净距。跨版本统计前请核对采集版本，必要时重新测量。

## 在 SDK 中记录一次人工复核

先按扫描批次、目标、视口和图层选定视图，再按 ID 定位。不同视图可复用同一编号。以下示例假设复核记录已确认某段摘要采用末行渐隐。

```ts
import { toReportFinding, writeScanReportFiles, type FindingReview, type PageScanResult } from 'ui-caliper';

async function recordReview(view: PageScanResult, id: string, outDir: string) {
  const finding = view.analysis.findings.find(f => f.id === id);
  if (!finding) throw new Error('Finding not found in this view');

  const review: FindingReview = {
    outcome: 'design-tradeoff',
    source: 'QA-42 · 复核记录第 3 项，完整截图与摘要设计稿一致',
  };
  const reviewed = { ...finding, review };
  const findings = view.analysis.findings.map(f => f === finding ? reviewed : f);
  const report = await writeScanReportFiles(
    [{ ...view, analysis: { ...view.analysis, findings } }], outDir, { lang: 'zh' },
  );
  if (report.errors.length) throw new Error(report.errors.join('\n'));
  return toReportFinding(reviewed, view);
}
```

`outcome` 可取 `confirmed-defect`（真实缺陷）、`design-tradeoff`（设计取舍）、`false-positive`（误报）、`capture-error`（采集错误）或 `insufficient-evidence`（证据不足）。未知分类、缺失或空白来源会导致报告生成报错。来源由调用方负责核实，HTML 以转义文本展示。

示例只写选定视图。请使用独立输出目录，并保留对应的 `screenshots/` 相对路径。报告写入器不复制图片。扫描 API 返回原始结果，可用 `toReportFinding(finding, view)` 得到与报告一致的单条记录。后续扫描不会自动沿用人工结论。
