import { describe, expect, it } from 'vitest';
import {
  bottomNavDestinations,
  collectDescendantText,
  isAndroidClipContainer,
  isAndroidInteractiveContainerNode,
  isAndroidKeyboardNode,
  isAndroidLeafWidgetClass,
  isAndroidNavContainer,
  isAndroidTextPillControl,
  isHorizontalRecycler,
  isInferredTopAppBar,
  isListContainerClass,
  isPlainAndroidTextClass,
  isQualifiedAndroidHeading,
  isRegionContainerClass,
  isStructuralWrapperClass,
  isSubtitleOrBodyResId,
  isSystemNoiseNode,
  isTitleResId,
  isTopAppBarResId,
  parseBounds,
  resourceIdEntryName,
  shortClassName,
  toDpBoxRect,
} from '../../../src/adapters/android/geometry.js';
import type { AndroidXmlNode } from '../../../src/adapters/android/types.js';
import {
  detectAndroidOverlayKind,
  extractAndroidPackageName,
  extractAndroidSafeAreaFromRoots,
  findMainAndroidRoot,
  inferWindowOverlayKind,
} from '../../../src/adapters/android/window.js';

function xmlNode(
  attrs: Record<string, string>,
  children: AndroidXmlNode[] = [],
): AndroidXmlNode {
  return { tag: 'node', attrs, children };
}

describe('Android geometry helpers (geometry.ts) boundary & classification parity', () => {
  it('parses bounds strictly, rejects malformed/inverted/out-of-range coordinates, and converts to dp BoxRect', () => {
    expect(parseBounds(undefined)).toBeNull();
    expect(parseBounds('')).toBeNull();
    expect(parseBounds('invalid')).toBeNull();
    expect(parseBounds('[100,50][100,150]')).toBeNull(); // zero width
    expect(parseBounds('[100,50][50,150]')).toBeNull(); // inverted X
    expect(parseBounds('[10,200][100,100]')).toBeNull(); // inverted Y
    expect(parseBounds('[0,0][1000001,100]')).toBeNull(); // > 1_000_000 bound
    expect(parseBounds('[-1000001,0][100,100]')).toBeNull();

    // Valid negative left (scrolled partially off-screen) & exact limit 1_000_000
    const neg = parseBounds('[-30,60][330,180]');
    expect(neg).toEqual({ left: -30, top: 60, right: 330, bottom: 180 });
    expect(parseBounds('[0,0][1000000,100]')).toEqual({ left: 0, top: 0, right: 1_000_000, bottom: 100 });

    const dp = toDpBoxRect({ left: 30, top: 60, right: 330, bottom: 180 }, 3);
    expect(dp).toEqual({
      left: 10,
      top: 20,
      right: 110,
      bottom: 60,
      width: 100,
      height: 40,
      midX: 60,
      midY: 40,
    });
  });

  it('classifies system noise, keyboards, lists, clip/nav/region containers, and top app bar resource IDs', () => {
    expect(shortClassName(undefined)).toBe('View');
    expect(shortClassName('android.widget.Button')).toBe('Button');
    expect(shortClassName('CustomCard')).toBe('CustomCard');

    expect(isSystemNoiseNode({ package: 'com.android.systemui' })).toBe(true);
    expect(isSystemNoiseNode({ package: 'com.google.android.inputmethod.latin' })).toBe(true);
    expect(isSystemNoiseNode({ 'resource-id': 'android:id/statusBarBackground' })).toBe(true);
    expect(isSystemNoiseNode({ 'resource-id': 'android:id/navigationBarBackground' })).toBe(true);
    expect(isSystemNoiseNode({ 'resource-id': 'android:id/navigation_bar_frame' })).toBe(true);
    expect(isSystemNoiseNode({ package: 'com.app.shop', 'resource-id': 'com.app.shop:id/main' })).toBe(false);

    expect(isAndroidKeyboardNode({ package: 'com.google.android.gboard' })).toBe(true);
    expect(isAndroidKeyboardNode({ 'resource-id': 'com.ime:id/keyboard_view' })).toBe(true);
    expect(isAndroidKeyboardNode({ package: 'com.app.shop' })).toBe(false);

    expect(isListContainerClass('androidx.recyclerview.widget.RecyclerView')).toBe(true);
    expect(isListContainerClass('LazyColumn')).toBe(true);
    expect(isListContainerClass('LinearLayout')).toBe(false);

    expect(isAndroidClipContainer('FrameLayout', 'true')).toBe(true);
    expect(isAndroidClipContainer('NestedScrollView', 'false')).toBe(true);
    expect(isAndroidClipContainer('FrameLayout', 'false')).toBe(false);

    expect(isStructuralWrapperClass('CardView')).toBe(true);
    expect(isStructuralWrapperClass('Button')).toBe(false);

    expect(resourceIdEntryName('com.demo:id/page_title')).toBe('page_title');
    expect(resourceIdEntryName('bare_id')).toBe('bare_id');
    expect(isTitleResId('com.demo:id/section_heading')).toBe(true);
    expect(isSubtitleOrBodyResId('com.demo:id/item_subtitle')).toBe(true);
    expect(isRegionContainerClass('MaterialCardView', '')).toBe(true);
    expect(isRegionContainerClass('FrameLayout', 'com.demo:id/bottom_nav')).toBe(true);

    expect(isPlainAndroidTextClass('TextView')).toBe(true);
    expect(isPlainAndroidTextClass('MaterialButton')).toBe(false);
    expect(isPlainAndroidTextClass('EditText')).toBe(false);
    expect(isAndroidLeafWidgetClass('Chip')).toBe(true);
    expect(isAndroidLeafWidgetClass('ChipGroup')).toBe(false);

    expect(isAndroidNavContainer('Toolbar', '', 0)).toBe(true);
    expect(isAndroidNavContainer('Button', 'com.demo:id/toolbar', 2)).toBe(false);
    expect(isAndroidNavContainer('LinearLayout', 'com.demo:id/bottom_nav', 0)).toBe(false);
    expect(isAndroidNavContainer('LinearLayout', 'com.demo:id/bottom_nav', 3)).toBe(true);

    expect(isTopAppBarResId('com.demo:id/top_app_bar')).toBe(true);
    expect(isTopAppBarResId('com.demo:id/mainTopBar')).toBe(true);
    expect(isTopAppBarResId('com.demo:id/bottom_toolbar')).toBe(false);
    expect(isTopAppBarResId('')).toBe(false);
  });

  it('detects horizontal recyclers, text pills, interactive containers, headings, and inferred top app bars', () => {
    const horizExplicit = xmlNode({ orientation: 'horizontal' });
    expect(isHorizontalRecycler(horizExplicit)).toBe(true);
    const vertExplicit = xmlNode({ 'android:orientation': 'vertical' });
    expect(isHorizontalRecycler(vertExplicit)).toBe(false);

    const horizGeom = xmlNode({}, [
      xmlNode({ bounds: '[0,100][200,260]' }),
      xmlNode({ bounds: '[220,100][420,260]' }),
    ]);
    expect(isHorizontalRecycler(horizGeom)).toBe(true);

    const vertGeom = xmlNode({}, [
      xmlNode({ bounds: '[0,100][400,220]' }),
      xmlNode({ bounds: '[0,240][400,360]' }),
    ]);
    expect(isHorizontalRecycler(vertGeom)).toBe(false);

    const pillRect = toDpBoxRect({ left: 0, top: 0, right: 240, bottom: 96 }, 3);
    expect(isAndroidTextPillControl('TextView', 'com.demo:id/status_pill', 'Active', pillRect)).toBe(true);
    expect(isAndroidTextPillControl('TextView', 'com.demo:id/body_text', 'Active', pillRect)).toBe(false);

    expect(isAndroidInteractiveContainerNode('TabLayout', toDpBoxRect({ left: 0, top: 0, right: 900, bottom: 144 }, 3), false, false)).toBe(true);
    expect(isAndroidInteractiveContainerNode('CardView', toDpBoxRect({ left: 0, top: 0, right: 900, bottom: 300 }, 3), true, true)).toBe(false);

    const hRect = toDpBoxRect({ left: 48, top: 120, right: 600, bottom: 204 }, 3); // h=28dp
    expect(isQualifiedAndroidHeading('TextView', 'com.demo:id/header_title', 'Settings', hRect, 'explicit', false, false)).toBe(true);
    expect(isQualifiedAndroidHeading('TextView', 'com.demo:id/header_subtitle', 'Settings', hRect, 'explicit', false, false)).toBe(false);
    expect(isQualifiedAndroidHeading('TextView', '', 'Settings', hRect, 'inferred', false, false)).toBe(true);
    expect(isQualifiedAndroidHeading('TextView', '', 'Settings', hRect, 'none', false, false)).toBe(false);
    expect(isQualifiedAndroidHeading('TextView', 'com.demo:id/page_title', 'Settings', hRect, 'none', false, false)).toBe(true);

    // Inferred top app bar: LinearLayout with top_bar id + TextView title inside
    const appBarNode = xmlNode(
      { class: 'android.widget.LinearLayout', 'resource-id': 'com.demo:id/top_bar', bounds: '[0,72][1080,240]' },
      [
        xmlNode({
          class: 'android.widget.TextView',
          'resource-id': 'com.demo:id/title_main',
          text: 'Dashboard',
          bounds: '[48,114][420,198]',
        }),
      ],
    );
    const barRect = toDpBoxRect({ left: 0, top: 72, right: 1080, bottom: 240 }, 3);
    expect(
      isInferredTopAppBar(appBarNode, 'LinearLayout', 'com.demo:id/top_bar', barRect, 360, 800, 3, 1080, 2400, false, false, false),
    ).toBe(true);
    // Reject inside overlay or scroll container
    expect(
      isInferredTopAppBar(appBarNode, 'LinearLayout', 'com.demo:id/top_bar', barRect, 360, 800, 3, 1080, 2400, true, false, false),
    ).toBe(false);
  });

  it('detects bottomNavDestinations with optional single center FAB gap and collects descendant text with compact accessory icons', () => {
    const mkTab = (left: number, right: number, selected: boolean) =>
      xmlNode(
        {
          class: 'android.widget.FrameLayout',
          clickable: 'true',
          selected: String(selected),
          bounds: `[${left},2220][${right},2400]`,
        },
        [xmlNode({ class: 'android.widget.ImageView', bounds: `[${left + 24},2250][${right - 24},2370]` })],
      );

    // 4 tabs spanning full width 1080px with a small 60px gap in the middle for a center FAB
    const tabs = [mkTab(0, 255, true), mkTab(255, 510, false), mkTab(570, 825, false), mkTab(825, 1080, false)];
    const matched = bottomNavDestinations(tabs, 3, 1080, 2400);
    expect(matched).toBeDefined();
    expect(matched?.size).toBe(2); // outer two tabs kept; broken pair excluded

    // Two selected tabs -> rejected
    const dupSelected = [mkTab(0, 360, true), mkTab(360, 720, true), mkTab(720, 1080, false)];
    expect(bottomNavDestinations(dupSelected, 3, 1080, 2400)).toBeUndefined();

    // collectDescendantText distinguishes compact accessory icon vs full nested button
    const hostRect = toDpBoxRect({ left: 0, top: 0, right: 900, bottom: 180 }, 3); // 300x60dp
    const rowWithAccessory = xmlNode({}, [
      xmlNode({ class: 'android.widget.TextView', text: 'Wi-Fi', bounds: '[30,45][300,120]' }),
      xmlNode({
        class: 'android.widget.ImageButton',
        clickable: 'true',
        'content-desc': 'Info',
        bounds: '[780,45][870,135]', // 30x30dp compact icon
      }),
    ]);
    const acc = collectDescendantText(rowWithAccessory, 3, hostRect);
    expect(acc.text).toBe('Wi-Fi');
    expect(acc.ownText).toBe('Wi-Fi');
    expect(acc.hasNestedInteractive).toBe(true);
    expect(acc.nestedCompactIconCount).toBe(1);
    expect(acc.hasNestedNonIconInteractive).toBe(false);

    const rowWithButton = xmlNode({}, [
      xmlNode({ class: 'android.widget.Button', clickable: 'true', text: 'Delete', bounds: '[600,30][870,150]' }),
    ]);
    const nonIcon = collectDescendantText(rowWithButton, 3, hostRect);
    expect(nonIcon.hasNestedNonIconInteractive).toBe(true);
    expect(nonIcon.ownText).toBe('');
  });
});

describe('Android window.ts safe area, landscape cutouts, multi-window root & package extraction', () => {
  it('extracts top status bar and bottom/left/right landscape navigation bars while rejecting keyboards, toasts, and out-of-range bars', () => {
    const portraitRoots = [
      xmlNode({
        package: 'com.android.systemui',
        'resource-id': 'android:id/statusBarBackground',
        bounds: '[0,0][1080,84]', // 28dp top
      }),
      xmlNode({
        package: 'com.android.systemui',
        'resource-id': 'android:id/navigationBarBackground',
        bounds: '[0,2256][1080,2400]', // 48dp bottom
      }),
      xmlNode({
        package: 'com.google.android.inputmethod.latin',
        'resource-id': 'com.google.android.inputmethod.latin:id/keyboard',
        bounds: '[0,1500][1080,2400]', // keyboard MUST be ignored
      }),
      xmlNode({
        package: 'com.android.systemui',
        'resource-id': 'com.android.systemui:id/volume_dialog',
        class: 'com.android.systemui.StatusBar',
        bounds: '[0,0][1080,300]', // volume overlay ignored
      }),
    ];
    const portrait = extractAndroidSafeAreaFromRoots(portraitRoots, 1080, 2400, 3);
    expect(portrait).toEqual({
      source: 'accessibility-tree',
      insets: { top: 28, bottom: 48 },
    });

    // Landscape rotation 90/270: right-side and left-side navigation bar insets
    const landscapeRight = extractAndroidSafeAreaFromRoots(
      [
        xmlNode({
          package: 'com.android.systemui',
          'resource-id': 'com.android.systemui:id/navigation_bar_frame',
          bounds: '[2256,0][2400,1080]', // 48dp right
        }),
      ],
      2400,
      1080,
      3,
    );
    expect(landscapeRight?.insets).toEqual({ right: 48 });

    const landscapeLeft = extractAndroidSafeAreaFromRoots(
      [
        xmlNode({
          package: 'com.android.systemui',
          class: 'com.android.systemui.NavigationBarView',
          bounds: '[0,0][144,1080]', // 48dp left
        }),
      ],
      2400,
      1080,
      3,
    );
    expect(landscapeLeft?.insets).toEqual({ left: 48 });

    // Rejects invalid dimensions, hidden bar, too-thin (<4dp), and too-thick (>25% height)
    expect(extractAndroidSafeAreaFromRoots(portraitRoots, 0, 2400, 3)).toBeUndefined();
    expect(
      extractAndroidSafeAreaFromRoots(
        [
          xmlNode({ 'resource-id': 'android:id/statusBarBackground', 'visible-to-user': 'false', bounds: '[0,0][1080,84]' }),
          xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1080,6]' }), // 2dp < 4dp min
          xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1080,700]' }), // > 25% of 2400
        ],
        1080,
        2400,
        3,
      ),
    ).toBeUndefined();
  });

  it('detects overlay kinds, resolves main root over floating secondary window, and extracts shallowest hosting package', () => {
    expect(detectAndroidOverlayKind(xmlNode({ class: 'android.widget.PopupMenu', text: 'Actions' }))).toEqual({
      kind: 'menu',
      label: 'Actions',
    });
    expect(detectAndroidOverlayKind(xmlNode({ class: 'android.widget.DropDownListView' }))?.kind).toBe('dropdown');
    expect(detectAndroidOverlayKind(xmlNode({ class: 'com.google.android.material.snackbar.SnackbarLayout' }))?.kind).toBe('popover');
    expect(detectAndroidOverlayKind(xmlNode({ 'resource-id': 'com.app:id/design_bottom_sheet' }))?.kind).toBe('sheet');
    expect(detectAndroidOverlayKind(xmlNode({ class: 'androidx.appcompat.app.AlertDialog' }))?.kind).toBe('dialog');
    expect(detectAndroidOverlayKind(xmlNode({ class: 'android.widget.LinearLayout' }))).toBeNull();

    // inferWindowOverlayKind walks up to depth 4 to find nested overlay kind, else falls back to popover
    const wrappedDialog = xmlNode({ class: 'android.widget.FrameLayout' }, [
      xmlNode({ 'resource-id': 'android:id/parentPanel', text: 'Confirm' }),
    ]);
    expect(inferWindowOverlayKind(wrappedDialog)).toEqual({ kind: 'dialog', label: 'Confirm' });
    const plainWin = xmlNode({ class: 'android.widget.FrameLayout', 'content-desc': 'Floating' });
    expect(inferWindowOverlayKind(plainWin)).toEqual({ kind: 'popover', label: 'Floating' });

    // findMainAndroidRoot prefers full-screen app root over smaller floating inset window
    const floatingPip = xmlNode({ class: 'android.widget.FrameLayout', package: 'com.app.main', bounds: '[100,100][500,400]' });
    const fullAppRoot = xmlNode(
      { class: 'android.widget.FrameLayout', package: 'com.app.main', bounds: '[0,0][1080,2400]' },
      [xmlNode({ 'resource-id': 'android:id/content', bounds: '[0,0][1080,2400]' })],
    );
    expect(findMainAndroidRoot([floatingPip, fullAppRoot], 1080, 2400)).toBe(fullAppRoot);

    // extractAndroidPackageName skips systemui/android and breaks ties by largest area at shallowest depth
    const noPkgRoot = xmlNode({ package: 'android', bounds: '[0,0][1080,2400]' }, [
      xmlNode({ package: 'com.sdk.ad', bounds: '[0,0][200,100]' }),
      xmlNode({ package: 'com.host.app', bounds: '[0,100][1080,2300]' }),
    ]);
    expect(extractAndroidPackageName(noPkgRoot, [noPkgRoot])).toBe('com.host.app');
  });

  it('enforces exact knife-edge tolerances in extractAndroidSafeAreaFromRoots across all 4 screen edges and systemui noise', () => {
    // screenW=1000, screenH=2000, density=3 -> edgeTolPx=3, minInsetDp=4 (12px), maxInsetDp=200 (600px), 0.6*W=600, 0.25*H=500
    // Guard clauses: screenH <= 0 or density <= 0
    const validStatus = xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,72]' });
    expect(extractAndroidSafeAreaFromRoots([validStatus], 1000, 0, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([validStatus], 1000, 2000, 0)).toBeUndefined();

    // Top status bar: edgeTolPx=3 (top=3 passes, top=4 fails); spanW >= 600 (600 passes, 599 fails); visBottom <= 500 (500 passes, 501 fails); minInsetDp=4 (12px passes, 11px fails)
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,3][600,12]' })], 1000, 2000, 3)?.insets).toEqual({ top: 4 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,4][1000,72]' })], 1000, 2000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][599,72]' })], 1000, 2000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,500]' })], 1000, 2000, 3)?.insets).toEqual({ top: 166.67 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,501]' })], 1000, 2000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,11]' })], 1000, 2000, 3)).toBeUndefined();

    // maxInsetDp = 200 knife-edge on density=2, screenH=2400 (0.25*2400=600 -> 300dp > 200dp cap): 400px=200dp passes, 402px=201dp fails
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,400]' })], 1000, 2400, 2)?.insets).toEqual({ top: 200 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,402]' })], 1000, 2400, 2)).toBeUndefined();

    // Multiple overlapping status bars take Math.max
    expect(
      extractAndroidSafeAreaFromRoots(
        [
          xmlNode({ 'resource-id': 'android:id/statusBarBackground', bounds: '[0,0][1000,48]' }),
          xmlNode({ package: 'com.android.systemui', class: 'com.android.systemui.StatusBar', bounds: '[0,0][1000,84]' }),
        ],
        1000,
        2000,
        3,
      )?.insets,
    ).toEqual({ top: 28 });

    // SystemUI non-bar overlays (volume/toast/pip/qs_/keyguard) MUST be ignored even at top-level
    expect(
      extractAndroidSafeAreaFromRoots(
        [
          xmlNode({ package: 'com.android.systemui', class: 'StatusBar', 'resource-id': 'com.android.systemui:id/qs_header', bounds: '[0,0][1000,84]' }),
          xmlNode({ package: 'com.android.systemui', class: 'NavigationBar', 'resource-id': 'com.android.systemui:id/volume_dialog', bounds: '[0,1900][1000,2000]' }),
          xmlNode({ package: 'com.google.android.inputmethod.latin', class: 'NavigationBar', bounds: '[0,1400][1000,2000]' }),
        ],
        1000,
        2000,
        3,
      ),
    ).toBeUndefined();

    // Bottom, left, right nav bar edge tolerances (edgeTolPx=3, span>=0.6, depth<=0.25)
    // Bottom: bottom=1997 passes, 1996 fails; spanW=600 passes, 599 fails; depth=500 passes, 501 fails
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,1856][600,1997]' })], 1000, 2000, 3)?.insets).toEqual({ bottom: 48 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,1856][1000,1996]' })], 1000, 2000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,1856][599,2000]' })], 1000, 2000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,1500][1000,2000]' })], 1000, 2000, 3)?.insets).toEqual({ bottom: 166.67 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,1499][1000,2000]' })], 1000, 2000, 3)).toBeUndefined();

    // Landscape left & right nav bars (screenW=2000, screenH=1000, density=3 -> tol=3, 0.6*H=600, 0.25*W=500)
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[3,0][144,600]' })], 2000, 1000, 3)?.insets).toEqual({ left: 48 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[4,0][144,1000]' })], 2000, 1000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,0][501,1000]' })], 2000, 1000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[1856,0][1997,600]' })], 2000, 1000, 3)?.insets).toEqual({ right: 48 });
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[1856,0][1996,1000]' })], 2000, 1000, 3)).toBeUndefined();
    expect(extractAndroidSafeAreaFromRoots([xmlNode({ 'resource-id': 'android:id/navigationBarBackground', bounds: '[1499,0][2000,1000]' })], 2000, 1000, 3)).toBeUndefined();
  });

  it('enforces exact knife-edge limits in findMainAndroidRoot, inferWindowOverlayKind depth 4, extractAndroidPackageName tie-break, and parseBounds 1M cap', () => {
    // parseBounds exact 1_000_000 cap passes, 1_000_001 fails, right===left and bottom===top fail
    expect(parseBounds('[-1000000,-1000000][1000000,1000000]')).toEqual({
      left: -1_000_000,
      top: -1_000_000,
      right: 1_000_000,
      bottom: 1_000_000,
    });
    expect(parseBounds('[-1000001,0][100,100]')).toBeNull();
    expect(parseBounds('[0,-1000001][100,100]')).toBeNull();
    expect(parseBounds('[0,0][1000001,100]')).toBeNull();
    expect(parseBounds('[0,0][100,1000001]')).toBeNull();
    expect(parseBounds('[10,10][10,50]')).toBeNull();
    expect(parseBounds('[10,10][50,10]')).toBeNull();
    expect(shortClassName('.LeadingDotWidget')).toBe('LeadingDotWidget');
    expect(toDpBoxRect({ left: 26, top: 52, right: 288, bottom: 157 }, 2.625).width).toBeCloseTo(99.81, 2);

    // isHorizontalRecycler orientation overrides and geometric adjacency (LTR, RTL, and corner-tangent negative)
    expect(isHorizontalRecycler(xmlNode({ orientation: '0' }))).toBe(true);
    expect(isHorizontalRecycler(xmlNode({ 'android:orientation': 'horizontal' }))).toBe(true);
    expect(isHorizontalRecycler(xmlNode({ orientation: 'vertical' }))).toBe(false);
    expect(
      isHorizontalRecycler(
        xmlNode({}, [
          xmlNode({ bounds: '[0,100][200,200]' }),
          xmlNode({ bounds: '[200,100][400,200]' }), // LTR: current.left === previous.right
        ]),
      ),
    ).toBe(true);
    expect(
      isHorizontalRecycler(
        xmlNode({}, [
          xmlNode({ bounds: '[200,100][400,200]' }),
          xmlNode({ bounds: '[0,100][200,200]' }), // RTL: current.right === previous.left
        ]),
      ),
    ).toBe(true);
    expect(
      isHorizontalRecycler(
        xmlNode({}, [
          xmlNode({ bounds: '[0,100][200,200]' }),
          xmlNode({ bounds: '[200,200][400,300]' }), // corner-tangent: current.top === previous.bottom -> NOT horizontal
        ]),
      ),
    ).toBe(false);
    expect(
      isHorizontalRecycler(
        xmlNode({}, [
          xmlNode({ bounds: '[0,200][200,300]' }),
          xmlNode({ bounds: '[200,100][400,200]' }), // reverse corner-tangent: previous.top === current.bottom -> NOT horizontal
        ]),
      ),
    ).toBe(false);
    expect(
      isHorizontalRecycler(
        xmlNode({}, [
          xmlNode({ bounds: '[0,100][200,200]' }),
          xmlNode({ bounds: '[0,200][200,300]' }), // vertical stack
        ]),
      ),
    ).toBe(false);

    // isAndroidNavContainer childCount <= 0 rejects resId-only match
    expect(isAndroidNavContainer('android.widget.LinearLayout', 'com.app:id/bottom_nav', 0)).toBe(false);
    expect(isAndroidNavContainer('android.widget.LinearLayout', 'com.app:id/bottom_nav', 1)).toBe(true);
    expect(isAndroidNavContainer('android.widget.Button', 'com.app:id/bottom_nav', 2)).toBe(false);

    // findMainAndroidRoot rejects out-of-bounds roots and enforces height < bounds.bottom / 2 when preferring full-screen root
    const negRoot = xmlNode({ package: 'com.app', bounds: '[-1,0][1080,2400]' });
    const overW = xmlNode({ package: 'com.app', bounds: '[0,0][1081,2400]' });
    const overH = xmlNode({ package: 'com.app', bounds: '[0,0][1080,2401]' });
    const valid = xmlNode({ package: 'com.app', bounds: '[0,0][1080,2400]' });
    expect(findMainAndroidRoot([negRoot, overW, overH, valid], 1080, 2400)).toBe(valid);

    const tallInset = xmlNode({ package: 'com.app', bounds: '[50,100][900,1300]' }); // height=1200 === 2400/2 (NOT < half!)
    expect(findMainAndroidRoot([tallInset, valid], 1080, 2400)).toBe(tallInset);

    // inferWindowOverlayKind depth 4 finds nested AlertDialog; depth 5 stops and falls back to popover
    const wrapDepth = (d: number, leaf: AndroidXmlNode): AndroidXmlNode =>
      d === 0 ? leaf : xmlNode({ class: 'android.widget.FrameLayout' }, [wrapDepth(d - 1, leaf)]);
    const dlgLeaf = xmlNode({ class: 'androidx.appcompat.app.AlertDialog', text: 'DeepDlg' });
    expect(inferWindowOverlayKind(wrapDepth(4, dlgLeaf))).toEqual({ kind: 'dialog', label: 'DeepDlg' });
    expect(inferWindowOverlayKind(wrapDepth(5, dlgLeaf)).kind).toBe('popover');

    // extractAndroidPackageName lexicographic tie-breaker on equal area & fallback to roots when mainRoot is undefined
    const tieRoot = xmlNode({ package: 'android', bounds: '[0,0][1000,1000]' }, [
      xmlNode({ package: 'com.zebra.app', bounds: '[0,0][500,500]' }),
      xmlNode({ package: 'com.alpha.app', bounds: '[500,0][1000,500]' }),
    ]);
    expect(extractAndroidPackageName(tieRoot, [tieRoot])).toBe('com.alpha.app');
    expect(extractAndroidPackageName(undefined, [tieRoot])).toBe('com.alpha.app');
  });
});
