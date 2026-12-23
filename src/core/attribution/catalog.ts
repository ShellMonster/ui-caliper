import { pickLang } from '../i18n.js';
import type { ReportLang } from '../types/base.js';
import {
  CSS_ROOT_CAUSE_PATTERNS,
  type CssRootCausePatternId,
} from '../types/l0/extensions.js';

export { CSS_ROOT_CAUSE_PATTERNS };

export interface RootCausePatternDescriptor {
  readonly id: CssRootCausePatternId;
  /** Canonical tie-break order (0..8 matching CSS_ROOT_CAUSE_PATTERNS). */
  readonly order: number;
  readonly summary: Readonly<Record<ReportLang, string>>;
  readonly suggestedCssFix: Readonly<Record<ReportLang, string>>;
}

export const ROOT_CAUSE_CATALOG: Readonly<
  Record<CssRootCausePatternId, RootCausePatternDescriptor>
> = {
  'flex-min-width-auto-overflow': {
    id: 'flex-min-width-auto-overflow',
    order: 0,
    summary: {
      zh: 'Flex 子项默认 min-width: auto 阻止主轴收缩，导致内容溢出父容器或视口',
      en: 'Flex item default min-width: auto prevents main-axis shrinking, causing horizontal overflow',
    },
    suggestedCssFix: {
      zh: '在溢出 Flex 子项上添加 min-width: 0;（配合 overflow-wrap / text-overflow 控制长内容）',
      en: 'Add min-width: 0 on the overflowing flex item (with overflow-wrap / text-overflow as needed)',
    },
  },
  'grid-1fr-min-width-auto-overflow': {
    id: 'grid-1fr-min-width-auto-overflow',
    order: 1,
    summary: {
      zh: 'CSS Grid 的 1fr 轨道默认等价于 minmax(auto, 1fr)，子项 min-width: auto 撑破列宽',
      en: 'CSS Grid 1fr track defaults to minmax(auto, 1fr); child min-width: auto expands track beyond container',
    },
    suggestedCssFix: {
      zh: '将网格列定义改为 minmax(0, 1fr)，或在网格子项上显式设置 min-width: 0',
      en: 'Replace 1fr with minmax(0, 1fr) in grid-template-columns, or set min-width: 0 on the grid item',
    },
  },
  'flex-shrink-crushing': {
    id: 'flex-shrink-crushing',
    order: 2,
    summary: {
      zh: '不换行的水平 Flex 容器中子项 flex-shrink > 0，被同行兄弟挤压至内容宽度以下',
      en: 'Flex item with flex-shrink > 0 inside a nowrap row flex container is crushed below its content width',
    },
    suggestedCssFix: {
      zh: '为关键控件设置 flex-shrink: 0，或在容器空间不足时允许 flex-wrap: wrap',
      en: 'Set flex-shrink: 0 on key controls, or allow flex-wrap: wrap when horizontal space is constrained',
    },
  },
  'vw100-scrollbar-overflow': {
    id: 'vw100-scrollbar-overflow',
    order: 3,
    summary: {
      zh: '作者声明的 width: 100vw 包含经典纵向滚动条宽度，引发与滚动条等宽的页面横向溢出',
      en: 'Authored width: 100vw includes the vertical scrollbar track width, causing horizontal page overflow matching the scrollbar gutter',
    },
    suggestedCssFix: {
      zh: '将 width: 100vw 改为 width: 100% 或 width: 100dvw / max-width: 100%',
      en: 'Replace width: 100vw with width: 100% or max-width: 100%',
    },
  },
  'fixed-height-content-clip': {
    id: 'fixed-height-content-clip',
    order: 4,
    summary: {
      zh: '容器固定高度配合 overflow: hidden/clip，内容高度超出后被垂直硬裁切',
      en: 'Fixed height combined with overflow: hidden/clip vertically clips overflowing content',
    },
    suggestedCssFix: {
      zh: '将固定 height 改为 min-height，或放宽行高与内边距以容纳完整内容',
      en: 'Replace fixed height with min-height, or adjust padding/line-height so content fits without clipping',
    },
  },
  'non-portal-ancestor-overflow-clip': {
    id: 'non-portal-ancestor-overflow-clip',
    order: 5,
    summary: {
      zh: '非 Portal 祖先容器设置了 overflow: hidden/clip，截断了浮层或外扩焦点环',
      en: 'A non-portal ancestor with overflow: hidden/clip truncates the popover or outward focus ring',
    },
    suggestedCssFix: {
      zh: '将浮层挂载到顶层 Portal / Popover，或给裁剪容器预留焦点外边距 / 使用 inset 焦点样式',
      en: 'Render overlays in a top-layer portal/popover, or add inset padding / inset focus ring inside the clipping ancestor',
    },
  },
  'line-height-padding-vertical-drift': {
    id: 'line-height-padding-vertical-drift',
    order: 6,
    summary: {
      zh: '上下 padding 不对称或 line-height 与容器高度不匹配，导致文字视觉偏离垂直中心',
      en: 'Asymmetric vertical padding or mismatched line-height shifts glyph ink off the vertical optical center',
    },
    suggestedCssFix: {
      zh: '统一 padding-top 与 padding-bottom，并使用 flex align-items: center 与合理 line-height 居中文字',
      en: 'Equalize padding-top and padding-bottom, and center text with flex align-items: center and a balanced line-height',
    },
  },
  'missing-scrollbar-gutter-shift': {
    id: 'missing-scrollbar-gutter-shift',
    order: 7,
    summary: {
      zh: '浮层开启滚动锁（overflow: hidden）时缺少 scrollbar-gutter: stable，滚动条消失引发页面横跳',
      en: 'Overlay scroll-lock (overflow: hidden) without scrollbar-gutter: stable removes the scrollbar and shifts base landmarks horizontally',
    },
    suggestedCssFix: {
      zh: '在根滚动容器（html）上设置 scrollbar-gutter: stable 以保留滚动条槽位',
      en: 'Set scrollbar-gutter: stable on the root scroll container (html) to reserve scrollbar space',
    },
  },
  'missing-object-fit': {
    id: 'missing-object-fit',
    order: 8,
    summary: {
      zh: '<img> 渲染宽高比与固有比例不一致且 object-fit 为 fill，导致图片拉伸变形',
      en: '<img> rendered aspect ratio differs from natural dimensions with object-fit: fill, distorting the image',
    },
    suggestedCssFix: {
      zh: '为图片显式设置 object-fit: cover 或 object-fit: contain（必要时配合 aspect-ratio）',
      en: 'Set object-fit: cover or object-fit: contain on the <img> (optionally alongside aspect-ratio)',
    },
  },
};

export function formatRootCauseText(
  patternId: CssRootCausePatternId,
  lang: ReportLang,
): Readonly<{ readonly summary: string; readonly suggestedCssFix: string }> {
  const entry = ROOT_CAUSE_CATALOG[patternId];
  return {
    summary: pickLang(lang, entry.summary.zh, entry.summary.en),
    suggestedCssFix: pickLang(lang, entry.suggestedCssFix.zh, entry.suggestedCssFix.en),
  };
}
