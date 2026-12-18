<!-- AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY. -->
<!-- Single Source of Truth: docs/corpus/sites.json -->
<!-- Regenerate via: node scripts/sync-corpus-doc.mjs -->

# 线上真实网站测试语料库（Online Site Corpus）

> 本文件由 [`scripts/sync-corpus-doc.mjs`](../scripts/sync-corpus-doc.mjs) 从单一真源 [`docs/corpus/sites.json`](./corpus/sites.json) 自动生成，请勿直接手工修改。

- **语料版本**：`v1.0.0` · **更新日期**：`2026-12-19`
- **已入库站点**：**189** 站（其中可正常扫描 `active`：**176** 站；已记录 WAF/拦截边界样本 `blocked-waf`：**13** 站；限流 `rate-limited`：**0** 站）
- **语言与脚本覆盖**：**10** 类语言标识（含 **5** 个 RTL 从右向左布局站点：`ar` / `he` / `fa`）
- **预检避坑清单**：**26** 个未入库被拦截/超时候选 URL（与已入库站点严格去重隔离）

## 1. 语料总览统计

### 1.1 按分类分布（Category）

| 分类 ID | 说明 | 总站点数 | Active | Blocked/Limited | 占比 |
|---|---|---:|---:|---:|---:|
| [`design-system`](#category-design-system) | 设计系统与组件库 (Design Systems & Component Libraries) | 29 | 29 | 0 | 15.3% |
| [`admin-dashboard`](#category-admin-dashboard) | 后台管理与 BI 看板 (Admin Panels & BI Dashboards) | 14 | 14 | 0 | 7.4% |
| [`devtools-opensource`](#category-devtools-opensource) | 开发工具与开源生态 (DevTools, Docs & Open-Source Portals) | 29 | 28 | 1 | 15.3% |
| [`saas-pricing`](#category-saas-pricing) | SaaS 官网与定价页 (SaaS Landings & Pricing Pages) | 9 | 9 | 0 | 4.8% |
| [`enterprise-tech`](#category-enterprise-tech) | 科技大厂与企业官网 (Tech Giants & Enterprise Portals) | 19 | 17 | 2 | 10.1% |
| [`retail-commerce`](#category-retail-commerce) | 消费零售与品牌电商 (Retail & Consumer Brands) | 6 | 6 | 0 | 3.2% |
| [`finance-travel`](#category-finance-travel) | 金融支付与航旅物流 (Finance, Logistics & Travel) | 11 | 11 | 0 | 5.8% |
| [`university`](#category-university) | 国内外高校门户 (Universities) | 23 | 20 | 3 | 12.2% |
| [`gov-public-research`](#category-gov-public-research) | 政务、博物馆与科研机构 (Gov, Public & Research Institutions) | 22 | 16 | 6 | 11.6% |
| [`news-media`](#category-news-media) | 新闻媒体与科技资讯 (News & Tech Media) | 16 | 15 | 1 | 8.5% |
| [`knowledge-community`](#category-knowledge-community) | 百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds) | 11 | 11 | 0 | 5.8% |

### 1.2 按语言与书写方向分布（Language & RTL）

| 语言 | 书写方向 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| English (`en`) | LTR | 134 | 123 | 70.9% |
| 中文 (`zh`) | LTR | 37 | 37 | 19.6% |
| Deutsch (`de`) | LTR | 4 | 3 | 2.1% |
| 한국어 (`ko`) | LTR | 4 | 4 | 2.1% |
| العربية (`ar`, RTL) | **RTL** | 3 | 2 | 1.6% |
| 日本語 (`ja`) | LTR | 2 | 2 | 1.1% |
| 多语/地理定向 (`mixed`) | LTR | 2 | 2 | 1.1% |
| فارسی (`fa`, RTL) | **RTL** | 1 | 1 | 0.5% |
| Français (`fr`) | LTR | 1 | 1 | 0.5% |
| עברית (`he`, RTL) | **RTL** | 1 | 1 | 0.5% |

### 1.3 按分层分布（Tier）

| Tier | 说明 | 站点数 | Active | 占比 |
|---|---|---:|---:|---:|
| `tier0-golden` | Tier 0 · 黄金基线 (Golden Baseline) | 5 | 5 | 2.6% |
| `tier1-structured` | Tier 1 · 结构化应用与组件 (Structured Apps & UI Kits) | 35 | 35 | 18.5% |
| `tier2-wild` | Tier 2 · 真实公网站点 (Wild Production Sites) | 119 | 107 | 63.0% |
| `tier3-stress` | Tier 3 · 压力与边界样本 (Stress: Shadow DOM / RTL / Dense) | 30 | 29 | 15.9% |

### 1.4 按采集来源批次分布（Discovery Batch）

| 来源批次 | 说明 | 站点数 | Active |
|---|---|---:|---:|
| `baseline-2026-12-19` | 首批基准语料 (`baseline-2026-12-19`) | 20 | 20 |
| `swe2-wild-2026-12-19` | 多元公网实扫 (`swe2-wild-2026-12-19`) | 24 | 23 |
| `hunter-a-cn` | Hunter A · 中文全景 (`hunter-a-cn`) | 30 | 30 |
| `hunter-b-biz` | Hunter B · 全球商业/SaaS/零售 (`hunter-b-biz`) | 30 | 28 |
| `hunter-c-apps` | Hunter C · 开源后台/设计系统/WC (`hunter-c-apps`) | 32 | 32 |
| `hunter-d-global` | Hunter D · 全球高校/科研/媒体/RTL (`hunter-d-global`) | 53 | 43 |

## 2. 分目录站点清单

<a id="category-design-system"></a>

### 设计系统与组件库 (Design Systems & Component Libraries)（29）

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

<a id="category-admin-dashboard"></a>

### 后台管理与 BI 看板 (Admin Panels & BI Dashboards)（14）

开源后台模板、数据表格与分析仪表盘。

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

<a id="category-devtools-opensource"></a>

### 开发工具与开源生态 (DevTools, Docs & Open-Source Portals)（29）

编程语言官网、开发文档、包注册表与在线交互开发工具。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `github-docs` | [docs.github.com](https://docs.github.com/en) | `docs-portal` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | GitHub Docs English portal clean baseline [R1: D 13a/1f, M 6a/2f] |
| `devdocs` | [devdocs.io](https://devdocs.io/css/grid) | `interactive-dev-tool` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | DevDocs CSS Grid 文档; subpath rendered 404 SPA shell in R1 [R1: D 4a/0f, M 4a/0f] |
| `transform-tools` | [transform.tools](https://transform.tools/json-to-typescript) | `interactive-dev-tool` | `en` | `tier1-structured` | `active` | `hunter-c-apps` | Transform.tools JSON->TS 转换器 [R1: D 13a/5f, M 8a/1f] |
| `crates-io` | [crates.io](https://crates.io/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | crates.io Rust package registry [R1: D 9a/1f, M 6a/1f] |
| `freebsd` | [www.freebsd.org](https://www.freebsd.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `hunter-d-global` | FreeBSD Project homepage [R1: D 10a/0f, M 7a/0f] |
| `github-features` | [github.com](https://github.com/features) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | GitHub Features marketing page [R1: D 11a/2f, M 6a/0f] |
| `gnu-org` | [www.gnu.org](https://www.gnu.org/) | `language-os-portal` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `golang` | [go.dev](https://go.dev/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Go dev portal [R1: D 5a/0f, M 5a/1f] |
| `homebrew` | [brew.sh](https://brew.sh/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Homebrew; simple portal [R1: D 6a/2f, M 6a/1f] |
| `mdn` | [developer.mozilla.org](https://developer.mozilla.org/en-US) | `docs-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | MDN docs portal [R1: D 13a/2f, M 6a/2f] |
| `metacpan` | [metacpan.org](https://metacpan.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | MetaCPAN Perl package search [R1: D 2a/0f, M 3a/0f] |
| `packagist` | [packagist.org](https://packagist.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Packagist PHP Composer registry [R1: D 7a/2f, M 6a/0f] |
| `pkg-go-dev` | [pkg.go.dev](https://pkg.go.dev/) | `package-registry` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Go Packages registry [R1: D 3a/0f, M 3a/1f] |
| `playwright` | [playwright.dev](https://playwright.dev/) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | Playwright testing framework landing page [R1: D 7a/0f, M 6a/0f] |
| `pypi` | [pypi.org](https://pypi.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | PyPI; minimal page (low-atom baseline sample) [R1: D 3a/1f, M 4a/1f] |
| `python` | [www.python.org](https://www.python.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Python.org portal; dropdown nav [R1: D 15a/8f, M 3a/1f] |
| `qwen` | [qwen.ai](https://qwen.ai/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Qwen [R1: D 9a/1f, M 8a/2f] |
| `rubygems` | [rubygems.org](https://rubygems.org/) | `package-registry` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | RubyGems; package registry [R1: D 5a/4f, M 4a/2f] |
| `rust` | [www.rust-lang.org](https://www.rust-lang.org/) | `language-os-portal` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Rust language portal [R1: D 5a/0f, M 5a/0f] |
| `tidb-docs` | [docs.pingcap.com](https://docs.pingcap.com/zh/tidb/stable) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | TiDB 产品文档 / TiDB 文档中心 [R1: D 6a/1f, M 7a/0f] |
| `vite` | [vite.dev](https://vite.dev/) | `devtools-landing` | `en` | `tier2-wild` | `active` | `baseline-2026-12-19` | Vite frontend tooling landing page [R1: D 10a/1f, M 2a/1f] |
| `vitejs-cn` | [vitejs.cn](https://vitejs.cn/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Vue 生态圈中文导航站 / 发现 Vue 生态系统中最好的框架、UI 库、工具和构建工具 [R1: D 47a/3f, M 26a/5f] |
| `vuejs-cn` | [cn.vuejs.org](https://cn.vuejs.org/) | `docs-portal` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | Vue.js - 渐进式 JavaScript 框架 / Vue.js [R1: D 14a/7f, M 8a/7f] |
| `archlinux` | [archlinux.org](https://archlinux.org/) | `language-os-portal` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Arch Linux minimal portal [R1: D 6a/2f, M 6a/2f] |
| `bundlephobia` | [bundlephobia.com](https://bundlephobia.com/package/react-dom) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Bundlephobia 包体积分析 [R1: D 1a/0f, M 0a/0f] |
| `caniuse` | [caniuse.com](https://caniuse.com/css-grid) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | CanIUse 特性支持表 [R1: D 1a/0f, M 2a/0f] |
| `debian` | [www.debian.org](https://www.debian.org/) | `language-os-portal` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Debian classic dense OS homepage [R1: D 12a/6f, M 8a/4f] |
| `infoq-cn` | [www.infoq.cn](https://www.infoq.cn/) | `docs-portal` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | InfoQ - 促进软件开发及相关领域知识与创新的传播-极客邦; 0 atoms & empty title in R1; verify SPA hydration vs anti-bot [R1: D 0a/0f, M 0a/0f] |
| `regex101` | [regex101.com](https://regex101.com/) | `interactive-dev-tool` | `en` | `tier3-stress` | `active` | `hunter-c-apps` | Regex101 正则交互工具 [R1: D 1a/0f, M 1a/1f] |

<a id="category-saas-pricing"></a>

### SaaS 官网与定价页 (SaaS Landings & Pricing Pages)（9）

高复杂度 B2B SaaS 落地页与多档位定价对比表。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `datadog-pricing` | [www.datadoghq.com](https://www.datadoghq.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Datadog multi-product pricing page [R1: D 5a/1f, M 12a/1f] |
| `figma-pricing` | [www.figma.com](https://www.figma.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Figma plans & pricing page [R1: D 4a/0f, M 4a/1f] |
| `fly-io` | [fly.io](https://fly.io/) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Fly.io cloud VM homepage [R1: D 6a/5f, M 2a/0f] |
| `linear` | [linear.app](https://linear.app/) | `saas-landing` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Linear; modern SaaS landing [R1: D 9a/0f, M 4a/1f] |
| `notion-pricing` | [www.notion.com](https://www.notion.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Notion pricing plans page [R1: D 27a/2f, M 13a/1f] |
| `posthog-pricing` | [posthog.com](https://posthog.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | PostHog interactive pricing page [R1: D 20a/8f, M 14a/5f] |
| `resend-pricing` | [resend.com](https://resend.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Resend email API pricing page [R1: D 8a/5f, M 1a/0f] |
| `supabase-pricing` | [supabase.com](https://supabase.com/pricing) | `saas-pricing` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Supabase pricing page [R1: D 21a/4f, M 5a/0f] |
| `vercel` | [vercel.com](https://vercel.com/) | `saas-landing` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Vercel dark marketing page [R1: D 8a/3f, M 2a/0f] |

<a id="category-enterprise-tech"></a>

### 科技大厂与企业官网 (Tech Giants & Enterprise Portals)（19）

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

<a id="category-retail-commerce"></a>

### 消费零售与品牌电商 (Retail & Consumer Brands)（6）

跨国零售、汽车与消费品品牌主页。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `gap` | [www.gap.com](https://www.gap.com/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Gap US apparel storefront [R1: D 1a/0f, M 1a/0f] |
| `ikea` | [www.ikea.com](https://www.ikea.com/us/en) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | IKEA US retail homepage [R1: D 2a/0f, M 2a/0f] |
| `muji-us` | [www.muji.us](https://www.muji.us/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | MUJI USA retail homepage [R1: D 6a/1f, M 3a/4f] |
| `nintendo-us` | [www.nintendo.com](https://www.nintendo.com/us) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Nintendo US official store & portal [R1: D 4a/1f, M 7a/6f] |
| `samsung-us` | [www.samsung.com](https://www.samsung.com/us) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Samsung US consumer electronics homepage [R1: D 3a/2f, M 2a/2f] |
| `toyota-us` | [www.toyota.com](https://www.toyota.com/) | `global-retail` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Toyota US automotive homepage [R1: D 6a/1f, M 3a/1f] |

<a id="category-finance-travel"></a>

### 金融支付与航旅物流 (Finance, Logistics & Travel)（11）

跨境支付、银行、铁路/航空与物流服务网站。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `adyen` | [www.adyen.com](https://www.adyen.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Adyen enterprise payments platform [R1: D 5a/0f, M 5a/1f] |
| `airchina` | [www.airchina.com.cn](https://www.airchina.com.cn/) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国国际航空公司-飞机票查询预订_航班查询_最新打折特价机票 [R1: D 2a/0f, M 2a/1f] |
| `cmbchina` | [www.cmbchina.com](https://www.cmbchina.com/) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 一网通主页 -- 招商银行官方网站 [R1: D 1a/1f, M 0a/1f] |
| `fedex` | [www.fedex.com](https://www.fedex.com/en-us/home.html) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | FedEx US logistics portal [R1: D 2a/5f, M 2a/3f] |
| `plaid` | [plaid.com](https://plaid.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Plaid fintech infrastructure homepage [R1: D 6a/2f, M 3a/0f] |
| `sf-express` | [www.sf-express.com](https://www.sf-express.com/chn/sc) | `cn-life-finance` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 顺丰官网/一路相伴 不负所托 [R1: D 6a/1f, M 7a/0f] |
| `stripe` | [stripe.com](https://stripe.com/) | `global-fintech-logistics` | `mixed` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Stripe; geo-redirects to /jp from this network (locale variant sample) [R1: D 7a/1f, M 4a/0f] |
| `toss` | [toss.im](https://toss.im/) | `global-fintech-logistics` | `ko` | `tier2-wild` | `active` | `hunter-b-biz` | Toss (토스) Korean fintech homepage [R1: D 4a/0f, M 1a/0f] |
| `wise` | [wise.com](https://wise.com/) | `global-fintech-logistics` | `en` | `tier2-wild` | `active` | `hunter-b-biz` | Wise international transfers homepage (geo-localized JP/EN) [R1: D 7a/4f, M 6a/3f] |
| `12306` | [www.12306.cn](https://www.12306.cn/index) | `cn-life-finance` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 中国铁路12306网站 [R1: D 8a/0f, M 8a/1f] |
| `sbb` | [www.sbb.ch](https://www.sbb.ch/en) | `global-fintech-logistics` | `en` | `tier3-stress` | `active` | `hunter-b-biz` | SBB Swiss Federal Railways (0 atoms & empty title in R1; verify hydration) [R1: D 0a/0f, M 0a/0f] |

<a id="category-university"></a>

### 国内外高校门户 (Universities)（23）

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

<a id="category-gov-public-research"></a>

### 政务、博物馆与科研机构 (Gov, Public & Research Institutions)（22）

政府门户、国际组织、博物馆、图书馆与科研机构官网。

| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |
|---|---|---|---|---|---|---|---|
| `gov-uk` | [www.gov.uk](https://www.gov.uk/) | `gov-public` | `en` | `tier0-golden` | `active` | `baseline-2026-12-19` | GOV.UK national portal clean baseline [R1: D 8a/0f, M 8a/0f] |
| `arxiv` | [arxiv.org](https://arxiv.org/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | arXiv scientific preprint archive [R1: D 8a/1f, M 7a/1f] |
| `britishmuseum` | [www.britishmuseum.org](https://www.britishmuseum.org/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | Cloudflare challenge ("Just a moment...") |
| `bund` | [www.bund.de](https://www.bund.de/) | `gov-public` | `de` | `tier2-wild` | `active` | `hunter-d-global` | German Federal Portal (bund.de) [R1: D 0a/0f, M 0a/0f] |
| `cern` | [home.cern](https://home.cern/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | CERN particle physics organization homepage [R1: D 7a/2f, M 0a/0f] |
| `dpm` | [www.dpm.org.cn](https://www.dpm.org.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 故宫博物院 [R1: D 2a/1f, M 3a/0f] |
| `esa` | [www.esa.int](https://www.esa.int/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | European Space Agency homepage [R1: D 12a/1f, M 6a/2f] |
| `fsf` | [www.fsf.org](https://www.fsf.org/) | `gov-public` | `en` | `tier2-wild` | `blocked-waf` | `swe2-wild-2026-12-19` | Connection reset (net::ERR_CONNECTION_CLOSED in headless Chromium) |
| `govcn` | [www.gov.cn](https://www.gov.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国政府网_中央人民政府门户网站 [R1: D 6a/2f, M 0a/1f] |
| `louvre` | [www.louvre.fr](https://www.louvre.fr/en) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | Musée du Louvre English official site [R1: D 3a/0f, M 3a/0f] |
| `metmuseum` | [www.metmuseum.org](https://www.metmuseum.org/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | The Metropolitan Museum of Art homepage [R1: D 10a/0f, M 3a/0f] |
| `mozilla` | [www.mozilla.org](https://www.mozilla.org/en-US) | `gov-public` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | Mozilla homepage; nonprofit [R1: D 3a/0f, M 5a/2f] |
| `nasa` | [www.nasa.gov](https://www.nasa.gov/) | `gov-public` | `en` | `tier2-wild` | `active` | `swe2-wild-2026-12-19` | NASA; gov agency, heavy imagery [R1: D 7a/0f, M 3a/0f] |
| `nlc` | [www.nlc.cn](https://www.nlc.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 中国国家图书馆 · 中国国家数字图书馆 · 国家典籍博物馆 [R1: D 3a/4f, M 2a/1f] |
| `noaa` | [www.noaa.gov](https://www.noaa.gov/) | `research-museum` | `en` | `tier2-wild` | `active` | `hunter-d-global` | NOAA US atmospheric & oceanic agency [R1: D 4a/2f, M 4a/2f] |
| `pubmed` | [pubmed.ncbi.nlm.nih.gov](https://pubmed.ncbi.nlm.nih.gov/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | NCBI PubMed; HTTP 403 in headless Chromium |
| `stats` | [www.stats.gov.cn](https://www.stats.gov.cn/) | `cn-gov-public` | `zh` | `tier2-wild` | `active` | `hunter-a-cn` | 国家统计局 [R1: D 2a/1f, M 0a/1f] |
| `un` | [www.un.org](https://www.un.org/en) | `gov-public` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | HTTP 403 Forbidden in headless Chromium |
| `usgs` | [www.usgs.gov](https://www.usgs.gov/) | `research-museum` | `en` | `tier2-wild` | `blocked-waf` | `hunter-d-global` | CloudFront 403 ("ERROR: The request could not be satisfied") |
| `who` | [www.who.int](https://www.who.int/) | `gov-public` | `en` | `tier2-wild` | `active` | `hunter-d-global` | World Health Organization homepage [R1: D 2a/0f, M 8a/1f] |
| `chnmuseum` | [www.chnmuseum.cn](https://www.chnmuseum.cn/) | `cn-gov-public` | `zh` | `tier3-stress` | `active` | `hunter-a-cn` | 中国国家博物馆官方网站; 0 atoms in R1 (hero/banner or dynamic DOM stress) [R1: D 0a/0f, M 0a/0f] |
| `un-ar` | [www.un.org](https://www.un.org/ar) | `gov-public` | `ar` (RTL) | `tier3-stress` | `blocked-waf` | `hunter-d-global` | Arabic UN portal; HTTP 403 Forbidden in headless Chromium |

<a id="category-news-media"></a>

### 新闻媒体与科技资讯 (News & Tech Media)（16）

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

<a id="category-knowledge-community"></a>

### 百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds)（11）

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
| `ar-wikipedia` | [ar.wikipedia.org](https://ar.wikipedia.org/) | `encyclopedia` | `ar` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Arabic Wikipedia main page (RTL) [R1: D 17a/5f, M 5a/0f] |
| `craigslist-sf` | [sfbay.craigslist.org](https://sfbay.craigslist.org/) | `classifieds-dense` | `en` | `tier3-stress` | `active` | `hunter-d-global` | Craigslist SF ultra-dense link classifieds (mobile pill burst stress) [R1: D 16a/17f, M 9a/14f] |
| `fa-wikipedia` | [fa.wikipedia.org](https://fa.wikipedia.org/) | `encyclopedia` | `fa` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Persian Wikipedia main page (RTL) [R1: D 11a/1f, M 0a/0f] |
| `he-wikipedia` | [he.wikipedia.org](https://he.wikipedia.org/) | `encyclopedia` | `he` (RTL) | `tier3-stress` | `active` | `hunter-d-global` | Hebrew Wikipedia main page (RTL) [R1: D 16a/2f, M 2a/0f] |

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

### 3.2 预检淘汰候选清单（`rejectedCandidates`，26）

| URL | 分类 | 淘汰原因 | 记录日期 |
|---|---|---|---|
| https://demo.geeker-admin.com/ | `admin-dashboard` | 预检连接超时 (000 TIMEOUT) | `2026-12-19` |
| https://demo.requiem.bib.sh/ | `admin-dashboard` | 预检连接超时 (000 TIMEOUT) | `2026-12-19` |
| https://demos.themeselection.com/materio-vuetify-vuejs-admin-template-free | `admin-dashboard` | HTTP 403 (预检被 WAF 拦截，未绕过) | `2026-12-19` |
| https://about.gitlab.com/ | `devtools-opensource` | curl timeout | `2026-12-19` |
| https://codeberg.org/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://hub.docker.com/ | `devtools-opensource` | curl timeout | `2026-12-19` |
| https://mvnrepository.com/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://sourceforge.net/ | `devtools-opensource` | curl 403 | `2026-12-19` |
| https://www.npmjs.com/ | `devtools-opensource` | curl 403 (Cloudflare) | `2026-12-19` |
| https://www.oschina.net/ | `devtools-opensource` | timeout | `2026-12-19` |
| https://duckduckgo.com/ | `enterprise-tech` | curl timeout | `2026-12-19` |
| https://www.gree.com.cn/ | `enterprise-tech` | timeout | `2026-12-19` |
| https://www.haier.com/cn | `enterprise-tech` | redirect-chain (302 unresolved) | `2026-12-19` |
| https://www.nio.cn/ | `enterprise-tech` | 403-waf (HTTP 567) | `2026-12-19` |
| https://pages.ctrip.com/commerce/promote/2018/brand/brandstory | `finance-travel` | 404 | `2026-12-19` |
| https://archive.org/ | `gov-public-research` | SSL_ERROR_SYSCALL to curl | `2026-12-19` |
| https://www.bjguancheng.gov.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://www.gugong.org.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://www.w3.org/ | `gov-public-research` | curl 403 for homepage | `2026-12-19` |
| https://www.wchscu.cn/ | `gov-public-research` | timeout | `2026-12-19` |
| https://smithsonianmag.com/ | `news-media` | curl 403 | `2026-12-19` |
| https://www.huxiu.com/ | `news-media` | 405-method-not-allowed | `2026-12-19` |
| https://news.ycombinator.com/ | `knowledge-community` | SSL_ERROR_SYSCALL to curl (network block) | `2026-12-19` |
| https://stackoverflow.com/ | `knowledge-community` | curl 403 | `2026-12-19` |
| https://www.producthunt.com/ | `knowledge-community` | curl 403 (Cloudflare) | `2026-12-19` |
| https://www.wikiwand.com/ | `knowledge-community` | curl SSL error | `2026-12-19` |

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
