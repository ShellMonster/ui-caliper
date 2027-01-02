import {
  MAX_TYPOGRAPHY_CONTAINER_WIDTH,
  MAX_TYPOGRAPHY_FONT_SIZE,
  MAX_TYPOGRAPHY_LABEL_LEN,
  MAX_TYPOGRAPHY_LINE_COUNT,
  MAX_TYPOGRAPHY_LINE_HEIGHT,
  MAX_TYPOGRAPHY_LINE_RECTS,
  MAX_TYPOGRAPHY_SAMPLES,
  MAX_TYPOGRAPHY_SELECTOR_LEN,
} from './limits.js';
import {
  array,
  boolean,
  boundedInt,
  box,
  finite,
  oneOf,
  record,
  rgb,
  string,
  type Check,
} from './record.js';

const boundedTypographyString = (maxLen: number): Check => (value, path) => {
  if (!string(value, path)) return false;
  if ((value as string).length > maxLen) {
    throw new RangeError(`${path} exceeds max length ${maxLen}`);
  }
  return true;
};

const nonEmptyTypographyString = (maxLen: number): Check => (value, path) => {
  if (!boundedTypographyString(maxLen)(value, path)) return false;
  return (value as string).trim().length > 0;
};

const validSampleId: Check = (value, path) => {
  if (!nonEmptyTypographyString(128)(value, path)) return false;
  return !/[\s\x00-\x1f\x7f]/.test(value as string);
};

const positiveFontSize: Check = (value, path) => {
  if (!finite(value, path)) return false;
  const n = value as number;
  if (n <= 0 || n > MAX_TYPOGRAPHY_FONT_SIZE) {
    throw new RangeError(`${path} must be in (0, ${MAX_TYPOGRAPHY_FONT_SIZE}]`);
  }
  return true;
};

const optionalLineHeight: Check = (value, path) => {
  if (!finite(value, path)) return false;
  const n = value as number;
  if (n <= 0 || n > MAX_TYPOGRAPHY_LINE_HEIGHT) {
    throw new RangeError(`${path} must be in (0, ${MAX_TYPOGRAPHY_LINE_HEIGHT}]`);
  }
  return true;
};

const optionalFontScale: Check = (value, path) => {
  if (!finite(value, path)) return false;
  const n = value as number;
  if (n <= 0 || n > 10) {
    throw new RangeError(`${path} must be in (0, 10]`);
  }
  return true;
};

export const typographySampleCheck = record(
  {
    sampleId: validSampleId,
    source: oneOf('css-computed', 'ax-attributed', 'native-bridge'),
    unit: oneOf('px', 'pt', 'dp', 'sp'),
    fontSize: positiveFontSize,
    rect: box,
    selector: nonEmptyTypographyString(MAX_TYPOGRAPHY_SELECTOR_LEN),
    label: boundedTypographyString(MAX_TYPOGRAPHY_LABEL_LEN),
    role: oneOf(
      'page-title',
      'dialog-title',
      'section-heading',
      'card-title',
      'nav-item',
      'segmented-tab',
      'button-solid',
      'button-ghost',
      'menu-option',
      'form-label',
      'field-value',
      'table-header',
      'list-primary',
      'caption-meta',
      'body-prose',
      'excluded-decorative',
    ),
    script: oneOf('cjk', 'latin', 'mixed', 'other'),
  },
  {
    atomId: nonEmptyTypographyString(128),
    fontScale: optionalFontScale,
    fontWeight: boundedInt(100, 1000),
    lineHeight: optionalLineHeight,
    textColorRgb: rgb,
    lineCount: boundedInt(1, MAX_TYPOGRAPHY_LINE_COUNT),
    firstLineBaseline: finite,
    lineRects: array(box, MAX_TYPOGRAPHY_LINE_RECTS),
    visualRect: box,
    visibleRect: box,
    regionId: nonEmptyTypographyString(128),
    scopeTokens: array(boundedTypographyString(MAX_TYPOGRAPHY_SELECTOR_LEN), 16),
    fixedOverlayGroupId: nonEmptyTypographyString(128),
    groupContainerId: nonEmptyTypographyString(256),
    containerWidth: (value, path) => {
      if (!finite(value, path)) return false;
      const n = value as number;
      if (n <= 0 || n > MAX_TYPOGRAPHY_CONTAINER_WIDTH) {
        throw new RangeError(`${path} must be in (0, ${MAX_TYPOGRAPHY_CONTAINER_WIDTH}]`);
      }
      return true;
    },
    slotIndex: boundedInt(0, 64),
    hasDistinctSurface: boolean,
    isSelected: boolean,
    isPlaceholder: boolean,
    isDisabled: boolean,
    isFootnote: boolean,
    headingLevel: boundedInt(1, 6),
    isEyebrowCandidate: boolean,
    dynamicScaleLocked: boolean,
    ambiguousMixedStyle: boolean,
    leadingIconHeight: (value, path) => {
      if (!finite(value, path)) return false;
      const n = value as number;
      if (n < 0 || n > MAX_TYPOGRAPHY_LINE_HEIGHT) {
        throw new RangeError(`${path} must be in [0, ${MAX_TYPOGRAPHY_LINE_HEIGHT}]`);
      }
      return true;
    },
    skipReason: boundedTypographyString(128),
  },
);

export const typographySamplesCheck = array(typographySampleCheck, MAX_TYPOGRAPHY_SAMPLES);
