<!-- AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY. -->
<!-- Single Source of Truth: docs/corpus/sites.json -->
<!-- Regenerate via: node scripts/sync-corpus-doc.mjs -->

# 线上真实网站测试语料库（Online Site Corpus）

> 本文件由 [`scripts/sync-corpus-doc.mjs`](../scripts/sync-corpus-doc.mjs) 从单一真源 [`docs/corpus/sites.json`](./corpus/sites.json) 自动生成，请勿直接手工修改。

- **语料版本**：`v1.4.0` · **更新日期**：`2026-12-23`
- **已入库站点**：**1216** 站（其中可正常扫描 `active`：**1203** 站；已记录 WAF/拦截边界样本 `blocked-waf`：**13** 站；限流 `rate-limited`：**0** 站）
- **语言与脚本覆盖**：**18** 类语言标识（含 **8** 个 RTL 从右向左布局站点：`ar` / `he` / `fa`）
- **预检避坑清单**：**741** 个未入库被拦截/超时候选 URL（与已入库站点严格去重隔离）

## 1. 语料总览统计

### 1.1 按分类分布（Category）

| 分类 ID | 说明 | 总站点数 | Active | Blocked/Limited | 占比 |
|---|---|---:|---:|---:|---:|
| [`design-system`](#category-design-system) | 设计系统与组件库 (Design Systems & Component Libraries) | 131 | 131 | 0 | 10.8% |
| [`admin-dashboard`](#category-admin-dashboard) | 后台管理与 BI 看板 (Admin Panels, Data Grids & BI Dashboards) | 40 | 40 | 0 | 3.3% |
| [`devtools-opensource`](#category-devtools-opensource) | 开发工具与开源生态 (DevTools, Docs & Open-Source Portals) | 276 | 275 | 1 | 22.7% |
| [`status-monitoring`](#category-status-monitoring) | 服务状态与可观测性看板 (Status Pages & Monitoring) | 28 | 28 | 0 | 2.3% |
| [`data-leaderboards`](#category-data-leaderboards) | 行情数据、基准评测与排行榜 (Market Data, Benchmarks & Leaderboards) | 13 | 13 | 0 | 1.1% |
| [`saas-pricing`](#category-saas-pricing) | SaaS 官网与定价页 (SaaS Landings & Pricing Pages) | 49 | 49 | 0 | 4.0% |
| [`auth-forms`](#category-auth-forms) | 登录认证、表单与配置器 (Auth, Contact, Configurators & Checkout Forms) | 17 | 17 | 0 | 1.4% |
| [`calculators-tools`](#category-calculators-tools) | 交互式计算器与实用工具 (Interactive Calculators & Utility Tools) | 34 | 34 | 0 | 2.8% |
| [`enterprise-tech`](#category-enterprise-tech) | 科技大厂与企业官网 (Tech Giants & Enterprise Portals) | 52 | 50 | 2 | 4.3% |
| [`retail-commerce`](#category-retail-commerce) | 消费零售与品牌电商 (Retail, Catalogs & Consumer Brands) | 40 | 40 | 0 | 3.3% |
| [`real-estate-local`](#category-real-estate-local) | 房产租售与本地分类信息 (Real Estate & Local Classifieds) | 7 | 7 | 0 | 0.6% |
| [`finance-travel`](#category-finance-travel) | 金融支付与航旅物流 (Finance, Logistics & Travel) | 39 | 39 | 0 | 3.2% |
| [`university`](#category-university) | 国内外高校门户 (Universities) | 357 | 354 | 3 | 29.4% |
| [`healthcare`](#category-healthcare) | 医疗健康与生命科学 (Healthcare, Hospitals & Medical Portals) | 6 | 6 | 0 | 0.5% |
| [`education-learning`](#category-education-learning) | 在线教育与数字馆藏 (Online Education, MOOCs & Digital Libraries) | 7 | 7 | 0 | 0.6% |
| [`gov-public-research`](#category-gov-public-research) | 政务、博物馆与科研机构 (Gov, Public & Research Institutions) | 49 | 43 | 6 | 4.0% |
| [`news-media`](#category-news-media) | 新闻媒体与科技资讯 (News & Tech Media) | 23 | 22 | 1 | 1.9% |
| [`knowledge-community`](#category-knowledge-community) | 百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds) | 48 | 48 | 0 | 3.9% |

### 1.2 按语言与书写方向分布（Language & RTL）

| 语言 | 书写方向 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| English (`en`) | LTR | 820 | 809 | 67.4% |
| 简体中文 (`zh`) | LTR | 242 | 242 | 19.9% |
| 多语/地理定向 (`mixed`) | LTR | 28 | 28 | 2.3% |
| 日本語 (`ja`) | LTR | 26 | 26 | 2.1% |
| Deutsch (`de`) | LTR | 24 | 23 | 2.0% |
| 한국어 (`ko`) | LTR | 18 | 18 | 1.5% |
| 繁體中文 (`zh-Hant`) | LTR | 14 | 14 | 1.2% |
| Français (`fr`) | LTR | 13 | 13 | 1.1% |
| Italiano (`it`) | LTR | 8 | 8 | 0.7% |
| Español (`es`) | LTR | 6 | 6 | 0.5% |
| العربية (`ar`, RTL) | **RTL** | 4 | 3 | 0.3% |
| Português (`pt`) | LTR | 4 | 4 | 0.3% |
| فارسی (`fa`, RTL) | **RTL** | 2 | 2 | 0.2% |
| עברית (`he`, RTL) | **RTL** | 2 | 2 | 0.2% |
| Tiếng Việt (`vi`) | LTR | 2 | 2 | 0.2% |
| हिन्दी (`hi`) | LTR | 1 | 1 | 0.1% |
| `sv` | LTR | 1 | 1 | 0.1% |
| ไทย (`th`) | LTR | 1 | 1 | 0.1% |

### 1.3 按分层分布（Tier）

| Tier | 说明 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| `tier0-golden` | Tier 0 · 黄金基线 (Golden Baseline) | 12 | 12 | 1.0% |
| `tier1-structured` | Tier 1 · 结构化应用与组件 (Structured Apps & UI Kits) | 293 | 293 | 24.1% |
| `tier2-wild` | Tier 2 · 真实公网站点 (Wild Production Sites) | 796 | 784 | 65.5% |
| `tier3-stress` | Tier 3 · 压力与边界样本 (Stress: Shadow DOM / RTL / Dense) | 115 | 114 | 9.5% |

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
| `hunter-r5-a-npm-mass` | `hunter-r5-a-npm-mass` | 218 | 218 |
| `hunter-r5-d-apps-cloud` | `hunter-r5-d-apps-cloud` | 187 | 187 |
| `r5-edu-global-mass` | `r5-edu-global-mass` | 167 | 167 |
| `r5-edu-cn-mass` | `r5-edu-cn-mass` | 157 | 157 |
| `hunter-j-github` | `hunter-j-github` | 30 | 30 |
| `hunter-k-baidu-cn` | `hunter-k-baidu-cn` | 30 | 30 |
| `hunter-l-forums` | `hunter-l-forums` | 30 | 30 |
| `hunter-n-npm-homepages` | `hunter-n-npm-homepages` | 30 | 30 |
| `hunter-m-indie-tools` | `hunter-m-indie-tools` | 28 | 28 |

## 2. 分目录站点清单

<a id="category-design-system"></a>

### 设计系统与组件库 (Design Systems & Component Libraries)（131）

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
| `victory-tooltip` | [nearform.com](https://nearform.com/open-source/victory) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: victory-tooltip@38.2.1 (Tooltip Component for Victory) [R5: D 7a/1f/0g (94), M 6a/0f/0g (100)] |
| `salesforce-ux-design-system` | [www.lightningdesignsystem.com](https://www.lightningdesignsystem.com/2e1ef8501) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @salesforce-ux/design-system@2.264.3 (Salesforce Lightning Design System) [R5: D 7a/0f/0g (91.6), M 6a/1f/0g (91)] |
| `react-email-render` | [react.email](https://react.email/) | `email-messaging` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @react-email/render@2.3.2 (Transform React components into HTML email templates) [R5: D 10a/1f/0g (92.5), M 7a/2f/0g (83.8)] |
| `moodlehq-design-system` | [design.moodle.com](https://design.moodle.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @moodlehq/design-system@5.7.0 (The Moodle Design System) [R5: D 7a/5f/0g (93.7), M 4a/0f/0g (100)] |
| `sanity-icons` | [icons.sanity.dev](https://icons.sanity.dev/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @sanity/icons@5.4.1 (The Sanity icons.) [R5: D 10a/3f/0g (93.75), M 10a/3f/0g (93.75)] |
| `motion-sv` | [motion.hyprsonic.dev](https://motion.hyprsonic.dev/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: motion-sv@0.2.2 (Motion (formerly Framer Motion) for Svelte 5: motion components, gestures, layout and shared layout ) [R5: D 11a/1f/0g (97.5), M 9a/1f/0g (96.9)] |
| `progress-kendo-react-animation` | [www.telerik.com](https://www.telerik.com/kendo-react-ui) | `animation-motion` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @progress/kendo-react-animation@18.1.0 (React Animation component assists with animating HTML elements. KendoReact Animation package) [R5: D 2a/0f/0g (100), M 2a/3f/0g (90.25)] |
| `schedule-x-calendar` | [schedule-x.dev](https://schedule-x.dev/) | `date-time` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @schedule-x/calendar@4.9.2 (Schedule-X calendar component) [R5: D 3a/0f/0g (100), M 3a/0f/0g (100)] |
| `ngx-stripe` | [ngx-stripe.dev](https://ngx-stripe.dev/) | `payments` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: ngx-stripe@22.10.3 (Stripe for Angular: standalone components for Payment Element, Express Checkout and every Stripe Ele) [R5: D 11a/1f/0g (94), M 7a/1f/0g (94)] |
| `hugeicons-core-free-icons` | [hugeicons.com](https://hugeicons.com/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @hugeicons/core-free-icons@4.5.1 (> Hugeicons Core Free Icons Package - Beautiful and customizable icons for your applications) [R5: D 18a/2f/0g (87.4), M 25a/4f/0g (76)] |
| `commercetools-uikit-design-system` | [uikit.commercetools.com](https://uikit.commercetools.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @commercetools-uikit/design-system@20.6.9 (Core package of the commercetools design system.) [R5: D 31a/13f/1g (95), M 5a/0f/0g (100)] |
| `simple-icons` | [simpleicons.org](https://simpleicons.org/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: simple-icons@16.41.0 (SVG icons for popular brands https://simpleicons.org) [R5: D 7a/0f/12g (100), M 5a/0f/0g (100)] |
| `react-chartjs-2` | [react-chartjs-2.js.org](https://react-chartjs-2.js.org/) | `data-viz` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: react-chartjs-2@6.0.2 (React components for Chart.js, the most popular charting library.) [R5: D 8a/0f/1g (95.2), M 7a/1f/0g (89.8)] |
| `esri-calcite-components` | [developers.arcgis.com](https://developers.arcgis.com/calcite-design-system/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @esri/calcite-components@5.2.2 (Web Components for Esri's Calcite Design System.) [R5: D 21a/2f/0g (95), M 13a/2f/0g (91.5)] |
| `comfyorg-design-system` | [comfy.org](https://comfy.org/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @comfyorg/design-system@1.2.0 (Shared design system for ComfyUI Frontend) [R5: D 17a/1f/0g (93.1), M 9a/0f/0g (99.4)] |
| `jsx-email` | [jsx.email](https://jsx.email/) | `email-messaging` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: jsx-email@3.2.1 (Render JSX email components to HTML email) [R5: D 8a/1f/0g (94), M 6a/1f/0g (88.6)] |
| `unocss-preset-icons` | [unocss.dev](https://unocss.dev/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @unocss/preset-icons@66.14.0 (Pure CSS Icons for UnoCSS) [R5: D 23a/1f/0g (94), M 11a/1f/0g (94)] |
| `clickhouse-click-ui` | [clickhouse.com](https://clickhouse.com/) | `design-system` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @clickhouse/click-ui@0.17.0 (Official ClickHouse design system react library) [R5: D 3a/0f/0g (100), M 4a/1f/0g (97.5)] |
| `tailwindcss-motion` | [rombo.co](https://rombo.co/tailwind/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: tailwindcss-motion@1.1.1 (Tailwind Motion is a Tailwind CSS Plugin made by Rombo. It’s a simple, yet powerful, animation libra) [R5: D 11a/3f/0g (74.2), M 5a/0f/0g (100)] |
| `innovaccer-design-system` | [mds.innovaccer.com](https://mds.innovaccer.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @innovaccer/design-system@4.30.7 (React components library project for Innovaccer Design System) [R5: D 52a/5f/20g (81.75), M 16a/2f/0g (93.5)] |
| `svar-ui-svelte-core` | [svar.dev](https://svar.dev/svelte/core/) | `ui-framework` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @svar-ui/svelte-core@2.6.3 (SVAR Svelte Core - Svelte UI library of 20+ components and form controls) [R5: D 5a/2f/0g (91.5), M 3a/1f/0g (97.5)] |
| `equinor-eds-tokens` | [eds.equinor.com](https://eds.equinor.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @equinor/eds-tokens@2.3.2 (Design tokens for the Equinor Design System) [R5: D 11a/0f/0g (100), M 7a/0f/0g (100)] |
| `powerhousedao-design-system` | [academy.vetra.io](https://academy.vetra.io/academy/Reference/EditorsUI/DocumentEngineering) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @powerhousedao/design-system@6.3.5 (Powerhouse document-engineering design system — GraphQL scalar UI components for building consistent) [R5: D 21a/2f/0g (95), M 6a/1f/0g (89.4)] |
| `stream-io-video-react-sdk` | [getstream.io](https://getstream.io/video/docs/react/) | `media-video` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @stream-io/video-react-sdk@1.48.1 (React components and hooks for building video calls, audio rooms and livestreams with Stream Video) [R5: D 16a/0f/1g (100), M 10a/0f/2g (100)] |
| `sikt-sd3-design-system` | [designsystem.sikt.no](https://designsystem.sikt.no/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @sikt/sd3-design-system@1.0.0 (Design system, Sikt design system) [R5: D 6a/0f/0g (99.4), M 7a/0f/0g (95.8)] |
| `carbon-icons-svelte` | [carbon-icons-svelte.onrender.com](https://carbon-icons-svelte.onrender.com/) | `design-system` | `en` | `tier3-stress` | `active` | `hunter-r5-a-npm-mass` | npm: carbon-icons-svelte@13.18.2 (Carbon Design System SVG icons as Svelte components) [R5: D 804a/0f/0g (100), M 237a/0f/0g (100)] |
| `phosphor-svelte` | [phosphoricons.com](https://phosphoricons.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: phosphor-svelte@3.1.1 (A clean and friendly icon family for Svelte) [R5: D 11a/2f/0g (95), M 8a/0f/0g (97)] |
| `spunto-design-system` | [design.spunto.net](https://design.spunto.net/) | `design-system` | `fr` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @spunto/design-system@0.149.1 (Spunto's shared design system — green tokens (conservatory + sprout), color constants, and UI primit) [R5: D 18a/0f/1g (100), M 10a/1f/0g (94)] |
| `iztech-design-system-neo` | [vueds.com](https://vueds.com/) | `design-system` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: iztech-design-system-neo@1.10.44 (Design System of project IZtech) [R5: D 1a/0f/0g (100), M 2a/0f/0g (100)] |
| `swisspost-design-system-tokens` | [design-system.post.ch](https://design-system.post.ch/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @swisspost/design-system-tokens@10.12.0 (Design Tokens for the Swiss Post Design System.) [R5: D 8a/0f/0g (100), M 1a/0f/0g (100)] |
| `svelte-highlight` | [svhe.onrender.com](https://svhe.onrender.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: svelte-highlight@7.28.1 (Svelte component library for highlighting code using highlight.js) [R5: D 14a/0f/0g (100), M 13a/0f/0g (100)] |
| `vue-final-modal` | [vue-final-modal.org](https://vue-final-modal.org/) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: vue-final-modal@5.0.1 (The most powerful yet most light-weight modal library for Vue 3.) [R5: D 11a/1f/0g (97.5), M 5a/1f/0g (97.5)] |
| `rpldy-upload-button` | [react-uploady.org](https://react-uploady.org/) | `file-upload` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @rpldy/upload-button@1.13.1 (upload button component and asUploadButton HOC) [R5: D 13a/2f/0g (91.5), M 5a/1f/0g (94)] |
| `cloudscape-design-design-tokens` | [cloudscape.design](https://cloudscape.design/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @cloudscape-design/design-tokens@3.0.121 (This package contains design tokens for the [Cloudscape Design System](https://cloudscape.design/).) [R5: D 19a/6f/0g (67.5), M 11a/5f/0g (70)] |
| `luzmo-lucero` | [www.luzmo.com](https://www.luzmo.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @luzmo/lucero@2.14.1 (Lucero - The design system for Luzmo) [R5: D 14a/3f/0g (88.2), M 5a/0f/0g (100)] |
| `trendyol-baklava` | [baklava.design](https://baklava.design/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @trendyol/baklava@3.6.0 (Trendyol Baklava Design System) [R5: D 32a/0f/20g (100), M 30a/1f/0g (94)] |
| `untitled-ui-icons-react` | [www.untitledui.com](https://www.untitledui.com/icons) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @untitled-ui/icons-react@0.1.4 (A React package for Untitled-UI icons) [R5: D 7a/0f/0g (100), M 1a/0f/0g (100)] |
| `primer-css` | [primer.style](https://primer.style/css/storybook/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @primer/css@22.3.5 (The CSS implementation of GitHub's Primer Design System) [R5: D 30a/19f/1g (89), M 5a/1f/0g (94)] |
| `tailwindcss-animated` | [www.tailwindcss-animated.com](https://www.tailwindcss-animated.com/) | `animation-motion` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: tailwindcss-animated@2.1.0 (Extended animation utilities for Tailwind CSS) [R5: D 3a/0f/0g (100), M 4a/1f/0g (94)] |
| `grantbii-design-system` | [design.grantbii.com](https://design.grantbii.com/) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @grantbii/design-system@3.0.13 (Grantbii's Design System) [R5: D 26a/13f/0g (92.5), M 5a/0f/0g (100)] |
| `juspay-blend-design-system` | [blend.juspay.design](https://blend.juspay.design/) | `design-system` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @juspay/blend-design-system@0.0.39 (A comprehensive React component library and design system by Juspay) [R5: D 0a/0f/0g (0), M 0a/0f/0g (0)] |
| `sheetxl-grid-react` | [www.sheetxl.com](https://www.sheetxl.com/) | `data-grid` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @sheetxl/grid-react@1.0.8 (Grid React - Advanced grid component for React) [R5: D 8a/3f/0g (91.3), M 5a/0f/0g (100)] |
| `aristid-ds` | [www.aristid.com](https://www.aristid.com/en) | `design-system` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: aristid-ds@22.0.0 (ARiSTiD design system) [R5: D 7a/1f/0g (97.5), M 3a/0f/0g (100)] |
| `daveyplate-better-auth-ui` | [better-auth-ui.com](https://better-auth-ui.com/) | `auth-security` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @daveyplate/better-auth-ui@3.4.0 (Plug & play shadcn/ui components for better-auth) [R5: D 25a/6f/0g (89.38), M 13a/0f/0g (99.4)] |
| `vue-pdf-viewer-viewer` | [www.vue-pdf-viewer.dev](https://www.vue-pdf-viewer.dev/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @vue-pdf-viewer/viewer@4.5.0 (A vue-pdf-viewer component for Vue and Nuxt. Suitable for vue-pdf document.) [R5: D 39a/8f/0g (73.1), M 12a/4f/0g (85.5)] |
| `d3plus-tooltip` | [d3plus.org](https://d3plus.org/) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: d3plus-tooltip@1.1.1 (A javascript-only tooltip.) [R5: D 8a/0f/8g (98.8), M 7a/0f/8g (100)] |
| `thisbeyond-solid-select` | [solid-select.com](https://solid-select.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @thisbeyond/solid-select@0.16.0 (The Select component for Solid.) [R5: D 11a/5f/0g (82), M 7a/2f/0g (88)] |
| `rhinestone-deposit-modal` | [docs.rhinestone.dev](https://docs.rhinestone.dev/deposits/overview/widget/quickstart) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @rhinestone/deposit-modal@0.21.0 (React modal for Rhinestone Deposits and withdrawals) [R5: D 26a/2f/0g (88), M 10a/2f/0g (90.9)] |
| `ionicons` | [ionic.io](https://ionic.io/ionicons) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: ionicons@8.1.1 (Premium icons for Ionic.) [R5: D 6a/3f/0g (86), M 2a/0f/0g (100)] |
| `fontsource-material-icons` | [fontsource.org](https://fontsource.org/fonts/material-icons) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @fontsource/material-icons@5.3.1 (Self-host the Material Icons font in a neatly bundled NPM package.) [R5: D 17a/1f/0g (90.9), M 9a/1f/0g (88)] |
| `clr-icons` | [clarity.design](https://clarity.design/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @clr/icons@13.0.2 (Custom Element Icons for Clarity) [R5: D 22a/15f/0g (59), M 11a/3f/0g (88.5)] |
| `vuepic-vue-datepicker` | [vue3datepicker.com](https://vue3datepicker.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @vuepic/vue-datepicker@14.1.0 (Datepicker component for Vue 3) [R5: D 15a/1f/0g (97.5), M 13a/1f/0g (97.5)] |
| `framework7-icons` | [framework7.io](https://framework7.io/icons/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: framework7-icons@5.0.5 (Free iOS-icons font for Framework7) [R5: D 11a/0f/0g (100), M 4a/1f/0g (97.5)] |
| `gentleduck-motion` | [gentleduck.org](https://gentleduck.org/duck-ui) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @gentleduck/motion@1.2.0 (Motion primitives for gentleduck/ui components.) [R5: D 18a/0f/0g (100), M 12a/0f/0g (99.4)] |
| `humanspeak-svelte-motion` | [motion.svelte.page](https://motion.svelte.page/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @humanspeak/svelte-motion@15.0.4 (Framer Motion for Svelte 5. Declarative motion.<tag> components with AnimatePresence exit animations) [R5: D 10a/1f/0g (91.9), M 5a/1f/0g (94)] |
| `modal-video` | [developer.a-blogcms.jp](https://developer.a-blogcms.jp/) | `component-library` | `ja` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: modal-video@2.4.8 (modal-video) [R5: D 17a/0f/0g (100), M 4a/0f/0g (100)] |
| `react-social-icons` | [react-social-icons.com](https://react-social-icons.com/) | `icon-library` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: react-social-icons@6.27.0 (beautiful, easy svg social icons in react) [R5: D 3a/1f/0g (94), M 2a/2f/0g (88)] |
| `better-svelte-email` | [better-svelte-email.konixy.dev](https://better-svelte-email.konixy.dev/) | `ui-framework` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: better-svelte-email@2.4.0 (Svelte email renderer with Tailwind support) [R5: D 5a/0f/0g (100), M 5a/0f/0g (100)] |
| `react-native-tooltip-2` | [freakycoder.com](https://freakycoder.com/) | `component-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: react-native-tooltip-2@0.1.3 (Customizable, easy to use tooltip for React Native) [R5: D 9a/1f/0g (96.9), M 3a/1f/0g (97.5)] |
| `primeicons-angular` | [primeicons.dev](https://primeicons.dev/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @primeicons/angular@8.1.0 (PrimeIcons for Angular - 300+ customizable SVG icons as Angular components) [R5: D 45a/0f/0g (100), M 19a/1f/1g (94)] |
| `bryntum-grid-enterprise` | [bryntum.com](https://bryntum.com/products/grid/) | `data-grid` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @bryntum/grid-enterprise@8.0.4 (Bryntum Grid JavaScript component package, Enterprise tier) [R5: D 6a/1f/0g (94.5), M 3a/0f/0g (100)] |
| `wix-wix-ui-icons-common` | [www.wix-pages.com](https://www.wix-pages.com/wix-ui-icons-common/) | `icon-library` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @wix/wix-ui-icons-common@3.199.4 (A set of commonly used icons for the Wix UI design system. [Storybook](https://wix-pages.com/wix-ui-) [R5: D 16a/6f/0g (92.66), M 10a/0f/0g (100)] |
| `kap` | [getkap.co](https://getkap.co/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Kap (homebrew-cask:kap): Open-source screen recorder built with web technology [R5-D: D 5a/2f/gs84, M 5a/2f/gs84, G 0] |
| `audacity` | [www.audacityteam.org](https://www.audacityteam.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Audacity (homebrew-cask:audacity): Multi-track audio editor and recorder [R5-D: D 9a/0f/gs100, M 3a/0f/gs100, G 0] |
| `font-maple-mono` | [font.subf.dev](https://font.subf.dev/en) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Maple Mono (homebrew-cask:font-maple-mono): Monospaced coding font with programming ligatures [R5-D: D 9a/0f/gs100, M 4a/0f/gs100, G 0] |
| `font-kikai-chokoku-jis` | [font.kim](https://font.kim/) | `creative-media-app` | `ja` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Kikai Chokoku JIS (homebrew-cask:font-kikai-chokoku-jis): Japanese typeface based on the JIS standard for machine engraving [R5-D: D 5a/0f/gs100, M 3a/2f/gs97, G 0] |
| `descript` | [www.descript.com](https://www.descript.com/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Descript (homebrew-cask:descript): Audio and video editor [R5-D: D 10a/0f/gs100, M 4a/0f/gs100, G 0] |
| `font-ligature-symbols` | [kudakurage.com](https://kudakurage.com/ligature_symbols) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Ligature Symbols (homebrew-cask:font-ligature-symbols): Icon font that turns text labels into symbols using ligatures [R5-D: D 3a/0f/gs100, M 3a/1f/gs94, G 0] |
| `sketchup` | [sketchup.trimble.com](https://sketchup.trimble.com/en) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | SketchUp (homebrew-cask:sketchup): 3D modeling software used to create and manipulate 3D models [R5-D: D 8a/2f/gs88, M 7a/3f/gs82, G 0] |
| `fontbase` | [fontba.se](https://fontba.se/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | FontBase (homebrew-cask:fontbase): Font manager [R5-D: D 2a/1f/gs97.5, M 4a/1f/gs97.5, G 0] |
| `fluid-synth` | [www.fluidsynth.org](https://www.fluidsynth.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | fluid-synth (homebrew-formula:fluid-synth): Real-time software synthesizer based on the SoundFont 2 specs [R5-D: D 6a/2f/gs90.9, M 5a/2f/gs91.5, G 0] |
| `arcadedb` | [arcadedb.com](https://arcadedb.com/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | arcadedb (homebrew-formula:arcadedb): Multi-Model DBMS: Graph, Document, Key/Value, Search, Time Series, Vector [R5-D: D 2a/0f/gs100, M 2a/0f/gs100, G 0] |
| `liquidsoap` | [www.liquidsoap.info](https://www.liquidsoap.info/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | liquidsoap (homebrew-formula:liquidsoap): Audio and video streaming language [R5-D: D 11a/1f/gs97.5, M 5a/1f/gs94, G 0] |
| `durdraw` | [durdraw.org](https://durdraw.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | durdraw (homebrew-formula:durdraw): Versatile ASCII and ANSI Art text editor for drawing in the terminal [R5-D: D 2a/0f/gs100, M 2a/1f/gs94, G 0] |
| `castget` | [castget.johndal.com](https://castget.johndal.com/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | castget (homebrew-formula:castget): Command-line podcast and RSS enclosure downloader [R5-D: D 4a/1f/gs94, M 4a/1f/gs94, G 0] |
| `cairo` | [cairographics.org](https://cairographics.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | cairo (homebrew-formula:cairo): Vector graphics library with cross-device output support [R5-D: D 5a/0f/gs100, M 0a/0f/gs0, G 0] |
| `smallvec` | [smallvec.rs](https://smallvec.rs/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | smallvec (crates.io:smallvec): 'Small vector' optimization: store up to a small number of items on the stack [R5-D: D 1a/0f/gs100, M 2a/0f/gs100, G 0] |
| `qdrant-client` | [qdrant.tech](https://qdrant.tech/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | qdrant-client (crates.io:qdrant-client): Rust client for Qdrant Vector Search Engine [R5-D: D 13a/1f/gs92.8, M 8a/0f/gs95.2, G 0] |
| `iggy` | [iggy.apache.org](https://iggy.apache.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | iggy (crates.io:iggy): Iggy is the persistent message streaming platform written in Rust, supporting QUIC, TCP and HTTP tra [R5-D: D 11a/0f/gs100, M 2a/0f/gs100, G 0] |
| `cloudevents` | [cloudevents.io](https://cloudevents.io/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | CloudEvents (cncf:App Definition and Development/Streaming & Messaging): Standardizing common eventing metadata and their location to help with event identification and rout [R5-D: D 6a/0f/gs100, M 2a/1f/gs94, G 0] |
| `strimzi` | [strimzi.io](https://strimzi.io/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Strimzi (cncf:App Definition and Development/Streaming & Messaging): Apache Kafka running on Kubernetes [R5-D: D 6a/0f/gs100, M 1a/0f/gs100, G 0] |
| `drasi` | [drasi.io](https://drasi.io/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Drasi (cncf:App Definition and Development/Streaming & Messaging): A data change processing platform to simplify change-driven systems that need to detect, evaluate, a [R5-D: D 29a/3f/gs85, M 11a/4f/gs83, G 0] |
| `apicurio-registry` | [www.apicur.io](https://www.apicur.io/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Apicurio Registry (cncf:App Definition and Development/Streaming & Messaging): Apicurio Registry is an open-source registry for API and schema artifacts (OpenAPI, AsyncAPI, Avro,  [R5-D: D 5a/0f/gs100, M 2a/0f/gs100, G 0] |
| `tremor` | [www.tremor.rs](https://www.tremor.rs/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Tremor (cncf:App Definition and Development/Streaming & Messaging): An early-stage event processing system for unstructured data with rich support for structural patter [R5-D: D 9a/1f/gs93.4, M 5a/1f/gs94, G 0] |
| `automq` | [www.automq.com](https://www.automq.com/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | AutoMQ (cncf:App Definition and Development/Streaming & Messaging): AutoMQ is a cloud-native fork of Kafka by separating storage to S3. 10x cost-effective. Autoscale in [R5-D: D 17a/2f/gs95, M 3a/0f/gs100, G 0] |
| `apache-rocketmq` | [rocketmq.apache.org](https://rocketmq.apache.org/) | `creative-media-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Apache RocketMQ (cncf:App Definition and Development/Streaming & Messaging): Apache RocketMQ is a cloud native messaging and streaming platform, making it simple to build event- [R5-D: D 11a/1f/gs94, M 3a/1f/gs94, G 0] |

<a id="category-admin-dashboard"></a>

### 后台管理与 BI 看板 (Admin Panels, Data Grids & BI Dashboards)（40）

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
| `d3-drag` | [d3js.org](https://d3js.org/d3-drag) | `interaction-dnd` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: d3-drag@3.0.1 (Drag and drop SVG, HTML or Canvas using mouse or touch input.) [R5: D 34a/0f/2g (100), M 5a/1f/0g (97.5)] |
| `univerjs-pro-sheets-chart` | [univer.ai](https://univer.ai/) | `data-viz` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @univerjs-pro/sheets-chart@1.6.3 (Chart model integration for Univer Sheets.) [R5: D 10a/0f/0g (100), M 5a/0f/0g (100)] |
| `glideapps-glide-data-grid` | [grid.glideapps.com](https://grid.glideapps.com/) | `data-grid` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @glideapps/glide-data-grid@6.0.3 (React data grid for beautifully displaying and editing large amounts of data with amazing performanc) [R5: D 11a/0f/0g (100), M 11a/0f/0g (100)] |
| `angular-ui-grid` | [ui-grid.info](https://ui-grid.info/) | `data-grid` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: angular-ui-grid@4.12.7 (A data grid for Angular) [R5: D 9a/0f/0g (100), M 6a/0f/3g (97)] |
| `primeui-chart-core` | [primeuipro.dev](https://primeuipro.dev/) | `data-viz` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @primeui/chart-core@1.5.0 (Chart API for PrimeUI.) [R5: D 10a/1f/0g (94), M 6a/0f/0g (94.6)] |
| `keep-it` | [reinventedsoftware.com](https://reinventedsoftware.com/keepit) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Keep It (homebrew-cask:keep-it): Notebook, scrapbook and organiser tool [R5-D: D 2a/0f/gs100, M 2a/1f/gs94, G 0] |
| `ovito` | [www.ovito.org](https://www.ovito.org/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | OVITO (homebrew-cask:ovito): Scientific data visualization and analysis software [R5-D: D 9a/0f/gs100, M 4a/0f/gs100, G 0] |
| `dbeaver-community` | [dbeaver.io](https://dbeaver.io/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | DBeaver Community Edition (homebrew-cask:dbeaver-community): Universal database tool and SQL client [R5-D: D 11a/0f/gs97.6, M 9a/2f/gs84.1, G 8] |
| `repobar` | [repobar.app](https://repobar.app/) | `data-bi-app` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | RepoBar (homebrew-cask:repobar): Menu bar dashboard for GitHub repository health [R5-D: D 9a/1f/gs94, M 4a/1f/gs94, G 0] |
| `claudoscope` | [claudoscope.com](https://claudoscope.com/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Claudoscope (homebrew-cask:claudoscope): Menu bar dashboard for Claude Code sessions [R5-D: D 17a/6f/gs74.2, M 14a/9f/gs40.5, G 0] |
| `mathcha-notebook` | [www.mathcha.io](https://www.mathcha.io/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Mathcha Notebook (homebrew-cask:mathcha-notebook): Mathematics editor [R5-D: D 4a/1f/gs94, M 4a/2f/gs85.6, G 0] |
| `dbeaver-enterprise` | [dbeaver.com](https://dbeaver.com/dbeaver-enterprise) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | DBeaver Enterprise Edition (homebrew-cask:dbeaver-enterprise): Universal database tool and SQL client [R5-D: D 13a/0f/gs100, M 6a/0f/gs97, G 0] |
| `dnote` | [www.getdnote.com](https://www.getdnote.com/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | dnote (homebrew-formula:dnote): Simple command-line notebook [R5-D: D 8a/1f/gs91, M 6a/0f/gs94.6, G 0] |
| `metabase` | [www.metabase.com](https://www.metabase.com/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | metabase (homebrew-formula:metabase): Business intelligence report server [R5-D: D 22a/6f/gs75, M 14a/6f/gs73.2, G 0] |
| `wtfutil` | [wtfutil.com](https://wtfutil.com/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | wtfutil (homebrew-formula:wtfutil): Personal information dashboard for your terminal [R5-D: D 1a/0f/gs100, M 7a/0f/gs100, G 0] |
| `rtp2httpd` | [rtp2httpd.com](https://rtp2httpd.com/en) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | rtp2httpd (homebrew-formula:rtp2httpd): Multicast RTP/RTSP-to-HTTP converter with web player and status dashboard [R5-D: D 15a/0f/gs100, M 7a/3f/gs88.5, G 0] |
| `cronboard` | [cronboard.dev](https://cronboard.dev/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | cronboard (homebrew-formula:cronboard): Terminal-based dashboard for managing cron jobs locally and on servers [R5-D: D 1a/0f/gs100, M 9a/1f/gs96.9, G 0] |
| `apache-zeppelin` | [zeppelin.apache.org](https://zeppelin.apache.org/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Apache Zeppelin (cncf:Data/Data Science): Web-based notebook that enables data-driven, interactive data analytics and collaborative documents  [R5-D: D 14a/2f/gs97, M 6a/2f/gs96.4, G 0] |
| `ardc-nectar-research-cloud-magnum-servic` | [dashboard.rc.nectar.org.au](https://dashboard.rc.nectar.org.au/auth/login?next=/) | `data-bi-app` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | ARDC Nectar Research Cloud Magnum Service (cncf:Platform/Certified Kubernetes - Hosted): Get started with Kubernetes easily with Nectar Research Cloud Magnum Service. [R5-D: D 3a/0f/gs100, M 3a/0f/gs100, G 0] |

<a id="category-devtools-opensource"></a>

### 开发工具与开源生态 (DevTools, Docs & Open-Source Portals)（276）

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
| `rollup` | [rollupjs.org](https://rollupjs.org/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: rollup@5.2.1 (Next-generation ES module bundler) [R5: D 14a/1f/0g (97.5), M 8a/1f/0g (97.5)] |
| `next` | [nextjs.org](https://nextjs.org/) | `web-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: next@16.5.3 (The React Framework) [R5: D 13a/2f/0g (91.5), M 6a/1f/0g (92.1)] |
| `svelte` | [svelte.dev](https://svelte.dev/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: svelte@5.63.0 (Cybernetically enhanced web apps) [R5: D 9a/0f/0g (100), M 5a/0f/0g (100)] |
| `server` | [serverjs.io](https://serverjs.io/) | `web-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: server@1.0.42 (A modern and powerful server for Node.js) [R5: D 19a/0f/0g (100), M 14a/0f/0g (100)] |
| `trpc-server` | [trpc.io](https://trpc.io/) | `api-rpc` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @trpc/server@11.37.2 (The tRPC server library) [R5: D 17a/4f/0g (86.5), M 11a/4f/0g (86.5)] |
| `nx-esbuild` | [nx.dev](https://nx.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @nx/esbuild@24.1.1 (The Nx Plugin for esbuild contains executors and generators that support building applications using) [R5: D 10a/3f/0g (91), M 10a/3f/0g (86)] |
| `pdf-lib` | [pdf-lib.js.org](https://pdf-lib.js.org/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: pdf-lib@1.17.1 (Create and modify PDF files with JavaScript) [R5: D 9a/3f/0g (96.5), M 6a/4f/0g (91)] |
| `svgr-rollup` | [react-svgr.com](https://react-svgr.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @svgr/rollup@8.1.0 (SVGR Rollup plugin.) [R5: D 12a/1f/0g (97.5), M 8a/1f/0g (97.5)] |
| `mdx-js-esbuild` | [mdxjs.com](https://mdxjs.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @mdx-js/esbuild@3.1.1 (esbuild plugin for MDX) [R5: D 12a/0f/0g (100), M 9a/0f/0g (100)] |
| `nestjs-i18n` | [nestjs-i18n.com](https://nestjs-i18n.com/) | `i18n` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: nestjs-i18n@10.8.5 (The i18n module for Nest.) [R5: D 7a/2f/0g (91.5), M 6a/1f/0g (96.9)] |
| `expo-router` | [docs.expo.dev](https://docs.expo.dev/router/introduction/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: expo-router@58.1.2 (Expo Router is a file-based router for React Native and web applications.) [R5: D 24a/1f/1g (94), M 7a/0f/0g (95.8)] |
| `graphql-ws` | [the-guild.dev](https://the-guild.dev/graphql/ws) | `api-graphql` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: graphql-ws@6.5.0 (Coherent, zero-dependency, lazy, simple, GraphQL over WebSocket Protocol compliant server and client) [R5: D 10a/0f/0g (100), M 4a/0f/0g (100)] |
| `zenstackhq-orm` | [zenstack.dev](https://zenstack.dev/) | `database-orm` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @zenstackhq/orm@3.10.5 (ZenStack ORM) [R5: D 3a/3f/0g (89), M 0a/0f/0g (0)] |
| `gt-i18n` | [generaltranslation.com](https://generaltranslation.com/en-US) | `i18n` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: gt-i18n@12.2.0 (Pure JS i18n library for General Translation) [R5: D 31a/11f/0g (55.08), M 21a/3f/0g (85.1)] |
| `tsparticles-plugin-motion` | [particles.js.org](https://particles.js.org/) | `animation-motion` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @tsparticles/plugin-motion@4.6.0 (tsParticles motion sickness plugin) [R5: D 3a/1f/0g (97.5), M 3a/1f/0g (97.5)] |
| `tinyhttp-router` | [tinyhttp.v1rtl.site](https://tinyhttp.v1rtl.site/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @tinyhttp/router@2.2.9 (Router for tinyhttp) [R5: D 17a/3f/0g (89), M 5a/1f/0g (97.5)] |
| `portabletext-schema` | [www.portabletext.org](https://www.portabletext.org/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @portabletext/schema@3.1.2 (Portable Text Schema) [R5: D 23a/0f/0g (100), M 12a/0f/0g (100)] |
| `use-intl` | [next-intl.dev](https://next-intl.dev/) | `i18n` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: use-intl@4.16.2 (Internationalization (i18n) for React) [R5: D 12a/2f/0g (97), M 11a/2f/0g (94.6)] |
| `ui-sdk-solid` | [ui-sdk.dev](https://ui-sdk.dev/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @ui-sdk/solid@0.1.0-beta.26 (UI SDK for Solid.) [R5: D 8a/0f/0g (100), M 4a/0f/0g (100)] |
| `appium-schema` | [appium.io](https://appium.io/) | `validation` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @appium/schema@2.0.0 (Appium Configuration Schema) [R5: D 1a/0f/0g (100), M 4a/3f/0g (85.5)] |
| `ckeditor-ckeditor5-upload` | [ckeditor.com](https://ckeditor.com/ckeditor-5/) | `file-upload` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @ckeditor/ckeditor5-upload@49.3.2 (Upload feature for CKEditor 5.) [R5: D 12a/0f/0g (100), M 6a/1f/0g (90.6)] |
| `sveltia-cms` | [sveltiacms.app](https://sveltiacms.app/) | `headless-cms` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @sveltia/cms@5.18.0 (A modern, lightweight, Git-based headless CMS. The successor to Netlify CMS and Decap CMS.) [R5: D 15a/5f/0g (69), M 5a/0f/0g (100)] |
| `react-router-dev` | [reactrouter.com](https://reactrouter.com/) | `routing` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @react-router/dev@8.5.5 (Dev tools and CLI for React Router) [R5: D 2a/0f/0g (100), M 1a/0f/0g (100)] |
| `axios-cache-interceptor` | [axios-cache-interceptor.js.org](https://axios-cache-interceptor.js.org/) | `infra-cache` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: axios-cache-interceptor@1.13.4 (Cache interceptor for axios) [R5: D 21a/1f/0g (94), M 10a/1f/0g (92.5)] |
| `formkit-drag-and-drop` | [drag-and-drop.formkit.com](https://drag-and-drop.formkit.com/) | `interaction-dnd` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @formkit/drag-and-drop@0.9.0 (Drag and drop package.) [R5: D 0a/0f/0g (0), M 3a/2f/0g (88)] |
| `herb-tools-linter` | [herb-tools.dev](https://herb-tools.dev/) | `toolchain-linter` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @herb-tools/linter@0.11.3 (HTML+ERB linter for validating HTML structure and enforcing best practices) [R5: D 7a/0f/0g (100), M 4a/0f/0g (100)] |
| `aws-amplify-api-graphql` | [docs.amplify.aws](https://docs.amplify.aws/) | `api-graphql` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @aws-amplify/api-graphql@4.10.3 (Api-graphql category of aws-amplify) [R5: D 26a/3f/0g (81.4), M 12a/0f/0g (95.8)] |
| `sanity-validation` | [www.sanity.io](https://www.sanity.io/) | `validation` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @sanity/validation@7.1.0 (Document validation for Sanity schemas) [R5: D 2a/0f/0g (100), M 2a/0f/0g (100)] |
| `apidevtools-json-schema-ref-parser` | [apidevtools.com](https://apidevtools.com/json-schema-ref-parser/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @apidevtools/json-schema-ref-parser@16.1.8 (Parse, Resolve, and Dereference JSON Schema $ref pointers) [R5: D 6a/1f/0g (94), M 6a/2f/0g (88)] |
| `electron-vite` | [electron-vite.org](https://electron-vite.org/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: electron-vite@6.0.0 (Electron build tooling based on Vite) [R5: D 24a/1f/0g (94), M 10a/1f/0g (94)] |
| `full-ui-headless-calendar` | [fullcalendar.io](https://fullcalendar.io/) | `date-time` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @full-ui/headless-calendar@7.2.0 (Headless calendar library by the makers of FullCalendar) [R5: D 29a/6f/0g (74.5), M 22a/1f/1g (97.5)] |
| `capacitor-community-stripe-terminal` | [docs.rdlabo.dev](https://docs.rdlabo.dev/projects/capacitor-stripe-terminal) | `payments` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @capacitor-community/stripe-terminal@9.0.4 (Stripe SDK bindings for Capacitor Applications) [R5: D 21a/1f/0g (94), M 15a/2f/0g (88)] |
| `type-graphql` | [typegraphql.com](https://typegraphql.com/) | `api-graphql` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: type-graphql@2.0.0-rc.3 (Create GraphQL schema and resolvers with TypeScript, using classes and decorators!) [R5: D 14a/3f/0g (80.4), M 10a/2f/0g (84.5)] |
| `tsdown` | [tsdown.dev](https://tsdown.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: tsdown@0.23.11 (The Elegant Bundler for Libraries) [R5: D 22a/2f/0g (93.5), M 11a/1f/0g (94)] |
| `nuxt-vite-builder` | [nuxt.com](https://nuxt.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @nuxt/vite-builder@4.7.1 (Vite bundler for Nuxt) [R5: D 24a/2f/0g (95), M 17a/1f/0g (93.6)] |
| `email-comb` | [codsen.com](https://codsen.com/os/email-comb) | `email-messaging` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: email-comb@7.4.6 (Remove unused CSS from email templates) [R5: D 11a/1f/0g (90.4), M 8a/1f/0g (92.8)] |
| `json-schema-faker` | [json-schema-faker.js.org](https://json-schema-faker.js.org/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: json-schema-faker@0.6.4 (Generate valid JSON data from JSON Schema definitions) [R5: D 7a/0f/0g (98.2), M 7a/0f/0g (98.2)] |
| `tldraw-state` | [tldraw.dev](https://tldraw.dev/) | `state-management` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @tldraw/state@5.7.0 (tldraw infinite canvas SDK (state).) [R5: D 52a/63f/0g (0), M 15a/16f/0g (49.68)] |
| `json-render-react-pdf` | [json-render.dev](https://json-render.dev/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @json-render/react-pdf@0.24.0 (React PDF renderer for @json-render/core. JSON becomes PDF documents.) [R5: D 16a/2f/0g (87.7), M 9a/1f/0g (85.6)] |
| `medplum-fhir-router` | [www.medplum.com](https://www.medplum.com/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @medplum/fhir-router@5.3.1 (Medplum FHIR Router) [R5: D 11a/0f/0g (99.1), M 5a/0f/0g (100)] |
| `fragno-dev-stripe` | [fragno.dev](https://fragno.dev/) | `payments` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @fragno-dev/stripe@2.1.1 (Stripe integration using Fragno) [R5: D 11a/0f/0g (100), M 4a/0f/0g (100)] |
| `hyper-fetch-trpc` | [hyperfetch.bettertyped.com](https://hyperfetch.bettertyped.com/docs/integrations/adapter-trpc/overview/) | `api-rpc` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @hyper-fetch/trpc@10.17.1 (tRPC adapter for HyperFetch: call tRPC procedures with typed requests, caching, React hooks and subs) [R5: D 18a/4f/5g (75.4), M 5a/2f/0g (91.5)] |
| `hotwired-stimulus-webpack-helpers` | [stimulus.hotwired.dev](https://stimulus.hotwired.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @hotwired/stimulus-webpack-helpers@1.0.1 (Webpack helpers for Stimulus.) [R5: D 13a/1f/0g (94), M 6a/0f/0g (99.4)] |
| `embla-carousel-react` | [www.embla-carousel.com](https://www.embla-carousel.com/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: embla-carousel-react@8.6.0 (A lightweight carousel library with fluid motion and great swipe precision) [R5: D 12a/0f/0g (100), M 8a/0f/0g (100)] |
| `test-exclude` | [istanbul.js.org](https://istanbul.js.org/) | `testing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: test-exclude@8.0.0 (test for inclusion or exclusion of paths using globs) [R5: D 10a/0f/0g (100), M 9a/0f/0g (100)] |
| `tsx` | [tsx.hirok.io](https://tsx.hirok.io/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: tsx@4.23.16 (TypeScript Execute (tsx): Node.js enhanced with esbuild to run TypeScript & ESM files) [R5: D 18a/1f/1g (97.5), M 6a/1f/0g (92.1)] |
| `logtape-drizzle-orm` | [logtape.org](https://logtape.org/) | `database-orm` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @logtape/drizzle-orm@2.4.3 (Drizzle ORM adapter for LogTape logging library) [R5: D 17a/1f/1g (96.6), M 7a/0f/0g (100)] |
| `rushstack-rush-amazon-s3-build-cache-plugin` | [rushjs.io](https://rushjs.io/) | `infra-cache` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @rushstack/rush-amazon-s3-build-cache-plugin@5.183.0 (Rush plugin for Amazon S3 cloud build cache) [R5: D 16a/1f/0g (97.5), M 10a/1f/0g (97.5)] |
| `coveo-headless` | [docs.coveo.com](https://docs.coveo.com/coveo-platform/build-a-search-ui/headless/latest/) | `headless-ui` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @coveo/headless@3.62.0 (A headless library for building search experiences on the Coveo platform) [R5: D 3a/0f/0g (100), M 3a/1f/0g (97.5)] |
| `graphql-js-tree` | [graphqleditor.com](https://graphqleditor.com/) | `api-graphql` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: graphql-js-tree@3.0.4 (GraphQL Parser providing simplier structure) [R5: D 8a/1f/0g (97.5), M 2a/0f/0g (100)] |
| `quartz-community-canvas-page` | [quartz.jzhao.xyz](https://quartz.jzhao.xyz/) | `graphics-2d` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @quartz-community/canvas-page@1.2.4 (JSON Canvas (Obsidian .canvas) page type plugin for Quartz v5. Renders interactive canvas visualizat) [R5: D 15a/0f/0g (98.5), M 9a/2f/0g (91.1)] |
| `middy-http-router` | [middy.js.org](https://middy.js.org/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @middy/http-router@7.9.2 (HTTP event router for the middy framework) [R5: D 9a/0f/0g (100), M 4a/0f/0g (100)] |
| `databases-queue` | [www.atdatabases.org](https://www.atdatabases.org/docs/queue) | `infra-queue` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @databases/queue@1.0.1 (For documentation, see https://www.atdatabases.org/docs/queue) [R5: D 12a/0f/0g (100), M 5a/0f/0g (100)] |
| `markdown-to-jsx` | [markdown-to-jsx.quantizor.dev](https://markdown-to-jsx.quantizor.dev/) | `rich-editor` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: markdown-to-jsx@9.12.0 (A very fast and versatile markdown toolchain. AST, React, React Native, SolidJS, Vue, Markdown, and ) [R5: D 4a/0f/0g (100), M 1a/1f/0g (94)] |
| `howler` | [howlerjs.com](https://howlerjs.com/) | `media-audio` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: howler@2.2.4 (Javascript audio library for the modern web.) [R5: D 0a/0f/0g (0), M 0a/0f/0g (0)] |
| `hint-utils-i18n` | [webhint.io](https://webhint.io/) | `i18n` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @hint/utils-i18n@1.0.15 (util for i18n) [R5: D 10a/0f/0g (99.4), M 6a/1f/0g (96.9)] |
| `itty-router` | [itty.dev](https://itty.dev/itty-router/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: itty-router@5.0.24 (A tiny, zero-dependency router, designed to make beautiful APIs in any environment.) [R5: D 27a/1f/0g (97.5), M 7a/2f/0g (93.2)] |
| `rspack-core` | [rspack.rs](https://rspack.rs/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @rspack/core@2.3.7 (Fast Rust-based bundler for the web with a modernized webpack API) [R5: D 9a/1f/0g (94), M 5a/1f/0g (94)] |
| `bullmq` | [bullmq.io](https://bullmq.io/) | `infra-queue` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: bullmq@6.9.0 (Queue for messages and jobs based on Redis) [R5: D 34a/17f/1g (45.57), M 31a/11f/5g (78.47)] |
| `decap-cms-widget-select` | [decapcms.org](https://decapcms.org/docs/widgets/) | `headless-cms` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: decap-cms-widget-select@3.6.1 (Selectable values widget for Decap CMS.) [R5: D 13a/0f/1g (100), M 7a/1f/0g (94)] |
| `adaline-open-router` | [www.adaline.ai](https://www.adaline.ai/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @adaline/open-router@1.11.8 (Adaline Open Router) [R5: D 6a/0f/0g (100), M 6a/0f/0g (99.4)] |
| `vite-plugin-symfony` | [symfony-vite.pentatrion.com](https://symfony-vite.pentatrion.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: vite-plugin-symfony@8.2.4 (A Vite plugin to integrate easily Vite in your Symfony application) [R5: D 19a/1f/0g (94), M 9a/1f/0g (90.1)] |
| `relay-runtime` | [relay.dev](https://relay.dev/) | `api-graphql` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: relay-runtime@21.0.1 (A core runtime for building GraphQL-driven applications.) [R5: D 12a/7f/0g (77.2), M 6a/1f/0g (96.9)] |
| `inertiajs-svelte` | [laravel.com](https://laravel.com/inertia) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @inertiajs/svelte@3.12.0 (The Svelte adapter for Inertia.js) [R5: D 8a/0f/0g (100), M 3a/0f/0g (100)] |
| `assistant-ui-react-markdown` | [www.assistant-ui.com](https://www.assistant-ui.com/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @assistant-ui/react-markdown@0.14.29 (Markdown rendering for assistant-ui) [R5: D 22a/5f/0g (85.25), M 14a/8f/0g (75.2)] |
| `imgly-pdf-importer` | [img.ly](https://img.ly/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @imgly/pdf-importer@0.7.2 (Import PDF files into the Creative Editor Ecosystem) [R5: D 14a/1f/0g (92.2), M 8a/0f/0g (93.4)] |
| `airtable-blocks-esbuild-bundler` | [airtable.com](https://airtable.com/developers/extensions) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @airtable/blocks-esbuild-bundler@1.0.1 (Esbuild bundler for @airtable/blocks-cli) [R5: D 12a/0f/0g (100), M 6a/0f/0g (99.4)] |
| `motion-ai` | [motion.dev](https://motion.dev/ai-kit) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: motion-ai@14.5.0 (Install the Motion AI Kit — installs Motion skills into your AI coding agents and configures Motion') [R5: D 8a/0f/0g (97), M 8a/0f/0g (97)] |
| `antv-algorithm` | [g6.antv.vision](https://g6.antv.vision/) | `data-viz` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @antv/algorithm@0.1.26 (graph algorithm) [R5: D 19a/7f/0g (79.2), M 14a/9f/0g (62)] |
| `dxos-esbuild-plugins` | [dxos.org](https://dxos.org/) | `build-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @dxos/esbuild-plugins@0.17.0 (```bash pnpm i @dxos/esbuild-plugins ```) [R5: D 4a/0f/0g (100), M 2a/0f/0g (100)] |
| `universal-router` | [kriasoft.com](https://kriasoft.com/universal-router/) | `routing` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: universal-router@10.0.3 (Isomorphic router for JavaScript web applications) [R5: D 4a/0f/0g (100), M 4a/1f/0g (94)] |
| `partial-json` | [promplate.dev](https://promplate.dev/partial-json-parser) | `ai-llm` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: partial-json@0.1.7 (Parse partial JSON generated by LLM) [R5: D 3a/0f/0g (100), M 3a/1f/0g (97.5)] |
| `svelte-konva` | [konvajs.org](https://konvajs.org/docs/svelte/index.html) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: svelte-konva@1.0.1 (A Svelte wrapper for Konva) [R5: D 28a/15f/1g (89.5), M 10a/3f/0g (87.5)] |
| `tevm-base-bundler` | [www.tevm.sh](https://www.tevm.sh/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @tevm/base-bundler@1.0.0-next.149 (Internal bundler for Tevm) [R5: D 7a/0f/0g (100), M 6a/1f/0g (93.4)] |
| `fluidframework-map` | [fluidframework.com](https://fluidframework.com/) | `maps-geo` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @fluidframework/map@3.17.0 (Distributed map) [R5: D 13a/3f/0g (83.3), M 8a/1f/0g (94)] |
| `capgo-capacitor-video-thumbnails` | [capgo.app](https://capgo.app/docs/plugins/video-thumbnails/) | `media-video` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @capgo/capacitor-video-thumbnails@9.0.2 (Generate video thumbnails from local or remote video files) [R5: D 10a/0f/1g (100), M 9a/0f/0g (95.2)] |
| `vonage-video` | [developer.vonage.com](https://developer.vonage.com/en/home) | `media-video` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @vonage/video@1.33.0 (Package to interact with the Vonage Video API (Not OpenTok Compatible)) [R5: D 39a/9f/0g (47.8), M 10a/2f/0g (91)] |
| `chat-adapter-state-ioredis` | [chat-sdk.dev](https://chat-sdk.dev/adapters/official/ioredis) | `state-management` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @chat-adapter/state-ioredis@4.49.0 (ioredis state adapter for Chat SDK: production state with Redis Sentinel support via ioredis) [R5: D 17a/1f/1g (94), M 8a/0f/0g (97.9)] |
| `cytoscape` | [js.cytoscape.org](https://js.cytoscape.org/) | `data-viz` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: cytoscape@3.35.1 (Graph theory (a.k.a. network) library for analysis and visualisation) [R5: D 3a/0f/0g (100), M 2a/0f/0g (100)] |
| `angelblanco-v-calendar` | [vcalendar.io](https://vcalendar.io/) | `date-time` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @angelblanco/v-calendar@3.1.3 (A calendar and date picker plugin for Vue.js.) [R5: D 50a/4f/1g (82.1), M 15a/1f/0g (97.5)] |
| `unhead-vue` | [unhead.unjs.io](https://unhead.unjs.io/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @unhead/vue@3.5.5 (Full-stack <head> manager built for Vue.) [R5: D 10a/1f/0g (92.5), M 7a/0f/0g (100)] |
| `redux` | [redux.js.org](https://redux.js.org/) | `state-management` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: redux@5.0.1 (Predictable state container for JavaScript apps) [R5: D 17a/0f/0g (100), M 7a/0f/0g (100)] |
| `analogjs-vitest-angular` | [analogjs.org](https://analogjs.org/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @analogjs/vitest-angular@3.2.1 (Vitest Builder for Angular) [R5: D 10a/1f/0g (94), M 7a/1f/0g (93.3)] |
| `typedoc-plugin-markdown` | [typedoc-plugin-markdown.org](https://typedoc-plugin-markdown.org/) | `rich-editor` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: typedoc-plugin-markdown@4.14.1 (A TypeDoc plugin that generates TypeScript API documentation as Markdown.) [R5: D 4a/0f/0g (100), M 3a/0f/0g (100)] |
| `date-picker-svelte` | [date-picker-svelte.kasper.space](https://date-picker-svelte.kasper.space/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: date-picker-svelte@3.0.0 (Date and time picker for Svelte) [R5: D 15a/0f/0g (100), M 14a/0f/0g (100)] |
| `terrazzo-json-schema-tools` | [terrazzo.app](https://terrazzo.app/) | `validation` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @terrazzo/json-schema-tools@0.3.0 (Bundle JSON Schema documents and tools for resolving $refs.) [R5: D 5a/0f/0g (100), M 5a/0f/0g (100)] |
| `fumadocs-ui` | [www.fumadocs.dev](https://www.fumadocs.dev/) | `docs-engine` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: fumadocs-ui@17.0.4 (The React.js docs framework) [R5: D 13a/1f/5g (91.6), M 7a/0f/5g (93.7)] |
| `next2d-webgl` | [next2d.app](https://next2d.app/) | `graphics-3d` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @next2d/webgl@3.35.0 (Next2D Webgl Package) [R5: D 2a/0f/0g (100), M 2a/0f/0g (100)] |
| `aurelia-i18n` | [aurelia.io](https://aurelia.io/) | `i18n` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: aurelia-i18n@4.0.4 (A plugin that provides i18n support.) [R5: D 14a/2f/0g (95), M 6a/1f/0g (94.5)] |
| `wundergraph-orm` | [wundergraph.com](https://wundergraph.com/) | `database-orm` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @wundergraph/orm@0.3.1 (WunderGraph ORM) [R5: D 1a/0f/0g (100), M 1a/0f/0g (100)] |
| `marked` | [marked.js.org](https://marked.js.org/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: marked@18.4.4 (A markdown parser built for speed) [R5: D 8a/0f/0g (99.7), M 2a/1f/0g (97.5)] |
| `telnyx-video` | [telnyx.com](https://telnyx.com/) | `media-video` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @telnyx/video@1.0.2 (Telnyx Video JS SDK) [R5: D 3a/0f/0g (100), M 3a/0f/0g (100)] |
| `uxf-cms` | [fe.uxf.dev](https://fe.uxf.dev/docs/cms) | `headless-cms` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @uxf/cms@17.16.0 (UXF Cms) [R5: D 17a/2f/0g (92.3), M 6a/0f/0g (100)] |
| `react-instantsearch-router-nextjs` | [www.algolia.com](https://www.algolia.com/doc/guides/building-search-ui/what-is-instantsearch/react) | `routing` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: react-instantsearch-router-nextjs@8.0.1 (React InstantSearch Router for Next.js) [R5: D 2a/0f/0g (100), M 2a/0f/0g (100)] |
| `animejs` | [animejs.com](https://animejs.com/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: animejs@5.1.0 (Fast, versatile and lightweight animation engine for the web) [R5: D 11a/0f/0g (100), M 5a/0f/0g (100)] |
| `roots-bud-esbuild` | [bud.js.org](https://bud.js.org/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @roots/bud-esbuild@6.24.0 (esbuild support for bud.js) [R5: D 7a/0f/0g (99.1), M 3a/0f/0g (100)] |
| `plasmohq-parcel-transformer-svelte` | [docs.plasmo.com](https://docs.plasmo.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @plasmohq/parcel-transformer-svelte@0.6.1 (Plasmo Parcel Transformer for Svelte) [R5: D 8a/1f/0g (97.5), M 4a/0f/0g (100)] |
| `promptfoo` | [www.promptfoo.dev](https://www.promptfoo.dev/) | `ai-llm` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: promptfoo@0.128.0 (LLM eval & testing toolkit) [R5: D 18a/6f/0g (93), M 7a/2f/0g (97)] |
| `buildkite-test-collector` | [buildkite.com](https://buildkite.com/platform/test-engine/) | `testing` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: buildkite-test-collector@1.17.0 (Buildkite Test Engine collectors for JavaScript test frameworks) [R5: D 3a/0f/0g (100), M 3a/0f/0g (100)] |
| `vite-plugin-stylelint` | [vite-plugin-stylelint.modyqyw.top](https://vite-plugin-stylelint.modyqyw.top/) | `build-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: vite-plugin-stylelint@7.0.0 (Stylelint plugin for Vite.) [R5: D 5a/0f/0g (100), M 3a/0f/0g (100)] |
| `pandacss-vite` | [panda-css.com](https://panda-css.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @pandacss/vite@2.8.0 (Vite plugin for Panda CSS) [R5: D 8a/0f/0g (100), M 5a/1f/0g (97.5)] |
| `softarc-native-federation-esbuild` | [native-federation.com](https://native-federation.com/docs/v4/adapters/esbuild/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @softarc/native-federation-esbuild@4.6.0 ([![npm version](https://img.shields.io/npm/v/@softarc/native-federation-esbuild)](https://www.npmjs.) [R5: D 17a/6f/0g (84.2), M 5a/0f/0g (100)] |
| `stdlib-stats-base-dists-degenerate-pdf` | [stdlib.io](https://stdlib.io/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @stdlib/stats-base-dists-degenerate-pdf@0.3.1 (Degenerate distribution probability density function (PDF).) [R5: D 6a/0f/0g (100), M 0a/1f/0g (0)] |
| `quill` | [quilljs.com](https://quilljs.com/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: quill@2.0.3 (Your powerful, rich text editor) [R5: D 21a/2f/0g (88), M 10a/1f/0g (89.5)] |
| `vue-simple-calendar` | [tallent.us](https://tallent.us/vue-simple-calendar/) | `date-time` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: vue-simple-calendar@7.3.1 (Simple Vue 3 calendar event control) [R5: D 27a/11f/0g (67), M 25a/10f/0g (77.25)] |
| `modelcontextprotocol-server` | [modelcontextprotocol.io](https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro) | `web-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @modelcontextprotocol/server@2.6.0 (Model Context Protocol implementation for TypeScript - Server package) [R5: D 27a/2f/0g (91.5), M 8a/1f/0g (87.4)] |
| `sparkjsdev-spark` | [sparkjs.dev](https://sparkjs.dev/) | `graphics-3d` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @sparkjsdev/spark@2.4.0 (An advanced 3D Gaussian Splatting renderer for THREE.js) [R5: D 1a/0f/0g (100), M 5a/0f/0g (100)] |
| `modern-js-builder-plugin-esbuild` | [modernjs.dev](https://modernjs.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @modern-js/builder-plugin-esbuild@2.46.1 (Esbuild plugin for builder in Modern.js) [R5: D 9a/0f/0g (100), M 1a/0f/0g (100)] |
| `backstage-frontend-adapter-react-router-v6` | [backstage.io](https://backstage.io/) | `routing` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @backstage/frontend-adapter-react-router-v6@0.2.1 (React Router v6 adapter for the Backstage router-agnostic plugin routing system) [R5: D 16a/0f/0g (100), M 5a/1f/0g (94)] |
| `roughjs` | [roughjs.com](https://roughjs.com/) | `graphics-2d` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: roughjs@4.6.6 (Create graphics using HTML Canvas or SVG with a hand-drawn, sketchy, appearance.) [R5: D 8a/4f/0g (92), M 3a/0f/0g (100)] |
| `pdfsmaller-pdf-decrypt` | [pdfsmaller.com](https://pdfsmaller.com/) | `document-pdf` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @pdfsmaller/pdf-decrypt@1.0.1 (Full-featured PDF decryption with AES-256 and RC4 support. Companion to @pdfsmaller/pdf-encrypt. Pow) [R5: D 30a/2f/0g (95), M 15a/1f/0g (97.5)] |
| `zenuml-core` | [core.zenuml.com](https://core.zenuml.com/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @zenuml/core@4.17.5 (![editor](./docs/images/editor-sample.png)) [R5: D 10a/0f/0g (100), M 7a/0f/0g (98.2)] |
| `videojs-mux-audio` | [videojs.org](https://videojs.org/) | `media-audio` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @videojs/mux-audio@10.10.0 (Mux audio playback adapter for Video.js, over hls.js) [R5: D 12a/0f/0g (100), M 12a/0f/0g (100)] |
| `dropzone` | [www.dropzone.dev](https://www.dropzone.dev/) | `interaction-dnd` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: dropzone@6.3.5 (Handles drag and drop of files for you.) [R5: D 7a/0f/0g (98.2), M 5a/1f/0g (97.5)] |
| `tolgee-svelte` | [tolgee.io](https://tolgee.io/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @tolgee/svelte@7.4.1 (Svelte implementation for Tolgee localization framework) [R5: D 10a/3f/0g (82.3), M 8a/1f/0g (94.5)] |
| `fkui-date` | [designsystem.forsakringskassan.se](https://designsystem.forsakringskassan.se/latest/) | `date-time` | `sv` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @fkui/date@7.2.0 (Date) [R5: D 8a/0f/0g (100), M 6a/0f/0g (99.4)] |
| `masonry-layout` | [masonry.desandro.com](https://masonry.desandro.com/) | `data-grid` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: masonry-layout@4.2.2 (Cascading grid layout library) [R5: D 18a/8f/0g (87), M 7a/0f/0g (100)] |
| `lingui-vite-plugin` | [lingui.dev](https://lingui.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @lingui/vite-plugin@6.13.0 (Vite plugin that compiles Lingui message catalogs on the fly, so .po files can be imported directly) [R5: D 10a/1f/0g (97.5), M 6a/1f/0g (92.1)] |
| `svelte-headless-table` | [svelte-headless-table.bryanmylee.com](https://svelte-headless-table.bryanmylee.com/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: svelte-headless-table@0.18.3 (Unopinionated and extensible data tables for Svelte) [R5: D 7a/0f/0g (100), M 3a/0f/0g (100)] |
| `mobx` | [mobx.js.org](https://mobx.js.org/) | `state-management` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: mobx@7.1.8 (Simple, scalable state management.) [R5: D 19a/0f/1g (97.3), M 8a/1f/0g (92.8)] |
| `remend` | [streamdown.ai](https://streamdown.ai/docs/termination) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: remend@1.5.3 (Self-healing markdown. Intelligently parses and styles incomplete Markdown blocks.) [R5: D 14a/2f/1g (91.5), M 8a/1f/0g (94)] |
| `thi-ng-webgl` | [thi.ng](https://thi.ng/webgl) | `graphics-3d` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @thi.ng/webgl@6.10.4 (WebGL & GLSL abstraction layer) [R5: D 1a/0f/0g (100), M 1a/0f/0g (100)] |
| `ionic-angular` | [ionicframework.com](https://ionicframework.com/) | `ui-framework` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @ionic/angular@9.1.1 (Angular specific wrappers for @ionic/core) [R5: D 5a/1f/0g (94), M 2a/0f/0g (100)] |
| `es2015-i18n-tag` | [i18n-tag.kolmer.net](https://i18n-tag.kolmer.net/) | `i18n` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: es2015-i18n-tag@1.6.1 (ES2015 template literal tag for i18n and l10n translation and localization) [R5: D 4a/0f/0g (100), M 3a/0f/0g (100)] |
| `y-indexeddb` | [yjs.dev](https://yjs.dev/) | `database-orm` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: y-indexeddb@9.0.12 (IndexedDB database adapter for Yjs) [R5: D 2a/2f/0g (95), M 2a/2f/0g (95)] |
| `solid-start` | [start.solidjs.com](https://start.solidjs.com/) | `ui-framework` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: solid-start@0.3.11 (Create Solid apps with low configuration) [R5: D 3a/1f/0g (97.5), M 3a/2f/0g (91.5)] |
| `visulima-email-provider-mx` | [visulima.com](https://visulima.com/packages/email-provider-mx/) | `email-messaging` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @visulima/email-provider-mx@1.0.1 (Classify the email provider (mailbox host or secure email gateway) behind an MX record.) [R5: D 13a/1f/0g (97.5), M 7a/1f/0g (95.7)] |
| `directus-schema` | [directus.com](https://directus.com/) | `validation` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @directus/schema@14.0.3 (Utility for extracting information about existing DB schema) [R5: D 1a/0f/0g (100), M 1a/0f/0g (100)] |
| `urql-svelte` | [urql.dev](https://urql.dev/docs/) | `ui-framework` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @urql/svelte@5.0.0 (A highly customizable and versatile GraphQL client for Svelte) [R5: D 5a/0f/0g (100), M 3a/0f/0g (100)] |
| `fastify-vite` | [vite.fastify.dev](https://vite.fastify.dev/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @fastify/vite@10.2.1 (Official Fastify plugin for Vite integration.) [R5: D 18a/4f/0g (90.5), M 10a/3f/0g (96.5)] |
| `atproto-lex-schema` | [atproto.com](https://atproto.com/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @atproto/lex-schema@0.4.3 (Lexicon schema system for AT Lexicons) [R5: D 10a/1f/0g (97.5), M 7a/0f/0g (100)] |
| `wuchale-svelte` | [wuchale.dev](https://wuchale.dev/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @wuchale/svelte@0.21.4 (Protobuf-like i18n from plain code: Svelte adapter) [R5: D 9a/0f/0g (99.4), M 7a/1f/0g (92.2)] |
| `maskito-angular` | [maskito.dev](https://maskito.dev/) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @maskito/angular@5.7.0 (The Angular-specific Maskito's library) [R5: D 15a/7f/0g (95.04), M 5a/0f/0g (100)] |
| `rollup-plugin-purgecss` | [www.purgecss.com](https://www.purgecss.com/) | `build-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: rollup-plugin-purgecss@9.1.0 (Rollup plugin for purgecss) [R5: D 12a/0f/0g (100), M 8a/0f/0g (91.3)] |
| `schema-stream` | [schema.stream](https://schema.stream/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: schema-stream@4.2.0 (Progressively parse streamed JSON into typed, schema-shaped snapshots) [R5: D 11a/1f/0g (91.6), M 10a/4f/0g (79)] |
| `motion-canvas-2d` | [motioncanvas.io](https://motioncanvas.io/) | `animation-motion` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @motion-canvas/2d@3.17.2 (A 2D renderer for Motion Canvas) [R5: D 10a/0f/0g (100), M 6a/0f/0g (94.6)] |
| `lottiefiles-dotlottie-solid` | [docs.lottiefiles.com](https://docs.lottiefiles.com/en/runtimes?utm_source=npm&utm_medium=package) | `ui-framework` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @lottiefiles/dotlottie-solid@0.8.5 (Solid wrapper around the dotlottie-web library) [R5: D 21a/3f/0g (92.5), M 11a/0f/0g (100)] |
| `zapier-platform-schema` | [docs.zapier.com](https://docs.zapier.com/integrations) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: zapier-platform-schema@19.4.0 (Schema definition for CLI apps in the Zapier Developer Platform.) [R5: D 30a/4f/0g (83), M 9a/2f/0g (91.5)] |
| `silkweave-trpc` | [www.silkweave.dev](https://www.silkweave.dev/) | `api-rpc` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @silkweave/trpc@7.4.0 (Silkweave tRPC Adapter) [R5: D 11a/1f/0g (94), M 6a/2f/0g (82.6)] |
| `3d-dice-dice-box` | [fantasticdice.games](https://fantasticdice.games/) | `graphics-3d` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @3d-dice/dice-box@1.1.4 (A 3D environment for rolling game dice) [R5: D 6a/0f/0g (100), M 3a/0f/0g (100)] |
| `zdog` | [zzz.dog](https://zzz.dog/) | `graphics-3d` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: zdog@1.1.3 (Round, flat, designer-friendly pseudo-3D engine) [R5: D 4a/0f/0g (100), M 9a/0f/0g (92.8)] |
| `docx-editor-dev-react` | [www.docx-editor.dev](https://www.docx-editor.dev/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @docx-editor.dev/react@2.46.0 (React DOCX editor adapter for the @docx-editor.dev editor contract.) [R5: D 13a/0f/0g (100), M 8a/0f/0g (99.7)] |
| `react-native-enriched-markdown` | [enriched.swmansion.com](https://enriched.swmansion.com/markdown/) | `rich-editor` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: react-native-enriched-markdown@1.2.0 (Markdown-based Rich Text solution for React Native) [R5: D 23a/2f/1g (96.25), M 10a/1f/0g (92.8)] |
| `builder-io-dev-tools` | [www.builder.io](https://www.builder.io/) | `headless-cms` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @builder.io/dev-tools@1.110.0 (Builder.io Visual CMS Devtools) [R5: D 15a/4f/0g (75.9), M 8a/2f/0g (96.25)] |
| `ts-node` | [typestrong.org](https://typestrong.org/ts-node/) | `maps-geo` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: ts-node@10.9.2 (TypeScript execution environment and REPL for node.js, with source map support) [R5: D 10a/1f/0g (94), M 4a/0f/0g (100)] |
| `xdate` | [arshaw.dev](https://arshaw.dev/xdate/) | `date-time` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: xdate@0.8.3 (A Modern JavaScript Date Library) [R5: D 3a/0f/0g (100), M 1a/1f/0g (94)] |
| `chapar` | [chapar.rest](https://chapar.rest/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Chapar (homebrew-cask:chapar): Native API client [R5-D: D 7a/0f/gs100, M 6a/0f/gs100, G 0] |
| `threema-work` | [threema.com](https://threema.com/en/products/work) | `database-data-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Threema Work (homebrew-cask:threema-work): End-to-end encrypted instant messaging application [R5-D: D 8a/1f/gs87.4, M 4a/0f/gs100, G 0] |
| `sentinel` | [developer.hashicorp.com](https://developer.hashicorp.com/sentinel) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Sentinel (homebrew-cask:sentinel): Language and framework for policy as code [R5-D: D 15a/0f/gs99.4, M 9a/0f/gs100, G 0] |
| `gitup-app` | [gitup.co](https://gitup.co/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | GitUp (homebrew-cask:gitup-app): Git interface focused on visual interaction [R5-D: D 1a/0f/gs100, M 1a/1f/gs94, G 0] |
| `kodelife` | [hexler.net](https://hexler.net/kodelife) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | KodeLife (homebrew-cask:kodelife): Real-time GPU shader editor [R5-D: D 7a/0f/gs98.2, M 4a/0f/gs100, G 0] |
| `tiled` | [www.mapeditor.org](https://www.mapeditor.org/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Tiled (homebrew-cask:tiled): Flexible level editor [R5-D: D 11a/1f/gs97.5, M 7a/1f/gs97.5, G 0] |
| `tikz-editor` | [tikz.dev](https://tikz.dev/editor) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | TikZ Editor (homebrew-cask:tikz-editor): WYSIWYG editor for TikZ diagrams in LaTeX [R5-D: D 4a/0f/gs100, M 4a/0f/gs100, G 0] |
| `tabletist` | [igor.works](https://igor.works/tabletist) | `database-data-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Tabletist (homebrew-cask:tabletist): Database client for PostgreSQL, MySQL, SQLite, BigQuery and data files [R5-D: D 6a/0f/gs99.4, M 7a/1f/gs94.5, G 0] |
| `010-editor` | [www.sweetscape.com](https://www.sweetscape.com/010editor) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | 010 Editor (homebrew-cask:010-editor): Text editor [R5-D: D 10a/5f/gs87.5, M 10a/4f/gs90, G 0] |
| `c2rust` | [c2rust.com](https://c2rust.com/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | c2rust (homebrew-formula:c2rust): Migrate C code to Rust [R5-D: D 9a/3f/gs85.5, M 5a/4f/gs83, G 0] |
| `ssdb` | [ssdb.io](https://ssdb.io/) | `database-data-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | ssdb (homebrew-formula:ssdb): NoSQL database supporting many data structures: Redis alternative [R5-D: D 11a/1f/gs94, M 8a/0f/gs100, G 0] |
| `cue` | [cuelang.org](https://cuelang.org/) | `open-source-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | cue (homebrew-formula:cue): Validate and define text-based and dynamic configuration [R5-D: D 14a/0f/gs100, M 5a/0f/gs100, G 0] |
| `rnp` | [www.rnpgp.org](https://www.rnpgp.org/) | `open-source-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | rnp (homebrew-formula:rnp): High performance C++ OpenPGP library used by Mozilla Thunderbird [R5-D: D 16a/9f/gs73.5, M 11a/2f/gs91.5, G 0] |
| `boost` | [www.boost.org](https://www.boost.org/) | `open-source-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | boost (homebrew-formula:boost): Collection of portable C++ source libraries [R5-D: D 37a/5f/gs76.6, M 6a/3f/gs81.3, G 2] |
| `prqlc` | [prql-lang.org](https://prql-lang.org/) | `open-source-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | prqlc (homebrew-formula:prqlc): Simple, powerful, pipelined SQL replacement [R5-D: D 7a/0f/gs100, M 2a/0f/gs100, G 0] |
| `ipcalc` | [jodies.de](https://jodies.de/ipcalc) | `open-source-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | ipcalc (homebrew-formula:ipcalc): Calculate various network masks, etc. from a given IP address [R5-D: D 6a/3f/gs69.9, M 5a/4f/gs74, G 0] |
| `iceberg` | [rust.iceberg.apache.org](https://rust.iceberg.apache.org/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | iceberg (crates.io:iceberg): Apache Iceberg Rust implementation [R5-D: D 10a/0f/gs95.5, M 5a/0f/gs100, G 0] |
| `document-features` | [slint.rs](https://slint.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | document-features (crates.io:document-features): Extract documentation for the feature flags from comments in Cargo.toml [R5-D: D 12a/2f/gs91.5, M 4a/1f/gs94, G 0] |
| `gotham` | [gotham.rs](https://gotham.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | gotham (crates.io:gotham): A flexible web framework that promotes stability, safety, security and speed. [R5-D: D 9a/6f/gs93, M 4a/1f/gs94, G 0] |
| `yew` | [yew.rs](https://yew.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | yew (crates.io:yew): A framework for creating reliable and efficient web applications [R5-D: D 20a/1f/gs97.5, M 7a/0f/gs93.7, G 0] |
| `iced-core` | [iced.rs](https://iced.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | iced_core (crates.io:iced_core): The essential ideas of iced [R5-D: D 10a/0f/gs100, M 6a/0f/gs99.4, G 0] |
| `pyo3-build-config` | [pyo3.rs](https://pyo3.rs/v0.30.1) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | pyo3-build-config (crates.io:pyo3-build-config): Build configuration for the PyO3 ecosystem [R5-D: D 15a/0f/gs94.6, M 6a/0f/gs100, G 2] |
| `release-plz` | [release-plz.dev](https://release-plz.dev/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | release-plz (crates.io:release-plz): Update version and changelog based on semantic versioning and conventional commits [R5-D: D 8a/0f/gs100, M 7a/0f/gs100, G 0] |
| `rocket-2` | [rocket.rs](https://rocket.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | rocket (crates.io:rocket): Web framework with a focus on usability, security, extensibility, and speed. [R5-D: D 17a/7f/gs84.5, M 6a/5f/gs82.1, G 0] |
| `sea-orm` | [www.sea-ql.org](https://www.sea-ql.org/SeaORM) | `database-data-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | sea-orm (crates.io:sea-orm): 🐚 An async & dynamic ORM for Rust [R5-D: D 12a/1f/gs94, M 6a/0f/gs99.4, G 0] |
| `actix-web` | [actix.rs](https://actix.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | actix-web (crates.io:actix-web): Actix Web is a powerful, pragmatic, and extremely fast web framework for Rust [R5-D: D 11a/0f/gs100, M 9a/1f/gs93.4, G 0] |
| `mitts` | [mittsbuild.com](https://mittsbuild.com/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | mitts (crates.io:mitts): Rust-first build and package tooling with a shared artifact cache [R5-D: D 8a/0f/gs100, M 7a/0f/gs98.2, G 0] |
| `loco-rs` | [loco.rs](https://loco.rs/) | `rust-tool` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | loco-rs (crates.io:loco-rs): The one-person framework for Rust [R5-D: D 12a/5f/gs86, M 4a/1f/gs94, G 0] |
| `cedar` | [cedarpolicy.com](https://cedarpolicy.com/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Cedar (cncf:Provisioning/Security & Compliance): Cedar is an open source authorization policy language that enables developers to express fine-graine [R5-D: D 18a/4f/gs77.9, M 9a/2f/gs88.2, G 0] |
| `cartography` | [cartography.dev](https://cartography.dev/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Cartography (cncf:Provisioning/Security & Compliance): Cartography is a Python tool that consolidates infrastructure assets and the relationships between t [R5-D: D 10a/1f/gs94, M 8a/1f/gs89.2, G 0] |
| `oscal-compass` | [oscal-compass.dev](https://oscal-compass.dev/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | OSCAL-COMPASS (cncf:Provisioning/Security & Compliance): The OSCAL COMPASS project is set of tools that enable the creation, validation, and governance of do [R5-D: D 1a/0f/gs100, M 3a/0f/gs100, G 0] |
| `xregistry` | [xregistry.io](https://xregistry.io/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | xRegistry (cncf:App Definition and Development/Application Definition & Image Build): The xRegistry project defines an abstract model for managing metadata about resources and provides a [R5-D: D 8a/4f/gs95.31, M 4a/1f/gs97.5, G 0] |
| `voltdb` | [www.voltactivedata.com](https://www.voltactivedata.com/) | `database-data-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | VoltDB (cncf:App Definition and Development/Database): VoltDB is a high-velocity decisioning engine, powering real-time applications that must react in mil [R5-D: D 13a/1f/gs97.5, M 8a/1f/gs94.5, G 0] |
| `spyderbat` | [www.spyderbat.com](https://www.spyderbat.com/) | `cli-devtools` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Spyderbat (cncf:Provisioning/Security & Compliance): Spyderbat provides Linux runtime security, protecting dynamic environments by proactively tracking a [R5-D: D 10a/0f/gs100, M 4a/0f/gs100, G 0] |

<a id="category-status-monitoring"></a>

### 服务状态与可观测性看板 (Status Pages & Monitoring)（28）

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
| `bitfocus-buttons` | [bitfocus.io](https://bitfocus.io/buttons) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Bitfocus Buttons (homebrew-cask:bitfocus-buttons): Unified control and monitoring software [R5-D: D 9a/0f/gs97.9, M 7a/1f/gs83.5, G 0] |
| `mister-plimsoll` | [www.misterplimsoll.app](https://www.misterplimsoll.app/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Mister Plimsoll (homebrew-cask:mister-plimsoll): Storage volume usage monitoring and fullness notifications [R5-D: D 4a/0f/gs100, M 3a/0f/gs100, G 0] |
| `istat-menus` | [bjango.com](https://bjango.com/mac/istatmenus) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | iStats Menus (homebrew-cask:istat-menus): System monitoring app [R5-D: D 4a/5f/gs70, M 4a/1f/gs94, G 0] |
| `testfully` | [docs.testfully.io](https://docs.testfully.io/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Testfully (homebrew-cask:testfully): Platform for API testing and monitoring [R5-D: D 12a/1f/gs94, M 6a/0f/gs97, G 0] |
| `radar` | [getradar.co](https://getradar.co/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Radar (homebrew-cask:radar): Check important metrics from the menubar [R5-D: D 7a/1f/gs91.2, M 5a/1f/gs97.5, G 0] |
| `sacnview` | [sacnview.org](https://sacnview.org/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | sACNView (homebrew-cask:sacnview): Tool for monitoring and sending the Streaming ACN lighting control protocol [R5-D: D 4a/1f/gs94, M 4a/0f/gs100, G 0] |
| `preform` | [formlabs.com](https://formlabs.com/software) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | PreForm (homebrew-cask:preform): 3D printing setup, management, and monitoring [R5-D: D 21a/6f/gs60.6, M 9a/3f/gs75.7, G 0] |
| `drivedx` | [binaryfruit.com](https://binaryfruit.com/drivedx) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | DriveDX (homebrew-cask:drivedx): Drive health diagnostic & monitoring tool [R5-D: D 13a/2f/gs97, M 3a/3f/gs82, G 7] |
| `cortex` | [cortexmetrics.io](https://cortexmetrics.io/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | cortex (homebrew-formula:cortex): Long term storage for Prometheus [R5-D: D 5a/0f/gs100, M 4a/1f/gs97.5, G 0] |
| `thanos` | [thanos.io](https://thanos.io/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | thanos (homebrew-formula:thanos): Highly available Prometheus setup with long term storage capabilities [R5-D: D 15a/1f/gs97.5, M 9a/2f/gs96.25, G 1] |
| `cloudprober` | [cloudprober.org](https://cloudprober.org/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | cloudprober (homebrew-formula:cloudprober): Active monitoring software to detect failures before your customers do [R5-D: D 15a/1f/gs95.4, M 6a/0f/gs89.5, G 0] |
| `log4cxx` | [logging.apache.org](https://logging.apache.org/log4cxx/2.0.0/index.html) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | log4cxx (homebrew-formula:log4cxx): Library of C++ classes for flexible logging [R5-D: D 6a/2f/gs87.4, M 3a/2f/gs88, G 17] |
| `prowler` | [prowler.com](https://prowler.com/) | `monitoring-tool` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | prowler (homebrew-formula:prowler): Tool for cloud security assessments, audits, incident response, and more [R5-D: D 2a/0f/gs100, M 2a/0f/gs100, G 0] |
| `scorecard` | [scorecard.dev](https://scorecard.dev/) | `monitoring-tool` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | scorecard (homebrew-formula:scorecard): Security health metrics for Open Source [R5-D: D 4a/2f/gs97, M 3a/1f/gs94, G 0] |
| `jaeger` | [www.jaegertracing.io](https://www.jaegertracing.io/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Jaeger (cncf:Observability and Analysis/Observability): Jaeger: open source, end-to-end distributed tracing. Monitor and troubleshoot transactions in comple [R5-D: D 10a/1f/gs97.5, M 10a/4f/gs86.5, G 0] |
| `fluentd` | [www.fluentd.org](https://www.fluentd.org/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Fluentd (cncf:Observability and Analysis/Observability): Fluentd is an open source data collector for unified logging layer [R5-D: D 7a/1f/gs97.5, M 2a/0f/gs100, G 0] |
| `openfeature` | [openfeature.dev](https://openfeature.dev/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | OpenFeature (cncf:Observability and Analysis/Feature Flagging): Standardizing Feature Flagging for Everyone [R5-D: D 10a/0f/gs100, M 3a/0f/gs100, G 0] |
| `opencost` | [opencost.io](https://opencost.io/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | OpenCost (cncf:Observability and Analysis/Continuous Optimization): OpenCost provides visibility into current and historical Kubernetes spend and resource allocation. [R5-D: D 9a/5f/gs76.4, M 3a/0f/gs100, G 0] |
| `chaos-mesh` | [chaos-mesh.org](https://chaos-mesh.org/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Chaos Mesh (cncf:Observability and Analysis/Chaos Engineering): A Chaos Engineering Platform for Kubernetes [R5-D: D 13a/3f/gs91, M 10a/3f/gs84.8, G 0] |
| `trickster-2` | [trickstercache.org](https://trickstercache.org/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Trickster (cncf:Observability and Analysis/Observability): Open Source HTTP Reverse Proxy Cache and Time Series Dashboard Accelerator [R5-D: D 3a/0f/gs100, M 2a/0f/gs100, G 0] |
| `kepler` | [sustainable-computing.io](https://sustainable-computing.io/) | `cloud-observability` | `en` | `tier1-structured` | `active` | `hunter-r5-d-apps-cloud` | Kepler (cncf:Observability and Analysis/Observability): Kepler (Kubernetes-based Efficient Power Level Exporter) is a Prometheus exporter that measures ener [R5-D: D 1a/0f/gs100, M 9a/1f/gs95.4, G 0] |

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

### SaaS 官网与定价页 (SaaS Landings & Pricing Pages)（49）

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
| `dashcam-viewer` | [dashcamviewer.com](https://dashcamviewer.com/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Dashcam Viewer (homebrew-cask:dashcam-viewer): View videos, GPS data, and G-force data recorded by dashcams and action cams [R5-D: D 7a/0f/gs100, M 6a/0f/gs99.4, G 0] |
| `cursorsense` | [plentycom.jp](https://plentycom.jp/en/cursorsense) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | CursorSense (homebrew-cask:cursorsense): Adjusts cursor acceleration and sensitivity [R5-D: D 4a/1f/gs94, M 4a/2f/gs88, G 0] |
| `codekit` | [codekitapp.com](https://codekitapp.com/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | CodeKit (homebrew-cask:codekit): App for building websites [R5-D: D 8a/0f/gs98.8, M 9a/6f/gs61.1, G 0] |
| `pile` | [udara.io](https://udara.io/pile) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Pile (homebrew-cask:pile): Digital journaling app [R5-D: D 9a/4f/gs88, M 9a/3f/gs91, G 0] |
| `betterdisplay` | [betterdisplay.pro](https://betterdisplay.pro/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | BetterDisplay (homebrew-cask:betterdisplay): Display management tool [R5-D: D 9a/1f/gs97.5, M 5a/0f/gs100, G 0] |
| `layout-department` | [layoutdepartment.com](https://layoutdepartment.com/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Layout Department (homebrew-cask:layout-department): Imposition software for laying out books, zines and booklets from PDFs [R5-D: D 6a/0f/gs99.4, M 2a/0f/gs100, G 0] |
| `pairpods` | [pairpods.app](https://pairpods.app/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | PairPods (homebrew-cask:pairpods): Share audio between two Bluetooth devices [R5-D: D 3a/1f/gs97.5, M 3a/1f/gs94, G 0] |
| `fxfactory` | [fxfactory.com](https://fxfactory.com/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | FxFactory (homebrew-cask:fxfactory): Browse, install and purchase effects and plugins from a huge catalogue [R5-D: D 4a/0f/gs100, M 1a/0f/gs100, G 0] |
| `opal-app` | [opalapp.com](https://opalapp.com/) | `desktop-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Opal (homebrew-cask:opal-app): Screen time app [R5-D: D 7a/1f/gs97.5, M 2a/0f/gs100, G 0] |
| `khal` | [lostpackets.de](https://lostpackets.de/khal) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | khal (homebrew-formula:khal): CLI calendar application [R5-D: D 9a/2f/gs96.25, M 3a/1f/gs94, G 0] |
| `telegram-downloader` | [docs.iyear.me](https://docs.iyear.me/tdl) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | telegram-downloader (homebrew-formula:telegram-downloader): Telegram Messenger downloader/tools written in Golang [R5-D: D 10a/0f/gs100, M 2a/0f/gs100, G 0] |
| `alexjs` | [alexjs.com](https://alexjs.com/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | alexjs (homebrew-formula:alexjs): Catch insensitive, inconsiderate writing [R5-D: D 0a/0f/gs0, M 0a/1f/gs0, G 0] |
| `claws-mail` | [www.claws-mail.org](https://www.claws-mail.org/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | claws-mail (homebrew-formula:claws-mail): User-friendly, lightweight, and fast email client [R5-D: D 1a/1f/gs94, M 1a/1f/gs94, G 0] |
| `links` | [links.twibright.com](https://links.twibright.com/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | links (homebrew-formula:links): Lynx-like WWW browser that supports tables, menus, etc. [R5-D: D 2a/2f/gs88, M 2a/3f/gs82, G 0] |
| `bulletty` | [bulletty.croci.dev](https://bulletty.croci.dev/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | bulletty (homebrew-formula:bulletty): Pretty feed reader (ATOM/RSS) that stores articles in Markdown files [R5-D: D 1a/0f/gs100, M 2a/0f/gs100, G 0] |
| `tokio` | [tokio.rs](https://tokio.rs/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | tokio (crates.io:tokio): An event-driven, non-blocking I/O platform for writing asynchronous I/O backed applications. [R5-D: D 9a/0f/gs100, M 6a/0f/gs94.6, G 0] |
| `augment-code-member` | [www.augmentcode.com](https://www.augmentcode.com/) | `productivity-app` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | Augment Code (member) (cncf:CNCF Members/Silver): Augment Code is an AI-powered platform for software development that provides services for chat, cod [R5-D: D 10a/0f/gs100, M 9a/2f/gs91.5, G 0] |
| `pyodide` | [pyodide.org](https://pyodide.org/en/stable) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Pyodide (cncf:Wasm/Languages): Pyodide is a Python distribution for the browser and Node.js base WebAssembly [R5-D: D 14a/0f/gs98.2, M 9a/1f/gs97.5, G 0] |
| `instruqt-member` | [instruqt.com](https://instruqt.com/) | `productivity-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Instruqt (member) (cncf:CNCF Members/Silver): Instruqt is a platform that delivers browser-based, hands-on labs and demos that let users try real  [R5-D: D 11a/5f/gs80.5, M 4a/1f/gs97.5, G 0] |

<a id="category-auth-forms"></a>

### 登录认证、表单与配置器 (Auth, Contact, Configurators & Checkout Forms)（17）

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
| `privy-io-react-auth` | [docs.privy.io](https://docs.privy.io/) | `auth-security` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: @privy-io/react-auth@3.54.0 (React client for the Privy Auth API) [R5: D 24a/3f/0g (89.5), M 12a/4f/0g (83.5)] |
| `snowplow-browser-plugin-form-tracking` | [docs.snowplow.io](https://docs.snowplow.io/docs/sources/web-trackers/) | `form-library` | `en` | `tier2-wild` | `active` | `hunter-r5-a-npm-mass` | npm: @snowplow/browser-plugin-form-tracking@4.12.0 (Form tracking for Snowplow) [R5: D 3a/0f/0g (100), M 3a/0f/0g (100)] |

<a id="category-calculators-tools"></a>

### 交互式计算器与实用工具 (Interactive Calculators & Utility Tools)（34）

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
| `ajv` | [ajv.js.org](https://ajv.js.org/) | `validation` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: ajv@8.20.0 (Another JSON Schema Validator) [R5: D 14a/1f/0g (94), M 8a/1f/0g (94)] |
| `ultracite` | [www.ultracite.ai](https://www.ultracite.ai/) | `toolchain-linter` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: ultracite@8.4.1 (The linter and formatter for agentic development.) [R5: D 16a/0f/0g (98.8), M 12a/3f/0g (77.4)] |
| `html-validate` | [html-validate.org](https://html-validate.org/) | `toolchain-linter` | `en` | `tier1-structured` | `active` | `hunter-r5-a-npm-mass` | npm: html-validate@11.30.0 (Offline HTML5 validator and linter) [R5: D 15a/7f/0g (95.5), M 6a/1f/0g (94.5)] |
| `shifty` | [shifty.natethompson.io](https://shifty.natethompson.io/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Shifty (homebrew-cask:shifty): Menu bar app that provides more control over Night Shift [R5-D: D 2a/0f/gs100, M 2a/0f/gs100, G 0] |
| `accessmenubarapps` | [www.ortisoft.de](https://www.ortisoft.de/accessmenubarapps) | `desktop-utility` | `de` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | AccessMenuBarApps (homebrew-cask:accessmenubarapps): Instant access for menubar apps [R5-D: D 4a/0f/gs100, M 4a/0f/gs100, G 0] |
| `menubar-stats` | [seense.com](https://seense.com/menubarstats) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | MenuBar Stats (homebrew-cask:menubar-stats): System monitor with temperature & fans plugins [R5-D: D 10a/2f/gs95, M 8a/4f/gs85.5, G 0] |
| `manico` | [manico.im](https://manico.im/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Manico (homebrew-cask:manico): App launcher and switcher [R5-D: D 8a/5f/gs82, M 2a/1f/gs94, G 0] |
| `sakura` | [www.natfrp.com](https://www.natfrp.com/tunnel/download) | `desktop-utility` | `zh` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | SakuraLauncher (homebrew-cask:sakura): Launcher of SakuraFrp [R5-D: D 6a/0f/gs89.5, M 6a/1f/gs83.5, G 0] |
| `kunkun` | [kunkun.sh](https://kunkun.sh/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Kunkun (homebrew-cask:kunkun): App launcher [R5-D: D 13a/1f/gs97.5, M 9a/1f/gs95.4, G 0] |
| `codeexpander` | [codeexpander.com](https://codeexpander.com/en) | `desktop-utility` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | CodeExpander (homebrew-cask:codeexpander): Text expansion, screenshot & annotation, and clipboard management tool [R5-D: D 19a/1f/gs97.5, M 16a/0f/gs100, G 0] |
| `nperf` | [www.nperf.com](https://www.nperf.com/en) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | nPerf (homebrew-cask:nperf): Internet speed test utility [R5-D: D 6a/0f/gs97, M 6a/0f/gs97, G 0] |
| `sevenzip` | [7-zip.org](https://7-zip.org/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | sevenzip (homebrew-formula:sevenzip): 7-Zip is a file archiver with a high compression ratio [R5-D: D 8a/2f/gs88, M 8a/2f/gs88, G 10] |
| `gammu` | [wammu.eu](https://wammu.eu/gammu) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | gammu (homebrew-formula:gammu): Command-line utility to control a phone [R5-D: D 48a/25f/gs34.34, M 11a/19f/gs22, G 0] |
| `colordiff` | [www.colordiff.org](https://www.colordiff.org/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | colordiff (homebrew-formula:colordiff): Color-highlighted diff(1) output [R5-D: D 5a/0f/gs100, M 3a/1f/gs94, G 0] |
| `linkerd` | [linkerd.io](https://linkerd.io/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | linkerd (homebrew-formula:linkerd): Command-line utility to interact with linkerd [R5-D: D 11a/2f/gs97, M 1a/0f/gs100, G 0] |
| `xmake` | [xmake.io](https://xmake.io/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | xmake (homebrew-formula:xmake): Cross-platform build utility based on Lua [R5-D: D 23a/4f/gs85, M 18a/4f/gs81.5, G 0] |
| `assh` | [v1.manfred.life](https://v1.manfred.life/assh) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | assh (homebrew-formula:assh): Advanced SSH config - Regex, aliases, gateways, includes and dynamic hosts [R5-D: D 4a/0f/gs100, M 4a/1f/gs94, G 0] |
| `subtle` | [dalek.rs](https://dalek.rs/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | subtle (crates.io:subtle): Pure-Rust traits and utilities for constant-time cryptographic implementations. [R5-D: D 4a/2f/gs89.1, M 3a/2f/gs88, G 0] |
| `tauri-utils` | [tauri.app](https://tauri.app/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | tauri-utils (crates.io:tauri-utils): Utilities for Tauri [R5-D: D 16a/0f/gs100, M 7a/1f/gs92.2, G 1] |
| `userver` | [userver.tech](https://userver.tech/) | `desktop-utility` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | userver (cncf:App Definition and Development/Streaming & Messaging): userver is a modern open source asynchronous framework with a rich set of abstractions and drivers f [R5-D: D 3a/0f/gs100, M 5a/0f/gs100, G 0] |

<a id="category-enterprise-tech"></a>

### 科技大厂与企业官网 (Tech Giants & Enterprise Portals)（52）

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
| `veracrypt-fuse-t` | [veracrypt.io](https://veracrypt.io) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | VeraCrypt Fuse-T (homebrew-cask:veracrypt-fuse-t): Disk encryption software focusing on security based on TrueCrypt [R5-D: D 8a/6f/gs86, M 1a/1f/gs94, G 1] |
| `ulaa` | [www.ulaa.com](https://www.ulaa.com/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Ulaa Browser (homebrew-cask:ulaa): Privacy-centric browser with advanced tracking protection [R5-D: D 6a/2f/gs96.4, M 3a/3f/gs82.3, G 0] |
| `1password` | [1password.com](https://1password.com/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | 1Password (homebrew-cask:1password): Password manager that keeps all passwords secure behind one password [R5-D: D 10a/0f/gs100, M 2a/0f/gs100, G 0] |
| `baidunetdisk` | [pan.baidu.com](https://pan.baidu.com/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Baidu NetDisk (homebrew-cask:baidunetdisk): Cloud storage service [R5-D: D 9a/4f/gs85, M 2a/2f/gs88, G 0] |
| `actual` | [actualbudget.org](https://actualbudget.org/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Actual (homebrew-cask:actual): Privacy-focused app for managing your finances [R5-D: D 14a/0f/gs100, M 5a/0f/gs100, G 0] |
| `charles` | [www.charlesproxy.com](https://www.charlesproxy.com/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Charles (homebrew-cask:charles): Web debugging Proxy application [R5-D: D 9a/5f/gs95.5, M 3a/1f/gs94, G 0] |
| `tuxera-ntfs` | [ntfsformac.tuxera.com](https://ntfsformac.tuxera.com/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Tuxera NTFS (homebrew-cask:tuxera-ntfs): File system and storage management software [R5-D: D 15a/8f/gs61.3, M 12a/2f/gs89.1, G 0] |
| `lastpass` | [www.lastpass.com](https://www.lastpass.com/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | LastPass (homebrew-cask:lastpass): Password manager [R5-D: D 13a/0f/gs100, M 7a/0f/gs100, G 0] |
| `odrive` | [www.odrive.com](https://www.odrive.com/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | odrive (homebrew-cask:odrive): Tool to make any cloud storage unified, synchronised, shareable, and encrypted [R5-D: D 10a/1f/gs94, M 6a/1f/gs93.4, G 0] |
| `open-code-review` | [open-codereview.ai](https://open-codereview.ai/) | `ai-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | open-code-review (homebrew-formula:open-code-review): AI-powered code review tool with deterministic pipelines and an LLM agent [R5-D: D 13a/2f/gs97, M 9a/1f/gs97.5, G 0] |
| `depot` | [depot.dev](https://depot.dev/) | `cloud-infra` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | depot (homebrew-formula:depot): Build your Docker images in the cloud [R5-D: D 9a/0f/gs99.4, M 7a/1f/gs92.2, G 2] |
| `cdk8s` | [cdk8s.io](https://cdk8s.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | cdk8s (homebrew-formula:cdk8s): Define k8s native apps and abstractions using object-oriented programming [R5-D: D 4a/0f/gs100, M 2a/0f/gs100, G 0] |
| `pcl` | [pointclouds.org](https://pointclouds.org/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | pcl (homebrew-formula:pcl): Library for 2D/3D image and point cloud processing [R5-D: D 9a/0f/gs99.4, M 3a/7f/gs61.5, G 0] |
| `gravitino` | [gravitino.apache.org](https://gravitino.apache.org/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | gravitino (homebrew-formula:gravitino): High-performance, geo-distributed, and federated metadata lake [R5-D: D 7a/0f/gs100, M 3a/0f/gs100, G 0] |
| `trafficserver` | [trafficserver.apache.org](https://trafficserver.apache.org/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | trafficserver (homebrew-formula:trafficserver): HTTP/1.1 and HTTP/2 compliant caching proxy server [R5-D: D 13a/0f/gs100, M 3a/0f/gs100, G 0] |
| `rustls` | [rustls.dev](https://rustls.dev/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | rustls (crates.io:rustls): Rustls is a modern TLS library written in Rust. [R5-D: D 3a/0f/gs100, M 2a/0f/gs100, G 0] |
| `dragonfly` | [d7y.io](https://d7y.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Dragonfly (cncf:Provisioning/Container Registry): Delivers efficient, stable, and secure data distribution and acceleration powered by P2P technology, [R5-D: D 11a/0f/gs99.1, M 7a/1f/gs87.7, G 0] |
| `spiffe` | [spiffe.io](https://spiffe.io/) | `security-networking` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | SPIFFE (cncf:Provisioning/Key Management): A universal identity control plane for distributed systems [R5-D: D 12a/5f/gs86.25, M 7a/0f/gs98.2, G 0] |
| `kubeedge` | [kubeedge.io](https://kubeedge.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | KubeEdge (cncf:Provisioning/Automation & Configuration): A Kubernetes Native Edge Computing Framework [R5-D: D 8a/0f/gs100, M 4a/0f/gs100, G 0] |
| `keda` | [keda.sh](https://keda.sh/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | KEDA (cncf:Orchestration & Management/Scheduling & Orchestration): KEDA is a Kubernetes-based Event Driven Autoscaling component. It provides event driven scale for an [R5-D: D 11a/2f/gs91, M 8a/2f/gs91, G 0] |
| `kubernetes` | [kubernetes.io](https://kubernetes.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Kubernetes (cncf:Orchestration & Management/Scheduling & Orchestration): Kubernetes is an open-source system for automating deployment, scaling, and management of containeri [R5-D: D 12a/1f/gs97.5, M 4a/2f/gs91.5, G 0] |
| `cri-o` | [cri-o.io](https://cri-o.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | CRI-O (cncf:Runtime/Container Runtime): Open Container Initiative-based implementation of Kubernetes Container Runtime Interface [R5-D: D 5a/0f/gs100, M 5a/0f/gs100, G 0] |
| `dapr` | [dapr.io](https://dapr.io/) | `cloud-infra` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Dapr (cncf:App Definition and Development/Application Definition & Image Build): Dapr is a portable runtime for building distributed applications across cloud and edge, combining ev [R5-D: D 13a/2f/gs90.3, M 8a/1f/gs89.2, G 0] |

<a id="category-retail-commerce"></a>

### 消费零售与品牌电商 (Retail, Catalogs & Consumer Brands)（40）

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
| `pimosa` | [pimosa.app](https://pimosa.app/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Pimosa (homebrew-cask:pimosa): Photo, video, music and PDF editing tools [R5-D: D 22a/4f/gs83, M 11a/2f/gs88, G 0] |
| `tunarr` | [tunarr.com](https://tunarr.com/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | tunarr (homebrew-cask:tunarr): Create your own live TV channels from media on Plex, Jellyfin, Emby [R5-D: D 1a/0f/gs100, M 8a/0f/gs98.8, G 0] |
| `astrofox` | [astrofox.io](https://astrofox.io/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Astrofox (homebrew-cask:astrofox): Motion graphics program for music visualisations [R5-D: D 5a/0f/gs100, M 2a/1f/gs94, G 0] |
| `roonbridge` | [roon.app](https://roon.app/en) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Roon Bridge (homebrew-cask:roonbridge): Music player network extender [R5-D: D 2a/0f/gs100, M 3a/0f/gs100, G 0] |
| `music-presence` | [musicpresence.app](https://musicpresence.app/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Music Presence (homebrew-cask:music-presence): Discord music status that works with any media player [R5-D: D 16a/2f/gs91.5, M 4a/1f/gs97.5, G 0] |
| `swinsian` | [swinsian.com](https://swinsian.com/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Swinsian (homebrew-cask:swinsian): Music player [R5-D: D 6a/0f/gs100, M 5a/1f/gs94, G 0] |
| `tauon` | [tauonmusicbox.rocks](https://tauonmusicbox.rocks/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Tauon (homebrew-cask:tauon): Music player [R5-D: D 12a/0f/gs100, M 6a/0f/gs100, G 0] |
| `transcribe` | [www.seventhstring.com](https://www.seventhstring.com/xscribe/overview.html) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Transcribe! (homebrew-cask:transcribe): Transcribes recorded music [R5-D: D 15a/2f/gs93.5, M 10a/2f/gs88, G 2] |
| `meta` | [www.nightbirdsevolve.com](https://www.nightbirdsevolve.com/meta) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Meta (homebrew-cask:meta): Tag editor for digital music [R5-D: D 5a/0f/gs100, M 4a/0f/gs100, G 0] |
| `x3270` | [x3270.bgp.nu](https://x3270.bgp.nu/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | x3270 (homebrew-formula:x3270): IBM 3270 terminal emulator for the X Window System and Windows [R5-D: D 3a/5f/gs70, M 2a/3f/gs82, G 0] |
| `vapoursynth` | [www.vapoursynth.com](https://www.vapoursynth.com/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | vapoursynth (homebrew-formula:vapoursynth): Video processing framework with simplicity in mind [R5-D: D 6a/0f/gs100, M 4a/0f/gs100, G 6] |
| `mpg123` | [www.mpg123.de](https://www.mpg123.de/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | mpg123 (homebrew-formula:mpg123): MP3 player for Linux and UNIX [R5-D: D 2a/0f/gs100, M 2a/0f/gs100, G 0] |
| `xvid` | [labs.xvid.com](https://labs.xvid.com/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | xvid (homebrew-formula:xvid): High-performance, high-quality MPEG-4 video library [R5-D: D 10a/2f/gs87.4, M 4a/1f/gs94, G 0] |
| `widelands` | [www.widelands.org](https://www.widelands.org/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | widelands (homebrew-formula:widelands): Free real-time strategy game like Settlers II [R5-D: D 1a/0f/gs100, M 1a/0f/gs100, G 0] |
| `ffmpeg` | [ffmpeg.org](https://ffmpeg.org/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | ffmpeg (homebrew-formula:ffmpeg): Play, record, convert, and stream select audio and video codecs [R5-D: D 9a/0f/gs89.5, M 7a/0f/gs89.5, G 18] |
| `bevy` | [bevy.org](https://bevy.org/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | bevy (crates.io:bevy): A refreshingly simple data-driven game engine and app framework [R5-D: D 11a/1f/gs91.6, M 4a/2f/gs93.5, G 0] |
| `gmx-supporter` | [www.gmx.net](https://www.gmx.net/) | `consumer-media-app` | `de` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | GMX (supporter) (cncf:CNCF Members/End User Supporter and Contributor): 1&1 Mail & Media Development and Technology GmbH operates & develops infrastructure for internationa [R5-D: D 0a/0f/gs0, M 0a/0f/gs0, G 0] |
| `prodigy-education-member` | [www.prodigygame.com](https://www.prodigygame.com/main-en) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Prodigy Education (member) (cncf:CNCF Members/Silver): Prodigy Education is a leader in game-based learning [R5-D: D 15a/4f/gs83.5, M 6a/0f/gs99.4, G 0] |
| `ziax-member` | [ziax.com](https://ziax.com/) | `consumer-media-app` | `en` | `tier3-stress` | `active` | `hunter-r5-d-apps-cloud` | Ziax (member) (cncf:CNCF Members/Silver): Ziax is a game and events studio. [R5-D: D 7a/0f/gs100, M 2a/0f/gs100, G 0] |
| `valve-software-member` | [www.valvesoftware.com](https://www.valvesoftware.com/en) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Valve Software (member) (cncf:CNCF Members/Silver): Valve is an American entertainment software and tech company developing video games and other relate [R5-D: D 3a/0f/gs100, M 3a/0f/gs100, G 0] |
| `king-supporter` | [www.king.com](https://www.king.com/) | `consumer-media-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | King (supporter) (cncf:CNCF Members/End User Supporter and Contributor): King.com is an interactive entertainment company that provides online games for global portals, webs [R5-D: D 5a/0f/gs100, M 0a/0f/gs0, G 0] |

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

### 金融支付与航旅物流 (Finance, Logistics & Travel)（39）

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
| `gloom` | [gloom.sh](https://gloom.sh/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Gloom (homebrew-cask:gloom): Finance terminal [R5-D: D 11a/0f/gs100, M 11a/0f/gs96.4, G 0] |
| `moneymanager` | [realbyteapps.com](https://realbyteapps.com/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | MoneyManager (homebrew-cask:moneymanager): Finance manager [R5-D: D 7a/6f/gs86, M 6a/3f/gs86.9, G 0] |
| `billy` | [usebilly.app](https://usebilly.app/en) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Billy (homebrew-cask:billy): Invoice manager [R5-D: D 13a/9f/gs87.63, M 8a/0f/gs100, G 0] |
| `electrumsv` | [electrumsv.io](https://electrumsv.io/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | ElectrumSV (homebrew-cask:electrumsv): Desktop wallet for Bitcoin SV [R5-D: D 17a/7f/gs75.05, M 8a/0f/gs97, G 0] |
| `banking-4` | [banking4.de](https://banking4.de/index.html) | `finance-app` | `de` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Banking 4 (homebrew-cask:banking-4): German accounting software [R5-D: D 6a/0f/gs97, M 4a/0f/gs100, G 0] |
| `kyokan-bob` | [bobwallet.org](https://bobwallet.org/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Bob Wallet (homebrew-cask:kyokan-bob): Handshake wallet GUI for managing transactions, name auctions, and DNS records [R5-D: D 9a/0f/gs100, M 7a/0f/gs100, G 0] |
| `hledger` | [hledger.org](https://hledger.org/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | hledger (homebrew-formula:hledger): Easy plain text accounting with command-line, terminal and web UIs [R5-D: D 5a/0f/gs100, M 5a/0f/gs100, G 0] |
| `ignite` | [docs.ignite.com](https://docs.ignite.com/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | ignite (homebrew-formula:ignite): Build, launch, and maintain any crypto application with Ignite CLI [R5-D: D 11a/0f/gs100, M 9a/0f/gs100, G 0] |
| `lseg-member` | [www.lseg.com](https://www.lseg.com/en) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | LSEG (member) (cncf:CNCF Members/Silver): London Stock Exchange Group is a financial markets infrastructure that provides and delivers financi [R5-D: D 14a/0f/gs95.8, M 10a/1f/gs94, G 0] |
| `goldman-sachs-member` | [www.goldmansachs.com](https://www.goldmansachs.com/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Goldman Sachs (member) (cncf:CNCF Members/Silver): Goldman Sachs is a multinational financial services firm providing securities, investment banking, a [R5-D: D 17a/0f/gs100, M 5a/0f/gs100, G 0] |
| `gim-uemoa-member` | [www.gim-uemoa.org](https://www.gim-uemoa.org/) | `finance-app` | `fr` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | GIM UEMOA (member) (cncf:CNCF Members/Silver): GIM-UEMOA is an interbank banking group. [R5-D: D 11a/0f/gs100, M 6a/1f/gs87.4, G 0] |
| `capital-one-member` | [www.capitalone.com](https://www.capitalone.com/tech) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | Capital One (member) (cncf:CNCF Members/Gold): Capital One is a financial services company that provides banking, credit card, auto loan, savings,  [R5-D: D 11a/1f/gs97.5, M 0a/0f/gs0, G 0] |
| `enechain-contributor` | [enechain.co.jp](https://enechain.co.jp/en) | `finance-app` | `ja` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | enechain (contributor) (cncf:CNCF Members/End User Supporter and Contributor): enechain runs Japan’s wholesale energy marketplace, with integrated tools for trading, clearing, dat [R5-D: D 0a/0f/gs0, M 0a/0f/gs0, G 0] |
| `jpmorgan-chase-member` | [www.jpmorganchase.com](https://www.jpmorganchase.com/) | `finance-app` | `en` | `tier2-wild` | `active` | `hunter-r5-d-apps-cloud` | JPMorgan Chase (member) (cncf:CNCF Members/Silver): JPMorganChase is a financial services company providing banking, investment, financial management, a [R5-D: D 6a/0f/gs99.4, M 5a/0f/gs100, G 0] |

<a id="category-university"></a>

### 国内外高校门户 (Universities)（357）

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
| `edu-ccom` | [www.ccom.edu.cn](https://www.ccom.edu.cn/) | `arts-media` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中央音乐学院 (CN arts-media) [R5: D 8a/0f/s=100, M 4a/0f/s=100] |
| `edu-shcmusic` | [www.shcmusic.edu.cn](https://www.shcmusic.edu.cn/) | `arts-media` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Shanghai Conservatory of Music (CN arts-media) [R5: D 16a/2f/s=91.5, M 5a/4f/s=94] |
| `edu-cuc` | [www.cuc.edu.cn](https://www.cuc.edu.cn/) | `arts-media` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 中国传媒大学 (CN arts-media) [R5: D 10a/2f/s=91.5, M 0a/0f/s=0] |
| `edu-chd` | [www.chd.edu.cn](https://www.chd.edu.cn/) | `arts-media` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 长安大学 (CN arts-media) [R5: D 13a/6f/s=82, M 6a/2f/s=88] |
| `edu-gzarts` | [www.gzarts.edu.cn](https://www.gzarts.edu.cn/) | `arts-media` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 广州美术学院官网 (CN arts-media) [R5: D 0a/0f/s=0, M 0a/0f/s=0] |
| `edu-cufe` | [www.cufe.edu.cn](https://www.cufe.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中央财经大学 (CN finance-law-lang) [R5: D 13a/3f/s=85.5, M 6a/2f/s=91.5] |
| `edu-sufe` | [www.sufe.edu.cn](https://www.sufe.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 上海财经大学 (CN finance-law-lang) [R5: D 9a/8f/s=92.5, M 1a/0f/s=100] |
| `edu-uibe` | [www.uibe.edu.cn](https://www.uibe.edu.cn/) | `finance-law-lang` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 对外经济贸易大学 (CN finance-law-lang) [R5: D 17a/3f/s=92.5, M 0a/1f/s=0] |
| `edu-swufe` | [www.swufe.edu.cn](https://www.swufe.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 西南财经大学 (CN finance-law-lang) [R5: D 17a/8f/s=93, M 10a/0f/s=100] |
| `edu-zuel` | [www.zuel.edu.cn](https://www.zuel.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中南财经政法大学 (CN finance-law-lang) [R5: D 3a/0f/s=100, M 2a/0f/s=100] |
| `edu-ecupl` | [www.ecupl.edu.cn](https://www.ecupl.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华东政法大学 (CN finance-law-lang) [R5: D 14a/3f/s=85.5, M 2a/1f/s=94] |
| `edu-swupl` | [www.swupl.edu.cn](https://www.swupl.edu.cn/) | `finance-law-lang` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 西南政法大学 (CN finance-law-lang) [R5: D 0a/2f/s=0, M 0a/2f/s=0] |
| `edu-bfsu` | [www.bfsu.edu.cn](https://www.bfsu.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京外国语大学 (CN finance-law-lang) [R5: D 19a/0f/s=100, M 26a/6f/s=64] |
| `edu-sisu` | [www.sisu.edu.cn](https://www.sisu.edu.cn/) | `finance-law-lang` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 四川外国语大学校园网 (CN finance-law-lang) [R5: D 12a/11f/s=79, M 0a/0f/s=0] |
| `edu-blcu` | [www.blcu.edu.cn](https://www.blcu.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京语言大学 (CN finance-law-lang) [R5: D 15a/7f/s=82, M 1a/1f/s=97.5] |
| `edu-aufe` | [www.aufe.edu.cn](https://www.aufe.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Anhui University of Finance and Economics (CN finance-law-lang) [R5: D 10a/1f/s=94, M 2a/0f/s=100] |
| `edu-cfau` | [www.cfau.edu.cn](https://www.cfau.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 外交学院 (CN finance-law-lang) [R5: D 16a/1f/s=97.5, M 9a/4f/s=84.25] |
| `edu-cisisu` | [www.cdisu.edu.cn](https://www.cdisu.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 首页 - 成都外国语学院 (CN finance-law-lang) [R5: D 25a/6f/s=78, M 7a/1f/s=94] |
| `edu-ctbu` | [www.ctbu.edu.cn](https://www.ctbu.edu.cn/) | `finance-law-lang` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 重庆工商大学 (CN finance-law-lang) [R5: D 10a/7f/s=72, M 0a/2f/s=0] |
| `edu-cueb` | [www.cueb.edu.cn](https://www.cueb.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 首都经济贸易大学 (CN finance-law-lang) [R5: D 17a/6f/s=82, M 1a/0f/s=100] |
| `edu-dlufl` | [www.dlufl.edu.cn](https://www.dlufl.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 大连外国语大学 \| Dalian University of Foreign Languages (CN finance-law-lang) [R5: D 15a/4f/s=85, M 15a/10f/s=60] |
| `edu-dufe` | [www.dufe.edu.cn](https://www.dufe.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 东北财经大学 (CN finance-law-lang) [R5: D 21a/0f/s=100, M 2a/0f/s=100] |
| `edu-gdufs` | [www.gdufs.edu.cn](https://www.gdufs.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广东外语外贸大学 (CN finance-law-lang) [R5: D 16a/0f/s=100, M 1a/0f/s=100] |
| `edu-bisu` | [www.bisu.edu.cn](https://www.bisu.edu.cn/) | `finance-law-lang` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京第二外国语学院 (CN finance-law-lang) [R5: D 6a/8f/s=77.5, M 3a/5f/s=75.5] |
| `edu-shutcm` | [www.shutcm.edu.cn](https://www.shutcm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 上海中医药大学 (CN medical) [R5: D 11a/0f/s=100, M 3a/0f/s=100] |
| `edu-cpu` | [www.cpu.edu.cn](https://www.cpu.edu.cn/) | `medical` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 中国药科大学 (CN medical) [R5: D 20a/20f/s=82, M 11a/0f/s=100] |
| `edu-ccmu` | [www.ccmu.edu.cn](https://www.ccmu.edu.cn/) | `medical` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 首都医科大学 (CN medical) [R5: D 16a/0f/s=100, M 0a/0f/s=0] |
| `edu-smu` | [www.smu.edu.cn](https://www.smu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南方医科大学 (CN medical) [R5: D 18a/1f/s=97.5, M 10a/1f/s=97.5] |
| `edu-njmu` | [www.njmu.edu.cn](https://www.njmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京医科大学 (CN medical) [R5: D 19a/1f/s=94, M 2a/0f/s=100] |
| `edu-tmu` | [www.tmu.edu.cn](https://www.tmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 天津医科大学-Tianjin Medical University (CN medical) [R5: D 16a/1f/s=94, M 6a/2f/s=88] |
| `edu-hrbmu` | [www.hrbmu.edu.cn](https://www.hrbmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 哈尔滨医科大学 (CN medical) [R5: D 21a/1f/s=94, M 6a/0f/s=100] |
| `edu-njucm` | [www.njucm.edu.cn](https://www.njucm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京中医药大学 (CN medical) [R5: D 13a/0f/s=100, M 4a/0f/s=100] |
| `edu-gzhmu` | [www.gzhmu.edu.cn](https://www.gzhmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广州医科大学 (CN medical) [R5: D 12a/0f/s=100, M 13a/0f/s=100] |
| `edu-gzucm` | [www.gzucm.edu.cn](https://www.gzucm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Guangzhou University of Chinese Medicine (CN medical) [R5: D 17a/0f/s=100, M 6a/2f/s=88] |
| `edu-tjutcm` | [www.tjutcm.edu.cn](https://www.tjutcm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 天津中医药大学官网 (CN medical) [R5: D 13a/9f/s=82, M 4a/1f/s=94] |
| `edu-ahmu` | [www.ahmu.edu.cn](https://www.ahmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 安徽医科大学 (CN medical) [R5: D 1a/1f/s=94, M 2a/1f/s=94] |
| `edu-ahtcm` | [www.ahtcm.edu.cn](https://www.ahtcm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 安徽中医药大学 (CN medical) [R5: D 19a/2f/s=97, M 1a/1f/s=94] |
| `edu-bjmu` | [www.bjmu.edu.cn](https://www.bjmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京大学医学部 (CN medical) [R5: D 16a/3f/s=84.7, M 4a/4f/s=70.8] |
| `edu-fjmu` | [www.fjmu.edu.cn](https://www.fjmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 福建医科大学 (CN medical) [R5: D 9a/2f/s=95, M 4a/2f/s=91.5] |
| `edu-fjtcm` | [www.fjtcm.edu.cn](https://www.fjtcm.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 福建中医药大学 (CN medical) [R5: D 5a/1f/s=94, M 5a/3f/s=80] |
| `edu-fmmu` | [www.fmmu.edu.cn](https://www.fmmu.edu.cn/) | `medical` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 欢迎访问空军军医大学（第四军医大学） (CN medical) [R5: D 13a/9f/s=85.5, M 8a/6f/s=83.5] |
| `edu-gxmu` | [www.gxmu.edu.cn](https://www.gxmu.edu.cn/) | `medical` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 广西医科大学（Guangxi Medical University） (CN medical) [R5: D 3a/2f/s=91.5, M 0a/0f/s=0] |
| `edu-gxtcmu` | [www.gxtcmu.edu.cn](https://www.gxtcmu.edu.cn/) | `medical` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广西中医药大学 (CN medical) [R5: D 17a/4f/s=85, M 4a/0f/s=100] |
| `edu-ouc` | [www.ouc.edu.cn](https://www.ouc.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国海洋大学 (CN agriculture-ocean) [R5: D 13a/1f/s=97.5, M 4a/1f/s=94] |
| `edu-nwsuaf` | [www.nwsuaf.edu.cn](https://www.nwsuaf.edu.cn/) | `agriculture-ocean` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 西北农林科技大学 (CN agriculture-ocean) [R5: D 15a/0f/s=100, M 0a/0f/s=0] |
| `edu-njau` | [www.njau.edu.cn](https://www.njau.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京农业大学 (CN agriculture-ocean) [R5: D 15a/8f/s=86, M 6a/1f/s=94] |
| `edu-hzau` | [www.hzau.edu.cn](https://www.hzau.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华中农业大学 (CN agriculture-ocean) [R5: D 16a/0f/s=100, M 8a/0f/s=100] |
| `edu-scau` | [www.scau.edu.cn](https://www.scau.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华南农业大学 (CN agriculture-ocean) [R5: D 12a/12f/s=92, M 1a/0f/s=100] |
| `edu-sicau` | [www.sicau.edu.cn](https://www.sicau.edu.cn/) | `agriculture-ocean` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 四川农业大学 (CN agriculture-ocean) [R5: D 0a/0f/s=0, M 2a/0f/s=100] |
| `edu-nefu` | [www.nefu.edu.cn](https://www.nefu.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 东北林业大学 (CN agriculture-ocean) [R5: D 10a/1f/s=94, M 1a/1f/s=94] |
| `edu-njfu` | [www.njfu.edu.cn](https://www.njfu.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京林业大学 (CN agriculture-ocean) [R5: D 24a/0f/s=100, M 12a/0f/s=100] |
| `edu-shou` | [www.shou.edu.cn](https://www.shou.edu.cn/) | `agriculture-ocean` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 上海海洋大学 (CN agriculture-ocean) [R5: D 23a/3f/s=92.5, M 5a/3f/s=92.5] |
| `edu-gsau` | [www.gsau.edu.cn](https://www.gsau.edu.cn/) | `agriculture-ocean` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 甘肃农业大学 (CN agriculture-ocean) [R5: D 29a/14f/s=39, M 9a/5f/s=73.5] |
| `edu-bnu` | [www.bnu.edu.cn](https://www.bnu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京师范大学 (CN normal) [R5: D 24a/1f/s=97.5, M 9a/6f/s=71] |
| `edu-ecnu` | [www.ecnu.edu.cn](https://www.ecnu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华东师范大学 (CN normal) [R5: D 1a/0f/s=100, M 1a/0f/s=100] |
| `edu-ccnu` | [www.ccnu.edu.cn](https://www.ccnu.edu.cn/) | `normal` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 华中师范大学 (CN normal) [R5: D 15a/6f/s=82, M 0a/1f/s=0] |
| `edu-hunnu` | [www.hunnu.edu.cn](https://www.hunnu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 湖南师范大学 (CN normal) [R5: D 6a/2f/s=95, M 1a/1f/s=94] |
| `edu-scnu` | [www.scnu.edu.cn](https://www.scnu.edu.cn/) | `normal` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 华南师范大学 (CN normal) [R5: D 1a/1f/s=97.5, M 0a/0f/s=0] |
| `edu-swu` | [www.swu.edu.cn](https://www.swu.edu.cn/) | `normal` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 西南大学 (CN normal) [R5: D 18a/16f/s=82, M 7a/0f/s=100] |
| `edu-ynu` | [www.ynu.edu.cn](https://www.ynu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 云南大学 YunnanUniversity (CN normal) [R5: D 22a/1f/s=94, M 8a/0f/s=100] |
| `edu-nenu` | [www.nenu.edu.cn](https://www.nenu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 东北师范大学 (CN normal) [R5: D 19a/2f/s=95, M 2a/0f/s=100] |
| `edu-ahnu` | [www.ahnu.edu.cn](https://www.ahnu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 安徽师范大学 (CN normal) [R5: D 10a/3f/s=87.5, M 3a/1f/s=94] |
| `edu-cqnu` | [www.cqnu.edu.cn](https://www.cqnu.edu.cn/) | `normal` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 重庆师范大学 (CN normal) [R5: D 11a/12f/s=74.5, M 3a/4f/s=72.7] |
| `edu-fjnu` | [www.fjnu.edu.cn](https://www.fjnu.edu.cn/main.htm) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 福建师范大学 (CN normal) [R5: D 10a/2f/s=95, M 4a/1f/s=97.5] |
| `edu-gxnu` | [www.gxnu.edu.cn](https://www.gxnu.edu.cn/) | `normal` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广西师范大学网站 (CN normal) [R5: D 15a/6f/s=82, M 4a/0f/s=100] |
| `edu-polyu` | [www.polyu.edu.hk](https://www.polyu.edu.hk/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Top Innovative World-Class University in Hong Ko (HK hk-mo-tw) [R5: D 16a/0f/s=100, M 6a/2f/s=82.6] |
| `edu-hkbu` | [www.hkbu.edu.hk](https://www.hkbu.edu.hk/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Hong Kong Baptist University – HKBU (HK hk-mo-tw) [R5: D 4a/0f/s=100, M 4a/0f/s=100] |
| `edu-ln` | [www.ln.edu.hk](https://www.ln.edu.hk/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Lingnan University – A research-focused liberal  (HK hk-mo-tw) [R5: D 13a/0f/s=100, M 3a/0f/s=100] |
| `edu-must` | [www.must.edu.mo](https://www.must.edu.mo/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 澳門科技大學 - 首頁 (MO hk-mo-tw) [R5: D 12a/8f/s=82, M 2a/0f/s=100] |
| `edu-nthu` | [www.nthu.edu.tw](https://www.nthu.edu.tw/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 國立清華大學 (TW hk-mo-tw) [R5: D 30a/9f/s=75.6, M 8a/4f/s=80.9] |
| `edu-nycu` | [www.nycu.edu.tw](https://www.nycu.edu.tw/nycu/ch/index) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 國立陽明交通大學 (TW hk-mo-tw) [R5: D 18a/3f/s=88.6, M 14a/5f/s=78.25] |
| `edu-ncku` | [web.ncku.edu.tw](https://web.ncku.edu.tw/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | NCKU, 成功大學 National Cheng Kung University - NCKU (TW hk-mo-tw) [R5: D 20a/1f/s=94, M 4a/0f/s=100] |
| `edu-cityu` | [www.cityu.edu.hk](https://www.cityu.edu.hk/) | `hk-mo-tw` | `zh-Hant` | `tier2-wild` | `active` | `r5-edu-cn-mass` | City University of Hong Kong (CityUHK) (HK hk-mo-tw) [R5: D 12a/9f/s=61.9, M 6a/2f/s=87.4] |
| `edu-buaa` | [www.buaa.edu.cn](https://www.buaa.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京航空航天大学 (CN tech-engineering) [R5: D 9a/0f/s=100, M 12a/2f/s=88] |
| `edu-bit` | [www.bit.edu.cn](https://www.bit.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京理工大学 (CN tech-engineering) [R5: D 20a/1f/s=94, M 5a/3f/s=80] |
| `edu-tju` | [www.tju.edu.cn](https://www.tju.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 天津大学 (CN tech-engineering) [R5: D 12a/0f/s=100, M 12a/0f/s=100] |
| `edu-dlut` | [www.dlut.edu.cn](https://www.dlut.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 大连理工大学 (CN tech-engineering) [R5: D 10a/0f/s=100, M 11a/16f/s=85.5] |
| `edu-neu` | [www.neu.edu.cn](https://www.neu.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 东北大学 (CN tech-engineering) [R5: D 30a/3f/s=93.75, M 4a/0f/s=100] |
| `edu-hit` | [www.hit.edu.cn](https://www.hit.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 哈尔滨工业大学 (CN tech-engineering) [R5: D 16a/2f/s=95, M 10a/4f/s=79.5] |
| `edu-hust` | [www.hust.edu.cn](https://www.hust.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 华中科技大学 (CN tech-engineering) [R5: D 17a/10f/s=95.5, M 0a/0f/s=0] |
| `edu-csu` | [www.csu.edu.cn](https://www.csu.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中南大学 (CN tech-engineering) [R5: D 5a/0f/s=100, M 5a/0f/s=100] |
| `edu-uestc` | [www.uestc.edu.cn](https://www.uestc.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | University of Electronic Science and Technology  (CN tech-engineering) [R5: D ?a/0f/s=0, M 0a/0f/s=0] |
| `edu-nwpu` | [www.nwpu.edu.cn](https://www.nwpu.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 西北工业大学 (CN tech-engineering) [R5: D 13a/1f/s=94, M 0a/1f/s=0] |
| `edu-nudt` | [www.nudt.edu.cn](https://www.nudt.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 国防科技大学 (CN tech-engineering) [R5: D 2a/0f/s=100, M 6a/1f/s=91.8] |
| `edu-ustc` | [www.ustc.edu.cn](https://www.ustc.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 中国科学技术大学 (CN tech-engineering) [R5: D 24a/14f/s=44, M 1a/1f/s=94] |
| `edu-sustech` | [www.sustech.edu.cn](https://www.sustech.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 南方科技大学 (CN tech-engineering) [R5: D 19a/3f/s=92.5, M 0a/0f/s=0] |
| `edu-xidian` | [www.xidian.edu.cn](https://www.xidian.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 西安电子科技大学 (CN tech-engineering) [R5: D 0a/0f/s=0, M 0a/0f/s=0] |
| `edu-nuaa` | [www.nuaa.edu.cn](https://www.nuaa.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京航空航天大学 (CN tech-engineering) [R5: D 22a/1f/s=97.5, M 3a/0f/s=100] |
| `edu-hrbeu` | [www.hrbeu.edu.cn](https://www.hrbeu.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 哈尔滨工程大学 (CN tech-engineering) [R5: D 11a/0f/s=100, M 3a/0f/s=100] |
| `edu-whut` | [www.whut.edu.cn](https://www.whut.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 武汉理工大学欢迎您 (CN tech-engineering) [R5: D 20a/13f/s=69.6, M 6a/0f/s=100] |
| `edu-swjtu` | [www.swjtu.edu.cn](https://www.swjtu.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | Southwest Jiaotong University (CN tech-engineering) [R5: D 9a/0f/s=100, M 8a/0f/s=98.8] |
| `edu-buct` | [www.buct.edu.cn](https://www.buct.edu.cn/main.htm) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京化工大学 (CN tech-engineering) [R5: D 8a/1f/s=97.5, M 4a/0f/s=100] |
| `edu-cugb` | [www.cugb.edu.cn](https://www.cugb.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 首页-中国地质大学（北京） (CN tech-engineering) [R5: D 22a/14f/s=76, M 5a/1f/s=94] |
| `edu-cug` | [www.cug.edu.cn](https://www.cug.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 欢迎访问中国地质大学！ (CN tech-engineering) [R5: D 15a/14f/s=86.5, M 10a/6f/s=82] |
| `edu-cumt` | [www.cumt.edu.cn](https://www.cumt.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国矿业大学 (CN tech-engineering) [R5: D 11a/0f/s=100, M 3a/0f/s=100] |
| `edu-cup` | [www.cup.edu.cn](https://www.cup.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国石油大学(北京) (CN tech-engineering) [R5: D 8a/3f/s=85.5, M 3a/0f/s=100] |
| `edu-upc` | [www.upc.edu.cn](https://www.upc.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国石油大学 (CN tech-engineering) [R5: D 25a/2f/s=91.5, M 20a/1f/s=94] |
| `edu-ecust` | [www.ecust.edu.cn](https://www.ecust.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华东理工大学 (CN tech-engineering) [R5: D 14a/3f/s=91, M 4a/5f/s=82.85] |
| `edu-tyut` | [www.tyut.edu.cn](https://www.tyut.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 太原理工大学 (CN tech-engineering) [R5: D 14a/0f/s=100, M 3a/0f/s=100] |
| `edu-ruc` | [www.ruc.edu.cn](https://www.ruc.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国人民大学 (CN comprehensive) [R5: D 6a/1f/s=94, M 2a/0f/s=100] |
| `edu-muc` | [www.muc.edu.cn](https://www.muc.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中央民族大学 (CN comprehensive) [R5: D 18a/7f/s=81.5, M 3a/1f/s=94] |
| `edu-nankai` | [www.nankai.edu.cn](https://www.nankai.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 南开大学 (CN comprehensive) [R5: D 20a/16f/s=75.75, M 11a/5f/s=92] |
| `edu-jlu` | [www.jlu.edu.cn](https://www.jlu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 吉林大学 (CN comprehensive) [R5: D 15a/5f/s=70, M 8a/4f/s=76] |
| `edu-tongji` | [www.tongji.edu.cn](https://www.tongji.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 同济大学 (CN comprehensive) [R5: D 21a/0f/s=100, M 6a/1f/s=96.9] |
| `edu-nju` | [www.nju.edu.cn](https://www.nju.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京大学 (CN comprehensive) [R5: D 28a/9f/s=86.54, M 4a/1f/s=97.5] |
| `edu-xmu` | [www.xmu.edu.cn](https://www.xmu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 厦门大学 (CN comprehensive) [R5: D 17a/1f/s=94, M 0a/1f/s=0] |
| `edu-sdu` | [www.sdu.edu.cn](https://www.sdu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 山东大学 SHANDONG UNIVERSITY (CN comprehensive) [R5: D 21a/4f/s=94, M 3a/0f/s=100] |
| `edu-hnu` | [www.hnu.edu.cn](https://www.hnu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 湖南大学 (CN comprehensive) [R5: D 8a/0f/s=100, M 6a/2f/s=88] |
| `edu-sysu` | [www.sysu.edu.cn](https://www.sysu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中山大学 SUN YAT-SEN UNIVERSITY (CN comprehensive) [R5: D 21a/10f/s=82, M 1a/0f/s=100] |
| `edu-scu` | [www.scu.edu.cn](https://www.scu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 四川大学 Sichuan University (CN comprehensive) [R5: D 16a/0f/s=100, M ?a/0f/s=0] |
| `edu-cqu` | [www.cqu.edu.cn](https://www.cqu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 重庆大学 (CN comprehensive) [R5: D 27a/13f/s=77.5, M 3a/4f/s=79] |
| `edu-shanghaitech` | [www.shanghaitech.edu.cn](https://www.shanghaitech.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 上海科技大学 (CN comprehensive) [R5: D 27a/5f/s=88, M 3a/0f/s=100] |
| `edu-bsu` | [www.bsu.edu.cn](https://www.bsu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 北京体育大学 (CN comprehensive) [R5: D 25a/0f/s=100, M 5a/6f/s=62] |
| `edu-ncepu` | [www.ncepu.edu.cn](https://www.ncepu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华北电力大学 (CN comprehensive) [R5: D 20a/10f/s=87, M 4a/3f/s=82] |
| `edu-dhu` | [www.dhu.edu.cn](https://www.dhu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 东华大学 (CN comprehensive) [R5: D 0a/0f/s=0, M 0a/1f/s=0] |
| `edu-shu` | [www.shu.edu.cn](https://www.shu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 上海大学 (CN comprehensive) [R5: D 14a/11f/s=82, M 2a/0f/s=100] |
| `edu-hhu` | [www.hhu.edu.cn](https://www.hhu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 河海大学-Hohai University (CN comprehensive) [R5: D 1a/1f/s=94, M 1a/0f/s=100] |
| `edu-suda` | [www.suda.edu.cn](https://www.suda.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | ==欢迎访问苏州大学网站== (CN comprehensive) [R5: D 16a/14f/s=14, M 11a/4f/s=75.2] |
| `edu-jiangnan` | [www.jiangnan.edu.cn](https://www.jiangnan.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 江南大学主页 (CN comprehensive) [R5: D 15a/1f/s=97.5, M 0a/0f/s=0] |
| `edu-fzu` | [www.fzu.edu.cn](https://www.fzu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 福州大学 (CN comprehensive) [R5: D 12a/0f/s=100, M 2a/0f/s=100] |
| `edu-ncu` | [www.ncu.edu.cn](https://www.ncu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南昌大学 (CN comprehensive) [R5: D 15a/0f/s=100, M 15a/0f/s=100] |
| `edu-zzu` | [www.zzu.edu.cn](https://www.zzu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 郑州大学 (CN comprehensive) [R5: D 27a/2f/s=91.5, M 1a/0f/s=100] |
| `edu-jnu` | [www.jnu.edu.cn](https://www.jnu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 暨南大学-华侨最高学府-国家“双一流”建设高校 (CN comprehensive) [R5: D 15a/1f/s=97.5, M 5a/2f/s=91.5] |
| `edu-szu` | [www.szu.edu.cn](https://www.szu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 深圳大学 (CN comprehensive) [R5: D 9a/0f/s=100, M 3a/0f/s=100] |
| `edu-gxu` | [www.gxu.edu.cn](https://www.gxu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广西大学 (CN comprehensive) [R5: D 17a/0f/s=100, M 6a/2f/s=88] |
| `edu-hainanu` | [www.hainanu.edu.cn](https://www.hainanu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 海南大学 \| Hainan University (CN comprehensive) [R5: D 16a/7f/s=81.5, M 1a/1f/s=94] |
| `edu-gzu` | [www.gzu.edu.cn](https://www.gzu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 贵州大学 (CN comprehensive) [R5: D 20a/12f/s=76, M 3a/1f/s=97.5] |
| `edu-nwu` | [www.nwu.edu.cn](https://www.nwu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 西北大学 (CN comprehensive) [R5: D 18a/9f/s=95.5, M 2a/0f/s=100] |
| `edu-qhu` | [www.qhu.edu.cn](https://www.qhu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 首页-青海大学 (CN comprehensive) [R5: D 17a/0f/s=100, M 0a/0f/s=0] |
| `edu-nxu` | [www.nxu.edu.cn](https://www.nxu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 宁夏大学 (CN comprehensive) [R5: D 16a/8f/s=90.5, M 11a/0f/s=100] |
| `edu-xju` | [www.xju.edu.cn](https://www.xju.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 新疆大学 (CN comprehensive) [R5: D 15a/0f/s=100, M 3a/0f/s=100] |
| `edu-shzu` | [www.shzu.edu.cn](https://www.shzu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 石河子大学主页 (CN comprehensive) [R5: D 10a/1f/s=97.5, M 0a/0f/s=0] |
| `edu-imu` | [www.imu.edu.cn](https://www.imu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 内蒙古大学 (CN comprehensive) [R5: D 9a/0f/s=100, M 0a/0f/s=0] |
| `edu-lnu` | [www.lnu.edu.cn](https://www.lnu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 辽宁大学 (CN comprehensive) [R5: D 14a/1f/s=94, M 7a/3f/s=85.5] |
| `edu-dlmu` | [www.dlmu.edu.cn](https://www.dlmu.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 大连海事大学 (CN tech-engineering) [R5: D 8a/1f/s=94, M 5a/0f/s=100] |
| `edu-ybu` | [www.ybu.edu.cn](https://www.ybu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 延边大学 (CN comprehensive) [R5: D 8a/0f/s=100, M 0a/1f/s=0] |
| `edu-ahu` | [www.ahu.edu.cn](https://www.ahu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 安徽大学主页 (CN comprehensive) [R5: D 15a/1f/s=94, M 2a/1f/s=94] |
| `edu-hfut` | [www.hfut.edu.cn](https://www.hfut.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 合肥工业大学 (CN tech-engineering) [R5: D 17a/5f/s=80.1, M 2a/0f/s=100] |
| `edu-usst` | [www.usst.edu.cn](https://www.usst.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 上海理工大学 (CN tech-engineering) [R5: D 0a/0f/s=0, M 1a/1f/s=94] |
| `edu-nuist` | [www.nuist.edu.cn](https://www.nuist.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 南京信息工程大学 (CN tech-engineering) [R5: D 13a/7f/s=85, M 12a/0f/s=100] |
| `edu-njupt` | [www.njupt.edu.cn](https://www.njupt.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 南京邮电大学 (CN tech-engineering) [R5: D 13a/1f/s=97.5, M 0a/0f/s=0] |
| `edu-nbu` | [www.nbu.edu.cn](https://www.nbu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 首页 - 宁波大学 (CN comprehensive) [R5: D 19a/0f/s=100, M 10a/1f/s=94] |
| `edu-sxu` | [www.sxu.edu.cn](https://www.sxu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 山西大学 (CN comprehensive) [R5: D 12a/2f/s=91.5, M 2a/1f/s=94] |
| `edu-xtu` | [www.xtu.edu.cn](https://www.xtu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 湘潭大学 (CN comprehensive) [R5: D 37a/2f/s=91.5, M 17a/2f/s=86.8] |
| `edu-tiangong` | [www.tiangong.edu.cn](https://www.tiangong.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 天津工业大学 (CN tech-engineering) [R5: D 16a/3f/s=90.25, M 7a/1f/s=94] |
| `edu-sus` | [www.sus.edu.cn](https://www.sus.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | Shanghai University of Sport (CN comprehensive) [R5: D 0a/0f/s=0, M 0a/0f/s=0] |
| `edu-scut` | [www.scut.edu.cn](https://www.scut.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 华南理工大学 (CN tech-engineering) [R5: D 21a/10f/s=86, M 1a/0f/s=100] |
| `edu-ccut` | [www.ccut.edu.cn](https://www.ccut.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 长春工业大学 (CN tech-engineering) [R5: D 27a/6f/s=78.5, M 12a/4f/s=85] |
| `edu-cdu` | [www.cdu.edu.cn](https://www.cdu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 成都大学 (CN comprehensive) [R5: D 30a/12f/s=64, M 15a/2f/s=88] |
| `edu-cqupt` | [www.cqupt.edu.cn](https://www.cqupt.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 重庆邮电大学 (CN tech-engineering) [R5: D 17a/7f/s=95.5, M 2a/1f/s=94] |
| `edu-ctgu` | [www.ctgu.edu.cn](https://www.ctgu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 三峡大学 (CN comprehensive) [R5: D 3a/2f/s=95, M 3a/1f/s=97.5] |
| `edu-cumtb` | [www.cumtb.edu.cn](https://www.cumtb.edu.cn/) | `tech-engineering` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 中国矿业大学（北京） (CN tech-engineering) [R5: D 15a/8f/s=89.5, M 1a/1f/s=94] |
| `edu-dlu` | [www.dlu.edu.cn](https://www.dlu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 大连大学 (CN comprehensive) [R5: D 10a/0f/s=100, M 8a/0f/s=100] |
| `edu-fosu` | [www.fosu.edu.cn](https://www.fosu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 佛山大学 \| 欢迎您！ (CN comprehensive) [R5: D 15a/6f/s=85.5, M 7a/0f/s=100] |
| `edu-gdrtvu` | [www.gdrtvu.edu.cn](https://www.gdrtvu.edu.cn/) | `comprehensive` | `zh` | `tier2-wild` | `active` | `r5-edu-cn-mass` | 广东开放大学 (CN comprehensive) [R5: D 9a/3f/s=85.5, M 6a/3f/s=85.5] |
| `edu-gdut` | [www.gdut.edu.cn](https://www.gdut.edu.cn/) | `tech-engineering` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 广东工业大学 (CN tech-engineering) [R5: D 10a/0f/s=100, M 0a/1f/s=0] |
| `edu-bhu` | [www.bhu.edu.cn](https://www.bhu.edu.cn/) | `comprehensive` | `zh` | `tier3-stress` | `active` | `r5-edu-cn-mass` | 渤海大学 (CN comprehensive) [R5: D 7a/0f/s=100, M 0a/0f/s=0] |
| `uni-calpoly-edu` | [www.calpoly.edu](https://www.calpoly.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | California Polytechnic State University, San Luis Obispo (United States, us) [R5-C: D 11a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-sunypoly-edu` | [www.sunypoly.edu](https://www.sunypoly.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | State University of New York Polytechnic Institute (United States, us) [R5-C: D 14a/0f/g100, M 3a/1f/g94, wcag=0] |
| `uni-cpp-edu` | [www.cpp.edu](https://www.cpp.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | California Polytechnic State University, Pomona (United States, us) [R5-C: D 10a/1f/g97.5, M 5a/1f/g97.5, wcag=0] |
| `uni-louisiana-edu` | [louisiana.edu](https://louisiana.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Louisiana at Lafeyette (United States, us) [R5-C: D 23a/3f/g82, M 10a/1f/g94, wcag=0] |
| `uni-uconn-edu` | [uconn.edu](https://uconn.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Connecticut (United States, us, htmlLang=en-US) [R5-C: D 15a/0f/g100, M 5a/0f/g100, wcag=0] |
| `uni-udayton-edu` | [udayton.edu](https://udayton.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Dayton (United States, us) [R5-C: D 8a/2f/g88, M 11a/6f/g81.13, wcag=0] |
| `uni-uncw-edu` | [uncw.edu](https://uncw.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of North Carolina at Wilmington (United States, us) [R5-C: D 15a/4f/g95.31, M 5a/0f/g100, wcag=0] |
| `uni-utdallas-edu` | [utdallas.edu](https://utdallas.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Texas at Dallas (United States, us, htmlLang=en-US) [R5-C: D 13a/0f/g100, M 4a/2f/g88, wcag=0] |
| `uni-usao-edu` | [usao.edu](https://usao.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Science & Arts of Oklahoma (United States, us) [R5-C: D 14a/2f/g87.2, M 9a/3f/g78.7, wcag=0] |
| `uni-alaska-edu` | [www.alaska.edu](https://www.alaska.edu/alaska/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Alaska (United States, us) [R5-C: D 10a/1f/g91, M 9a/1f/g88.6, wcag=0, cookie-kw] |
| `uni-arizona-edu` | [www.arizona.edu](https://www.arizona.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Arizona (United States, us) [R5-C: D 12a/0f/g100, M 5a/0f/g100, wcag=0] |
| `uni-colorado-edu` | [www.colorado.edu](https://www.colorado.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Colorado at Boulder (United States, us) [R5-C: D 12a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-cuanschutz-edu` | [www.cuanschutz.edu](https://www.cuanschutz.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Colorado Anschutz Medical Campus (United States, us) [R5-C: D 13a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-cudenver-edu` | [www.cudenver.edu](https://www.cudenver.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Colorado at Denver (United States, us) [R5-C: D 8a/1f/g92.8, M 6a/0f/g94.6, wcag=0, cookie-kw] |
| `uni-hawaii-edu` | [www.hawaii.edu](https://www.hawaii.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Hawaii System (United States, us) [R5-C: D 11a/0f/g100, M 9a/2f/g90.9, wcag=18] |
| `uni-ku-edu` | [www.ku.edu](https://www.ku.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Kansas (United States, us) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-dbq-edu` | [www.dbq.edu](https://www.dbq.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Dubuque (United States, us) [R5-C: D 15a/0f/g100, M FAIL, wcag=0] |
| `uni-maine-edu` | [www.maine.edu](https://www.maine.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Maine System (United States, us, htmlLang=en-US) [R5-C: D 13a/4f/g76, M 1a/0f/g100, wcag=0] |
| `uni-nd-edu` | [www.nd.edu](https://www.nd.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Notre Dame (United States, us) [R5-C: D 11a/1f/g97.5, M 5a/0f/g100, wcag=0] |
| `uni-memphis-edu` | [www.memphis.edu](https://www.memphis.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Memphis (United States, us) [R5-C: D 18a/1f/g97.5, M 5a/1f/g97.5, wcag=0] |
| `uni-phoenix-edu` | [www.phoenix.edu](https://www.phoenix.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Phoenix (United States, us) [R5-C: D 17a/0f/g100, M 10a/1f/g94, wcag=0] |
| `uni-scranton-edu` | [www.scranton.edu](https://www.scranton.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Scranton (United States, us) [R5-C: D 18a/10f/g47.85, M 5a/0f/g100, wcag=0] |
| `uni-stthomas-edu` | [www.stthomas.edu](https://www.stthomas.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Saint Thomas (MN) (United States, us) [R5-C: D 18a/1f/g93.6, M 5a/0f/g100, wcag=0] |
| `uni-uab-edu` | [www.uab.edu](https://www.uab.edu/home/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Alabama at Birmingham (United States, us, htmlLang=en-US) [R5-C: D 5a/0f/g100, M 5a/0f/g100, wcag=0, cookie-kw] |
| `uni-uaf-edu` | [www.uaf.edu](https://www.uaf.edu/uaf/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Alaska - Fairbanks (United States, us) [R5-C: D 15a/1f/g94, M 9a/1f/g93.4, wcag=0, cookie-kw] |
| `uni-uat-edu` | [www.uat.edu](https://www.uat.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Advancing Technology (United States, us) [R5-C: D 9a/5f/g73.5, M 18a/5f/g81.75, wcag=0] |
| `uni-ubalt-edu` | [www.ubalt.edu](https://www.ubalt.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Baltimore (United States, us) [R5-C: D 5a/0f/g100, M 7a/0f/g93.7, wcag=0] |
| `uni-ucmerced-edu` | [www.ucmerced.edu](https://www.ucmerced.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of California, Merced (United States, us) [R5-C: D 3a/0f/g100, M 3a/1f/g94, wcag=0, cookie-kw] |
| `uni-ucdavis-edu` | [www.ucdavis.edu](https://www.ucdavis.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of California, Davis (United States, us) [R5-C: D 7a/1f/g94, M 8a/2f/g86.8, wcag=0] |
| `uni-ucmo-edu` | [www.ucmo.edu](https://www.ucmo.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Central Missouri (United States, us, htmlLang=en-US) [R5-C: D 17a/4f/g86.1, M 5a/1f/g97.5, wcag=0] |
| `uni-ucsb-edu` | [www.ucsb.edu](https://www.ucsb.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of California, Santa Barbara (United States, us) [R5-C: D 8a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-udel-edu` | [www.udel.edu](https://www.udel.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Delaware (United States, us) [R5-C: D 7a/0f/g95.8, M 4a/2f/g82.8, wcag=0] |
| `uni-ufl-edu` | [www.ufl.edu](https://www.ufl.edu/) | `us-edu` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Florida (United States, us, htmlLang=en-US) [R5-C: D 5a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-warwick-ac-uk` | [warwick.ac.uk](https://warwick.ac.uk/) | `uk-ac` | `en` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of Warwick (United Kingdom, uk, htmlLang=en-GB) [R5-C: D 16a/10f/g74.2, M 8a/3f/g80.7, wcag=0] |
| `uni-greatermanchester-ac-uk` | [greatermanchester.ac.uk](https://greatermanchester.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Bolton (United Kingdom, uk) [R5-C: D 11a/3f/g83.2, M 2a/0f/g100, wcag=0] |
| `uni-bangor-ac-uk` | [www.bangor.ac.uk](https://www.bangor.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Wales, Bangor (United Kingdom, uk) [R5-C: D 20a/1f/g97.5, M 5a/0f/g100, wcag=9] |
| `uni-abdn-ac-uk` | [www.abdn.ac.uk](https://www.abdn.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Aberdeen (United Kingdom, uk, htmlLang=en-GB) [R5-C: D 3a/1f/g97.5, M 3a/1f/g97.5, wcag=0] |
| `uni-bradford-ac-uk` | [www.bradford.ac.uk](https://www.bradford.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Bradford (United Kingdom, uk) [R5-C: D 4a/0f/g100, M 4a/0f/g100, wcag=0, cookie-kw] |
| `uni-bath-ac-uk` | [www.bath.ac.uk](https://www.bath.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Bath (United Kingdom, uk) [R5-C: D 14a/0f/g100, M 6a/0f/g94.6, wcag=0] |
| `uni-chester-ac-uk` | [www.chester.ac.uk](https://www.chester.ac.uk/) | `uk-ac` | `en` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of Chester (United Kingdom, uk) [R5-C: D 0a/0f/g0, M 16a/2f/g88, wcag=0] |
| `uni-derby-ac-uk` | [www.derby.ac.uk](https://www.derby.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Derby (United Kingdom, uk, htmlLang=en-GB) [R5-C: D 5a/2f/g93.5, M 5a/2f/g93.5, wcag=0, cookie-kw] |
| `uni-gla-ac-uk` | [www.gla.ac.uk](https://www.gla.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Glasgow (United Kingdom, uk) [R5-C: D 17a/7f/g64.5, M 11a/0f/g100, wcag=0] |
| `uni-hud-ac-uk` | [www.hud.ac.uk](https://www.hud.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Huddersfield (United Kingdom, uk) [R5-C: D 13a/1f/g97.5, M 7a/0f/g98.2, wcag=0] |
| `uni-lancashire-ac-uk` | [www.lancashire.ac.uk](https://www.lancashire.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Central Lancashire (United Kingdom, uk) [R5-C: D 15a/0f/g99.4, M 8a/0f/g98.8, wcag=0, cookie-kw] |
| `uni-lancaster-ac-uk` | [www.lancaster.ac.uk](https://www.lancaster.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Lancaster (United Kingdom, uk) [R5-C: D 14a/0f/g100, M 6a/0f/g99.4, wcag=0] |
| `uni-lincoln-ac-uk` | [www.lincoln.ac.uk](https://www.lincoln.ac.uk/) | `uk-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Lincoln (United Kingdom, uk) [R5-C: D 16a/1f/g93.7, M 13a/5f/g70, wcag=0] |
| `uni-i-u-de` | [www.i-u.de](https://www.i-u.de/) | `eu-de` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | International University in Germany (Germany, de) [R5-C: D 4a/0f/g100, M FAIL, wcag=0] |
| `uni-tu-freiberg-de` | [tu-freiberg.de](https://tu-freiberg.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Bergakademie Freiberg (Germany, de) [R5-C: D 9a/1f/g89.2, M 7a/1f/g91, wcag=0, cookie-kw] |
| `uni-tu-chemnitz-de` | [www.tu-chemnitz.de](https://www.tu-chemnitz.de/index.html.en) | `eu-de` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Chemnitz (Germany, de) [R5-C: D 17a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-tu-dortmund-de` | [www.tu-dortmund.de](https://www.tu-dortmund.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Dortmund (Germany, de) [R5-C: D 22a/7f/g95.5, M 4a/0f/g100, wcag=0] |
| `uni-tu-berlin` | [www.tu.berlin](https://www.tu.berlin/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Berlin (Germany, de) [R5-C: D 16a/0f/g100, M 9a/0f/g100, wcag=3] |
| `uni-tu-ilmenau-de` | [www.tu-ilmenau.de](https://www.tu-ilmenau.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Ilmenau (Germany, de, htmlLang=de-DE) [R5-C: D 11a/0f/g100, M 7a/1f/g94, wcag=11] |
| `uni-tuhh-de` | [www.tuhh.de](https://www.tuhh.de/tuhh/startseite) | `eu-de` | `de` | `tier3-stress` | `active` | `r5-edu-global-mass` | Technische Universität Hamburg (Germany, de) [R5-C: D 6a/0f/g99.4, M 0a/0f/g0, wcag=2] |
| `uni-ebs-edu` | [www.ebs.edu](https://www.ebs.edu/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | EBS Universität (Germany, de, htmlLang=de-DE) [R5-C: D 11a/1f/g94, M 6a/1f/g93.4, wcag=0, cookie-kw] |
| `uni-karlshochschule-de` | [karlshochschule.de](https://karlshochschule.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Karlshochschule International University (Germany, de) [R5-C: D 11a/1f/g93.1, M 2a/1f/g94, wcag=0] |
| `uni-tu-braunschweig-de` | [www.tu-braunschweig.de](https://www.tu-braunschweig.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Carolo-Wilhelmina zu Braunschweig (Germany, de) [R5-C: D 11a/0f/g100, M 4a/1f/g97.5, wcag=0] |
| `uni-tu-clausthal-de` | [www.tu-clausthal.de](https://www.tu-clausthal.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Clausthal (Germany, de, htmlLang=de-DE) [R5-C: D 19a/1f/g97.5, M 9a/3f/g93.15, wcag=0] |
| `uni-tu-darmstadt-de` | [www.tu-darmstadt.de](https://www.tu-darmstadt.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Technische Universität Darmstadt (Germany, de) [R5-C: D 5a/0f/g100, M 5a/0f/g100, wcag=0] |
| `uni-fu-berlin-de` | [www.fu-berlin.de](https://www.fu-berlin.de/) | `eu-de` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | Freie Universität Berlin (Germany, de) [R5-C: D 20a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-hec-edu` | [www.hec.edu](https://www.hec.edu/fr) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | École des Hautes Études Commerciales (HEC Business School) (France, fr) [R5-C: D 4a/0f/g100, M 13a/0f/g100, wcag=0, cookie-kw] |
| `uni-ube-fr` | [www.ube.fr](https://www.ube.fr/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Burgundy (France, fr, htmlLang=fr-FR) [R5-C: D 3a/0f/g100, M 3a/0f/g100, wcag=0, cookie-kw] |
| `uni-u-paris-fr` | [u-paris.fr](https://u-paris.fr/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université René Descartes (Paris V) (France, fr, htmlLang=fr-FR) [R5-C: D 22a/0f/g100, M 10a/1f/g93.4, wcag=0] |
| `uni-ags-edu` | [www.ags.edu](https://www.ags.edu/) | `eu-fr` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | American Graduate School in Paris (France, fr) [R5-C: D 12a/1f/g94, M 3a/0f/g100, wcag=0] |
| `uni-assas-universite-fr` | [www.assas-universite.fr](https://www.assas-universite.fr/fr) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université Panthéon-Assas (Paris II) (France, fr) [R5-C: D 4a/0f/g100, M 4a/0f/g100, wcag=0, cookie-kw] |
| `uni-polytechnique-edu` | [www.polytechnique.edu](https://www.polytechnique.edu/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | École Polytechnique (France, fr) [R5-C: D 7a/2f/g91.5, M 1a/0f/g100, wcag=2] |
| `uni-u-picardie-fr` | [www.u-picardie.fr](https://www.u-picardie.fr/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université de Picardie Jules-Verne (France, fr) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-uco-fr` | [www.uco.fr](http://www.uco.fr/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université Catholique de l' Ouest (France, fr) [R5-C: D 3a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-univ-angers-fr` | [www.univ-angers.fr](https://www.univ-angers.fr/fr/index.html) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université d'Angers (France, fr) [R5-C: D 14a/2f/g87.1, M 12a/2f/g86.2, wcag=0, cookie-kw] |
| `uni-rug-nl` | [www.rug.nl](https://www.rug.nl/) | `eu-nl` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Groningen (Netherlands, nl) [R5-C: D 15a/0f/g100, M 6a/1f/g92.4, wcag=0, cookie-kw] |
| `uni-univ-jfc-fr` | [www.univ-jfc.fr](https://www.univ-jfc.fr/) | `eu-fr` | `fr` | `tier2-wild` | `active` | `r5-edu-global-mass` | Université Champollion (France, fr) [R5-C: D 2a/1f/g94, M 2a/1f/g94, wcag=0] |
| `uni-utwente-nl` | [www.utwente.nl](https://www.utwente.nl/) | `eu-nl` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Twente (Netherlands, nl, htmlLang=nl) [R5-C: D 7a/2f/g97, M 7a/2f/g89.9, wcag=0] |
| `uni-uva-nl` | [www.uva.nl](https://www.uva.nl/) | `eu-nl` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Amsterdam (Netherlands, nl, htmlLang=nl) [R5-C: D 3a/1f/g94, M 3a/0f/g100, wcag=0, cookie-kw] |
| `uni-internationaluniversity-schoolofmedicine-org` | [www.internationaluniversity-schoolofmedicine.org](https://www.internationaluniversity-schoolofmedicine.org/) | `eu-nl` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | International University School of Medicine (IUSOM) (Netherlands, nl) [R5-C: D 1a/0f/g100, M 1a/1f/g97.5, wcag=0] |
| `uni-fontys-nl` | [www.fontys.nl](https://www.fontys.nl/en/Home.htm) | `eu-nl` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Fontys University of Applied Sciences (Netherlands, nl) [R5-C: D 3a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-ddu-nl` | [ddu.nl](https://ddu.nl/en-us) | `eu-nl` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Dutch Delta University (Netherlands, nl, htmlLang=en-US) [R5-C: D 15a/2f/g90, M 12a/1f/g92.2, wcag=0] |
| `uni-vu-nl` | [vu.nl](https://vu.nl/nl) | `eu-nl` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | Vrije Universiteit Amsterdam (Netherlands, nl, htmlLang=nl) [R5-C: D 8a/2f/g88, M 6a/1f/g94, wcag=0, cookie-kw] |
| `uni-nyenrode-nl` | [www.nyenrode.nl](https://www.nyenrode.nl/) | `eu-nl` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | Nyenrode Business University (Netherlands, nl, htmlLang=nl) [R5-C: D 12a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-swissu-org` | [www.swissu.org](http://www.swissu.org/) | `eu-ch` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Switzerland (Switzerland, ch) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-fhnw-ch` | [www.fhnw.ch](https://www.fhnw.ch/de) | `eu-ch` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Applied Sciences Solothurn Northwestern Switzerland (Switzerland, ch) [R5-C: D 13a/3f/g93.75, M 7a/8f/g81.38, wcag=0] |
| `uni-unibas-ch` | [www.unibas.ch](https://www.unibas.ch/de) | `eu-ch` | `de` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Basel (Switzerland, ch) [R5-C: D 13a/0f/g100, M 10a/3f/g85, wcag=0, cookie-kw] |
| `uni-unifr-ch` | [www.unifr.ch](https://www.unifr.ch/home/en/) | `eu-ch` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Fribourg (Switzerland, ch) [R5-C: D 21a/0f/g100, M 5a/0f/g100, wcag=2] |
| `uni-kth-se` | [www.kth.se](https://www.kth.se/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | KTH Royal Institute of Technology (Sweden, nordics, htmlLang=sv-SE) [R5-C: D 14a/0f/g100, M 9a/1f/g94.5, wcag=0, cookie-kw] |
| `uni-geneva-webster-edu` | [geneva.webster.edu](https://geneva.webster.edu/) | `eu-ch` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Webster University Geneva (Switzerland, ch) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-hi-is` | [hi.is](https://hi.is/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Iceland (Iceland, nordics, htmlLang=is) [R5-C: D 2a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-uit-no` | [uit.no](https://uit.no/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Tromsø (Norway, nordics) [R5-C: D 8a/1f/g97.5, M 8a/0f/g97, wcag=0] |
| `uni-ulapland-fi` | [ulapland.fi](https://ulapland.fi/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Lapland (Finland, nordics, htmlLang=fi) [R5-C: D 13a/1f/g97.5, M 5a/0f/g100, wcag=0] |
| `uni-helsinki-fi` | [www.helsinki.fi](https://www.helsinki.fi/en) | `eu-nordics` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Helsinki (Finland, nordics) [R5-C: D 7a/4f/g70.2, M 7a/0f/g100, wcag=0, cookie-kw] |
| `uni-joensuu-fi` | [www.joensuu.fi](https://www.joensuu.fi/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Joensuu (Finland, nordics, htmlLang=fi) [R5-C: D 16a/2f/g88, M 14a/1f/g97.5, wcag=0, cookie-kw] |
| `uni-jyu-fi` | [www.jyu.fi](https://www.jyu.fi/fi) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Jyväskylä (Finland, nordics, htmlLang=fi) [R5-C: D 3a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-ku-dk` | [www.ku.dk](https://www.ku.dk/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Copenhagen (Denmark, nordics, htmlLang=da-DK) [R5-C: D 4a/1f/g94, M 4a/1f/g94, wcag=0] |
| `uni-oulu-fi` | [www.oulu.fi](https://www.oulu.fi/fi) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Oulu (Finland, nordics, htmlLang=fi) [R5-C: D 4a/0f/g100, M 5a/6f/g70, wcag=0] |
| `uni-sdu-dk` | [www.sdu.dk](https://www.sdu.dk/da) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Southern Denmark - SDU (Denmark, nordics, htmlLang=da-DK) [R5-C: D 19a/4f/g87.75, M 6a/1f/g88.6, wcag=0] |
| `uni-uef-fi` | [www.uef.fi](https://www.uef.fi/fi/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Kuopio (Finland, nordics, htmlLang=fi) [R5-C: D 7a/1f/g94, M 5a/0f/g100, wcag=0] |
| `uni-unige-it` | [unige.it](https://unige.it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Genoa (Italy, it) [R5-C: D 19a/0f/g100, M 4a/0f/g100, wcag=6] |
| `uni-uia-no` | [www.uia.no](https://www.uia.no/) | `eu-nordics` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Agder (Norway, nordics, htmlLang=no) [R5-C: D 7a/1f/g97.5, M 6a/0f/g100, wcag=0] |
| `uni-unicas-it` | [www.unicas.it](https://www.unicas.it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Cassino (Italy, it) [R5-C: D 16a/2f/g90.7, M 4a/0f/g100, wcag=4] |
| `uni-uniba-it` | [www.uniba.it](https://www.uniba.it/it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Bari (Italy, it) [R5-C: D 2a/1f/g94, M 1a/0f/g100, wcag=0] |
| `uni-unipd-it` | [www.unipd.it](https://www.unipd.it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Padua (Italy, it) [R5-C: D 13a/3f/g84.7, M 4a/0f/g100, wcag=0] |
| `uni-unisannio-it` | [www.unisannio.it](https://www.unisannio.it/it) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Sannio (Italy, it) [R5-C: D 23a/3f/g92.5, M 7a/3f/g92.5, wcag=0] |
| `uni-unisg-it` | [www.unisg.it](https://www.unisg.it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Gastronomic Sciences (Italy, it, htmlLang=it-IT) [R5-C: D 4a/3f/g87.85, M 5a/1f/g97.5, wcag=0] |
| `uni-unipi-it` | [www.unipi.it](https://www.unipi.it/) | `eu-it` | `it` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Pisa (Italy, it, htmlLang=it-IT) [R5-C: D FAIL, M 3a/0f/g100, wcag=0, cookie-kw] |
| `uni-bircham-edu` | [www.bircham.edu](https://www.bircham.edu/) | `eu-es` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Bircham International University (Spain, es, htmlLang=en-gb) [R5-C: D 21a/7f/g61.5, M 9a/0f/g97.9, wcag=0] |
| `uni-ie-edu` | [www.ie.edu](https://www.ie.edu/) | `eu-es` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | IE University (Spain, es) [R5-C: D 5a/0f/g100, M 4a/0f/g100, wcag=0] |
| `uni-upc-edu` | [www.upc.edu](https://www.upc.edu/ca) | `eu-es` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad Politécnica de Cataluna (Spain, es, htmlLang=ca) [R5-C: D 3a/1f/g94, M 6a/0f/g99.4, wcag=0, cookie-kw] |
| `uni-ua-es` | [www.ua.es](https://www.ua.es/) | `eu-es` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad de Alicante (Spain, es) [R5-C: D 30a/4f/g86.5, M 13a/5f/g88.75, wcag=0] |
| `uni-uax-com` | [www.uax.com](https://www.uax.com/) | `eu-es` | `es` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad Alfonso X El Sabio (Spain, es) [R5-C: D 25a/2f/g91.1, M 10a/0f/g96.4, wcag=0, cookie-kw] |
| `uni-uca-es` | [www.uca.es](https://www.uca.es/) | `eu-es` | `es` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad de Cádiz (Spain, es, htmlLang=es-ES) [R5-C: D 17a/4f/g82.5, M 6a/5f/g73.5, wcag=0] |
| `uni-uctm-edu` | [uctm.edu](https://uctm.edu/bg/) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Chemical Technology and Metallurgy (Bulgaria, other_eu, htmlLang=bg-bg) [R5-C: D 15a/0f/g100, M 5a/1f/g97.5, wcag=2] |
| `uni-ltu-bg` | [ltu.bg](https://ltu.bg/) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Forestry Sofia (Bulgaria, other_eu, htmlLang=bg-BG) [R5-C: D 15a/1f/g97.5, M 4a/1f/g94, wcag=0] |
| `uni-ut-ee` | [ut.ee](https://ut.ee/et) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Tartu (Estonia, other_eu, htmlLang=et) [R5-C: D 6a/0f/g100, M 6a/0f/g100, wcag=0] |
| `uni-pte-hu` | [pte.hu](https://pte.hu/hu) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Pecs (Hungary, other_eu, htmlLang=hu) [R5-C: D 9a/2f/g84.7, M 9a/1f/g92.8, wcag=10] |
| `uni-ue-varna-bg` | [www.ue-varna.bg](https://www.ue-varna.bg/) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Economics Varna (Bulgaria, other_eu, htmlLang=bg) [R5-C: D 10a/1f/g92.5, M 7a/0f/g100, wcag=0] |
| `uni-u-aizu-ac-jp` | [u-aizu.ac.jp](https://u-aizu.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Aizu (Japan, jp) [R5-C: D 4a/3f/g93, M 8a/0f/g97, wcag=0] |
| `uni-ucm-sk` | [www.ucm.sk](https://www.ucm.sk/) | `eu-other` | `mixed` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of SS. Cyril and Methodius in Trnava (Slovakia, other_eu, htmlLang=sk-SK) [R5-C: D 7a/2f/g87.3, M 8a/1f/g96.3, wcag=0] |
| `uni-bgu-ac-jp` | [www.bgu.ac.jp](https://www.bgu.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Bunkyo (Japan, jp) [R5-C: D 5a/0f/g100, M 7a/0f/g100, wcag=6] |
| `uni-toua-u-ac-jp` | [www.toua-u.ac.jp](https://www.toua-u.ac.jp/) | `jp-ac` | `ja` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of East Asia (Japan, jp) [R5-C: D 0a/0f/g0, M 1a/0f/g100, wcag=0] |
| `uni-u-ryukyu-ac-jp` | [www.u-ryukyu.ac.jp](https://www.u-ryukyu.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of the Ryukyus (Japan, jp) [R5-C: D 11a/1f/g94, M 4a/1f/g97.5, wcag=0] |
| `uni-uec-ac-jp` | [www.uec.ac.jp](https://www.uec.ac.jp/) | `jp-ac` | `ja` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of Electro-Communications (Japan, jp) [R5-C: D 6a/2f/g86.9, M 0a/0f/g0, wcag=4] |
| `uni-umds-ac-jp` | [www.umds.ac.jp](https://www.umds.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Marketing and Distribution Sciences (Japan, jp) [R5-C: D 13a/7f/g92, M 4a/4f/g77.1, wcag=0] |
| `uni-uoeh-u-ac-jp` | [www.uoeh-u.ac.jp](https://www.uoeh-u.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Occupational and Environmental Health, Japan (Japan, jp) [R5-C: D 10a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-eum-ac-jp` | [www.eum.ac.jp](https://www.eum.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | Elisabeth University of Music (Japan, jp) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-usp-ac-jp` | [www.usp.ac.jp](https://www.usp.ac.jp/) | `jp-ac` | `ja` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of Shiga Prefecture (Japan, jp) [R5-C: D 31a/9f/g70.5, M 20a/3f/g85.5, wcag=10] |
| `uni-geidai-ac-jp` | [www.geidai.ac.jp](https://www.geidai.ac.jp/) | `jp-ac` | `ja` | `tier3-stress` | `active` | `r5-edu-global-mass` | Tokyo National University of Fine Arts and Music (Japan, jp) [R5-C: D 12a/14f/g61.05, M 2a/1f/g94, wcag=1] |
| `uni-iuhw-ac-jp` | [www.iuhw.ac.jp](https://www.iuhw.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | International University of Health and Welfare (Japan, jp) [R5-C: D 4a/4f/g79.5, M 8a/4f/g69.4, wcag=0] |
| `uni-iuj-ac-jp` | [www.iuj.ac.jp](https://www.iuj.ac.jp/) | `jp-ac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | International University of Japan (Japan, jp) [R5-C: D 5a/4f/g79, M 8a/6f/g70.5, wcag=0] |
| `uni-jiu-ac-jp` | [www.jiu.ac.jp](https://www.jiu.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | Josai International University (Japan, jp) [R5-C: D 10a/1f/g91, M 7a/1f/g92.2, wcag=0] |
| `uni-iuk-ac-jp` | [www.iuk.ac.jp](https://www.iuk.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | International University of Kagoshima (Japan, jp) [R5-C: D 6a/0f/g99.4, M 1a/0f/g100, wcag=0] |
| `uni-kiu-ac-jp` | [www.kiu.ac.jp](https://www.kiu.ac.jp/) | `jp-ac` | `ja` | `tier2-wild` | `active` | `r5-edu-global-mass` | Kyushu International University (Japan, jp) [R5-C: D 7a/0f/g100, M 4a/0f/g100, wcag=0] |
| `uni-ulsan-ac-kr` | [www.ulsan.ac.kr](https://www.ulsan.ac.kr/kor/Main.do) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Ulsan (Korea, Republic of, kr) [R5-C: D 28a/2f/g95, M 12a/2f/g95, wcag=2] |
| `uni-ust-ac-kr` | [www.ust.ac.kr](https://www.ust.ac.kr/kor/) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Science and Technology (Korea, Republic of, kr) [R5-C: D 12a/0f/g100, M FAIL, wcag=12] |
| `uni-bnue-ac-kr` | [www.bnue.ac.kr](https://www.bnue.ac.kr/intro;jsessionid=EF946C7820C89FF81F13A87F660CA2C0.tomcat2) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Busan National University of Education (Korea, Republic of, kr) [R5-C: D 5a/0f/g100, M 4a/1f/g94, wcag=0] |
| `uni-cje-ac-kr` | [www.cje.ac.kr](https://www.cje.ac.kr/web/main.do?screenTp=USER) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Cheongju National University of Education (Korea, Republic of, kr) [R5-C: D 7a/0f/g100, M 12a/2f/g90.7, wcag=0] |
| `uni-jejunu-ac-kr` | [www.jejunu.ac.kr](http://www.jejunu.ac.kr/) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Jeju National University (Korea, Republic of, kr) [R5-C: D 6a/0f/g100, M 4a/0f/g100, wcag=0] |
| `uni-jeju-ac-kr` | [www.jeju.ac.kr](https://www.jeju.ac.kr/) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Jeju International University (Korea, Republic of, kr) [R5-C: D 10a/0f/g100, M 10a/2f/g86.8, wcag=0] |
| `uni-kunsan-ac-kr` | [www.kunsan.ac.kr](https://www.kunsan.ac.kr/index.kunsan?sso=ok) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Kunsan National University (Korea, Republic of, kr) [R5-C: D 8a/3f/g84.3, M 4a/1f/g94, wcag=0] |
| `uni-knue-ac-kr` | [www.knue.ac.kr](https://www.knue.ac.kr/) | `kr-ac` | `ko` | `tier2-wild` | `active` | `r5-edu-global-mass` | Korea National University of Education (Korea, Republic of, kr) [R5-C: D 13a/0f/g100, M 13a/3f/g89.45, wcag=0] |
| `uni-rmit-edu-au` | [www.rmit.edu.au](https://www.rmit.edu.au/) | `au-nz` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Royal Melbourne Institute of Technology (Australia, au_nz, htmlLang=en-AU) [R5-C: D 19a/0f/g100, M 6a/1f/g93.4, wcag=0] |
| `uni-adelaide-edu-au` | [adelaide.edu.au](https://adelaide.edu.au/) | `au-nz` | `en` | `tier3-stress` | `active` | `r5-edu-global-mass` | University of South Australia (Australia, au_nz) [R5-C: D 0a/0f/g0, M 0a/0f/g0, wcag=0] |
| `uni-auckland-ac-nz` | [www.auckland.ac.nz](https://www.auckland.ac.nz/en.html) | `au-nz` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Auckland (New Zealand, au_nz) [R5-C: D 16a/0f/g100, M 10a/1f/g92.5, wcag=0] |
| `uni-sydney-edu-au` | [www.sydney.edu.au](https://www.sydney.edu.au/) | `au-nz` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Sydney (Australia, au_nz, htmlLang=en-US) [R5-C: D 4a/0f/g100, M 7a/0f/g100, wcag=0] |
| `uni-unisq-edu-au` | [www.unisq.edu.au](https://www.unisq.edu.au/) | `au-nz` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Southern Queensland (Australia, au_nz) [R5-C: D 26a/1f/g94, M 10a/2f/g89.5, wcag=0] |
| `uni-uwaterloo-ca` | [uwaterloo.ca](https://uwaterloo.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Waterloo (Canada, ca) [R5-C: D 2a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-ontariotechu-ca` | [ontariotechu.ca](https://ontariotechu.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Ontario Institute of Technology (Canada, ca) [R5-C: D 12a/0f/g99.4, M 7a/0f/g98.2, wcag=0] |
| `uni-cus-ca` | [www.cus.ca](https://www.cus.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Moncton, Shippagan (Canada, ca) [R5-C: D 14a/0f/g100, M 6a/0f/g89.5, wcag=0] |
| `uni-ubc-ca` | [www.ubc.ca](https://www.ubc.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of British Columbia (Canada, ca, htmlLang=en-ca) [R5-C: D 19a/3f/g82, M 7a/4f/g76, wcag=0] |
| `uni-ulethbridge-ca` | [www.ulethbridge.ca](https://www.ulethbridge.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Lethbridge (Canada, ca) [R5-C: D 24a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-ufv-ca` | [www.ufv.ca](https://www.ufv.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of the Fraser Valley (Canada, ca) [R5-C: D 27a/5f/g87.5, M 4a/0f/g100, wcag=0] |
| `uni-umanitoba-ca` | [www.umanitoba.ca](https://www.umanitoba.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Manitoba (Canada, ca) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-unb-ca` | [www.unb.ca](https://www.unb.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of New Brunswick, Saint John (Canada, ca) [R5-C: D 12a/0f/g97, M 5a/0f/g100, wcag=0] |
| `uni-unbc-ca` | [www.unbc.ca](https://www.unbc.ca/) | `ca-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Northern British Columbia (Canada, ca) [R5-C: D 2a/0f/g100, M 2a/0f/g100, wcag=0] |
| `uni-np-edu-sg` | [www.np.edu.sg](https://www.np.edu.sg/) | `sg-apac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Ngee Ann Polytechnic (Singapore, sg) [R5-C: D 9a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-uas-edu-sg` | [uas.edu.sg](https://uas.edu.sg/) | `sg-apac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of the Arts Singapore (Singapore, sg) [R5-C: D 4a/2f/g96.25, M 3a/3f/g93.75, wcag=0] |
| `uni-uasd-net` | [www.uasd.net](http://www.uasd.net/) | `in-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Agricultural Sciences, Dharwad (India, in) [R5-C: D 1a/1f/g94, M 1a/1f/g94, wcag=0] |
| `uni-nyp-edu-sg` | [www.nyp.edu.sg](https://www.nyp.edu.sg/open-house) | `sg-apac` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Nanyang Polytechnic (Singapore, sg, htmlLang=en-SG) [R5-C: D 9a/1f/g97.5, M 4a/1f/g97.5, wcag=0] |
| `uni-jrnrvu-org` | [jrnrvu.org](https://jrnrvu.org/) | `in-uni` | `mixed` | `tier3-stress` | `active` | `r5-edu-global-mass` | Rajasthan Vidyapeeth University (India, in, htmlLang=pl) [R5-C: D 9a/8f/g62, M 6a/4f/g85.4, wcag=0] |
| `uni-mitindia-edu` | [www.mitindia.edu](https://www.mitindia.edu/) | `in-uni` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Madras Institute of Technology (India, in) [R5-C: D 15a/7f/g92, M 1a/0f/g100, wcag=0] |
| `uni-karunya-edu` | [www.karunya.edu](https://www.karunya.edu/) | `in-uni` | `en` | `tier3-stress` | `active` | `r5-edu-global-mass` | Karunya Institute Of Technology (India, in) [R5-C: D 16a/10f/g73.5, M 10a/7f/g84.5, wcag=0] |
| `uni-usu-edu-br` | [usu.edu.br](https://usu.edu.br/) | `latam-br` | `pt` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidade Santa Úrsula (Brazil, br, htmlLang=pt-BR) [R5-C: D 11a/0f/g100, M 1a/0f/g100, wcag=2] |
| `uni-uesc-br` | [www.uesc.br](https://www.uesc.br/) | `latam-br` | `pt` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidade Estadual de Santa Cruz (Brazil, br, htmlLang=pt-br) [R5-C: D 19a/1f/g94, M 9a/3f/g84.4, wcag=0] |
| `uni-puc-rio-br` | [www.puc-rio.br](https://www.puc-rio.br/) | `latam-br` | `pt` | `tier2-wild` | `active` | `r5-edu-global-mass` | Pontifícia Universidade Católica do Rio de Janeiro (Brazil, br, htmlLang=pt-br) [R5-C: D 11a/1f/g97.5, M 3a/1f/g97.5, wcag=0] |
| `uni-sek-net` | [sek.net](https://sek.net/) | `latam-other` | `es` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad Internacional SEK (Ecuador, latam_other, htmlLang=es-ES) [R5-C: D 6a/1f/g94, M 1a/0f/g100, wcag=1] |
| `uni-anahuac-mx` | [www.anahuac.mx](https://www.anahuac.mx/) | `latam-other` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad Anáhuac (Mexico, latam_other) [R5-C: D 11a/9f/g95.5, M 2a/0f/g100, wcag=0] |
| `uni-palermo-edu` | [www.palermo.edu](https://www.palermo.edu/) | `latam-other` | `es` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad de Palermo (Argentina, latam_other, htmlLang=es-AR) [R5-C: D 11a/1f/g97.5, M 4a/0f/g100, wcag=0] |
| `uni-udelmar-cl` | [www.udelmar.cl](https://www.udelmar.cl/) | `latam-other` | `es` | `tier2-wild` | `active` | `r5-edu-global-mass` | Universidad del Mar (Chile, latam_other, htmlLang=es-ES) [R5-C: D 4a/0f/g100, M 3a/0f/g100, wcag=0] |
| `uni-stamford-edu` | [www.stamford.edu](https://www.stamford.edu/) | `global-other` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | Stamford International University (Thailand, other_global, htmlLang=en-US) [R5-C: D 16a/8f/g66.5, M 7a/2f/g88, wcag=4] |
| `uni-usp-ph` | [www.usp.ph](https://www.usp.ph/) | `global-other` | `en` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Southern Philippines Foundation (Philippines, other_global) [R5-C: D 1a/0f/g100, M 1a/0f/g100, wcag=0] |
| `uni-udn-vn` | [www.udn.vn](https://www.udn.vn/) | `global-other` | `vi` | `tier2-wild` | `active` | `r5-edu-global-mass` | University of Da Nang (Vietnam, other_global, htmlLang=vi-VN) [R5-C: D 11a/0f/g100, M 5a/6f/g65.5, wcag=0] |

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

### 3.2 预检淘汰候选清单（`rejectedCandidates`，741）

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
| https://tegel.scania.com/ | `design-system` | playwright-http-403: blocked/rate-limited | `2026-12-23` |
| https://lightningchart.com/js-charts/ | `admin-dashboard` | playwright-http-403: blocked/rate-limited | `2026-12-23` |
| https://sveltestripe.com/ | `devtools-opensource` | http-429: Vercel Security Checkpoint | `2026-12-23` |
| https://atlassian.design/components/pragmatic-drag-and-drop/ | `devtools-opensource` | empty-or-tiny-html: 81B | `2026-12-23` |
| https://split.js.org/ | `design-system` | empty-or-tiny-html: 268B | `2026-12-23` |
| https://apitools.dev/json-schema-ref-parser/ | `devtools-opensource` | empty-or-tiny-html: 114B | `2026-12-23` |
| https://statejs.org/ | `devtools-opensource` | fetch-error: ERR_TLS_CERT_ALTNAME_INVALID | `2026-12-23` |
| https://github.johntantalo.com/graphjs/ | `devtools-opensource` | fetch-error: ENOTFOUND | `2026-12-23` |
| https://honojs.dev/ | `devtools-opensource` | fetch-error: ECONNRESET | `2026-12-23` |
| https://www.wixdesignsystem.com/ | `design-system` | fetch-error: timeout | `2026-12-23` |
| https://napi.rs/ | `devtools-opensource` | fetch-error: fetch failed | `2026-12-23` |
| https://www.remotion.dev/docs/motion-blur/api | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://electron-trpc.dev/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://primitives.solidjs.community/package/map | `devtools-opensource` | fetch-error: ECONNRESET | `2026-12-23` |
| https://ivylab.space/tooltip | `design-system` | fetch-error: ENOTFOUND | `2026-12-23` |
| https://alchemy.run/ | `devtools-opensource` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://graphql-config.com/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://www.nga.mil/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://pdfkit.org/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://vuestripe.com/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://www.digital.nsw.gov.au/digital-design-system | `design-system` | fetch-error: timeout | `2026-12-23` |
| https://v1.anvil.servicetitan.com/ | `design-system` | fetch-error: timeout | `2026-12-23` |
| https://flowbite-svelte.com/ | `design-system` | fetch-error: timeout | `2026-12-23` |
| https://strapi.io/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://svelteflow.dev/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://lwc.dev/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://developer.mescius.com/spreadjs | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://graphql-markdown.dev/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://payloadcms.com/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://rive.app/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://garden.zendesk.com/ | `design-system` | fetch-error: timeout | `2026-12-23` |
| https://babel.dev/docs/en/next/babel-helper-define-map | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://pdfme.com/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://conventional-changelog.js.org/presets/angular/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://skia-canvas.org/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://jqueryvalidation.org/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://tsup.egoist.dev/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://hexo.io/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://apexcharts.com/ | `admin-dashboard` | fetch-error: timeout | `2026-12-23` |
| https://www.fusioncharts.com/ | `admin-dashboard` | fetch-error: timeout | `2026-12-23` |
| https://uppy.io/ | `devtools-opensource` | fetch-error: timeout | `2026-12-23` |
| https://www.chntheatre.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.cupl.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.bucm.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.cqmu.edu.cn/ | `university` | scan-view-error:page.goto: net::ERR_EMPTY_RESPONSE at https://www.cqmu.edu.cn/ Call log:   - navigating to "https://www.cqmu.edu.cn/", waiting until "domcon | `2026-12-23` |
| https://www.cau.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.bjfu.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.snnu.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.henu.edu.cn/ | `university` | scan-view-error:HTTP 405 loading page | `2026-12-23` |
| https://www.cnu.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.um.edu.mo/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.seu.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.bjut.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.gzhu.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.utibet.edu.cn/ | `university` | scan-view-error:HTTP 403 loading page | `2026-12-23` |
| https://www.njust.edu.cn/ | `university` | scan-view-error:HTTP 400 loading page | `2026-12-23` |
| https://cqut.edu.cn/ | `university` | scan-view-error:HTTP 400 loading page | `2026-12-23` |
| https://www.cafa.edu.cn/ | `university` | probe-http-400 | `2026-12-23` |
| https://www.lzu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bfa.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cmu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bupt.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bjtu.edu.cn/ | `university` | probe-fetch-error:UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://www.njnu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.neau.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cdutcm.edu.cn/ | `university` | probe-fetch-error:UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://www.cdut.edu.cn/ | `university` | probe-fetch-error:ECONNREFUSED | `2026-12-23` |
| https://www.cityu.edu.mo/ | `university` | probe-fetch-error:UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://www.ahsdxy.ah.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bac.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.biti.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bjaeu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bjpeu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bjpu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.bjucmp.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cncnc.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cppsu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cpums.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cquc.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.csfu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.csru.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.csuep.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cun.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.cyc.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.dlmedu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.ecjtu.jx.cn/ | `university` | probe-fetch-error:ECONNREFUSED | `2026-12-23` |
| https://www.fimmu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.fjau.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.fspu.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.gdin.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.gsut.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.guangztc.edu.cn/ | `university` | probe-fetch-error:ENOTFOUND | `2026-12-23` |
| https://www.ucas.ac.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.caa.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.zjut.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.eduhk.hk/ | `university` | probe-timeout | `2026-12-23` |
| https://www.nccu.edu.tw/ | `university` | probe-timeout | `2026-12-23` |
| https://www.cqec.net.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.cqust.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.crtvu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.gxun.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.gzhtcm.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.gznu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.gzsums.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hainnu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hainu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hbu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hdpu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hebau.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hebmu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hebnu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hebust.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hebut.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.henannu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.henau.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.heuet.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hhit.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hhstu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hhuc.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hlaflru.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.hljcu.edu.cn/ | `university` | probe-timeout | `2026-12-23` |
| https://www.uci.edu/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.bristol.ac.uk/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.dur.ac.uk/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.gre.ac.uk/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://tu-dresden.de/ | `university` | [browser-scan-error] page.evaluate: SyntaxError: Invalid regular expression: /^matrix(/: Unterminated group at String.match (<anonymous>) at String.startsWith (https://tu-dresden.de/++plone++production/++unique++2 | `2026-12-23` |
| https://www.unige.ch/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.udg.edu/ca/ | `university` | [browser-scan-error] HTTP 500 loading page (HTTP 500) | `2026-12-23` |
| https://china.unsw.edu.au/ | `university` | Scope isolation: Greater China Chinese-language portal (china.unsw.edu.au) | `2026-12-23` |
| https://www.notredame.edu.au/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.otago.ac.nz/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.une.edu.au/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.ualberta.ca/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.rp.edu.sg/ | `university` | [browser-waf] HTTP 403 loading page (HTTP 403) | `2026-12-23` |
| https://www.findlay.edu/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.upenn.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF (varnish) | `2026-12-23` |
| https://www.umr.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.du.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF (varnish) | `2026-12-23` |
| https://utulsa.edu/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.utb.edu/ | `university` | [probe-rejected] Probe error: ERR_TLS_CERT_ALTNAME_INVALID | `2026-12-23` |
| https://www.athens.edu/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.umass.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF (cloudflare) | `2026-12-23` |
| https://www.mtsu.edu/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.csuglobal.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF (cloudfront) | `2026-12-23` |
| https://www.port.ac.uk/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.buck.ac.uk/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.dundee.ac.uk/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.newport.ac.uk/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.le.ac.uk/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.ex.ac.uk/ | `university` | [probe-rejected] Probe error: ERR_TLS_CERT_ALTNAME_INVALID | `2026-12-23` |
| https://www.beds.ac.uk/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.bton.ac.uk/ | `university` | [probe-rejected] Probe error: ERR_TLS_CERT_ALTNAME_INVALID | `2026-12-23` |
| https://www.glos.ac.uk/ | `university` | [probe-waf] HTTP 403 gate/WAF (cloudflare) | `2026-12-23` |
| https://www.glam.ac.uk/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.essex.ac.uk/ | `university` | [probe-rejected] Probe error: UNABLE_TO_GET_ISSUER_CERT_LOCALLY | `2026-12-23` |
| https://www.schillerlondon.ac.uk/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.kingston.ac.uk/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.tu-cottbus.de/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.siu-heidelberg.de/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.mu-luebeck.de/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.schillerstrasbourg.com/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.ceram.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.u-3mrs.fr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.unilim.fr/ | `university` | [probe-waf] HTTP 403 gate/WAF (unknown server) | `2026-12-23` |
| https://www.univ-lille3.fr/ | `university` | [probe-rejected] Probe error: CERT_HAS_EXPIRED | `2026-12-23` |
| https://www.una.an/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.eustatiusmed.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.unimaas.nl/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.stenden.com/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.fh-htachur.ch/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.phbern.ch/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.uiah.fi/ | `university` | [probe-rejected] Suspiciously short HTML (101 bytes, title="") | `2026-12-23` |
| https://www.nlh.no/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.karch.dk/ | `university` | [probe-rejected] Probe error: ERR_SSL_TLSV1_UNRECOGNIZED_NAME | `2026-12-23` |
| https://www.unistrapg.it/ | `university` | [probe-rejected] Probe error: UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://www.unime.it/ | `university` | [probe-rejected] HTTP 405 | `2026-12-23` |
| https://www.uninsubria.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.unito.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.unirc.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.unibg.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.unica.it/ | `university` | [probe-rejected] HTTP 405 | `2026-12-23` |
| https://www.unisi.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.unibs.it/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://web.ub.edu/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.schillermadrid.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.iuse.edu.es/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.deusto.es/ | `university` | [probe-waf] HTTP 403 gate/WAF (akamaighost) | `2026-12-23` |
| https://www.umh.es/ | `university` | [probe-waf] HTTP 403 gate/WAF (unknown) | `2026-12-23` |
| https://www.vsmu.sk/ | `university` | [probe-waf] HTTP 403 gate/WAF (random) | `2026-12-23` |
| https://www.u-air.ac.jp/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.oiuw.oiu.ac.jp/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.oiu.oiu.ac.jp/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.knct.ac.jp/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.chinju.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.gsnu.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.tnut.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.changwon.ac.kr/ | `university` | [probe-rejected] Suspiciously short HTML (77 bytes, title="") | `2026-12-23` |
| https://www.chonju-e.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.inchon-e.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.gntech.ac.kr/ | `university` | [probe-rejected] Suspiciously short HTML (380 bytes, title="") | `2026-12-23` |
| https://www.kyongju.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.ginue.ac.kr/ | `university` | [probe-rejected] Suspiciously short HTML (235 bytes, title="") | `2026-12-23` |
| https://www.nuch.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.taegu-e.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.samchok.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.cheju.ac.kr/ | `university` | [probe-rejected] Probe error: ERR_TLS_CERT_ALTNAME_INVALID | `2026-12-23` |
| https://www.chonbuk.ac.kr/ | `university` | [probe-waf] HTTP 403 gate/WAF (unknown server) | `2026-12-23` |
| https://www.cheju-e.ac.kr/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.uq.edu.au/ | `university` | [probe-rejected] Probe error: UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://www.uwa.edu.au/ | `university` | [probe-waf] HTTP 403 gate/WAF (cloudflare) | `2026-12-23` |
| https://www.nus.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.smu.edu.sg/ | `university` | [probe-waf] WAF/challenge pattern matched (_incapsula_resource, HTTP 200, title="") | `2026-12-23` |
| https://www.suss.edu.sg/ | `university` | [probe-waf] Cloudflare challenge header (challenge, HTTP 403) | `2026-12-23` |
| https://www.yale-nus.edu.sg/ | `university` | [probe-waf] WAF/challenge pattern matched (_incapsula_resource, HTTP 200, title="") | `2026-12-23` |
| https://www.singaporetech.edu.sg/ | `university` | [probe-waf] WAF/challenge pattern matched (_incapsula_resource, HTTP 200, title="") | `2026-12-23` |
| https://www.uniraj.org/ | `university` | [probe-rejected] Suspiciously short HTML (114 bytes, title="") | `2026-12-23` |
| https://www.uor.org/ | `university` | [probe-rejected] Suspiciously short HTML (114 bytes, title="") | `2026-12-23` |
| https://www.gitam.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF (cloudflare) | `2026-12-23` |
| https://www.itmindia.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.bharatividyapeeth.edu/ | `university` | [probe-rejected] Probe error: CERT_HAS_EXPIRED | `2026-12-23` |
| https://www.jammuvarsity.org/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.nitkkr.net/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://www.jadavpur.edu/ | `university` | [probe-rejected] Probe error: ENOTFOUND | `2026-12-23` |
| https://upe.poli.br/ | `university` | [probe-rejected] HTTP 500 | `2026-12-23` |
| https://www.brazcubas.br/ | `university` | [probe-waf] HTTP 403 gate/WAF (unknown server) | `2026-12-23` |
| https://www.unisa.br/ | `university` | [probe-waf] HTTP 403 gate/WAF (volt-adc) | `2026-12-23` |
| https://www.uvanet.br/ | `university` | [probe-waf] HTTP 403 gate/WAF (nginx) | `2026-12-23` |
| https://www.pucpr.br/ | `university` | [probe-rejected] HTTP 520 | `2026-12-23` |
| https://www.uor.edu/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.uor.edu | `2026-12-23` |
| https://www.uwsuper.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.uwm.edu/ | `university` | [probe-rejected] curl error: curl: (60) SSL: no alternative certificate subject name matches target host name | `2026-12-23` |
| https://www.uchaswv.edu/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.uchaswv.edu | `2026-12-23` |
| https://www.uchicago.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.umuc.edu/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.umuc.edu | `2026-12-23` |
| https://www.uncc.edu/ | `university` | [probe-rejected] curl error: curl: (60) SSL: no alternative certificate subject name matches target host name | `2026-12-23` |
| https://www.umich.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.umn.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.umc.edu/ | `university` | [probe-rejected] curl error: curl: (28) Resolving timed out after 5010 milliseconds | `2026-12-23` |
| https://www.sandiego.edu/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.sandiego.edu port 443 after 5009 ms: Timeout | `2026-12-23` |
| https://www.ucsd.edu/ | `university` | [probe-rejected] curl error: curl: (28) Resolving timed out after 5008 milliseconds | `2026-12-23` |
| https://www.ulm.edu/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.ulm.edu port 443 after 5011 ms: Timeout was | `2026-12-23` |
| https://www.kumc.edu/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.kumc.edu port 443 after 5011 ms: Timeout was | `2026-12-23` |
| https://www.ukc.ac.uk/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.ukc.ac.uk port 443 after 5005 ms: Timeout wa | `2026-12-23` |
| https://www.hope.ac.uk/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.hope.ac.uk port 443 after 5011 ms: Timeout w | `2026-12-23` |
| https://www.uni-speyer.de/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.uni-speyer.de port 443 after 5011 ms: Timeou | `2026-12-23` |
| https://www.univ-evry.fr/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.univ-evry.fr port 443 after 5011 ms: Timeout | `2026-12-23` |
| https://www.uoi.gr/ | `university` | [probe-rejected] curl error: curl: (60) SSL: no alternative certificate subject name matches target host name | `2026-12-23` |
| https://www.uws.edu.au/ | `university` | [probe-rejected] HTTP 406 | `2026-12-23` |
| https://www.unile.it/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.unile.it port 443 after 5011 ms: Timeout was | `2026-12-23` |
| https://www.ucam.edu/ | `university` | [probe-rejected] curl error: curl: (28) SSL connection timeout | `2026-12-23` |
| https://www.eit.edu.au/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.qut.edu.au/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.cqu.edu.au/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.aut.ac.nz/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.acu.edu.au/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.unican.es/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.unican.es port 443 after 5002 ms: Timeout wa | `2026-12-23` |
| https://www.vuw.ac.nz/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.truni.sk/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.truni.sk port 443 after 5011 ms: Timeout was | `2026-12-23` |
| https://www.hiu.ac.jp/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.hiu.ac.jp port 443 after 5004 ms: Timeout wa | `2026-12-23` |
| https://www.hit.ac.jp/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.hit.ac.jp port 443 after 5011 ms: Timeout wa | `2026-12-23` |
| https://www.chungnam.ac.kr/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.chungnam.ac.kr port 443 after 5011 ms: Timeo | `2026-12-23` |
| https://www.knua.ac.kr/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.knua.ac.kr port 443 after 5010 ms: Timeout w | `2026-12-23` |
| https://www.cnue.ac.kr/ | `university` | [probe-rejected] curl error: curl: (28) Resolving timed out after 5001 milliseconds | `2026-12-23` |
| https://www.kumoh.ac.kr/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.kumoh.ac.kr port 443 after 5002 ms: Timeout | `2026-12-23` |
| https://www.usc.edu.au/ | `university` | [probe-rejected] curl error: curl: (28) SSL connection timeout | `2026-12-23` |
| https://www.lincoln.ac.nz/ | `university` | [probe-rejected] curl error: curl: (28) SSL connection timeout | `2026-12-23` |
| https://www.uni-miskolc.hu/ | `university` | [probe-rejected] curl error: curl: (28) Operation timed out after 8000 milliseconds with 212422 bytes receive | `2026-12-23` |
| https://www.umoncton.ca/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.umoncton.ca port 443 after 5011 ms: Timeout | `2026-12-23` |
| https://www.cuslm.ca/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.cuslm.ca port 443 after 5004 ms: Timeout was | `2026-12-23` |
| https://www.unem.edu/ | `university` | [probe-rejected] curl error: curl: (60) SSL: no alternative certificate subject name matches target host name | `2026-12-23` |
| https://www.viu.edu.pa/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.viu.edu.pa | `2026-12-23` |
| https://www.udi.edu/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.udi.edu | `2026-12-23` |
| https://www.uvmnet.edu/ | `university` | [probe-rejected] HTTP 502 | `2026-12-23` |
| https://www.utdt.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.ujso.cl/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.ujso.cl | `2026-12-23` |
| https://www.uquebec.ca/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.uquebec.ca port 443 after 5003 ms: Timeout w | `2026-12-23` |
| https://www.iksvv.com/ | `university` | [probe-rejected] Suspiciously short HTML (20 bytes) | `2026-12-23` |
| https://www.ugm.cl/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.usls.edu/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.usls.edu | `2026-12-23` |
| https://www.upacifico.cl/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.msuiit.edu.ph/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.uojazeera.com/ | `university` | [probe-rejected] curl error: curl: (6) Could not resolve host: www.uojazeera.com | `2026-12-23` |
| https://www.apiu.edu/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.smarcos.br/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.smarcos.br port 443 after 5010 ms: Timeout w | `2026-12-23` |
| https://www.ugf.br/ | `university` | [probe-rejected] curl error: curl: (28) Resolving timed out after 5008 milliseconds | `2026-12-23` |
| https://www.ufrn.br/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.ufrn.br port 443 after 5007 ms: Timeout was | `2026-12-23` |
| https://www.ufs.br/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.ufs.br port 443 after 5001 ms: Timeout was r | `2026-12-23` |
| https://www.uowdubai.ac.ae/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.almaarifah.com/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.ub.edu.ph/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.ufrpe.br/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.ufrpe.br port 443 after 5008 ms: Timeout was | `2026-12-23` |
| https://www.uneb.br/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.uneb.br port 443 after 5006 ms: Timeout was | `2026-12-23` |
| https://www.uplb.edu.ph/ | `university` | [probe-waf] HTTP 403 gate/WAF | `2026-12-23` |
| https://www.uapar.edu/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.uapar.edu port 443 after 5011 ms: Timeout wa | `2026-12-23` |
| https://www.upou.org/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.upou.org port 443 after 5010 ms: Timeout was | `2026-12-23` |
| https://www.ufpb.br/ | `university` | [probe-rejected] curl error: curl: (28) Operation timed out after 8010 milliseconds with 196173 bytes receive | `2026-12-23` |
| https://www.columbus.edu/ | `university` | [probe-rejected] curl error: curl: (28) Connection timed out after 5007 milliseconds | `2026-12-23` |
| https://www.upmin.edu.ph/ | `university` | [probe-rejected] curl error: curl: (28) SSL connection timeout | `2026-12-23` |
| https://www.uovs.ac.za/ | `university` | [probe-rejected] curl error: curl: (28) Failed to connect to www.uovs.ac.za port 443 after 5009 ms: Timeout w | `2026-12-23` |
| https://www.ubaguio.edu/ | `university` | [probe-rejected] curl error: curl: (28) Operation timed out after 7239 milliseconds with 171403 bytes receive | `2026-12-23` |
| https://bitbox.swiss/ | `finance-travel` | Playwright 扫描 WAF/403 拦截 (HTTP 403) | `2026-12-23` |
| https://download.10jqka.com.cn/ths/mac | `finance-travel` | Playwright 扫描 WAF/403 拦截 (HTTP 403) | `2026-12-23` |
| https://www.amd.com/zh-cn.html | `retail-commerce` | Playwright 扫描失败: error | `2026-12-23` |
| https://www.gnucash.org/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://b612-font.com/ | `design-system` | http-403 | `2026-12-23` |
| https://vpntracker.com/ | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://member.ipmu.jp/yuji.tachikawa/MenuMetersElCapitan | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://skylum.com/aurorahdr | `design-system` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://intelliscapesolutions.com/apps/caffeine | `calculators-tools` | http-500 | `2026-12-23` |
| https://cloudash.dev/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.tableau.com/products/desktop | `admin-dashboard` | http-403 | `2026-12-23` |
| https://nextdns.io/ | `saas-pricing` | fetch-error: ECONNRESET | `2026-12-23` |
| https://www.smoothscroll.net/ | `calculators-tools` | tiny-body: 265B | `2026-12-23` |
| https://download.tescosw.cz/crypto/en | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://topnotch.app/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.tradingview.com/desktop | `admin-dashboard` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.tinymediamanager.org/ | `retail-commerce` | fetch-error: ECONNREFUSED | `2026-12-23` |
| https://swiftdialog.app/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://longbridge.com/ | `finance-travel` | fetch-error: ECONNRESET | `2026-12-23` |
| https://curseforge.overwolf.com/ | `saas-pricing` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://iina.io/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://loshadki.app/openin4 | `saas-pricing` | waf-body: OpenIn \| Loshadki Apps | `2026-12-23` |
| https://www.keka.io/ | `calculators-tools` | tiny-body: 244B | `2026-12-23` |
| https://www.navicat.com/products/navicat-data-modeler | `design-system` | fetch-error: UNABLE_TO_VERIFY_LEAF_SIGNATURE | `2026-12-23` |
| https://proton.me/lumo | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://get-scatter.com/ | `finance-travel` | fetch-error: ECONNRESET | `2026-12-23` |
| https://shop.ledger.com/pages/ledger-wallet | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.dash.org/ | `saas-pricing` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://strongvpn.com/vpn-apps/macos | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.dbklabs.com/clicker-for-netflix | `retail-commerce` | http-403 | `2026-12-23` |
| https://www.stashpad.com/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://terax.app/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.hidemyass.com/index.html | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://cdn.pwm.jumpcloud.com/web/download.html | `enterprise-tech` | tiny-body: 730B | `2026-12-23` |
| https://www.vbkr.com/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://shortcat.app/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.mysql.com/products/workbench | `devtools-opensource` | http-403 | `2026-12-23` |
| https://iplay.saltpi.cn/ | `retail-commerce` | fetch-error: ECONNRESET | `2026-12-23` |
| https://suite.trezor.io/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://shadowfax.app/niftyman | `calculators-tools` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://atomicwallet.io/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://epicbrowser.com/ | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.winxdvd.com/hd-video-converter-for-mac | `calculators-tools` | fetch-error: ECONNRESET | `2026-12-23` |
| https://litecoin.org/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://fiplab.com/apps/copyclip-for-mac | `calculators-tools` | http-520 | `2026-12-23` |
| https://onekey.so/ | `finance-travel` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.itau.com.br/computador | `finance-travel` | http-403 | `2026-12-23` |
| https://popsql.com/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://replit.com/ | `enterprise-tech` | http-403 | `2026-12-23` |
| https://quickbooks.intuit.com/desktop | `finance-travel` | fetch-error: ERR_HTTP2_STREAM_ERROR | `2026-12-23` |
| https://heyfocus.com/ | `saas-pricing` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://git.madhouse-project.org/algernon/riemann-c-client | `status-monitoring` | tiny-body: 372B | `2026-12-23` |
| https://ledger-cli.org/ | `finance-travel` | fetch-error: timeout-8s | `2026-12-23` |
| https://gmsh.info/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://sherlockproject.xyz/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.srtalliance.org/ | `devtools-opensource` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://nuand.com/ | `retail-commerce` | http-403 | `2026-12-23` |
| https://cowlark.com/wordgrinder | `saas-pricing` | http-403 | `2026-12-23` |
| https://www.coker.com.au/bonnie++ | `finance-travel` | fetch-error: timeout-8s | `2026-12-23` |
| https://neuralink.com/tsui | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://openmama.finos.org/ | `finance-travel` | fetch-error: timeout-8s | `2026-12-23` |
| https://chewing.im/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.polyml.org/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://kuma.io/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.rabbitmq.com/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://aerc-mail.org/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://7kfans.com/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://polynote.org/ | `admin-dashboard` | tiny-body: 374B | `2026-12-23` |
| https://tpo.pages.torproject.net/onion-services/onionprobe | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://ordinals.com/ | `finance-travel` | fetch-error: timeout-8s | `2026-12-23` |
| https://dbi.perl.org/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.envoyproxy.io/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.pixelbeat.org/programs/dvd-vr | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://pulsar.apache.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://mycorrhiza.wiki/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.mltframework.org/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.aitmpl.com/agents | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.quantlib.org/ | `finance-travel` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.genivia.com/products.html | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://cloudcustodian.io/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://epsilonrt.fr/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://kafka.apache.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://globstar.dev/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://musikcube.com/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://stepci.com/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.sonatype.com/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://firefox-source-docs.mozilla.org/testing/geckodriver | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://fabricmc.net/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://weaviate.io/developers/weaviate | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://templ.guide/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.navidrome.org/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://fluentbit.io/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://snyk.io/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://darcs.net/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.cjmweb.net/vbindiff | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://helix-db.com/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://sparse.wiki.kernel.org/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://flvmeta.com/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.nagios.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://angband.pl/termrec.html | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://slimtoolkit.org/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://gothenburgbitfactory.org/clog/docs | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.manim.community/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://dict.org/bin/Dict | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.eonet.ne.jp/~showtime/quasi88 | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.monitoring-plugins.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://libsodium.org/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://seaweedfs.com/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.finnie.org/software/2ping | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.thorvg.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.selenium.dev/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://csound.com/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://dtop.dev/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.bareos.com/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://roborev.io/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://meshery.io/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://tox.wiki/en/latest | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://freeciv.org/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.bettercap.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://opensca.xmirror.cn/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://deployer.org/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://geoff.greer.fm/fsevents | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://graphite.sil.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://zim-wiki.org/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://audacious-media-player.org/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.ospray.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://virtualenv.pypa.io/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.localstack.cloud/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://cihar.com/software/enca | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.libvolk.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.httrack.com/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://pachi.or.cz/ | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://byteman.jboss.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.nushell.sh/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://securityresearch.google/magika | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://packaging.pypa.io/ | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://dev.opencascade.org/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://kore.io/ | `saas-pricing` | fetch-error: ERR_SSL_TLSV1_ALERT_DECODE_ERROR | `2026-12-23` |
| https://www.acme.com/software/phoon | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://docs.kubelinter.io/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://mattmahoney.net/dc/zpaq.html | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.lcdf.org/gifsicle | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://hevea.inria.fr/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.retrodev.com/blastem | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.nagios-plugins.org/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://joeyh.name/code/moreutils | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://wiki.linuxfoundation.org/networking/iproute2 | `calculators-tools` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://regldg.com/ | `saas-pricing` | fetch-error: EHOSTUNREACH | `2026-12-23` |
| https://libcec.pulse-eight.com/ | `retail-commerce` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.aelius.com/njh/rdate | `devtools-opensource` | http-403 | `2026-12-23` |
| https://www.tinc-vpn.org/ | `enterprise-tech` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://www.agner.org/optimize | `calculators-tools` | fetch-error: timeout-8s | `2026-12-23` |
| https://meli-email.org/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://lib.openmpt.org/libopenmpt | `retail-commerce` | fetch-error: timeout-8s | `2026-12-23` |
| https://x-cmd.com/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://katagotraining.org/ | `devtools-opensource` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://convox.com/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://wrapper.tanukisoftware.com/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://ttys3.dev/ | `status-monitoring` | http-503 | `2026-12-23` |
| https://knurling.ferrous-systems.com/ | `status-monitoring` | fetch-error: timeout-8s | `2026-12-23` |
| https://spider.cloud/crates | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://man.exherbo.org/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://tokei.rs/ | `devtools-opensource` | fetch-error: ENOTFOUND | `2026-12-23` |
| https://opensearch.org/docs/latest | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://gtk-rs.org/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://kubeflow.org/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://connectrpc.com/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.skylinenet.net/ | `retail-commerce` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://www.ubs.com/ | `finance-travel` | http-403 | `2026-12-23` |
| https://itopia.com/itopia-spaces | `saas-pricing` | http-404 | `2026-12-23` |
| https://kcl-lang.io/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://jina.ai/reader | `saas-pricing` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://marimo.io/ | `admin-dashboard` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.masterclass.com/ | `retail-commerce` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://www.nasdaq.com/ | `finance-travel` | fetch-error: ERR_HTTP2_STREAM_ERROR | `2026-12-23` |
| https://www.yahoo.com/ | `retail-commerce` | http-403 | `2026-12-23` |
| https://browser-use.com/ | `saas-pricing` | fetch-error: timeout-8s | `2026-12-23` |
| https://dragonflydb.io/ | `devtools-opensource` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.bigchaindb.com/ | `devtools-opensource` | fetch-error: ENOTFOUND | `2026-12-23` |
| https://open.spotify.com/ | `design-system` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://holmesgpt.dev/ | `status-monitoring` | tiny-body: 374B | `2026-12-23` |
| https://seatunnel.apache.org/ | `design-system` | fetch-error: UND_ERR_CONNECT_TIMEOUT | `2026-12-23` |
| https://memphis.dev/ | `design-system` | fetch-error: ENOTFOUND | `2026-12-23` |
| https://cubefs.io/ | `enterprise-tech` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.steadybit.com/ | `status-monitoring` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://www.matrixx.com/ | `design-system` | http-403 | `2026-12-23` |
| https://hazelcast.com/open-source-projects | `devtools-opensource` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://www.k8gb.io/ | `enterprise-tech` | tiny-body: 374B | `2026-12-23` |
| https://artifacthub.io/ | `enterprise-tech` | fetch-error: ECONNRESET | `2026-12-23` |
| https://new.reslv.io/blogs/empowering-enterprises-with-kubernetes | `status-monitoring` | http-503 | `2026-12-23` |
| https://epsilla.com/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://fluvio.io/ | `design-system` | fetch-error: timeout-8s | `2026-12-23` |
| https://www.flatcar.org/ | `enterprise-tech` | fetch-error: ECONNRESET | `2026-12-23` |
| https://www.marqo.ai/ | `design-system` | waf-body: Marqo \| AI Ecommerce Search & Product Discovery Platform | `2026-12-23` |
| https://www.intersystems.com/products/intersystems-iris | `devtools-opensource` | http-403 | `2026-12-23` |
| https://lovable.dev/ | `devtools-opensource` | waf-header: http-403 (challenge) | `2026-12-23` |
| https://www.pachyderm.com/ | `design-system` | fetch-error: ENOTFOUND | `2026-12-23` |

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
