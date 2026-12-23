import type { GuidelineProfile, PlatformKind } from './types.js';

export const PLATFORM_PROFILES = {
  android: 'material3', ios: 'ios-hig', web: 'web-wcag', macos: 'macos-hig',
} as const satisfies Record<PlatformKind, GuidelineProfile>;

export const GUIDELINE_PROFILES = ['off', 'auto', ...Object.values(PLATFORM_PROFILES)] as const;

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
    level: 'info',
    basis: 'platform-recommendation',
    action: 'review',
    autoFix: false,
    affectsScore: false,
    affectsGate: false,
    message: {
      zh: 'Android 紧凑单栏正文的起止边距通常为 16dp，请结合内容复核。',
      en: 'Review the body margins against the usual 16dp for a compact single-column Android layout.',
    },
    exceptions: {
      zh: '不适用于全幅媒体、横向滚动区、侧栏或浮层。',
      en: 'Excludes full-bleed media, horizontal scrollers, sidebars and overlays.',
    },
  } as const),
} as const);
