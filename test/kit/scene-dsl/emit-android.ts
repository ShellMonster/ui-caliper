import type { RectInput, SceneElement, SceneLayer, SceneSpec } from './types.js';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatAndroidBounds(rect: RectInput, density: number): string {
  const left = Math.round(rect.x * density);
  const top = Math.round(rect.y * density);
  const right = Math.max(left + 1, Math.round((rect.x + rect.width) * density));
  const bottom = Math.max(top + 1, Math.round((rect.y + rect.height) * density));
  return `[${left},${top}][${right},${bottom}]`;
}

function rgbToHex(rgb: readonly [number, number, number]): string {
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}`;
}

function mapAndroidClass(el: SceneElement): string {
  switch (el.kind) {
    case 'header':
    case 'toolbar':
      return 'androidx.appcompat.widget.Toolbar';
    case 'nav':
      return 'com.google.android.material.bottomnavigation.BottomNavigationView';
    case 'card':
      return 'com.google.android.material.card.MaterialCardView';
    case 'heading':
    case 'text':
      return 'android.widget.TextView';
    case 'pill':
      return 'com.google.android.material.chip.Chip';
    case 'button':
    case 'ghost-button':
      return 'android.widget.Button';
    case 'icon-button':
      return 'android.widget.ImageButton';
    case 'field':
    case 'compound-field':
      return 'android.widget.EditText';
    case 'segmented':
      return 'com.google.android.material.tabs.TabLayout';
    case 'toggle':
      return 'android.widget.Switch';
    case 'table':
      return 'android.widget.TableLayout';
    case 'list':
      return 'androidx.recyclerview.widget.RecyclerView';
    case 'graphic':
      return 'android.widget.ImageView';
    case 'separator':
      return 'android.view.View';
    case 'container':
    case 'aside':
    case 'form':
    case 'shadow-host':
      return 'android.widget.FrameLayout';
  }
}

function isClickableKind(kind: SceneElement['kind']): boolean {
  return (
    kind === 'button' ||
    kind === 'icon-button' ||
    kind === 'ghost-button' ||
    kind === 'pill' ||
    kind === 'field' ||
    kind === 'compound-field' ||
    kind === 'segmented' ||
    kind === 'toggle'
  );
}

function serializeAttrs(attrs: Readonly<Record<string, string>>): string {
  return Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(v)}"`)
    .join(' ');
}

function emitElementXml(
  el: SceneElement,
  density: number,
  pkg: string,
  index: number,
  indent: string,
): string {
  const frameRect = el.hitRect ?? el.rect;
  const cls = mapAndroidClass(el);
  const resPrefix = el.kind === 'heading' ? 'title_' : '';
  const resId = `${pkg}:id/${resPrefix}${el.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const text =
    el.kind === 'icon-button'
      ? ''
      : (el.text ?? (el.kind === 'field' || el.kind === 'compound-field' ? el.compoundField?.value ?? '' : ''));
  const contentDesc = el.aria?.label ?? el.label ?? (el.kind === 'icon-button' ? el.text ?? '' : '');

  const attrs: Record<string, string> = {
    index: String(index),
    text,
    'resource-id': resId,
    class: cls,
    package: pkg,
    'content-desc': contentDesc,
    clickable: String(isClickableKind(el.kind)),
    enabled: String(el.state?.enabled !== false),
    focusable: String(isClickableKind(el.kind)),
    focused: String(Boolean(el.state?.focused)),
    selected: String(Boolean(el.state?.selected)),
    scrollable: String(Boolean(el.horizontalScroll || el.kind === 'list')),
    'visible-to-user': String(el.state?.visible !== false),
    bounds: formatAndroidBounds(frameRect, density),
    'drawing-order': String(index),
  };

  if (el.visualRect) {
    attrs['visual-bounds'] = formatAndroidBounds(el.visualRect, density);
  }
  if (el.surface?.opaque) attrs.opaque = 'true';
  if (el.surface?.backgroundColor) attrs['background-color'] = el.surface.backgroundColor;
  if (el.surface?.alpha !== undefined) attrs.alpha = String(el.surface.alpha);
  if (el.kind === 'ghost-button' || el.surface?.distinct === false) {
    attrs['has-distinct-surface'] = 'false';
  }
  if (el.virtualList?.orientation) {
    attrs.orientation = el.virtualList.orientation;
  }
  if (el.typography) {
    attrs['font-size'] = String(el.typography.fontSize);
    if (el.typography.fontWeight !== undefined) attrs['font-weight'] = String(el.typography.fontWeight);
    if (el.typography.lineHeight !== undefined) attrs['line-height'] = String(el.typography.lineHeight);
    if (el.typography.lineCount !== undefined) attrs['line-count'] = String(el.typography.lineCount);
    if (el.typography.textColorRgb) attrs['text-color'] = rgbToHex(el.typography.textColorRgb);
    else if (el.typography.color && /^#[0-9a-fA-F]{3,8}$/.test(el.typography.color)) {
      attrs['text-color'] = el.typography.color;
    }
    if (el.typography.firstLineBaseline !== undefined) {
      attrs['first-line-baseline'] = String(el.typography.firstLineBaseline);
    }
    if (el.typography.fontScale !== undefined) attrs['font-scale'] = String(el.typography.fontScale);
    if (el.typography.dynamicScaleLocked !== undefined) {
      attrs['dynamic-scale-locked'] = String(el.typography.dynamicScaleLocked);
    }
  }

  const childLines: string[] = [];
  let childOrder = 0;
  for (const shadowChild of el.shadow?.innerElements ?? []) {
    childLines.push(emitElementXml(shadowChild, density, pkg, childOrder++, `${indent}  `));
  }
  for (const child of el.children ?? []) {
    childLines.push(emitElementXml(child, density, pkg, childOrder++, `${indent}  `));
  }

  if (el.kind === 'table' && el.table) {
    const headerH = el.table.headerHeight ?? 36;
    const rowH = el.table.rowHeight ?? 40;
    el.table.rows.forEach((row, ri) => {
      const rowY = frameRect.y + headerH + ri * rowH;
      let curX = frameRect.x;
      const rowChildren: string[] = [];
      row.forEach((cell, ci) => {
        const col = el.table!.columns[ci];
        const colW = col?.width ?? 100;
        const align = cell.align ?? col?.align ?? 'left';
        const pillW = Math.max(24, cell.pillWidth ?? colW - 16);
        const pillH = cell.pill
          ? Math.max(18, Math.min(cell.pillHeight ?? 28, rowH - 8))
          : 15;
        const baseCellX =
          align === 'center'
            ? curX + (colW - pillW) / 2
            : align === 'right'
              ? curX + colW - pillW - 8
              : curX + 8;
        const cellRect: RectInput = {
          x: baseCellX + (cell.pillCenterOffsetX ?? 0),
          y: rowY + (rowH - pillH) / 2,
          width: pillW,
          height: pillH,
        };
        const cellAttrs: Record<string, string> = {
          index: String(ci),
          text: cell.text,
          'resource-id': `${pkg}:id/${cell.id.replace(/[^a-zA-Z0-9_]/g, '_')}`,
          class: cell.pill ? 'com.google.android.material.chip.Chip' : 'android.widget.TextView',
          package: pkg,
          'content-desc': '',
          clickable: String(Boolean(cell.pill)),
          enabled: 'true',
          'visible-to-user': 'true',
          bounds: formatAndroidBounds(cellRect, density),
        };
        rowChildren.push(`${indent}    <node ${serializeAttrs(cellAttrs)} />`);
        curX += colW;
      });
      const rowAttrs: Record<string, string> = {
        index: String(ri),
        text: '',
        'resource-id': `${pkg}:id/${el.id}_row_${ri}`,
        class: 'android.widget.TableRow',
        package: pkg,
        'content-desc': '',
        clickable: 'false',
        enabled: 'true',
        'visible-to-user': 'true',
        bounds: formatAndroidBounds({ x: frameRect.x, y: rowY, width: frameRect.width, height: rowH }, density),
      };
      childLines.push(`${indent}  <node ${serializeAttrs(rowAttrs)}>\n${rowChildren.join('\n')}\n${indent}  </node>`);
    });
  }

  if (childLines.length === 0) {
    return `${indent}<node ${serializeAttrs(attrs)} />`;
  }
  return `${indent}<node ${serializeAttrs(attrs)}>\n${childLines.join('\n')}\n${indent}</node>`;
}

function emitLayerXml(layer: SceneLayer, density: number, pkg: string, index: number): string {
  const cls =
    layer.kind === 'dropdown' || layer.kind === 'menu' || layer.kind === 'popover'
      ? 'android.widget.PopupWindow$PopupDecorView'
      : 'androidx.appcompat.app.AlertDialog';
  const attrs: Record<string, string> = {
    index: String(index),
    text: layer.title ?? '',
    'resource-id': `${pkg}:id/${layer.id.replace(/[^a-zA-Z0-9_]/g, '_')}`,
    class: cls,
    package: pkg,
    'content-desc': layer.title ?? layer.id,
    clickable: 'false',
    enabled: 'true',
    opaque: 'true',
    'visible-to-user': 'true',
    bounds: formatAndroidBounds(layer.rect, density),
    'drawing-order': String(100 + index),
  };
  const children = layer.children
    .map((child, ci) => emitElementXml(child, density, pkg, ci, '    '))
    .join('\n');
  return `  <node ${serializeAttrs(attrs)}>\n${children}\n  </node>`;
}

/** Deterministically compiles a `SceneSpec` to an Android UIAutomator XML hierarchy string. */
export function emitAndroidUiAutomatorXml(scene: SceneSpec, densityOverride?: number): string {
  const density = densityOverride ?? scene.scaleFactor ?? 3;
  const pkg = scene.packageName ?? `com.uicaliper.kit.${scene.id.replace(/[^a-zA-Z0-9._]/g, '_')}`;
  const rootBounds = formatAndroidBounds(
    { x: 0, y: 0, width: scene.viewport.width, height: scene.viewport.height },
    density,
  );

  const rootChildren: string[] = [];
  let childIdx = 0;

  if (scene.safeArea?.top && scene.safeArea.top >= 4) {
    const sbAttrs = serializeAttrs({
      index: String(childIdx++),
      text: '',
      'resource-id': 'android:id/statusBarBackground',
      class: 'android.view.View',
      package: 'com.android.systemui',
      'content-desc': '',
      clickable: 'false',
      enabled: 'true',
      'visible-to-user': 'true',
      bounds: formatAndroidBounds({ x: 0, y: 0, width: scene.viewport.width, height: scene.safeArea.top }, density),
    });
    rootChildren.push(`    <node ${sbAttrs} />`);
  }

  for (const el of scene.elements) {
    rootChildren.push(emitElementXml(el, density, pkg, childIdx++, '    '));
  }

  const mainRootAttrs = serializeAttrs({
    index: '0',
    text: '',
    'resource-id': `${pkg}:id/content`,
    class: 'android.widget.FrameLayout',
    package: pkg,
    'content-desc': scene.title,
    clickable: 'false',
    enabled: 'true',
    'visible-to-user': 'true',
    bounds: rootBounds,
  });

  const layerBlocks = (scene.layers ?? []).map((layer, idx) =>
    emitLayerXml(layer, density, pkg, idx + 1),
  );

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<hierarchy rotation="0">',
    `  <node ${mainRootAttrs}>`,
    ...rootChildren,
    '  </node>',
    ...layerBlocks,
    '</hierarchy>',
  ].join('\n');
}
