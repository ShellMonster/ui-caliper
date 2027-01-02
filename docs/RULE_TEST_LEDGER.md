# `ui-caliper` 110 检测单元覆盖台账（Rule & Capability Test Ledger）

本台账跟踪 `ui-caliper` 全量 **110 个权威检测单元**（**50 条 L0 规则 + 12 条 L1 平台指南 + 14 个 L2 规格与 Token 子域 + 20 个 L3 设计建议与跨视图共识 + 9 条 `--root-cause` CSS 根因归因 + 5 个动态探针与跨态/回归 Diff**）的平台适用范围与自动化测试静态提及状态。测试架构、五证标准与双架构师收口策略见 [`docs/TESTING_ARCHITECTURE.md`](./TESTING_ARCHITECTURE.md)。

> [!NOTE]
> **台账判读与诚实口径约定**：
> - **唯一权威平台适用源**：L0 50 条规则的适用平台直接提取自 `src/core/rule-catalog.ts`（`RULE_CATALOG`）；L1 12 条指南直接提取自 `src/core/guideline-catalog.ts`（`GUIDELINE_CATALOG`）；L2 / L3 / `--root-cause` / 动态探针按 `scripts/report-test-metrics.mjs` 权威能力矩阵标注。
> - **不适用平台严禁虚标**：对于某单元在架构上不适用的平台（例如移动专属 `safe-area-violation` / `touch-target-too-small` 之于 Web / macOS、Android/iOS 专属 L1 之于 Web / macOS、Web-workspace 专属 L3 `craft` 之于 macOS、离线 DTCG 编译器 `dtcg-tokens-import` 之于 Chromium/原生解析器），表中明确标注 `N/A`，绝不将负断言或同文件混放计入覆盖率分子或分母。
> - **静态提及 ≠ 用例级动态执行证明**：下方自动生成表统计的是剥离注释后的**文件级静态提及（受平台适用性过滤）**，用于实时发现覆盖盲区与防止台账/路径腐化；用例级五证完备度与双向变异杀死证据仍须通过对应行为测试、`evaluation/real-corpus/` 四态回放与 `scripts/verify-mutations.mjs` 独立核验。
> - **零幽灵路径保证**：表中全部代表测试路径均由脚本直接从磁盘现存 `test/**/*.test.ts` 确定性选取并由 `test/architecture-ssot.test.ts` 强制校对同步，彻底消除历史已删路径。

---

<!-- BEGIN AUTO-GENERATED METRICS -->
> 本区块由 `node scripts/report-test-metrics.mjs --sync-docs` 自动同步，并由 `test/architecture-ssot.test.ts` 通过 `--check-docs` 强制一致。
> **诚实口径声明**：下表所有计数均为**文件级静态提及（已剥离注释，并严格按权威平台适用性掩码过滤）**，不适用平台明确显示 `N/A`、绝不将跨端负断言或同文件混放误计为正向覆盖；同时不代表用例级动态执行证明或双向变异通过证明。

## 0. 全局 110 检测单元分族实时适用汇总

- 权威检测单元总数：**110** | 测试文件静态提及：**110/110** | Web Chromium 适用静态提及：**99/99** | 原生解析器适用静态提及：**71/71**（Android **66/66**、iOS **65/65**、macOS **62/62**）

| 单元分族 | 总数 | 测试静态提及 | Web Chromium (`命中/适用`) | Android 解析 (`命中/适用`) | iOS 解析 (`命中/适用`) | macOS 解析 (`命中/适用`) |
| :--- | ---: | ---: | :---: | :---: | :---: | :---: |
| L0-Core | 46 | 46/46 | 44/44 | 40/40 | 40/40 | 39/39 |
| L0-Extended | 4 | 4/4 | 4/4 | N/A | N/A | N/A |
| L1-Guidelines | 12 | 12/12 | 5/5 | 5/5 | 4/4 | 4/4 |
| L2-Specs-Tokens | 14 | 14/14 | 12/12 | 13/13 | 13/13 | 12/12 |
| L3-Advisories | 20 | 20/20 | 20/20 | 7/7 | 7/7 | 6/6 |
| Root-Cause | 9 | 9/9 | 9/9 | N/A | N/A | N/A |
| Dynamic-Diff | 5 | 5/5 | 5/5 | 1/1 | 1/1 | 1/1 |

## 1. 全量 110 检测单元实时适用与静态提及明细（`001` – `110`）

| # | 检测单元 ID | 分族 | 归属模块 | 权威适用平台 | 测试文件提及 | Web Chromium 提及 | 原生解析提及 (`And / iOS / Mac`) | 现存代表测试路径 |
| :-: | :--- | :--- | :--- | :---: | ---: | :---: | :---: | :--- |
| `001` | `x-rail-left-drift` | L0-Core | `core/rails` | Web/iOS/And/Mac | 42 | 10 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/android-protocol-recovery.test.ts`, `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts` |
| `002` | `x-rail-right-drift` | L0-Core | `core/rails` | Web/iOS/And/Mac | 20 | 7 | ✓ / ✓ / ✓ | `test/matrix/adapters-web/redline-badge-mirror.chromium.test.ts`, `test/matrix/l0-rails/x-rails.test.ts` |
| `003` | `y-rail-row-misalign` | L0-Core | `core/rails` | Web/iOS/And/Mac | 21 | 8 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/adapters-web/redline-badge-mirror.chromium.test.ts` |
| `004` | `y-rail-card-top-drift` | L0-Core | `core/rails` | Web/iOS/And/Mac | 3 | 1 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/icon-text-and-card-rails.chromium.test.ts`, `test/matrix/l0-rails/card-y-rails.test.ts` |
| `005` | `y-rail-card-bottom-drift` | L0-Core | `core/rails` | Web/iOS/And/Mac | 3 | 1 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/icon-text-and-card-rails.chromium.test.ts`, `test/matrix/l0-rails/card-y-rails.test.ts` |
| `006` | `row-height-inconsistent` | L0-Core | `core/rails` | Web/iOS/And/Mac | 23 | 10 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/adapters-web/redline-badge-mirror.chromium.test.ts` |
| `007` | `sibling-gap-inconsistent` | L0-Core | `core/rules` | Web/iOS/And/Mac | 29 | 9 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/l0-spacing/gaps-blocks-heading.test.ts` |
| `008` | `block-gap-collapsed` | L0-Core | `core/rules` | Web/iOS/And/Mac | 13 | 6 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/gaps-blocks-heading.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-geometry-and-desktop-stretch.test.ts` |
| `009` | `heading-proximity-violation` | L0-Core | `core/rules` | Web/iOS/And/Mac | 8 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/gaps-blocks-heading.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-geometry-and-desktop-stretch.test.ts` |
| `010` | `card-padding-asymmetry` | L0-Core | `core/rules` | Web/iOS/And/Mac | 16 | 8 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/card-padding.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-geometry-and-desktop-stretch.test.ts` |
| `011` | `card-padding-vertical-asymmetry` | L0-Core | `core/rules` | Web/iOS/And/Mac | 15 | 9 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/card-padding.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-geometry-and-desktop-stretch.test.ts` |
| `012` | `card-padding-inconsistent` | L0-Core | `core/rules` | Web/iOS/And/Mac | 15 | 5 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/l0-spacing/card-padding.test.ts` |
| `013` | `viewport-margin-asymmetry` | L0-Core | `core/rules` | Web/iOS/And/Mac | 9 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/viewport-grid-center-stretch.chromium.test.ts`, `test/matrix/l0-spacing/viewport-and-center.test.ts` |
| `014` | `viewport-edge-flush` | L0-Core | `core/rules` | Web/iOS/And/Mac | 13 | 6 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-spacing/viewport-and-center.test.ts` |
| `015` | `element-overlap` | L0-Core | `core/rules` | Web/iOS/And/Mac | 68 | 26 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/adapters-native/ios-protocol-recovery.test.ts` |
| `016` | `element-crowded` | L0-Core | `core/rules` | Web/iOS/And/Mac | 32 | 13 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-dom-layers/extended-and-glued.chromium.test.ts` |
| `017` | `content-clipped-or-overflow` | L0-Core | `core/rules` | Web/iOS/And/Mac | 36 | 16 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `018` | `grid-column-width-drift` | L0-Core | `core/rules` | Web/iOS/And/Mac | 6 | 1 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/viewport-grid-center-stretch.chromium.test.ts`, `test/matrix/l0-spacing/grid-form-stretch.test.ts` |
| `019` | `container-center-drift` | L0-Core | `core/rules` | Web/iOS/And/Mac | 6 | 1 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/viewport-grid-center-stretch.chromium.test.ts`, `test/matrix/l0-spacing/viewport-and-center.test.ts` |
| `020` | `form-label-control-misalign` | L0-Core | `core/rules` | Web/iOS/And/Mac | 13 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/grid-form-stretch.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-forms-grid-and-popover-gap.test.ts` |
| `021` | `responsive-stretch-overflow` | L0-Core | `core/rules` | Web/Mac | 7 | 1 | N/A / N/A / ✓ | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/l0-chromium-e2e/viewport-grid-center-stretch.chromium.test.ts` |
| `022` | `safe-area-violation` | L0-Core | `core/rules` | iOS/And | 18 | N/A | ✓ / ✓ / N/A | `test/matrix/l0-spacing/mobile-and-grid.test.ts`, `test/contracts/report-metrics-accuracy.test.ts` |
| `023` | `touch-target-too-small` | L0-Core | `core/rules` | iOS/And | 23 | N/A | ✓ / ✓ / N/A | `test/matrix/adapters-native/ios-protocol-recovery.test.ts`, `test/matrix/l0-spacing/mobile-and-grid.test.ts` |
| `024` | `spacing-off-grid` | L0-Core | `core/rules` | Web/iOS/And/Mac | 8 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-spacing/mobile-and-grid.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-forms-grid-and-popover-gap.test.ts` |
| `025` | `pill-text-vertical-asymmetry` | L0-Core | `core/optical` | Web/iOS/And/Mac | 29 | 9 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `026` | `pill-group-text-padding-drift` | L0-Core | `core/optical` | Web/iOS/And/Mac | 14 | 5 | ✓ / ✓ / ✓ | `test/matrix/l0-optical-deep/multiscript-centroid-and-peers.test.ts`, `test/matrix/l0-optical-deep/optical-v1-mutation-guards.test.ts` |
| `027` | `pill-text-horizontal-asymmetry` | L0-Core | `core/optical` | Web/iOS/And/Mac | 21 | 9 | ✓ / ✓ / ✓ | `test/matrix/l0-optical-deep/sdf-contour-wall-and-bleed.test.ts`, `test/matrix/l0-optical/pill-asymmetry.test.ts` |
| `028` | `icon-text-misalign` | L0-Core | `core/optical` | Web/iOS/And/Mac | 8 | 2 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/icon-text-and-card-rails.chromium.test.ts`, `test/matrix/l0-optical-deep/sdf-contour-wall-and-bleed.test.ts` |
| `029` | `icon-text-gap-drift` | L0-Core | `core/optical` | Web/iOS/And/Mac | 7 | 2 | ✓ / ✓ / ✓ | `test/matrix/l0-chromium-e2e/icon-text-and-card-rails.chromium.test.ts`, `test/matrix/l0-optical/icon-text.test.ts` |
| `030` | `icon-text-contact` | L0-Core | `core/optical` | Web/iOS/And/Mac | 5 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-optical/icon-text.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-optical-and-l1-typography.test.ts` |
| `031` | `field-text-optical-drift` | L0-Core | `core/optical` | Web/iOS/And/Mac | 12 | 5 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-optical-deep/sdf-contour-wall-and-bleed.test.ts` |
| `032` | `field-group-text-inset-drift` | L0-Core | `core/optical` | Web/iOS/And/Mac | 9 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-optical-deep/multiscript-centroid-and-peers.test.ts`, `test/matrix/l0-optical/field-and-surface.test.ts` |
| `033` | `low-contrast-text` | L0-Core | `core/optical` | Web/iOS/And/Mac | 77 | 34 | ✓ / ✓ / ✓ | `test/matrix/l0-optical-deep/optical-v1-mutation-guards.test.ts`, `test/matrix/l0-optical-deep/optical-v2-apca-halo-action-centroid.test.ts` |
| `034` | `surface-boundary-invisible` | L0-Core | `core/optical` | Web/iOS/And/Mac | 11 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-optical-deep/dark-glare-and-card-surface.test.ts`, `test/matrix/l0-optical/field-and-surface.test.ts` |
| `035` | `control-unexpected-wrap` | L0-Core | `core/rules` | Web | 15 | 7 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `036` | `horizontal-page-overflow` | L0-Core | `core/rules` | Web | 15 | 5 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `037` | `table-header-cell-misalign` | L0-Core | `core/rules` | Web | 6 | 4 | N/A / N/A / N/A | `test/matrix/l0-dom-layers/web-dom-rules.chromium.test.ts`, `test/legacy-split/browser/codex-h1-h8-regressions.chromium.test.ts` |
| `038` | `image-aspect-distortion` | L0-Core | `core/rules` | Web | 15 | 7 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `039` | `focus-ring-clipped` | L0-Core | `core/rules` | Web | 14 | 6 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/dynamic-focus-probe-pixels-and-union.test.ts` |
| `040` | `popover-anchor-misalign` | L0-Core | `core/rules` | Web/iOS/And/Mac | 13 | 5 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/cross-platform-protocol-parity.test.ts`, `test/matrix/l0-dom-layers/layers-e2e.chromium.test.ts` |
| `041` | `popover-anchor-gap` | L0-Core | `core/rules` | Web/iOS/And/Mac | 8 | 4 | ✓ / ✓ / ✓ | `test/matrix/l0-dom-layers/layers-e2e.chromium.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-forms-grid-and-popover-gap.test.ts` |
| `042` | `popover-viewport-overflow` | L0-Core | `core/rules` | Web/iOS/And/Mac | 14 | 3 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-dom-layers/layers-e2e.chromium.test.ts` |
| `043` | `peer-font-size-drift` | L0-Core | `core/rules` | Web/iOS/And/Mac | 12 | 5 | ✓ / ✓ / ✓ | `test/matrix/l0-typography/peer-drift-and-heading.test.ts`, `test/matrix/mutation-killers/diff-core-killers.test.ts` |
| `044` | `heading-size-inversion` | L0-Core | `core/rules` | Web/iOS/And/Mac | 9 | 1 | ✓ / ✓ / ✓ | `test/matrix/l0-typography/peer-drift-and-heading.test.ts`, `test/v0100-pr1-review-fixes.integration.test.ts` |
| `045` | `text-line-box-cramped` | L0-Core | `core/rules` | Web/iOS/And/Mac | 12 | 6 | ✓ / ✓ / ✓ | `test/matrix/l0-typography/line-box-and-column-height.test.ts`, `test/v0100-pr1-review-fixes.integration.test.ts` |
| `046` | `column-control-height-inconsistent` | L0-Core | `core/rules` | Web/iOS/And/Mac | 10 | 3 | ✓ / ✓ / ✓ | `test/matrix/l0-typography/line-box-and-column-height.test.ts`, `test/matrix/tianmu-phase-a/phase-a-core.test.ts` |
| `047` | `sibling-text-occluded` | L0-Extended | `core/rules` | Web | 8 | 3 | N/A / N/A / N/A | `test/matrix/l0-dom-layers/extended-and-glued.chromium.test.ts`, `test/matrix/tianmu-phase-d/phase-d-provenance-diff.test.ts` |
| `048` | `empty-chart-canvas` | L0-Extended | `core/rules` | Web | 9 | 5 | N/A / N/A / N/A | `test/matrix/l0-dom-layers/extended-and-glued.chromium.test.ts`, `test/matrix/runtime-interfaces-w4/url-sanitize-and-diff-provenance-phase-d.test.ts` |
| `049` | `token-mid-break` | L0-Extended | `core/rules` | Web | 10 | 3 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-dom-layers/extended-and-glued.chromium.test.ts` |
| `050` | `sticky-column-mid-clip` | L0-Extended | `core/rules` | Web | 7 | 4 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts`, `test/matrix/l0-dom-layers/extended-and-glued.chromium.test.ts` |
| `051` | `compact-body-margin` | L1-Guidelines | `core/rules` | And | 6 | N/A | ✓ / N/A / N/A | `test/matrix/l1-guidelines/mobile-guidelines.test.ts`, `test/matrix/l2-specs-tokens/page-margin.test.ts` |
| `052` | `web-target-size-minimum` | L1-Guidelines | `core/rules` | Web | 11 | 2 | N/A / N/A / N/A | `test/matrix/l1-guidelines/web-guidelines.test.ts`, `test/matrix/runtime-interfaces-w4/cli-coverage-output-and-subcommands-edgecases.test.ts` |
| `053` | `android-touch-target-spacing` | L1-Guidelines | `core/rules` | And | 6 | N/A | ✓ / N/A / N/A | `test/matrix/l1-guidelines/mobile-guidelines.test.ts`, `test/matrix/web-scan-runner-node/target-guidelines-web-and-icon-boundaries.test.ts` |
| `054` | `ios-layout-margins` | L1-Guidelines | `core/rules` | iOS | 4 | N/A | N/A / ✓ / N/A | `test/matrix/l1-guidelines/mobile-guidelines.test.ts`, `test/contracts/report-metrics-accuracy.test.ts` |
| `055` | `macos-pointer-target-size` | L1-Guidelines | `core/rules` | Mac | 6 | N/A | N/A / N/A / ✓ | `test/matrix/l1-guidelines/macos-and-cross-platform-guidelines.test.ts`, `test/matrix/web-scan-runner-node/target-guidelines-web-and-icon-boundaries.test.ts` |
| `056` | `web-minimum-readable-font-size` | L1-Guidelines | `core/rules` | Web | 4 | 1 | N/A / N/A / N/A | `test/matrix/l0-chromium-e2e/l1-typography-and-height.chromium.test.ts`, `test/matrix/l1-guidelines/web-guidelines.test.ts` |
| `057` | `prose-line-height-and-measure` | L1-Guidelines | `core/rules` | Web | 5 | 2 | N/A / N/A / N/A | `test/matrix/l1-guidelines/web-guidelines.test.ts`, `test/v0100-pr1-review-fixes.integration.test.ts` |
| `058` | `ios-hig-typography-minimum` | L1-Guidelines | `core/rules` | iOS | 3 | N/A | N/A / ✓ / N/A | `test/matrix/l1-guidelines/mobile-guidelines.test.ts`, `test/v0100-pr2-native-and-heights.test.ts` |
| `059` | `material3-typography-minimum` | L1-Guidelines | `core/rules` | And | 5 | N/A | ✓ / N/A / N/A | `test/matrix/l1-guidelines/mobile-guidelines.test.ts`, `test/contracts/report-metrics-accuracy.test.ts` |
| `060` | `macos-hig-typography-minimum` | L1-Guidelines | `core/rules` | Mac | 4 | N/A | N/A / N/A / ✓ | `test/matrix/l1-guidelines/macos-and-cross-platform-guidelines.test.ts`, `test/matrix/macos-and-native-w4/macos-l0-optical-and-l1-typography.test.ts` |
| `061` | `inline-control-visual-height-range` | L1-Guidelines | `core/rules` | Web/iOS/And/Mac | 7 | 1 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/ios-protocol-recovery.test.ts`, `test/matrix/l0-chromium-e2e/l1-typography-and-height.chromium.test.ts` |
| `062` | `icon-control-accessible-name` | L1-Guidelines | `core/rules` | Web/iOS/And/Mac | 8 | 1 | ✓ / ✓ / ✓ | `test/matrix/adapters-native/macos-protocol-security.test.ts`, `test/matrix/l1-guidelines/macos-and-cross-platform-guidelines.test.ts` |
| `063` | `rules[].pageMargin` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 20 | 4 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l1-guidelines/mobile-guidelines.test.ts` |
| `064` | `designTokens` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 22 | 4 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/dtcg-compile-nearest-and-proofs.test.ts`, `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts` |
| `065` | `conventions.drawerActions` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 11 | 2 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-action-and-forms.test.ts` |
| `066` | `conventions.modalActions` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 8 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-action-and-forms.test.ts` |
| `067` | `conventions.formLabels` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 12 | 4 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-action-and-forms.test.ts` |
| `068` | `conventions.typographyRoles` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 11 | 3 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-typo-and-heights.test.ts` |
| `069` | `conventions.controlHeights` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 13 | 3 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-e2e.chromium.test.ts` |
| `070` | `conventions.siblingSpacing` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 14 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `071` | `conventions.maxTextLines` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 12 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-dark-width-proofs.test.ts` |
| `072` | `conventions.edgeToEdgeSurfaces` | L2-Specs-Tokens | `core/tokens` | iOS/And | 7 | N/A | ✓ / ✓ / N/A | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-spacing-lines-edge.test.ts` |
| `073` | `conventions.darkSurfaceSlots` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 11 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-dark-width-proofs.test.ts` |
| `074` | `conventions.equalWidthGroups` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 9 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-tokens-deep/spec-and-tokens-schema-defense.test.ts`, `test/matrix/l2-specs-tokens/conventions-dark-width-proofs.test.ts` |
| `075` | `passedProofs` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 29 | 2 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `076` | `dtcg-tokens-import` | L2-Specs-Tokens | `core/tokens` | Web/iOS/And/Mac | 13 | N/A | N/A / N/A / N/A | `test/matrix/dynamic-tokens-deep/dtcg-compile-nearest-and-proofs.test.ts`, `test/matrix/l2-specs-tokens/tokens-and-dtcg.test.ts` |
| `077` | `S1` | L3-Advisories | `core/advisories` | Web | 11 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-color-structure-typography-edges.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts` |
| `078` | `S2` | L3-Advisories | `core/advisories` | Web | 7 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `079` | `S3` | L3-Advisories | `core/advisories` | Web | 8 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-color-structure-typography-edges.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts` |
| `080` | `S4` | L3-Advisories | `core/advisories` | Web | 8 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `081` | `S5` | L3-Advisories | `core/advisories` | Web | 6 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-typography-and-slop-deep.test.ts` |
| `082` | `S6` | L3-Advisories | `core/advisories` | Web | 6 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-color-structure-typography-edges.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `083` | `S7` | L3-Advisories | `core/advisories` | Web | 5 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-typography-and-slop-deep.test.ts` |
| `084` | `S8` | L3-Advisories | `core/advisories` | Web | 6 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-typography-and-slop-deep.test.ts` |
| `085` | `S9` | L3-Advisories | `core/advisories` | Web | 7 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-color-structure-typography-edges.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `086` | `S10` | L3-Advisories | `core/advisories` | Web | 7 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-color-structure-typography-edges.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts` |
| `087` | `peer-filter-label-inconsistency` | L3-Advisories | `core/advisories` | Web | 12 | 6 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `088` | `kpi-orphan-last-row` | L3-Advisories | `core/advisories` | Web | 11 | 4 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `089` | `desktop-primary-nav-ellipsis` | L3-Advisories | `core/advisories` | Web | 11 | 4 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `090` | `type-scale-sprawl` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 8 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-typography-and-slop-deep.test.ts` |
| `091` | `workspace-heading-body-scale-imbalance` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 7 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-typography-and-slop-deep.test.ts` |
| `092` | `control-font-proportion-imbalance` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 13 | 2 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `093` | `vertical-rhythm-gap-outlier` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 10 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `094` | `mobile-list-row-boxed-control-bloat` | L3-Advisories | `core/advisories` | Web/iOS/And | 8 | 1 | ✓ / ✓ / N/A | `test/matrix/dynamic-advisories-w4/advisories-cooccurrence-surface-and-craft-deep.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts` |
| `095` | `dark-icon-glare-patch` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 7 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts`, `test/matrix/dynamic-advisories-w4/advisories-craft-layout-mutation-matrix.test.ts` |
| `096` | `cross-view-action-bar-inconsistency` | L3-Advisories | `core/advisories` | Web/iOS/And/Mac | 3 | 1 | ✓ / ✓ / ✓ | `test/matrix/l3-advisories/consistency-and-cli.test.ts`, `test/matrix/macos-and-native-w4/macos-l2-conventions-and-l3-craft.test.ts` |
| `097` | `flex-min-width-auto-overflow` | Root-Cause | `core/dynamic` | Web | 7 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `098` | `grid-1fr-min-width-auto-overflow` | Root-Cause | `core/dynamic` | Web | 9 | 3 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `099` | `flex-shrink-crushing` | Root-Cause | `core/dynamic` | Web | 8 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `100` | `vw100-scrollbar-overflow` | Root-Cause | `core/dynamic` | Web | 6 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `101` | `fixed-height-content-clip` | Root-Cause | `core/dynamic` | Web | 7 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `102` | `non-portal-ancestor-overflow-clip` | Root-Cause | `core/dynamic` | Web | 6 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `103` | `line-height-padding-vertical-drift` | Root-Cause | `core/dynamic` | Web | 6 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `104` | `missing-scrollbar-gutter-shift` | Root-Cause | `core/dynamic` | Web | 6 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `105` | `missing-object-fit` | Root-Cause | `core/dynamic` | Web | 8 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `106` | `focus-probe` | Dynamic-Diff | `core/dynamic` | Web | 8 | 3 | N/A / N/A / N/A | `test/matrix/dynamic-attribution/focus-and-lock-shift-core.test.ts`, `test/matrix/dynamic-attribution/probes-e2e.chromium.test.ts` |
| `107` | `responsive-sweep` | Dynamic-Diff | `core/dynamic` | Web | 6 | 2 | N/A / N/A / N/A | `test/matrix/dynamic-attribution/probes-e2e.chromium.test.ts`, `test/matrix/dynamic-attribution/sweep-and-structure-core.test.ts` |
| `108` | `overlay-scroll-lock-shift` | Dynamic-Diff | `core/dynamic` | Web | 10 | 3 | N/A / N/A / N/A | `test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts`, `test/matrix/dynamic-advisories-w4/attribution-patterns-deep-edgecases.test.ts` |
| `109` | `theme-switch-probe` | Dynamic-Diff | `core/dynamic` | Web | 4 | 1 | N/A / N/A / N/A | `test/matrix/dynamic-attribution/theme-and-anchor-core.test.ts`, `test/matrix/dynamic-attribution/theme-and-cross-state-e2e.chromium.test.ts` |
| `110` | `cross-state-and-regression-diff` | Dynamic-Diff | `report/diff` | Web/iOS/And/Mac | 6 | 1 | ✓ / ✓ / ✓ | `test/matrix/dynamic-attribution/theme-and-cross-state-e2e.chromium.test.ts`, `test/contracts/diff-and-tier-isolation.test.ts` |
<!-- END AUTO-GENERATED METRICS -->

---

## 2. 台账维护与准入铁律

1. **禁止手工修改自动同步区块**：凡增删测试文件或变更规则目录后，运行 `node scripts/report-test-metrics.mjs --sync-docs` 确定性刷新本台账与 [`docs/TESTING_ARCHITECTURE.md`](./TESTING_ARCHITECTURE.md)，并通过 `node scripts/report-test-metrics.mjs --check-docs` 及 `pnpm test test/architecture-ssot.test.ts` 校验一致。
2. **禁止将静态提及误作五证或变异达标**：新增或重构规则行为时，必须在对应测试中补齐强契约正例（`E1`）、刀锋边界（`E2`）、良性近邻 + 邻近真缺陷对（`E3`）、真实跨端协议/光栅（`E4`）与缺证截断诚实降级（`E5`），严禁仅凭文本提及声称完成闭环。
3. **目录与总数一致性**：若未来版本新增或调整 L0（`src/core/rule-catalog.ts`）、L1（`src/core/guideline-catalog.ts`）、L2（`src/core/types/l2/spec.ts`）、L3（`src/core/advisories/catalog.ts`）、`--root-cause`（`src/core/attribution/catalog.ts`）或动态/Diff 能力，必须同步更新 `scripts/report-test-metrics.mjs` 能力矩阵、刷新本台账并更新 `test/fixtures/public-api.json`。
