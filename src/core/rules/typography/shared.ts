import { encodeTypographyScopeKey } from '../../typography-roles.js';
import type { VisualAtom } from '../../types/atom.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { PaintRef } from '../../types/paint.js';
import type { TypographySample } from '../../types/typography.js';

export const TYPOGRAPHY_SUBPIXEL_EPS = 0.25;
export const TYPOGRAPHY_FLOAT_EPS = 1e-6;
export const MAX_TYPOGRAPHY_PROBE_VERDICTS = 512;

export function sampleToVisualAtom(
  sample: TypographySample,
  atomById: ReadonlyMap<string, VisualAtom>,
): VisualAtom {
  if (sample.atomId) {
    const existing = atomById.get(sample.atomId);
    if (existing) return existing;
  }
  const kind: VisualAtom['kind'] =
    sample.role === 'page-title' ||
    sample.role === 'dialog-title' ||
    sample.role === 'section-heading' ||
    sample.role === 'card-title' ||
    sample.role === 'body-prose' ||
    sample.role === 'caption-meta' ||
    sample.role === 'list-primary' ||
    sample.role === 'table-header'
      ? 'heading'
      : 'control';
  return {
    id: sample.atomId ?? sample.sampleId,
    kind,
    tag: kind === 'heading' ? 'p' : 'span',
    label: sample.label,
    text: sample.label,
    selector: sample.selector,
    regionId: sample.regionId ?? 'main',
    ancestorAtomIds: [],
    rect: sample.rect,
    ...(sample.visualRect ? { visualRect: sample.visualRect } : {}),
    ...(sample.visibleRect ? { visibleRect: sample.visibleRect } : {}),
    ...(sample.fixedOverlayGroupId ? { fixedOverlayGroupId: sample.fixedOverlayGroupId } : {}),
    ...(sample.groupContainerId ? { controlGroupId: sample.groupContainerId } : {}),
    fontSizePx: sample.fontSize,
    ...(sample.fontWeight !== undefined ? { fontWeight: sample.fontWeight } : {}),
    ...(sample.lineHeight !== undefined ? { lineHeightPx: sample.lineHeight } : {}),
    ...(sample.lineCount !== undefined ? { lineCount: sample.lineCount } : {}),
    ...(sample.headingLevel !== undefined ? { headingLevel: sample.headingLevel } : {}),
    ...(sample.hasDistinctSurface !== undefined ? { hasDistinctSurface: sample.hasDistinctSurface } : {}),
  };
}

export function sampleToPaintRef(
  sample: TypographySample,
  scopeId: string,
): PaintRef {
  return {
    id: sample.sampleId,
    scope: scopeId,
    container: encodeTypographyScopeKey(sample),
    selector: sample.selector,
    rect: sample.rect,
    ...(sample.atomId ? { atomId: sample.atomId } : {}),
    label: sample.label.slice(0, 128),
  };
}

export function pushVerdict(
  out: ProbeVerdict[] | undefined,
  sample: TypographySample,
  scopeId: string,
  rule: ProbeVerdict['rule'],
  state: ProbeVerdict['state'],
  reason?: string,
): void {
  if (!out) return;
  const entry: ProbeVerdict = {
    subject: sampleToPaintRef(sample, scopeId),
    rule,
    state,
    ...(reason ? { reason } : {}),
  };
  if (out.length < MAX_TYPOGRAPHY_PROBE_VERDICTS) {
    out.push(entry);
    return;
  }
  // Never let `passed` entries starve `failed` or `unverified` entries within a rule's quota.
  if (state === 'failed' || state === 'unverified') {
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].state === 'passed') {
        out[i] = entry;
        return;
      }
    }
  }
}

export function formatSigned(val: number): string {
  return val > 0 ? `+${val}` : `${val}`;
}
