import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import { RULE_CATALOG } from '../../rule-catalog.js';
import type { VisualAtom } from '../../types/atom.js';
import type { SpacingEvalSession } from './context.js';

/**
 * Rule 7g (P3): `responsive-stretch-overflow`
 * Ultra-wide desktop sanity check: unconstrained single-line input fields
 * stretching >= 1200 logical units and >= 72% of a desktop viewport (>= 1600px/pt).
 */
export function checkResponsiveStretchOverflow(
  session: SpacingEvalSession,
  fieldAtoms: readonly VisualAtom[],
): void {
  const { platform, viewport, lang, unit } = session;
  if (
    !RULE_CATALOG['responsive-stretch-overflow'].applicablePlatforms.includes(platform) ||
    viewport.width < 1600
  ) {
    return;
  }

  for (const fld of fieldAtoms) {
    if (session.isFindingsFull()) break;
    if (
      fld.rect.width >= 1200 &&
      fld.rect.width >= viewport.width * 0.72 &&
      fld.rect.height <= 56
    ) {
      const excess = round2(fld.rect.width - 960);
      session.pushFinding(
        'responsive-stretch-overflow',
        'size',
        'warn',
        fld,
        fld,
        excess,
        pickLang(
          lang,
          `大屏输入框过度拉伸失控：${fld.label} 宽度达 ${fld.rect.width}${unit}（占视口 ${Math.round((fld.rect.width / viewport.width) * 100)}%），建议给表单容器增加 max-width`,
          `Unconstrained ultra-wide input stretch: ${fld.label} spans ${fld.rect.width}${unit} (${Math.round((fld.rect.width / viewport.width) * 100)}% of viewport); add a max-width container`,
        ),
        {
          kind: 'width',
          direction: 'horizontal',
          measuredPx: fld.rect.width,
          expectedPx: 960,
          highlightRect: fld.rect,
          unit,
        },
        'stretch',
      );
    }
  }
}
