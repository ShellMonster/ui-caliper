import { VALID_LAYER_KINDS, type LayerKind } from '../../core/types/base.js';

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeSeverityClass(severity: unknown): 'error' | 'warn' {
  return severity === 'error' ? 'error' : 'warn';
}

export function safeLayerKindLabel(kind: unknown): string {
  const s = String(kind ?? '');
  return VALID_LAYER_KINDS.has(s as LayerKind) ? s : 'layer';
}

export function safeLayerClass(kind: unknown): 'layer-base' | 'layer-overlay' {
  return kind === 'base' ? 'layer-base' : 'layer-overlay';
}
