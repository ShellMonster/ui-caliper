import type { CropRect, OverlayDto } from '../../core/types.js';

export interface OverlayRenderOptions {
  /** Show subtle blue dashed lines for high-weight global X/Y rails. Default: true */
  readonly showGlobalRails?: boolean;
  /** Minimum rail weight to draw as a blue global grid line. Default: 2 */
  readonly minGlobalRailWeight?: number;
  /** Show bottom-right telemetry HUD strip. Default: true (set false for clean local crops) */
  readonly showHud?: boolean;
  /** When rendering a focused local crop, extend target rails neatly across the crop bounds. */
  readonly focusClip?: CropRect;
}

export interface OverlayRenderPayload {
  readonly dto: OverlayDto;
  readonly options?: OverlayRenderOptions;
}

/**
 * Single-<canvas> HiDPI Blue/Red Dual-Color Global Grid Overlay.
 *
 * Supports both full-viewport overview mode (subtle blue global rails + red findings + HUD)
 * and focused local-crop mode (clean anchor blue box + subject red box + full-span red dashed rail + px callout).
 */
export function renderRailCanvasOverlayInBrowser(payload: OverlayRenderPayload): void {
  const { dto, options = {} } = payload;
  const existing = document.querySelector('[data-spatial-redline-layer="true"]');
  if (existing) existing.remove();

  const showGlobalRails = options.showGlobalRails ?? true;
  const minWeight = options.minGlobalRailWeight ?? 2;
  const showHud = options.showHud ?? true;
  const focusClip = options.focusClip;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-spatial-redline-layer', 'true');
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: `${vw}px`,
    height: `${vh}px`,
    pointerEvents: 'none',
    zIndex: '2147483647',
  });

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

  const unit = dto.unit ?? 'px';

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
        ctx.lineTo(rx, ink.top);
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
        Math.abs(a.top - f.subjectRect.top) > 1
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

    // Monospace pixel delta badge (kept strictly inside focusClip if cropping!)
    ctx.setLineDash([]);
    const sign = f.deltaPx > 0 ? `+${f.deltaPx}` : `${f.deltaPx}`;
    let label: string;
    if (f.rule === 'icon-text-contact') {
      const gap = f.opticalMetrics?.iconTextRowGap;
      const gapUnit = f.opticalMetrics?.unit ?? unit;
      if (gap === undefined || !Number.isFinite(gap)) label = `${f.id} icon-gap unknown`;
      else if (gap === 0) label = `${f.id} icon-touch:0${gapUnit}`;
      else label = `${f.id} icon-gap${gap < 0 ? ' est' : ''}:${gap}${gapUnit}`;
    } else if (f.axis === 'optical' && f.opticalMetrics) {
      const om = f.opticalMetrics;
      if (f.rule === 'pill-text-horizontal-asymmetry') {
        label = `${f.id} L:${om.leftGap} R:${om.rightGap}${om.unit} (${sign}${om.unit})`;
      } else if (f.rule === 'icon-text-misalign') {
        label = `${f.id} icon-Y (${sign}${om.unit})`;
      } else if (f.rule === 'icon-text-gap-drift') {
        label = `${f.id} icon-gap:${om.iconTextGap ?? 0}${om.unit} (${sign}${om.unit})`;
      } else if (f.rule === 'field-group-text-inset-drift') {
        label = `${f.id} inset:${om.textLeftInset}${om.unit} (${sign}${om.unit})`;
      } else if (f.rule === 'content-clipped-or-overflow') {
        label = `${f.id} CLIP L:${om.leftGap} R:${om.rightGap} B:${om.bottomGap}${om.unit}`;
      } else if (f.rule === 'low-contrast-text') {
        label = `${f.id} contrast:${om.contrastRatio ?? 0}:1`;
      } else {
        label = `${f.id} T:${om.topGap} B:${om.bottomGap}${om.unit} (${sign}${om.unit})`;
      }
    } else if (f.spacingMetrics) {
      const sm = f.spacingMetrics;
      const smUnit = sm.unit ?? unit;
      if (sm.kind === 'touch-target') {
        label = `${f.id} ${Math.round(f.subjectRect.width)}x${Math.round(f.subjectRect.height)}<${sm.expectedPx ?? 44}${smUnit}`;
      } else if (sm.kind === 'safe-area') {
        label = `${f.id} safe-area ${sm.direction ?? ''} (${sign}${smUnit})`;
      } else if (f.rule === 'popover-viewport-overflow') {
        label = `${f.id} popover-overflow ${sm.direction ?? ''} (+${f.deltaPx}${smUnit})`;
      } else if (f.rule === 'popover-anchor-gap') {
        label =
          sm.kind === 'overlap'
            ? `${f.id} popover-overlap (${f.deltaPx}${smUnit})`
            : `${f.id} popover-gap:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 1}${smUnit}`;
      } else if (f.rule === 'block-gap-collapsed') {
        label = `${f.id} block-gap:${sm.measuredPx ?? 0}${smUnit}`;
      } else if (f.rule === 'heading-proximity-violation') {
        label = `${f.id} heading-gap:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 0}${smUnit}`;
      } else if (f.rule === 'control-unexpected-wrap') {
        label = `${f.id} wrap:${sm.measuredPx ?? 2}L`;
      } else if (f.rule === 'container-center-drift') {
        label = `${f.id} center (${sign}${smUnit})`;
      } else if (f.rule === 'grid-column-width-drift') {
        label = `${f.id} W:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 0}${smUnit}`;
      } else if (f.rule === 'responsive-stretch-overflow') {
        label = `${f.id} stretch:${sm.measuredPx ?? 0}${smUnit}`;
      } else if (f.rule === 'image-aspect-distortion') {
        label = sm.measuredPx === 0 ? `${f.id} img-broken` : `${f.id} img:${sm.measuredPx}x`;
      } else if (f.rule === 'focus-ring-clipped') {
        label = `${f.id} focus-clip:${sm.direction ?? ''}`;
      } else if (f.rule === 'surface-boundary-invisible') {
        label = `${f.id} low-surface-contrast`;
      } else if (f.rule === 'horizontal-page-overflow') {
        label = `${f.id} page-overflow (+${f.deltaPx}${smUnit})`;
      } else if (f.rule === 'viewport-edge-flush') {
        label = `${f.id} edge-flush:${sm.measuredPx ?? 0}${smUnit}`;
      } else if (sm.kind === 'overlap') {
        label = `${f.id} overlap (${sign}${smUnit})`;
      } else if (sm.kind === 'overflow') {
        label = `${f.id} overflow ${sm.direction ?? ''} (+${f.deltaPx}${smUnit})`;
      } else if (typeof sm.measuredPx === 'number' && typeof sm.expectedPx === 'number') {
        label = `${f.id} ${sm.kind}:${sm.measuredPx} vs ${sm.expectedPx}${smUnit}`;
      } else {
        label = `${f.id} ${f.rule} (${sign}${smUnit})`;
      }
    } else if (f.rule === 'popover-anchor-misalign') {
      label = `${f.id} popover-align (${sign}${unit})`;
    } else if (f.axis === 'size') {
      label = `${f.id} H:${Math.round(f.anchorRect.height)}${unit} vs ${Math.round(f.subjectRect.height)}${unit} (${sign}${unit})`;
    } else {
      label = `${f.id} ${f.rule} (${sign}${unit})`;
    }
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const textW = ctx.measureText(label).width;
    const padX = 6;
    const badgeW = textW + padX * 2;
    const badgeH = 18;
    const refBox = f.opticalMetrics ? f.opticalMetrics.pillRect : f.subjectRect;
    const bx = Math.max(clipLeft + 6, Math.min(clipRight - badgeW - 6, refBox.left));
    // Stagger stacked badges cleanly when multiple findings share one crop
    const rawBy = refBox.top - badgeH - 4 - i * (badgeH + 3);
    const by = Math.max(clipTop + 6, Math.min(clipBottom - badgeH - 6, rawBy));

    ctx.fillStyle = strokeColor;
    ctx.fillRect(bx, by, badgeW, badgeH);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, bx + padX, by + 13);
    ctx.restore();
  }

  // 3. Bottom-right compact telemetry HUD (full-page overview only)
  if (showHud) {
    ctx.save();
    const layerTag = dto.layer ? ` | Layer:${dto.layer.kind} (${dto.layer.label.slice(0, 20)})` : '';
    const conf = dto.metrics.extractionConfidence;
    const scoreLabel =
      conf === 'unscorable'
        ? `Unscorable (${dto.metrics.totalAtoms ?? 0} atoms)`
        : conf === 'low-coverage'
          ? `Low coverage (${dto.metrics.totalAtoms ?? 0} atoms) | Score ${dto.metrics.gridScore}/100`
          : `Score ${dto.metrics.gridScore}/100`;
    const hud = `UI Caliper${layerTag} | ${scoreLabel} | X:${dto.metrics.strongXRails} Y:${dto.metrics.strongYRails} | Findings:${dto.metrics.findingCount}`;
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const hudW = ctx.measureText(hud).width + 16;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(vw - hudW - 12, vh - 30, hudW, 22);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(hud, vw - hudW - 4, vh - 15);
    ctx.restore();
  }

  document.body.appendChild(canvas);
}

export function clearRailCanvasOverlayInBrowser(_args: Record<string, never> = {}): void {
  const existing = document.querySelector('[data-spatial-redline-layer="true"]');
  if (existing) existing.remove();
}
