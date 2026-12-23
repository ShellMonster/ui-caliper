import type { CropRect } from '../../../core/types/bounds.js';
import type { OverlayDto } from '../../../core/types/l0/overlay.js';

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
