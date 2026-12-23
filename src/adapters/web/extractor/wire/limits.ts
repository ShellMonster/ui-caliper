export const DEFAULT_MAX_ATOMS = 1200;
export const HARD_MAX_ATOMS = 5000;

export const DEFAULT_MAX_DOM_NODES = 15000;
export const MIN_DOM_NODES = 100;
export const HARD_MAX_DOM_NODES = 100000;

export const DEFAULT_MAX_ROWS_PER_TABLE = 20;
export const HARD_MAX_ROWS_PER_TABLE = 200;

export const MAX_SUPPLEMENTAL_NODES = 512;
export const MAX_SIGNAL_NODES = 100512;
export const MAX_TEXT_NODES_SCANNED = 180;
export const MAX_CLIP_SCANNED = 120;
export const MAX_PROBED_OPTICAL_ATOMS = 120;
export const MAX_OPTICAL_OCCLUSIONS_WEB = 64;

export const MAX_TARGET_ATTEMPTS = 2048;
export const MAX_TARGET_PROBES = 2560;

export const MAX_SEPARATOR_RECTS = 64;
export const MAX_TABLE_DRIFTS = 72;
export const MAX_DISTORTED_IMAGES = 40;
export const MAX_CONTAINER_OVERFLOWS = 40;
export const MAX_OCCLUDED_CONTROLS = 12;
export const MAX_FLOATING_BADGE_RECTS = 24;
export const MAX_TEXT_LINE_RECTS = 12;

export const STOP_REASONS = [
  'complete',
  'max-atoms',
  'max-dom-nodes',
  'max-visibility-nodes',
] as const;
