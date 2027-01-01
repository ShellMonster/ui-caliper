import type { ReportLang } from './types/base.js';

export interface RuleBilingualCopy {
  readonly label: Readonly<Record<ReportLang, string>>;
  readonly remediation: Readonly<Record<ReportLang, string>>;
}

/**
 * Single-source-of-truth bilingual (`zh` + `en`) labels and remediation guidance
 * for all 42 core L0 finding rules, used to populate `RULE_CATALOG`.
 */
export const CORE_RULE_COPY = {
  // 1. Sparse Pixel Rails & Dimension Alignment (6 rules)
  'x-rail-left-drift': {
    label: { zh: '左边缘像素导轨偏移', en: 'Left Edge X-Rail Drift' },
    remediation: {
      zh: '统一同列元素的左边距或内边距，使左缘对齐到同一纵向参考线。',
      en: 'Align left margins or padding across column peers so left edges share a single vertical rail.',
    },
  },
  'x-rail-right-drift': {
    label: { zh: '右边缘像素导轨偏移', en: 'Right Edge X-Rail Drift' },
    remediation: {
      zh: '统一同列元素的右边距或容器宽度，使右缘对齐到同一纵向参考线。',
      en: 'Align right margins or widths across column peers so right edges share a single vertical rail.',
    },
  },
  'y-rail-row-misalign': {
    label: { zh: '同行元素基线/中线错位', en: 'Row Vertical Misalignment' },
    remediation: {
      zh: '使用 align-items: center 或一致的行高与纵向外边距，对齐同行控件。',
      en: 'Use align-items: center or consistent line-height and vertical margins to align row peers.',
    },
  },
  'y-rail-card-top-drift': {
    label: { zh: '同行卡片顶边错位', en: 'Card Row Top Drift' },
    remediation: {
      zh: '检查同行卡片的顶部外边距与父网格对齐方式，使顶边位于同一水平导轨。',
      en: 'Check top margins and grid row alignment so peer cards share the same top horizontal rail.',
    },
  },
  'y-rail-card-bottom-drift': {
    label: { zh: '同行卡片底边错位', en: 'Card Row Bottom Drift' },
    remediation: {
      zh: '使用 align-items: stretch 或统一卡片高度结构，避免同行卡片底边参差不齐。',
      en: 'Use align-items: stretch or consistent card height rules so peer cards end on the same bottom rail.',
    },
  },
  'row-height-inconsistent': {
    label: { zh: '同行控件高度不一致', en: 'Inconsistent Row Control Height' },
    remediation: {
      zh: '为同行按钮、输入框和标签统一固定高度或行高加内边距，保持视觉高度一致。',
      en: 'Standardize height or line-height plus padding across same-row buttons and inputs.',
    },
  },

  // 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines (18 rules)
  'sibling-gap-inconsistent': {
    label: { zh: '兄弟元素间距不一致', en: 'Inconsistent Sibling Gap' },
    remediation: {
      zh: '改用容器 gap 属性替代分散的外边距，统一相邻兄弟元素的间距。',
      en: 'Replace ad-hoc per-item margins with a uniform container gap across siblings.',
    },
  },
  'block-gap-collapsed': {
    label: { zh: '区块纵向呼吸间距塌陷', en: 'Collapsed Block Gap' },
    remediation: {
      zh: '为相邻独立内容区块补充明确的纵向间距，避免紧贴造成层级混淆。',
      en: 'Add explicit vertical spacing between distinct content sections so blocks do not touch.',
    },
  },
  'heading-proximity-violation': {
    label: { zh: '标题亲密性层级倒置', en: 'Heading Proximity Violation' },
    remediation: {
      zh: '增大标题上方间距并缩小标题与下方所属内容的间距，明确视觉归属。',
      en: 'Increase space above the heading and tighten space below it so it groups with its own section.',
    },
  },
  'card-padding-asymmetry': {
    label: { zh: '卡片左右内边距不对称', en: 'Card Horizontal Padding Asymmetry' },
    remediation: {
      zh: '检查卡片左右 padding 与内部溢出元素，保持左右留白对称。',
      en: 'Equalize left and right card padding and verify child widths do not crowd one side.',
    },
  },
  'card-padding-vertical-asymmetry': {
    label: { zh: '卡片上下内边距不对称', en: 'Card Vertical Padding Asymmetry' },
    remediation: {
      zh: '平衡卡片顶部与底部的内边距或子元素首尾外边距，消除上下留白失衡。',
      en: 'Balance top and bottom card padding and trim stray first/last child vertical margins.',
    },
  },
  'card-padding-inconsistent': {
    label: { zh: '同类卡片内边距不一致', en: 'Inconsistent Card Padding' },
    remediation: {
      zh: '为同级同类卡片复用同一内边距 token，保持容器节奏统一。',
      en: 'Apply a shared padding token across peer cards at the same hierarchy level.',
    },
  },
  'viewport-margin-asymmetry': {
    label: { zh: '视口左右页边距不对称', en: 'Viewport Margin Asymmetry' },
    remediation: {
      zh: '使用居中容器（margin-inline: auto）或对称页边距，校正主内容左右偏移。',
      en: 'Center the main container with symmetric inline margins so viewport gutters match.',
    },
  },
  'viewport-edge-flush': {
    label: { zh: '元素紧贴视口边缘', en: 'Element Flush Against Viewport Edge' },
    remediation: {
      zh: '为页面容器增加安全外侧留白，避免内容贴边被裁切或产生压迫感。',
      en: 'Add outer container padding so content does not sit flush against the viewport edge.',
    },
  },
  'element-overlap': {
    label: { zh: '元素意外重叠', en: 'Element Overlap' },
    remediation: {
      zh: '排查绝对定位、负外边距或固定定位遮挡，确保独立控件与文本互不重叠。',
      en: 'Resolve absolute positioning, negative margins, or sticky overlays so sibling elements do not overlap.',
    },
  },
  'element-crowded': {
    label: { zh: '相邻交互元素过于拥挤', en: 'Crowded Interactive Elements' },
    remediation: {
      zh: '增大相邻按钮、链接或控件间的间距，避免视觉贴合与误触。',
      en: 'Increase spacing between adjacent interactive controls to prevent visual crowding and mis-taps.',
    },
  },
  'content-clipped-or-overflow': {
    label: { zh: '内容裁切或溢出容器', en: 'Content Clipped or Overflowing' },
    remediation: {
      zh: '放宽容器尺寸、允许合理换行或调整内边距，防止文本与子元素被裁切。',
      en: 'Expand container bounds, allow safe wrapping, or adjust padding so content is not clipped.',
    },
  },
  'grid-column-width-drift': {
    label: { zh: '网格列宽漂移', en: 'Grid Column Width Drift' },
    remediation: {
      zh: '使用显式 grid-template-columns（如 minmax(0, 1fr)），防止内容撑偏同列宽度。',
      en: 'Use explicit grid-template-columns such as minmax(0, 1fr) so content does not skew peer column widths.',
    },
  },
  'container-center-drift': {
    label: { zh: '容器居中偏移', en: 'Container Center Drift' },
    remediation: {
      zh: '核查两侧占位元素、滚动条宽度与外边距设置，使居中容器与父框中心对齐。',
      en: 'Check asymmetric siblings, scrollbar gutters, and margins so centered containers align on center.',
    },
  },
  'form-label-control-misalign': {
    label: { zh: '表单标签与控件未对齐', en: 'Form Label and Control Misalignment' },
    remediation: {
      zh: '统一表单标签宽度与对齐方式，使标签和对应输入控件在水平或垂直轴上对齐。',
      en: 'Standardize form label width and alignment so labels align cleanly with their paired controls.',
    },
  },
  'responsive-stretch-overflow': {
    label: { zh: '宽屏下元素过度拉伸', en: 'Responsive Stretch Overflow' },
    remediation: {
      zh: '为宽屏表单、卡片或阅读容器设置合理 max-width，避免超宽视口下过度拉伸。',
      en: 'Constrain wide-screen containers and controls with an appropriate max-width.',
    },
  },
  'safe-area-violation': {
    label: { zh: '侵犯移动端安全区', en: 'Safe Area Violation' },
    remediation: {
      zh: '适配顶部状态栏与底部手势区安全边距（safe-area-inset），避免内容落入系统遮挡区。',
      en: 'Apply top and bottom safe-area insets so content stays clear of system bars and gesture areas.',
    },
  },
  'touch-target-too-small': {
    label: { zh: '移动端触控热区过小', en: 'Touch Target Too Small' },
    remediation: {
      zh: '扩大交互控件的命中热区至平台建议尺寸（iOS ≥ 44pt，Android ≥ 48dp）。',
      en: 'Expand the interactive hit target to meet platform guidance (iOS >= 44pt, Android >= 48dp).',
    },
  },
  'spacing-off-grid': {
    label: { zh: '间距偏离网格步长', en: 'Spacing Off Grid' },
    remediation: {
      zh: '将元素间距与容器内边距调整为项目设定网格步长（如 4px/8px）的整数倍。',
      en: 'Snap element gaps and container padding to integer multiples of the configured grid step.',
    },
  },

  // 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility (10 rules)
  'pill-text-vertical-asymmetry': {
    label: { zh: '胶囊/按钮文字纵向不居中', en: 'Pill Text Vertical Asymmetry' },
    remediation: {
      zh: '微调按钮 line-height、上下 padding 或字体基线对齐，使文字墨迹在容器内垂直居中。',
      en: 'Adjust line-height, vertical padding, or flex centering so glyph ink sits vertically centered.',
    },
  },
  'pill-group-text-padding-drift': {
    label: { zh: '同行胶囊文字留白不一致', en: 'Pill Group Text Padding Drift' },
    remediation: {
      zh: '为同组按钮或标签统一内边距与字号行高，保持同行光学留白一致。',
      en: 'Unify padding, font-size, and line-height across same-row pills and buttons.',
    },
  },
  'pill-text-horizontal-asymmetry': {
    label: { zh: '胶囊/按钮文字横向不居中', en: 'Pill Text Horizontal Asymmetry' },
    remediation: {
      zh: '平衡按钮左右内边距或校正图标占位宽度，避免文字墨迹明显偏左或偏右。',
      en: 'Balance horizontal padding or icon offsets so button text ink is horizontally centered.',
    },
  },
  'icon-text-misalign': {
    label: { zh: '图标与文字纵向未对齐', en: 'Icon and Text Misalignment' },
    remediation: {
      zh: '使用 inline-flex 与 align-items: center，校正图标与相邻文字的光学中线对齐。',
      en: 'Use inline-flex with align-items: center so icons align optically with adjacent text.',
    },
  },
  'icon-text-gap-drift': {
    label: { zh: '同组图文间距不一致', en: 'Icon-Text Gap Drift' },
    remediation: {
      zh: '在同组带图标控件中统一图标与文字间的 gap 值，保持一致的图文节奏。',
      en: 'Use a consistent gap between icon and label across peer icon-text controls.',
    },
  },
  'icon-text-contact': {
    label: { zh: '图标与文字紧贴或重叠', en: 'Icon and Text Contact' },
    remediation: {
      zh: '增加图标与文字之间的水平间距，消除墨迹接触或重叠。',
      en: 'Increase horizontal spacing between the icon and text so their ink does not touch or overlap.',
    },
  },
  'field-text-optical-drift': {
    label: { zh: '输入框文字纵向偏移', en: 'Field Text Optical Drift' },
    remediation: {
      zh: '调整输入框行高与上下内边距，使输入文本和占位文案在框内垂直居中。',
      en: 'Tune input line-height and vertical padding so field text sits optically centered.',
    },
  },
  'field-group-text-inset-drift': {
    label: { zh: '同组输入框文字左缩进不一致', en: 'Field Group Text Inset Drift' },
    remediation: {
      zh: '统一同组输入框的左侧 padding 与前缀图标占位，使文本起笔位置对齐。',
      en: 'Standardize left padding and prefix offsets across peer inputs so text starts on one column.',
    },
  },
  'low-contrast-text': {
    label: { zh: '文字对比度不足', en: 'Low Text Contrast' },
    remediation: {
      zh: '提高文字与实际渲染背景的亮度对比度至 WCAG AA 标准（正文 ≥ 4.5:1，大字 ≥ 3:1）。',
      en: 'Increase foreground-to-background contrast to meet WCAG AA (4.5:1 normal text, 3:1 large text).',
    },
  },
  'surface-boundary-invisible': {
    label: { zh: '容器表面边界不清晰', en: 'Invisible Surface Boundary' },
    remediation: {
      zh: '增强卡片或输入控件的边框、阴影或背景色差，使表面边界清晰可辨。',
      en: 'Add a visible border, elevation, or stronger background contrast so the surface boundary is clear.',
    },
  },

  // 4. Web DOM Layout Integrity & Media Rules (5 rules)
  'control-unexpected-wrap': {
    label: { zh: '单行控件文字意外换行', en: 'Unexpected Control Text Wrap' },
    remediation: {
      zh: '为按钮、标签或导航项增加宽度或设置 white-space: nowrap，避免短文案折行。',
      en: 'Widen the control or set white-space: nowrap so short button or nav labels stay on one line.',
    },
  },
  'horizontal-page-overflow': {
    label: { zh: '页面横向溢出滚动', en: 'Horizontal Page Overflow' },
    remediation: {
      zh: '定位超宽子元素或 100vw 溢出，收敛宽度或为局部数据区设置内部滚动。',
      en: 'Locate wide children or 100vw overflow and constrain widths or scope horizontal scroll locally.',
    },
  },
  'table-header-cell-misalign': {
    label: { zh: '表头与数据列未对齐', en: 'Table Header and Cell Misalignment' },
    remediation: {
      zh: '统一 th 与 td 的列宽、对齐方式及滚动条补偿，使表头与数据单元格严格对齐。',
      en: 'Align column widths, text-align, and scrollbar offsets between table headers and body cells.',
    },
  },
  'image-aspect-distortion': {
    label: { zh: '图片比例失真或加载破损', en: 'Image Aspect Ratio Distortion' },
    remediation: {
      zh: '设置 object-fit: cover/contain 或保持固有宽高比，并检查破损图片资源地址。',
      en: 'Preserve intrinsic aspect ratio with object-fit: cover/contain and verify broken image sources.',
    },
  },
  'focus-ring-clipped': {
    label: { zh: '焦点环可能被容器裁切', en: 'Focus Ring Clipped' },
    remediation: {
      zh: '使用内缩焦点样式（outline-offset: -2px）或为裁剪容器预留足够内边距以完整显示焦点环。',
      en: 'Use an inset focus indicator or add inner padding so overflow clipping does not cut off focus rings.',
    },
  },

  // 5. Multi-Layer Popover & Overlay Rules (3 rules)
  'popover-anchor-misalign': {
    label: { zh: '浮层与触发锚点未对齐', en: 'Popover Anchor Misalignment' },
    remediation: {
      zh: '校正下拉菜单或气泡浮层的定位偏移，使其边缘或中心与触发控件对齐。',
      en: 'Adjust popover positioning offsets so its edge or center aligns with the trigger element.',
    },
  },
  'popover-anchor-gap': {
    label: { zh: '浮层与触发锚点间距异常', en: 'Popover Anchor Gap' },
    remediation: {
      zh: '调整浮层相对触发元素的间距，避免遮压触发器或脱离过远失去关联。',
      en: 'Set a clean offset between the popover and trigger so it neither overlaps nor floats detached.',
    },
  },
  'popover-viewport-overflow': {
    label: { zh: '浮层超出视口边界', en: 'Popover Viewport Overflow' },
    remediation: {
      zh: '启用浮层边缘翻转（flip）与视口夹紧（shift），确保浮层完整落入当前视口内。',
      en: 'Enable viewport flip/shift collision handling so popovers and menus stay fully within the viewport.',
    },
  },

  // 6. Typography Consistency & Line-Box Integrity (4 rules)
  'peer-font-size-drift': {
    label: { zh: '同类元素字号不一致', en: 'Peer Font Size Drift' },
    remediation: {
      zh: '统一同组、同角色元素的字号 token，消除无意的字号微漂移或静态样式覆盖。',
      en: 'Apply a consistent font-size token across peer elements sharing the same container and role.',
    },
  },
  'heading-size-inversion': {
    label: { zh: '同容器标题字号倒挂', en: 'Heading Size Inversion' },
    remediation: {
      zh: '确保同一容器内上级标题字号不小于紧邻下级标题；如为眉标装饰，可使用全大写或胶囊短标签。',
      en: 'Ensure higher-rank headings are larger than adjacent lower-rank headings within the same container.',
    },
  },
  'text-line-box-cramped': {
    label: { zh: '文本行盒过紧或高度不足', en: 'Cramped Text Line Box' },
    remediation: {
      zh: '增大单行控件绘制高度（至少 1.15× 字号）或多行文本行高（至少 1.05× 字号），避免字形被挤压裁切。',
      en: 'Increase single-line control height (>= 1.15x font size) or multi-line line-height (>= 1.05x font size).',
    },
  },
  'column-control-height-inconsistent': {
    label: { zh: '同列控件视觉高度不一致', en: 'Inconsistent Column Control Height' },
    remediation: {
      zh: '统一同一容器内纵向同列同类控件的可见高度；触控热区可通过透明外扩边距补足 44pt/48dp。',
      en: 'Unify painted heights of same-role controls stacked in a column; preserve 44pt/48dp touch areas via transparent hit padding.',
    },
  },
} as const satisfies Record<string, RuleBilingualCopy>;
