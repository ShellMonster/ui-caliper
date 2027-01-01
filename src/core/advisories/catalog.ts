import type { AiSlopSignalId, CraftAdvisoryId } from '../types/l3/advisory.js';

export const ADVISORY_CATALOG_VERSION = 1 as const;

export interface AiSlopSignalDescriptor {
  readonly id: AiSlopSignalId;
  readonly dimension: 'color' | 'structure' | 'type';
  readonly defaultThreshold: number;
  readonly minSampleSize: number;
  readonly disabledOnAppWorkspace: boolean;
  readonly titleEn: string;
  readonly titleZh: string;
}

export interface CraftAdvisoryDescriptor {
  readonly id: CraftAdvisoryId;
  readonly titleEn: string;
  readonly titleZh: string;
}

export interface ConsistencyAdvisoryDescriptor {
  readonly id: 'cross-view-action-bar-inconsistency';
  readonly titleEn: string;
  readonly titleZh: string;
}

export const AI_SLOP_SIGNAL_CATALOG: Readonly<Record<AiSlopSignalId, AiSlopSignalDescriptor>> = {
  S1: {
    id: 'S1',
    dimension: 'color',
    defaultThreshold: 0.72,
    minSampleSize: 24,
    disabledOnAppWorkspace: false,
    titleEn: 'OKLCH indigo-violet chromatic monopoly with stacked gradients',
    titleZh: 'OKLCH 靛紫色相高度集中且叠加多处渐变',
  },
  S2: {
    id: 'S2',
    dimension: 'color',
    defaultThreshold: 1,
    minSampleSize: 1,
    disabledOnAppWorkspace: false,
    titleEn: 'Gradient-clipped headline paired with gradient CTA button',
    titleZh: '渐变裁字标题与渐变主按钮叠用',
  },
  S3: {
    id: 'S3',
    dimension: 'color',
    defaultThreshold: 2,
    minSampleSize: 2,
    disabledOnAppWorkspace: false,
    titleEn: 'Repeated decorative blur orbs or resting colored glow shadows',
    titleZh: '多处装饰性大模糊光斑或静态彩色霓虹发光',
  },
  S4: {
    id: 'S4',
    dimension: 'structure',
    defaultThreshold: 2,
    minSampleSize: 2,
    disabledOnAppWorkspace: false,
    titleEn: 'Deeply nested card-in-card-in-card containers (>= 3 levels)',
    titleZh: '三层及以上卡片套卡片嵌套结构',
  },
  S5: {
    id: 'S5',
    dimension: 'structure',
    defaultThreshold: 3,
    minSampleSize: 3,
    disabledOnAppWorkspace: false,
    titleEn: 'Isomorphic icon feature card grid (>= 3 identical cards)',
    titleZh: '同构图标特性卡片矩阵（>= 3 张）',
  },
  S6: {
    id: 'S6',
    dimension: 'structure',
    defaultThreshold: 2,
    minSampleSize: 1,
    disabledOnAppWorkspace: false,
    titleEn: 'Decorative eyebrow pill paired with infinite ping status dot',
    titleZh: '眉标胶囊与无限脉冲装饰圆点组合',
  },
  S7: {
    id: 'S7',
    dimension: 'structure',
    defaultThreshold: 4,
    minSampleSize: 5,
    disabledOnAppWorkspace: true,
    titleEn: 'Stock centered hero blueprint (>= 4/5 centered hero slots)',
    titleZh: '模板化居中首屏五槽组合（命中 >= 4/5）',
  },
  S8: {
    id: 'S8',
    dimension: 'type',
    defaultThreshold: 3,
    minSampleSize: 3,
    disabledOnAppWorkspace: false,
    titleEn: 'Repeated structural UI Emoji icons (>= 3 slots)',
    titleZh: '结构化 UI 控件槽位高频使用 Emoji 图标（>= 3 处）',
  },
  S9: {
    id: 'S9',
    dimension: 'type',
    defaultThreshold: 2.1,
    minSampleSize: 1,
    disabledOnAppWorkspace: true,
    titleEn: 'Flat headline-to-body type scale (< 2.1x) or repeated centered long prose',
    titleZh: '标题正文比例扁平（< 2.1）或多段长文居中排布',
  },
  S10: {
    id: 'S10',
    dimension: 'type',
    defaultThreshold: 0.85,
    minSampleSize: 3,
    disabledOnAppWorkspace: false,
    titleEn: 'Uniform mushy [10,16]px radii paired with non-concentric nested corners',
    titleZh: '圆角高度趋同于 [10,16]px 且存在多处非同心嵌套圆角',
  },
};

export const AI_SLOP_SIGNAL_IDS: readonly AiSlopSignalId[] = [
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
  'S8',
  'S9',
  'S10',
];

export const CRAFT_ADVISORY_CATALOG: Readonly<Record<CraftAdvisoryId, CraftAdvisoryDescriptor>> = {
  'peer-filter-label-inconsistency': {
    id: 'peer-filter-label-inconsistency',
    titleEn: 'Single bare external label among unlabeled peer filter controls',
    titleZh: '同排无外置标签筛选器中仅单个控件带裸露外置标签',
  },
  'kpi-orphan-last-row': {
    id: 'kpi-orphan-last-row',
    titleEn: 'Uniform static KPI grid leaves a single orphan card on the last row',
    titleZh: '等宽静态指标卡片网格末行出现单张孤儿卡',
  },
  'desktop-primary-nav-ellipsis': {
    id: 'desktop-primary-nav-ellipsis',
    titleEn: 'Wide-desktop primary navigation item truncates with ellipsis',
    titleZh: '宽桌面一级主导航项出现省略号截断',
  },
  'type-scale-sprawl': {
    id: 'type-scale-sprawl',
    titleEn: 'Excessive distinct font sizes with narrow near-duplicate steps',
    titleZh: '单页字阶数量过多且存在多对微距冲突相邻字号',
  },
  'workspace-heading-body-scale-imbalance': {
    id: 'workspace-heading-body-scale-imbalance',
    titleEn: 'App workspace heading-to-body font size ratio is outside balanced bounds',
    titleZh: '应用工作区标题与正文比例失调',
  },
  'control-font-proportion-imbalance': {
    id: 'control-font-proportion-imbalance',
    titleEn: 'Solid control box or leading icon height is disproportionate to text size',
    titleZh: '实心按钮视觉盒体膨胀或前导图标与字号比例失调',
  },
  'vertical-rhythm-gap-outlier': {
    id: 'vertical-rhythm-gap-outlier',
    titleEn: 'Isolated vertical gap outlier inside an isomorphic stack',
    titleZh: '同构纵向列表内出现孤立垂直间距突变',
  },
  'mobile-list-row-boxed-control-bloat': {
    id: 'mobile-list-row-boxed-control-bloat',
    titleEn: 'Mobile single-line settings list rows are overly tall due to boxed controls',
    titleZh: '移动端纯单行设置列表因行内独立边框控件导致行高虚胖',
  },
  'dark-icon-glare-patch': {
    id: 'dark-icon-glare-patch',
    titleEn: 'Small icon/avatar slot shows a bright white sticker patch on dark canvas',
    titleZh: '暗色画布下小型图标/头像槽出现白底贴纸亮块',
  },
};

export const CRAFT_ADVISORY_IDS: readonly CraftAdvisoryId[] = [
  'peer-filter-label-inconsistency',
  'kpi-orphan-last-row',
  'desktop-primary-nav-ellipsis',
  'type-scale-sprawl',
  'workspace-heading-body-scale-imbalance',
  'control-font-proportion-imbalance',
  'vertical-rhythm-gap-outlier',
  'mobile-list-row-boxed-control-bloat',
  'dark-icon-glare-patch',
];

export const CONSISTENCY_ADVISORY_CATALOG: Readonly<{
  readonly 'cross-view-action-bar-inconsistency': ConsistencyAdvisoryDescriptor;
}> = {
  'cross-view-action-bar-inconsistency': {
    id: 'cross-view-action-bar-inconsistency',
    titleEn: 'Cross-view action bar placement or ordering diverges from template consensus',
    titleZh: '跨视图动作栏槽位或主次顺序偏离全站同类模板共识',
  },
};
