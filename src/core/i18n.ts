import type { ReportLang } from './types/base.js';

export function normalizeReportLang(lang: unknown): ReportLang {
  if (lang === undefined || lang === 'zh') return 'zh';
  if (lang === 'en') return 'en';
  throw new RangeError(`ReportLang must be "zh" or "en", got ${String(lang)}`);
}

export function pickLang(lang: ReportLang | undefined, zh: string, en: string): string {
  return lang === 'en' ? en : zh;
}
