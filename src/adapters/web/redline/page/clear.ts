export function clearRailCanvasOverlayInBrowser(_args: Record<string, never> = {}): void {
  const existing = document.querySelector('[data-spatial-redline-layer="true"]');
  if (existing) existing.remove();
}
