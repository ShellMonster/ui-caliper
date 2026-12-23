import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { SpacingEvalSession } from './context.js';

export function isNavContainerTag(tag: string): boolean {
  return /(navigationbar|navigationbarview|navigationrailview|bottomnavigationview|bottomnavigation|tabbar|tablayout|toolbar|appbarlayout|appbar|actionbar|statusbar|^nav$)/i.test(
    tag.trim(),
  );
}

export function isInsideNavContainer(
  atom: VisualAtom,
  atomById: ReadonlyMap<string, VisualAtom>,
): boolean {
  if (atom.inNavContainer === true || isNavContainerTag(atom.tag)) return true;
  for (const ancId of atom.ancestorAtomIds) {
    const anc = atomById.get(ancId);
    if (anc && (anc.inNavContainer === true || isNavContainerTag(anc.tag))) return true;
  }
  return false;
}

/**
 * Rule 3c (W2-F0): Right-edge viewport clipping for non-scrollable navigation links.
 * Catches top-bar nav items extending past viewport right edge even when header/body hides overflow.
 */
export function checkNavRightEdgeClip(session: SpacingEvalSession): void {
  const { viewport, layerKind, canonicalAtoms, lang, unit } = session;
  const isEdgeDockedOverlayLayer = layerKind === 'drawer' || layerKind === 'sheet';
  if (viewport.width < 200 || isEdgeDockedOverlayLayer) return;

  for (const atom of canonicalAtoms) {
    if (session.isFindingsFull()) break;
    if (atom.subKind !== 'nav-link' || atom.insideScrollWrapper) continue;
    if (atom.rect.top < -1 || atom.rect.bottom > viewport.height + 1) continue;
    if (
      atom.rect.left >= 0 &&
      atom.rect.left < viewport.width - 4 &&
      atom.rect.right > viewport.width + 2
    ) {
      const overflowPx = round2(atom.rect.right - viewport.width);
      session.pushFinding(
        'content-clipped-or-overflow',
        'spacing',
        overflowPx >= 4 ? 'error' : 'warn',
        atom,
        atom,
        overflowPx,
        pickLang(
          lang,
          `导航链接超出视口右边缘被裁切：${atom.label} 右缘超出视口 ${overflowPx}${unit}`,
          `Navigation link clipped past right viewport edge: ${atom.label} protrudes ${overflowPx}${unit} beyond viewport`,
        ),
        {
          kind: 'overflow',
          direction: 'right',
          measuredPx: overflowPx,
          expectedPx: 0,
          highlightRect: makeBoxRect(
            Math.max(atom.rect.left, viewport.width - 8),
            atom.rect.top,
            viewport.width,
            atom.rect.bottom,
          ),
          unit,
        },
        'nav-vp-clip-r',
      );
    }
  }
}
