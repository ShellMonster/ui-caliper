<!-- AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY. -->
<!-- Single Source of Truth: docs/corpus/sites.json -->
<!-- Regenerate via: node scripts/sync-corpus-doc.mjs -->

# 线上真实网站测试语料库（Online Site Corpus）

> 本文件由 [`scripts/sync-corpus-doc.mjs`](../scripts/sync-corpus-doc.mjs) 从单一真源 [`docs/corpus/sites.json`](./corpus/sites.json) 自动生成，请勿直接手工修改。

- **语料版本**：`v1.3.0` · **更新日期**：`2026-12-23`
- **已入库站点**：**487** 站（其中可正常扫描 `active`：**474** 站；已记录 WAF/拦截边界样本 `blocked-waf`：**13** 站；限流 `rate-limited`：**0** 站）
- **语言与脚本覆盖**：**17** 类语言标识（含 **8** 个 RTL 从右向左布局站点：`ar` / `he` / `fa`）
- **预检避坑清单**：**244** 个未入库被拦截/超时候选 URL（与已入库站点严格去重隔离）

## 1. 语料总览统计

### 1.1 按分类分布（Category）

| 分类 ID | 说明 | 总站点数 | Active | Blocked/Limited | 占比 |
|---|---|---:|---:|---:|---:|
| [`design-system`](#category-design-system) | 设计系统与组件库 (Design Systems & Component Libraries) | 45 | 45 | 0 | 9.2% |
| [`admin-dashboard`](#category-admin-dashboard) | 后台管理与 BI 看板 (Admin Panels, Data Grids & BI Dashboards) | 21 | 21 | 0 | 4.3% |
| [`devtools-opensource`](#category-devtools-opensource) | 开发工具与开源生态 (DevTools, Docs & Open-Source Portals) | 96 | 95 | 1 | 19.7% |
| [`status-monitoring`](#category-status-monitoring) | 服务状态与可观测性看板 (Status Pages & Monitoring) | 7 | 7 | 0 | 1.4% |
| [`data-leaderboards`](#category-data-leaderboards) | 行情数据、基准评测与排行榜 (Market Data, Benchmarks & Leaderboards) | 13 | 13 | 0 | 2.7% |
| [`saas-pricing`](#category-saas-pricing) | SaaS 官网与定价页 (SaaS Landings & Pricing Pages) | 30 | 30 | 0 | 6.2% |
| [`auth-forms`](#category-auth-forms) | 登录认证、表单与配置器 (Auth, Contact, Configurators & Checkout Forms) | 15 | 15 | 0 | 3.1% |
| [`calculators-tools`](#category-calculators-tools) | 交互式计算器与实用工具 (Interactive Calculators & Utility Tools) | 14 | 14 | 0 | 2.9% |
| [`enterprise-tech`](#category-enterprise-tech) | 科技大厂与企业官网 (Tech Giants & Enterprise Portals) | 29 | 27 | 2 | 6.0% |
| [`retail-commerce`](#category-retail-commerce) | 消费零售与品牌电商 (Retail, Catalogs & Consumer Brands) | 19 | 19 | 0 | 3.9% |
| [`real-estate-local`](#category-real-estate-local) | 房产租售与本地分类信息 (Real Estate & Local Classifieds) | 7 | 7 | 0 | 1.4% |
| [`finance-travel`](#category-finance-travel) | 金融支付与航旅物流 (Finance, Logistics & Travel) | 25 | 25 | 0 | 5.1% |
| [`university`](#category-university) | 国内外高校门户 (Universities) | 33 | 30 | 3 | 6.8% |
| [`healthcare`](#category-healthcare) | 医疗健康与生命科学 (Healthcare, Hospitals & Medical Portals) | 6 | 6 | 0 | 1.2% |
| [`education-learning`](#category-education-learning) | 在线教育与数字馆藏 (Online Education, MOOCs & Digital Libraries) | 7 | 7 | 0 | 1.4% |
| [`gov-public-research`](#category-gov-public-research) | 政务、博物馆与科研机构 (Gov, Public & Research Institutions) | 49 | 43 | 6 | 10.1% |
| [`news-media`](#category-news-media) | 新闻媒体与科技资讯 (News & Tech Media) | 23 | 22 | 1 | 4.7% |
| [`knowledge-community`](#category-knowledge-community) | 百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds) | 48 | 48 | 0 | 9.9% |

### 1.2 按语言与书写方向分布（Language & RTL）

| 语言 | 书写方向 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| English (`en`) | LTR | 342 | 331 | 70.2% |
| 简体中文 (`zh`) | LTR | 92 | 92 | 18.9% |
| 한국어 (`ko`) | LTR | 10 | 10 | 2.1% |
| 日本語 (`ja`) | LTR | 9 | 9 | 1.8% |
| Deutsch (`de`) | LTR | 8 | 7 | 1.6% |
| 繁體中文 (`zh-Hant`) | LTR | 6 | 6 | 1.2% |
| العربية (`ar`, RTL) | **RTL** | 4 | 3 | 0.8% |
| 多语/地理定向 (`mixed`) | LTR | 4 | 4 | 0.8% |
| فارسی (`fa`, RTL) | **RTL** | 2 | 2 | 0.4% |
| Français (`fr`) | LTR | 2 | 2 | 0.4% |
| עברית (`he`, RTL) | **RTL** | 2 | 2 | 0.4% |
| Español (`es`) | LTR | 1 | 1 | 0.2% |
| हिन्दी (`hi`) | LTR | 1 | 1 | 0.2% |
| Italiano (`it`) | LTR | 1 | 1 | 0.2% |
| Português (`pt`) | LTR | 1 | 1 | 0.2% |
| ไทย (`th`) | LTR | 1 | 1 | 0.2% |
| Tiếng Việt (`vi`) | LTR | 1 | 1 | 0.2% |

### 1.3 按分层分布（Tier）

| Tier | 说明 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| `tier0-golden` | Tier 0 · 黄金基线 (Golden Baseline) | 12 | 12 | 2.5% |
| `tier1-structured` | Tier 1 · 结构化应用与组件 (Structured Apps & UI Kits) | 60 | 60 | 12.3% |
| `tier2-wild` | Tier 2 · 真实公网站点 (Wild Production Sites) | 358 | 346 | 73.5% |
| `tier3-stress` | Tier 3 · 压力与边界样本 (Stress: Shadow DOM / RTL / Dense) | 57 | 56 | 11.7% |

### 1.4 按采集来源批次分布（Discovery Batch）

| 来源批次 | 说明 | 站点数 | Active |
|---|---|---:|---:|
| `baseline-2026-12-19` | 首批基准语料 (`baseline-2026-12-19`) | 20 | 20 |
| `swe2-wild-2026-12-19` | 多元公网实扫 (`swe2-wild-2026-12-19`) | 24 | 23 |
| `hunter-a-cn` | Hunter A · 中文全景 (`hunter-a-cn`) | 30 | 30 |
| `hunter-b-biz` | Hunter B · 全球商业/SaaS/零售 (`hunter-b-biz`) | 30 | 28 |
| `hunter-c-apps` | Hunter C · 开源后台/设计系统/WC (`hunter-c-apps`) | 32 | 32 |
| `hunter-d-global` | Hunter D · 全球高校/科研/媒体/RTL (`hunter-d-global`) | 53 | 43 |
| `hunter-e-niches` | Hunter E · 垂直行业 (医疗/教育/航旅/法治/文化) (`hunter-e-niches`) | 30 | 30 |
| `hunter-f-subpages` | Hunter F · 深度功能内页 (定价/表单/搜索/文档/详情) (`hunter-f-subpages`) | 30 | 30 |
| `hunter-g-commerce` | Hunter G · 电商类目/房产/计算器/航旅/B2B 表单 (`hunter-g-commerce`) | 30 | 30 |
| `hunter-h-multilingual` | Hunter H · 14 语种国际化与 RTL (`hunter-h-multilingual`) | 30 | 30 |
| `hunter-i-dense-apps` | Hunter I · 状态监控/行情数据/排行榜/高密度 Web 应用 (`hunter-i-dense-apps`) | 30 | 30 |
| `hunter-j-github` | `hunter-j-github` | 30 | 30 |
| `hunter-k-baidu-cn` | `hunter-k-baidu-cn` | 30 | 30 |
| `hunter-l-forums` | `hunter-l-forums` | 30 | 30 |
| `hunter-n-npm-homepages` | `hunter-n-npm-homepages` | 30 | 30 |
| `hunter-m-indie-tools` | `hunter-m-indie-tools` | 28 | 28 |

## 2. 分目录站点清单

<a id="category-design-system"></a>

### 设计系统与组件库 (Design Systems & Component Libraries)（45）

主流组件库文档、企业设计系统、Web Components 与 Storybook 示例。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `tailwindcss` | [tailwindcss.com](https://tailwindcss.com/) | `clean-baseline` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | Tailwind CSS official homepage clean baseline [R1: D 4a/1f, M 4a/0f] |
| `antd` | [ant.design](https://ant.design/components/overview) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Ant Design components overview [R1: D 20a/7f, M 4a/1f] |
| `arco-design` | [arco.design](https://arco.design/react/components/button) | `component-library` | `mixed` | `tier1-structured` | `active` | `baseline-2026-12-19` | Arco Design React Button docs (EN/ZH) [R1: D 31a/4f, M 12a/2f] |
| `carbon` | [carbondesignsystem.com](https://carbondesignsystem.com/components/data-table/usage) | `enterprise-design-system` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | IBM Carbon DataTable 用法页 [R1: D 11a/7f, M 19a/17f] |
| `chakra-docs` | [chakra-ui.com](https://chakra-ui.com/docs/components/button) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Chakra UI 组件文档(Button) [R1: D 16a/5f, M 14a/1f] |
| `daisyui` | [daisyui.com](https://daisyui.com/components/button) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | DaisyUI 组件文档(Button) [R1: D 25a/14f, M 23a/15f] |
| `element-plus` | [element-plus.org](https://element-plus.org/en-US/component/button.html) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Element Plus Button component demo [R1: D 39a/34f, M 36a/28f] |
| `flowbite` | [flowbite.com](https://flowbite.com/docs/components/tables) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Flowbite 组件文档(Tables) [R1: D 23a/9f, M 15a/16f] |
| `govuk` | [design-system.service.gov.uk](https://design-system.service.gov.uk/components/table) | `enterprise-design-system` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | GOV.UK Design System Table [R1: D 5a/0f, M 6a/0f] |
| `headlessui` | [headlessui.com](https://headlessui.com/react/menu) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Headless UI React Menu 文档 [R1: D 8a/0f, M 7a/2f] |
| `heroui` | [www.heroui.com](https://www.heroui.com/docs/components/table) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | HeroUI 组件文档(Table) [R1: D 22a/9f, M 20a/7f] |
| `m3-material` | [m3.material.io](https://m3.material.io/components) | `enterprise-design-system` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Material Design 3 组件总览 [R1: D 4a/0f, M 4a/0f] |
| `mantine` | [mantine.dev](https://mantine.dev/core/button) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Mantine core Button docs (multi-layer) [R1: D 29a/40f, M 25a/4f] |
| `naive-ui` | [www.naiveui.com](https://www.naiveui.com/en-US/os-theme/components/button) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Naive UI Button component demo (SPA hydration) [R1: D 0a/0f, M 29a/21f] |
| `primevue` | [primevue.org](https://primevue.org/button) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | PrimeVue Button component demo [R1: D 30a/7f, M 28a/3f] |
| `quasar` | [quasar.dev](https://quasar.dev/vue-components/table) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Quasar QTable 组件文档 [R1: D 17a/3f, M 11a/5f] |
| `radix-playground` | [www.radix-ui.com](https://www.radix-ui.com/themes/playground) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Radix Themes interactive playground (multi-layer) [R1: D 17a/3f, M 18a/6f] |
| `react-aria-spectrum` | [react-spectrum.adobe.com](https://react-spectrum.adobe.com/react-aria/Table.html) | `enterprise-design-system` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Adobe React Aria Table(Spectrum) [R1: D 13a/1f, M 10a/0f] |
| `tdesign` | [tdesign.tencent.com](https://tdesign.tencent.com/react/components/table) | `component-library` | `zh` | `tier1-structured` | `active` | `hunter-c-apps` | TDesign React Table 文档 [R1: D 3a/1f, M 2a/1f] |
| `uswds` | [designsystem.digital.gov](https://designsystem.digital.gov/) | `enterprise-design-system` | `en` | `tier1-structured` | `active` | `hunter-d-global` | US Web Design System (USWDS) official site [R1: D 9a/0f, M 4a/1f] |
| `vant` | [vant-ui.github.io](https://vant-ui.github.io/vant/#/en-US/form) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Vant Form 移动端组件文档 [R1: D 6a/1f, M 5a/1f] |
| `vuetify` | [vuetifyjs.com](https://vuetifyjs.com/en/components/buttons) | `component-library` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Vuetify Buttons component docs [R1: D 34a/11f, M 22a/15f] |
| `fluent-storybook` | [react.fluentui.dev](https://react.fluentui.dev/?path=/docs/components-button-button--docs) | `enterprise-design-system` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Microsoft Fluent 2 Storybook Button [R1: D 6a/4f, M 1a/0f] |
| `lit-playground` | [lit.dev](https://lit.dev/playground) | `web-components` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Lit Playground 交互编辑器 [R1: D 6a/0f, M 5a/1f] |
| `polaris` | [polaris.shopify.com](https://polaris.shopify.com/components/data-table) | `enterprise-design-system` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Shopify Polaris DataTable; 0 atoms in R1 (Shadow DOM / custom elements blind spot) [R1: D 0a/0f, M 0a/0f] |
| `shoelace` | [shoelace.style](https://shoelace.style/components/dialog) | `web-components` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Shoelace Web Components Dialog [R1: D 11a/6f, M 11a/4f] |
| `spectrum-wc` | [opensource.adobe.com](https://opensource.adobe.com/spectrum-web-components/storybook/index.html) | `web-components` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Adobe Spectrum Web Components Storybook; Storybook 3-pane Web Components stress case [R1: D 30a/32f, M 6a/7f] |
| `vaadin` | [vaadin.com](https://vaadin.com/docs/latest/components/grid) | `web-components` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Vaadin Grid 组件文档 [R1: D 23a/13f, M 8a/1f] |
| `webawesome` | [webawesome.com](https://webawesome.com/docs/components/dialog) | `web-components` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Web Awesome Dialog 文档 [R1: D 13a/4f, M 8a/3f] |
| `storybook-showcase` | [storybook.js.org](https://storybook.js.org/showcase) | `component-showcase` | `en` | `tier1-structured` | `active` | `hunter-i-dense-apps` | Storybook Component Showcase [R3: D 27a/5f, M 10a/0f] |
| `98css-ghp` | [jdan.github.io](https://jdan.github.io/98.css/) | `retro-css-ghp` | `en` | `tier3-stress` | `active` | `hunter-j-github` | gh:jdan/98.css (GitHub Pages) \| R4 caliper@0.8.1: D 5a/100s/0f/0g (low-coverage), M 4a/100s/0f/0g (low-coverage) |
| `react95` | [react95.io](https://react95.io/) | `retro-component-lib` | `en` | `tier3-stress` | `active` | `hunter-j-github` | gh:react95-io/React95 \| R4 caliper@0.8.1: D 0a/0s/0f/0g (unscorable), M 0a/0s/0f/0g (unscorable) |
| `semi-design` | [semi.design](https://semi.design/) | `component-library` | `zh` | `tier1-structured` | `active` | `hunter-j-github` | gh:DouyinFE/semi-design \| R4 caliper@0.8.1: D 10a/89s/3f/0g (normal), M 4a/100s/0f/0g (low-coverage) |
| `base-ui` | [base-ui.com](https://base-ui.com/) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-j-github` | gh:mui/base-ui \| R4 caliper@0.8.1: D 6a/91.9s/0f/0g (normal), M 4a/100s/0f/0g (low-coverage) |
| `hyperui` | [hyperui.dev](https://hyperui.dev/) | `component-showcase` | `en` | `tier1-structured` | `active` | `hunter-j-github` | gh:markmead/hyperui \| R4 caliper@0.8.1: D 14a/88s/2f/0g (normal), M 10a/84.4s/2f/0g (normal) |
| `reactbits` | [reactbits.dev](https://reactbits.dev/) | `component-showcase` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:DavidHDev/react-bits \| R4 caliper@0.8.1: D 20a/100s/0f/0g (normal), M 12a/97s/0f/0g (normal) |
| `shadcn-vue` | [shadcn-vue.com](https://shadcn-vue.com/) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-j-github` | gh:unovue/shadcn-vue \| R4 caliper@0.8.1: D 39a/77.2s/7f/0g (normal), M 6a/96.4s/2f/0g (normal) |
| `mudblazor` | [mudblazor.com](https://mudblazor.com/) | `component-library` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:MudBlazor/MudBlazor \| R4 caliper@0.8.1: D 52a/55.7s/9f/4g (normal), M 11a/100s/0f/0g (normal) |
| `bootstrap-vue-next` | [bootstrap-vue-next.github.io](https://bootstrap-vue-next.github.io/bootstrap-vue-next/) | `github-pages-ui` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:bootstrap-vue/bootstrap-vue (GitHub Pages) \| R4 caliper@0.8.1: D 0a/0s/0f/0g (low-coverage), M 10a/86.3s/3f/0g (normal) |
| `baidu-amis-ghp` | [baidu.github.io](https://baidu.github.io/amis/) | `low-code-ghp` | `zh` | `tier2-wild` | `active` | `hunter-j-github` | gh:baidu/amis (GitHub Pages) \| R4 caliper@0.8.1: D 32a/87.6s/2f/0g (normal), M 3a/100s/0f/0g (low-coverage) |
| `oat-ink` | [oat.ink](https://oat.ink/) | `minimal-css` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:knadh/oat \| R4 caliper@0.8.1: D 20a/100s/0f/0g (normal), M 9a/97.9s/0f/0g (normal) |
| `lucide-icons` | [lucide.dev](https://lucide.dev/icons/) | `icon-explorer` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 高密度图标浏览工具；卡片上下留白与标题亲密性告警 |
| `godly` | [recent.design](https://recent.design/?ref=godly) | `inspiration-grid` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 设计画廊（godly.website 跳转至 recent.design）；筛选胶囊 3.68:1 真实低对比度 |
| `rauno` | [rauno.me](https://rauno.me/) | `design-engineer` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 极简设计工程师作品集；桌面 0 原子(gridScore=0)，双端报告横向滚动溢出(+5208/+2624px) |
| `emilkowalski` | [emilkowal.ski](https://emilkowal.ski/) | `design-engineer` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 极简设计工程师个人站；双端 100 分基线 |

<a id="category-admin-dashboard"></a>

### 后台管理与 BI 看板 (Admin Panels, Data Grids & BI Dashboards)（21）

开源后台模板、企业级数据表格、图表库示例与分析仪表盘。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `shadcn-dashboard` | [ui.shadcn.com](https://ui.shadcn.com/examples/dashboard) | `clean-baseline` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | shadcn/ui Dashboard example (multi-layer baseline) [R1: D 24a/0f, M 6a/0f] |
| `shadcn-tasks` | [ui.shadcn.com](https://ui.shadcn.com/examples/tasks) | `clean-baseline` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | shadcn/ui Tasks table example (multi-layer baseline) [R1: D 28a/0f, M 6a/0f] |
| `adminlte` | [adminlte.io](https://adminlte.io/themes/v3) | `admin-template` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | AdminLTE v3 dashboard demo [R1: D 34a/2f, M 21a/1f] |
| `bootstrap-dash` | [getbootstrap.com](https://getbootstrap.com/docs/5.3/examples/dashboard) | `admin-template` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Bootstrap 官方 Dashboard 示例 [R1: D 7a/1f, M 9a/2f] |
| `coreui` | [coreui.io](https://coreui.io/demos/bootstrap/5.0/free) | `admin-template` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | CoreUI Free Bootstrap 5 admin template [R1: D 13a/2f, M 8a/3f] |
| `datatables` | [datatables.net](https://datatables.net/examples/styling/bootstrap5.html) | `datatable-demo` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | DataTables Bootstrap 5 styling example [R1: D 16a/2f, M 7a/4f] |
| `grafana-play` | [play.grafana.org](https://play.grafana.org/) | `bi-analytics` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Grafana Play 公开监控看板 [R1: D 19a/9f, M 3a/0f] |
| `plausible` | [plausible.io](https://plausible.io/plausible.io) | `bi-analytics` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Plausible 公开站点统计面板 [R1: D 8a/2f, M 7a/1f] |
| `refine-demo` | [example.admin.refine.dev](https://example.admin.refine.dev/) | `admin-template` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Refine 开源 Admin 公开 Demo [R1: D 21a/5f, M 7a/2f] |
| `sneat` | [demos.themeselection.com](https://demos.themeselection.com/sneat-bootstrap-html-admin-template-free/html) | `admin-template` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Sneat Bootstrap 后台免费预览 [R1: D 21a/15f, M 16a/4f] |
| `soybean-admin` | [soybeanjs.cn](https://soybeanjs.cn/soybean-admin-pro) | `admin-template` | `zh` | `tier1-structured` | `active` | `hunter-c-apps` | Soybean Admin Pro 公开预览 [R1: D 13a/3f, M 13a/4f] |
| `tabler` | [preview.tabler.io](https://preview.tabler.io/) | `admin-template` | `en` | `tier1-structured` | `active` | `baseline-2026-12-19` | Tabler Bootstrap admin dashboard preview [R1: D 33a/1f, M 7a/2f] |
| `tailadmin` | [demo.tailadmin.com](https://demo.tailadmin.com/) | `admin-template` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | TailAdmin 免费 Tailwind 后台预览 [R1: D 32a/19f, M 21a/3f] |
| `vben-admin` | [vben.vvbin.cn](https://vben.vvbin.cn/) | `admin-template` | `zh` | `tier1-structured` | `active` | `hunter-c-apps` | Vue Vben Admin 公开预览 [R1: D 9a/1f, M 9a/8f] |
| `ag-grid-demo` | [www.ag-grid.com](https://www.ag-grid.com/example/) | `enterprise-datagrid` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | AG Grid 100k+ Rows Live Finance Grid Demo [R3: D 33a/8f, M 17a/7f] |
| `handsontable-demo` | [handsontable.com](https://handsontable.com/demo) | `spreadsheet-grid` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | Handsontable Data Grid Demo [R3: D 9a/8f, M 9a/6f] |
| `echarts-examples` | [echarts.apache.org](https://echarts.apache.org/examples/en/index.html) | `chart-gallery` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Apache ECharts Examples Gallery [R3: D 9a/1f, M 2a/1f] |
| `tabulator-examples` | [tabulator.info](https://tabulator.info/examples/6.3) | `js-table-library` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Tabulator JS Table Examples [R3: D 20a/2f, M 5a/0f] |
| `chartjs-samples` | [www.chartjs.org](https://www.chartjs.org/docs/latest/samples/information.html) | `chart-library` | `en` | `tier1-structured` | `active` | `hunter-i-dense-apps` | Chart.js Live Samples [R3: D 11a/6f, M 6a/2f] |
| `homer-demo` | [homer-demo.netlify.app](https://homer-demo.netlify.app/) | `self-hosted-demo` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:homer-dashboard/homer (Netlify Demo) \| R4 caliper@0.8.1: D 22a/85s/7f/0g (normal), M 9a/91.9s/1f/0g (normal) |
| `dashy` | [dashy.to](https://dashy.to/) | `self-hosted-landing` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:lissy93/dashy \| R4 caliper@0.8.1: D 11a/97.5s/1f/0g (normal), M 5a/100s/0f/0g (low-coverage) |

<a id="category-devtools-opensource"></a>

### 开发工具与开源生态 (DevTools, Docs & Open-Source Portals)（96）

编程语言官网、开发文档、包注册表与在线交互开发工具。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `github-docs` | [docs.github.com](https://docs.github.com/en) | `docs-portal` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | GitHub Docs English portal clean baseline [R1: D 13a/1f, M 6a/2f] |
| `pkg-go-search` | [pkg.go.dev](https://pkg.go.dev/search?q=http) | `package-search` | `en` | `tier0-golden` | `active` | `hunter-f-subpages` | http - Search Results - Go Packages (filter-tabs, result-list, pagination) [R2: D 20a/0f, M 14a/0f] |
| `postgres-datatypes` | [www.postgresql.org](https://www.postgresql.org/docs/current/datatype.html) | `db-spec-table` | `en` | `tier0-golden` | `active` | `hunter-f-subpages` | PostgreSQL: Documentation: 19: Chapter 8. Data Types (spec-table, docs-nav) [R2: D 20a/0f, M 8a/0f] |
| `devdocs` | [devdocs.io](https://devdocs.io/css/grid) | `interactive-dev-tool` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | DevDocs CSS Grid 文档; subpath rendered 404 SPA shell in R1 [R1: D 4a/0f, M 4a/0f] |
| `transform-tools` | [transform.tools](https://transform.tools/json-to-typescript) | `interactive-dev-tool` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Transform.tools JSON->TS 转换器 [R1: D 13a/5f, M 8a/1f] |
| `crates-io` | [crates.io](https://crates.io/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | crates.io Rust package registry [R1: D 9a/1f, M 6a/1f] |
| `crates-search` | [crates.io](https://crates.io/search?q=serde) | `package-search` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Search Results for 'serde' - crates.io: Rust Package Registry (sort-dropdown, result-cards, badges, pagination) [R2: D 9a/0f, M 9a/0f] |
| `freebsd` | [www.freebsd.org](https://www.freebsd.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `hunter-d-global` | FreeBSD Project homepage [R1: D 10a/0f, M 7a/0f] |
| `github-features` | [github.com](https://github.com/features) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | GitHub Features marketing page [R1: D 11a/2f, M 6a/0f] |
| `gnu-org` | [www.gnu.org](https://www.gnu.org/) | `language-os-portal` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `golang` | [go.dev](https://go.dev/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Go dev portal [R1: D 5a/0f, M 5a/1f] |
| `homebrew` | [brew.sh](https://brew.sh/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Homebrew; simple portal [R1: D 6a/2f, M 6a/1f] |
| `homebrew-formulae` | [formulae.brew.sh](https://formulae.brew.sh/formula/) | `directory-list` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Homebrew Formulae: homebrew-core (search-bar, dense-table, directory) [R2: D 4a/1f, M 4a/0f] |
| `mdn` | [developer.mozilla.org](https://developer.mozilla.org/en-US) | `docs-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | MDN docs portal [R1: D 13a/2f, M 6a/2f] |
| `mdn-search` | [developer.mozilla.org](https://developer.mozilla.org/en-US/search?q=grid) | `docs-search` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Search \| MDN (search-bar, result-list, pagination) [R2: D 11a/0f, M 3a/0f] |
| `metacpan` | [metacpan.org](https://metacpan.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | MetaCPAN Perl package search [R1: D 2a/0f, M 3a/0f] |
| `packagist` | [packagist.org](https://packagist.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Packagist PHP Composer registry [R1: D 7a/2f, M 6a/0f] |
| `pkg-go-dev` | [pkg.go.dev](https://pkg.go.dev/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Go Packages registry [R1: D 3a/0f, M 3a/1f] |
| `playwright` | [playwright.dev](https://playwright.dev/) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | Playwright testing framework landing page [R1: D 7a/0f, M 6a/0f] |
| `playwright-api-page` | [playwright.dev](https://playwright.dev/docs/api/class-page) | `api-reference` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Page \| Playwright (three-col-docs, sidebar-tree, toc-right, code-blocks) [R2: D 14a/1f, M 8a/0f] |
| `pypi` | [pypi.org](https://pypi.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | PyPI; minimal page (low-atom baseline sample) [R1: D 3a/1f, M 4a/1f] |
| `python` | [www.python.org](https://www.python.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Python.org portal; dropdown nav [R1: D 15a/8f, M 3a/1f] |
| `qwen` | [qwen.ai](https://qwen.ai/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Qwen [R1: D 9a/1f, M 8a/2f] |
| `react-ref-useeffect` | [react.dev](https://react.dev/reference/react/useEffect) | `framework-reference` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | useEffect – React (three-col-docs, sidebar-tree, toc-right, callouts) [R2: D 12a/2f, M 8a/1f] |
| `rubygems` | [rubygems.org](https://rubygems.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | RubyGems; package registry [R1: D 5a/4f, M 4a/2f] |
| `rust` | [www.rust-lang.org](https://www.rust-lang.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Rust language portal [R1: D 5a/0f, M 5a/0f] |
| `stripe-api-charges` | [docs.stripe.com](https://docs.stripe.com/api/charges) | `rest-api-docs` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Charges \| Stripe API Reference (three-col-api, param-list, code-panel) [R2: D 10a/2f, M 4a/4f] |
| `tidb-docs` | [docs.pingcap.com](https://docs.pingcap.com/zh/tidb/stable) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | TiDB 产品文档 / TiDB 文档中心 [R1: D 6a/1f, M 7a/0f] |
| `ts-tsconfig-ref` | [www.typescriptlang.org](https://www.typescriptlang.org/tsconfig/) | `config-reference` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | TypeScript: TSConfig Reference - Docs on every TSConfig option (mega-index, dense-params, code-blocks) [R2: D 17a/1f, M 9a/0f] |
| `vite` | [vite.dev](https://vite.dev/) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | Vite frontend tooling landing page [R1: D 10a/1f, M 2a/1f] |
| `vitejs-cn` | [vitejs.cn](https://vitejs.cn/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Vue 生态圈中文导航站 / 发现 Vue 生态系统中最好的框架、UI 库、工具和构建工具 [R1: D 47a/3f, M 26a/5f] |
| `vuejs-cn` | [cn.vuejs.org](https://cn.vuejs.org/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Vue.js - 渐进式 JavaScript 框架 / Vue.js [R1: D 14a/7f, M 8a/7f] |
| `archlinux` | [archlinux.org](https://archlinux.org/) | `language-os-portal` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Arch Linux minimal portal [R1: D 6a/2f, M 6a/2f] |
| `bundlephobia` | [bundlephobia.com](https://bundlephobia.com/package/react-dom) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Bundlephobia 包体积分析 [R1: D 1a/0f, M 0a/0f] |
| `caniuse` | [caniuse.com](https://caniuse.com/css-grid) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | CanIUse 特性支持表 [R1: D 1a/0f, M 2a/0f] |
| `caniuse-flexbox` | [caniuse.com](https://caniuse.com/flexbox) | `compat-matrix` | `en` | `tier3-stress` | `active` | `hunter-f-subpages` | CSS Flexible Box Layout Module \| Can I use... Support tables for HTML5, CSS3, etc (browser-matrix, dense-table, status-badges) [R2: D 7a/1f, M 7a/0f] |
| `debian` | [www.debian.org](https://www.debian.org/) | `language-os-portal` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Debian classic dense OS homepage [R1: D 12a/6f, M 8a/4f] |
| `github-ts-issues` | [github.com](https://github.com/microsoft/TypeScript/issues) | `issue-tracker-list` | `en` | `tier3-stress` | `active` | `hunter-f-subpages` | Issues · microsoft/TypeScript · GitHub (filter-bar, issue-rows, label-pills, pagination) [R2: D 44a/12f, M 23a/7f] |
| `huggingface-models` | [huggingface.co](https://huggingface.co/models?sort=trending) | `ai-hub-filter` | `en` | `tier3-stress` | `active` | `hunter-f-subpages` | Models – Hugging Face (filter-sidebar, sort-dropdown, two-col-cards, tag-pills) [R2: D 69a/11f, M 17a/1f] |
| `infoq-cn` | [www.infoq.cn](https://www.infoq.cn/) | `docs-portal` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | InfoQ - 促进软件开发及相关领域知识与创新的传播-极客邦; 0 atoms & empty title in R1; verify SPA hydration vs anti-bot [R1: D 0a/0f, M 0a/0f] |
| `regex101` | [regex101.com](https://regex101.com/) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Regex101 正则交互工具 [R1: D 1a/0f, M 1a/1f] |
| `jwt-io` | [jwt.io](https://jwt.io/) | `dev-debugger` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | JWT.io Debugger [R3: D 31a/18f, M 13a/9f] |
| `cyberchef` | [gchq.github.io](https://gchq.github.io/CyberChef/) | `crypto-workbench` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | GCHQ CyberChef Workbench [R3: D 30a/14f, M 23a/16f] |
| `svgomg` | [jakearchibald.github.io](https://jakearchibald.github.io/svgomg/) | `asset-optimizer` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | SVGOMG SVG Optimizer [R3: D 3a/2f, M 3a/2f] |
| `carbon-now` | [carbon.now.sh](https://carbon.now.sh/) | `code-studio` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Carbon Code Image Studio [R3: D 16a/3f, M 14a/0f] |
| `mermaid-live` | [mermaid.live](https://mermaid.live/) | `diagram-editor` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | Mermaid Live Editor [R3: D 10a/3f, M 10a/1f] |
| `tailwind-play` | [play.tailwindcss.com](https://play.tailwindcss.com/) | `css-playground` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Tailwind Play Live Editor [R3: D 10a/7f, M 6a/3f] |
| `excalidraw` | [excalidraw.com](https://excalidraw.com/) | `web-app-whiteboard` | `en` | `tier3-stress` | `active` | `hunter-j-github` | gh:excalidraw/excalidraw (Live App) \| R4 caliper@0.8.1: D 25a/51s/10f/0g (normal), M 17a/93s/3f/0g (normal) |
| `drawnix` | [drawnix.com](https://drawnix.com/) | `web-app-whiteboard` | `zh` | `tier2-wild` | `active` | `hunter-j-github` | gh:plait-board/drawnix (Live App) \| R4 caliper@0.8.1: D 10a/100s/0f/0g (normal), M 11a/91s/2f/0g (normal) |
| `wbo-whiteboard` | [wbo.ophir.dev](https://wbo.ophir.dev/) | `web-app-whiteboard` | `en` | `tier3-stress` | `active` | `hunter-j-github` | gh:lovasoa/whitebophir (Live App) \| R4 caliper@0.8.1: D 4a/100s/0f/0g (low-coverage), M 2a/100s/0f/0g (low-coverage) |
| `hoppscotch` | [hoppscotch.io](https://hoppscotch.io/) | `web-app-api-client` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:hoppscotch/hoppscotch (Live App) \| R4 caliper@0.8.1: D 54a/16.97s/33f/0g (normal), M 33a/32.6s/25f/0g (normal) |
| `webmaker` | [webmaker.app](https://webmaker.app/) | `playground` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:chinchang/web-maker (Live App) \| R4 caliper@0.8.1: D 8a/98.8s/0f/0g (normal), M 7a/100s/0f/0g (normal) |
| `takenote` | [takenote.dev](https://takenote.dev/) | `web-app-notes` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:taniarascia/takenote (Live App) \| R4 caliper@0.8.1: D 3a/91.5s/2f/0g (low-coverage), M 4a/91.5s/2f/0g (low-coverage) |
| `jantt-ghp` | [ahmadhassan-bted.github.io](https://ahmadhassan-bted.github.io/Jantt/) | `github-pages-kanban` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:AhmadHassan-BTed/Jantt (GitHub Pages) \| R4 caliper@0.8.1: D 9a/99.4s/0f/0g (normal), M 39a/53.6s/20f/1g (normal) |
| `sandpack` | [sandpack.codesandbox.io](https://sandpack.codesandbox.io/) | `playground` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:codesandbox/sandpack \| R4 caliper@0.8.1: D 1a/94s/1f/0g (low-coverage), M 2a/100s/0f/0g (low-coverage) |
| `dbgate` | [www.dbgate.io](https://www.dbgate.io/) | `database-gui` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:dbgate/dbgate \| R4 caliper@0.8.1: D 10a/95s/2f/0g (normal), M 4a/100s/0f/0g (low-coverage) |
| `onlinedown` | [www.onlinedown.net](https://www.onlinedown.net/) | `software-download` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 华军软件园 [R4: D 42a/10f/s59.1(normal), M 2a/2f/s88(low-coverage), g=0+0] |
| `z01-cms` | [www.z01.com](https://www.z01.com/) | `cms-vendor` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 逐浪CMS [R4: D 36a/17f/s56.35(normal), M 10a/1f/s88.3(normal), g=7+11] |
| `tldraw` | [www.tldraw.com](https://www.tldraw.com/) | `whiteboard-playground` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 无限画布；53D+13M element-overlap 全系 hasDistinctSurface=false 透明热区重叠误报，评分被压至 2.52 |
| `svg-path-editor` | [yqnn.github.io](https://yqnn.github.io/svg-path-editor/) | `svg-editor` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 暗黑风 SVG 路径编辑器；2+1+2 按钮无分隔线间距告警 + 移动端 T1 12 项（桌面裁切行 38×2px） |
| `svgviewer` | [www.svgviewer.dev](https://www.svgviewer.dev/) | `svg-editor` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | SVG 预览编辑器；Search SVGs 放大镜 icon-text-misalign(-3px) 真缺陷 + 顶栏 0px 紧贴 |
| `cursor` | [www.cursor.com](https://www.cursor.com/) | `dark-saas-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | AI 编辑器暗黑官网；双端各 1 个 element-overlap |
| `warp` | [www.warp.dev](https://www.warp.dev/) | `dark-bento-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 暗黑 Bento AI 平台官网；插画网格 80 个无文字 button 触发 low-contrast-text 误报风暴 + 20 T1(截断8) |
| `zed` | [zed.dev](https://zed.dev/) | `dev-editor-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 现代编辑器官网；T0 双端 100 分，桌面 T1 20 项(截断18) |
| `trigger-dev` | [trigger.dev](https://trigger.dev/) | `dark-bento-devtools` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 暗黑 Bento DevTools；Start building now 尾随 chevron 导致 L:16.5/R:21.5px(-5px) 水平不对称 |
| `roadmap-sh` | [roadmap.sh](https://roadmap.sh/) | `interactive-roadmap` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 交互式开发者路线图看板；桌面 4 个 element-overlap + 2 T1 |
| `hono` | [hono.dev](https://hono.dev/) | `web-framework` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: hono@5.0.5 (Hono - Web framework built on Web Standards) [R4: D 20a/2f/0g, M 13a/1f/0g] |
| `biome` | [biomejs.dev](https://biomejs.dev/) | `toolchain-linter` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: @biomejs/biome@2.6.12 (Biome, toolchain of the web) [R4: D 10a/1f/0g, M 7a/0f/0g] |
| `rsbuild` | [rsbuild.rs](https://rsbuild.rs/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: @rsbuild/core@2.3.10 (Rsbuild - Rspack based build tool) [R4: D 15a/2f/0g, M 8a/1f/0g] |
| `rolldown` | [rolldown.rs](https://rolldown.rs/) | `bundler` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: rolldown@1.5.1 (Rolldown) [R4: D 11a/0f/0g, M 5a/0f/0g] |
| `oxlint` | [oxc.rs](https://oxc.rs/docs/guide/usage/linter) | `docs-linter` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: oxlint@1.99.0 (Oxlint \| The JavaScript Oxidation Compiler) [R4: D 22a/1f/1g, M 7a/2f/0g] |
| `qwik` | [qwik.dev](https://qwik.dev/) | `web-framework` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: @builder.io/qwik@1.20.5 (Framework reimagined for the edge! 📚 Qwik Documentation) [R4: D 11a/1f/0g, M 3a/2f/0g] |
| `astro` | [astro.build](https://astro.build/) | `web-framework` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: astro@7.5.3 (Astro) [R4: D 6a/0f/0g, M 6a/0f/0g] |
| `floating-ui` | [floating-ui.com](https://floating-ui.com/) | `ui-positioning-demo` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: @floating-ui/dom@1.8.1 (Floating UI - Create tooltips, popovers, dropdowns, and more) [R4: D 3a/0f/0g, M 1a/1f/0g] |
| `sonner` | [sonner.emilkowal.ski](https://sonner.emilkowal.ski/) | `ui-toast-demo` | `en` | `tier0-golden` | `active` | `hunter-n-npm-homepages` | npm: sonner@2.0.8 (Sonner) [R4: D 6a/2f/0g, M 6a/2f/0g] |
| `vaul` | [vaul.emilkowal.ski](https://vaul.emilkowal.ski/) | `ui-drawer-demo` | `en` | `tier0-golden` | `active` | `hunter-n-npm-homepages` | npm: vaul@1.1.2 (Vaul) [R4: D 2a/0f/0g, M 2a/0f/0g] |
| `tiptap` | [tiptap.dev](https://tiptap.dev/) | `rich-text-editor` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: @tiptap/core@3.35.3 (Tiptap: Rich text editor and document infrastructure) [R4: D 10a/0f/0g, M 4a/0f/0g] |
| `plate` | [platejs.org](https://platejs.org/) | `rich-text-editor` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: @udecode/plate@49.0.0 (Build your rich-text editor - Plate) [R4: D 50a/15f/4g, M 19a/1f/0g] |
| `gsap` | [gsap.com](https://gsap.com/) | `animation-engine` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: gsap@3.15.1 (Homepage \| GSAP) [R4: D 10a/0f/0g, M 4a/0f/0g] |
| `antv-g6` | [g6.antv.antgroup.com](https://g6.antv.antgroup.com/) | `graph-viz` | `zh` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: @antv/g6@5.1.1 (G6 图可视化引擎) [R4: D 19a/7f/0g, M 14a/9f/0g] |
| `reactflow` | [reactflow.dev](https://reactflow.dev/) | `node-graph-demo` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: @xyflow/react@13.1.0 (Node-Based UIs in React - React Flow) [R4: D 23a/5f/0g, M 14a/3f/2g] |
| `pixijs` | [pixijs.com](https://pixijs.com/) | `webgl-2d-engine` | `en` | `tier3-stress` | `active` | `hunter-n-npm-homepages` | npm: pixi.js@8.24.0 (PixiJS \| The HTML5 Creation Engine, now in 2D and 3D) [R4: D 20a/2f/0g, M 4a/0f/0g] |
| `zod` | [zod.dev](https://zod.dev/) | `schema-validation` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: zod@4.6.7 (Intro \| Zod) [R4: D 11a/3f/1g, M 8a/3f/0g] |
| `valibot` | [valibot.dev](https://valibot.dev/) | `schema-validation` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: valibot@1.6.0 (Valibot: The modular and type safe schema library) [R4: D 9a/0f/0g, M 9a/2f/0g] |
| `arktype` | [arktype.io](https://arktype.io/) | `schema-validation` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: arktype@3.0.11 (ArkType · TypeScript's smallest, fastest validator) [R4: D 12a/0f/0g, M 10a/2f/0g] |
| `effect` | [effect.website](https://effect.website/) | `ts-runtime-platform` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: effect@4.2.1 (Effect \| TypeScript for the AI Era) [R4: D 20a/0f/0g, M 14a/2f/5g] |
| `drizzle-orm` | [orm.drizzle.team](https://orm.drizzle.team/) | `orm-database` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: drizzle-orm@0.45.4 (Drizzle ORM - next gen TypeScript ORM.) [R4: D 14a/0f/0g, M 5a/0f/0g] |
| `better-auth` | [better-auth.com](https://better-auth.com/) | `auth-framework` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: better-auth@1.7.31 (Better Auth) [R4: D 11a/3f/0g, M 10a/4f/0g] |
| `kysely` | [kysely.dev](https://kysely.dev/) | `sql-query-builder` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: kysely@0.29.10 (Kysely — Type-safe SQL query builder for TypeScript) [R4: D 20a/1f/0g, M 9a/0f/0g] |
| `vitest` | [vitest.dev](https://vitest.dev/) | `testing-framework` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: vitest@5.1.2 (Vitest \| Next Generation testing framework) [R4: D 9a/1f/0g, M 4a/0f/0g] |
| `msw` | [mswjs.io](https://mswjs.io/) | `api-mocking` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: msw@3.0.13 (Mock Service Worker - API mocking library for browser and Node.js) [R4: D 8a/0f/0g, M 3a/0f/0g] |
| `fakerjs` | [fakerjs.dev](https://fakerjs.dev/) | `testing-data-docs` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: @faker-js/faker@10.6.0 (Faker) [R4: D 25a/1f/0g, M 11a/1f/0g] |
| `ai-sdk` | [ai-sdk.dev](https://ai-sdk.dev/docs) | `ai-sdk-docs` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: ai@7.1.18 (AI SDK by Vercel \| AI SDK) [R4: D 24a/2f/1g, M 7a/1f/0g] |
| `mastra` | [mastra.ai](https://mastra.ai/) | `ai-agent-framework` | `en` | `tier2-wild` | `active` | `hunter-n-npm-homepages` | npm: mastra@1.44.1 (TypeScript AI Framework for Agents and Apps \| Mastra) [R4: D 12a/1f/4g, M 2a/0f/0g] |
| `knip` | [knip.dev](https://knip.dev/) | `cli-code-quality` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: knip@6.57.0 (Declutter your JavaScript & TypeScript projects \| Knip) [R4: D 9a/0f/0g, M 4a/3f/0g] |
| `pnpm` | [pnpm.io](https://pnpm.io/) | `package-manager` | `en` | `tier1-structured` | `active` | `hunter-n-npm-homepages` | npm: pnpm@12.30.1 (Fast, disk space efficient package manager \| pnpm) [R4: D 17a/5f/0g, M 11a/4f/0g] |

<a id="category-status-monitoring"></a>

### 服务状态与可观测性看板 (Status Pages & Monitoring)（7）

云服务与 AI 平台实时状态页、组件可用性矩阵与运维监控面板。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `github-status` | [www.githubstatus.com](https://www.githubstatus.com/) | `cloud-status` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | GitHub Status [R3: D 13a/0f, M 6a/0f] |
| `cloudflare-status` | [www.cloudflarestatus.com](https://www.cloudflarestatus.com/) | `cloud-status` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | Cloudflare Status [R3: D 13a/1f, M 9a/1f] |
| `vercel-status` | [www.vercel-status.com](https://www.vercel-status.com/) | `cloud-status` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Vercel Status [R3: D 3a/0f, M 3a/0f] |
| `openai-status` | [status.openai.com](https://status.openai.com/) | `cloud-status` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | OpenAI Status [R3: D 15a/4f, M 10a/2f] |
| `gcp-status` | [status.cloud.google.com](https://status.cloud.google.com/) | `cloud-status` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | Google Cloud Service Health [R3: D 6a/1f, M 5a/1f] |
| `anthropic-status` | [status.anthropic.com](https://status.anthropic.com/) | `cloud-status` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Anthropic Claude Status [R3: D 10a/1f, M 9a/0f] |
| `linux-dash-ghp` | [afaqurk.github.io](https://afaqurk.github.io/linux-dash/) | `github-pages-demo` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:tariqbuilds/linux-dash (GitHub Pages) \| R4 caliper@0.8.1: D 21a/74s/11f/0g (normal), M 5a/100s/0f/0g (low-coverage) |

<a id="category-data-leaderboards"></a>

### 行情数据、基准评测与排行榜 (Market Data, Benchmarks & Leaderboards)（13）

金融行情汇率表、宏观数据探索器、硬件/模型基准测试与体育电竞榜单。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `companiesmarketcap` | [companiesmarketcap.com](https://companiesmarketcap.com/) | `market-cap-table` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | CompaniesMarketCap Global Table [R3: D 22a/6f, M 12a/2f] |
| `ecb-fx-rates` | [www.ecb.europa.eu](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) | `fx-table` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | ECB Euro Reference Exchange Rates [R3: D 17a/4f, M 10a/3f] |
| `owid-life-expectancy` | [ourworldindata.org](https://ourworldindata.org/grapher/life-expectancy) | `macro-data-explorer` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Our World in Data Grapher [R3: D 31a/16f, M 17a/0f] |
| `eastmoney-hs-a` | [quote.eastmoney.com](https://quote.eastmoney.com/center/gridlist.html#hs_a_board) | `cn-stock-quotes` | `zh` | `tier3-stress` | `active` | `hunter-i-dense-apps` | 东方财富 A股行情中心 [R3: D 35a/4f, M 15a/6f] |
| `x-rates-usd` | [www.x-rates.com](https://www.x-rates.com/table/?from=USD&amount=1) | `fx-table` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | X-Rates Currency Exchange Table [R3: D 23a/4f, M 12a/8f] |
| `fed-h15-rates` | [www.federalreserve.gov](https://www.federalreserve.gov/releases/h15/) | `macro-rates` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | Federal Reserve H.15 Selected Interest Rates [R3: D 22a/10f, M 8a/5f] |
| `techempower-benchmarks` | [www.techempower.com](https://www.techempower.com/benchmarks/) | `benchmark-table` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | TechEmpower Framework Benchmarks [R3: D 27a/18f, M 18a/12f] |
| `httparchive-state` | [httparchive.org](https://httparchive.org/reports/state-of-the-web) | `web-metrics-report` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | HTTP Archive State of the Web [R3: D 17a/0f, M 7a/0f] |
| `artificialanalysis-models` | [artificialanalysis.ai](https://artificialanalysis.ai/models) | `ai-leaderboard` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | Artificial Analysis LLM Leaderboard [R3: D 24a/2f, M 7a/2f] |
| `mlb-standings` | [www.mlb.com](https://www.mlb.com/standings) | `sports-standings` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | MLB Official Standings [R3: D 19a/12f, M 15a/3f] |
| `vlr-rankings` | [www.vlr.gg](https://www.vlr.gg/rankings) | `esports-rankings` | `en` | `tier2-wild` | `active` | `hunter-i-dense-apps` | VLR.gg Valorant Team Rankings [R3: D 26a/2f, M 13a/2f] |
| `passmark-cpu` | [www.cpubenchmark.net](https://www.cpubenchmark.net/high_end_cpus.html) | `hardware-benchmark` | `en` | `tier3-stress` | `active` | `hunter-i-dense-apps` | PassMark High End CPU Benchmarks [R3: D 11a/1f, M 5a/3f] |
| `perspective-ghp` | [perspective-dev.github.io](https://perspective-dev.github.io/) | `github-pages-bi` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:perspective-dev/perspective (GitHub Pages) \| R4 caliper@0.8.1: D 3a/100s/0f/0g (low-coverage), M 3a/100s/0f/0g (low-coverage) |

<a id="category-saas-pricing"></a>

### SaaS 官网与定价页 (SaaS Landings & Pricing Pages)（30）

高复杂度 B2B SaaS 落地页与多档位定价对比表。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `github-pricing` | [github.com](https://github.com/pricing) | `dev-platform-pricing` | `en` | `tier0-golden` | `active` | `hunter-f-subpages` | GitHub plans and pricing · GitHub (pricing-cards, comparison-matrix, billing-toggle) [R2: D 14a/0f, M 7a/0f] |
| `linear-pricing` | [linear.app](https://linear.app/pricing) | `saas-dark-pricing` | `en` | `tier0-golden` | `active` | `hunter-f-subpages` | Pricing – Linear (dark-mode, pricing-cards, comparison-matrix) [R2: D 20a/0f, M 7a/0f] |
| `datadog-pricing` | [www.datadoghq.com](https://www.datadoghq.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Datadog multi-product pricing page [R1: D 5a/1f, M 12a/1f] |
| `digitalocean-pricing` | [www.digitalocean.com](https://www.digitalocean.com/pricing) | `cloud-iaas-pricing` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Budget-Friendly Cloud Server Pricing \| DigitalOcean (pricing-tabs, pricing-table) [R2: D 19a/0f, M 6a/0f] |
| `figma-pricing` | [www.figma.com](https://www.figma.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Figma plans & pricing page [R1: D 4a/0f, M 4a/1f] |
| `fly-io` | [fly.io](https://fly.io/) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Fly.io cloud VM homepage [R1: D 6a/5f, M 2a/0f] |
| `linear` | [linear.app](https://linear.app/) | `saas-landing` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Linear; modern SaaS landing [R1: D 9a/0f, M 4a/1f] |
| `netlify-pricing` | [www.netlify.com](https://www.netlify.com/pricing/) | `cloud-pricing` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Pricing and Plans \| Netlify (pricing-cards, comparison-matrix, accordion) [R2: D 2a/0f, M 2a/0f] |
| `notion-pricing` | [www.notion.com](https://www.notion.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Notion pricing plans page [R1: D 27a/2f, M 13a/1f] |
| `posthog-pricing` | [posthog.com](https://posthog.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | PostHog interactive pricing page [R1: D 20a/8f, M 14a/5f] |
| `resend-pricing` | [resend.com](https://resend.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Resend email API pricing page [R1: D 8a/5f, M 1a/0f] |
| `stripe-pricing` | [stripe.com](https://stripe.com/pricing) | `fintech-pricing` | `mixed` | `tier2-wild` | `active` | `hunter-f-subpages` | Stripe の料金と手数料 \| シンプルで透明性の高い料金体系 (pricing-cards, fee-table); geo-redirects to /jp [R2: D 17a/0f, M 9a/2f] |
| `supabase-pricing` | [supabase.com](https://supabase.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Supabase pricing page [R1: D 21a/4f, M 5a/0f] |
| `vercel` | [vercel.com](https://vercel.com/) | `saas-landing` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Vercel dark marketing page [R1: D 8a/3f, M 2a/0f] |
| `vercel-pricing` | [vercel.com](https://vercel.com/pricing) | `cloud-pricing` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Vercel Pricing: Hobby, Pro, and Enterprise plans (pricing-cards, comparison-matrix) [R2: D 11a/0f, M 3a/0f] |
| `plane-oss` | [plane.so](https://plane.so/) | `oss-saas-landing` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:makeplane/plane \| R4 caliper@0.8.1: D 14a/100s/0f/0g (normal), M 7a/93.7s/0f/0g (normal) |
| `planka` | [planka.app](https://planka.app/) | `oss-kanban` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:plankanban/planka \| R4 caliper@0.8.1: D 2a/100s/0f/0g (low-coverage), M 2a/100s/0f/0g (low-coverage) |
| `nocodb` | [nocodb.com](https://nocodb.com/) | `oss-low-code` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:nocodb/nocodb \| R4 caliper@0.8.1: D 2a/100s/0f/0g (low-coverage), M 2a/100s/0f/0g (low-coverage) |
| `zhidieyun-price` | [www.zhidieyun.com](https://www.zhidieyun.com/price) | `oa-crm-pricing` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 织蝶云定价 [R4: D 12a/4f/s80.7(normal), M 2a/1f/s94(low-coverage), g=0+0] |
| `seeyon` | [www.seeyon.com](https://www.seeyon.com/) | `oa-platform` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 致远互联 [R4: D 14a/0f/s100(normal), M 0a/0f/s0(unscorable), g=0+0] |
| `jiandaoyun` | [www.jiandaoyun.com](https://www.jiandaoyun.com/) | `nocode-saas` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 简道云 [R4: D 24a/5f/s82(normal), M 17a/5f/s86.5(normal), g=0+0] |
| `fxiaoke` | [www.fxiaoke.com](https://www.fxiaoke.com/) | `crm-saas` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 纷享销客 [R4: D 12a/2f/s93.5(normal), M 3a/1f/s94(low-coverage), g=0+0] |
| `jackyun` | [www.jackyun.com](https://www.jackyun.com/) | `erp-saas` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 吉客云 [R4: D 16a/4f/s88.5(normal), M 10a/2f/s86.5(normal), g=0+0] |
| `suda3000` | [www.suda3000.net.cn](https://www.suda3000.net.cn/) | `legacy-erp` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 速达软件 [R4: D 18a/13f/s69.05(normal), M 8a/0f/s100(normal), g=0+0] |
| `weaver-oa` | [www.weaver.com.cn](https://www.weaver.com.cn/) | `oa-platform` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 泛微OA [R4: D 16a/2f/s95(normal), M 4a/0f/s100(low-coverage), g=0+0] |
| `raycast` | [www.raycast.com](https://www.raycast.com/) | `dark-bento-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 暗黑风独立开发工具官网；桌面 100 分，移动端 1 个裁切告警 |
| `framer` | [www.framer.com](https://www.framer.com/) | `dark-bento-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 现代建站工具暗黑官网；双端 100 分干净基线 |
| `midday` | [midday.ai](https://midday.ai/) | `dark-minimal-saas` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 极简暗黑独立财务 SaaS；双端近满分基线 |
| `modal` | [modal.com](https://modal.com/) | `dark-neon-infra` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 暗黑霓虹 AI 云平台；双端 100 分干净基线 |
| `elevenlabs` | [elevenlabs.io](https://elevenlabs.io/) | `dark-ai-landing` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | AI 语音暗黑官网；移动端 1 个 horizontal-page-overflow |

<a id="category-auth-forms"></a>

### 登录认证、表单与配置器 (Auth, Contact, Configurators & Checkout Forms)（15）

登录认证页、多栏结账表单、企业联系表单、预约与云定价配置器等强交互功能内页。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `bootstrap-checkout` | [getbootstrap.com](https://getbootstrap.com/docs/5.3/examples/checkout/) | `checkout-form` | `en` | `tier1-structured` | `active` | `hunter-f-subpages` | Checkout example · Bootstrap v5.3 (multi-column-form, radio-group, cart-summary) [R2: D 24a/2f, M 8a/2f] |
| `github-login` | [github.com](https://github.com/login) | `login-form` | `en` | `tier1-structured` | `active` | `hunter-f-subpages` | Sign in to GitHub · GitHub (auth-card, form-inputs, oauth-buttons) [R2: D 7a/1f, M 7a/1f] |
| `supabase-signin` | [supabase.com](https://supabase.com/dashboard/sign-in) | `login-form` | `en` | `tier1-structured` | `active` | `hunter-f-subpages` | Sign in \| Supabase Dashboard (dark-mode, split-auth, oauth-buttons) [R2: D 12a/1f, M 11a/1f] |
| `stripe-contact-sales` | [stripe.com](https://stripe.com/contact/sales) | `enterprise-contact-form` | `mixed` | `tier2-wild` | `active` | `hunter-f-subpages` | Stripe \| 営業チームへのお問い合わせ (split-form, multi-input, select-control); geo-redirects to /jp [R2: D 8a/1f, M 7a/0f] |
| `vercel-contact-sales` | [vercel.com](https://vercel.com/contact/sales) | `enterprise-contact-form` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Contact Sales - Vercel (split-form, multi-input, select-control) [R2: D 19a/3f, M 10a/3f] |
| `wikipedia-login` | [en.wikipedia.org](https://en.wikipedia.org/w/index.php?title=Special:UserLogin) | `login-form` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Log in - Wikipedia (form-inputs, checkbox, classic-layout) [R2: D 16a/3f, M 4a/3f] |
| `mongodb-contact` | [www.mongodb.com](https://www.mongodb.com/contact) | `enterprise-contact-form` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Contact Us \| MongoDB [R3: D 10a/4f, M 9a/11f] |
| `cal-com-sales` | [cal.com](https://cal.com/sales) | `meeting-scheduler` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Talk to Sales \| Cal.com [R3: D 21a/0f, M 9a/0f] |
| `tally-templates` | [tally.so](https://tally.so/templates) | `form-template-gallery` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | 100+ Free Online Form Templates \| Fully Customizable \| Tally [R3: D 14a/1f, M 12a/1f] |
| `jotform-order-templates` | [www.jotform.com](https://www.jotform.com/form-templates/category/order-form) | `order-form-templates` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | 5100+ Order Forms \| Jotform [R3: D 42a/14f, M 12a/3f] |
| `azure-pricing-calc` | [azure.microsoft.com](https://azure.microsoft.com/en-us/pricing/calculator/) | `cloud-quote-configurator` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Pricing Calculator \| Microsoft Azure [R3: D 38a/8f, M 15a/6f] |
| `gcp-pricing-calc` | [cloud.google.com](https://cloud.google.com/products/calculator) | `cloud-quote-configurator` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Google Cloud Pricing Calculator [R3: D 20a/10f, M 8a/4f] |
| `formbuilder` | [formbuilder.online](https://formbuilder.online/) | `form-builder-demo` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:kevinchappell/formBuilder (Live Demo) \| R4 caliper@0.8.1: D 9a/94s/1f/0g (normal), M 6a/43.5s/10f/0g (normal) |
| `opnform` | [opnform.com](https://opnform.com/) | `oss-form-builder` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:OpnForm/OpnForm \| R4 caliper@0.8.1: D 13a/97.5s/1f/0g (normal), M 9a/95.4s/1f/0g (normal) |
| `formbricks` | [formbricks.com](https://formbricks.com/) | `survey-platform` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 开源表单/问卷平台（替补 savvycal）；双端高分干净基线 |

<a id="category-calculators-tools"></a>

### 交互式计算器与实用工具 (Interactive Calculators & Utility Tools)（14）

房贷/税费/日期/单位换算等高密度输入与实时反馈表单工具页。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `calculator-net-mortgage` | [www.calculator.net](https://www.calculator.net/mortgage-calculator.html) | `mortgage-calculator` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Mortgage Calculator [R3: D 32a/6f, M 25a/3f] |
| `omnicalculator-mortgage` | [www.omnicalculator.com](https://www.omnicalculator.com/finance/mortgage) | `interactive-calculator` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Mortgage Calculator [R3: D 41a/2f, M 21a/4f] |
| `timeanddate-duration` | [www.timeanddate.com](https://www.timeanddate.com/date/duration.html) | `date-duration-calc` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Date Duration Calculator: Days Between Dates [R3: D 37a/6f, M 24a/15f] |
| `gov-uk-income-tax` | [www.tax.service.gov.uk](https://www.tax.service.gov.uk/estimate-paye-take-home-pay/your-pay) | `uk-gov-tax-calc` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | How much are you paid? - PAYE Tax Calculator - GOV.UK [R3: D 9a/0f, M 8a/1f] |
| `unitconverters-main` | [www.unitconverters.net](https://www.unitconverters.net/) | `unit-converter` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Unit Converter [R3: D 16a/1f, M 20a/7f] |
| `smartasset-income-tax` | [smartasset.com](https://smartasset.com/taxes/income-taxes) | `us-tax-calculator` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Federal Income Tax Calculator (2026-2027) [R3: D 31a/13f, M 10a/6f] |
| `rrule-ghp` | [jkbrzt.github.io](https://jkbrzt.github.io/rrule/) | `github-pages-demo` | `en` | `tier2-wild` | `active` | `hunter-j-github` | gh:jkbrzt/rrule (GitHub Pages) \| R4 caliper@0.8.1: D 11a/100s/0f/0g (normal), M 10a/88s/2f/0g (normal) |
| `tool-chinaz` | [tool.chinaz.com](https://tool.chinaz.com/) | `webmaster-tools` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 站长工具 [R4: D 20a/10f/s95.5(normal), M 24a/9f/s69.5(normal), g=0+1] |
| `diffchecker` | [www.diffchecker.com](https://www.diffchecker.com/) | `diff-tool` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 文本 Diff 工具；少量胶囊留白与对比度告警 |
| `cssgradient` | [cssgradient.io](https://cssgradient.io/) | `css-generator` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | CSS 渐变生成器；少量对比度/布局提示 |
| `neumorphism` | [neumorphism.io](https://neumorphism.io/) | `css-generator` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 新拟态阴影生成器；低缺陷基线 |
| `realtimecolors` | [www.realtimecolors.com](https://www.realtimecolors.com/) | `color-preview` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 实时配色预览器；双端 100 分干净基线 |
| `uicolors` | [uicolors.app](https://uicolors.app/generate) | `palette-configurator` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | Tailwind 调色板配置器；移动端 +103px 真实横向溢出 + teal 500/600 真实低对比度 + focus-clip 警示 |
| `shadow-palette` | [www.joshwcomeau.com](https://www.joshwcomeau.com/shadow-palette/) | `interactive-shadow-tool` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 交互式阴影配置器；桌面 98.2 分，移动端 2 项提示 |

<a id="category-enterprise-tech"></a>

### 科技大厂与企业官网 (Tech Giants & Enterprise Portals)（29）

全球及中国科技、消费电子与企业软件官网。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `aliyun` | [www.aliyun.com](https://www.aliyun.com/) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 阿里云-计算，为了无法计算的价值 [R1: D 8a/3f, M 8a/2f] |
| `apple` | [www.apple.com](https://www.apple.com/) | `global-tech` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Apple store homepage; image-dense [R1: D 3a/1f, M 6a/1f] |
| `atlassian` | [www.atlassian.com](https://www.atlassian.com/) | `global-tech` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Atlassian enterprise homepage [R1: D 4a/1f, M 4a/2f] |
| `byd` | [www.byd.com](https://www.byd.com/cn) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 比亚迪汽车官方网站首页 - 新能源汽车世界冠军 [R1: D 4a/1f, M 5a/2f] |
| `dji` | [www.dji.com](https://www.dji.com/cn) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | DJI 大疆创新 - 官方网站 [R1: D 5a/1f, M 2a/1f] |
| `feishu` | [www.feishu.cn](https://www.feishu.cn/) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 飞书｜字节跳动旗下AI工作平台 - 飞书官网 [R1: D 4a/3f, M 3a/0f] |
| `huawei` | [www.huawei.com](https://www.huawei.com/cn) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 华为 - 构建万物互联的智能世界; mobile viewport ERR_ABORTED in R1 [R1: D 1a/0f, M 0a/0f] |
| `hyundai-kr` | [www.hyundai.com](https://www.hyundai.com/kr/ko/e) | `kr-company` | `ko` | `tier2-wild` | `active` | `hunter-b-biz` | Hyundai Motor Korea homepage [R1: D 1a/0f, M 1a/0f] |
| `ibm` | [www.ibm.com](https://www.ibm.com/) | `global-tech` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | IBM corporate homepage [R1: D 7a/3f, M 3a/3f] |
| `jetbrains` | [www.jetbrains.com](https://www.jetbrains.com/) | `global-tech` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | JetBrains developer tools homepage [R1: D 9a/5f, M 4a/0f] |
| `lenovo` | [www.lenovo.com.cn](https://www.lenovo.com.cn/) | `cn-company` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 联想_lenovo笔记本电脑_平板电脑_手机_台式机_服务器_外设数码_联想官网A [R1: D 3a/1f, M 3a/1f] |
| `microsoft` | [www.microsoft.com](https://www.microsoft.com/en-us) | `global-tech` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Microsoft US homepage [R1: D 13a/4f, M 11a/1f] |
| `nvidia` | [www.nvidia.com](https://www.nvidia.com/en-us) | `global-tech` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | NVIDIA official US homepage [R1: D 3a/0f, M 3a/0f] |
| `orange-fr` | [www.orange.fr](https://www.orange.fr/) | `global-tech` | `fr` | `tier2-wild` | `active` | `hunter-b-biz` | Orange France telecom portal [R1: D 1a/0f, M 3a/0f] |
| `salesforce` | [www.salesforce.com](https://www.salesforce.com/) | `global-tech` | `en` | `tier2-wild` | `blocked-waf` | `hunter-b-biz` | WAF blocked ("Access Denied" in headless Chromium) |
| `siemens-de` | [www.siemens.com](https://www.siemens.com/de/de.html) | `global-tech` | `de` | `tier2-wild` | `blocked-waf` | `hunter-b-biz` | AWS WAF bot challenge ("Let's confirm you are human") |
| `naver` | [www.naver.com](https://www.naver.com/) | `kr-company` | `ko` | `tier3-stress` | `active` | `hunter-b-biz` | NAVER Korean dense portal homepage [R1: D 19a/4f, M 11a/4f] |
| `sony-jp` | [www.sony.jp](https://www.sony.jp/) | `global-tech` | `ja` | `tier3-stress` | `active` | `hunter-b-biz` | Sony Japan product & store portal (dense grid/overlap stress) [R1: D 14a/19f, M 12a/2f] |
| `xiaomi` | [www.mi.com](https://www.mi.com/) | `cn-company` | `zh` | `tier3-stress` | `active` | `swe2-wild-2026-12-19` | 小米官网; CN e-commerce company [R1: D 0a/0f, M 0a/0f] |
| `hitachi-jp` | [www.hitachi.co.jp](https://www.hitachi.co.jp/) | `jp-enterprise` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | 日立 (Hitachi Japan) [R3: D 14a/1f, M 9a/1f] |
| `sigenergy` | [www.sigenergy.com](https://www.sigenergy.com/) | `new-energy-storage` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 思格新能源 [R4: D 12a/2f/s91.5(normal), M 3a/1f/s94(low-coverage), g=1+0] |
| `adtechcn` | [www.adtechcn.com](https://www.adtechcn.com/) | `industrial-robotics` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 众为兴机器人 [R4: D 0a/0f/s0(unscorable), M 0a/1f/s0(unscorable), g=0+0] |
| `pylontech` | [www.pylontech.com.cn](https://www.pylontech.com.cn/) | `new-energy-storage` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 派能科技 [R4: D 3a/3f/s93(low-coverage), M 3a/3f/s93(low-coverage), g=0+0] |
| `growatt` | [www.growatt.com](https://www.growatt.com/) | `solar-inverter` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 古瑞瓦特 [R4: D 4a/6f/s78.75(low-coverage), M 2a/2f/s91.5(low-coverage), g=0+0] |
| `knd-cnc` | [www.knd.com.cn](https://www.knd.com.cn/) | `cnc-automation` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 凯恩帝数控 [R4: D 2a/2f/s88(low-coverage), M 1a/4f/s76(low-coverage), g=0+0] |
| `ctb-servo` | [www.ctb.com.cn](https://www.ctb.com.cn/) | `servo-motor` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 超同步股份 [R4: D 7a/0f/s100(normal), M 0a/0f/s0(unscorable), g=0+0] |
| `linyang` | [www.linyang.com](https://www.linyang.com/) | `new-energy-storage` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 林洋能源 [R4: D 11a/9f/s82(normal), M 3a/0f/s100(low-coverage), g=0+0] |
| `snohetta` | [www.snohetta.com](https://www.snohetta.com/) | `editorial-portfolio` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 建筑事务所作品集；移动端浮动图标真实碰撞 Latest News 标题(+8.38px) |
| `studiofeixen` | [studiofeixen.ch](https://studiofeixen.ch/) | `experimental-typography` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 瑞士实验性排版工作室；#mce-EMAIL 暗色输入框 2.07:1 低对比度 + 移动端横向溢出 |

<a id="category-retail-commerce"></a>

### 消费零售与品牌电商 (Retail, Catalogs & Consumer Brands)（19）

跨国零售、商品类目筛选网格、汽车与消费品品牌商店。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `books-toscrape-cat` | [books.toscrape.com](https://books.toscrape.com/catalogue/category/books/science-fiction_16/index.html) | `ecommerce-category` | `en` | `tier1-structured` | `active` | `hunter-f-subpages` | Science Fiction \| Books to Scrape - Sandbox (category-sidebar, product-grid, cta-buttons) [R2: D 11a/5f, M 2a/0f] |
| `apple-buy-macbook` | [www.apple.com](https://www.apple.com/shop/buy-mac/macbook-air) | `ecommerce-pdp` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Buy MacBook Air - Apple (product-configurator, variant-cards, sticky-summary) [R2: D 20a/0f, M 8a/1f] |
| `gap` | [www.gap.com](https://www.gap.com/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Gap US apparel storefront [R1: D 1a/0f, M 1a/0f] |
| `ikea` | [www.ikea.com](https://www.ikea.com/us/en) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | IKEA US retail homepage [R1: D 2a/0f, M 2a/0f] |
| `muji-us` | [www.muji.us](https://www.muji.us/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | MUJI USA retail homepage [R1: D 6a/1f, M 3a/4f] |
| `nintendo-us` | [www.nintendo.com](https://www.nintendo.com/us) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Nintendo US official store & portal [R1: D 4a/1f, M 7a/6f] |
| `samsung-us` | [www.samsung.com](https://www.samsung.com/us) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Samsung US consumer electronics homepage [R1: D 3a/2f, M 2a/2f] |
| `shopify-themes` | [themes.shopify.com](https://themes.shopify.com/themes) | `marketplace-category` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Ecommerce Website Templates - Free and Premium Themes for Your Online Store. (filter-sidebar, theme-grid, price-badges) [R2: D 32a/0f, M 10a/1f] |
| `steam-portal2-pdp` | [store.steampowered.com](https://store.steampowered.com/app/620/Portal_2/) | `ecommerce-pdp` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | Save 80% on Portal 2 on Steam (media-gallery, price-box, tag-pills, review-sidebar) [R2: D 14a/15f, M 11a/4f] |
| `toyota-us` | [www.toyota.com](https://www.toyota.com/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Toyota US automotive homepage [R1: D 6a/1f, M 3a/1f] |
| `adafruit-cat` | [www.adafruit.com](https://www.adafruit.com/category/17) | `electronics-store` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Arduino Products Category on Adafruit Industries [R3: D 27a/1f, M 7a/1f] |
| `keychron-keyboards` | [www.keychron.com](https://www.keychron.com/collections/all-keyboards) | `shopify-brand-store` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | All Keyboards [R3: D 11a/3f, M 1a/1f] |
| `pimoroni-rpi` | [shop.pimoroni.com](https://shop.pimoroni.com/collections/raspberry-pi) | `maker-electronics-store` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Raspberry Pi Computers, Kits & Accessories - Pimoroni [R3: D 50a/55f, M 18a/13f] |
| `saleor-demo` | [storefront.saleor.io](https://storefront.saleor.io/) | `opensource-saleor-demo` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Saleor Store \| Saleor Store [R3: D 10a/0f, M 7a/0f] |
| `allbirds-mens` | [www.allbirds.com](https://www.allbirds.com/collections/mens) | `shopify-apparel-store` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Allbirds: Sustainable Men’s Shoes, Wear-All-Day Comfort [R3: D 32a/3f, M 25a/13f] |
| `google-store-phones` | [store.google.com](https://store.google.com/category/phones) | `brand-hardware-store` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Google Pixel 11 シリーズ - Pixel で、もっと。 [R3: D 14a/0f, M 9a/0f] |
| `digikala-fa` | [www.digikala.com](https://www.digikala.com/) | `ir-commerce-rtl` | `fa` (RTL) | `tier3-stress` | `active` | `hunter-h-multilingual` | Digikala (FA) (RTL) [R3: D 10a/2f, M 2a/0f] |
| `teenage-engineering` | [teenage.engineering](https://teenage.engineering/) | `asymmetric-industrial` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 独立工业设计非对称线框官网；创意排版导致 y-rail-row-misalign 与 focus-ring-clipped |
| `nothing` | [nothing.tech](https://nothing.tech/) | `editorial-hardware` | `en` | `tier2-wild` | `active` | `hunter-m-indie-tools` | 独立硬件品牌（替补 land-book）；双端 100 分干净基线 |

<a id="category-real-estate-local"></a>

### 房产租售与本地分类信息 (Real Estate & Local Classifieds)（7）

跨国租房买房筛选列表、房源卡片流与本地分类信息门户。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `willhaben-vienna` | [www.willhaben.at](https://www.willhaben.at/iad/immobilien/mietwohnungen/wien) | `at-real-estate-classifieds` | `de` | `tier2-wild` | `active` | `hunter-g-commerce` | Wohnung mieten in Wien - willhaben [R3: D 32a/14f, M 11a/6f] |
| `immowelt-berlin` | [www.immowelt.de](https://www.immowelt.de/suche/berlin/wohnungen/mieten) | `de-rental-portal` | `de` | `tier2-wild` | `active` | `hunter-g-commerce` | Wohnung mieten in Berlin \| immowelt - 8.191 Angebote [R3: D 29a/4f, M 19a/3f] |
| `onthemarket-london` | [www.onthemarket.com](https://www.onthemarket.com/for-sale/property/london/) | `uk-real-estate` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Houses for sale in London \| OnTheMarket [R3: D 20a/11f, M 16a/10f] |
| `chintai-tokyo` | [www.chintai.net](https://www.chintai.net/tokyo/) | `jp-rental-portal` | `ja` | `tier2-wild` | `active` | `hunter-g-commerce` | 【CHINTAI】東京都の賃貸マンション・賃貸アパートのお部屋探し・賃貸住宅情報 [R3: D 20a/6f, M 13a/4f] |
| `tw591-rent` | [rent.591.com.tw](https://rent.591.com.tw/) | `tw-rental-portal` | `zh` | `tier2-wild` | `active` | `hunter-g-commerce` | 台北市租屋 \| 房屋出租 - 591租屋網 [R3: D 36a/17f, M 9a/5f] |
| `kijiji-toronto-apt` | [www.kijiji.ca](https://www.kijiji.ca/b-apartments-condos/city-of-toronto/c37l1700273) | `ca-classifieds-rental` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | 7177 Apartments, Condos & Houses For Rent in City of Toronto \| Free Local Classifieds - Kijiji [R3: D 13a/1f, M 13a/0f] |
| `to8to` | [www.to8to.com](https://www.to8to.com/) | `home-renovation` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 土巴兔装修网 [R4: D 24a/8f/s77.5(normal), M 7a/3f/s79.2(normal), g=4+4] |

<a id="category-finance-travel"></a>

### 金融支付与航旅物流 (Finance, Logistics & Travel)（25）

跨境支付、银行、铁路/航空与物流服务网站。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `adyen` | [www.adyen.com](https://www.adyen.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Adyen enterprise payments platform [R1: D 5a/0f, M 5a/1f] |
| `airchina` | [www.airchina.com.cn](https://www.airchina.com.cn/) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国国际航空公司-飞机票查询预订_航班查询_最新打折特价机票 [R1: D 2a/0f, M 2a/1f] |
| `cmbchina` | [www.cmbchina.com](https://www.cmbchina.com/) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 一网通主页 -- 招商银行官方网站 [R1: D 1a/1f, M 0a/1f] |
| `csair` | [www.csair.com](https://www.csair.com/cn/) | `cn-aviation-transit` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 中国南方航空官网 - 南航机票预订_飞机票查询_航班查询_特价机票 [R2: D 18a/6f, M 16a/5f] |
| `fedex` | [www.fedex.com](https://www.fedex.com/en-us/home.html) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | FedEx US logistics portal [R1: D 2a/5f, M 2a/3f] |
| `flightaware` | [www.flightaware.com](https://www.flightaware.com/) | `global-aviation-transit` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | FlightAware - Flight Tracker / Flight Status [R2: D 3a/0f, M 3a/0f] |
| `japan-guide` | [www.japan-guide.com](https://www.japan-guide.com/) | `travel-guide` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Japan Guide — japan-guide.com - Japan Travel and Living Guide [R2: D 11a/1f, M 5a/1f] |
| `japan-travel` | [www.japan.travel](https://www.japan.travel/en/) | `travel-guide` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Visit Japan (JNTO) — Travel Japan - Japan National Tourism Organization (Official Site) [R2: D 7a/0f, M 1a/0f] |
| `plaid` | [plaid.com](https://plaid.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Plaid fintech infrastructure homepage [R1: D 6a/2f, M 3a/0f] |
| `sf-express` | [www.sf-express.com](https://www.sf-express.com/chn/sc) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 顺丰官网/一路相伴 不负所托 [R1: D 6a/1f, M 7a/0f] |
| `stripe` | [stripe.com](https://stripe.com/) | `global-fintech-logistics` | `mixed` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Stripe; geo-redirects to /jp from this network (locale variant sample) [R1: D 7a/1f, M 4a/0f] |
| `tfl-gov-uk` | [tfl.gov.uk](https://tfl.gov.uk/) | `global-aviation-transit` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Keeping London moving - Transport for London [R2: D 18a/4f, M 8a/1f] |
| `toss` | [toss.im](https://toss.im/) | `global-fintech-logistics` | `ko` | `tier2-wild` | `active` | `hunter-b-biz` | Toss (토스) Korean fintech homepage [R1: D 4a/0f, M 1a/0f] |
| `wise` | [wise.com](https://wise.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Wise international transfers homepage (geo-localized JP/EN) [R1: D 7a/4f, M 6a/3f] |
| `12306` | [www.12306.cn](https://www.12306.cn/index) | `cn-life-finance` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 中国铁路12306网站 [R1: D 8a/0f, M 8a/1f] |
| `sbb` | [www.sbb.ch](https://www.sbb.ch/en) | `global-fintech-logistics` | `en` | `tier3-stress` | `active` | `hunter-b-biz` | SBB Swiss Federal Railways (0 atoms & empty title in R1; verify hydration) [R1: D 0a/0f, M 0a/0f] |
| `shmetro` | [www.shmetro.com](https://www.shmetro.com/) | `cn-aviation-transit` | `zh` | `tier3-stress` | `active` | `hunter-e-niches` | 首页-上海地铁 [R2: D 15a/52f, M 4a/4f] |
| `nationalrail-uk` | [www.nationalrail.co.uk](https://www.nationalrail.co.uk/) | `uk-rail-planner` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | The official source for trains in Great Britain \| National Rail [R3: D 15a/1f, M 13a/6f] |
| `mbta-schedules` | [www.mbta.com](https://www.mbta.com/schedules) | `boston-transit-schedules` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Schedules & Maps \| MBTA [R3: D 22a/5f, M 5a/0f] |
| `sydney-opera-whatson` | [www.sydneyoperahouse.com](https://www.sydneyoperahouse.com/whats-on) | `performing-arts-tickets` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | What’s On – find shows and book tickets \| Sydney Opera House [R3: D 13a/0f, M 11a/0f] |
| `flixbus-search` | [www.flixbus.com](https://www.flixbus.com/) | `intercity-bus-booking` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | FlixBus: Convenient and affordable bus travel in the US [R3: D 28a/10f, M 24a/21f] |
| `vr-fi-rail` | [www.vr.fi](https://www.vr.fi/en) | `fi-rail-booking` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Welcome on a journey together with us – make a low-emission choice - VR [R3: D 19a/12f, M 13a/5f] |
| `ferryhopper-search` | [www.ferryhopper.com](https://www.ferryhopper.com/en/) | `ferry-booking-search` | `en` | `tier2-wild` | `active` | `hunter-g-commerce` | Ferryhopper: Your Ferry Travel Companion \| Book Ferry Tickets [R3: D 18a/4f, M 12a/4f] |
| `sxjdfreight` | [www.sxjdfreight.com](https://www.sxjdfreight.com/) | `logistics` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 顺心快运 [R4: D 4a/1f/s97.5(low-coverage), M 4a/2f/s91.5(low-coverage), g=0+0] |
| `lecong56` | [www.lecong56.com](https://www.lecong56.com/) | `legacy-discuz-logistics` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 乐从物流网 [R4: D 14a/18f/s17(normal), M 13a/21f/s13.5(normal), g=20+10] |

<a id="category-university"></a>

### 国内外高校门户 (Universities)（33）

全球与中国重点高校官方网站。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `berkeley` | [www.berkeley.edu](https://www.berkeley.edu/) | `global-university` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment...") |
| `caltech` | [www.caltech.edu](https://www.caltech.edu/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Caltech homepage [R1: D 5a/1f, M 6a/2f] |
| `cambridge` | [www.cam.ac.uk](https://www.cam.ac.uk/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | University of Cambridge homepage [R1: D 1a/0f, M 1a/0f] |
| `cmu` | [www.cmu.edu](https://www.cmu.edu/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Carnegie Mellon University homepage [R1: D 3a/4f, M 4a/3f] |
| `ethz` | [ethz.ch](https://ethz.ch/en.html) | `global-university` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | ETH Zurich; EU university, heavy hero [R1: D 11a/0f, M 3a/1f] |
| `fudan` | [www.fudan.edu.cn](https://www.fudan.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 复旦大学 Fudan University [R1: D 2a/1f, M 2a/1f] |
| `harvard` | [www.harvard.edu](https://www.harvard.edu/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Harvard University homepage [R1: D 1a/0f, M 5a/1f] |
| `kyoto-u` | [www.kyoto-u.ac.jp](https://www.kyoto-u.ac.jp/en) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Kyoto University English homepage [R1: D 10a/3f, M 8a/5f] |
| `mit` | [web.mit.edu](https://web.mit.edu/) | `global-university` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | MIT homepage; classic .edu layout [R1: D 1a/1f, M 1a/0f] |
| `nus` | [www.nus.edu.sg](https://www.nus.edu.sg/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | National University of Singapore homepage [R1: D 1a/1f, M 1a/1f] |
| `oxford` | [www.ox.ac.uk](https://www.ox.ac.uk/) | `global-university` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment..."; curl 403) |
| `stanford` | [www.stanford.edu](https://www.stanford.edu/) | `global-university` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Stanford homepage; rich hero + card grid [R1: D 15a/0f, M 5a/0f] |
| `tsinghua` | [www.tsinghua.edu.cn](https://www.tsinghua.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | 清华大学主页; CN university [R1: D 1a/0f, M 1a/0f] |
| `tum` | [www.tum.de](https://www.tum.de/en) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Technical University of Munich English homepage [R1: D 12a/1f, M 6a/2f] |
| `u-tokyo` | [www.u-tokyo.ac.jp](https://www.u-tokyo.ac.jp/en) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | The University of Tokyo English homepage [R1: D 4a/3f, M 1a/0f] |
| `unimelb` | [www.unimelb.edu.au](https://www.unimelb.edu.au/) | `global-university` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment...") |
| `utoronto` | [www.utoronto.ca](https://www.utoronto.ca/) | `global-university` | `en` | `tier2-wild` | `active` | `hunter-d-global` | University of Toronto homepage [R1: D 7a/0f, M 1a/0f] |
| `westlake` | [www.westlake.edu.cn](https://www.westlake.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 西湖大学 [R1: D 1a/2f, M 0a/0f] |
| `whu` | [www.whu.edu.cn](https://www.whu.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 武汉大学 [R1: D 3a/0f, M 4a/0f] |
| `xjtu` | [www.xjtu.edu.cn](https://www.xjtu.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 西安交通大学 [R1: D 4a/0f, M 2a/1f] |
| `zju` | [www.zju.edu.cn](https://www.zju.edu.cn/) | `cn-university` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 浙江大学 [R1: D 2a/6f, M 2a/2f] |
| `pku` | [www.pku.edu.cn](https://www.pku.edu.cn/) | `cn-university` | `zh` | `tier3-stress` | `active` | `swe2-wild-2026-12-19` | 北京大学主页; CN university [R1: D 0a/0f, M 0a/0f] |
| `sjtu` | [www.sjtu.edu.cn](https://www.sjtu.edu.cn/) | `cn-university` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 上海交通大学中文主页门户网站; 0 atoms in R1 (hero/banner or dynamic DOM stress) [R1: D 0a/0f, M 0a/0f] |
| `ntu-tw` | [www.ntu.edu.tw](https://www.ntu.edu.tw/) | `tw-university` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | 國立臺灣大學 (NTU) [R3: D 12a/2f, M 3a/2f] |
| `hku-tc` | [www.hku.hk](https://www.hku.hk/c_index.html) | `hk-university` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | 香港大學 (HKU) [R3: D 6a/0f, M 7a/0f] |
| `cuhk-tc` | [www.cuhk.edu.hk](https://www.cuhk.edu.hk/chinese/index.html) | `hk-university` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | 香港中文大學 (CUHK) [R3: D 20a/2f, M 1a/0f] |
| `waseda-ja` | [www.waseda.jp](https://www.waseda.jp/top/) | `jp-university` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | 早稲田大学 [R3: D 13a/10f, M 2a/5f] |
| `snu-main-kr` | [www.snu.ac.kr](https://www.snu.ac.kr/index.html) | `kr-university` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | 서울대학교 (SNU) [R3: D 6a/5f, M 4a/2f] |
| `kaist-kr` | [www.kaist.ac.kr](https://www.kaist.ac.kr/kr/) | `kr-university` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | KAIST [R3: D 11a/1f, M 3a/1f] |
| `polimi-it` | [www.polimi.it](https://www.polimi.it/) | `it-university` | `it` | `tier2-wild` | `active` | `hunter-h-multilingual` | Politecnico di Milano (IT) [R3: D 21a/8f, M 8a/5f] |
| `tau-he` | [www.tau.ac.il](https://www.tau.ac.il/) | `il-university-rtl` | `he` (RTL) | `tier3-stress` | `active` | `hunter-h-multilingual` | Tel Aviv University (HE) (RTL) [R3: D 23a/11f, M 8a/1f] |
| `chula-th` | [www.chula.ac.th](https://www.chula.ac.th/) | `th-university` | `th` | `tier2-wild` | `active` | `hunter-h-multilingual` | Chulalongkorn University (TH) [R3: D 17a/2f, M 11a/1f] |
| `vnu-vi` | [vnu.edu.vn](https://vnu.edu.vn/) | `vi-university` | `vi` | `tier2-wild` | `active` | `hunter-h-multilingual` | VNU Hanoi (VI) [R3: D 17a/9f, M 5a/1f] |

<a id="category-healthcare"></a>

### 医疗健康与生命科学 (Healthcare, Hospitals & Medical Portals)（6）

综合医院、公共卫生机构、医学诊疗手册与制药企业门户。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `clevelandclinic` | [my.clevelandclinic.org](https://my.clevelandclinic.org/) | `hospital-portal` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Cleveland Clinic: Every Life Deserves World Class Care [R2: D 20a/4f, M 14a/6f] |
| `medlineplus` | [medlineplus.gov](https://medlineplus.gov/) | `medical-reference` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | MedlinePlus (NIH) — MedlinePlus - Health Information from the National Library of Medicine [R2: D 14a/0f, M 6a/1f] |
| `msdmanuals-cn` | [www.msdmanuals.cn](https://www.msdmanuals.cn/) | `medical-reference` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 默沙东诊疗手册 — 自 1899 年起成为可信的医学信息提供者 [R2: D 20a/10f, M 13a/6f] |
| `nhs-uk` | [www.nhs.uk](https://www.nhs.uk/) | `public-health` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | NHS England — NHS website for England - NHS [R2: D 10a/0f, M 8a/1f] |
| `pumch` | [www.pumch.cn](https://www.pumch.cn/) | `hospital-portal` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 北京协和医院; mobile 0 atoms in R2 [R2: D 6a/5f, M 0a/0f] |
| `roche` | [www.roche.com](https://www.roche.com/) | `pharma-enterprise` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Roche - Doing now what patients need next [R2: D 5a/0f, M 5a/0f] |

<a id="category-education-learning"></a>

### 在线教育与数字馆藏 (Online Education, MOOCs & Digital Libraries)（7）

MOOC 课程平台、开放课程、编程学习站与公共数字图书馆。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `freecodecamp` | [www.freecodecamp.org](https://www.freecodecamp.org/) | `coding-platform` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Learn to Code for Free. Coding Courses & Certifications \| freeCodeCamp [R2: D 6a/0f, M 3a/0f] |
| `gutenberg` | [www.gutenberg.org](https://www.gutenberg.org/) | `digital-library` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Free eBooks \| Project Gutenberg [R2: D 11a/0f, M 9a/2f] |
| `icourse163` | [www.icourse163.org](https://www.icourse163.org/) | `cn-mooc` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 中国大学 MOOC — 网易icourse163_大学MOOC_优质在线课程学习平台; mobile 0 atoms in R2 [R2: D 9a/3f, M 0a/1f] |
| `loc-gov` | [www.loc.gov](https://www.loc.gov/) | `digital-library` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Home \| Library of Congress [R2: D 1a/0f, M 1a/0f] |
| `ocw-mit` | [ocw.mit.edu](https://ocw.mit.edu/) | `open-courseware` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | MIT OpenCourseWare \| Free Online Course Materials [R2: D 18a/6f, M 11a/0f] |
| `smartedu` | [www.smartedu.cn](https://www.smartedu.cn/) | `cn-mooc` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 国家智慧教育公共服务平台 [R2: D 3a/0f, M 11a/5f] |
| `shifaedu` | [www.shifaedu.com](https://www.shifaedu.com/) | `exam-training` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 师法教育 [R4: D 1a/0f/s100(low-coverage), M 1a/0f/s100(low-coverage), g=0+0] |

<a id="category-gov-public-research"></a>

### 政务、博物馆与科研机构 (Gov, Public & Research Institutions)（49）

政府门户、国际组织、博物馆、图书馆与科研机构官网。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `gov-uk` | [www.gov.uk](https://www.gov.uk/) | `gov-public` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | GOV.UK national portal clean baseline [R1: D 8a/0f, M 8a/0f] |
| `usajobs` | [www.usajobs.gov](https://www.usajobs.gov/) | `civic-jobs` | `en` | `tier0-golden` | `active` | `hunter-e-niches` | USAJOBS - The Federal Government's official employment site [R2: D 15a/0f, M 7a/0f] |
| `arxiv` | [arxiv.org](https://arxiv.org/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | arXiv scientific preprint archive [R1: D 8a/1f, M 7a/1f] |
| `britishmuseum` | [www.britishmuseum.org](https://www.britishmuseum.org/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment...") |
| `bund` | [www.bund.de](https://www.bund.de/) | `gov-public` | `de` | `tier2-wild` | `active` | `hunter-d-global` | German Federal Portal (bund.de) [R1: D 0a/0f, M 0a/0f] |
| `cern` | [home.cern](https://home.cern/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | CERN particle physics organization homepage [R1: D 7a/2f, M 0a/0f] |
| `court-gov-cn` | [www.court.gov.cn](https://www.court.gov.cn/) | `cn-legal-civic` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 首页 - 中华人民共和国最高人民法院; mobile 0 atoms in R2 [R2: D 1a/1f, M 0a/1f] |
| `dpm` | [www.dpm.org.cn](https://www.dpm.org.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 故宫博物院 [R1: D 2a/1f, M 3a/0f] |
| `esa` | [www.esa.int](https://www.esa.int/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | European Space Agency homepage [R1: D 12a/1f, M 6a/2f] |
| `fsf` | [www.fsf.org](https://www.fsf.org/) | `gov-public` | `en` | `tier2-wild` | `blocked-waf` | `swe2-wild-2026-12-19` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `govcn` | [www.gov.cn](https://www.gov.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国政府网_中央人民政府门户网站 [R1: D 6a/2f, M 0a/1f] |
| `irs-gov` | [www.irs.gov](https://www.irs.gov/) | `gov-public` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | IRS — Internal Revenue Service \| An official website of the United States government [R2: D 18a/1f, M 6a/1f] |
| `law-cornell` | [www.law.cornell.edu](https://www.law.cornell.edu/) | `legal-reference` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Cornell LII — Welcome to LII \| Legal Information Institute [R2: D 8a/1f, M 5a/2f] |
| `louvre` | [www.louvre.fr](https://www.louvre.fr/en) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Musée du Louvre English official site [R1: D 3a/0f, M 3a/0f] |
| `metmuseum` | [www.metmuseum.org](https://www.metmuseum.org/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | The Metropolitan Museum of Art homepage [R1: D 10a/0f, M 3a/0f] |
| `mozilla` | [www.mozilla.org](https://www.mozilla.org/en-US) | `gov-public` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Mozilla homepage; nonprofit [R1: D 3a/0f, M 5a/2f] |
| `nasa` | [www.nasa.gov](https://www.nasa.gov/) | `gov-public` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | NASA; gov agency, heavy imagery [R1: D 7a/0f, M 3a/0f] |
| `nlc` | [www.nlc.cn](https://www.nlc.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国国家图书馆 · 中国国家数字图书馆 · 国家典籍博物馆 [R1: D 3a/4f, M 2a/1f] |
| `nmc-cn` | [www.nmc.cn](https://www.nmc.cn/) | `cn-weather-public` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 中央气象台 — 关注阴晴冷暖，守望四时安康 [R2: D 16a/9f, M 2a/2f] |
| `noaa` | [www.noaa.gov](https://www.noaa.gov/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | NOAA US atmospheric & oceanic agency [R1: D 4a/2f, M 4a/2f] |
| `pubmed` | [pubmed.ncbi.nlm.nih.gov](https://pubmed.ncbi.nlm.nih.gov/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | NCBI PubMed; HTTP 403 in headless Chromium |
| `rijksmuseum` | [www.rijksmuseum.nl](https://www.rijksmuseum.nl/en) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Rijksmuseum Amsterdam, home of Dutch master pieces [R2: D 3a/1f, M 3a/1f] |
| `shanghaimuseum` | [www.shanghaimuseum.net](https://www.shanghaimuseum.net/) | `cn-museum` | `zh` | `tier2-wild` | `active` | `hunter-e-niches` | 上海博物馆 [R2: D 2a/0f, M 1a/1f] |
| `stats` | [www.stats.gov.cn](https://www.stats.gov.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 国家统计局 [R1: D 2a/1f, M 0a/1f] |
| `tate` | [www.tate.org.uk](https://www.tate.org.uk/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Tate [R2: D 14a/1f, M 3a/1f] |
| `un` | [www.un.org](https://www.un.org/en) | `gov-public` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | HTTP 403 Forbidden in headless Chromium |
| `usa-gov` | [www.usa.gov](https://www.usa.gov/) | `gov-public` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | USA.gov — Making government services easier to find \| USAGov [R2: D 14a/0f, M 5a/0f] |
| `usgs` | [www.usgs.gov](https://www.usgs.gov/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | CloudFront 403 ("ERROR: The request could not be satisfied") |
| `weather-gov` | [www.weather.gov](https://www.weather.gov/) | `weather-public` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | National Weather Service [R2: D 5a/3f, M 5a/4f] |
| `who` | [www.who.int](https://www.who.int/) | `gov-public` | `en` | `tier2-wild` | `active` | `hunter-d-global` | World Health Organization homepage [R1: D 2a/0f, M 8a/1f] |
| `wikimediafoundation` | [wikimediafoundation.org](https://wikimediafoundation.org/) | `nonprofit` | `en` | `tier2-wild` | `active` | `hunter-e-niches` | Home – Wikimedia Foundation [R2: D 13a/0f, M 9a/2f] |
| `chnmuseum` | [www.chnmuseum.cn](https://www.chnmuseum.cn/) | `cn-gov-public` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 中国国家博物馆官方网站; 0 atoms in R1 (hero/banner or dynamic DOM stress) [R1: D 0a/0f, M 0a/0f] |
| `un-ar` | [www.un.org](https://www.un.org/ar) | `gov-public` | `ar` (RTL) | `tier3-stress` | `blocked-waf` | `hunter-d-global` | Arabic UN portal; HTTP 403 Forbidden in headless Chromium |
| `gov-hk-tc` | [www.gov.hk](https://www.gov.hk/tc/residents/) | `hk-gov-portal` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | GovHK 香港政府一站通 [R3: D 7a/0f, M 8a/5f] |
| `digital-go-jp` | [www.digital.go.jp](https://www.digital.go.jp/) | `jp-gov-portal` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | デジタル庁 (Digital Agency Japan) [R3: D 9a/0f, M 3a/0f] |
| `jma-go-jp` | [www.jma.go.jp](https://www.jma.go.jp/jma/index.html) | `jp-weather` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | 気象庁 (JMA) [R3: D 14a/1f, M 4a/0f] |
| `kma-go-kr` | [www.weather.go.kr](https://www.weather.go.kr/w/index.do) | `kr-weather` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | 기상청 날씨누리 (KMA) [R3: D 31a/16f, M 28a/6f] |
| `mpg-de` | [www.mpg.de](https://www.mpg.de/de) | `de-research` | `de` | `tier2-wild` | `active` | `hunter-h-multilingual` | Max-Planck-Gesellschaft (DE) [R3: D 13a/1f, M 5a/1f] |
| `fraunhofer-de` | [www.fraunhofer.de](https://www.fraunhofer.de/) | `de-research` | `de` | `tier2-wild` | `active` | `hunter-h-multilingual` | Fraunhofer-Gesellschaft (DE) [R3: D 11a/7f, M 5a/0f] |
| `service-public-fr` | [www.service-public.fr](https://www.service-public.fr/) | `fr-gov-portal` | `fr` | `tier2-wild` | `active` | `hunter-h-multilingual` | Service-Public.fr (FR) [R3: D 16a/3f, M 8a/3f] |
| `gov-br-pt` | [www.gov.br](https://www.gov.br/pt-br) | `br-gov-portal` | `pt` | `tier2-wild` | `active` | `hunter-h-multilingual` | GOV.BR Brasil (PT) [R3: D 9a/1f, M 8a/2f] |
| `mei-net` | [www.mei.net.cn](https://www.mei.net.cn/) | `industry-association` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 机经网 [R4: D 4a/2f/s95(low-coverage), M 3a/1f/s97.5(low-coverage), g=0+0] |
| `iachina` | [www.iachina.cn](https://www.iachina.cn/) | `industry-association` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 中国保险行业协会 [R4: D 2a/1f/s94(low-coverage), M 1a/1f/s94(low-coverage), g=0+0] |
| `ciaps` | [www.ciaps.org.cn](https://www.ciaps.org.cn/) | `industry-association` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 中国化学与物理电源行业协会 [R4: D 14a/42f/s0(normal), M 7a/3f/s79.2(normal), g=20+1] |
| `cmes` | [www.cmes.org](https://www.cmes.org/) | `scientific-society` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 中国机械工程学会 [R4: D 22a/2f/s95(normal), M 12a/4f/s88.5(normal), g=1+1] |
| `ces-org` | [www.ces.org.cn](https://www.ces.org.cn/) | `scientific-society` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 中国电工技术学会 [R4: D 18a/4f/s86.5(normal), M 7a/2f/s88(normal), g=1+0] |
| `acla` | [www.acla.org.cn](https://www.acla.org.cn/) | `legal-association` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 中国律师网 [R4: D 14a/3f/s85.5(normal), M 4a/3f/s85.5(low-coverage), g=0+0] |
| `yingkelawyer` | [www.yingkelawyer.com](https://www.yingkelawyer.com/) | `law-firm` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 盈科律师事务所 [R4: D 12a/0f/s100(normal), M 2a/0f/s100(low-coverage), g=18+0] |
| `chncpa` | [www.chncpa.org](https://www.chncpa.org/) | `ticketing-culture` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 国家大剧院 [R4: D 10a/0f/s100(normal), M 5a/2f/s88(low-coverage), g=0+0] |

<a id="category-news-media"></a>

### 新闻媒体与科技资讯 (News & Tech Media)（23）

全球与中国新闻门户、科技媒体与出版物。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `apnews` | [apnews.com](https://apnews.com/) | `global-news-media` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment...") |
| `arstechnica` | [arstechnica.com](https://arstechnica.com/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Ars Technica tech journalism portal [R1: D 10a/3f, M 2a/0f] |
| `bbc` | [www.bbc.com](https://www.bbc.com/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | BBC global news homepage [R1: D 4a/0f, M 2a/0f] |
| `nature` | [www.nature.com](https://www.nature.com/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Nature scientific journal homepage [R1: D 9a/1f, M 9a/0f] |
| `nhkworld` | [www3.nhk.or.jp](https://www3.nhk.or.jp/nhkworld/en/news) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | NHK WORLD-JAPAN English news [R1: D 5a/2f, M 10a/7f] |
| `npr` | [www.npr.org](https://www.npr.org/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | NPR public radio news portal [R1: D 3a/2f, M 3a/0f] |
| `smashingmag` | [www.smashingmagazine.com](https://www.smashingmagazine.com/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Smashing Magazine web design publication [R1: D 14a/1f, M 7a/1f] |
| `spiegel` | [www.spiegel.de](https://www.spiegel.de/) | `global-news-media` | `de` | `tier2-wild` | `active` | `hunter-d-global` | DER SPIEGEL German news portal [R1: D 0a/0f, M 0a/0f] |
| `sspai` | [sspai.com](https://sspai.com/) | `cn-media-news` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 少数派 - 高效工作，品质生活 [R1: D 17a/9f, M 4a/0f] |
| `theguardian` | [www.theguardian.com](https://www.theguardian.com/international) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | The Guardian International edition [R1: D 0a/0f, M 0a/0f] |
| `thepaper` | [www.thepaper.cn](https://www.thepaper.cn/) | `cn-media-news` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 澎湃新闻-专注时政与思想-ThePaper.cn [R1: D 6a/1f, M 5a/2f] |
| `theverge` | [www.theverge.com](https://www.theverge.com/) | `global-news-media` | `en` | `tier2-wild` | `active` | `hunter-d-global` | The Verge technology media homepage [R1: D 1a/0f, M 1a/1f] |
| `36kr` | [36kr.com](https://36kr.com/) | `cn-media-news` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 36氪_让一部分人先看到未来; 0 atoms in R1 (hero/banner or dynamic DOM stress) [R1: D 0a/0f, M 0a/1f] |
| `aljazeera-ar` | [www.aljazeera.net](https://www.aljazeera.net/) | `global-news-media` | `ar` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Al Jazeera Arabic news portal (RTL) [R1: D 3a/0f, M 3a/0f] |
| `jiemian` | [www.jiemian.com](https://www.jiemian.com/) | `cn-media-news` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 界面新闻-只服务于独立思考的人群-Jiemian.com; 0 atoms in R1 (hero/banner or dynamic DOM stress) [R1: D 0a/3f, M 0a/4f] |
| `sina` | [www.sina.com.cn](https://www.sina.com.cn/) | `cn-media-news` | `zh` | `tier3-stress` | `active` | `swe2-wild-2026-12-19` | 新浪门户; dense CN link farm [R1: D 5a/11f, M 5a/2f] |
| `ithome-tw` | [www.ithome.com.tw](https://www.ithome.com.tw/) | `tw-tech-media` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | iThome 臺灣 [R3: D 20a/16f, M 2a/1f] |
| `cna-tw` | [www.cna.com.tw](https://www.cna.com.tw/) | `tw-news` | `zh-Hant` | `tier2-wild` | `active` | `hunter-h-multilingual` | 中央社 CNA [R3: D 31a/1f, M 9a/0f] |
| `yna-kr` | [www.yna.co.kr](https://www.yna.co.kr/) | `kr-news` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | 연합뉴스 (Yonhap News) [R3: D 26a/7f, M 11a/1f] |
| `rtve-es` | [www.rtve.es](https://www.rtve.es/) | `es-public-media` | `es` | `tier2-wild` | `active` | `hunter-h-multilingual` | RTVE España (ES) [R3: D 35a/3f, M 21a/10f] |
| `skynewsarabia-ar` | [www.skynewsarabia.com](https://www.skynewsarabia.com/) | `ar-news-rtl` | `ar` (RTL) | `tier3-stress` | `active` | `hunter-h-multilingual` | Sky News Arabia (AR) (RTL) [R3: D 30a/3f, M 14a/1f] |
| `navbharattimes-hi` | [navbharattimes.indiatimes.com](https://navbharattimes.indiatimes.com/) | `hi-news` | `hi` | `tier2-wild` | `active` | `hunter-h-multilingual` | Navbharat Times (HI) [R3: D 27a/1f, M 19a/3f] |
| `cmpbook` | [www.cmpbook.com](https://www.cmpbook.com/) | `publisher` | `zh` | `tier2-wild` | `active` | `hunter-k-baidu-cn` | 机械工业出版社 [R4: D 10a/0f/s100(normal), M 2a/1f/s94(low-coverage), g=0+0] |

<a id="category-knowledge-community"></a>

### 百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds)（48）

多语言/RTL 维基百科、技术社区与极简高密度信息站。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `commons` | [commons.wikimedia.org](https://commons.wikimedia.org/) | `encyclopedia` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Wikimedia Commons media repository [R1: D 14a/1f, M 2a/0f] |
| `de-wikipedia` | [de.wikipedia.org](https://de.wikipedia.org/) | `encyclopedia` | `de` | `tier2-wild` | `active` | `hunter-d-global` | German Wikipedia main page (long compound words) [R1: D 14a/2f, M 2a/0f] |
| `devto` | [dev.to](https://dev.to/) | `community-forum` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | dev.to; card feed community [R1: D 9a/3f, M 5a/2f] |
| `ja-wikipedia` | [ja.wikipedia.org](https://ja.wikipedia.org/) | `encyclopedia` | `ja` | `tier2-wild` | `active` | `hunter-d-global` | Japanese Wikipedia main page [R1: D 17a/2f, M 2a/0f] |
| `ko-wikipedia` | [ko.wikipedia.org](https://ko.wikipedia.org/) | `encyclopedia` | `ko` | `tier2-wild` | `active` | `hunter-d-global` | Korean Wikipedia main page [R1: D 12a/1f, M 0a/0f] |
| `lobsters` | [lobste.rs](https://lobste.rs/) | `community-forum` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Lobsters; link list community [R1: D 14a/0f, M 7a/1f] |
| `wikipedia` | [en.wikipedia.org](https://en.wikipedia.org/wiki/Main_Page) | `encyclopedia` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Wikipedia main page; dense link layout [R1: D 17a/2f, M 3a/0f] |
| `wikipedia-search` | [en.wikipedia.org](https://en.wikipedia.org/w/index.php?search=TypeScript&title=Special:Search&fulltext=1) | `wiki-search` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | TypeScript - Search results - Wikipedia (search-tabs, filter-panel, result-list) [R2: D 25a/1f, M 12a/0f] |
| `wikipedia-typescript` | [en.wikipedia.org](https://en.wikipedia.org/wiki/TypeScript) | `encyclopedia-detail` | `en` | `tier2-wild` | `active` | `hunter-f-subpages` | TypeScript - Wikipedia (left-toc, infobox-table, long-article) [R2: D 29a/2f, M 7a/2f] |
| `ar-wikipedia` | [ar.wikipedia.org](https://ar.wikipedia.org/) | `encyclopedia` | `ar` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Arabic Wikipedia main page (RTL) [R1: D 17a/5f, M 5a/0f] |
| `craigslist-sf` | [sfbay.craigslist.org](https://sfbay.craigslist.org/) | `classifieds-dense` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Craigslist SF ultra-dense link classifieds (mobile pill burst stress) [R1: D 16a/17f, M 9a/14f] |
| `fa-wikipedia` | [fa.wikipedia.org](https://fa.wikipedia.org/) | `encyclopedia` | `fa` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Persian Wikipedia main page (RTL) [R1: D 11a/1f, M 0a/0f] |
| `he-wikipedia` | [he.wikipedia.org](https://he.wikipedia.org/) | `encyclopedia` | `he` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Hebrew Wikipedia main page (RTL) [R1: D 16a/2f, M 2a/0f] |
| `remoteok` | [remoteok.com](https://remoteok.com/) | `job-board-dense` | `en` | `tier3-stress` | `active` | `hunter-e-niches` | RemoteOK — Remote Jobs in Programming, Design, Sales and more #OpenSalaries [R2: D 44a/10f, M 38a/15f] |
| `qiita-ja` | [qiita.com](https://qiita.com/) | `jp-dev-community` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | Qiita [R3: D 33a/9f, M 26a/5f] |
| `zenn-ja` | [zenn.dev](https://zenn.dev/) | `jp-dev-community` | `ja` | `tier2-wild` | `active` | `hunter-h-multilingual` | Zenn [R3: D 18a/3f, M 14a/2f] |
| `velog-kr` | [velog.io](https://velog.io/) | `kr-dev-community` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | Velog [R3: D 6a/0f, M 6a/3f] |
| `okky-kr` | [okky.kr](https://okky.kr/) | `kr-dev-community` | `ko` | `tier2-wild` | `active` | `hunter-h-multilingual` | OKKY [R3: D 43a/9f, M 20a/5f] |
| `godot-forum` | [forum.godotengine.org](https://forum.godotengine.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 11a/2f/s97/gl0, M 5a/2f/s95/gl0] |
| `julia-discourse` | [discourse.julialang.org](https://discourse.julialang.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 15a/5f/s88/gl13, M 10a/4f/s83/gl0] |
| `rust-users-topic` | [users.rust-lang.org](https://users.rust-lang.org/t/would-you-like-rust-to-support-per-type-statics-in-generic-functions/144654) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-detail [R4: D 7a/3f/s94.5/gl1, M 8a/2f/s95/gl0] |
| `python-discuss` | [discuss.python.org](https://discuss.python.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 20a/6f/s90.25/gl0, M 11a/4f/s87.75/gl0] |
| `swift-forums` | [forums.swift.org](https://forums.swift.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 15a/3f/s91/gl20, M 10a/4f/s83/gl4] |
| `typst-forum` | [forum.typst.app](https://forum.typst.app/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 14a/5f/s72.7/gl0, M 6a/2f/s85.7/gl0] |
| `openwrt-forum` | [forum.openwrt.org](https://forum.openwrt.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 15a/3f/s94.5/gl20, M 11a/6f/s74.95/gl0] |
| `kde-discuss-topic` | [discuss.kde.org](https://discuss.kde.org/t/is-there-a-global-setting-to-enable-menu-bars-in-all-apps-that-support-it/38214) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-detail [R4: D 8a/3f/s88/gl2, M 5a/3f/s89/gl0] |
| `freecad-forum` | [forum.freecad.org](https://forum.freecad.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / forum-index [R4: D 18a/1f/s96.3/gl0, M 12a/5f/s78.5/gl0] |
| `obsidian-forum` | [forum.obsidian.md](https://forum.obsidian.md/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 11a/2f/s91.5/gl8, M 8a/2f/s91.5/gl0] |
| `forum-threejs` | [discourse.threejs.org](https://discourse.threejs.org/) | `forum-discourse` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 8a/4f/s94/gl0, M 5a/2f/s95/gl0] |
| `archlinuxcn-bbs` | [forum.archlinuxcn.org](https://forum.archlinuxcn.org/?redirected_from=https%3A%2F%2Fbbs.archlinuxcn.org%2F) | `forum-zh-discourse` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / forum-index [R4: D 20a/4f/s88.5/gl15, M 8a/5f/s77/gl7] |
| `cocos-forum` | [forum.cocos.org](https://forum.cocos.org/) | `forum-zh-discourse` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | discourse / topic-list [R4: D 3a/1f/s97.5/gl0, M 3a/2f/s91.5/gl0] |
| `elixirforum` | [elixirforum.com](https://elixirforum.com/) | `forum-discourse` | `en` | `tier3-stress` | `active` | `hunter-l-forums` | custom-phoenix / topic-list [R4: D 25a/23f/s52.28/gl1, M 8a/2f/s90.3/gl0] |
| `qt-forum` | [forum.qt.io](https://forum.qt.io/) | `forum-nodebb` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | nodebb / category-index [R4: D 11a/0f/s96.4/gl2, M 10a/1f/s94/gl0] |
| `netgate-forum` | [forum.netgate.com](https://forum.netgate.com/) | `forum-nodebb` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | nodebb / category-index [R4: D 4a/2f/s91.5/gl0, M 3a/3f/s91/gl0] |
| `freebsd-forums` | [forums.freebsd.org](https://forums.freebsd.org/) | `forum-xenforo` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | xenforo / forum-index [R4: D 31a/0f/s100/gl5, M 19a/5f/s68.8/gl5] |
| `servethehome-forums` | [forums.servethehome.com](https://forums.servethehome.com/index.php) | `forum-xenforo` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | xenforo / forum-index [R4: D 30a/3f/s91/gl6, M 14a/3f/s89.3/gl6] |
| `archlinux-bbs-list` | [bbs.archlinux.org](https://bbs.archlinux.org/viewforum.php?id=23) | `forum-fluxbb` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | fluxbb / topic-list [R4: D 15a/7f/s95.5/gl4, M 13a/7f/s83.5/gl7] |
| `gentoo-forums` | [forums.gentoo.org](https://forums.gentoo.org/) | `forum-phpbb` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | phpbb / forum-index [R4: D 11a/2f/s86/gl6, M 11a/2f/s86/gl0] |
| `ubuntu-cn-forum` | [forum.ubuntu.org.cn](https://forum.ubuntu.org.cn/) | `forum-zh-phpbb` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | phpbb / forum-index [R4: D 8a/3f/s82/gl19, M 4a/4f/s76/gl0] |
| `testerhome-topic` | [testerhome.com](https://testerhome.com/topics/45306) | `forum-zh` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | homeland / topic-detail [R4: D 12a/0f/s100/gl4, M 2a/0f/s100/gl0] |
| `learnku` | [learnku.com](https://learnku.com/) | `forum-zh` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | custom-laravel / topic-list [R4: D 17a/14f/s71.63/gl0, M 5a/4f/s86/gl0] |
| `cnblogs` | [www.cnblogs.com](https://www.cnblogs.com/) | `community-zh` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | custom-blog-agg / feed-list [R4: D 12a/2f/s91.5/gl4, M 11a/11f/s63/gl3] |
| `deepin-bbs` | [bbs.deepin.org](https://bbs.deepin.org/en) | `forum-zh` | `zh` | `tier3-stress` | `active` | `hunter-l-forums` | custom-zh-bbs / topic-list [R4: D 4a/1f/s94/gl0, M 0a/1f/s0/gl0] |
| `juejin` | [juejin.cn](https://juejin.cn/) | `community-zh` | `zh` | `tier3-stress` | `active` | `hunter-l-forums` | custom-zh-agg / feed-list [R4: D 27a/16f/s60.8/gl5, M 19a/12f/s60.5/gl0] |
| `dgtle` | [www.dgtle.com](https://www.dgtle.com/) | `community-zh` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | custom-zh / feed-list [R4: D 9a/0f/s100/gl9, M 6a/2f/s88/gl1] |
| `csdn-bbs` | [bbs.csdn.net](https://bbs.csdn.net/) | `forum-zh` | `zh` | `tier2-wild` | `active` | `hunter-l-forums` | custom-zh-bbs / topic-list [R4: D 20a/9f/s64.6/gl0, M 4a/3f/s85.5/gl0] |
| `tildes` | [tildes.net](https://tildes.net/) | `aggregator-dense` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | tildes / topic-list [R4: D 13a/0f/s95.8/gl1, M 11a/0f/s98.5/gl2] |
| `freebsd-lists` | [lists.freebsd.org](https://lists.freebsd.org/archives/freebsd-current/) | `mailing-list-archive` | `en` | `tier2-wild` | `active` | `hunter-l-forums` | mailing-list-archive / archive-index [R4: D 3a/0f/s100/gl0, M 3a/1f/s94/gl0] |

## 3. 被拦截 / 限流避坑清单

以下两类目标在标准无头 Chromium 或 HTTP 预检中触发 Cloudflare、Akamai、AWS WAF、CloudFront 403、连接重置或稳定超时。严禁绕过反爬或验证码；后续批量回归应跳过以下目标，避免浪费扫描配额。

### 3.1 已入库但运行期被 WAF/连接拦截的边界样本（13）

| ID | URL | 分类 | 语言 | 状态 | 实测现象 |
|---|---|---|---|---|---|
| `gnu-org` | https://www.gnu.org/ | `devtools-opensource` | `en` | `blocked-waf` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `salesforce` | https://www.salesforce.com/ | `enterprise-tech` | `en` | `blocked-waf` | WAF blocked ("Access Denied" in headless Chromium) |
| `siemens-de` | https://www.siemens.com/de/de.html | `enterprise-tech` | `de` | `blocked-waf` | AWS WAF bot challenge ("Let's confirm you are human") |
| `berkeley` | https://www.berkeley.edu/ | `university` | `en` | `blocked-waf` | Cloudflare challenge ("Just a moment...") |
| `oxford` | https://www.ox.ac.uk/ | `university` | `en` | `blocked-waf` | Cloudflare challenge ("Just a moment..."; curl 403) |
| `unimelb` | https://www.unimelb.edu.au/ | `university` | `en` | `blocked-waf` | Cloudflare challenge ("Just a moment...") |
| `britishmuseum` | https://www.britishmuseum.org/ | `gov-public-research` | `en` | `blocked-waf` | Cloudflare challenge ("Just a moment...") |
| `fsf` | https://www.fsf.org/ | `gov-public-research` | `en` | `blocked-waf` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `pubmed` | https://pubmed.ncbi.nlm.nih.gov/ | `gov-public-research` | `en` | `blocked-waf` | NCBI PubMed; HTTP 403 in headless Chromium |
| `un` | https://www.un.org/en | `gov-public-research` | `en` | `blocked-waf` | HTTP 403 Forbidden in headless Chromium |
| `usgs` | https://www.usgs.gov/ | `gov-public-research` | `en` | `blocked-waf` | CloudFront 403 ("ERROR: The request could not be satisfied") |
| `un-ar` | https://www.un.org/ar | `gov-public-research` | `ar` | `blocked-waf` | Arabic UN portal; HTTP 403 Forbidden in headless Chromium |
| `apnews` | https://apnews.com/ | `news-media` | `en` | `blocked-waf` | Cloudflare challenge ("Just a moment...") |

### 3.2 预检淘汰候选清单（`rejectedCandidates`，244）

| URL | 分类 | 淘汰原因 | 记录日期 |
|---|---|---|---|
| https://demo.geeker-admin.com/ | `admin-dashboard` | 预检连接超时 (000 TIMEOUT) | `2026-12-19` |
| https://demo.requiem.bib.sh/ | `admin-dashboard` | 预检连接超时 (000 TIMEOUT) | `2026-12-19` |
| https://demos.themeselection.com/materio-vuetify-vuejs-admin-template-free | `admin-dashboard` | HTTP 403 (预检被 WAF 拦截，未绕过) | `2026-12-19` |
| https://about.gitlab.com/ | `devtools-opensource` | curl timeout | `2026-12-19` |
| https://codeberg.org/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://crates.io/crates/serde | `devtools-opensource` | http-404 (extra candidate precheck) | `2026-12-19` |
| https://hub.docker.com/ | `devtools-opensource` | curl timeout | `2026-12-19` |
| https://mvnrepository.com/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://pypi.org/search/?q=http | `devtools-opensource` | waf-or-challenge:Fastly/PyPI Client Challenge (skipped without bypass) ("Client Challenge") | `2026-12-19` |
| https://sourceforge.net/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://www.npmjs.com/ | `devtools-opensource` | curl 403 (Cloudflare) | `2026-12-19` |
| https://www.npmjs.com/package/playwright | `devtools-opensource` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.oschina.net/ | `devtools-opensource` | timeout | `2026-12-19` |
| https://about.gitlab.com/pricing/ | `saas-pricing` | fetch-error:TypeError fetch failed | `2026-12-19` |
| https://sentry.io/pricing/ | `saas-pricing` | fetch-error:TypeError fetch failed | `2026-12-19` |
| https://github.com/signup | `auth-forms` | http-403 ("github.com") | `2026-12-19` |
| https://gitlab.com/users/sign_in | `auth-forms` | http-403 ("Just a moment...") | `2026-12-19` |
| https://huggingface.co/join | `auth-forms` | waf-or-challenge:HTTP 202 empty 2KB challenge response (skipped without bypass) | `2026-12-19` |
| https://pypi.org/account/register/ | `auth-forms` | waf-or-captcha:hcaptcha ("Create an account · PyPI") | `2026-12-19` |
| https://www.npmjs.com/login | `auth-forms` | http-403 ("Just a moment...") | `2026-12-19` |
| https://duckduckgo.com/ | `enterprise-tech` | curl timeout | `2026-12-19` |
| https://www.gree.com.cn/ | `enterprise-tech` | timeout | `2026-12-19` |
| https://www.haier.com/cn | `enterprise-tech` | redirect-chain (302 unresolved) | `2026-12-19` |
| https://www.nio.cn/ | `enterprise-tech` | 403-waf (HTTP 567) | `2026-12-19` |
| https://demo.vercel.store/product/acme-geometric-circles-t-shirt | `retail-commerce` | http-404 ("404: NOT_FOUND") | `2026-12-19` |
| https://demo.vercel.store/search | `retail-commerce` | http-404 ("404: NOT_FOUND") | `2026-12-19` |
| https://pages.ctrip.com/commerce/promote/2018/brand/brandstory | `finance-travel` | 404 | `2026-12-19` |
| https://www.amtrak.com/ | `finance-travel` | http-403 ("Amtrak") | `2026-12-19` |
| https://www.bahn.de/ | `finance-travel` | waf-page-title: Fehler beim Zugriff | `2026-12-19` |
| https://www.eurostar.com/ | `finance-travel` | http-403 | `2026-12-19` |
| https://www.ke.com/ | `finance-travel` | waf-page-title: Forbidden | `2026-12-19` |
| https://www.mtr.com.hk/ch/customer/main/index.html | `finance-travel` | waf-page-title: Access Denied | `2026-12-19` |
| https://www.rome2rio.com/ | `finance-travel` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.visitnorway.com/ | `finance-travel` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.cdc.gov/ | `healthcare` | http-403 ("Access Denied") | `2026-12-19` |
| https://www.hopkinsmedicine.org/ | `healthcare` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.mayoclinic.org/ | `healthcare` | http-403 ("Access Denied") | `2026-12-19` |
| https://www.pfizer.com/ | `healthcare` | http-403 ("Just a moment...") | `2026-12-19` |
| https://openlibrary.org/ | `education-learning` | fetch failed | `2026-12-19` |
| https://openlibrary.org/search?q=javascript | `education-learning` | fetch-error:TypeError fetch failed | `2026-12-19` |
| https://press.princeton.edu/ | `education-learning` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.khanacademy.org/ | `education-learning` | waf-page-title: Client Challenge ("Client Challenge") | `2026-12-19` |
| https://www.xuetangx.com/ | `education-learning` | waf-or-challenge:captcha ("学堂在线 - 精品在线课程学习平台") | `2026-12-19` |
| https://archive.org/ | `gov-public-research` | SSL_ERROR_SYSCALL to curl | `2026-12-19` |
| https://www.bjguancheng.gov.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://www.consumerfinance.gov/ | `gov-public-research` | http-403 ("Access Denied") | `2026-12-19` |
| https://www.consumerreports.org/ | `gov-public-research` | waf-or-error-title: Service Unavailable | `2026-12-19` |
| https://www.ftc.gov/ | `gov-public-research` | http-404 | `2026-12-19` |
| https://www.gugong.org.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://www.moj.gov.cn/ | `gov-public-research` | fetch failed | `2026-12-19` |
| https://www.moma.org/ | `gov-public-research` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.olympics.com/en/ | `gov-public-research` | fetch failed | `2026-12-19` |
| https://www.pkulaw.com/ | `gov-public-research` | waf-page-title: 访问安全验证 | `2026-12-19` |
| https://www.redcross.org/ | `gov-public-research` | waf-page-title: Access Denied | `2026-12-19` |
| https://www.si.edu/ | `gov-public-research` | http-403 ("Smithsonian request verification") | `2026-12-19` |
| https://www.w3.org/ | `gov-public-research` | curl 403 for homepage | `2026-12-19` |
| https://www.wchscu.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://www.worldwildlife.org/ | `gov-public-research` | http-403 ("Just a moment...") | `2026-12-19` |
| https://smithsonianmag.com/ | `news-media` | curl 403 | `2026-12-19` |
| https://www.huxiu.com/ | `news-media` | 405-method-not-allowed | `2026-12-19` |
| https://news.ycombinator.com/ | `knowledge-community` | SSL_ERROR_SYSCALL to curl (network block) | `2026-12-19` |
| https://stackoverflow.com/ | `knowledge-community` | curl 403 | `2026-12-19` |
| https://stackoverflow.com/questions/tagged/typescript | `knowledge-community` | http-403 ("Just a moment...") | `2026-12-19` |
| https://weworkremotely.com/ | `knowledge-community` | waf-page-title: Just a moment... | `2026-12-19` |
| https://www.producthunt.com/ | `knowledge-community` | curl 403 (Cloudflare) | `2026-12-19` |
| https://www.wikiwand.com/ | `knowledge-community` | curl SSL error | `2026-12-19` |
| https://frame.work/marketplace | `retail-commerce` | http-403 ("Just a moment...") | `2026-12-19` |
| https://magento.softwaretestingboard.com/women/tops-women/jackets-women.html | `retail-commerce` | http-526 ("softwaretestingboard.com \| 526: Invalid SSL certificate") | `2026-12-19` |
| https://themes.woocommerce.com/storefront/shop/ | `retail-commerce` | fetch-error:fetch failed | `2026-12-19` |
| https://demo.vendure.io/ | `retail-commerce` | http-503 | `2026-12-19` |
| https://bandcamp.com/discover | `retail-commerce` | waf-or-challenge:client challenge ("Client Challenge") | `2026-12-19` |
| https://bookshop.org/categories/m/fiction | `retail-commerce` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.rightmove.co.uk/property-for-sale/London.html | `real-estate-local` | http-403 ("403 Forbidden") | `2026-12-19` |
| https://www.redfin.com/city/30818/TX/Austin | `real-estate-local` | http-405 ("Human Verification") | `2026-12-19` |
| https://www.apartments.com/austin-tx/ | `real-estate-local` | http-403 ("Access Denied") | `2026-12-19` |
| https://www.wg-gesucht.de/wg-zimmer-in-Berlin.8.0.1.0.html | `real-estate-local` | waf-or-challenge:captcha ("WG-Zimmer mieten in Berlin - Neue WG-Angebote & Mitbewoh") | `2026-12-19` |
| https://www.trademe.co.nz/a/property/residential/rent | `real-estate-local` | http-406 | `2026-12-19` |
| https://www.cars.com/shopping/results/ | `real-estate-local` | http-403 ("Attention Required! \| Cloudflare") | `2026-12-19` |
| https://www.bankrate.com/mortgages/mortgage-calculator/ | `calculators-tools` | http-405 ("Human Verification") | `2026-12-19` |
| https://www.thecalculatorsite.com/finance/calculators/compoundinterestcalculator.php | `calculators-tools` | waf-or-challenge:captcha ("Compound Interest Calculator - Daily, Monthly, Yearly Compou") | `2026-12-19` |
| https://www.bart.gov/schedules | `finance-travel` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.mta.info/ | `finance-travel` | http-403 ("Access Denied") | `2026-12-19` |
| https://www.kennedy-center.org/whats-on/calendar/ | `finance-travel` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.twilio.com/en-us/help/sales | `auth-forms` | fetch-error:fetch failed | `2026-12-19` |
| https://tally.so/templates/contact-form/w2a49L | `auth-forms` | http-404 ("Tally - Create Beautiful Forms for Free \| Unlimited Forms &a") | `2026-12-19` |
| https://www.dhl.com/us-en/home/get-a-quote.html | `auth-forms` | http-403 ("Embed Iframe") | `2026-12-19` |
| https://www.pararius.com/apartments/amsterdam | `real-estate-local` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.propertypal.com/property-for-sale/belfast | `real-estate-local` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.hemnet.se/bostader?location_ids%5B%5D=17744 | `real-estate-local` | http-403 ("Just a moment...") | `2026-12-19` |
| https://www.yellowpages.com/search?search_terms=coffee&geo_location_terms=San+Francisco%2C+CA | `real-estate-local` | http-403 ("Attention Required! \| Cloudflare") | `2026-12-19` |
| https://www.zumper.com/apartments-for-rent/austin-tx | `real-estate-local` | waf-or-challenge:client challenge ("Client Challenge") | `2026-12-19` |
| https://www.olx.pl/nieruchomosci/mieszkania/wynajem/warszawa/ | `real-estate-local` | http-403 ("ERROR: The request could not be satisfied") | `2026-12-19` |
| https://www.padmapper.com/apartments/austin-tx | `real-estate-local` | waf-or-challenge:client challenge ("Client Challenge") | `2026-12-19` |
| https://www.realestate.co.nz/residential/rental | `real-estate-local` | http-202 | `2026-12-19` |
| https://www.carousell.sg/categories/electronics-7/ | `real-estate-local` | http-403 ("Just a moment...") | `2026-12-19` |
| https://demo.spreecommerce.org/ | `retail-commerce` | runtime-waf-403 ("403: Forbidden", skipped without bypass) | `2026-12-19` |
| https://www.lego.com/en-us/themes/technic | `retail-commerce` | runtime-waf-cloudflare ("Attention Required! \| Cloudflare", skipped without bypass) | `2026-12-19` |
| https://www.homes.co.jp/chintai/tokyo/list/ | `real-estate-local` | runtime-waf-cloudfront ("ERROR: The request could not be satisfied", skipped without bypass) | `2026-12-19` |
| https://www.daft.ie/property-for-rent/dublin | `real-estate-local` | runtime-waf-cloudflare ("Just a moment...", skipped without bypass) | `2026-12-19` |
| https://www.investor.gov/financial-tools-calculators/calculators/compound-interest-calculator | `calculators-tools` | runtime-waf-akamai ("Access Denied", skipped without bypass) | `2026-12-19` |
| https://www.nationaltheatre.org.uk/whats-on/ | `finance-travel` | runtime-waf-cloudfront ("ERROR: The request could not be satisfied", skipped without bypass) | `2026-12-19` |
| https://www.finn.no/realestate/homes/search.html | `real-estate-local` | runtime-zero-atoms-both-viewports (GDPR consent wall / 0a D & 0a M) | `2026-12-19` |
| https://www.blocket.se/annonser/hela_sverige/fordon/bilar | `real-estate-local` | runtime-zero-atoms-both-viewports (GDPR consent wall / 0a D & 0a M) | `2026-12-19` |
| https://www.ns.nl/en | `finance-travel` | runtime-zero-atoms-desktop (GDPR cookie wall blocking desktop extraction) | `2026-12-19` |
| https://www.nerdwallet.com/mortgages/mortgage-calculator | `calculators-tools` | runtime-zero-atoms-desktop (desktop 0a / overlay blocking) | `2026-12-19` |
| https://www.spareroom.co.uk/flatshare/london | `real-estate-local` | runtime-cookie-modal-only (4a GDPR cookie dialog only) | `2026-12-19` |
| https://www.gumtree.com/cars-vans-motorbikes/cars/london | `real-estate-local` | runtime-cookie-modal-only (4a GDPR cookie dialog only) | `2026-12-19` |
| https://housinganywhere.com/s/Amsterdam--Netherlands | `real-estate-local` | runtime-cookie-modal-only (4a GDPR cookie dialog only) | `2026-12-19` |
| https://www.rent.com/texas/austin-apartments | `real-estate-local` | preflight-http-202-empty-challenge (skipped without bypass) | `2026-12-19` |
| https://surveyjs.io/form-library/examples/multi-page-form/reactjs | `auth-forms` | preflight-missing-example ("SurveyJS: Couldn't find the requested example") | `2026-12-19` |
| https://elpais.com/ | `news-media` | ECONNRESET | `2026-12-19` |
| https://www.heise.de/ | `news-media` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www.inria.fr/fr | `gov-public-research` | waf-or-challenge-title ("Making sure you're not a bot!") | `2026-12-19` |
| https://www.tagesschau.de/ | `news-media` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www5.usp.br/ | `university` | waf-or-captcha (HTTP 200, "USP - Universidade de São Paulo - Universidade pública, autarquia li") | `2026-12-19` |
| https://www.asahi.com/ | `news-media` | ENOTFOUND | `2026-12-19` |
| https://www.kakaocorp.com/page/ | `enterprise-tech` | ECONNRESET | `2026-12-19` |
| https://www.korea.kr/ | `gov-public-research` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www.yonsei.ac.kr/sc/ | `university` | http-404 | `2026-12-19` |
| https://www.dw.com/ar/ | `news-media` | ECONNRESET | `2026-12-19` |
| https://www.dw.com/fa-ir/ | `news-media` | timeout | `2026-12-19` |
| https://www.france24.com/ar/ | `news-media` | http-403,waf-or-captcha (HTTP 403) | `2026-12-19` |
| https://ndtv.in/ | `news-media` | http-403,waf-or-captcha (HTTP 403, "Access Denied") | `2026-12-19` |
| https://u.ae/ar-ae | `gov-public-research` | http-404 | `2026-12-19` |
| https://www.cwa.gov.tw/V8/C/ | `gov-public-research` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www.npm.gov.tw/ | `gov-public-research` | http-403,waf-or-captcha (HTTP 403, "Access Denied") | `2026-12-19` |
| https://news.pts.org.tw/ | `news-media` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www.sinica.edu.tw/ | `gov-public-research` | ECONNRESET | `2026-12-19` |
| https://www.thsrc.com.tw/ | `finance-travel` | UND_ERR_CONNECT_TIMEOUT | `2026-12-19` |
| https://www.zdf.de/ | `news-media` | ECONNRESET | `2026-12-19` |
| https://asharq.com/ | `news-media` | ECONNRESET | `2026-12-19` |
| https://www.alarabiya.net/ | `news-media` | http-403 (HTTP 403, "خطوة إضافية واحدة") | `2026-12-19` |
| https://hukoomi.gov.qa/ar | `gov-public-research` | http-403,waf-or-captcha (HTTP 403, "Just a moment...") | `2026-12-19` |
| https://ut.ac.ir/fa | `university` | http-403,waf-or-captcha (HTTP 403) | `2026-12-19` |
| https://mahidol.ac.th/th/ | `university` | http-403,waf-or-captcha (HTTP 403, "Access Denied") | `2026-12-19` |
| https://www.woowahan.com/ | `enterprise-tech` | waf-block-page ("보안 위배 접근 제한 페이지 1", 0 atoms) | `2026-12-19` |
| https://www.rae.es/ | `gov-public-research` | waf-or-challenge-title ("Just a moment...") | `2026-12-19` |
| https://www.unam.mx/ | `university` | waf-or-challenge-title ("Attention Required! \| Cloudflare") | `2026-12-19` |
| https://hkust.edu.hk/zh-hant | `university` | desktop-redirected-to-en-with-0-atoms (replaced by hku-tc) | `2026-12-19` |
| https://status.stripe.com/ | `status-monitoring` | empty-csr-shell: Playwright extracted 0 atoms (domNodesVisited=4) | `2026-12-19` |
| https://status.slack.com/ | `status-monitoring` | waf-or-challenge: precheck detected challenge/captcha marker in HTML | `2026-12-19` |
| https://status.sentry.io/ | `status-monitoring` | fetch-error: precheck network fetch failed | `2026-12-19` |
| https://www.coingecko.com/ | `data-leaderboards` | waf-or-challenge: precheck detected Cloudflare Turnstile/challenge marker | `2026-12-19` |
| https://coinmarketcap.com/ | `data-leaderboards` | empty-csr-shell: Playwright extracted 0 atoms (domNodesVisited=11) | `2026-12-19` |
| https://defillama.com/ | `data-leaderboards` | waf-or-challenge: Playwright rendered Cloudflare "Just a moment..." (skipped without bypass) | `2026-12-19` |
| https://fred.stlouisfed.org/series/GDP | `data-leaderboards` | fetch-error: precheck network fetch failed | `2026-12-19` |
| https://data.worldbank.org/indicator/NY.GDP.MKTP.CD | `data-leaderboards` | waf-or-challenge: HTTP 403 ("Just a moment...") | `2026-12-19` |
| https://www.espn.com/nba/standings | `data-leaderboards` | waf-or-challenge: HTTP 202 empty 1.9KB Akamai challenge shell | `2026-12-19` |
| https://openbenchmarking.org/ | `data-leaderboards` | waf-or-challenge: HTTP 403 ("Just a moment...") | `2026-12-19` |
| https://lichess.org/player | `data-leaderboards` | waf-or-challenge: Playwright rendered Cloudflare "Just a moment..." (skipped without bypass) | `2026-12-19` |
| https://www.formula1.com/en/results/2025/drivers | `data-leaderboards` | empty-csr-shell: Playwright extracted 0 atoms (domNodesVisited=1) | `2026-12-19` |
| https://www.nba.com/standings | `data-leaderboards` | waf-or-challenge: Playwright rendered "Access Denied" (skipped without bypass) | `2026-12-19` |
| https://www.chess.com/leaderboard/live | `data-leaderboards` | waf-or-challenge: Playwright rendered Cloudflare "Just a moment..." (skipped without bypass) | `2026-12-19` |
| https://db-engines.com/en/ranking | `data-leaderboards` | fetch-error: precheck network fetch failed | `2026-12-19` |
| https://www.bbc.com/sport/football/premier-league/table | `data-leaderboards` | fetch-error: precheck network fetch failed | `2026-12-19` |
| https://regexr.com/ | `devtools-opensource` | service-offline: page title "RegExr: Temporarily Offline" | `2026-12-19` |
| https://tanstack.com/table/latest/docs/framework/react/examples/basic | `admin-dashboard` | http-404: route moved/not found | `2026-12-19` |
| https://observablehq.com/@d3/gallery | `admin-dashboard` | waf-or-challenge: HTTP 429 ("Vercel Security Checkpoint") | `2026-12-19` |
| https://recharts.org/en-US/examples | `admin-dashboard` | http-404: GitHub Pages SPA 404 shell | `2026-12-19` |
| https://mui.com/x/react-data-grid/ | `admin-dashboard` | minimal-csr-shell: Playwright domNodesVisited=10, 3 atoms only | `2026-12-19` |
| https://demo.karma-dashboard.io/ | `status-monitoring` | HTTP 预检超时或不可达 (000 curl: (28) Connection timed out after 8005 milliseconds) | `2026-12-23` |
| https://www.worldmonitor.app/ | `status-monitoring` | HTTP 预检超时或不可达 (000 curl: (28) Connection timed out after 8010 milliseconds) | `2026-12-23` |
| https://kanban-boards-seven.vercel.app/ | `devtools-opensource` | HTTP 预检超时或不可达 (000 curl: (28) Connection timed out after 8003 milliseconds) | `2026-12-23` |
| https://www.hsrobotics.cn/ | `enterprise-tech` | browser-waf: HTTP 探活 200 但 Playwright 真实浏览器加载返回 HTTP 403 | `2026-12-23` |
| https://www.siasun.com/ | `enterprise-tech` | probe-waf-flag: 探活命中 WAF/验证关键词特征（保守跳过） | `2026-12-23` |
| https://www.gsk.com.cn/ | `enterprise-tech` | probe-timeout: 预检连接超时 (10s TIMEOUT) | `2026-12-23` |
| https://www.landray.com.cn/ | `saas-pricing` | probe-fetch-failed: 预检 fetch failed | `2026-12-23` |
| https://www.zto.com/ | `finance-travel` | probe-waf-flag: 探活命中 WAF/验证关键词特征（保守跳过） | `2026-12-23` |
| https://www.eastmoney.com/ | `data-leaderboards` | overlap-with-existing-corpus: 与已有 quote.eastmoney.com 根域名重叠 | `2026-12-23` |
| https://7rossdh.lol/ | `devtools-opensource` | baidu-seo-spam: 非正规软件下载聚合/SEO 垃圾站 | `2026-12-23` |
| https://www.0kft4bo.lol/ | `devtools-opensource` | baidu-seo-spam: 非正规软件下载聚合/SEO 垃圾站 | `2026-12-23` |
| https://jen3zu.yachts/ | `devtools-opensource` | baidu-seo-spam: 非正规软件下载聚合/SEO 垃圾站 | `2026-12-23` |
| https://www.bly886.cn/ | `enterprise-tech` | baidu-seo-hijack: 标题含异常博彩/头号玩家关键词，与工业自动化无关 | `2026-12-23` |
| https://community.openstreetmap.org/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12011 milliseconds | `2026-12-23` |
| https://meta.discourse.org/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://community.home-assistant.io/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://community.letsencrypt.org/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://discuss.flarum.org/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://community.nodebb.org/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12001 milliseconds | `2026-12-23` |
| https://forums.debian.net/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://forums.raspberrypi.com/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://forums.macrumors.com/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://www.phoronix.com/forums/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://lemmy.world/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://programming.dev/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://lemmy.ml/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://beehaw.org/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12008 milliseconds | `2026-12-23` |
| https://www.v2ex.com/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://ruby-china.org/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://cnodejs.org/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://meta.appinn.net/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12009 milliseconds | `2026-12-23` |
| https://segmentfault.com/questions | `knowledge-community` | curl-error: curl: (28) Operation timed out after 12006 milliseconds with 69176 out of 133122 bytes received | `2026-12-23` |
| https://www.chiphell.com/forum.php | `knowledge-community` | http-567 | `2026-12-23` |
| https://linux.do/ | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://tex.stackexchange.com/questions | `knowledge-community` | http-403 | `2026-12-23` |
| https://unix.stackexchange.com/questions | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12007 milliseconds | `2026-12-23` |
| https://superuser.com/questions | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://serverfault.com/questions | `knowledge-community` | http-403 | `2026-12-23` |
| https://emacs.stackexchange.com/questions | `knowledge-community` | curl-error: curl: (28) Connection timed out after 12010 milliseconds | `2026-12-23` |
| https://slashdot.org/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://lore.kernel.org/lkml/ | `knowledge-community` | waf-or-challenge | `2026-12-23` |
| https://bearblog.dev/discover/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://forum.videolan.org/ | `knowledge-community` | binary-or-empty-response-without-html-title | `2026-12-23` |
| https://lists.debian.org/debian-devel/ | `knowledge-community` | waf-challenge (One moment, please) | `2026-12-23` |
| https://forum.xfce.org/ | `knowledge-community` | curl-error: curl: (6) Could not resolve host: forum.xfce.org | `2026-12-23` |
| https://www.audiosciencereview.com/forum/index.php | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://www.head-fi.org/forums/ | `knowledge-community` | waf/challenge (turnstile) | `2026-12-23` |
| https://geekhack.org/ | `knowledge-community` | http-403 | `2026-12-23` |
| https://lists.fedoraproject.org/archives/ | `knowledge-community` | waf/challenge (anubis) | `2026-12-23` |
| https://www.drupal.org/forum | `knowledge-community` | http-406 | `2026-12-23` |
| https://askubuntu.com/questions | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://bbs.huaweicloud.com/forum/ | `knowledge-community` | empty-or-no-title | `2026-12-23` |
| https://www.linuxquestions.org/questions/ | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://forum.vuejs.org/ | `knowledge-community` | curl-error: curl: (28) Operation timed out after 9197 milliseconds with 0 bytes received | `2026-12-23` |
| https://lemmy.dbzer0.com/ | `knowledge-community` | curl-error: curl: (28) Operation timed out after 10001 milliseconds with 0 bytes received | `2026-12-23` |
| https://discuss.tchncs.de/ | `knowledge-community` | waf/challenge (anubis,captcha) | `2026-12-23` |
| https://lemmy.zip/ | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://sh.itjust.works/ | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://www.linux.org/forums/ | `knowledge-community` | waf/challenge (just a moment,challenge-platform) | `2026-12-23` |
| https://eleduck.com/ | `knowledge-community` | playwright-nav-error: net::ERR_EMPTY_RESPONSE | `2026-12-23` |
| https://lists.gnu.org/archive/html/emacs-devel/ | `knowledge-community` | playwright-nav-error on iphone-15 (net::ERR_CONNECTION_RESET/partial) | `2026-12-23` |
| https://jsoncrack.com/editor | `devtools-opensource` | 探活失败 (0 ECONNRESET) | `2026-12-23` |
| https://coolors.co/ | `calculators-tools` | WAF/Bot 拦截 (403 Just a moment...) | `2026-12-23` |
| https://www.siteinspire.com/ | `design-system` | WAF/Bot 拦截 (429 Vercel Security Checkpoint) | `2026-12-23` |
| https://ui.glass/generator/ | `calculators-tools` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://www.awwwards.com/ | `design-system` | WAF/Bot 拦截 (403 challenge) | `2026-12-23` |
| https://mintlify.com/ | `saas-pricing` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://dub.co/ | `saas-pricing` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://neon.tech/ | `saas-pricing` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://clerk.com/ | `saas-pricing` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://www.inngest.com/ | `saas-pricing` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://minimal.gallery/ | `design-system` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://www.fillout.com/ | `auth-forms` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://ray.so/ | `calculators-tools` | 探活失败 (0 TIMEOUT) | `2026-12-23` |
| https://land-book.com/ | `design-system` | Playwright 浏览器扫描返回 HTTP 403 WAF 拦截（预检 Node fetch 虽为 200，已合规跳过） | `2026-12-23` |
| https://savvycal.com/ | `auth-forms` | Playwright 扫描 iPhone 15 视口超时（45000ms navigation timeout），已用 formbricks 替补 | `2026-12-23` |
| https://waku.gg | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://swc.rs | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://ark-ui.com | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://swr.vercel.app | `devtools-opensource` | fetch-error: fetch failed | `2026-12-23` |
| https://edge-runtime.vercel.app/packages/vm | `devtools-opensource` | fetch-error: fetch failed | `2026-12-23` |
| https://x6.antv.antgroup.com/tutorial/about | `devtools-opensource` | http-404: 出错了-404 | `2026-12-23` |
| http://www.highcharts.com | `devtools-opensource` | http-403: Just a moment... | `2026-12-23` |
| https://opensource.google/projects/schema-dts | `devtools-opensource` | fetch-error: fetch failed | `2026-12-23` |

## 4. 新增站点与同步维护流程

本仓库严格遵循 **Single Source of Truth（单一真源）** 原则：

1. **仅编辑真源 JSON**：在 [`docs/corpus/sites.json`](./corpus/sites.json) 的 `sites[]` 或 `rejectedCandidates[]` 中追加记录，并更新顶层 `updatedAt`（`YYYY-MM-DD`）。
   - `id` 使用小写 kebab-case 且全局唯一；
   - `url` 与 `domain`（小写主机名）必须一致，按标准化 URL（小写协议/主机名、非根路径去尾斜杠）严格去重；
   - `tier` 仅允许 `tier0-golden` / `tier1-structured` / `tier2-wild` / `tier3-stress`；
   - `status` 仅允许 `active` / `blocked-waf` / `rate-limited`；
   - `notes` 保持简洁客观，**严禁写入本机临时目录或绝对文件系统路径**。
2. **刷新统计并重新生成文档**：

```bash
node scripts/sync-corpus-doc.mjs --update-stats
# 或使用 npm script：
pnpm corpus:sync
```

3. **提交前校验一致性与防泄漏**：

```bash
node scripts/sync-corpus-doc.mjs --check
# 或使用 npm script：
pnpm corpus:check
```
