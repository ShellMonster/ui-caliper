import type {
  RectInput,
  SceneBackdrop,
  SceneElement,
  SceneLayer,
  SceneSpec,
  SceneSurface,
  SceneTypography,
} from './types.js';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatCssColor(rgb: readonly [number, number, number]): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function buildTypographyStyle(t: SceneTypography | undefined): string {
  if (!t) return '';
  const parts: string[] = [`font-size:${t.fontSize}px`];
  if (t.fontWeight !== undefined) parts.push(`font-weight:${t.fontWeight}`);
  if (t.lineHeight !== undefined) parts.push(`line-height:${t.lineHeight}px`);
  if (t.color) parts.push(`color:${t.color}`);
  else if (t.textColorRgb) parts.push(`color:${formatCssColor(t.textColorRgb)}`);
  if (t.fontFamily) parts.push(`font-family:${t.fontFamily}`);
  return parts.join(';');
}

function borderOffset(s: SceneSurface | undefined): number {
  return s?.borderColor ? (s.borderWidth ?? 1) : 0;
}

function buildSurfaceStyle(s: SceneSurface | undefined, kind: SceneElement['kind']): string {
  if (!s) {
    if (kind === 'ghost-button') return 'background:transparent;border:none';
    if (kind === 'pill') return 'background:#e2e8f0;border-radius:12px';
    return '';
  }
  const parts: string[] = [];
  if (s.backgroundColor) parts.push(`background:${s.backgroundColor}`);
  else if (kind === 'ghost-button') parts.push('background:transparent');
  if (s.borderColor) {
    parts.push(`border:${s.borderWidth ?? 1}px solid ${s.borderColor}`);
  } else if (kind === 'ghost-button') {
    parts.push('border:none');
  }
  if (s.topBorderRadius !== undefined || s.bottomBorderRadius !== undefined) {
    const tr = s.topBorderRadius ?? s.borderRadius ?? 0;
    const br = s.bottomBorderRadius ?? s.borderRadius ?? 0;
    parts.push(`border-radius:${tr}px ${tr}px ${br}px ${br}px`);
  } else if (s.borderRadius !== undefined) {
    parts.push(`border-radius:${s.borderRadius}px`);
  } else if (kind === 'pill') {
    parts.push('border-radius:12px');
  }
  if (s.boxShadow) parts.push(`box-shadow:${s.boxShadow}`);
  if (s.alpha !== undefined) parts.push(`opacity:${s.alpha}`);
  return parts.join(';');
}

function buildPositionStyle(rect: RectInput, parentOrigin: { x: number; y: number }): string {
  const left = rect.x - parentOrigin.x;
  const top = rect.y - parentOrigin.y;
  return `position:absolute;left:${left}px;top:${top}px;width:${rect.width}px;height:${rect.height}px;box-sizing:border-box`;
}

function renderAttrs(el: SceneElement): string {
  const out: string[] = [`id="${escapeHtml(el.id)}"`];
  if (el.testId) out.push(`data-testid="${escapeHtml(el.testId)}"`);
  if (el.dir) out.push(`dir="${el.dir}"`);
  if (el.aria?.role) out.push(`role="${escapeHtml(el.aria.role)}"`);
  if (el.aria?.label) out.push(`aria-label="${escapeHtml(el.aria.label)}"`);
  if (el.aria?.level !== undefined) out.push(`aria-level="${el.aria.level}"`);
  if (el.aria?.expanded !== undefined) out.push(`aria-expanded="${String(el.aria.expanded)}"`);
  if (el.aria?.controls) out.push(`aria-controls="${escapeHtml(el.aria.controls)}"`);
  if (el.aria?.haspopup) out.push(`aria-haspopup="${el.aria.haspopup}"`);
  if (el.aria?.modal) out.push('aria-modal="true"');
  if (el.aria?.current) out.push(`aria-current="${escapeHtml(el.aria.current)}"`);
  if (el.state?.enabled === false) out.push('disabled aria-disabled="true"');
  if (el.state?.selected !== undefined) out.push(`aria-selected="${String(el.state.selected)}"`);
  if (el.state?.checked !== undefined) out.push(`aria-checked="${String(el.state.checked)}"`);
  if (el.attrs) {
    for (const [k, v] of Object.entries(el.attrs)) {
      out.push(`${escapeHtml(k)}="${escapeHtml(v)}"`);
    }
  }
  return out.join(' ');
}

function renderTable(el: SceneElement, style: string): string {
  const spec = el.table!;
  const headerH = spec.headerHeight ?? 36;
  const rowH = spec.rowHeight ?? 40;
  const theadCells = spec.columns
    .map((col) => {
      const stickyStyle =
        col.sticky === 'left'
          ? 'position:sticky;left:0;z-index:3;background:#f8fafc;'
          : col.sticky === 'right'
            ? 'position:sticky;right:0;z-index:3;background:#f8fafc;'
            : spec.stickyHeader
              ? 'position:sticky;top:0;z-index:2;background:#f8fafc;'
              : '';
      const align = col.align ?? 'left';
      return `<th id="${escapeHtml(col.id)}" style="width:${col.width}px;height:${headerH}px;text-align:${align};padding:0 12px;${stickyStyle}">${escapeHtml(col.label)}</th>`;
    })
    .join('');

  const bodyRows = spec.rows
    .map((row) => {
      const tds = row
        .map((cell, ci) => {
          const col = spec.columns[ci];
          const stickyStyle =
            col?.sticky === 'left'
              ? 'position:sticky;left:0;z-index:1;background:#ffffff;'
              : col?.sticky === 'right'
                ? 'position:sticky;right:0;z-index:1;background:#ffffff;'
                : '';
          const align = cell.align ?? col?.align ?? 'left';
          const pillH = cell.pillHeight ?? 24;
          const offsetCss = cell.pillCenterOffsetX ? `position:relative;left:${cell.pillCenterOffsetX}px;` : '';
          const content = cell.pill
            ? `<span id="${escapeHtml(cell.id)}" data-testid="${escapeHtml(cell.id)}" role="status" style="display:inline-flex;align-items:center;justify-content:center;${cell.pillWidth ? `width:${cell.pillWidth}px;` : ''}height:${pillH}px;padding:0 10px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:12px;${offsetCss}">${escapeHtml(cell.text)}</span>`
            : escapeHtml(cell.text);
          return `<td style="height:${rowH}px;text-align:${align};padding:0 12px;${stickyStyle}">${content}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  return `<div style="${style};overflow:auto"><table ${renderAttrs(el)} style="border-collapse:collapse;width:100%"><thead><tr>${theadCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function renderCompoundField(el: SceneElement, style: string): string {
  const cf = el.compoundField ?? {};
  const iconHtml = cf.leadingIcon
    ? `<span aria-hidden="true" style="display:inline-flex;align-items:center;margin-inline-end:8px;font-size:14px">${escapeHtml(cf.leadingIcon)}</span>`
    : '';
  const badgeHtml = cf.trailingBadge
    ? `<span style="display:inline-flex;align-items:center;margin-inline-start:8px;padding:2px 6px;border-radius:6px;background:#e2e8f0;font-size:11px">${escapeHtml(cf.trailingBadge)}</span>`
    : '';
  const inputAttrs = [
    `type="text"`,
    `aria-label="${escapeHtml(el.aria?.label ?? el.label ?? el.id)}"`,
    cf.placeholder ? `placeholder="${escapeHtml(cf.placeholder)}"` : '',
    cf.value ? `value="${escapeHtml(cf.value)}"` : '',
    el.state?.enabled === false ? 'disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<div ${renderAttrs(el)} style="${style};display:flex;align-items:center;padding:0 10px">${iconHtml}<input ${inputAttrs} style="flex:1;min-width:0;border:none;outline:none;background:transparent;font:inherit;color:inherit" />${badgeHtml}</div>`;
}

function renderElement(
  el: SceneElement,
  parentOrigin: { x: number; y: number },
  shadowScripts: string[],
): string {
  const extra: string[] = [];
  if (el.state?.visible === false) extra.push('display:none');
  if (el.overflowClip) extra.push('overflow:hidden');
  if (el.horizontalScroll) extra.push('overflow-x:auto');
  if (el.zIndex !== undefined) extra.push(`z-index:${el.zIndex}`);
  if (el.sticky) extra.push(`position:sticky;${el.sticky}:0`);

  const baseStyle = [
    buildPositionStyle(el.rect, parentOrigin),
    buildSurfaceStyle(el.surface, el.kind),
    buildTypographyStyle(el.typography),
    ...extra,
  ]
    .filter(Boolean)
    .join(';');

  const childOrigin = {
    x: el.rect.x + borderOffset(el.surface),
    y: el.rect.y + borderOffset(el.surface),
  };

  if (el.kind === 'table' && el.table) {
    return renderTable(el, baseStyle);
  }
  if (el.kind === 'compound-field') {
    return renderCompoundField(el, baseStyle);
  }
  if (el.kind === 'shadow-host' && el.shadow) {
    const innerHtml = (el.shadow.innerElements ?? [])
      .map((child) => renderElement(child, childOrigin, shadowScripts))
      .join('');
    const lightChildrenHtml = (el.children ?? [])
      .map((child) => renderElement(child, childOrigin, shadowScripts))
      .join('');
    const shadowMarkup = `<style>*{box-sizing:border-box;margin:0;padding:0}${el.shadow.innerCss ?? ''}</style>${innerHtml}<slot></slot>`;
    shadowScripts.push(
      `(() => { const host = document.getElementById(${JSON.stringify(el.id)}); if (host && !host.shadowRoot) { const sr = host.attachShadow({ mode: 'open' }); sr.innerHTML = ${JSON.stringify(shadowMarkup)}; } })();`,
    );
    const slotText = el.shadow.slotContent ? escapeHtml(el.shadow.slotContent) : '';
    return `<div ${renderAttrs(el)} style="${baseStyle}">${slotText}${lightChildrenHtml}</div>`;
  }
  if (el.kind === 'segmented' && el.segmentedItems) {
    const role = el.aria?.role ?? 'tablist';
    const itemRole = role === 'radiogroup' ? 'radio' : 'tab';
    const itemW = Math.floor(el.rect.width / Math.max(1, el.segmentedItems.length));
    const itemsHtml = el.segmentedItems
      .map(
        (item, idx) =>
          `<button id="${escapeHtml(item.id)}" role="${itemRole}" aria-selected="${String(Boolean(item.selected))}" style="width:${itemW}px;height:100%;border:none;background:${item.selected ? '#ffffff' : 'transparent'};cursor:pointer" data-index="${idx}">${escapeHtml(item.label)}</button>`,
      )
      .join('');
    return `<div ${renderAttrs({ ...el, aria: { ...el.aria, role } })} style="${baseStyle};display:flex;align-items:center">${itemsHtml}</div>`;
  }
  if (el.kind === 'field') {
    const placeholder = el.state?.placeholder && el.text ? ` placeholder="${escapeHtml(el.text)}"` : '';
    const value = !el.state?.placeholder && el.text ? ` value="${escapeHtml(el.text)}"` : '';
    return `<input ${renderAttrs(el)} type="text"${placeholder}${value} style="${baseStyle};padding:0 10px" />`;
  }
  if (el.kind === 'separator') {
    return `<hr ${renderAttrs(el)} style="${baseStyle};border:none;margin:0;background:${el.surface?.backgroundColor ?? '#cbd5e1'}" />`;
  }
  if (el.kind === 'icon-button' && el.cornerDismiss) {
    return `<button ${renderAttrs(el)} type="button" style="${baseStyle};display:inline-flex;align-items:center;justify-content:center"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 3 L13 13 M13 3 L3 13" stroke="currentColor" stroke-width="2" /></svg></button>`;
  }

  const childrenHtml = (el.children ?? [])
    .map((child) => renderElement(child, childOrigin, shadowScripts))
    .join('');

  const tagMap: Record<SceneElement['kind'], string> = {
    container: 'div',
    header: 'header',
    nav: 'nav',
    aside: 'aside',
    toolbar: 'div',
    card: 'article',
    heading: `h${Math.min(6, Math.max(1, el.aria?.level ?? 2))}`,
    text: 'p',
    button: 'button',
    'icon-button': 'button',
    'ghost-button': 'button',
    pill: 'span',
    field: 'input',
    'compound-field': 'div',
    segmented: 'div',
    toggle: 'button',
    table: 'div',
    form: 'form',
    list: 'ul',
    'shadow-host': 'div',
    graphic: 'div',
    separator: 'hr',
  };

  const tag = tagMap[el.kind];
  const pillRole = el.kind === 'pill' && !el.aria?.role ? ' role="status"' : '';
  const centerFlex =
    el.kind === 'button' || el.kind === 'icon-button' || el.kind === 'ghost-button' || el.kind === 'pill'
      ? ';display:inline-flex;align-items:center;justify-content:center'
      : '';
  const textHtml = el.text ? escapeHtml(el.text) : '';
  return `<${tag} ${renderAttrs(el)}${pillRole} style="${baseStyle}${centerFlex}">${textHtml}${childrenHtml}</${tag}>`;
}

function renderBackdrop(b: SceneBackdrop): string {
  const pe = b.pointerEventsNone ? 'pointer-events:none;' : '';
  const z = b.zIndex !== undefined ? `z-index:${b.zIndex};` : '';
  const bg = b.background ? `background:${b.background};` : '';
  const text = b.text ? escapeHtml(b.text) : '';
  return `<div id="${escapeHtml(b.id)}" data-backdrop-kind="${b.kind}" style="position:absolute;left:${b.rect.x}px;top:${b.rect.y}px;width:${b.rect.width}px;height:${b.rect.height}px;${bg}${pe}${z}">${text}</div>`;
}

function renderLayer(layer: SceneLayer, shadowScripts: string[]): string {
  const role = layer.kind === 'menu' ? 'menu' : layer.kind === 'dropdown' ? 'listbox' : 'dialog';
  const modalAttr = layer.kind === 'modal' || layer.kind === 'dialog' ? ' aria-modal="true"' : '';
  const bg = layer.surface?.backgroundColor ?? '#ffffff';
  const border = layer.surface?.borderColor ? `border:1px solid ${layer.surface.borderColor};` : '';
  const radius = layer.surface?.borderRadius !== undefined ? `border-radius:${layer.surface.borderRadius}px;` : '';
  const backdropHtml = layer.backdropOpaque
    ? `<div data-layer-backdrop="${escapeHtml(layer.id)}" style="position:fixed;inset:0;background:${layer.backdropColor ?? 'rgba(15,23,42,0.5)'};z-index:99"></div>`
    : '';
  const layerBorder = borderOffset(layer.surface);
  const childrenHtml = layer.children
    .map((child) =>
      renderElement(child, { x: layer.rect.x + layerBorder, y: layer.rect.y + layerBorder }, shadowScripts),
    )
    .join('');
  return `${backdropHtml}<div id="${escapeHtml(layer.id)}" role="${role}"${modalAttr} data-layer-kind="${layer.kind}"${layer.anchorId ? ` data-anchor-id="${escapeHtml(layer.anchorId)}"` : ''}${layer.flipDirection ? ` data-flip="${layer.flipDirection}"` : ''} style="position:fixed;left:${layer.rect.x}px;top:${layer.rect.y}px;width:${layer.rect.width}px;height:${layer.rect.height}px;background:${bg};${border}${radius}z-index:100;box-sizing:border-box">${childrenHtml}</div>`;
}

/** Deterministically compiles a `SceneSpec` to a self-contained HTML5 document string. */
export function emitWebHtml(scene: SceneSpec): string {
  const dir = scene.dir ?? 'ltr';
  const theme = scene.theme ?? 'light';
  const bg = scene.backgroundColor ?? (theme === 'dark' ? '#0f172a' : '#ffffff');
  const fg = theme === 'dark' ? '#f8fafc' : '#0f172a';
  const shadowScripts: string[] = [];

  const backdropsHtml = (scene.backdrops ?? []).map(renderBackdrop).join('\n');
  const elementsHtml = scene.elements
    .map((el) => renderElement(el, { x: 0, y: 0 }, shadowScripts))
    .join('\n');
  const layersHtml = (scene.layers ?? []).map((layer) => renderLayer(layer, shadowScripts)).join('\n');
  const scriptBlock =
    shadowScripts.length > 0 ? `\n<script>\n${shadowScripts.join('\n')}\n</script>` : '';

  return [
    '<!doctype html>',
    `<html lang="en" dir="${dir}" data-scene-id="${escapeHtml(scene.id)}" data-theme="${theme}">`,
    '<head>',
    '<meta charset="utf-8" />',
    `<title>${escapeHtml(scene.title)}</title>`,
    `<style>*{box-sizing:border-box;margin:0;padding:0}html,body{width:${scene.viewport.width}px;height:${scene.viewport.height}px;background:${bg};color:${fg};font-family:system-ui,-apple-system,sans-serif;overflow:visible;position:relative}</style>`,
    '</head>',
    '<body>',
    backdropsHtml,
    elementsHtml,
    layersHtml,
    scriptBlock,
    '</body>',
    '</html>',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}
