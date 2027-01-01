import { round2 } from '../../core/geometry.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { AndroidHeaderContext, AndroidXmlNode } from './types.js';

export function parseBounds(
  raw: string | undefined,
): { left: number; top: number; right: number; bottom: number } | null {
  if (!raw) return null;
  const m = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(raw.trim());
  if (!m) return null;
  const left = Number(m[1]);
  const top = Number(m[2]);
  const right = Number(m[3]);
  const bottom = Number(m[4]);
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom) ||
    Math.abs(left) > 1_000_000 ||
    Math.abs(top) > 1_000_000 ||
    Math.abs(right) > 1_000_000 ||
    Math.abs(bottom) > 1_000_000
  ) {
    return null;
  }
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

export function toDpBoxRect(
  b: { left: number; top: number; right: number; bottom: number },
  density: number,
): BoxRect {
  const left = round2(b.left / density);
  const top = round2(b.top / density);
  const right = round2(b.right / density);
  const bottom = round2(b.bottom / density);
  const width = round2(right - left);
  const height = round2(bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

export function shortClassName(fullClass: string | undefined): string {
  if (!fullClass) return 'View';
  const idx = fullClass.lastIndexOf('.');
  return idx >= 0 ? fullClass.slice(idx + 1) : fullClass;
}

export function isSystemNoiseNode(attrs: Record<string, string>): boolean {
  const pkg = (attrs.package ?? '').toLowerCase();
  if (
    pkg === 'com.android.systemui' ||
    pkg.includes('inputmethod') ||
    pkg.includes('keyboard') ||
    pkg.includes('gboard')
  ) {
    return true;
  }
  const resId = (attrs['resource-id'] ?? '').toLowerCase();
  if (
    resId.includes('statusbarbackground') ||
    resId.includes('navigationbarbackground') ||
    resId.includes('status_bar') ||
    resId.includes('navigation_bar_background') ||
    resId.startsWith('android:id/navigation_bar')
  ) {
    return true;
  }
  return false;
}

export function isListContainerClass(cls: string): boolean {
  return /(RecyclerView|ListView|GridView|AbsListView|LazyColumn|LazyRow|ViewPager)/i.test(cls);
}

export function isHorizontalRecycler(node: AndroidXmlNode): boolean {
  const orientation = node.attrs.orientation ?? node.attrs['android:orientation'];
  if (orientation) return /^(horizontal|0)$/i.test(orientation);
  let previous: ReturnType<typeof parseBounds> = null;
  for (const child of node.children) {
    const current = parseBounds(child.attrs.bounds);
    if (!current) continue;
    if (
      previous &&
      current.top < previous.bottom &&
      previous.top < current.bottom &&
      (current.left >= previous.right || current.right <= previous.left)
    ) {
      return true;
    }
    previous = current;
  }
  return false;
}

export function isAndroidClipContainer(cls: string, scrollable?: string): boolean {
  if (scrollable === 'true') return true;
  return /(ScrollView|HorizontalScrollView|NestedScrollView|RecyclerView|ListView|GridView|AbsListView|ViewPager|LazyColumn|LazyRow)/i.test(
    cls,
  );
}

export function isAndroidKeyboardNode(attrs: Record<string, string>): boolean {
  const pkg = (attrs.package ?? '').toLowerCase();
  const resId = (attrs['resource-id'] ?? '').toLowerCase();
  return (
    pkg.includes('inputmethod') ||
    pkg.includes('keyboard') ||
    pkg.includes('gboard') ||
    resId.includes('keyboard') ||
    resId.includes('inputmethod')
  );
}

export function isStructuralWrapperClass(cls: string): boolean {
  return (
    isListContainerClass(cls) ||
    /(ScrollView|NestedScrollView|HorizontalScrollView|CoordinatorLayout|DrawerLayout|Toolbar|ActionBar|AppBarLayout|CardView|MaterialCardView|DecorView)/i.test(
      cls,
    )
  );
}

export function resourceIdEntryName(resId: string): string {
  const slashIdx = resId.lastIndexOf('/');
  return slashIdx >= 0 ? resId.slice(slashIdx + 1) : resId;
}

export function isSubtitleOrBodyResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return /(subtitle|sub_title|desc|description|body|summary|caption)/i.test(entry);
}

export function isTitleResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return /(title|header|heading)/i.test(entry);
}

export function isRegionContainerClass(cls: string, resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return (
    /(CardView|MaterialCardView|Toolbar|ActionBar|AppBarLayout|BottomNavigation|NavigationBar|NavigationRailView|TabLayout|DrawerLayout|AlertDialog)/i.test(
      cls,
    ) || /(card|toolbar|header|bottom_nav|tab_bar|dialog|sheet)/i.test(entry)
  );
}

export function isPlainAndroidTextClass(cls: string): boolean {
  return (
    /(TextView)/i.test(cls) &&
    !/(Button|ImageButton|EditText|AutoCompleteTextView|SearchAutoComplete|Chip|CheckedTextView|MenuItemView|ActionMenuItemView)/i.test(
      cls,
    )
  );
}

export function isAndroidLeafWidgetClass(cls: string): boolean {
  return (
    isPlainAndroidTextClass(cls) ||
    /(?:Button|ImageButton|ImageView|EditText|AutoCompleteTextView|SearchAutoComplete|CheckBox|RadioButton|Switch|ToggleButton|CompoundButton|CheckedTextView|MenuItemView|ActionMenuItemView|SeekBar|ProgressBar)$/i.test(
      cls,
    ) ||
    (/(Chip)/i.test(cls) && !/(ChipGroup)/i.test(cls))
  );
}

export function isAndroidNavContainer(cls: string, resId: string, childCount: number): boolean {
  if (isAndroidLeafWidgetClass(cls)) return false;
  if (
    /(Toolbar|ActionBar|AppBarLayout|BottomNavigationView|BottomNavigation|NavigationBarView|NavigationRailView|NavigationBar|TabLayout)/i.test(
      cls,
    )
  ) {
    return true;
  }
  if (childCount <= 0) return false;
  const entry = resourceIdEntryName(resId);
  return /(bottom_nav|tab_bar|toolbar|navigation_bar|nav_bar)/i.test(entry);
}

export function isTopAppBarResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  if (!entry) return false;
  if (/(?:^|[_-])(bottom|footer|tab)(?:$|[_-])/i.test(entry)) return false;
  return (
    /(?:^|[_-])(toolbar|action_?bar|app_?bar|top_?bar|top_?app_?bar|nav_?bar|navigation_?bar|header_?bar)(?:$|[_-])/i.test(
      entry,
    ) || /(?:Toolbar|ActionBar|AppBar|TopBar|TopAppBar|NavBar|NavigationBar|HeaderBar)$/.test(entry)
  );
}

export function isAndroidTextPillControl(
  cls: string,
  resId: string,
  text: string,
  rect: BoxRect,
): boolean {
  return (
    isPlainAndroidTextClass(cls) &&
    text.length > 0 &&
    text.length <= 24 &&
    rect.height >= 16 &&
    rect.height <= 46 &&
    rect.width >= 24 &&
    rect.width <= 260 &&
    /(pill|chip|tag|badge|tab|btn)/i.test(resId)
  );
}

export function isAndroidInteractiveContainerNode(
  cls: string,
  rect: BoxRect,
  clickable: boolean,
  isCardNode: boolean,
): boolean {
  const isSegmentedNode =
    /(TabLayout|ChipGroup|MaterialButtonToggleGroup|Segmented)/i.test(cls) &&
    rect.height >= 24 &&
    rect.height <= 60;
  const isFieldNode = /(EditText|AutoCompleteTextView|SearchAutoComplete)/i.test(cls);
  const isChipNode = /(Chip)/i.test(cls) && !/(ChipGroup)/i.test(cls);
  const isButtonNode = /(Button|ImageButton)/i.test(cls) && !isSegmentedNode;
  return (
    isButtonNode ||
    isFieldNode ||
    isChipNode ||
    isSegmentedNode ||
    (clickable && !isStructuralWrapperClass(cls) && !isCardNode)
  );
}

export function isQualifiedAndroidHeading(
  cls: string,
  resId: string,
  text: string,
  rect: BoxRect,
  headerContext: AndroidHeaderContext,
  inInteractiveControl: boolean,
  clickable: boolean,
): boolean {
  if (!isPlainAndroidTextClass(cls)) return false;
  if (inInteractiveControl || clickable) return false;
  if (text.length === 0 || isSubtitleOrBodyResId(resId)) return false;
  if (isAndroidTextPillControl(cls, resId, text, rect)) return false;

  const resIdName = resourceIdEntryName(resId);
  const hasTitleId = isTitleResId(resId);

  if (headerContext === 'explicit') {
    if (text.length <= 40 && rect.height >= 20 && rect.height <= 48) {
      return true;
    }
    return (
      (!resIdName || hasTitleId) && text.length <= 120 && rect.height >= 18 && rect.height <= 64
    );
  }

  if (headerContext === 'inferred') {
    return (
      (!resIdName || hasTitleId) && text.length <= 120 && rect.height >= 18 && rect.height <= 64
    );
  }

  return hasTitleId && text.length <= 40 && rect.height >= 20 && rect.height <= 48;
}

function hasToolbarTitleChild(
  root: AndroidXmlNode,
  density: number,
  barRect: BoxRect,
  screenW: number,
  screenH: number,
  skipOverlayRoots?: ReadonlySet<AndroidXmlNode>,
): boolean {
  const queue: Array<{ node: AndroidXmlNode; depth: number }> = [];
  for (const child of root.children) queue.push({ node: child, depth: 1 });
  let visited = 0;

  while (queue.length > 0 && visited < 16) {
    const cur = queue.shift()!;
    visited++;
    if (skipOverlayRoots?.has(cur.node)) continue;
    const attrs = cur.node.attrs;
    if (attrs['visible-to-user'] === 'false' || isSystemNoiseNode(attrs)) continue;

    const raw = parseBounds(attrs.bounds);
    if (!raw) continue;
    if (raw.right <= 0 || raw.bottom <= 0 || raw.left >= screenW || raw.top >= screenH) continue;
    const childRect = toDpBoxRect(raw, density);
    if (childRect.width < 2 || childRect.height < 2) continue;

    const cls = shortClassName(attrs.class);
    const resId = attrs['resource-id'] ?? '';
    const clickable = attrs.clickable === 'true';

    if (
      isListContainerClass(cls) ||
      /(ScrollView|NestedScrollView|CardView|MaterialCardView)/i.test(cls) ||
      isAndroidNavContainer(cls, resId, cur.node.children.length)
    ) {
      continue;
    }

    const isCardNode =
      /(CardView|MaterialCardView)/i.test(cls) ||
      (/card/i.test(resId) && cur.node.children.length >= 2);
    if (isAndroidInteractiveContainerNode(cls, childRect, clickable, isCardNode)) {
      continue;
    }

    const text = (attrs.text ?? '').trim();
    if (
      isQualifiedAndroidHeading(cls, resId, text, childRect, 'inferred', false, clickable) &&
      childRect.top >= barRect.top - 2 &&
      childRect.bottom <= barRect.bottom + 2 &&
      childRect.left >= barRect.left - 2 &&
      childRect.right <= barRect.right + 2
    ) {
      return true;
    }

    if (cur.depth < 2) {
      for (const child of cur.node.children) {
        queue.push({ node: child, depth: cur.depth + 1 });
      }
    }
  }
  return false;
}

export function isInferredTopAppBar(
  node: AndroidXmlNode,
  cls: string,
  resId: string,
  rect: BoxRect,
  vw: number,
  vh: number,
  density: number,
  screenW: number,
  screenH: number,
  inOverlayLayer: boolean,
  inScrollContainer: boolean,
  inInteractiveControl: boolean,
  skipOverlayRoots?: ReadonlySet<AndroidXmlNode>,
): boolean {
  if (inOverlayLayer || inScrollContainer || inInteractiveControl) return false;
  if (node.attrs.clickable === 'true' || node.children.length === 0) return false;
  if (!/(ViewGroup|LinearLayout|RelativeLayout|FrameLayout|ConstraintLayout)/i.test(cls)) {
    return false;
  }
  if (!isTopAppBarResId(resId)) return false;
  if (
    rect.top < 0 ||
    rect.top > Math.min(80, vh * 0.18) ||
    rect.bottom > Math.min(180, vh * 0.35) ||
    rect.width < vw * 0.85 ||
    rect.height < 36 ||
    rect.height > 120
  ) {
    return false;
  }
  return hasToolbarTitleChild(node, density, rect, screenW, screenH, skipOverlayRoots);
}

export function bottomNavDestinations(
  children: readonly AndroidXmlNode[],
  density: number,
  screenW: number,
  screenH: number,
): Set<AndroidXmlNode> | undefined {
  if (children.length < 3 || children.length > 12) return;
  const row = [];
  let selected = 0;
  for (const node of children) {
    const { attrs } = node;
    if (attrs.selected === 'true') selected++;
    if (
      shortClassName(attrs.class) !== 'FrameLayout' ||
      attrs['visible-to-user'] === 'false' ||
      (attrs.clickable !== 'true' && !(attrs.selected === 'true' && attrs.focusable === 'true')) ||
      node.children.length !== 1 ||
      node.children[0].attrs['visible-to-user'] === 'false' ||
      isSystemNoiseNode(attrs) ||
      isSystemNoiseNode(node.children[0].attrs)
    ) {
      return;
    }
    const frame = parseBounds(attrs.bounds);
    const inner = parseBounds(node.children[0].attrs.bounds);
    if (
      !frame ||
      !inner ||
      frame.left < 0 ||
      frame.right > screenW ||
      frame.bottom < screenH - 64 * density ||
      frame.bottom > screenH ||
      inner.top < frame.top ||
      inner.bottom > frame.bottom ||
      inner.left - frame.left < 2 * density ||
      frame.right - inner.right < 2 * density
    ) {
      return;
    }
    row.push({ node, ...frame });
  }
  if (selected !== 1) return;
  row.sort((a, b) => a.left - b.left);
  const first = row[0];
  if (row[row.length - 1].right - first.left < screenW * 0.8) return;
  let broken = -1;
  for (let i = 1; i < row.length; i++) {
    if (row[i].top !== first.top || row[i].bottom !== first.bottom) return;
    if (row[i - 1].right !== row[i].left) {
      const gap = row[i].left - row[i - 1].right;
      if (broken !== -1 || row.length < 4 || Math.abs(gap) > (first.bottom - first.top) / 2) return;
      broken = i;
    }
  }
  return new Set(row.filter((_, i) => i !== broken && i !== broken - 1).map((item) => item.node));
}

function isCompactClickableIcon(
  attrs: Record<string, string>,
  density: number,
): { readonly match: boolean; readonly widthDp: number; readonly heightDp: number } {
  const cls = shortClassName(attrs.class);
  if (
    !/(ImageView|ImageButton)/i.test(cls) ||
    attrs.clickable !== 'true' ||
    attrs.enabled === 'false'
  ) {
    return { match: false, widthDp: 0, heightDp: 0 };
  }
  const label = (attrs.text ?? '').trim() || (attrs['content-desc'] ?? '').trim();
  if (!label) return { match: false, widthDp: 0, heightDp: 0 };
  const raw = parseBounds(attrs.bounds);
  if (!raw) return { match: false, widthDp: 0, heightDp: 0 };
  const widthDp = round2((raw.right - raw.left) / density);
  const heightDp = round2((raw.bottom - raw.top) / density);
  if (
    widthDp < 12 ||
    heightDp < 12 ||
    widthDp > 64 ||
    heightDp > 64 ||
    Math.max(widthDp, heightDp) / Math.min(widthDp, heightDp) > 2.5
  ) {
    return { match: false, widthDp, heightDp };
  }
  return { match: true, widthDp, heightDp };
}

export function collectDescendantText(
  root: AndroidXmlNode,
  density = 3,
  hostRect?: BoxRect,
  maxDepth = 6,
  maxNodes = 24,
): {
  text: string;
  ownText: string;
  descendantCount: number;
  hasNestedInteractive: boolean;
  hasNestedNonIconInteractive: boolean;
  nestedCompactIconCount: number;
} {
  const queue: Array<{ node: AndroidXmlNode; depth: number; underInteractive: boolean }> = [];
  for (const c of root.children) queue.push({ node: c, depth: 1, underInteractive: false });

  let visited = 0;
  let foundText = '';
  let ownText = '';
  let hasNestedInteractive = false;
  let hasNestedNonIconInteractive = false;
  let nestedCompactIconCount = 0;

  while (queue.length > 0 && visited < maxNodes) {
    const cur = queue.shift()!;
    visited++;
    const attrs = cur.node.attrs;
    if (attrs['visible-to-user'] === 'false') continue;

    const childCls = attrs.class ?? '';
    const isFieldChild = /(EditText|AutoCompleteTextView|SearchAutoComplete)/i.test(childCls);
    const isInteractiveChild =
      isFieldChild ||
      (attrs.enabled !== 'false' &&
        (attrs.clickable === 'true' || /(Button|Chip)/i.test(childCls)));
    const nextUnderInteractive = cur.underInteractive || isInteractiveChild;

    if (isInteractiveChild) {
      hasNestedInteractive = true;
      const compactIcon = isCompactClickableIcon(attrs, density);
      const isAccessoryWithinHost =
        compactIcon.match &&
        hostRect !== undefined &&
        compactIcon.widthDp <= hostRect.width * 0.4 &&
        hostRect.width - compactIcon.widthDp >= 48;
      if (isAccessoryWithinHost) {
        nestedCompactIconCount++;
      } else {
        hasNestedNonIconInteractive = true;
      }
    }

    const candidate = (attrs.text ?? '').trim() || (attrs['content-desc'] ?? '').trim();
    if (candidate) {
      if (!foundText) foundText = candidate;
      if (!ownText && !nextUnderInteractive) ownText = candidate;
    }

    if (cur.depth < maxDepth) {
      for (const child of cur.node.children) {
        queue.push({ node: child, depth: cur.depth + 1, underInteractive: nextUnderInteractive });
      }
    }
  }

  return {
    text: foundText,
    ownText,
    descendantCount: visited,
    hasNestedInteractive,
    hasNestedNonIconInteractive,
    nestedCompactIconCount,
  };
}
