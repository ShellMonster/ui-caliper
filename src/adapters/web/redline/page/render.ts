import type { OverlayRenderPayload } from '../types.js';

export function renderRailCanvasOverlayInBrowser(payload: OverlayRenderPayload): void {
  const { dto, options = {} } = payload;
  const existing = document.querySelector('[data-spatial-redline-layer="true"]');
  if (existing) {
    try {
      (existing as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if not currently in top layer.
    }
    existing.remove();
  }
  const existingStyle = document.querySelector('[data-spatial-redline-style="true"]');
  if (existingStyle) existingStyle.remove();

  const showGlobalRails = options.showGlobalRails ?? true;
  const minWeight = options.minGlobalRailWeight ?? 2;
  const showHud = options.showHud ?? true;
  const focusClip = options.focusClip;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Neutralize site-global `::backdrop` rules on our popover="manual" redline layer.
  const styleEl = document.createElement('style');
  styleEl.setAttribute('data-spatial-redline-style', 'true');
  styleEl.textContent =
    '[data-spatial-redline-layer="true"]::backdrop{display:none!important;background:transparent!important;backdrop-filter:none!important;pointer-events:none!important;}';
  (document.head ?? document.documentElement ?? document.body)?.appendChild(styleEl);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-spatial-redline-layer', 'true');
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  canvas.style.cssText =
    `all:initial!important;position:fixed!important;inset:0!important;margin:0!important;padding:0!important;` +
    `border:0!important;outline:0!important;background:transparent!important;box-shadow:none!important;` +
    `transform:none!important;filter:none!important;opacity:1!important;overflow:visible!important;` +
    `max-width:none!important;max-height:none!important;width:${vw}px!important;height:${vh}px!important;` +
    `pointer-events:none!important;z-index:2147483647!important;display:block!important;`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);

  // 1. Subtle blue dashed lines for global strong X/Y rails
  if (showGlobalRails) {
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.24)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    const drawnX = new Set<number>();
    for (const rail of dto.xRails) {
      if (rail.weight < minWeight) continue;
      const x = Math.round(rail.coord) + 0.5;
      if (drawnX.has(x)) continue;
      drawnX.add(x);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, vh);
      ctx.stroke();
    }

    const drawnY = new Set<number>();
    for (const rail of dto.yRails) {
      if (rail.weight < minWeight) continue;
      const y = Math.round(rail.coord) + 0.5;
      if (drawnY.has(y)) continue;
      drawnY.add(y);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(vw, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1b. Subtle active-layer trigger & surface context bounds (full-page overview)
  if (!focusClip && dto.layer) {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    if (dto.layer.triggerRect) {
      const tr = dto.layer.triggerRect;
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.78)';
      ctx.strokeRect(tr.left, tr.top, tr.width, tr.height);
    }
    if (dto.layer.surfaceRect) {
      const sr = dto.layer.surfaceRect;
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)';
      ctx.strokeRect(sr.left, sr.top, sr.width, sr.height);
    }
    ctx.restore();
  }

  // 2. Vivid red/amber highlights + dashed alignment rails + pixel delta badges
  const maxFindingsDrawn = Math.min(dto.findings.length, 40);
  const clipLeft = focusClip ? focusClip.x : 0;
  const clipTop = focusClip ? focusClip.y : 0;
  const clipRight = focusClip ? focusClip.x + focusClip.width : vw;
  const clipBottom = focusClip ? focusClip.y + focusClip.height : vh;
  // Precompute bottom-right telemetry HUD rectangle so badges avoid it and HUD draws UNDER badges.
  const hudSpec = showHud
    ? (() => {
        const hud = dto.hudTitle;
        ctx.save();
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const hudW = ctx.measureText(hud).width + 16;
        ctx.restore();
        return { hud, x: vw - hudW - 12, y: vh - 30, w: hudW, h: 22 };
      })()
    : undefined;
  const fixedObstacles: Array<{ x: number; y: number; w: number; h: number }> = hudSpec
    ? [{ x: hudSpec.x, y: hudSpec.y, w: hudSpec.w, h: hudSpec.h }]
    : [];
  const badgeSpecs: Array<{
    readonly id: string;
    readonly fullLabel: string;
    readonly anchorX: number;
    readonly anchorTop: number;
    readonly anchorBottom: number;
    readonly strokeColor: string;
  }> = [];

  const compactBadgeLabel = (fullLabel: string, fallbackId: string): string => {
    const trimmed = fullLabel.trim();
    const idMatch = /^([A-Z]+-\d+)\b/.exec(trimmed);
    const id = idMatch ? idMatch[1] : fallbackId.trim() || trimmed.split(/\s+/)[0] || '';
    const parenDelta = /\([^)]+\)\s*$/.exec(trimmed)?.[0]?.trim();
    if (parenDelta) {
      const compact = `${id} ${parenDelta}`;
      if (compact.length < trimmed.length) return compact;
    }
    const metricTail = /(?:[+-]?\d+(?:\.\d+)?(?:px|pt|dp|x|:1|%))\s*$/i.exec(trimmed)?.[0]?.trim();
    if (metricTail) {
      const compact = `${id} ${metricTail}`;
      if (compact.length < trimmed.length) return compact;
    }
    return id || trimmed;
  };

  const placeOneBrowserBadge = (
    placedList: readonly { x: number; y: number; w: number; h: number }[],
    anchorX: number,
    anchorTop: number,
    anchorBottom: number,
    badgeW: number,
    badgeH: number,
    marginX: number,
    marginY: number,
    gap: number,
  ): { x: number; y: number; overlapped: boolean } => {
    const minX = clipLeft + marginX;
    const maxX = Math.max(minX, clipRight - badgeW - marginX);
    const minY = clipTop + marginY;
    const maxY = Math.max(minY, clipBottom - badgeH - marginY);
    const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
    const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
    const baseBx = clampX(anchorX);
    const stepX = Math.max(12, badgeW + gap);
    const pad = Math.max(1, Math.round(gap * 0.5));

    const overlapArea = (cx: number, cy: number, margin: number): number => {
      let total = 0;
      for (let bi = 0; bi < placedList.length; bi++) {
        const p = placedList[bi];
        const ox = Math.min(cx + badgeW + margin, p.x + p.w) - Math.max(cx - margin, p.x);
        const oy = Math.min(cy + badgeH + margin, p.y + p.h) - Math.max(cy - margin, p.y);
        if (ox > 0 && oy > 0) total += ox * oy;
      }
      return total;
    };
    const overlapsAnchor = (cy: number): boolean => cy < anchorBottom && cy + badgeH > anchorTop;

    const rawAbove = anchorTop - badgeH - gap;
    const rawBelow = anchorBottom + gap;
    const maxCols = 48;
    const xCols: number[] = [];
    const seenX = new Set<number>();
    const addX = (x: number) => {
      if (xCols.length >= maxCols) return;
      const cx = clampX(x);
      if (!seenX.has(cx)) {
        seenX.add(cx);
        xCols.push(cx);
      }
    };
    addX(baseBx);
    for (let pi = 0; pi < placedList.length && xCols.length < maxCols; pi++) {
      const p = placedList[pi];
      addX(p.x);
      addX(p.x + p.w + gap);
      addX(p.x + p.w + pad);
      addX(p.x + p.w);
      addX(p.x - badgeW - gap);
      addX(p.x - badgeW - pad);
      addX(p.x - badgeW);
    }
    const maxSteps = Math.max(
      2,
      Math.ceil(Math.max(maxX - baseBx, baseBx - minX) / stepX) + 1,
    );
    for (let k = 1; k <= maxSteps && xCols.length < maxCols; k++) {
      addX(baseBx + stepX * k);
      addX(baseBx - stepX * k);
    }
    addX(minX);
    addX(maxX);

    const candidates: Array<readonly [number, number]> = [];
    for (let xi = 0; xi < xCols.length; xi++) {
      const cx = xCols[xi];
      const seenY = new Set<number>();
      const ys: number[] = [];
      const addY = (y: number) => {
        const cy = clampY(y);
        if (!seenY.has(cy)) {
          seenY.add(cy);
          ys.push(cy);
        }
      };
      addY(rawAbove);
      addY(rawBelow);
      addY(minY);
      addY(maxY);
      for (let pi = 0; pi < placedList.length; pi++) {
        const p = placedList[pi];
        if (cx + badgeW + pad <= p.x || cx - pad >= p.x + p.w) continue;
        addY(p.y - badgeH - gap);
        addY(p.y + p.h + gap);
        addY(p.y - badgeH - pad);
        addY(p.y + p.h + pad);
        addY(p.y - badgeH);
        addY(p.y + p.h);
      }
      ys.sort((a, b) => {
        const oa = overlapsAnchor(a) ? 1 : 0;
        const ob = overlapsAnchor(b) ? 1 : 0;
        if (oa !== ob) return oa - ob;
        const da = Math.min(Math.abs(a - rawAbove), Math.abs(a - rawBelow));
        const db = Math.min(Math.abs(b - rawAbove), Math.abs(b - rawBelow));
        return da - db || a - b;
      });
      for (let yi = 0; yi < ys.length; yi++) candidates.push([cx, ys[yi]]);
    }

    for (let ci = 0; ci < candidates.length; ci++) {
      const [cx, cy] = candidates[ci];
      if (overlapArea(cx, cy, pad) === 0) return { x: cx, y: cy, overlapped: false };
    }
    for (let ci = 0; ci < candidates.length; ci++) {
      const [cx, cy] = candidates[ci];
      if (overlapArea(cx, cy, 0) === 0) return { x: cx, y: cy, overlapped: false };
    }
    let bestX = baseBx;
    let bestY = clampY(rawAbove);
    let bestArea = Number.POSITIVE_INFINITY;
    for (let ci = 0; ci < candidates.length; ci++) {
      const [cx, cy] = candidates[ci];
      const area = overlapArea(cx, cy, 0);
      if (area < bestArea) {
        bestArea = area;
        bestX = cx;
        bestY = cy;
      }
    }
    return { x: bestX, y: bestY, overlapped: bestArea > 0 };
  };

  for (let i = 0; i < maxFindingsDrawn; i++) {
    const f = dto.findings[i];
    const isErr = f.severity === 'error';
    const strokeColor = isErr ? '#dc2626' : '#d97706';
    const fillColor = isErr ? 'rgba(220, 38, 38, 0.11)' : 'rgba(217, 119, 6, 0.11)';

    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = focusClip ? 2 : 1.5;

    if (f.axis === 'optical' && f.opticalMetrics) {
      const om = f.opticalMetrics;
      const p = om.pillRect;
      const ink = om.inkRect;

      // Visual capsule/field outer bounds (blue)
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.92)';
      ctx.fillStyle = 'rgba(37, 99, 235, 0.06)';
      ctx.fillRect(p.left, p.top, p.width, p.height);
      ctx.strokeRect(p.left, p.top, p.width, p.height);

      // Rendered text glyph ink bounds (red/amber)
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = fillColor;
      ctx.lineWidth = 1.5;
      ctx.fillRect(ink.left, ink.top, ink.width, ink.height);
      ctx.strokeRect(ink.left, ink.top, ink.width, ink.height);

      // Separated icon box + centerlines + gap band
      if (om.iconRect) {
        const ic = om.iconRect;
        ctx.strokeStyle = '#8b5cf6';
        ctx.fillStyle = 'rgba(139, 92, 246, 0.14)';
        ctx.fillRect(ic.left, ic.top, ic.width, ic.height);
        ctx.strokeRect(ic.left, ic.top, ic.width, ic.height);
        if (f.rule === 'icon-text-misalign') {
          const x1 = Math.min(ic.left, ink.left) - 4;
          const x2 = Math.max(ic.right, ink.right) + 4;
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#8b5cf6';
          ctx.beginPath();
          ctx.moveTo(x1, Math.round(ic.midY) + 0.5);
          ctx.lineTo(x2, Math.round(ic.midY) + 0.5);
          ctx.stroke();
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.moveTo(x1, Math.round(ink.midY) + 0.5);
          ctx.lineTo(x2, Math.round(ink.midY) + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (f.rule === 'icon-text-gap-drift' && typeof om.iconTextGap === 'number' && om.iconTextGap > 0) {
          const gapL = om.iconPosition === 'right' ? ink.right : ic.right;
          const gapR = om.iconPosition === 'right' ? ic.left : ink.left;
          ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
          ctx.fillRect(gapL, Math.min(ic.top, ink.top), Math.max(1, gapR - gapL), Math.max(ic.bottom, ink.bottom) - Math.min(ic.top, ink.top));
        }
      }

      // Horizontal optical gap rulers
      const isHorizOptical =
        f.rule === 'pill-text-horizontal-asymmetry' ||
        f.rule === 'field-group-text-inset-drift' ||
        f.rule === 'content-clipped-or-overflow';
      if (isHorizOptical) {
        const ry = Math.round(ink.midY) + 0.5;
        const leftSpan = f.rule === 'field-group-text-inset-drift' ? om.textLeftInset : om.leftGap;
        ctx.strokeStyle = '#0ea5e9';
        ctx.beginPath();
        ctx.moveTo(p.left, ry);
        ctx.lineTo(p.left + leftSpan, ry);
        ctx.moveTo(p.left + 0.5, ry - 4);
        ctx.lineTo(p.left + 0.5, ry + 4);
        ctx.stroke();

        if (f.rule !== 'field-group-text-inset-drift') {
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.moveTo(p.right - om.rightGap, ry);
          ctx.lineTo(p.right, ry);
          ctx.moveTo(p.right - 0.5, ry - 4);
          ctx.lineTo(p.right - 0.5, ry + 4);
          ctx.stroke();
        } else {
          ctx.strokeStyle = strokeColor;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(Math.round(ink.left) + 0.5, focusClip ? clipTop : Math.min(f.anchorRect.top, p.top) - 8);
          ctx.lineTo(Math.round(ink.left) + 0.5, focusClip ? clipBottom : Math.max(f.anchorRect.bottom, p.bottom) + 8);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Top & bottom optical gap rulers
      if (f.rule !== 'pill-text-horizontal-asymmetry' && f.rule !== 'icon-text-gap-drift' &&
          f.rule !== 'icon-text-contact' && f.rule !== 'field-group-text-inset-drift') {
        const rx = Math.round(ink.midX) + 0.5;
        ctx.strokeStyle = '#0ea5e9';
        ctx.beginPath();
        ctx.moveTo(rx, p.top);
        ctx.lineTo(rx, p.top + om.topGap);
        ctx.moveTo(rx - 4, p.top + 0.5);
        ctx.lineTo(rx + 4, p.top + 0.5);
        ctx.stroke();

        ctx.strokeStyle = strokeColor;
        ctx.beginPath();
        ctx.moveTo(rx, ink.bottom);
        ctx.lineTo(rx, p.bottom);
        ctx.moveTo(rx - 4, p.bottom - 0.5);
        ctx.lineTo(rx + 4, p.bottom - 0.5);
        ctx.stroke();
      }

      // Anchor box if distinct (for group drift)
      const a = f.anchorRect;
      if (
        Math.abs(a.left - f.subjectRect.left) > 1 ||
        Math.abs(a.top - f.subjectRect.top) > 1 ||
        Math.abs(a.width - f.subjectRect.width) > 1 ||
        Math.abs(a.height - f.subjectRect.height) > 1
      ) {
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.9)';
        ctx.fillStyle = 'rgba(37, 99, 235, 0.07)';
        ctx.fillRect(a.left, a.top, a.width, a.height);
        ctx.strokeRect(a.left, a.top, a.width, a.height);
      }
    } else if (f.spacingMetrics) {
      const sm = f.spacingMetrics;
      const a = f.anchorRect;
      const s = f.subjectRect;

      if (sm.kind === 'safe-area') {
        if (sm.highlightRect) {
          ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
          ctx.fillRect(sm.highlightRect.left, sm.highlightRect.top, sm.highlightRect.width, sm.highlightRect.height);
        }
        if (typeof sm.safeAreaLineY === 'number') {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(clipLeft, Math.round(sm.safeAreaLineY) + 0.5);
          ctx.lineTo(clipRight, Math.round(sm.safeAreaLineY) + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (typeof sm.safeAreaLineX === 'number') {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.round(sm.safeAreaLineX) + 0.5, clipTop);
          ctx.lineTo(Math.round(sm.safeAreaLineX) + 0.5, clipBottom);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = fillColor;
        ctx.fillRect(s.left, s.top, s.width, s.height);
        ctx.strokeRect(s.left, s.top, s.width, s.height);
      } else if (sm.kind === 'touch-target') {
        const expected = sm.expectedPx ?? 44;
        const targetW = Math.max(s.width, expected);
        const targetH = Math.max(s.height, expected);
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.9)';
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(s.midX - targetW / 2, s.midY - targetH / 2, targetW, targetH);
        ctx.setLineDash([]);
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = fillColor;
        ctx.fillRect(s.left, s.top, s.width, s.height);
        ctx.strokeRect(s.left, s.top, s.width, s.height);
      } else if (f.rule === 'popover-viewport-overflow') {
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = fillColor;
        ctx.fillRect(s.left, s.top, s.width, s.height);
        ctx.strokeRect(s.left, s.top, s.width, s.height);
        if (sm.highlightRect && sm.highlightRect.width > 0 && sm.highlightRect.height > 0) {
          const hr = sm.highlightRect;
          ctx.fillStyle = 'rgba(220, 38, 38, 0.44)';
          ctx.strokeStyle = strokeColor;
          ctx.fillRect(hr.left, hr.top, hr.width, hr.height);
          ctx.strokeRect(hr.left, hr.top, hr.width, hr.height);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        if (sm.direction === 'left' || sm.direction === 'right') {
          const edgeX = sm.direction === 'left' ? 1 : vw - 1;
          ctx.moveTo(edgeX, clipTop);
          ctx.lineTo(edgeX, clipBottom);
        } else if (sm.direction === 'top' || sm.direction === 'bottom') {
          const edgeY = sm.direction === 'top' ? 1 : vh - 1;
          ctx.moveTo(clipLeft, edgeY);
          ctx.lineTo(clipRight, edgeY);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.9)';
        ctx.fillStyle = 'rgba(37, 99, 235, 0.07)';
        ctx.fillRect(a.left, a.top, a.width, a.height);
        ctx.strokeRect(a.left, a.top, a.width, a.height);

        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = fillColor;
        ctx.fillRect(s.left, s.top, s.width, s.height);
        ctx.strokeRect(s.left, s.top, s.width, s.height);

        if (sm.secondaryRect && sm.secondaryRect.width > 0 && sm.secondaryRect.height > 0) {
          ctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
          ctx.strokeStyle = '#0ea5e9';
          ctx.fillRect(sm.secondaryRect.left, sm.secondaryRect.top, sm.secondaryRect.width, sm.secondaryRect.height);
          ctx.strokeRect(sm.secondaryRect.left, sm.secondaryRect.top, sm.secondaryRect.width, sm.secondaryRect.height);
        }
        if (sm.highlightRect && sm.highlightRect.width > 0 && sm.highlightRect.height > 0) {
          const hr = sm.highlightRect;
          ctx.fillStyle = isErr ? 'rgba(220, 38, 38, 0.34)' : 'rgba(217, 119, 6, 0.28)';
          ctx.strokeStyle = strokeColor;
          ctx.fillRect(hr.left, hr.top, hr.width, hr.height);
          ctx.strokeRect(hr.left, hr.top, hr.width, hr.height);
          if (sm.kind === 'gap' && sm.direction === 'horizontal') {
            const cy = Math.round(hr.midY) + 0.5;
            ctx.beginPath();
            ctx.moveTo(hr.left, cy);
            ctx.lineTo(hr.right, cy);
            ctx.moveTo(hr.left + 0.5, cy - 4);
            ctx.lineTo(hr.left + 0.5, cy + 4);
            ctx.moveTo(hr.right - 0.5, cy - 4);
            ctx.lineTo(hr.right - 0.5, cy + 4);
            ctx.stroke();
          } else if (sm.kind === 'gap' && sm.direction === 'vertical') {
            const cx = Math.round(hr.midX) + 0.5;
            ctx.beginPath();
            ctx.moveTo(cx, hr.top);
            ctx.lineTo(cx, hr.bottom);
            ctx.moveTo(cx - 4, hr.top + 0.5);
            ctx.lineTo(cx + 4, hr.top + 0.5);
            ctx.moveTo(cx - 4, hr.bottom - 0.5);
            ctx.lineTo(cx + 4, hr.bottom - 0.5);
            ctx.stroke();
          }
        }
      }
    } else {
      // Anchor box (blue)
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.9)';
      ctx.fillStyle = 'rgba(37, 99, 235, 0.07)';
      const a = f.anchorRect;
      ctx.fillRect(a.left, a.top, a.width, a.height);
      ctx.strokeRect(a.left, a.top, a.width, a.height);

      // Subject box (red / amber)
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = fillColor;
      const s = f.subjectRect;
      ctx.fillRect(s.left, s.top, s.width, s.height);
      ctx.strokeRect(s.left, s.top, s.width, s.height);

      // Dashed alignment guide rail(s)
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      if (typeof f.railCoord === 'number') {
        ctx.beginPath();
        if (f.axis === 'x') {
          const rx = Math.round(f.railCoord) + 0.5;
          const y1 = focusClip ? clipTop : Math.max(0, Math.min(a.top, s.top) - 16);
          const y2 = focusClip ? clipBottom : Math.min(vh, Math.max(a.bottom, s.bottom) + 16);
          ctx.moveTo(rx, y1);
          ctx.lineTo(rx, y2);
        } else {
          const ry = Math.round(f.railCoord) + 0.5;
          const x1 = focusClip ? clipLeft : Math.max(0, Math.min(a.left, s.left) - 16);
          const x2 = focusClip ? clipRight : Math.min(vw, Math.max(a.right, s.right) + 16);
          ctx.moveTo(x1, ry);
          ctx.lineTo(x2, ry);
        }
        ctx.stroke();
      } else if (f.axis === 'size') {
        // For height inconsistency, draw top & bottom dashed guide lines from anchor across subject
        const x1 = focusClip ? clipLeft : Math.max(0, Math.min(a.left, s.left) - 12);
        const x2 = focusClip ? clipRight : Math.min(vw, Math.max(a.right, s.right) + 12);
        ctx.beginPath();
        ctx.moveTo(x1, Math.round(a.top) + 0.5);
        ctx.lineTo(x2, Math.round(a.top) + 0.5);
        ctx.moveTo(x1, Math.round(a.bottom) + 0.5);
        ctx.lineTo(x2, Math.round(a.bottom) + 0.5);
        ctx.stroke();
      }
    }

    // Queue badge spec for multi-tier zero-overlap layout after all highlights
    const refBox = f.opticalMetrics ? f.opticalMetrics.pillRect : f.subjectRect;
    badgeSpecs.push({
      id: f.id,
      fullLabel: f.badgeText,
      anchorX: refBox.left,
      anchorTop: refBox.top,
      anchorBottom: refBox.bottom,
      strokeColor,
    });
    ctx.restore();
  }

  // Multi-tier badge layout: full labels first (with shallow-clip margin relaxation),
  // switching to compact labels (`F-1 (+2px)`) or ID-only (`F-1`) only on overlap.
  const clipH = clipBottom - clipTop;
  const isShallowClip = clipH <= 2 * 18 + 16;
  const browserTiers = [
    {
      mode: 'full' as const,
      font: '600 11px ui-monospace, SFMono-Regular, Menlo, monospace',
      padX: 6,
      badgeH: 18,
      textOffsetY: 13,
      marginX: isShallowClip ? 2 : 6,
      marginY: isShallowClip ? 1 : 6,
      gap: isShallowClip ? 2 : 4,
    },
    {
      mode: 'compact' as const,
      font: '600 11px ui-monospace, SFMono-Regular, Menlo, monospace',
      padX: 4,
      badgeH: 16,
      textOffsetY: 12,
      marginX: 2,
      marginY: 1,
      gap: 2,
    },
    {
      mode: 'id' as const,
      font: '600 10px ui-monospace, SFMono-Regular, Menlo, monospace',
      padX: 3,
      badgeH: 14,
      textOffsetY: 10.5,
      marginX: 1,
      marginY: 1,
      gap: 1,
    },
  ];

  let chosenBadges: Array<{
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly label: string;
    readonly strokeColor: string;
    readonly font: string;
    readonly padX: number;
    readonly textOffsetY: number;
  }> = [];
  let bestOverlapCount = Number.POSITIVE_INFINITY;

  for (let ti = 0; ti < browserTiers.length && badgeSpecs.length > 0; ti++) {
    const tier = browserTiers[ti];
    ctx.save();
    ctx.font = tier.font;
    const placedList = fixedObstacles.map((o) => ({ ...o }));
    const attempt: typeof chosenBadges = [];
    let overlapCount = 0;
    const maxW = Math.max(24, clipRight - clipLeft - tier.marginX * 2);

    for (let i = 0; i < badgeSpecs.length; i++) {
      const spec = badgeSpecs[i];
      const label =
        tier.mode === 'full'
          ? spec.fullLabel
          : tier.mode === 'compact'
            ? compactBadgeLabel(spec.fullLabel, spec.id)
            : spec.id;
      const badgeW = Math.min(maxW, Math.ceil(ctx.measureText(label).width) + tier.padX * 2);
      const pos = placeOneBrowserBadge(
        placedList,
        spec.anchorX,
        spec.anchorTop,
        spec.anchorBottom,
        badgeW,
        tier.badgeH,
        tier.marginX,
        tier.marginY,
        tier.gap,
      );
      if (pos.overlapped) overlapCount++;
      placedList.push({ x: pos.x, y: pos.y, w: badgeW, h: tier.badgeH });
      attempt.push({
        x: pos.x,
        y: pos.y,
        w: badgeW,
        h: tier.badgeH,
        label,
        strokeColor: spec.strokeColor,
        font: tier.font,
        padX: tier.padX,
        textOffsetY: tier.textOffsetY,
      });
    }
    ctx.restore();

    if (overlapCount === 0) {
      chosenBadges = attempt;
      break;
    }
    if (overlapCount < bestOverlapCount) {
      bestOverlapCount = overlapCount;
      chosenBadges = attempt;
    }
  }

  // 2b. Bottom-right compact telemetry HUD drawn BEFORE topmost badges so HUD never obscures badge text
  if (hudSpec) {
    ctx.save();
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(hudSpec.x, hudSpec.y, hudSpec.w, hudSpec.h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(hudSpec.hud, hudSpec.x + 8, hudSpec.y + 15);
    ctx.restore();
  }

  // 3. Dedicated topmost badge pass AFTER all highlight boxes/outlines & HUD so borders/HUD never strike through text
  if (chosenBadges.length > 0) {
    ctx.save();
    ctx.setLineDash([]);
    for (let i = 0; i < chosenBadges.length; i++) {
      const b = chosenBadges[i];
      ctx.font = b.font;
      ctx.fillStyle = b.strokeColor;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(b.label, b.x + b.padX, b.y + b.textOffsetY);
    }
    ctx.restore();
  }

  const mountHost =
    (document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : null) ??
    document.documentElement ??
    document.body;
  mountHost.appendChild(canvas);
  if (typeof (canvas as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
    try {
      canvas.setAttribute('popover', 'manual');
      (canvas as HTMLElement & { showPopover: () => void }).showPopover();
    } catch {
      // Keep fixed z-index overlay if popover promotion is unavailable.
    }
  }
}
