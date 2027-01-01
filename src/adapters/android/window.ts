import { round2 } from '../../core/geometry.js';
import type { LayerKind } from '../../core/types/base.js';
import type { SnapshotSafeArea } from '../../core/types/bounds.js';
import {
  isAndroidKeyboardNode,
  isAndroidNavContainer,
  isSystemNoiseNode,
  parseBounds,
  shortClassName,
} from './geometry.js';
import { MAX_TREE_NODES, type AndroidXmlNode } from './types.js';

function classifyAndroidSystemBar(
  attrs: Record<string, string>,
  isTopLevel: boolean,
): 'status' | 'navigation' | null {
  if (attrs['visible-to-user'] === 'false' || isAndroidKeyboardNode(attrs)) {
    return null;
  }
  const pkg = (attrs.package ?? '').toLowerCase();
  const resId = (attrs['resource-id'] ?? '').toLowerCase();
  const cls = shortClassName(attrs.class);

  if (
    resId === 'android:id/statusbarbackground' ||
    (pkg === 'com.android.systemui' &&
      /(status_bar_container|status_bar_contents|statusbarbackground|status_bar$)/i.test(resId))
  ) {
    return 'status';
  }
  if (
    resId === 'android:id/navigationbarbackground' ||
    (pkg === 'com.android.systemui' &&
      /(navigation_bar_frame|navigation_bar_view|navigation_bar_background|navigationbarbackground|nav_bar_frame)/i.test(
        resId,
      ))
  ) {
    return 'navigation';
  }
  if (isTopLevel && pkg === 'com.android.systemui') {
    if (
      /(volume|toast|pip|bubble|notification|qs_|quick_settings|keyguard|bouncer|screenshot)/i.test(
        resId,
      )
    ) {
      return null;
    }
    if (/StatusBar/i.test(cls)) return 'status';
    if (/NavigationBar/i.test(cls)) return 'navigation';
  }
  return null;
}

/**
 * Extracts verifiable system-bar safe-area insets from raw Android UIAutomator XML nodes.
 * Never infers safe area from keyboards, app toolbars, or floating bars.
 */
export function extractAndroidSafeAreaFromRoots(
  roots: readonly AndroidXmlNode[],
  screenW: number,
  screenH: number,
  density: number,
): SnapshotSafeArea | undefined {
  if (screenW <= 0 || screenH <= 0 || density <= 0) return undefined;
  const edgeTolPx = Math.max(2, Math.round(density));
  const minInsetDp = 4;
  const maxInsetDp = 200;

  let top: number | undefined;
  let bottom: number | undefined;
  let left: number | undefined;
  let right: number | undefined;
  let visited = 0;

  const inspect = (node: AndroidXmlNode, isTopLevel: boolean) => {
    if (visited >= MAX_TREE_NODES) return;
    visited++;
    if (node.attrs['visible-to-user'] === 'false' || isAndroidKeyboardNode(node.attrs)) {
      return;
    }

    const barKind = classifyAndroidSystemBar(node.attrs, isTopLevel);
    if (barKind) {
      const b = parseBounds(node.attrs.bounds);
      if (b) {
        const visLeft = Math.max(0, b.left);
        const visTop = Math.max(0, b.top);
        const visRight = Math.min(screenW, b.right);
        const visBottom = Math.min(screenH, b.bottom);
        const spanW = visRight - visLeft;
        const spanH = visBottom - visTop;
        if (spanW > 0 && spanH > 0) {
          if (barKind === 'status') {
            if (
              b.top <= edgeTolPx &&
              visTop <= edgeTolPx &&
              spanW >= screenW * 0.6 &&
              visBottom <= screenH * 0.25
            ) {
              const insetDp = round2(visBottom / density);
              if (insetDp >= minInsetDp && insetDp <= maxInsetDp) {
                top = top === undefined ? insetDp : Math.max(top, insetDp);
              }
            }
          } else {
            if (
              b.bottom >= screenH - edgeTolPx &&
              visBottom >= screenH - edgeTolPx &&
              spanW >= screenW * 0.6 &&
              screenH - visTop <= screenH * 0.25
            ) {
              const insetDp = round2((screenH - visTop) / density);
              if (insetDp >= minInsetDp && insetDp <= maxInsetDp) {
                bottom = bottom === undefined ? insetDp : Math.max(bottom, insetDp);
              }
            } else if (
              b.left <= edgeTolPx &&
              visLeft <= edgeTolPx &&
              spanH >= screenH * 0.6 &&
              visRight <= screenW * 0.25
            ) {
              const insetDp = round2(visRight / density);
              if (insetDp >= minInsetDp && insetDp <= maxInsetDp) {
                left = left === undefined ? insetDp : Math.max(left, insetDp);
              }
            } else if (
              b.right >= screenW - edgeTolPx &&
              visRight >= screenW - edgeTolPx &&
              spanH >= screenH * 0.6 &&
              screenW - visLeft <= screenW * 0.25
            ) {
              const insetDp = round2((screenW - visLeft) / density);
              if (insetDp >= minInsetDp && insetDp <= maxInsetDp) {
                right = right === undefined ? insetDp : Math.max(right, insetDp);
              }
            }
          }
        }
      }
    }

    for (const child of node.children) {
      inspect(child, false);
    }
  };

  for (const root of roots) {
    inspect(root, true);
  }

  if (
    top === undefined &&
    bottom === undefined &&
    left === undefined &&
    right === undefined
  ) {
    return undefined;
  }

  return {
    insets: {
      ...(top !== undefined ? { top } : {}),
      ...(bottom !== undefined ? { bottom } : {}),
      ...(left !== undefined ? { left } : {}),
      ...(right !== undefined ? { right } : {}),
    },
    source: 'accessibility-tree',
  };
}

export function detectAndroidOverlayKind(
  node: AndroidXmlNode,
): { readonly kind: LayerKind; readonly label: string } | null {
  const cls = shortClassName(node.attrs.class);
  const fullCls = node.attrs.class ?? '';
  const resId = node.attrs['resource-id'] ?? '';
  const text = (node.attrs.text ?? '').trim() || (node.attrs['content-desc'] ?? '').trim();

  if (/(DropDownListView|ListPopupWindow|MenuDropDownListView|PopupMenu|MenuPopup)/i.test(fullCls)) {
    return {
      kind: /(Menu)/i.test(fullCls) ? 'menu' : 'dropdown',
      label: text || cls,
    };
  }
  if (
    /(PopupWindow|PopupDecorView|PopupBackgroundView)/i.test(fullCls) ||
    /(popup_window|dropdown_list)/i.test(resId)
  ) {
    return { kind: 'dropdown', label: text || cls };
  }
  if (/(SnackbarLayout|Snackbar|Toast)/i.test(fullCls)) {
    return { kind: 'popover', label: text || 'Snackbar' };
  }
  if (/(BottomSheet)/i.test(fullCls) || /(bottom_sheet|design_bottom_sheet)/i.test(resId)) {
    return { kind: 'sheet', label: text || 'BottomSheet' };
  }
  if (/(AlertDialog|DialogTitle)/i.test(fullCls) || /(alertTitle|parentPanel|dialog_container)/i.test(resId)) {
    return { kind: 'dialog', label: text || 'AlertDialog' };
  }
  return null;
}

function hasAppStructure(root: AndroidXmlNode): boolean {
  return (
    root.attrs['resource-id'] === 'android:id/content' ||
    root.children.slice(0, 24).some((child) => {
      const { attrs } = child;
      return (
        attrs['visible-to-user'] !== 'false' &&
        !isSystemNoiseNode(attrs) &&
        (attrs['resource-id'] === 'android:id/content' ||
          isAndroidNavContainer(
            shortClassName(attrs.class),
            attrs['resource-id'] ?? '',
            child.children.length,
          ))
      );
    })
  );
}

export function findMainAndroidRoot(
  roots: readonly AndroidXmlNode[],
  screenW?: number,
  screenH?: number,
): AndroidXmlNode | undefined {
  let first: AndroidXmlNode | undefined;
  let firstBounds: ReturnType<typeof parseBounds> = null;
  for (const root of roots) {
    if (
      root.attrs['visible-to-user'] === 'false' ||
      isSystemNoiseNode(root.attrs) ||
      detectAndroidOverlayKind(root)
    ) {
      continue;
    }
    const bounds = parseBounds(root.attrs.bounds);
    if (
      !bounds ||
      bounds.left < 0 ||
      bounds.top < 0 ||
      (screenW !== undefined && bounds.right > screenW) ||
      (screenH !== undefined && bounds.bottom > screenH)
    ) {
      continue;
    }
    if (!firstBounds) {
      first = root;
      firstBounds = bounds;
      continue;
    }
    if (
      bounds.left === 0 &&
      bounds.top === 0 &&
      firstBounds.left > 0 &&
      firstBounds.top > 0 &&
      firstBounds.right < bounds.right &&
      firstBounds.bottom < bounds.bottom &&
      firstBounds.bottom - firstBounds.top < bounds.bottom / 2 &&
      ((bounds.right === screenW && bounds.bottom === screenH) || hasAppStructure(root))
    ) {
      return root;
    }
  }
  return first;
}

export function inferWindowOverlayKind(
  root: AndroidXmlNode,
): { readonly kind: LayerKind; readonly label: string } {
  const direct = detectAndroidOverlayKind(root);
  if (direct) return direct;
  const queue: Array<{ node: AndroidXmlNode; depth: number }> = [{ node: root, depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && visited < 40) {
    const cur = queue.shift()!;
    visited++;
    const detected = detectAndroidOverlayKind(cur.node);
    if (detected) return detected;
    if (cur.depth < 4) {
      for (const c of cur.node.children) {
        queue.push({ node: c, depth: cur.depth + 1 });
      }
    }
  }
  const cls = shortClassName(root.attrs.class);
  const label = (root.attrs['content-desc'] ?? '').trim() || (root.attrs.text ?? '').trim() || cls;
  return { kind: 'popover', label };
}

function validAppPackageAttr(node: AndroidXmlNode): string | undefined {
  if (node.attrs['visible-to-user'] === 'false' || isSystemNoiseNode(node.attrs)) return undefined;
  const rawPkg = (node.attrs.package ?? '').trim();
  if (!rawPkg || rawPkg === 'com.android.systemui' || rawPkg === 'android') return undefined;
  return rawPkg;
}

function findShallowestAppPackage(startNodes: readonly AndroidXmlNode[]): string | undefined {
  let frontier: AndroidXmlNode[] = [...startNodes];
  for (let depth = 0; depth <= 4 && frontier.length > 0; depth++) {
    let bestPkg: string | undefined;
    let bestArea = -1;
    const nextFrontier: AndroidXmlNode[] = [];
    for (let i = 0; i < frontier.length && i < 256; i++) {
      const node = frontier[i];
      if (node.attrs['visible-to-user'] === 'false' || isSystemNoiseNode(node.attrs)) continue;
      const pkg = validAppPackageAttr(node);
      if (pkg) {
        const b = parseBounds(node.attrs.bounds);
        const area = b ? Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top) : 0;
        if (area > bestArea || (area === bestArea && bestPkg !== undefined && pkg < bestPkg)) {
          bestPkg = pkg;
          bestArea = area;
        }
      }
      if (nextFrontier.length < 256) {
        for (let c = 0; c < node.children.length && nextFrontier.length < 256; c++) {
          nextFrontier.push(node.children[c]);
        }
      }
    }
    if (bestPkg) return bestPkg;
    frontier = nextFrontier;
  }
  return undefined;
}

/**
 * Extracts the hosting Android application `package` from the window root / top-level activity
 * container first (shallowest BFS fallback if the root omits `package`), preventing embedded
 * shared-package child components from hijacking the app identity.
 */
export function extractAndroidPackageName(
  mainRoot: AndroidXmlNode | undefined,
  roots: readonly AndroidXmlNode[],
): string | undefined {
  if (mainRoot) {
    const rootPkg = validAppPackageAttr(mainRoot);
    if (rootPkg) return rootPkg;
    const shallowMain = findShallowestAppPackage(mainRoot.children);
    if (shallowMain) return shallowMain;
  }
  return findShallowestAppPackage(roots);
}
