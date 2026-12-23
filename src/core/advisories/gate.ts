import { compareCanonicalStrings } from '../order.js';
import type { ReportLang } from '../types/base.js';
import type { AdvisoryItemBase, AiSlopSignal } from '../types/l3/advisory.js';

export const MIN_COOCCURRENCE_SIGNALS = 3;
export const MIN_COOCCURRENCE_DIMENSIONS = 2;

export type AiSlopSummaryItem = AdvisoryItemBase & Readonly<{ signals: readonly AiSlopSignal[] }>;

/**
 * Multi-dimension co-occurrence gate for AI-slop advisories:
 * Emits 1 summary advisory ONLY when `>= 3` distinct signal IDs fire across `>= 2`
 * independent dimensions (`color`, `structure`, `type`); otherwise emits `[]`.
 */
export function applyCoOccurrenceGate(
  signals: readonly AiSlopSignal[],
  lang: ReportLang = 'en',
): readonly [] | readonly [AiSlopSummaryItem] {
  const byId = new Map<string, AiSlopSignal>();
  for (const sig of signals) {
    if (!byId.has(sig.id)) {
      byId.set(sig.id, sig);
    }
  }
  const uniqueSignals = [...byId.values()].sort((a, b) => compareCanonicalStrings(a.id, b.id));
  const dimensions = new Set(uniqueSignals.map((s) => s.dimension));

  if (
    uniqueSignals.length < MIN_COOCCURRENCE_SIGNALS ||
    dimensions.size < MIN_COOCCURRENCE_DIMENSIONS
  ) {
    return [];
  }

  const ids = uniqueSignals.map((s) => s.id).join(', ');
  const dims = [...dimensions].sort(compareCanonicalStrings).join(', ');
  const message =
    lang === 'zh'
      ? `检测到跨 ${dimensions.size} 个独立维度（${dims}）共 ${uniqueSignals.length} 项模板化视觉信号（${ids}），建议进行设计品味人工复核（不影响评分与门禁）。`
      : `Detected ${uniqueSignals.length} co-occurring templated visual signals (${ids}) across ${dimensions.size} independent dimensions (${dims}); consider a manual design-taste review (does not affect score or gate).`;

  return [
    {
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
      message,
      signals: uniqueSignals,
    },
  ];
}
