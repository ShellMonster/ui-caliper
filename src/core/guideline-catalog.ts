import type { PlatformKind } from './types/base.js';
import type { GuidelineProfile } from './types/l1/guideline.js';

export const PLATFORM_PROFILES = {
  android: 'material3', ios: 'ios-hig', web: 'web-wcag', macos: 'macos-hig',
} as const satisfies Record<PlatformKind, GuidelineProfile>;

export const GUIDELINE_PROFILES = ['off', 'auto', ...Object.values(PLATFORM_PROFILES)] as const;

const review = {
  level: 'info',
  basis: 'platform-recommendation',
  action: 'review',
  autoFix: false,
  affectsScore: false,
  affectsGate: false,
} as const;

// Only reviewed static URLs in this catalog may become links in a report.
export const GUIDELINE_CATALOG = Object.freeze({
  version: 1,
  'compact-body-margin': Object.freeze({
    id: 'compact-body-margin',
    platform: 'android',
    profile: 'material3',
    unit: 'dp',
    widthMaxExclusive: 600,
    reference: 'contentPane',
    referenceValue: 16,
    source: 'https://developer.android.com/design/ui/mobile/guides/layout-and-content/content-structure',
    ...review,
    message: {
      zh: 'Android 紧凑单栏正文的起止边距通常为 16dp，请结合内容复核。',
      en: 'Review the body margins against the usual 16dp for a compact single-column Android layout.',
    },
    exceptions: {
      zh: '不适用于全幅媒体、横向滚动区、侧栏或浮层。',
      en: 'Excludes full-bleed media, horizontal scrollers, sidebars and overlays.',
    },
  } as const),
  'web-target-size-minimum': Object.freeze({
    ...review, id: 'web-target-size-minimum', platform: 'web', profile: 'web-wcag',
    unit: 'px', reference: 'target', referenceValue: 24,
    source: 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum',
    message: {
      zh: '点击目标不足 24×24 CSS px，且不满足间距例外，请按 WCAG 2.2 SC 2.5.8 复核。',
      en: 'Review this target smaller than 24×24 CSS px under WCAG 2.2 SC 2.5.8. The spacing exception does not apply.',
    },
    exceptions: {
      zh: '未核实同页等效控件、浏览器默认控件和必要呈现等例外，不能据此认定合规性。',
      en: 'Equivalent controls on the same page, user agent controls and essential presentation were not verified. This is not a conformance assessment.',
    },
  } as const),
  'android-touch-target-spacing': Object.freeze({
    ...review, id: 'android-touch-target-spacing', platform: 'android', profile: 'material3',
    unit: 'dp', reference: 'hitRect', referenceValue: 8,
    source: 'https://support.google.com/accessibility/android/answer/7101858',
    message: {
      zh: '相邻实测触控热区间距小于 8dp，请复核。',
      en: 'Review adjacent measured touch targets separated by less than 8dp.',
    },
    exceptions: {
      zh: '仅比较有实测热区的控件，排除重叠或相接的热区。',
      en: 'Only measured hit bounds are compared. Overlapping or touching targets are excluded.',
    },
  } as const),
  'ios-layout-margins': Object.freeze({
    ...review, id: 'ios-layout-margins', platform: 'ios', profile: 'ios-hig',
    unit: 'pt', reference: 'contentPane',
    source: 'https://developer.apple.com/documentation/uikit/uiview/layoutmargins',
    message: {
      zh: '正文边距小于提供的 UIKit 布局指南边距，请复核。',
      en: 'Review body margins smaller than the supplied UIKit guide insets.',
    },
    exceptions: {
      zh: '仅复核单栏正文中有实测指南值且未被项目规格覆盖的边。',
      en: 'Only measured edges of a single-column body without a passing project override are reviewed.',
    },
  } as const),
  'macos-pointer-target-size': Object.freeze({
    ...review, id: 'macos-pointer-target-size', platform: 'macos', profile: 'macos-hig',
    unit: 'pt', reference: 'target', referenceValue: 20,
    source: 'https://developer.apple.com/design/human-interface-guidelines/accessibility',
    message: {
      zh: '请复核指针目标尺寸。Apple HIG 对 macOS 的默认建议为 28×28pt，最小建议为 20×20pt。',
      en: 'Review pointer target size. Apple HIG for macOS recommends 28×28pt by default and 20×20pt as the minimum.',
    },
    exceptions: {
      zh: '布局框回退或推断值不能证明实际可点击范围。',
      en: 'Layout fallback or estimated bounds do not establish the actual clickable area.',
    },
  } as const),
  'web-minimum-readable-font-size': Object.freeze({
    ...review, id: 'web-minimum-readable-font-size', platform: 'web', profile: 'web-wcag',
    unit: 'px', reference: 'typography', referenceValue: 12,
    source: 'https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation',
    message: {
      zh: 'Web 可读字号建议：中文（CJK）宜 ≥ 12px，拉丁文字宜 ≥ 11px，请结合上下文复核。',
      en: 'Review readable font size on Web: recommended floor is >= 12px for CJK and >= 11px for Latin text.',
    },
    exceptions: {
      zh: '不适用于装饰性文字、角标、代码、脚注或法律声明微字。',
      en: 'Excludes decorative text, badges, code, footnotes, and legal fine print.',
    },
  } as const),
  'prose-line-height-and-measure': Object.freeze({
    ...review, id: 'prose-line-height-and-measure', platform: 'web', profile: 'web-wcag',
    unit: 'px', reference: 'typography', referenceValue: 1.45,
    source: 'https://www.w3.org/WAI/WCAG22/Understanding/text-spacing',
    message: {
      zh: '多行正文行高比偏紧或过松（拉丁建议 1.35–2.2，中文建议 1.45–2.2），请复核阅读舒适度。',
      en: 'Review multi-line body prose line-height ratio (recommended 1.35-2.2 for Latin, 1.45-2.2 for CJK).',
    },
    exceptions: {
      zh: '仅检查至少两行的正文段落，不适用于标题、按钮或紧凑表格单元格。',
      en: 'Applies only to multi-line body prose paragraphs, excluding headings, buttons, and table cells.',
    },
  } as const),
} as const);
