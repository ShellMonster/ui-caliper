import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import { decodePng, MAX_PNG_INPUT_BYTES } from '../../core/png-codec.js';
import type {
  AtomKind,
  BoxRect,
  CaptureSnapshot,
  LayerKind,
  LayerMeta,
  ReportLang,
  SnapshotSafeArea,
  VisualAtom,
} from '../../core/types.js';
import '../native-layer-occlusions.js';
import {
  computeSharedFrameOpticalOcclusions,
  type NativeLayerOcclusionNode,
} from '../native-layer-occlusions.js';
import {
  applyNativeElementBounds,
  applyNativeElementBoundsAcrossLayers,
  computeClippedVisibleRect,
  intersectClipBounds,
  isFullyClippedByBounds,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
  type ClipBounds,
  type NativeCaptureMeasurements,
} from '../native-bounds-evidence.js';

const execFileAsync = promisify(execFile);

export const MAX_ANDROID_TREE_BYTES = 20 * 1024 * 1024;
const MAX_TREE_DEPTH = 128;
const MAX_TREE_NODES = 50_000;

export interface AndroidParseOptions {
  /** Display density multiplier (e.g. 2.625 for 420dpi, 3 for xxhdpi). Default: 3 */
  readonly density?: number;
  /** Physical screen width in pixels (inferred from root node or screenshot if omitted). */
  readonly screenWidthPx?: number;
  /** Physical screen height in pixels (inferred from root node or screenshot if omitted). */
  readonly screenHeightPx?: number;
  /** Cap sampled rows per RecyclerView / ListView. Default: 20 */
  readonly maxRowsPerList?: number;
  /** Hard cap on extracted atoms. Default: 1200 */
  readonly maxAtoms?: number;
  /** Report language for generated base layer labels (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}

export interface AndroidParseResult {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly screenSizePx: NonNullable<CaptureSnapshot['screenSizePx']>;
  readonly density: number;
  readonly atoms: VisualAtom[];
  readonly safeArea?: SnapshotSafeArea;
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly virtualItemsSampled: number;
    readonly extractTimeMs: number;
  };
}

export interface AndroidLayerParseResult extends AndroidParseResult {
  readonly layer: LayerMeta;
}

export interface AndroidCaptureOptions {
  /** Target ADB device serial (optional when only one device/emulator is connected). */
  readonly serial?: string;
  /** Override screen density instead of querying `adb shell wm density`. */
  readonly density?: number;
  /** Command timeout in ms (1000..120000). Default: 15000 */
  readonly timeoutMs?: number;
  /** Custom parse options. */
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}

interface AndroidXmlNode {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: AndroidXmlNode[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function validateOptionalPositive(
  name: string,
  val: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
    throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${String(val)}`);
  }
  return val;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

function parseXmlAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  // Supports both double-quoted and single-quoted XML attributes
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Bounded, zero-dependency XML tree scanner for Android `uiautomator dump`.
 * Supports single & double-quoted attributes, verifies closing tag balance, and enforces
 * hard node-count and nesting-depth caps before building an unbounded DOM in memory.
 */
function parseUiAutomatorXmlTree(xml: string): AndroidXmlNode[] {
  if (Buffer.byteLength(xml, 'utf8') > MAX_ANDROID_TREE_BYTES) {
    throw new RangeError(
      `Android UIAutomator XML exceeds size limit ${MAX_ANDROID_TREE_BYTES} bytes`,
    );
  }

  const roots: AndroidXmlNode[] = [];
  const stack: AndroidXmlNode[] = [];
  let parsedNodes = 0;
  let truncatedByLimit = false;

  let i = 0;
  const len = xml.length;
  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;

    // Skip comments, processing instructions, DOCTYPE/CDATA
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end < 0) throw new Error('Malformed Android XML: unterminated comment');
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) throw new Error('Malformed Android XML: unterminated processing instruction');
      i = end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      if (end < 0) throw new Error('Malformed Android XML: unterminated declaration');
      i = end + 1;
      continue;
    }

    // Find closing '>' outside quoted attribute values
    let quote: '"' | "'" | null = null;
    let gt = -1;
    for (let j = lt + 1; j < len; j++) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt < 0) throw new Error('Malformed Android XML: unterminated tag');

    const rawTag = xml.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag) continue;

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      if (closeName === 'hierarchy') continue;
      if (stack.length === 0) {
        throw new Error(`Malformed Android XML: unexpected closing tag </${closeName}>`);
      }
      const top = stack[stack.length - 1];
      if (top.tag !== closeName) {
        throw new Error(
          `Malformed Android XML: mismatched closing tag </${closeName}>, expected </${top.tag}>`,
        );
      }
      stack.pop();
      continue;
    }

    const isSelfClosing = rawTag.endsWith('/');
    const body = isSelfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = body.search(/\s/);
    const tagName = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
    const attrPart = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : '';

    if (tagName === 'hierarchy') continue;
    if (tagName !== 'node') continue;

    if (parsedNodes >= MAX_TREE_NODES) {
      truncatedByLimit = true;
      break;
    }
    if (stack.length >= MAX_TREE_DEPTH) {
      // Skip overly deep subtrees safely while maintaining tag stack consistency
      if (!isSelfClosing) {
        stack.push({ tag: tagName, attrs: {}, children: [] });
      }
      continue;
    }

    parsedNodes++;
    const node: AndroidXmlNode = {
      tag: tagName,
      attrs: parseXmlAttributes(attrPart),
      children: [],
    };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      roots.push(node);
    }
    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  if (!truncatedByLimit && stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    throw new Error(`Malformed Android XML: unclosed tag <${unclosed.tag}>`);
  }

  return roots;
}

function parseBounds(
  raw: string | undefined,
): { left: number; top: number; right: number; bottom: number } | null {
  if (!raw) return null;
  const m = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(raw.trim());
  if (!m) return null;
  const left = Number(m[1]);
  const top = Number(m[2]);
  const right = Number(m[3]);
  const bottom = Number(m[4]);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

function toDpBoxRect(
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

function shortClassName(fullClass: string | undefined): string {
  if (!fullClass) return 'View';
  const idx = fullClass.lastIndexOf('.');
  return idx >= 0 ? fullClass.slice(idx + 1) : fullClass;
}

function isSystemNoiseNode(attrs: Record<string, string>): boolean {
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

function isListContainerClass(cls: string): boolean {
  return /(RecyclerView|ListView|GridView|AbsListView|LazyColumn|LazyRow|ViewPager)/i.test(cls);
}

function isAndroidClipContainer(cls: string): boolean {
  return /(ScrollView|HorizontalScrollView|NestedScrollView|RecyclerView|ListView|GridView|AbsListView|ViewPager|LazyColumn|LazyRow)/i.test(
    cls,
  );
}

function isAndroidKeyboardNode(attrs: Record<string, string>): boolean {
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
 * Extracts verifiable system-bar safe-area insets from raw Android UIAutomator XML nodes
 * (`android:id/statusBarBackground`, `android:id/navigationBarBackground`, and `com.android.systemui`
 * status/navigation bar containers). Never infers safe area from keyboards, app toolbars, or floating bars.
 */
function extractAndroidSafeAreaFromRoots(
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
            // Navigation bar may sit at bottom (portrait or gesture landscape) or left/right (3-button landscape).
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

function isStructuralWrapperClass(cls: string): boolean {
  return (
    isListContainerClass(cls) ||
    /(ScrollView|NestedScrollView|HorizontalScrollView|CoordinatorLayout|DrawerLayout|Toolbar|ActionBar|AppBarLayout|CardView|MaterialCardView|DecorView)/i.test(
      cls,
    )
  );
}

function resourceIdEntryName(resId: string): string {
  const slashIdx = resId.lastIndexOf('/');
  return slashIdx >= 0 ? resId.slice(slashIdx + 1) : resId;
}

function isSubtitleOrBodyResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return /(subtitle|sub_title|desc|description|body|summary|caption)/i.test(entry);
}

function isTitleResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return /(title|header|heading)/i.test(entry);
}

function isRegionContainerClass(cls: string, resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  return (
    /(CardView|MaterialCardView|Toolbar|ActionBar|AppBarLayout|BottomNavigation|NavigationBar|NavigationRailView|TabLayout|DrawerLayout|AlertDialog)/i.test(
      cls,
    ) || /(card|toolbar|header|bottom_nav|tab_bar|dialog|sheet)/i.test(entry)
  );
}

function isAndroidLeafWidgetClass(cls: string): boolean {
  return (
    isPlainAndroidTextClass(cls) ||
    /(?:Button|ImageButton|ImageView|EditText|AutoCompleteTextView|SearchAutoComplete|CheckBox|RadioButton|Switch|ToggleButton|CompoundButton|CheckedTextView|MenuItemView|ActionMenuItemView|SeekBar|ProgressBar)$/i.test(
      cls,
    ) ||
    (/(Chip)/i.test(cls) && !/(ChipGroup)/i.test(cls))
  );
}

function isAndroidNavContainer(cls: string, resId: string, childCount: number): boolean {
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

function isTopAppBarResId(resId: string): boolean {
  const entry = resourceIdEntryName(resId);
  if (!entry) return false;
  if (/(?:^|[_-])(bottom|footer|tab)(?:$|[_-])/i.test(entry)) return false;
  return (
    /(?:^|[_-])(toolbar|action_?bar|app_?bar|top_?bar|top_?app_?bar|nav_?bar|navigation_?bar|header_?bar)(?:$|[_-])/i.test(
      entry,
    ) || /(?:Toolbar|ActionBar|AppBar|TopBar|TopAppBar|NavBar|NavigationBar|HeaderBar)$/.test(entry)
  );
}

type AndroidHeaderContext = 'none' | 'explicit' | 'inferred';

function isPlainAndroidTextClass(cls: string): boolean {
  return (
    /(TextView)/i.test(cls) &&
    !/(Button|ImageButton|EditText|AutoCompleteTextView|SearchAutoComplete|Chip|CheckedTextView|MenuItemView|ActionMenuItemView)/i.test(
      cls,
    )
  );
}

function isAndroidTextPillControl(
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

function isAndroidInteractiveContainerNode(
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

/**
 * Single source of truth for Android heading qualification shared by both
 * atom extraction and degraded-ViewGroup top app bar inference.
 */
function isQualifiedAndroidHeading(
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
    return (!resIdName || hasTitleId) && text.length <= 120 && rect.height >= 18 && rect.height <= 64;
  }

  if (headerContext === 'inferred') {
    return (!resIdName || hasTitleId) && text.length <= 120 && rect.height >= 18 && rect.height <= 64;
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

function isInferredTopAppBar(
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

// A row of selected/selectable destinations can share hit-frame edges. Require
// visible inset content and a continuous row, not just padding on one button.
function bottomNavDestinations(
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
      shortClassName(attrs.class) !== 'FrameLayout' || attrs['visible-to-user'] === 'false' ||
      (attrs.clickable !== 'true' && !(attrs.selected === 'true' && attrs.focusable === 'true')) ||
      node.children.length !== 1 || node.children[0].attrs['visible-to-user'] === 'false' ||
      isSystemNoiseNode(attrs) || isSystemNoiseNode(node.children[0].attrs)
    ) return;
    const frame = parseBounds(attrs.bounds);
    const inner = parseBounds(node.children[0].attrs.bounds);
    if (
      !frame || !inner || frame.left < 0 || frame.right > screenW ||
      frame.bottom < screenH - 64 * density || frame.bottom > screenH ||
      inner.top < frame.top || inner.bottom > frame.bottom ||
      inner.left - frame.left < 2 * density || frame.right - inner.right < 2 * density
    ) return;
    row.push({ node, ...frame });
  }
  if (selected !== 1) return;
  row.sort((a, b) => a.left - b.left);
  const first = row[0];
  if (row[row.length - 1].right - first.left < screenW * 0.8) return;
  // One changed edge must not turn the remaining seams into spurious warnings.
  // Keep both sides of that edge as ordinary buttons for positive-gap checks.
  let broken = -1;
  for (let i = 1; i < row.length; i++) {
    if (row[i].top !== first.top || row[i].bottom !== first.bottom) return;
    if (row[i - 1].right !== row[i].left) {
      const gap = row[i].left - row[i - 1].right;
      if (broken !== -1 || row.length < 4 || Math.abs(gap) > (first.bottom - first.top) / 2) return;
      broken = i;
    }
  }
  return new Set(row.filter((_, i) => i !== broken && i !== broken - 1).map(item => item.node));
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

/**
 * Bounded BFS collector for nested Jetpack Compose / custom Android container labels
 * (e.g. clickable `ViewGroup > Row > TextView`), preventing missed controls and unbounded scans.
 */
function collectDescendantText(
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

function detectAndroidOverlayKind(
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
  if (/(PopupWindow|PopupDecorView|PopupBackgroundView)/i.test(fullCls) || /(popup_window|dropdown_list)/i.test(resId)) {
    return { kind: 'dropdown', label: text || cls };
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
  return root.attrs['resource-id'] === 'android:id/content' ||
    root.children.slice(0, 24).some((child) => {
      const { attrs } = child;
      return attrs['visible-to-user'] !== 'false' && !isSystemNoiseNode(attrs) &&
        (attrs['resource-id'] === 'android:id/content' ||
          isAndroidNavContainer(shortClassName(attrs.class), attrs['resource-id'] ?? '', child.children.length));
    });
}

// Plain secondary windows have no reliable z-order or role in UIAutomator.
// Preserve document order unless display bounds or app structure resolve it.
function findMainAndroidRoot(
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
    ) continue;
    const bounds = parseBounds(root.attrs.bounds);
    if (
      !bounds || bounds.left < 0 || bounds.top < 0 ||
      (screenW !== undefined && bounds.right > screenW) ||
      (screenH !== undefined && bounds.bottom > screenH)
    ) continue;
    if (!firstBounds) {
      first = root;
      firstBounds = bounds;
      continue;
    }
    // Only displace a small inset hint. A slightly taller origin-aligned
    // FrameLayout can itself be an overflowing popup above an inset app.
    if (
      bounds.left === 0 && bounds.top === 0 &&
      firstBounds.left > 0 && firstBounds.top > 0 &&
      firstBounds.right < bounds.right && firstBounds.bottom < bounds.bottom &&
      firstBounds.bottom - firstBounds.top < bounds.bottom / 2 &&
      ((bounds.right === screenW && bounds.bottom === screenH) || hasAppStructure(root))
    ) {
      return root;
    }
  }
  return first;
}

function inferWindowOverlayKind(
  root: AndroidXmlNode,
): { readonly kind: LayerKind; readonly label: string } {
  const direct = detectAndroidOverlayKind(root);
  if (direct) return direct;
  // BFS up to depth 4 to classify an extra top-level window root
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

function extractAndroidSubtreeAtoms(
  roots: readonly AndroidXmlNode[],
  params: {
    readonly density: number;
    readonly screenW: number;
    readonly screenH: number;
    readonly vw: number;
    readonly vh: number;
    readonly maxRowsPerList: number;
    readonly maxAtoms: number;
    readonly inOverlayLayer: boolean;
    readonly skipOverlayRoots?: ReadonlySet<AndroidXmlNode>;
    readonly allowRootNode?: AndroidXmlNode;
  },
): {
  readonly atoms: VisualAtom[];
  readonly domNodesVisited: number;
  readonly prunedSubtrees: number;
  readonly virtualItemsSampled: number;
} {
  const {
    density,
    screenW,
    screenH,
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer,
    skipOverlayRoots,
    allowRootNode,
  } = params;
  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  let virtualItemsSampled = 0;
  let nextRegionId = 1;
  let nextAtomId = 1;
  const atoms: VisualAtom[] = [];

  interface InferredHeaderFrame {
    hasQualifiedHeading: boolean;
    readonly inferredHeaderAtomIndices: number[];
    readonly inferredNavAtomIndices: number[];
  }

  const walk = (
    node: AndroidXmlNode,
    path: string,
    currentRegionId: string,
    ancestorAtomIds: readonly string[],
    headerContext: AndroidHeaderContext,
    inExplicitNav: boolean,
    parentIsList: boolean,
    listChildIndex: number,
    clipBounds: ClipBounds | null,
    isDestination = false,
    inInteractiveControl = false,
    inScrollContainer = false,
    activeInferredHeaderFrame?: InferredHeaderFrame,
    activeInferredNavFrame?: InferredHeaderFrame,
  ) => {
    if (atoms.length >= maxAtoms) return;
    if (!clipBounds) {
      prunedSubtrees++;
      return;
    }
    if (node !== allowRootNode && skipOverlayRoots?.has(node)) {
      prunedSubtrees++;
      return;
    }
    domNodesVisited++;

    const attrs = node.attrs;
    if (attrs['visible-to-user'] === 'false' || isSystemNoiseNode(attrs)) {
      prunedSubtrees++;
      return;
    }

    const rawBounds = parseBounds(attrs.bounds);
    if (!rawBounds) {
      prunedSubtrees++;
      return;
    }

    if (
      rawBounds.right <= 0 ||
      rawBounds.bottom <= 0 ||
      rawBounds.left >= screenW ||
      rawBounds.top >= screenH
    ) {
      prunedSubtrees++;
      return;
    }

    if (parentIsList) {
      if (listChildIndex >= maxRowsPerList) {
        prunedSubtrees++;
        return;
      }
      virtualItemsSampled++;
    }

    const rect = toDpBoxRect(rawBounds, density);
    if (rect.width < 2 || rect.height < 2) {
      prunedSubtrees++;
      return;
    }

    const fullCls = attrs.class ?? '';
    const cls = shortClassName(fullCls);
    const resId = attrs['resource-id'] ?? '';
    const text = (attrs.text ?? '').trim();
    const contentDesc = (attrs['content-desc'] ?? '').trim();
    const clickable = attrs.clickable === 'true';
    const enabled = attrs.enabled !== 'false';
    const widthPx = rawBounds.right - rawBounds.left;
    const heightPx = rawBounds.bottom - rawBounds.top;
    const isOwnNavContainer = isAndroidNavContainer(cls, resId, node.children.length);
    const nextInExplicitNav = inExplicitNav || isOwnNavContainer;
    const isExplicitHeaderClass = /(Toolbar|ActionBar|AppBarLayout)/i.test(cls);
    const stopsHeaderPropagation =
      isListContainerClass(cls) ||
      /(ScrollView|NestedScrollView|CardView|MaterialCardView)/i.test(cls);
    const inheritedHeaderContext: AndroidHeaderContext = stopsHeaderPropagation
      ? 'none'
      : headerContext;
    const isInferredHeaderBar =
      inheritedHeaderContext === 'none' &&
      !isExplicitHeaderClass &&
      isInferredTopAppBar(
        node,
        cls,
        resId,
        rect,
        vw,
        vh,
        density,
        screenW,
        screenH,
        inOverlayLayer,
        inScrollContainer,
        inInteractiveControl,
        skipOverlayRoots,
      );
    const nextHeaderContext: AndroidHeaderContext = isExplicitHeaderClass
      ? 'explicit'
      : isInferredHeaderBar
        ? 'inferred'
        : inheritedHeaderContext;
    const isHeaderNode = nextHeaderContext !== 'none';
    const ownInferredFrame: InferredHeaderFrame | undefined = isInferredHeaderBar
      ? {
          hasQualifiedHeading: false,
          inferredHeaderAtomIndices: [],
          inferredNavAtomIndices: [],
        }
      : undefined;
    const nextInferredHeaderFrame: InferredHeaderFrame | undefined =
      nextHeaderContext === 'inferred'
        ? ownInferredFrame ?? activeInferredHeaderFrame
        : undefined;
    const nextInferredNavFrame: InferredHeaderFrame | undefined = nextInExplicitNav
      ? undefined
      : ownInferredFrame ?? activeInferredNavFrame;
    const isNavNode = nextInExplicitNav || nextInferredNavFrame !== undefined;

    let regionId = currentRegionId;
    if (parentIsList || isRegionContainerClass(cls, resId) || isInferredHeaderBar) {
      regionId = `reg-${nextRegionId++}`;
    }

    let kind: AtomKind | null = null;
    let subKind: VisualAtom['subKind'];
    let controlTag: VisualAtom['controlTag'];
    let isPillCandidate = false;
    let isWrappedActionLink = false;
    let isolateChildRegion = false;
    let resolvedText = text || contentDesc;

    const isCardNode =
      /(CardView|MaterialCardView)/i.test(cls) ||
      (/card/i.test(resId) && node.children.length >= 2);
    const isSegmentedNode =
      /(TabLayout|ChipGroup|MaterialButtonToggleGroup|Segmented)/i.test(cls) &&
      rect.height >= 24 &&
      rect.height <= 60;
    const isFieldNode = /(EditText|AutoCompleteTextView|SearchAutoComplete)/i.test(cls);
    const isChipNode = /(Chip)/i.test(cls) && !/(ChipGroup)/i.test(cls);
    const isImageButtonNode = /(ImageButton)/i.test(cls) && !isSegmentedNode;
    const isButtonNode = /(Button|ImageButton)/i.test(cls) && !isSegmentedNode;
    const isImageIconNode = /(ImageView)/i.test(cls) && !isButtonNode;
    const isCheckedTextNode = /(CheckedTextView|MenuItemView|ActionMenuItemView)/i.test(cls);
    const isTextNode =
      /(TextView)/i.test(cls) && !isButtonNode && !isFieldNode && !isChipNode && !isCheckedTextNode;

    if (isSegmentedNode) {
      kind = 'control';
      subKind = 'segmented';
    } else if (
      isCardNode &&
      rect.width >= 120 &&
      rect.height >= 56 &&
      !(rect.width >= vw * 0.98 && rect.height >= vh * 0.9)
    ) {
      kind = 'card';
      subKind = 'card';
    } else if (isFieldNode && rect.height >= 24 && rect.height <= 68 && rect.width >= 48) {
      kind = 'control';
      subKind = 'field';
    } else if (isChipNode && rect.height >= 16 && rect.height <= 56 && rect.width >= 24) {
      kind = 'control';
      subKind = 'pill';
      isPillCandidate = true;
    } else if (isButtonNode) {
      const buttonText =
        resolvedText || (node.children.length > 0 ? collectDescendantText(node).text : '');
      const isStandardButton =
        heightPx >= 18 * density &&
        widthPx >= 24 * density &&
        (heightPx <= 68 * density || (clickable && widthPx === heightPx && heightPx <= 80 * density));
      const isMultilineTextButton =
        !isImageButtonNode &&
        Boolean(buttonText) &&
        widthPx >= 24 * density &&
        heightPx > 68 * density &&
        heightPx <= 120 * density &&
        rect.height <= vh * 0.4;
      const isSmallIconButton =
        isImageButtonNode &&
        clickable &&
        Boolean(buttonText) &&
        rect.width >= 12 &&
        rect.height >= 12 &&
        rect.width <= 64 &&
        rect.height <= 64 &&
        Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5;

      if (isStandardButton || isMultilineTextButton || isSmallIconButton) {
        kind = 'control';
        subKind = 'button';
        resolvedText = buttonText;
        if (isSmallIconButton && !isStandardButton) {
          controlTag = 'icon-button';
        } else if (isMultilineTextButton || /[\r\n]/.test(resolvedText)) {
          isWrappedActionLink = true;
        } else {
          isPillCandidate = Boolean(resolvedText) && rect.height <= 56;
        }
      }
    } else if (
      isImageIconNode &&
      clickable &&
      enabled &&
      resolvedText.length > 0 &&
      rect.width >= 12 &&
      rect.height >= 12 &&
      rect.width <= 64 &&
      rect.height <= 64 &&
      Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5
    ) {
      // Independent clickable icon ImageView: keep AX bounds for touch-target risk checks
      // without claiming AX bounds prove runtime TouchDelegate hit expansion.
      kind = 'control';
      subKind = 'button';
      controlTag = 'icon-button';
    } else if (
      inOverlayLayer &&
      isCheckedTextNode &&
      rect.height >= 18 &&
      rect.height <= 72 &&
      rect.width >= 24
    ) {
      kind = 'control';
      subKind = 'button';
      isPillCandidate = Boolean(resolvedText) && rect.height <= 56;
    } else if (
      inOverlayLayer &&
      isTextNode &&
      resolvedText.length > 0 &&
      resolvedText.length <= 48 &&
      rect.height >= 18 &&
      rect.height <= 68 &&
      rect.width >= 24 &&
      !isTitleResId(resId)
    ) {
      kind = 'control';
      subKind = 'button';
      isPillCandidate = rect.height <= 56;
    } else if (
      enabled &&
      // Selected navigation destinations may remain focusable but lose clickability.
      (clickable || (isNavNode && attrs.selected === 'true' && attrs.focusable === 'true')) &&
      ((rect.height >= 18 &&
        rect.height <= (isNavNode ? 64 : 60) &&
        rect.width >= 28 &&
        rect.width <= vw * 0.94) ||
        (clickable &&
          !isStructuralWrapperClass(cls) &&
          widthPx <= screenW &&
          rect.width > vw * 0.94 &&
          rect.height >= 28 &&
          rect.height <= 64))
    ) {
      const isFullBleed = rect.width > vw * 0.94;
      const descInfo =
        node.children.length > 0
          ? collectDescendantText(node, density, rect)
          : {
              text: '',
              ownText: '',
              descendantCount: 0,
              hasNestedInteractive: false,
              hasNestedNonIconInteractive: false,
              nestedCompactIconCount: 0,
            };
      const isHostWithStandaloneIcons =
        clickable &&
        !isStructuralWrapperClass(cls) &&
        !isCardNode &&
        descInfo.hasNestedInteractive &&
        !descInfo.hasNestedNonIconInteractive &&
        descInfo.nestedCompactIconCount > 0 &&
        Boolean(resolvedText || descInfo.ownText);
      if (
        (!descInfo.hasNestedInteractive || isHostWithStandaloneIcons) &&
        (!isFullBleed || descInfo.descendantCount <= 12)
      ) {
        resolvedText =
          resolvedText || (isHostWithStandaloneIcons ? descInfo.ownText : descInfo.text);
        if (resolvedText) {
          kind = 'control';
          isolateChildRegion = isHostWithStandaloneIcons;
          // Shared navigation targets are generic controls. Their touch bounds
          // still participate in collisions, and pixels decide wall visibility.
          if (!isDestination) subKind = rect.height <= 40 ? 'pill' : 'button';
          if (/[\r\n]/.test(resolvedText)) {
            isWrappedActionLink = true;
          } else {
            isPillCandidate =
              !isFullBleed && !isHostWithStandaloneIcons && (isDestination || rect.height <= 56);
          }
        }
      }
    } else if (isAndroidTextPillControl(cls, resId, text, rect)) {
      kind = 'control';
      subKind = 'pill';
      isPillCandidate = true;
    } else if (
      isQualifiedAndroidHeading(
        cls,
        resId,
        text,
        rect,
        nextHeaderContext,
        inInteractiveControl,
        clickable,
      )
    ) {
      kind = 'heading';
      subKind = 'heading';
    }

    let nextAncestors = ancestorAtomIds;
    if (kind) {
      if (isFullyClippedByBounds(rect, clipBounds)) {
        prunedSubtrees++;
      } else {
        const atomId = `A-${nextAtomId++}`;
        const selector = resId
          ? `${cls}#${resId.split('/').pop() ?? resId}`
          : resolvedText
            ? `${cls}[text="${resolvedText.slice(0, 32)}"]`
            : path;
        const label = resolvedText ? `${cls} "${resolvedText.slice(0, 28)}"` : cls;
        const visibleRect = computeClippedVisibleRect(rect, clipBounds);

        const atomIndex = atoms.length;
        atoms.push({
          id: atomId,
          kind,
          subKind,
          controlTag,
          tag: cls,
          label,
          text: resolvedText || undefined,
          selector,
          testId: resId || undefined,
          regionId,
          ancestorAtomIds: [...ancestorAtomIds],
          inCardHeader: isHeaderNode,
          inNavContainer: isNavNode || undefined,
          isPillCandidate: isPillCandidate || undefined,
          isWrappedActionLink: isWrappedActionLink || undefined,
          ...(kind === 'control' && !enabled ? { isDisabled: true } : {}),
          rect,
          ...(visibleRect ? { visibleRect } : {}),
          boundsEvidence: {
            layout: 'accessibility-tree',
            ...(visibleRect ? { visible: 'accessibility-tree' } : {}),
          },
        });
        if (nextInferredHeaderFrame) {
          if (kind === 'heading') {
            nextInferredHeaderFrame.hasQualifiedHeading = true;
          }
          nextInferredHeaderFrame.inferredHeaderAtomIndices.push(atomIndex);
        }
        if (nextInferredNavFrame) {
          nextInferredNavFrame.inferredNavAtomIndices.push(atomIndex);
        }
        nextAncestors = [...ancestorAtomIds, atomId];
      }
    }

    const thisIsList = isListContainerClass(cls);
    const childClipBounds =
      isAndroidClipContainer(cls) && clipBounds ? intersectClipBounds(clipBounds, rect) : clipBounds;
    const nextInScrollContainer =
      inScrollContainer ||
      thisIsList ||
      /(ScrollView|NestedScrollView|HorizontalScrollView)/i.test(cls);
    const childRegionId = isolateChildRegion ? `reg-${nextRegionId++}` : regionId;
    const nextInInteractiveControl =
      inInteractiveControl ||
      kind === 'control' ||
      isAndroidInteractiveContainerNode(cls, rect, clickable, isCardNode);
    const destinations = isNavNode && !isHeaderNode && !inOverlayLayer
      ? bottomNavDestinations(node.children, density, screenW, screenH)
      : undefined;
    for (let i = 0; i < node.children.length; i++) {
      if (atoms.length >= maxAtoms) break;
      walk(
        node.children[i],
        `${path}/${cls}[${i}]`,
        childRegionId,
        nextAncestors,
        nextHeaderContext,
        nextInExplicitNav,
        thisIsList,
        i,
        childClipBounds,
        destinations?.has(node.children[i]),
        nextInInteractiveControl,
        nextInScrollContainer,
        nextInferredHeaderFrame,
        nextInferredNavFrame,
      );
    }
    if (ownInferredFrame && !ownInferredFrame.hasQualifiedHeading) {
      for (const idx of ownInferredFrame.inferredHeaderAtomIndices) {
        if (atoms[idx].inCardHeader) {
          atoms[idx] = {
            ...atoms[idx],
            inCardHeader: false,
          };
        }
      }
      for (const idx of ownInferredFrame.inferredNavAtomIndices) {
        if (atoms[idx].inNavContainer) {
          atoms[idx] = {
            ...atoms[idx],
            inNavContainer: undefined,
          };
        }
      }
    }
  };

  const viewportClip: ClipBounds = { left: 0, top: 0, right: vw, bottom: vh };
  for (let i = 0; i < roots.length; i++) {
    walk(roots[i], `/${i}`, 'reg-root', [], 'none', false, false, 0, viewportClip);
  }

  return { atoms, domNodesVisited, prunedSubtrees, virtualItemsSampled };
}

/**
 * Pure parser turning Android `uiautomator dump` XML into logical-dp `VisualAtom[]`.
 */
export function parseAndroidUiAutomatorXml(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidParseResult {
  const start = performance.now();
  const density = validateOptionalPositive('AndroidParseOptions.density', options.density, 0.25, 20) ?? 3;
  const optScreenW = validateOptionalPositive('AndroidParseOptions.screenWidthPx', options.screenWidthPx, 100, 16_384);
  const optScreenH = validateOptionalPositive('AndroidParseOptions.screenHeightPx', options.screenHeightPx, 100, 16_384);
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ?? 20,
  );
  const maxAtoms = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxAtoms', options.maxAtoms, 1, 5000) ?? 1200,
  );
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    options.nativeMeasurements,
    density,
  );

  const roots = parseUiAutomatorXmlTree(xml);
  let screenW = optScreenW ?? 0;
  let screenH = optScreenH ?? 0;
  if (screenW <= 0 || screenH <= 0) {
    const b = parseBounds(findMainAndroidRoot(roots, optScreenW, optScreenH)?.attrs.bounds);
    if (b) {
      screenW ||= b.right;
      screenH ||= b.bottom;
    }
  }
  if (screenW <= 0) screenW = Math.round(390 * density);
  if (screenH <= 0) screenH = Math.round(844 * density);

  const vw = round2(screenW / density);
  const vh = round2(screenH / density);

  const extracted = extractAndroidSubtreeAtoms(roots, {
    density,
    screenW,
    screenH,
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
  });
  const atoms = applyNativeElementBounds(extracted.atoms, normalizedMeasurements?.elementBounds);
  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractAndroidSafeAreaFromRoots(roots, screenW, screenH, density),
  );

  return {
    viewport: { width: vw, height: vh },
    screenSizePx: { width: screenW, height: screenH },
    density,
    atoms,
    ...(safeArea ? { safeArea } : {}),
    stats: {
      domNodesVisited: extracted.domNodesVisited,
      prunedSubtrees: extracted.prunedSubtrees,
      virtualItemsSampled: extracted.virtualItemsSampled,
      extractTimeMs: round2(performance.now() - start),
    },
  };
}

interface AndroidParsedLayersBundle {
  readonly layers: AndroidLayerParseResult[];
  readonly occlusionNodes: readonly NativeLayerOcclusionNode[];
}

function parseAndroidLayersWithRelations(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidParsedLayersBundle {
  const start = performance.now();
  const density = validateOptionalPositive('AndroidParseOptions.density', options.density, 0.25, 20) ?? 3;
  const optScreenW = validateOptionalPositive('AndroidParseOptions.screenWidthPx', options.screenWidthPx, 100, 16_384);
  const optScreenH = validateOptionalPositive('AndroidParseOptions.screenHeightPx', options.screenHeightPx, 100, 16_384);
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ?? 20,
  );
  const maxAtoms = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxAtoms', options.maxAtoms, 1, 5000) ?? 1200,
  );
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    options.nativeMeasurements,
    density,
  );

  const rawRoots = parseUiAutomatorXmlTree(xml);
  const roots = rawRoots.filter(
    (r) => r.attrs['visible-to-user'] !== 'false' && !isSystemNoiseNode(r.attrs),
  );

  // Infer screen dimensions ONLY from the non-overlay main application window root
  // so overflowing PopupWindow / AlertDialog windows never stretch the viewport and hide overflow!
  const mainRoot = findMainAndroidRoot(roots, optScreenW, optScreenH);
  let screenW = optScreenW ?? 0;
  let screenH = optScreenH ?? 0;
  if (screenW <= 0 || screenH <= 0) {
    const b = parseBounds(mainRoot?.attrs.bounds);
    if (b) {
      screenW ||= b.right;
      screenH ||= b.bottom;
    }
  }
  if (screenW <= 0) screenW = Math.round(390 * density);
  if (screenH <= 0) screenH = Math.round(844 * density);

  const vw = round2(screenW / density);
  const vh = round2(screenH / density);

  interface FoundOverlay {
    readonly node: AndroidXmlNode;
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly parentOverlay: AndroidXmlNode | null;
    readonly role: 'embedded' | 'window' | 'peer-window';
  }

  const baseRoots: AndroidXmlNode[] = [];
  const overlays: FoundOverlay[] = [];
  const overlayNodeSet = new Set<AndroidXmlNode>();

  const isStructuralPopupBody = (parent: AndroidXmlNode | null, child: AndroidXmlNode): boolean => {
    if (!parent) return false;
    const parentCls = parent.attrs.class ?? '';
    const childCls = child.attrs.class ?? '';
    if (
      !/(PopupWindow|PopupDecorView|PopupBackgroundView|ListPopupWindow)/i.test(parentCls) ||
      !/(DropDownListView|PopupBackgroundView|MenuDropDownListView)/i.test(childCls)
    ) {
      return false;
    }
    const pb = parseBounds(parent.attrs.bounds);
    const cb = parseBounds(child.attrs.bounds);
    if (!pb || !cb) return false;
    return (
      Math.abs(pb.left - cb.left) <= 24 &&
      Math.abs(pb.top - cb.top) <= 24 &&
      Math.abs(pb.right - cb.right) <= 24 &&
      Math.abs(pb.bottom - cb.bottom) <= 24
    );
  };

  const collectEmbeddedOverlays = (
    node: AndroidXmlNode,
    enclosingOverlay: AndroidXmlNode | null,
    inSecondaryWindow = false,
    enclosingHasWindowRole = false,
  ) => {
    if (node.attrs['visible-to-user'] === 'false' || isSystemNoiseNode(node.attrs)) return;
    let currentEnclosing = enclosingOverlay;
    let currentHasWindowRole = enclosingHasWindowRole;
    const detected = detectAndroidOverlayKind(node);
    if (detected && !overlayNodeSet.has(node) && !isStructuralPopupBody(enclosingOverlay, node)) {
      const b = parseBounds(node.attrs.bounds);
      const role: 'embedded' | 'window' =
        inSecondaryWindow && !enclosingHasWindowRole ? 'window' : 'embedded';
      overlayNodeSet.add(node);
      overlays.push({
        node,
        kind: detected.kind,
        label: detected.label,
        surfaceRect: b ? toDpBoxRect(b, density) : undefined,
        parentOverlay: enclosingOverlay,
        role,
      });
      currentEnclosing = node;
      if (role === 'window') currentHasWindowRole = true;
    }
    // Always recurse so nested overlays (e.g. Dialog > PopupWindow, Sheet > Dropdown, Popup > Submenu)
    // are split into their own isolated layers too!
    for (const child of node.children) {
      collectEmbeddedOverlays(child, currentEnclosing, inSecondaryWindow, currentHasWindowRole);
    }
  };

  if (roots.length > 0) {
    if (mainRoot) {
      baseRoots.push(mainRoot);
      collectEmbeddedOverlays(mainRoot, null);
    }
    for (const r of roots) {
      if (r === mainRoot) continue;
      const b = parseBounds(r.attrs.bounds);
      const directOverlay = detectAndroidOverlayKind(r);
      const info = directOverlay ?? inferWindowOverlayKind(r);
      const rootRole: 'window' | 'peer-window' = directOverlay ? 'window' : 'peer-window';
      overlayNodeSet.add(r);
      overlays.push({
        node: r,
        kind: info.kind,
        label: info.label,
        surfaceRect: b ? toDpBoxRect(b, density) : undefined,
        parentOverlay: null,
        role: rootRole,
      });
      for (const child of r.children) {
        collectEmbeddedOverlays(child, r, true, directOverlay !== null);
      }
    }
  }

  const baseExtracted = extractAndroidSubtreeAtoms(baseRoots, {
    density,
    screenW,
    screenH,
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
    skipOverlayRoots: overlayNodeSet,
  });

  const screenSizePx = { width: screenW, height: screenH };
  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractAndroidSafeAreaFromRoots(rawRoots, screenW, screenH, density),
  );
  const baseExtractTimeMs = round2(performance.now() - start);
  const overlayExtractions = overlays.map((ov) => {
    const ovStart = performance.now();
    const extracted = extractAndroidSubtreeAtoms([ov.node], {
      density,
      screenW,
      screenH,
      vw,
      vh,
      maxRowsPerList,
      maxAtoms,
      inOverlayLayer: true,
      skipOverlayRoots: overlayNodeSet,
      allowRootNode: ov.node,
    });
    return {
      ov,
      extracted,
      extractTimeMs: round2(performance.now() - ovStart),
    };
  });

  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    [baseExtracted.atoms, ...overlayExtractions.map((item) => item.extracted.atoms)],
    normalizedMeasurements?.elementBounds,
  );

  const results: AndroidLayerParseResult[] = [
    {
      viewport: { width: vw, height: vh },
      screenSizePx,
      density,
      atoms: matchedLayerAtoms[0],
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: baseExtracted.domNodesVisited,
        prunedSubtrees: baseExtracted.prunedSubtrees,
        virtualItemsSampled: baseExtracted.virtualItemsSampled,
        extractTimeMs: baseExtractTimeMs,
      },
      layer: {
        id: 'layer-0',
        kind: 'base',
        label: pickLang(normalizeReportLang(options.lang), '主页面', 'Base Page'),
        index: 0,
      },
    },
  ];

  const overlayNodeToLayerIndex = new Map<AndroidXmlNode, number>();
  for (let i = 0; i < overlays.length; i++) {
    overlayNodeToLayerIndex.set(overlays[i].node, i + 1);
  }

  const occlusionNodes: NativeLayerOcclusionNode[] = [
    {
      parentLayerIndex: null,
      role: 'base',
      atoms: matchedLayerAtoms[0],
    },
  ];

  for (let i = 0; i < overlayExtractions.length; i++) {
    const { ov, extracted: ovExtracted, extractTimeMs } = overlayExtractions[i];
    const layerIndex = i + 1;
    results.push({
      viewport: { width: vw, height: vh },
      screenSizePx,
      density,
      atoms: matchedLayerAtoms[layerIndex],
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: ovExtracted.domNodesVisited,
        prunedSubtrees: ovExtracted.prunedSubtrees,
        virtualItemsSampled: ovExtracted.virtualItemsSampled,
        extractTimeMs,
      },
      layer: {
        id: `layer-${layerIndex}`,
        kind: ov.kind,
        label: ov.label,
        index: layerIndex,
        anchor: ov.surfaceRect ? { surfaceRect: ov.surfaceRect } : undefined,
      },
    });
    occlusionNodes.push({
      parentLayerIndex:
        ov.parentOverlay !== null
          ? (overlayNodeToLayerIndex.get(ov.parentOverlay) ?? 0)
          : ov.role === 'window' || ov.role === 'peer-window'
            ? null
            : 0,
      role: ov.role,
      surfaceRect: ov.surfaceRect,
      atoms: matchedLayerAtoms[layerIndex],
    });
  }

  return { layers: results, occlusionNodes };
}

/**
 * Splits an Android `uiautomator dump` XML into isolated base + overlay layers
 * (`PopupWindow`, `ListPopupWindow`, `DropDownListView`, `AlertDialog`, `BottomSheet`,
 * or secondary top-level window `<node>`s) so overlay controls never collide with base controls.
 */
export function parseAndroidLayersFromXml(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidLayerParseResult[] {
  return parseAndroidLayersWithRelations(xml, options).layers;
}

/**
 * Loads an Android capture snapshot from already-exported UIAutomator XML + screenshot PNG files
 * with upfront file-size bounds before reading into memory.
 */
export async function loadAndroidDumpSnapshot(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly density?: number;
  readonly screenWidthPx?: number;
  readonly screenHeightPx?: number;
  readonly targetLabel?: string;
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}): Promise<CaptureSnapshot> {
  const treeStat = await stat(options.treePath);
  if (treeStat.size > MAX_ANDROID_TREE_BYTES) {
    throw new RangeError(
      `Android tree file "${options.treePath}" (${treeStat.size} bytes) exceeds limit ${MAX_ANDROID_TREE_BYTES}`,
    );
  }
  const xml = await readFile(options.treePath, 'utf8');

  let rawScreenshotPng: Buffer | undefined;
  let screenWidthPx = options.screenWidthPx;
  let screenHeightPx = options.screenHeightPx;
  if (options.screenshotPath) {
    const shotStat = await stat(options.screenshotPath);
    if (shotStat.size > MAX_PNG_INPUT_BYTES) {
      throw new RangeError(
        `Android screenshot file "${options.screenshotPath}" (${shotStat.size} bytes) exceeds limit ${MAX_PNG_INPUT_BYTES}`,
      );
    }
    rawScreenshotPng = await readFile(options.screenshotPath);
    const img = decodePng(rawScreenshotPng);
    screenWidthPx = img.width;
    screenHeightPx = img.height;
  }

  const parsed = parseAndroidUiAutomatorXml(xml, {
    ...options.parseOptions,
    density: options.density,
    screenWidthPx,
    screenHeightPx,
    nativeMeasurements: options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements,
  });

  const target = options.targetLabel ?? `android://dump/${options.treePath.split('/').pop() ?? 'tree.xml'}`;
  return {
    platform: 'android',
    unit: 'dp',
    scaleFactor: parsed.density,
    screenSizePx: parsed.screenSizePx,
    target,
    title: `Android (${parsed.viewport.width}×${parsed.viewport.height}dp @${parsed.density}x)`,
    viewport: {
      id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
      label: `Android (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
      width: Math.round(parsed.viewport.width),
      height: Math.round(parsed.viewport.height),
    },
    atoms: parsed.atoms,
    ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
    rawScreenshotPng,
    stats: parsed.stats,
    deviceInfo: { driver: 'uiautomator-dump' },
  };
}

/**
 * Loads an Android dump as one or more layer-isolated `CaptureSnapshot`s when `splitDetectedLayers` is true.
 */
export async function loadAndroidDumpSnapshots(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly density?: number;
  readonly screenWidthPx?: number;
  readonly screenHeightPx?: number;
  readonly targetLabel?: string;
  readonly splitDetectedLayers?: boolean;
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}): Promise<CaptureSnapshot[]> {
  if (options.splitDetectedLayers === false) {
    return [await loadAndroidDumpSnapshot(options)];
  }
  const treeStat = await stat(options.treePath);
  if (treeStat.size > MAX_ANDROID_TREE_BYTES) {
    throw new RangeError(
      `Android tree file "${options.treePath}" (${treeStat.size} bytes) exceeds limit ${MAX_ANDROID_TREE_BYTES}`,
    );
  }
  const xml = await readFile(options.treePath, 'utf8');

  let rawScreenshotPng: Buffer | undefined;
  let screenWidthPx: number | undefined = options.screenWidthPx;
  let screenHeightPx: number | undefined = options.screenHeightPx;
  if (options.screenshotPath) {
    const shotStat = await stat(options.screenshotPath);
    if (shotStat.size > MAX_PNG_INPUT_BYTES) {
      throw new RangeError(
        `Android screenshot file "${options.screenshotPath}" (${shotStat.size} bytes) exceeds limit ${MAX_PNG_INPUT_BYTES}`,
      );
    }
    rawScreenshotPng = await readFile(options.screenshotPath);
    const img = decodePng(rawScreenshotPng);
    screenWidthPx = img.width;
    screenHeightPx = img.height;
  }

  const { layers, occlusionNodes } = parseAndroidLayersWithRelations(xml, {
    ...options.parseOptions,
    density: options.density,
    screenWidthPx,
    screenHeightPx,
    nativeMeasurements: options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements,
  });
  const target = options.targetLabel ?? `android://dump/${options.treePath.split('/').pop() ?? 'tree.xml'}`;
  const hasMultipleLayers = layers.length > 1;
  const occlusionsByLayer = computeSharedFrameOpticalOcclusions(
    occlusionNodes,
    layers[0]?.viewport ?? { width: 390, height: 844 },
    rawScreenshotPng !== undefined,
  );

  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionsByLayer[idx];
    return {
      platform: 'android',
      unit: 'dp',
      scaleFactor: parsed.density,
      screenSizePx: parsed.screenSizePx,
      target,
      title: `Android (${parsed.viewport.width}×${parsed.viewport.height}dp @${parsed.density}x)`,
      viewport: {
        id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `Android (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: parsed.atoms,
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      rawScreenshotPng,
      stats: parsed.stats,
      deviceInfo: { driver: 'uiautomator-dump' },
    };
  });
}

function adbArgs(serial: string | undefined, args: string[]): string[] {
  return serial ? ['-s', serial, ...args] : args;
}

async function execAdbText(
  serial: string | undefined,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  const { stdout } = await execFileAsync('adb', adbArgs(serial, args), {
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    encoding: 'utf8',
  });
  return stdout;
}

async function execAdbBinary(
  serial: string | undefined,
  args: string[],
  timeoutMs: number,
): Promise<Buffer> {
  const { stdout } = await execFileAsync('adb', adbArgs(serial, args), {
    timeout: timeoutMs,
    maxBuffer: 40 * 1024 * 1024,
    encoding: 'buffer',
  });
  return stdout;
}

/**
 * Live Android device/emulator capture adapter via ADB (`uiautomator dump` + `screencap`).
 */
export async function captureAndroidDevice(
  options: AndroidCaptureOptions = {},
): Promise<CaptureSnapshot> {
  const snaps = await captureAndroidDeviceSnapshots({ ...options, splitDetectedLayers: false });
  return snaps[0];
}

/**
 * Live Android capture returning isolated layer snapshots when overlays/windows are detected.
 */
export async function captureAndroidDeviceSnapshots(
  options: AndroidCaptureOptions & { readonly splitDetectedLayers?: boolean } = {},
): Promise<CaptureSnapshot[]> {
  const timeoutMs =
    validateOptionalPositive('AndroidCaptureOptions.timeoutMs', options.timeoutMs, 1000, 120_000) ?? 15_000;
  let density = validateOptionalPositive('AndroidCaptureOptions.density', options.density, 0.25, 20);
  const serial = options.serial;

  if (!density) {
    const densityOut = await execAdbText(serial, ['shell', 'wm', 'density'], timeoutMs);
    const overrideMatch = /Override density:\s*(\d+)/i.exec(densityOut);
    const physMatch = /Physical density:\s*(\d+)/i.exec(densityOut);
    const dpi = Number(overrideMatch?.[1] ?? physMatch?.[1] ?? 480);
    // Keep fractional scales (420 dpi = 2.625) exact until converting the edges.
    density = dpi / 160;
  }

  let screenWidthPx: number | undefined;
  let screenHeightPx: number | undefined;
  try {
    const sizeOut = await execAdbText(serial, ['shell', 'wm', 'size'], timeoutMs);
    const overrideMatch = /Override size:\s*(\d+)x(\d+)/i.exec(sizeOut);
    const physMatch = /Physical size:\s*(\d+)x(\d+)/i.exec(sizeOut);
    const match = overrideMatch ?? physMatch;
    if (match) {
      screenWidthPx = Number(match[1]);
      screenHeightPx = Number(match[2]);
    }
  } catch {
    // Fallback to screenshot/root bounds
  }

  let rawScreenshotPng: Buffer | undefined;
  let screenshotError: string | undefined;
  try {
    rawScreenshotPng = await execAdbBinary(serial, ['exec-out', 'screencap', '-p'], timeoutMs);
    const decoded = decodePng(rawScreenshotPng);
    if (decoded.width > 0 && decoded.height > 0) {
      screenWidthPx = decoded.width;
      screenHeightPx = decoded.height;
    }
  } catch (err) {
    rawScreenshotPng = undefined;
    screenshotError = err instanceof Error ? err.message : String(err);
  }

  let xml = '';
  try {
    const ttyOut = await execAdbText(serial, ['shell', 'uiautomator', 'dump', '/dev/tty'], timeoutMs);
    const idx = ttyOut.indexOf('<?xml');
    const hIdx = ttyOut.indexOf('<hierarchy');
    const startIdx = idx >= 0 ? idx : hIdx;
    if (startIdx >= 0) {
      xml = ttyOut.slice(startIdx).replace(/UI hierchary dumped to:.*$/i, '').trim();
    }
  } catch {
    // Fall back to temp file on device
  }

  if (!xml.includes('<hierarchy')) {
    const remotePath = '/data/local/tmp/layout_rail_probe_dump.xml';
    await execAdbText(serial, ['shell', 'uiautomator', 'dump', remotePath], timeoutMs);
    try {
      xml = await execAdbText(serial, ['shell', 'cat', remotePath], timeoutMs);
    } finally {
      await execAdbText(serial, ['shell', 'rm', '-f', remotePath], 5_000).catch(() => {});
    }
  }

  let model = serial ?? 'android-device';
  let osVersion: string | undefined;
  try {
    model = (await execAdbText(serial, ['shell', 'getprop', 'ro.product.model'], 5_000)).trim() || model;
    osVersion =
      (await execAdbText(serial, ['shell', 'getprop', 'ro.build.version.release'], 5_000)).trim() ||
      undefined;
  } catch {
    // Optional metadata
  }

  const parseOpts: AndroidParseOptions = {
    ...options.parseOptions,
    density,
    screenWidthPx,
    screenHeightPx,
    nativeMeasurements: options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements,
  };

  if (options.splitDetectedLayers === false) {
    const parsed = parseAndroidUiAutomatorXml(xml, parseOpts);
    return [
      {
        platform: 'android',
        unit: 'dp',
        scaleFactor: parsed.density,
        screenSizePx: parsed.screenSizePx,
        target: `android://${serial ?? 'default'}`,
        title: `${model}${osVersion ? ` (Android ${osVersion})` : ''}`,
        viewport: {
          id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `${model} (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        rawScreenshotPng,
        stats: parsed.stats,
        deviceInfo: {
          id: serial,
          name: model,
          osVersion: osVersion ? `Android ${osVersion}` : undefined,
          driver: 'adb-uiautomator',
          screenshotError,
        },
      },
    ];
  }

  const { layers, occlusionNodes } = parseAndroidLayersWithRelations(xml, parseOpts);
  const hasMultipleLayers = layers.length > 1;
  const occlusionsByLayer = computeSharedFrameOpticalOcclusions(
    occlusionNodes,
    layers[0]?.viewport ?? { width: 390, height: 844 },
    rawScreenshotPng !== undefined,
  );
  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionsByLayer[idx];
    return {
      platform: 'android',
      unit: 'dp',
      scaleFactor: parsed.density,
      screenSizePx: parsed.screenSizePx,
      target: `android://${serial ?? 'default'}`,
      title: `${model}${osVersion ? ` (Android ${osVersion})` : ''}`,
      viewport: {
        id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `${model} (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: parsed.atoms,
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      rawScreenshotPng,
      stats: parsed.stats,
      deviceInfo: {
        id: serial,
        name: model,
        osVersion: osVersion ? `Android ${osVersion}` : undefined,
        driver: 'adb-uiautomator',
        screenshotError,
      },
    };
  });
}
