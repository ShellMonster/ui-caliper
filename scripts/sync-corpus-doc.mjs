#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_JSON_PATH = path.join(REPO_ROOT, 'docs', 'corpus', 'sites.json');
const DEFAULT_MD_PATH = path.join(REPO_ROOT, 'docs', 'ONLINE_SITE_CORPUS.md');

export const VALID_TIERS = [
  'tier0-golden',
  'tier1-structured',
  'tier2-wild',
  'tier3-stress',
];

export const VALID_STATUSES = [
  'active',
  'blocked-waf',
  'rate-limited',
];

export const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

export const CATEGORY_META = {
  'design-system': {
    label: '设计系统与组件库 (Design Systems & Component Libraries)',
    description: '主流组件库文档、企业设计系统、Web Components 与 Storybook 示例',
  },
  'admin-dashboard': {
    label: '后台管理与 BI 看板 (Admin Panels, Data Grids & BI Dashboards)',
    description: '开源后台模板、企业级数据表格、图表库示例与分析仪表盘',
  },
  'devtools-opensource': {
    label: '开发工具与开源生态 (DevTools, Docs & Open-Source Portals)',
    description: '编程语言官网、开发文档、包注册表与在线交互开发工具',
  },
  'status-monitoring': {
    label: '服务状态与可观测性看板 (Status Pages & Monitoring)',
    description: '云服务与 AI 平台实时状态页、组件可用性矩阵与运维监控面板',
  },
  'data-leaderboards': {
    label: '行情数据、基准评测与排行榜 (Market Data, Benchmarks & Leaderboards)',
    description: '金融行情汇率表、宏观数据探索器、硬件/模型基准测试与体育电竞榜单',
  },
  'saas-pricing': {
    label: 'SaaS 官网与定价页 (SaaS Landings & Pricing Pages)',
    description: '高复杂度 B2B SaaS 落地页与多档位定价对比表',
  },
  'auth-forms': {
    label: '登录认证、表单与配置器 (Auth, Contact, Configurators & Checkout Forms)',
    description: '登录认证页、多栏结账表单、企业联系表单、预约与云定价配置器等强交互功能内页',
  },
  'calculators-tools': {
    label: '交互式计算器与实用工具 (Interactive Calculators & Utility Tools)',
    description: '房贷/税费/日期/单位换算等高密度输入与实时反馈表单工具页',
  },
  'enterprise-tech': {
    label: '科技大厂与企业官网 (Tech Giants & Enterprise Portals)',
    description: '全球及中国科技、消费电子与企业软件官网',
  },
  'retail-commerce': {
    label: '消费零售与品牌电商 (Retail, Catalogs & Consumer Brands)',
    description: '跨国零售、商品类目筛选网格、汽车与消费品品牌商店',
  },
  'real-estate-local': {
    label: '房产租售与本地分类信息 (Real Estate & Local Classifieds)',
    description: '跨国租房买房筛选列表、房源卡片流与本地分类信息门户',
  },
  'finance-travel': {
    label: '金融支付与航旅物流 (Finance, Logistics & Travel)',
    description: '跨境支付、银行、铁路/航空与物流服务网站',
  },
  'university': {
    label: '国内外高校门户 (Universities)',
    description: '全球与中国重点高校官方网站',
  },
  'healthcare': {
    label: '医疗健康与生命科学 (Healthcare, Hospitals & Medical Portals)',
    description: '综合医院、公共卫生机构、医学诊疗手册与制药企业门户',
  },
  'education-learning': {
    label: '在线教育与数字馆藏 (Online Education, MOOCs & Digital Libraries)',
    description: 'MOOC 课程平台、开放课程、编程学习站与公共数字图书馆',
  },
  'gov-public-research': {
    label: '政务、博物馆与科研机构 (Gov, Public & Research Institutions)',
    description: '政府门户、国际组织、博物馆、图书馆与科研机构官网',
  },
  'news-media': {
    label: '新闻媒体与科技资讯 (News & Tech Media)',
    description: '全球与中国新闻门户、科技媒体与出版物',
  },
  'knowledge-community': {
    label: '百科、社区与高密度分类站 (Encyclopedias, Communities & Classifieds)',
    description: '多语言/RTL 维基百科、技术社区与极简高密度信息站',
  },
};

export const CATEGORY_ORDER = Object.keys(CATEGORY_META);

const TIER_LABELS = {
  'tier0-golden': 'Tier 0 · 黄金基线 (Golden Baseline)',
  'tier1-structured': 'Tier 1 · 结构化应用与组件 (Structured Apps & UI Kits)',
  'tier2-wild': 'Tier 2 · 真实公网站点 (Wild Production Sites)',
  'tier3-stress': 'Tier 3 · 压力与边界样本 (Stress: Shadow DOM / RTL / Dense)',
};

const LANG_LABELS = {
  en: 'English (`en`)',
  zh: '简体中文 (`zh`)',
  'zh-Hant': '繁體中文 (`zh-Hant`)',
  ar: 'العربية (`ar`, RTL)',
  he: 'עברית (`he`, RTL)',
  fa: 'فارسی (`fa`, RTL)',
  de: 'Deutsch (`de`)',
  ja: '日本語 (`ja`)',
  ko: '한국어 (`ko`)',
  fr: 'Français (`fr`)',
  es: 'Español (`es`)',
  pt: 'Português (`pt`)',
  it: 'Italiano (`it`)',
  th: 'ไทย (`th`)',
  vi: 'Tiếng Việt (`vi`)',
  hi: 'हिन्दी (`hi`)',
  mixed: '多语/地理定向 (`mixed`)',
};

const DISCOVERED_BY_LABELS = {
  'baseline-2026-12-19': '首批基准语料 (`baseline-2026-12-19`)',
  'swe2-wild-2026-12-19': '多元公网实扫 (`swe2-wild-2026-12-19`)',
  'hunter-a-cn': 'Hunter A · 中文全景 (`hunter-a-cn`)',
  'hunter-b-biz': 'Hunter B · 全球商业/SaaS/零售 (`hunter-b-biz`)',
  'hunter-c-apps': 'Hunter C · 开源后台/设计系统/WC (`hunter-c-apps`)',
  'hunter-d-global': 'Hunter D · 全球高校/科研/媒体/RTL (`hunter-d-global`)',
  'hunter-e-niches': 'Hunter E · 垂直行业 (医疗/教育/航旅/法治/文化) (`hunter-e-niches`)',
  'hunter-f-subpages': 'Hunter F · 深度功能内页 (定价/表单/搜索/文档/详情) (`hunter-f-subpages`)',
  'hunter-g-commerce': 'Hunter G · 电商类目/房产/计算器/航旅/B2B 表单 (`hunter-g-commerce`)',
  'hunter-h-multilingual': 'Hunter H · 14 语种国际化与 RTL (`hunter-h-multilingual`)',
  'hunter-i-dense-apps': 'Hunter I · 状态监控/行情数据/排行榜/高密度 Web 应用 (`hunter-i-dense-apps`)',
};

const LOCAL_PATH_PATTERNS = [
  /(?:^|[\s"'(\[=:])\/Users\/[a-zA-Z0-9._-]+\//,
  /(?:^|[\s"'(\[=:])\/home\/[a-z0-9._-]+\//i,
  /chat-scratch/i,
  /file:\/\//i,
  /[A-Z]:\\Users\\/i,
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Normalize a URL for deduplication:
 * - lowercase protocol and hostname
 * - strip default ports (:80 for http, :443 for https)
 * - keep "/" for root path, strip trailing slashes on non-root paths
 * - preserve query string and hash fragment (needed for Storybook & hash SPAs)
 */
export function normalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Invalid URL: ${JSON.stringify(raw)}`);
  }
  const u = new URL(raw.trim());
  const protocol = u.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`Unsupported protocol in URL: ${raw}`);
  }
  const host = u.hostname.toLowerCase();
  const isDefaultPort =
    (protocol === 'http:' && u.port === '80') ||
    (protocol === 'https:' && u.port === '443');
  const port = u.port && !isDefaultPort ? `:${u.port}` : '';
  const pathname = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
  return `${protocol}//${host}${port}${pathname}${u.search}${u.hash}`;
}

function sortedCountMap(entries, preferredOrder = []) {
  const counts = {};
  for (const key of entries) {
    counts[key] = (counts[key] || 0) + 1;
  }
  const ordered = {};
  const rank = new Map(preferredOrder.map((k, idx) => [k, idx]));
  const keys = Object.keys(counts).sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b) ? rank.get(b) : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    if (counts[b] !== counts[a]) return counts[b] - counts[a];
    return a.localeCompare(b);
  });
  for (const k of keys) {
    ordered[k] = counts[k];
  }
  return ordered;
}

export function computeStats(sites, rejectedCandidates) {
  const byStatus = sortedCountMap(sites.map((s) => s.status), VALID_STATUSES);
  const byTier = sortedCountMap(sites.map((s) => s.tier), VALID_TIERS);
  const byCategory = sortedCountMap(sites.map((s) => s.category), CATEGORY_ORDER);
  const byLang = sortedCountMap(sites.map((s) => s.lang));
  const byDiscoveredBy = sortedCountMap(
    sites.map((s) => s.discoveredBy),
    Object.keys(DISCOVERED_BY_LABELS),
  );
  const rtlSites = sites.filter((s) => s.rtl === true || RTL_LANGS.has(s.lang)).length;

  return {
    totalSites: sites.length,
    activeSites: byStatus.active || 0,
    blockedWafSites: byStatus['blocked-waf'] || 0,
    rateLimitedSites: byStatus['rate-limited'] || 0,
    rtlSites,
    rejectedCandidates: rejectedCandidates.length,
    byStatus,
    byTier,
    byCategory,
    byLang,
    byDiscoveredBy,
  };
}

function checkForLocalPathLeak(text, label, errors) {
  for (const re of LOCAL_PATH_PATTERNS) {
    if (re.test(text)) {
      errors.push(`${label} contains disallowed local path pattern (${re})`);
    }
  }
}

export function validateCorpus(data, rawText) {
  const errors = [];

  if (typeof rawText === 'string') {
    checkForLocalPathLeak(rawText, 'docs/corpus/sites.json', errors);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Root JSON value must be an object'];
  }

  if (typeof data.version !== 'string' || !data.version.trim()) {
    errors.push('Missing or invalid top-level "version"');
  }
  if (typeof data.updatedAt !== 'string' || !ISO_DATE_RE.test(data.updatedAt)) {
    errors.push('Missing or invalid top-level "updatedAt" (expected YYYY-MM-DD)');
  }
  if (!Array.isArray(data.sites)) {
    errors.push('Missing or invalid "sites" array');
  }
  if (!Array.isArray(data.rejectedCandidates)) {
    errors.push('Missing or invalid "rejectedCandidates" array');
  }
  if (errors.length > 0) return errors;

  const seenIds = new Map();
  const seenSiteUrls = new Map();

  for (let i = 0; i < data.sites.length; i++) {
    const s = data.sites[i];
    const prefix = `sites[${i}] (${s?.id || 'unknown'})`;
    if (!s || typeof s !== 'object') {
      errors.push(`${prefix}: must be an object`);
      continue;
    }

    const requiredStrFields = [
      'id',
      'url',
      'domain',
      'category',
      'subcategory',
      'lang',
      'tier',
      'status',
      'discoveredBy',
      'discoveredAt',
      'lastScannedAt',
      'notes',
    ];
    for (const field of requiredStrFields) {
      if (typeof s[field] !== 'string' || !s[field].trim()) {
        errors.push(`${prefix}: missing or empty string field "${field}"`);
      }
    }

    if (typeof s.id === 'string') {
      if (!ID_RE.test(s.id)) {
        errors.push(`${prefix}: id "${s.id}" must be lowercase kebab-case`);
      }
      if (seenIds.has(s.id)) {
        errors.push(`${prefix}: duplicate id "${s.id}" (already at sites[${seenIds.get(s.id)}])`);
      } else {
        seenIds.set(s.id, i);
      }
    }

    if (typeof s.url === 'string') {
      try {
        const norm = normalizeUrl(s.url);
        const host = new URL(s.url).hostname.toLowerCase();
        if (s.domain !== host) {
          errors.push(`${prefix}: domain "${s.domain}" does not match URL hostname "${host}"`);
        }
        if (seenSiteUrls.has(norm)) {
          errors.push(
            `${prefix}: duplicate normalized URL "${norm}" (already at sites[${seenSiteUrls.get(norm)}])`,
          );
        } else {
          seenSiteUrls.set(norm, i);
        }
      } catch (err) {
        errors.push(`${prefix}: ${err.message}`);
      }
    }

    if (!CATEGORY_META[s.category]) {
      errors.push(`${prefix}: unknown category "${s.category}"`);
    }
    if (!VALID_TIERS.includes(s.tier)) {
      errors.push(`${prefix}: invalid tier "${s.tier}"`);
    }
    if (!VALID_STATUSES.includes(s.status)) {
      errors.push(`${prefix}: invalid status "${s.status}"`);
    }
    if (typeof s.discoveredAt === 'string' && !ISO_DATE_RE.test(s.discoveredAt)) {
      errors.push(`${prefix}: discoveredAt "${s.discoveredAt}" must be YYYY-MM-DD`);
    }
    if (typeof s.lastScannedAt === 'string' && !ISO_DATE_RE.test(s.lastScannedAt)) {
      errors.push(`${prefix}: lastScannedAt "${s.lastScannedAt}" must be YYYY-MM-DD`);
    }
    if (s.rtl !== undefined) {
      if (typeof s.rtl !== 'boolean') {
        errors.push(`${prefix}: optional "rtl" field must be a boolean`);
      } else if (s.rtl !== RTL_LANGS.has(s.lang)) {
        errors.push(`${prefix}: "rtl" (${s.rtl}) conflicts with lang "${s.lang}"`);
      }
    }
  }

  const seenRejectedUrls = new Map();
  for (let i = 0; i < data.rejectedCandidates.length; i++) {
    const r = data.rejectedCandidates[i];
    const prefix = `rejectedCandidates[${i}]`;
    if (!r || typeof r !== 'object') {
      errors.push(`${prefix}: must be an object`);
      continue;
    }
    for (const field of ['url', 'reason', 'category', 'discoveredAt']) {
      if (typeof r[field] !== 'string' || !r[field].trim()) {
        errors.push(`${prefix}: missing or empty string field "${field}"`);
      }
    }
    if (typeof r.discoveredAt === 'string' && !ISO_DATE_RE.test(r.discoveredAt)) {
      errors.push(`${prefix}: discoveredAt "${r.discoveredAt}" must be YYYY-MM-DD`);
    }
    if (typeof r.url === 'string') {
      try {
        const norm = normalizeUrl(r.url);
        if (seenRejectedUrls.has(norm)) {
          errors.push(
            `${prefix}: duplicate rejected URL "${norm}" (already at rejectedCandidates[${seenRejectedUrls.get(norm)}])`,
          );
        } else {
          seenRejectedUrls.set(norm, i);
        }
        if (seenSiteUrls.has(norm)) {
          errors.push(
            `${prefix}: URL "${norm}" already exists in sites[${seenSiteUrls.get(norm)}]; remove duplicate from rejectedCandidates`,
          );
        }
      } catch (err) {
        errors.push(`${prefix}: ${err.message}`);
      }
    }
  }

  const expectedStats = computeStats(data.sites, data.rejectedCandidates);
  if (JSON.stringify(data.stats) !== JSON.stringify(expectedStats)) {
    errors.push(
      'Top-level "stats" is out of sync with "sites" / "rejectedCandidates" (run with --update-stats to refresh)',
    );
  }

  return errors;
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function pct(count, total) {
  if (!total) return '0.0%';
  return `${((count / total) * 100).toFixed(1)}%`;
}

function formatStatusBadge(status) {
  if (status === 'active') return '`active`';
  if (status === 'blocked-waf') return '`blocked-waf`';
  if (status === 'rate-limited') return '`rate-limited`';
  return `\`${status}\``;
}

export function generateMarkdown(data) {
  const { version, updatedAt, sites, rejectedCandidates } = data;
  const stats = computeStats(sites, rejectedCandidates);

  const lines = [];
  lines.push('<!-- AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY. -->');
  lines.push('<!-- Single Source of Truth: docs/corpus/sites.json -->');
  lines.push('<!-- Regenerate via: node scripts/sync-corpus-doc.mjs -->');
  lines.push('');
  lines.push('# 线上真实网站测试语料库（Online Site Corpus）');
  lines.push('');
  lines.push(
    '> 本文件由 [`scripts/sync-corpus-doc.mjs`](../scripts/sync-corpus-doc.mjs) 从单一真源 [`docs/corpus/sites.json`](./corpus/sites.json) 自动生成，请勿直接手工修改。',
  );
  lines.push('');
  lines.push(
    `- **语料版本**：\`v${version}\` · **更新日期**：\`${updatedAt}\``,
  );
  lines.push(
    `- **已入库站点**：**${stats.totalSites}** 站（其中可正常扫描 \`active\`：**${stats.activeSites}** 站；已记录 WAF/拦截边界样本 \`blocked-waf\`：**${stats.blockedWafSites}** 站；限流 \`rate-limited\`：**${stats.rateLimitedSites}** 站）`,
  );
  lines.push(
    `- **语言与脚本覆盖**：**${Object.keys(stats.byLang).length}** 类语言标识（含 **${stats.rtlSites}** 个 RTL 从右向左布局站点：\`ar\` / \`he\` / \`fa\`）`,
  );
  lines.push(
    `- **预检避坑清单**：**${stats.rejectedCandidates}** 个未入库被拦截/超时候选 URL（与已入库站点严格去重隔离）`,
  );
  lines.push('');

  // Section 1: Overview stats
  lines.push('## 1. 语料总览统计');
  lines.push('');

  lines.push('### 1.1 按分类分布（Category）');
  lines.push('');
  lines.push('| 分类 ID | 说明 | 总站点数 | Active | Blocked/Limited | 占比 |');
  lines.push('|---|---|---:|---:|---:|---:|');
  for (const cat of Object.keys(stats.byCategory)) {
    const catSites = sites.filter((s) => s.category === cat);
    const activeCount = catSites.filter((s) => s.status === 'active').length;
    const blockedCount = catSites.length - activeCount;
    const label = CATEGORY_META[cat]?.label || cat;
    lines.push(
      `| [\`${cat}\`](#category-${cat}) | ${escapeCell(label)} | ${catSites.length} | ${activeCount} | ${blockedCount} | ${pct(catSites.length, stats.totalSites)} |`,
    );
  }
  lines.push('');

  lines.push('### 1.2 按语言与书写方向分布（Language & RTL）');
  lines.push('');
  lines.push('| 语言 | 书写方向 | 站点数 | Active | 占比 |');
  lines.push('|---|---|---:|---:|---:|');
  for (const [lang, count] of Object.entries(stats.byLang)) {
    const activeCount = sites.filter((s) => s.lang === lang && s.status === 'active').length;
    const dir = RTL_LANGS.has(lang) ? '**RTL**' : 'LTR';
    const label = LANG_LABELS[lang] || `\`${lang}\``;
    lines.push(
      `| ${label} | ${dir} | ${count} | ${activeCount} | ${pct(count, stats.totalSites)} |`,
    );
  }
  lines.push('');

  lines.push('### 1.3 按分层分布（Tier）');
  lines.push('');
  lines.push('| Tier | 说明 | 站点数 | Active | 占比 |');
  lines.push('|---|---|---:|---:|---:|');
  for (const tier of VALID_TIERS) {
    const count = stats.byTier[tier] || 0;
    const activeCount = sites.filter((s) => s.tier === tier && s.status === 'active').length;
    lines.push(
      `| \`${tier}\` | ${escapeCell(TIER_LABELS[tier])} | ${count} | ${activeCount} | ${pct(count, stats.totalSites)} |`,
    );
  }
  lines.push('');

  lines.push('### 1.4 按采集来源批次分布（Discovery Batch）');
  lines.push('');
  lines.push('| 来源批次 | 说明 | 站点数 | Active |');
  lines.push('|---|---|---:|---:|');
  for (const [source, count] of Object.entries(stats.byDiscoveredBy)) {
    const activeCount = sites.filter((s) => s.discoveredBy === source && s.status === 'active').length;
    const label = DISCOVERED_BY_LABELS[source] || `\`${source}\``;
    lines.push(`| \`${source}\` | ${escapeCell(label)} | ${count} | ${activeCount} |`);
  }
  lines.push('');

  // Section 2: Categorized Site Tables
  lines.push('## 2. 分目录站点清单');
  lines.push('');

  for (const cat of Object.keys(stats.byCategory)) {
    const catSites = sites.filter((s) => s.category === cat);
    const meta = CATEGORY_META[cat];
    lines.push(`<a id="category-${cat}"></a>`);
    lines.push('');
    lines.push(`### ${meta.label}（${catSites.length}）`);
    lines.push('');
    lines.push(`${meta.description}。`);
    lines.push('');
    lines.push('| ID | URL | 子类 | 语言 | Tier | 状态 | 来源 | 备注 |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const s of catSites) {
      const langDisplay = s.rtl === true || RTL_LANGS.has(s.lang) ? `\`${s.lang}\` (RTL)` : `\`${s.lang}\``;
      lines.push(
        `| \`${escapeCell(s.id)}\` | [${escapeCell(s.domain)}](${s.url}) | \`${escapeCell(s.subcategory)}\` | ${langDisplay} | \`${escapeCell(s.tier)}\` | ${formatStatusBadge(s.status)} | \`${escapeCell(s.discoveredBy)}\` | ${escapeCell(s.notes)} |`,
      );
    }
    lines.push('');
  }

  // Section 3: Blocked / Rate-Limited Avoidance List
  const blockedSites = sites.filter((s) => s.status !== 'active');
  lines.push('## 3. 被拦截 / 限流避坑清单');
  lines.push('');
  lines.push(
    '以下两类目标在标准无头 Chromium 或 HTTP 预检中触发 Cloudflare、Akamai、AWS WAF、CloudFront 403、连接重置或稳定超时。严禁绕过反爬或验证码；后续批量回归应跳过以下目标，避免浪费扫描配额。',
  );
  lines.push('');

  lines.push(`### 3.1 已入库但运行期被 WAF/连接拦截的边界样本（${blockedSites.length}）`);
  lines.push('');
  lines.push('| ID | URL | 分类 | 语言 | 状态 | 实测现象 |');
  lines.push('|---|---|---|---|---|---|');
  for (const s of blockedSites) {
    lines.push(
      `| \`${escapeCell(s.id)}\` | ${escapeCell(s.url)} | \`${escapeCell(s.category)}\` | \`${escapeCell(s.lang)}\` | ${formatStatusBadge(s.status)} | ${escapeCell(s.notes)} |`,
    );
  }
  lines.push('');

  lines.push(`### 3.2 预检淘汰候选清单（\`rejectedCandidates\`，${rejectedCandidates.length}）`);
  lines.push('');
  lines.push('| URL | 分类 | 淘汰原因 | 记录日期 |');
  lines.push('|---|---|---|---|');
  for (const r of rejectedCandidates) {
    lines.push(
      `| ${escapeCell(r.url)} | \`${escapeCell(r.category)}\` | ${escapeCell(r.reason)} | \`${escapeCell(r.discoveredAt)}\` |`,
    );
  }
  lines.push('');

  // Section 4: Maintenance Workflow
  lines.push('## 4. 新增站点与同步维护流程');
  lines.push('');
  lines.push('本仓库严格遵循 **Single Source of Truth（单一真源）** 原则：');
  lines.push('');
  lines.push('1. **仅编辑真源 JSON**：在 [`docs/corpus/sites.json`](./corpus/sites.json) 的 `sites[]` 或 `rejectedCandidates[]` 中追加记录，并更新顶层 `updatedAt`（`YYYY-MM-DD`）。');
  lines.push('   - `id` 使用小写 kebab-case 且全局唯一；');
  lines.push('   - `url` 与 `domain`（小写主机名）必须一致，按标准化 URL（小写协议/主机名、非根路径去尾斜杠）严格去重；');
  lines.push('   - `tier` 仅允许 `tier0-golden` / `tier1-structured` / `tier2-wild` / `tier3-stress`；');
  lines.push('   - `status` 仅允许 `active` / `blocked-waf` / `rate-limited`；');
  lines.push('   - `notes` 保持简洁客观，**严禁写入本机临时目录或绝对文件系统路径**。');
  lines.push('2. **刷新统计并重新生成文档**：');
  lines.push('');
  lines.push('```bash');
  lines.push('node scripts/sync-corpus-doc.mjs --update-stats');
  lines.push('# 或使用 npm script：');
  lines.push('pnpm corpus:sync');
  lines.push('```');
  lines.push('');
  lines.push('3. **提交前校验一致性与防泄漏**：');
  lines.push('');
  lines.push('```bash');
  lines.push('node scripts/sync-corpus-doc.mjs --check');
  lines.push('# 或使用 npm script：');
  lines.push('pnpm corpus:check');
  lines.push('```');
  lines.push('');

  return `${lines.join('\n')}`;
}

function main() {
  const args = process.argv.slice(2);
  const checkMode = args.includes('--check');
  const updateStats = args.includes('--update-stats');

  if (checkMode && updateStats) {
    console.error('Error: --check and --update-stats cannot be used together.');
    process.exit(1);
  }

  if (!fs.existsSync(DEFAULT_JSON_PATH)) {
    console.error(`Error: Corpus JSON not found at ${DEFAULT_JSON_PATH}`);
    process.exit(1);
  }

  const rawText = fs.readFileSync(DEFAULT_JSON_PATH, 'utf8');
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (err) {
    console.error(`Error: Failed to parse ${DEFAULT_JSON_PATH}: ${err.message}`);
    process.exit(1);
  }

  if (updateStats && Array.isArray(data.sites) && Array.isArray(data.rejectedCandidates)) {
    data.stats = computeStats(data.sites, data.rejectedCandidates);
    const updatedJson = `${JSON.stringify(data, null, 2)}\n`;
    fs.writeFileSync(DEFAULT_JSON_PATH, updatedJson, 'utf8');
  }

  const freshRawText = fs.readFileSync(DEFAULT_JSON_PATH, 'utf8');
  const freshData = JSON.parse(freshRawText);
  const validationErrors = validateCorpus(freshData, freshRawText);

  if (validationErrors.length > 0) {
    console.error(`Corpus validation failed (${validationErrors.length} error(s)):`);
    for (const err of validationErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const generatedMd = generateMarkdown(freshData);
  const mdLeakErrors = [];
  checkForLocalPathLeak(generatedMd, 'docs/ONLINE_SITE_CORPUS.md', mdLeakErrors);
  if (mdLeakErrors.length > 0) {
    console.error('Generated Markdown failed local path leak check:');
    for (const err of mdLeakErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  if (checkMode) {
    if (!fs.existsSync(DEFAULT_MD_PATH)) {
      console.error(`Error: ${DEFAULT_MD_PATH} does not exist. Run: node scripts/sync-corpus-doc.mjs`);
      process.exit(1);
    }
    const currentMd = fs.readFileSync(DEFAULT_MD_PATH, 'utf8');
    if (currentMd !== generatedMd) {
      console.error(
        'Error: docs/ONLINE_SITE_CORPUS.md is out of sync with docs/corpus/sites.json. Run: node scripts/sync-corpus-doc.mjs',
      );
      process.exit(1);
    }
    console.log(
      `OK: docs/corpus/sites.json (${freshData.stats.totalSites} sites, ${freshData.stats.rejectedCandidates} rejected) and docs/ONLINE_SITE_CORPUS.md are valid and in sync.`,
    );
    return;
  }

  fs.writeFileSync(DEFAULT_MD_PATH, generatedMd, 'utf8');
  console.log(
    `Synced docs/ONLINE_SITE_CORPUS.md from docs/corpus/sites.json (${freshData.stats.totalSites} sites, ${freshData.stats.activeSites} active, ${freshData.stats.blockedWafSites} blocked-waf, ${freshData.stats.rejectedCandidates} rejected).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
