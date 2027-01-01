import { HIT_BOUNDS_LABELS, hitBoundsKind, resolveHitRect } from '../../evidence/bounds.js';
import { isMobilePlatform } from '../../evidence/confidence.js';
import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { SafeAreaEvidenceSource } from '../../types/bounds.js';
import type { SpacingEvalSession } from './context.js';
import { isInsideNavContainer, isNavContainerTag } from './nav.js';

/**
 * Rules 9 & 10: Mobile-only (`safe-area-violation` & `touch-target-too-small`).
 * Strictly `'ios'` and `'android'`; `'web'` and `'macos'` do not inherit mobile touch rules.
 */
export function checkMobileSafeAreaAndTouchTargets(session: SpacingEvalSession): void {
  const {
    platform,
    resolvedSafeArea,
    customMinTouchTarget,
    canonicalAtoms,
    atomById,
    viewport,
    lang,
    unit,
  } = session;
  if (!isMobilePlatform(platform)) return;

  const topEdge = resolvedSafeArea.top;
  const bottomEdge = resolvedSafeArea.bottom;
  const leftEdge = resolvedSafeArea.left;
  const rightEdge = resolvedSafeArea.right;
  const topInset = topEdge?.inset ?? 0;
  const bottomInset = bottomEdge?.inset ?? 0;
  const leftInset = leftEdge?.inset ?? 0;
  const rightInset = rightEdge?.inset ?? 0;
  const minTouchTarget = customMinTouchTarget ?? (platform === 'ios' ? 44 : 48);
  const targetSize = `${minTouchTarget}×${minTouchTarget}${unit}`;
  const targetGuidance =
    customMinTouchTarget !== undefined
      ? pickLang(lang, `配置阈值 ${targetSize}`, `the configured threshold of ${targetSize}`)
      : platform === 'ios'
        ? pickLang(
            lang,
            `Apple HIG 默认推荐尺寸 ${targetSize}（最小尺寸 28×28pt）`,
            `the Apple HIG default recommendation of ${targetSize} (minimum size 28×28pt)`,
          )
        : pickLang(lang, `Android 建议 ${targetSize}`, `the Android-recommended ${targetSize}`);
  const insetNotes: Record<SafeAreaEvidenceSource, string> = {
    'explicit-config': pickLang(lang, '显式配置', 'explicit config'),
    'window-insets': pickLang(lang, '系统窗口安全区实测', 'measured window insets'),
    'accessibility-tree': pickLang(lang, '无障碍树', 'accessibility tree'),
    'heuristic-default': pickLang(
      lang,
      '估算安全区，请结合真机实测 inset 复核',
      'estimated safe area (unmeasured fallback). Verify against actual device insets',
    ),
  };

  for (const atom of canonicalAtoms) {
    if (atom.kind !== 'control') continue;
    if (isNavContainerTag(atom.tag)) continue;

    const inNavSubtree = isInsideNavContainer(atom, atomById);

    // Rule 9: Safe-area intrusion
    if (!inNavSubtree) {
      if (topEdge && topInset > 0 && atom.rect.top < topInset - 1) {
        const intrusion = round2(topInset - atom.rect.top);
        const topIsInferred = !topEdge.confirmed;
        session.pushFinding(
          'safe-area-violation',
          'spacing',
          'error',
          atom,
          atom,
          round2(-intrusion),
          pickLang(
            lang,
            `交互控件侵入顶部安全区：${atom.label} 顶边 ${atom.rect.top}${unit} < 顶部安全区 ${topInset}${unit}（侵入 ${intrusion}${unit}） · ${insetNotes[topEdge.source]}`,
            `Control intrudes into top safe area: ${atom.label} top ${atom.rect.top}${unit} < safe top ${topInset}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[topEdge.source]}`,
          ),
          {
            kind: 'safe-area',
            direction: 'top',
            measuredPx: atom.rect.top,
            expectedPx: topInset,
            safeAreaLineY: topInset,
            highlightRect: makeBoxRect(0, 0, viewport.width, topInset),
            evidenceSource: topEdge.source,
            isInferred: topIsInferred,
            unit,
          },
          'top',
        );
      }
      if (
        bottomEdge &&
        bottomInset > 0 &&
        atom.rect.bottom > viewport.height - bottomInset + 1 &&
        !(
          atom.insideScrollWrapper === true &&
          atom.rect.top < viewport.height - bottomInset &&
          Boolean(atom.visibleRect && atom.visibleRect.height < atom.rect.height - 1)
        )
      ) {
        const safeBottomY = round2(viewport.height - bottomInset);
        const intrusion = round2(atom.rect.bottom - safeBottomY);
        const bottomIsInferred = !bottomEdge.confirmed;
        session.pushFinding(
          'safe-area-violation',
          'spacing',
          'error',
          atom,
          atom,
          intrusion,
          pickLang(
            lang,
            `交互控件侵入底部安全区：${atom.label} 底边 ${atom.rect.bottom}${unit} > 安全底线 ${safeBottomY}${unit}（底部安全区 ${bottomInset}${unit}，侵入 ${intrusion}${unit}） · ${insetNotes[bottomEdge.source]}`,
            `Control intrudes into bottom safe area: ${atom.label} bottom ${atom.rect.bottom}${unit} > safe bottom ${safeBottomY}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[bottomEdge.source]}`,
          ),
          {
            kind: 'safe-area',
            direction: 'bottom',
            measuredPx: round2(viewport.height - atom.rect.bottom),
            expectedPx: bottomInset,
            safeAreaLineY: safeBottomY,
            highlightRect: makeBoxRect(0, safeBottomY, viewport.width, viewport.height),
            evidenceSource: bottomEdge.source,
            isInferred: bottomIsInferred,
            unit,
          },
          'bottom',
        );
      }
      if (leftEdge && leftInset > 0 && atom.rect.left < leftInset - 1) {
        const intrusion = round2(leftInset - atom.rect.left);
        const leftIsInferred = !leftEdge.confirmed;
        session.pushFinding(
          'safe-area-violation',
          'spacing',
          'error',
          atom,
          atom,
          round2(-intrusion),
          pickLang(
            lang,
            `交互控件侵入左侧安全区：${atom.label} 左边 ${atom.rect.left}${unit} < 左侧安全区 ${leftInset}${unit}（侵入 ${intrusion}${unit}） · ${insetNotes[leftEdge.source]}`,
            `Control intrudes into left safe area: ${atom.label} left ${atom.rect.left}${unit} < safe left ${leftInset}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[leftEdge.source]}`,
          ),
          {
            kind: 'safe-area',
            direction: 'left',
            measuredPx: atom.rect.left,
            expectedPx: leftInset,
            safeAreaLineX: leftInset,
            highlightRect: makeBoxRect(0, 0, leftInset, viewport.height),
            evidenceSource: leftEdge.source,
            isInferred: leftIsInferred,
            unit,
          },
          'left',
        );
      }
      if (rightEdge && rightInset > 0 && atom.rect.right > viewport.width - rightInset + 1) {
        const safeRightX = round2(viewport.width - rightInset);
        const intrusion = round2(atom.rect.right - safeRightX);
        const rightIsInferred = !rightEdge.confirmed;
        session.pushFinding(
          'safe-area-violation',
          'spacing',
          'error',
          atom,
          atom,
          intrusion,
          pickLang(
            lang,
            `交互控件侵入右侧安全区：${atom.label} 右边 ${atom.rect.right}${unit} > 安全右线 ${safeRightX}${unit}（右侧安全区 ${rightInset}${unit}，侵入 ${intrusion}${unit}） · ${insetNotes[rightEdge.source]}`,
            `Control intrudes into right safe area: ${atom.label} right ${atom.rect.right}${unit} > safe right ${safeRightX}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[rightEdge.source]}`,
          ),
          {
            kind: 'safe-area',
            direction: 'right',
            measuredPx: round2(viewport.width - atom.rect.right),
            expectedPx: rightInset,
            safeAreaLineX: safeRightX,
            highlightRect: makeBoxRect(safeRightX, 0, viewport.width, viewport.height),
            evidenceSource: rightEdge.source,
            isInferred: rightIsInferred,
            unit,
          },
          'right',
        );
      }
    }

    // Rule 10: Minimum touch target size
    if (atom.isDisabled) continue;
    const hit = resolveHitRect(atom);
    if (hit.rect.width < minTouchTarget - 0.5 || hit.rect.height < minTouchTarget - 0.5) {
      const kind = hitBoundsKind(hit);
      const label = HIT_BOUNDS_LABELS[kind];
      const shortfall = round2(
        Math.max(0, minTouchTarget - hit.rect.width, minTouchTarget - hit.rect.height),
      );
      session.pushFinding(
        'touch-target-too-small',
        'size',
        'warn',
        atom,
        atom,
        round2(-shortfall),
        pickLang(
          lang,
          `触控热区偏小风险：${atom.label}（${label.zh}）${hit.rect.width}×${hit.rect.height}${unit}，低于${targetGuidance}`,
          `Touch target size risk: ${atom.label} (${label.en.toLowerCase()}) is ${hit.rect.width}×${hit.rect.height}${unit}, below ${targetGuidance}`,
        ),
        {
          kind: 'touch-target',
          ...(kind === 'measured'
            ? { measuredPx: round2(Math.min(hit.rect.width, hit.rect.height)) }
            : {}),
          expectedPx: minTouchTarget,
          ...(hit.source ? { evidenceSource: hit.source } : {}),
          ...(kind === 'estimated' ? { isInferred: true } : {}),
          unit,
        },
        'touch',
      );
    }
  }
}
