# Native Safe-Area & Bounds Evidence (Android & iOS)

This document describes what geometry and safe-area evidence the Android (`uiautomator`) and iOS (`WDA` / `idb`) adapters emit from standard accessibility trees, where standard trees stop, and how callers supply measured native view/window data on public scan paths.

## 1. Standard Accessibility Tree Evidence

Neither adapter fabricates custom attributes on standard trees or copies `atom.rect` into `visualRect`, `hitRect`, or `visibleRect`.

| Signal | Android (`uiautomator dump`) | iOS (`WDA` XML/JSON & `idb` JSON) |
| --- | --- | --- |
| `atom.rect` + `boundsEvidence.layout` | Always `'accessibility-tree'` (physical `bounds` divided by exact `density`). | Always `'accessibility-tree'` (logical `pt` `frame`/`rect`). |
| `atom.visibleRect` + `boundsEvidence.visible` | Emitted only when partially clipped (`> 0.5dp`) by the viewport or a scroll/clip ancestor (`ScrollView`, `HorizontalScrollView`, `NestedScrollView`, `RecyclerView`, `ListView`, `GridView`, `AbsListView`, `ViewPager`, `LazyColumn`, `LazyRow`). Omitted when unclipped; atoms fully clipped out (`< 0.5dp` visible span) are excluded. | Emitted only when partially clipped (`> 0.5pt`) by the viewport or a scroll/clip ancestor (`ScrollView`, `Table`, `CollectionView`, `Outline`, `WebView`). Omitted when unclipped; atoms fully clipped out (`< 0.5pt` visible span) are excluded. |
| `atom.visualRect` / `atom.hitRect` | Omitted from standard XML (UIAutomator exposes only one `bounds` rect per node). | Omitted from standard WDA/idb trees (AX trees expose only one `frame` per node). |
| `snapshot.safeArea` (`source: 'accessibility-tree'`) | Derived only from visible, edge-flush, full-span (`>= 60%` of edge, `4..200dp`, `<= 25%` of screen) system bars: `android:id/statusBarBackground`, `android:id/navigationBarBackground`, and `com.android.systemui` status/navigation bar containers. Supports portrait bottom and landscape left/right navigation bars. | Derived only from a visible, top-flush (`y <= 1.5pt`), full-span (`>= 60%` of width, `4..200pt`, `<= 25%` of height) `XCUIElementTypeStatusBar`. |

### Explicit Non-Evidence (Never Guessed)

- **Keyboards / IME** (`inputmethod`, `keyboard`, `gboard`, `XCUIElementTypeKeyboard`) are never treated as bottom safe area.
- **App bars & chrome** (`Toolbar`, `ActionBar`, `AppBarLayout`, `BottomNavigationView`, `TabLayout`, `XCUIElementTypeNavigationBar`, `XCUIElementTypeTabBar`, `XCUIElementTypeToolbar`) are never treated as safe area.
- **Notches, Dynamic Island, `DisplayCutout`, and iOS home indicator** are not exposed by standard UIAutomator or WDA/idb trees. When absent, those edges stay omitted and core falls back to unconfirmed heuristic defaults (`confirmed: false`).
- **Floating or narrow bars** that do not sit flush against a screen edge or span at least 60% of that edge are rejected.

## 2. Caller-Supplied Native Measurements (`NativeCaptureMeasurements`)

Callers with real native instrumentation (for example Android `WindowInsets` / `TouchDelegate` / `View.getGlobalVisibleRect` or iOS `UIWindow.safeAreaInsets` / expanded `UIView` hit targets) can pass `nativeMeasurements` on:

- `parseAndroidUiAutomatorXml` / `parseAndroidLayersFromXml` / `loadAndroidDumpSnapshot(s)` / `captureAndroidDevice(Snapshots)`
- `parseIosAccessibilityTree` / `parseIosLayersFromTree` / `loadIosDumpSnapshot(s)` / `captureIosDevice(Snapshots)`
- `scanMobileTarget` (`options.nativeMeasurements` for the base frame, `extraLayers[i].nativeMeasurements` for each independent extra frame)

```ts
interface NativeCaptureMeasurements {
  /** 'logical' (default: dp/pt) or 'physical' (divided by Android density or iOS scaleFactor). */
  readonly units?: 'logical' | 'physical';
  /** Emitted as CaptureSnapshot.safeArea with source: 'window-insets'. */
  readonly windowSafeAreaInsets?: SafeAreaInsets;
  /** Matched uniquely onto atoms in the same frame; ambiguous or unmatched entries are ignored. */
  readonly elementBounds?: readonly {
    readonly match: {
      readonly testId?: string;
      readonly selector?: string;
      readonly text?: string;
      readonly layoutRect?: BoxRect;
    };
    readonly visualRect?: BoxRect;
    readonly hitRect?: BoxRect;
    readonly visibleRect?: BoxRect;
    readonly source?: 'native-view' | 'pixel-refined'; // default: 'native-view'
  }[];
}
```

### Precedence & Isolation

1. **Safe-area precedence**: `spacingOptions.safeAreaInsets` / `analyzerOptions.safeAreaInsets` (`'explicit-config'`) > `nativeMeasurements.windowSafeAreaInsets` (`'window-insets'`) > tree system bars (`'accessibility-tree'`) > core heuristic defaults (`'heuristic-default'`, `confirmed: false`).
2. **No provenance mixing**: When `windowSafeAreaInsets` supplies at least one edge, `snapshot.safeArea` uses `source: 'window-insets'` with only those supplied edges; omitted edges are not backfilled from the accessibility tree.
3. **Per-frame isolation & frame-wide uniqueness**: In `scanMobileTarget`, `options.nativeMeasurements` applies only to the primary frame (including layers split from that same frame), and `elementBounds` matchers must match a single atom across all split layers of that frame. Each `extraLayers[i]` frame uses only its own `extraLayers[i].nativeMeasurements` and its own tree's system bars.
4. **Boundary validation**: Malformed rects, negative or pre-rounding out-of-range logical insets (`> 200`), empty matchers (missing both `testId` and `selector`), entries without any bound rect, `elementBounds` arrays exceeding `5000` entries, or invalid/null `units`/`source` values throw `RangeError` or `TypeError`.
