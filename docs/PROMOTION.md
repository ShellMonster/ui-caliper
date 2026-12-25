# `ui-caliper` 第二梯队渠道推广操作手册

> 面向仓库作者自用的实战发布手册，仅覆盖第二梯队高曝光社区与内容渠道（Show HN / Product Hunt / dev.to & Medium / Reddit 四版）。所有数字与示例均对齐仓库当前状态（`v0.9.2`、MIT、46 条规则（42 核心 + 4 扩展）、四端 Web/iOS/Android/macOS 14+、`docs/BENCHMARK_REPORT.md` 历史 200 题盲测 95.1% 召回 / 11 个生产站点实扫 / 内核 `< 6.5ms`、CLI + stdio MCP 5 工具）。

---

## 本周执行清单（按优先级）

> 注：第一梯队（3 个 awesome PR + `mcpservers.org` 表单）已提交；下表聚焦本周立刻能落地的收尾项与第二梯队发布节奏。

### P0（今天 / 1 小时内完成，解除前置阻塞）

- [ ] **补完 Glama 注册并解除 `awesome-mcp-servers` PR 阻塞**：打开 `https://glama.ai/sign-up` 手动过人机验证登录 → 到 `https://glama.ai/mcp/servers` 点 `Add Server` 提交 `ShellMonster/ui-caliper` → 拿到 score badge 后补回 `punkpeye/awesome-mcp-servers` PR #22898。
- [ ] **准备基础素材（详见文末「素材清单」）**：确认 `docs/assets/en/` 下 8 张现有红线图清晰无误，先录制核心 GIF 1（CLI 终端扫描到打开红线报告，10–15 秒）。
- [ ] **Reddit 账号预热（养号第 1 批）**：在 `r/webdev`、`r/playwright`、`r/QualityAssurance`、`r/mcp` 各挑 2–3 条近期求助帖给出真诚技术回复（目标本周内攒满 9–10 条非推广高质量评论，满足 10:1 红线）。

### P1（本周 2–5 天内发布，先吃精准技术流量与早期反馈）

- [ ] **周二/周三：发 `r/mcp` 与 `r/playwright`**（间隔 ≥ 24 小时，避免同日密集自荐被误判刷屏）；发帖后前 2 小时盯评论区逐条技术回复，顺手收集真实站点误报样本。
- [ ] **周四/周五：发 `r/QualityAssurance`**，同时定稿并录制 GIF 2（MCP Agent 自动调用 `layout_probe_scan` 定位并修 CSS）。
- [ ] **周六白天：先发 `dev.to` 长文，再发 `r/webdev` 的 Showoff Saturday**（严格卡周六窗口），并在周日/周一用 Medium `Import a story` 同步长文（务必设置 `canonical_url` 指向 `dev.to`）。

### P2（下周二–周四集中打大流量，留出修复与做图缓冲）

- [ ] **下周二–周四选一天：打 Show HN**（美东 08:00–10:30 ET，提前清空 4 小时日程盯评论区）；根据 Reddit / dev.to 首波反馈先修掉明显误报再冲 HN，口碑收益最高。
- [ ] **Show HN 后隔 1–2 周：打 Product Hunt**（太平洋 00:01 PT 准点上线）；上线前至少提前 5–7 天做好 5 张 `1270×760` 画廊海报并开通 Coming Soon 页蓄水。

---

## 1. Hacker News（Show HN）

### 入口与发布时机

- **入口 URL**：`https://news.ycombinator.com/submit`（官方规范：`https://news.ycombinator.com/showhn.html`）
- **提交方式**：`url` 填 `https://github.com/ShellMonster/ui-caliper`，**`text` 框留空**；提交成功后立刻点进自己的帖子，发出下方「首评正文」作为第一条评论。
- **发布时间表**：
  - **黄金窗口**：美东时间 **周二至周四 08:00–10:30 ET**
    - 北京时间夏令时（3 月中–11 月初）：**20:00–22:30 CST**
    - 北京时间冬令时（11 月初–3 月中）：**21:00–23:30 CST**
  - **避坑时段**：避开周五晚、周末及美国联邦假日（流量低且容易沉底）。
  - **盯盘节奏**：发帖后 **0–4 小时**保持在线，前 30 分钟内每一条技术提问尽量 10 分钟内真诚回复（HN 社区非常看重作者是否下场聊工程细节）。

### 规则红线与禁忌清单

- **标题硬限制**：必须以 `Show HN:` 开头，总长 **`≤ 80` 字符**，禁止感叹号、Emoji 和营销词（严禁出现 *revolutionary / game-changer / AI-powered / blazingly fast*）。
- **直链可试用**：必须直接链接到开源仓库（无登录墙、无付费拦截、无营销落地页），README 顶部就能看到安装命令和效果图。
- **严禁拉票（最高危红线）**：绝对不要在微信群、X、Discord、Telegram 贴 HN 帖子链接求点赞或求顶评。HN 的投票环检测（voting ring detector）会直接把帖子秒降权甚至触发账号惩罚。
- **不刷小版本**：同一项目不能每个小版本重复发 Show HN，要发就选在重大里程碑且文档/基准都打磨完毕时打一次高分仗。
- **实事求是**：遇到尖锐质疑（比如特定场景误报、只测 Chromium 等）直接承认边界和局限，不要防御式辩解——坦诚在 HN 是加分项。

### 可直接粘贴的文案

**标题（76 字符，满足 ≤80 字符限制）：**

```text
Show HN: UI Caliper – Baseline-free UI geometry & optical linter (CLI + MCP)
```

**首评正文（提交后立刻发在评论区）：**

```text
Hi HN, I built UI Caliper, an open-source (MIT) CLI and stdio MCP server that audits live Web, iOS, Android, and macOS 14+ UIs for subtle layout and optical alignment bugs—without maintaining golden baseline screenshots.

Pixel-diff tools break whenever copy, timestamps, or theme tokens change, and they still can't tell you if a brand-new screen is misaligned on day one. UI Caliper instead runs a single read-only pass combining runtime logical coordinates (px/pt/dp) with high-DPI local pixel ink:
- Sparse O(N log N) pixel-rail clustering to catch 2–10px near-miss alignment drifts across cards and rows
- Zero-dependency STR R-Tree + OBB/SAT narrow-phase checks for overlaps (including rotated badges and sticky-header occlusion via elementsFromPoint)
- Rounded-box SDF + ink-centroid optical centering inside pills/buttons/inputs (handling Latin descenders like g/p/y) and actual rendered WCAG contrast
- Safe multi-layer exploration for dropdowns/popovers/tabs, outputting an interactive HTML report with high-DPI redline close-ups

The pure-TS core (zero native addons, 46 rules: 42 core + 4 extended) runs in ~0.5ms on typical screens and <7ms on 2,000-atom stress grids. On the historical 200-case blind benchmark it reached 95.1% recall (97.5% on 100 unseen cases), and scanning 11 live OSS sites caught real issues like a 1.64x stretched icon on vite.dev and 2–3.8:1 contrast pills on major component docs.

Install via `npm i -g ui-caliper` (Playwright for Web; ADB / WDA / idb or offline XML/JSON dumps for mobile), or plug `caliper mcp` into Claude Code/Cursor so agents can self-check UI changes. Would love feedback on false positives and edge cases!
```

### FAQ 预设回答（直接按需改写粘贴）

**Q1：这和 BackstopJS / Percy / Playwright `toHaveScreenshot()` 有什么区别？**

```text
Great question—they solve complementary problems:

1. No golden baselines: BackstopJS/Percy/Playwright snapshots tell you "did pixel X change since yesterday?" They can't catch a 6px misalignment or vertically off-center button text in a brand-new PR, and they produce noisy diffs whenever copy, timestamps, or fonts shift. UI Caliper evaluates absolute geometric & optical invariants in a single pass.
2. Semantic diagnosis over red pixel blobs: Instead of highlighting a whole shifted table as a diff, it reports exact root causes (e.g., "pill text sits 4.5px too low by ink centroid", "fixed header occludes h1 by 22px", "popover anchor drifted 8px right") with focused redline crops.
3. AI-agent friendly: Because findings are structured JSON + targeted crops over stdio MCP, coding agents can fix layout regressions deterministically rather than squinting at full-page screenshots.

If you need strict pixel-for-pixel regression against an approved design, keep Percy/Playwright snapshots; UI Caliper acts more like ESLint for rendered UI geometry and optical alignment.
```

**Q2：为什么不直接把整页截图丢给多模态大模型（Claude / GPT Vision）看？**

```text
Vision models are great at high-level design critique ("this layout feels cluttered"), but they are notoriously unreliable at sub-10px geometric precision—asking an LLM whether a pill label sits 3.5px too low or whether a card edge drifts 5px off a column rail 600px above it usually yields hallucinations or inconsistent answers.

UI Caliper handles the deterministic math locally in ~0.5ms with exact pixel/pt/dp measurements, then feeds structured findings + tight 2x redline crops back to the agent over MCP. The agent gets exact selectors and pixel deltas instead of guessing from a downscaled screenshot.
```

**Q3：遇到“刻意不对齐”的创意排版会不会满屏误报？**

```text
That's the hardest part of baseline-free linting, and why I tested against 60 clean pages and 11 live production sites (shadcn, Playwright, Tailwind, Vite, AntD, Element Plus, etc.).

A few heuristics keep false positives low:
- Near-miss capture window: rails only flag 2–10px drifts (deliberate large offsets like an indented block or a separate column start a new rail instead of failing).
- Cross-region consensus: cross-card X-rail drift requires matching control sub-kinds and multi-region anchor consensus, plus exemptions for variable-width centered table pills and transparent ghost nav buttons.
- Optical guards: rounded-box SDF ignores corner whitespace, descender tolerance handles g/p/y, and rotated/clipped controls skip wall-padding checks.

Still, highly asymmetric editorial/marketing landing pages can trigger warnings—UI Caliper shines most on SaaS dashboards, forms, tables, design-system docs, and mobile app screens. If you hit a false positive on a public URL, please drop it in an issue!
```

---

## 2. Product Hunt

### 入口与发布时机

- **入口 URL**：`https://www.producthunt.com/posts/new`（可提前建 Coming Soon 预告页：`https://www.producthunt.com/my/upcoming`）
- **发布时机**：
  - **黄金窗口**：太平洋时间 **周二至周四 00:01 PT**（抢满完整 24 小时投票周期）
    - 北京时间夏令时（3 月中–11 月初）：**15:01 CST**
    - 北京时间冬令时（11 月初–3 月中）：**16:01 CST**
  - **前置节奏**：建议在 Show HN 跑完并吸收完首轮反馈的 **1–2 周后**再打 Product Hunt，顺便提前 5–7 天挂 Coming Soon 页并准备好 5 张统一视觉风格的 `1270×760` 画廊图。

### 规则红线与规格限制

- **硬规格限制**：
  - Tagline：**`≤ 60` 字符**
  - Description：官方上限 500，但 **控制在 `≤ 260` 字符**在卡片折叠区展示最完整
  - Logo / Thumbnail：`240×240` PNG/GIF（`< 2MB`）
  - 画廊图：推荐 **`1270×760`** PNG/GIF（5 张为佳，单张 `< 3MB`）
- **Topics（最多选 3 个）**：推荐 **`Developer Tools`** + **`Open Source`** + **`Artificial Intelligence`**（吃 MCP / AI Coding Agent 流量；若更偏设计工程，第三个换 `Design Tools`）。
- **红线禁忌**：严禁买赞、刷票或在互赞群换票（PH 反作弊会直接把产品移出首页 Featured 榜）；允许发朋友圈/社群告知“今天上线了，欢迎试用和提意见”，但**不要写“帮我点 Upvote”**。
- **定价标示**：勾选 **Free / Open Source**（MIT 免费开源工具）。

### 可直接粘贴的文案

**Tagline（56 字符，满足 ≤60 字符限制）：**

```text
Baseline-free UI layout & optical ink linter (CLI + MCP)
```

**Description（237 字符，满足 ≤260 字符限制）：**

```text
UI Caliper scans Web, iOS, Android, and macOS UIs in one shot—no baseline diffs needed. Using pixel rails, R-Tree + OBB/SAT, and SDF optical ink checks, it catches 2–10px drifts, overlap, and contrast bugs via CLI or MCP with redline close-ups.
```

**Maker Comment 英文模板（上线后立刻发第一条评论）：**

```text
Hey Product Hunt! 👋

I built UI Caliper after getting tired of two things: manually eyeballing PRs for 3–8px alignment drifts, and babysitting brittle screenshot baselines that fail every time copy or timestamps change.

Even AI coding agents struggle here—passing a full screenshot to a vision model rarely catches a 4px off-center pill label or an 8px misaligned dropdown. So I built a deterministic geometry + pixel-ink engine (TypeScript, MIT, zero native addons, 46 rules: 42 core + 4 extended):
- Invisible pixel rails + STR R-Tree / OBB-SAT collision detection (handles rotated elements & sticky occlusion)
- Rounded-box SDF & ink-centroid optical centering inside pills, buttons, and inputs (accounts for g/p/y descenders)
- Works across Web (Playwright), native iOS (pt), native Android (dp), and native macOS 14+ single-window captures (pt)
- Ships with a built-in stdio MCP server (`caliper mcp`) for Claude Code, Cursor, and Codex

Try it in 30 seconds:
`npm i -g ui-caliper && npx playwright@1.64.0 install chromium && caliper scan <your-url> --open`

I'll be here all day—drop a public URL you want scanned or tell me the nastiest CSS/layout bug that slipped past your CI!
```

### 5 张画廊图素材规划（统一 `1270×760`）

| 序号 | 画廊图主题 | 引用的仓库真实素材（`docs/assets/en/`） | 排版与文字要点 |
| :---: | :--- | :--- | :--- |
| **图 1** | **主视觉海报（Hero）** | `docs/assets/en/demo-report-wall.png` | 深色简洁渐变底，顶部大标题 *“Catch 2–10px UI bugs without baseline screenshots”*，居中放报告特写墙斜角投影，左下角贴 `Web · iOS · Android · macOS · CLI · MCP · MIT` 胶囊标。 |
| **图 2** | **几何与光学特写四联拼图** | `docs/assets/en/demo-pill-optical.png`<br>`docs/assets/en/demo-cross-card-drift.png`<br>`docs/assets/en/demo-row-misalign.png`<br>`docs/assets/en/demo-sibling-gap.png` | 2×2 卡片网格，每格配 4–6 词英文短标题（Optical Centering / Invisible X-Rails / Row Baseline Drift / Uneven Sibling Gaps），直观展示蓝红标尺与精确像素差值。 |
| **图 3** | **多图层自动巡检 + CLI/MCP 工作流** | `docs/assets/en/demo-dropdown-layer.png` + **新录 GIF 1 或终端截图** | 左半边放 `caliper scan --explore-layers --open` 终端/MCP JSON 输出，右半边放 `demo-dropdown-layer.png` 展示自动展开下拉框抓出锚点错位与选项间距问题。 |
| **图 4** | **跨端原生红线（iOS pt + Android dp）** | `docs/assets/en/demo-ios-overlap.png`<br>`docs/assets/en/demo-android-gap.png` | 左右对称双机框展示：左侧标注 `iOS · 6pt Row Overlap (pt)`，右侧标注 `Android · 8dp Nav Gap (dp)`，底部一行说明支持离线消费 UIAutomator XML / WDA / idb 接入 CI。 |
| **图 5** | **Benchmark 与真实大站战果数据卡** | 取数自 `docs/BENCHMARK_REPORT.md`（纯信息图重绘） | 四个超大数字 KPI 卡：`95.1% Recall (historical 200 blind cases)`、`0.50ms Core Engine`、`46 Rules (42+4) / 0 Native Addons`、`11 Live OSS Sites Audited`（小字举 Vite `1.64×` 拉伸图、Tailwind `3.79:1` 对比度真实案例）。 |

---

## 3. dev.to / Medium 技术深文

### 入口、发布时机与 `canonical_url` 说明

- **入口 URL**：
  - 首发：**`https://dev.to/new`**
  - 同步：**`https://medium.com/p/import`**（Medium 官方导入页）
- **发布时机**：
  - `dev.to`：美东 **周二至周四上午** 或 **周六上午**（配合 `r/webdev` Showoff Saturday 互相导流；北京时间对应晚间 21:00 左右）。
  - `Medium`：在 `dev.to` 发布 **24–48 小时后**再同步，确保搜索引擎先索引首发源。
- **`canonical_url` 实操说明（重要，防止 SEO 权重互相内耗）**：
  1. **首发选 `dev.to`**（或你自己的独立技术博客）：文章上线拿到最终 URL（如 `https://dev.to/<handle>/why-pixel-diffs-miss-real-ui-bugs-...`）。
  2. **同步到 Medium 时不要直接新建粘贴**：打开 `https://medium.com/p/import`，粘贴 `dev.to` 文章链接点 Import。Medium 会自动在页面 `<head>` 写入 `<link rel="canonical" href="https://dev.to/...">`。
  3. 导入后检查代码块格式与 GIF 是否完整（Medium 偶尔会压缩或丢代码块语言高亮），在文章设置 `More settings → Advanced Settings → Customize canonical link` 复核 canonical URL 无误再点 Publish。
  4. **切忌不开通 Medium 付费墙（Metered Paywall）**：推广开源项目务必保持全文免费可读，否则从 Reddit / HN 点进来的开发者遇到付费墙会直接关闭并产生反感。

### 规则红线与 Tag 建议

- **红线**：`dev.to` 和 Medium 读者极度反感软文腔——正文至少 **80% 讲可复用的算法原理、工程踩坑和真实数据**，工具安装和 MCP 配置放在最后作为“完整开源实现”自然收尾。
- **dev.to Tags（严格上限 4 个）**：`#webdev` `#playwright` `#testing` `#opensource`
- **Medium Topics（最多 5 个）**：`Web Development`、`Frontend`、`Software Testing`、`TypeScript`、`Open Source`

### 完整文章大纲（六幕结构 + 插图/GIF 埋点）

**英文候选标题（二选一，推荐标题 1）：**

```text
Option 1 (Recommended): Why Pixel Diffs Miss Real UI Bugs—and How I Used Game-Engine R-Trees & SDFs to Build a Baseline-Free Layout Linter
Option 2: Building an Optical UI Linter in TypeScript: Sparse Pixel Rails, OBB/SAT Collisions, and Ink-Centroid Math
```

**六幕正文结构（中文写作提纲 + 英文小节标题可直接沿用）：**

1. **第一幕 · 痛点钩子：`The Blind Spot Between "CI Green" and "Looks Off"`**
   - 用一个开发者都经历过的真实瞬间开篇：设计师/老板一眼看出“这个按钮字往下沉了、卡片右缘歪了 6px”，但 ESLint、单测、甚至视觉回归全都绿灯。
   - 拆解传统像素 diff（BackstopJS / Percy）的两大死穴：① 没有 golden baseline 时首日盲检无效；② 改一句文案或换一组 mock 数据就满屏红图。顺带点出 AI Coding Agent 写前端后的“盲审”痛点。
   - **[插图位 1]**：放 `docs/assets/en/demo-report-wall.png`（让读者 5 秒内看懂“不用 baseline 也能画出红线诊断”的效果）。

2. **第二幕 · 稀疏全局隐形像素导轨：`Act 1: Turning Any Screen into Sparse Invisible Pixel Rails`**
   - 解释为什么不能按 `2560×1440` 开稠密像素数组（内存炸、视口耦合）。
   - 讲清楚 `buildSparseRails` 的核心数学：按元素实存边缘坐标排序，用**有界直径中位数聚类（`maxDiameter = alignTolerancePx × 2`）**防止 `0, 1.4, 2.8, 4.2` 这种连续漂移链被串联吞并成一条巨轨；把每条边显式归类为 `aligned` / `off_rail` / `new_rail`，并展示 2–10px 捕获窗如何区分“真歪了”与“刻意错开”。
   - **[插图位 2]**：放 `docs/assets/en/demo-cross-card-drift.png` 与 `docs/assets/en/demo-row-misalign.png`（说明跨卡 X 导轨与同行基线漂移）。

3. **第三幕 · 游戏引擎碰撞管线进前端：`Act 2: Bringing Game-Engine Collisions (STR R-Tree + OBB/SAT) to DOM & Mobile`**
   - 讲为什么朴素 `O(N²)` 双重循环和普通 AABB 轴对齐框在真实页面必翻车：
     - **性能**：1,200 个密集元素用零依赖静态 **STR-packed R-Tree** 粗筛，纯 TS 核心实测 `6.34ms`。
     - **精度**：放出 `rw-004` vs `rw-005` 的经典对比——45° 旋转柱状图 X 轴标签在 AABB 下重叠 ~31px（假碰撞），但用 **OBB + SAT 分离轴定理**算出来其实有 14px 平行间隙；而 35° 旋转 `POPULAR` 角标丝带压住标题的 ~998px² 交叉面积被精准抓出。
     - 再补一笔 Web 端只读 `elementsFromPoint` 2D 射线如何抓出漏留 `padding-top` 的 Sticky Header 遮挡。
   - **[GIF 位 1]**：放 **GIF 1（10–15 秒）**——命令行执行 `caliper scan ... --explore-layers --open` 到浏览器弹开红线报告并高亮重叠/浮层特写。

4. **第四幕 · 像素墨迹光学居中：`Act 3: Why "Centered in CSS" Still Looks Off to Human Eyes (SDF + Ink Centroid)`**
   - 讲前端最玄学的问题：CSS 写了 `display: flex; align-items: center`，为什么胶囊按钮里的字看起来还是往下沉？
   - 拆解像素层解法：① 用**解析圆角欧氏 SDF（`sdRoundedBox`）**做逐行轮廓裁剪，剔除全圆角胶囊四角露白，同时兼容深底白字和纯描边白底输入框；② 用 **x-height 密集核心带 + 墨迹质心**双重确认，配合拉丁下伸字母（`g / j / p / q / y`）容差避免误报；③ 顺带直接从真实渲染像素采样算 WCAG AA 对比度（不再盲信 Computed Style 里的理论色值）。
   - **[插图位 3]**：放 `docs/assets/en/demo-pill-optical.png`（配一句话解释蓝框视觉边界 vs 红框墨迹质心）。

5. **第五幕 · 真实世界实扫“抓虫”与砍掉 41% 误报：`Act 4: Auditing 11 Live OSS Sites (and Cutting False Positives by 41%)`**
   - 这一幕最容易引爆评论区和转发，直接亮 `docs/BENCHMARK_REPORT.md` 实测战果（强调零站点白名单、零框架特判）：
     - `vite.dev`：首页内联图标 `246×150` 被渲染成 `20×20`（`1.64×` 拉伸变形，缺 `object-fit`）
     - `tailwindcss.com`：`Quick search ⌘K` 实测像素 WCAG 对比度 `3.79:1`（低于 AA 4.5:1）
     - `ui.shadcn.com/examples/tasks`：右上主题选择器右缘相对下方按钮偏左 `-7.89px`
     - `element-plus.org` / `ant.design`：多枚版本胶囊实测对比度 `2.21:1 ~ 2.78:1`，顶栏选择器高度差 `8px`
   - 分享从首轮 39 条告警压到 23 条（`-41%`）沉淀出的 **5 条通用前端抽象**（3 层复合包裹输入框攀爬、无盒壁透明幽灵按钮语义、跨形态宽体搜索框隔离、`<aside>` 卡片分层、旋转徽标按局部尺寸提取），顺带展示 200 题盲测 `95.1%` 召回数据与 iOS/Android 离线红线图（可选嵌 `docs/assets/en/demo-ios-overlap.png`）。

6. **第六幕 · 给 AI Agent 装上游标卡尺：`Act 5: Giving AI Coding Agents a Caliper via stdio MCP`**
   - 展示 6 行 `caliper mcp` 配置 JSON，讲清 AI 改完 CSS 后调用 `layout_probe_scan` 拿到结构化 JSON + 红线局部图自动修干净的闭环。
   - **[GIF 位 2]**：放 **GIF 2（15–20 秒）**——Claude Code / Cursor 调用 `layout_probe_scan` 发现 6px 漂移与对比度告警 → 自动改 CSS → 二次复检归零。
   - 结尾 CTA：放 GitHub 链接（`https://github.com/ShellMonster/ui-caliper`）、一行安装命令，邀请读者丢一个公开页面 URL 到评论区或提误报 Issue。

---

## 4. Reddit 四版发布方案

### 通用红线：10:1 / 9:1 原则与防删帖守则

- **10:1 铁律**：Reddit 站规及多数技术版版主明确反对“只发自己链接”的账号——**每发 1 篇自荐帖，账号近期互动里应有约 9–10 条有价值的非推广评论/答疑**。本周 P0 务必先去目标版块认真回帖，不要拿零评论空白号直接发 GitHub 链接。
- **发帖间隔**：四个版块**不要同一天群发**（容易被 Reddit 站级反垃圾误判为 cross-post spam），建议 5–7 天内错开，且每个版块标题、正文角度完全重写（禁止 Ctrl+C/V 同一篇内容）。
- **语气红线**：绝口不提 *"Please star my repo"* 或 *"Check out my startup"*；结尾统一用技术求助口吻（*"Would love feedback on edge cases / false positives"*）。发帖后 2 小时内盯盘回复每条评论。
- **为什么选 `r/mcp` 而不是 `r/selfhosted`**：`r/selfhosted` 面向 Docker/常驻服务端应用，且规定不满 3 个月的新项目只能扔进无曝光的 `New Project Megathread`；`ui-caliper` 是开发态 CLI + 本地 stdio MCP，投 `r/mcp` 精准度高出几个数量级。

---

### 4.1 `r/webdev`（周六 Showoff Saturday）

- **入口 URL**：`https://www.reddit.com/r/webdev/submit`
- **发布时机**：**严格仅限周六（UTC/美东周六全天，建议周六北京时间 21:00–23:00，对应美东周六早 08:00–10:00）**。周一至周五发展示帖会被 AutoMod 秒删。
- **规则红线**：必须打 **`Showoff Saturday`** Flair；正文需直给技术细节与架构取舍，放红线截图/GIF 效果最好，不要只扔一条 GitHub 裸链。
- **正文要点**：无 baseline 痛点 → 3 个硬核算法（稀疏像素导轨 / R-Tree + OBB-SAT / 圆角 SDF 墨迹质心）→ 实扫 11 个主流开源站的真实发现 → 邀请大家挑误报边界。

**可直接粘贴的标题：**

```text
[Showoff Saturday] I built a baseline-free UI layout & optical alignment linter in TypeScript (R-Tree + SDF ink math, CLI & MCP)
```

**可直接粘贴的英文正文（发帖时顺手附上 `docs/assets/en/demo-report-wall.png` 或 GIF 1）：**

```text
Hey r/webdev,

I built **UI Caliper** (MIT, TypeScript), a CLI and stdio MCP server that audits live web pages (plus native iOS/Android/macOS trees) for subtle layout and optical alignment bugs without needing golden baseline screenshots.

Repo: https://github.com/ShellMonster/ui-caliper

**Why I built it:**
Screenshot diffing breaks every time copy or test data changes, and it still can't tell you if a brand-new dashboard has a 6px card alignment drift or a pill label sitting 4px too low on day one.

**How the engine works (~0.5ms pure-TS core, zero native addons):**
1. **Sparse pixel rails (`O(N log N)`)**: Bounded-diameter median clustering over actual element edges catches 2–10px near-miss alignment drifts across cards and rows without flagging intentional offsets.
2. **STR R-Tree + OBB/SAT collisions**: Handles rotated badges/axis labels without AABB false positives, paired with read-only `elementsFromPoint` probes to catch sticky/fixed headers occluding content.
3. **Rounded-box SDF + ink-centroid optical checks**: Masks out pill corner whitespace and accounts for Latin descenders (`g/p/y`) to measure real visual centering inside buttons/inputs, plus rendered-pixel WCAG contrast.
4. **Safe multi-layer exploration**: Automatically expands read-only dropdowns/tabs/popovers to catch misaligned or viewport-overflowing overlays, verifying state restoration after each layer.

On a 200-case blind benchmark it hit 95.1% recall (97.5% on 100 unseen cases). Scanning 11 live OSS sites with zero site-specific overrides also caught real issues like a 1.64x stretched icon on `vite.dev`, 3.79:1 contrast on Tailwind's search button, and a -7.89px right-edge drift on shadcn's tasks example.

Quick try: `npm i -g ui-caliper && caliper scan <url> --open`

Curious what weird CSS layouts or false-positive edge cases you think would break this—happy to dig into the math or scan a public URL if anyone wants to test it!
```

---

### 4.2 `r/playwright`

- **入口 URL**：`https://www.reddit.com/r/playwright/submit`
- **发布时机**：工作日均可，建议美东 **周二至周四 09:00–12:00 ET**（北京时间 21:00–24:00）。
- **规则红线**：贴近 Playwright 工程实践，重点分享你在 `page.evaluate`、DOM 提取性能、防重排和状态恢复上的具体做法，而不是泛泛介绍产品。
- **正文要点**：单次只读 `TreeWalker` + `WeakMap` 零 Layout Thrashing 提取 → MutationObserver/ShadowRoot 非侵入水印隔离盾 → `--explore-layers` 分级状态恢复护栏 → 一行 CLI / TypeScript SDK 调用。

**可直接粘贴的标题：**

```text
Built an open-source Playwright-based layout & optical alignment analyzer (no golden screenshots needed)
```

**可直接粘贴的英文正文：**

```text
Hi r/playwright,

I've been building **UI Caliper** (MIT, TypeScript)—a Playwright-powered layout geometry and pixel-ink optical analyzer that catches subtle UI defects (2–10px alignment drifts, uneven sibling gaps, overlaps, sticky-header occlusion, off-center pill text, WCAG contrast, misaligned dropdowns) in a single pass, without maintaining `toHaveScreenshot()` baselines.

Repo: https://github.com/ShellMonster/ui-caliper

A few Playwright-specific engineering tricks that ended up making a big difference:
- **Zero layout thrashing extraction**: Everything inside `page.evaluate` runs as a single read-only pass using `TreeWalker` + `FILTER_REJECT` pruning (skips hidden/off-viewport subtrees early) with `WeakMap` caches for `getBoundingClientRect()` and `getComputedStyle()`.
- **Non-invasive watermark shield**: Enterprise apps often render full-screen rotated `pointer-events: none` watermarks guarded by `MutationObserver`. Instead of mutating watermark nodes directly, we inject structural `<style>` shields into `<head>` and matching ShadowRoots during screenshot capture and remove them in `finally`.
- **Guarded `--explore-layers`**: Only triggers safe read-only controls (`combobox`, `listbox`, `menu`, unselected `tab`)—never generic `[aria-haspopup="true"]` or destructive buttons—and verifies URL/tab/overlay restoration via `Escape → trigger toggle → baseline reload` instead of blind coordinate clicks.
- **Single HiDPI `<canvas>` overlay + pure-TS PNG crops**: Minimal DTO serialized back to the browser for redlines, or offline PNG compositing with zero native addons.

You can run it via CLI (`caliper scan http://localhost:5173 --explore-layers --open`), as a CI gate (`--json --fail-on-finding`), via the TS SDK (`scanUrls`), or as a stdio MCP server (`caliper mcp`).

Would love feedback from folks running large Playwright suites—especially on virtualized tables, Shadow DOM edge cases, or CI integration ergonomics.
```

---

### 4.3 `r/QualityAssurance`

- **入口 URL**：`https://www.reddit.com/r/QualityAssurance/submit`
- **发布时机**：工作日均可，建议美东 **周三至周四 09:00–12:00 ET**（北京时间 21:00–24:00）。
- **规则红线**：该版对商业软广零容忍；务必以 **QA 方法论探讨 + 免费 MIT 开源实验** 的口吻发帖，明确说明适用边界（它是传统视觉回归的补充而非替代）。
- **正文要点**：视觉回归的“基线维护税”痛点 → 46 条（42 核心 + 4 扩展）无 baseline 几何/光学/移动端规则 → 支持离线消费 Android UIAutomator XML / iOS WDA JSON / macOS AX Protocol 1.0.0 接入 CI → 向 QA 同行请教高频漏报场景。

**可直接粘贴的标题：**

```text
Open-source experiment: Catching 2–10px UI misalignments, overlaps, and contrast bugs without maintaining visual baselines (Web/iOS/Android/macOS)
```

**可直接粘贴的英文正文：**

```text
Hi r/QualityAssurance,

One recurring pain point in visual QA is the maintenance tax of golden screenshots (BackstopJS / Percy / Playwright snapshots): they are great for strict regression against approved designs, but noisy whenever copy/data changes—and they can't flag a brand-new screen that ships slightly misaligned on day one.

I've been working on an open-source (MIT, free) CLI tool called **UI Caliper** to test a complementary, baseline-free approach—essentially a linter for rendered UI geometry and optical alignment:

https://github.com/ShellMonster/ui-caliper

**What it checks (46 rules: 42 core + 4 extended across Web, iOS, Android, and macOS 14+):**
- **Alignment & spacing**: 2–10px near-miss drifts off global invisible pixel rails, inconsistent row heights, uneven sibling gaps, asymmetric/inconsistent card padding, collapsed gaps between blocks.
- **Collisions & layout integrity**: R-Tree + OBB/SAT overlap checks (handles rotated badges), sticky/fixed header occlusion, split table header/body column drift, unexpected button text wrap, distorted/broken images, horizontal page overflow.
- **Optical & accessibility**: Actual rendered-pixel centering inside pills/buttons/inputs (via rounded-box SDF + ink centroid), rendered WCAG AA contrast, invisible card surfaces.
- **Multi-layer & mobile**: Dropdown/popover anchor misalignment and viewport overflow; iOS (pt) / Android (dp) safe-area intrusions and small touch targets (`< 44pt` / `< 48dp`).

**CI / Mobile workflow:**
- Web: `caliper scan <url> --viewports 13inch,iphone-15 --explore-layers --json --fail-on-finding`
- Mobile CI (offline mode): feeds exported UIAutomator XML or WDA/idb JSON + screenshot PNG into the same pure-TS engine and outputs an interactive HTML report with side-by-side redline close-ups.

On a 200-case blind test suite it hit 95.1% recall with 88.3% zero-finding on clean pages (full benchmark breakdown is in `docs/BENCHMARK_REPORT.md`).

For QA engineers here: what kinds of subtle visual/layout bugs slip into production most often on your teams that current automated checks miss?
```

---

### 4.4 `r/mcp`

- **入口 URL**：`https://www.reddit.com/r/mcp/submit`
- **发布时机**：工作日均可，建议美东 **周二至周四 09:00–13:00 ET**（北京时间 21:00–01:00）。
- **规则红线**：选 **`Showcase`** Flair（如有）；直接贴清配置 JSON、暴露工具列表、本地 stdio 权限边界（只读访问、安全浮层恢复）与实测效果图/GIF。
- **正文要点**：解决“Coding Agent 改完 UI 靠肉眼/整图盲猜”的痛点 → 零额外依赖 stdio MCP 5 个工具 → 6 行配置代码 → 红线特写闭环效果。

**可直接粘贴的标题：**

```text
[Showcase] ui-caliper: A zero-dep stdio MCP server that lets coding agents geometrically & optically audit Web/iOS/Android/macOS UIs
```

**可直接粘贴的英文正文（推荐配 `docs/assets/en/demo-report-wall.png` 或 GIF 2）：**

```text
Hey r/mcp,

When Claude Code or Cursor edits frontend code, asking a vision model to inspect a full-page screenshot rarely catches subtle defects like a 6px card edge drift, a button label sitting 4px too low optically, or a dropdown misaligned with its trigger.

I built **UI Caliper** (MIT, TypeScript)—a CLI and zero-extra-dependency **stdio MCP server** (`caliper mcp`) that gives coding agents deterministic geometric and pixel-ink measurements instead of guessing from full screenshots.

Repo: https://github.com/ShellMonster/ui-caliper

**MCP Config (Claude Code / Cursor / Codex / T3 Code):**
```json
{
  "mcpServers": {
    "ui-caliper": {
      "command": "caliper",
      "args": ["mcp"]
    }
  }
}
```

**Exposed tools:**
- `layout_probe_scan`: Scans one or more Web URLs via Playwright across desktop/mobile viewports, with optional safe multi-layer exploration (`exploreLayers`) and 46 geometry/spacing/optical/WCAG rules (42 core + 4 extended). Returns structured JSON findings (selectors, pixel deltas, evidence) + focused 2x redline close-up crops.
- `layout_probe_diff`: Compares an existing baseline `report.json` against a fresh Web rescan with strict provenance verification.
- `layout_probe_mobile_scan`: Audits native iOS (`pt`, WDA/idb/simctl) and Android (`dp`, ADB) screens—or offline exported XML/JSON trees + PNG screenshots.
- `layout_probe_macos_scan`: Audits native macOS 14+ single-window captures (`pt`, offline Protocol `1.0.0` or explicit single-window live capture).
- `layout_probe_doctor`: Verifies Node, Playwright Chromium, mobile, and macOS toolchain readiness.

Install: `npm i -g ui-caliper && npx playwright@1.64.0 install chromium`

Since the pure-TS analysis kernel runs in ~0.5ms per view (sparse pixel rails + STR R-Tree/OBB-SAT + rounded-box SDF optical ink), an agent can edit CSS, run `layout_probe_scan`, inspect the exact delta, and verify the fix in seconds.

Happy to answer questions about the stdio protocol implementation, false-positive guardrails, or mobile capture!
```

---

## 素材清单（已有 / 待录 GIF / 待制图）

### A. 仓库已有素材（可直接复用，无需重截）

均位于 `docs/assets/en/`：

| 文件名 | 实际内容 | 复用渠道 |
| :--- | :--- | :--- |
| `docs/assets/en/demo-report-wall.png` | 交互式 HTML 报告 + 红线特写并列墙总览 | PH 图 1 底图、dev.to 插图 1、`r/webdev` / `r/mcp` 首图 |
| `docs/assets/en/demo-pill-optical.png` | 胶囊文字垂直光学不对称红线特写 | PH 图 2 拼图、dev.to 插图 3 |
| `docs/assets/en/demo-cross-card-drift.png` | 跨卡片 X 隐形像素导轨右缘漂移特写 | PH 图 2 拼图、dev.to 插图 2 |
| `docs/assets/en/demo-row-misalign.png` | 同行基线错位与高度不一致特写 | PH 图 2 拼图、dev.to 插图 2 |
| `docs/assets/en/demo-sibling-gap.png` | 兄弟元素间距不均特写 | PH 图 2 拼图 |
| `docs/assets/en/demo-dropdown-layer.png` | 多图层下拉框自动展开锚点错位与选项间距特写 | PH 图 3 配图 |
| `docs/assets/en/demo-ios-overlap.png` | 原生 iOS Settings 行 6pt 重叠红线图 | PH 图 4 左图、dev.to 插图 4 |
| `docs/assets/en/demo-android-gap.png` | 原生 Android 底栏 8dp 异常间隙红线图 | PH 图 4 右图 |

### B. 需要新录制的 GIF（共 2 条）

| 编号 | 录制内容与脚本 | 规格建议 | 用于渠道 | 优先度 |
| :---: | :--- | :--- | :--- | :---: |
| **GIF 1** | **CLI 一键扫描 → 自动展开多图层 → 弹开红线特写报告**<br>建议录屏命令：`caliper scan <演示页URL> --viewports 13inch --explore-layers --lang en --out ./reports/demo --open`，停留 2 秒展示终端汇总，再滑过红线报告里的 2–3 张特写图。 | `1270×760`（或 16:10），10–15 秒，12–15 fps，`< 3MB`（可用 Kap / Screen Studio + `gifsicle` 压缩） | dev.to 第二/三幕、PH 图 3、`r/playwright`、`r/webdev` | **P0** |
| **GIF 2** | **AI Coding Agent 经 `caliper mcp` 自检并自动修 CSS 闭环**<br>在 Claude Code / Cursor 中让 Agent 调 `layout_probe_scan` 扫一个带 6px 错位 + 按钮文字下沉的本地页 → 看到 JSON finding 与特写图 → Agent 改 2 行 CSS → 再次调用显示 `0 findings`。 | `1270×760`，15–20 秒（适度 1.5× 加速等待段），`< 3MB` | dev.to 第六幕、`r/mcp`、Show HN 评论区补充 | **P1** |

### C. 需要新制作 / 截取的静态图（共 6 张，主要服务 Product Hunt 与长文）

| 编号 | 画面内容 | 尺寸要求 | 制作方式 | 用于渠道 | 优先度 |
| :---: | :--- | :--- | :--- | :--- | :---: |
| **图 P0** | **Product Hunt 产品 Logo / Thumbnail** | `240×240` PNG | 游标卡尺 + 红蓝像素导轨极简几何图标（高对比、缩略图清晰） | Product Hunt 必填 | **P2（PH 前）** |
| **图 P1** | **PH 画廊图 1：主视觉海报** | `1270×760` PNG | Figma/Excalidraw 以 `demo-report-wall.png` 为主体加标题与平台徽标 | Product Hunt | **P2（PH 前）** |
| **图 P2** | **PH 画廊图 2：4 格几何+光学特写拼图** | `1270×760` PNG | 拼接 `demo-pill-optical.png` + `demo-cross-card-drift.png` + `demo-row-misalign.png` + `demo-sibling-gap.png` | Product Hunt | **P2（PH 前）** |
| **图 P3** | **PH 画廊图 3：CLI/MCP + 多图层双栏图** | `1270×760` PNG/GIF | 左侧高清终端/MCP 截图 + 右侧 `demo-dropdown-layer.png`（或直接用 GIF 1 替代） | Product Hunt | **P2（PH 前）** |
| **图 P4** | **PH 画廊图 4：iOS & Android 跨端红线并列图** | `1270×760` PNG | 左右拼 `demo-ios-overlap.png` + `demo-android-gap.png`，标注 `pt` / `dp` 单位 | Product Hunt | **P2（PH 前）** |
| **图 P5** | **PH 画廊图 5：Benchmark 信任背书数据卡** | `1270×760` PNG | 可视化 `95.1% Recall (historical 200 cases) / 0.50ms / 46 Rules (42+4) / 11 OSS Sites`（数据源自 `docs/BENCHMARK_REPORT.md`） | Product Hunt、dev.to 第五幕 | **P1/P2** |
