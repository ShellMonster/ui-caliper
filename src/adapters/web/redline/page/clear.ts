export function clearRailCanvasOverlayInBrowser(_args: Record<string, never> = {}): void {
  const existing = document.querySelector('[data-spatial-redline-layer="true"]');
  if (existing) {
    try {
      (existing as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if not promoted to top layer.
    }
    existing.remove();
  }
  const styleEl = document.querySelector('[data-spatial-redline-style="true"]');
  if (styleEl) styleEl.remove();
}
