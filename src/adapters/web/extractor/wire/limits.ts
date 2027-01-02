// Single Source of Truth for all Browser <-> Node wire protocol limits.
// Browser-linker safe: pure constants only, zero runtime or Node imports.

// --- Core DOM Extraction Limits ---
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
export const MAX_VISIBILITY_CULL_RAYS = 640;
export const MAX_CULL_DISCOVERY_RAYS = 360;
export const MAX_CULL_ANCESTOR_DEPTH = 128;
export const MAX_FLUSH_COINCIDENT_PEERS = 16;
export const MAX_SEGMENTED_CHILDREN = 24;

export const MAX_SEPARATOR_RECTS = 64;
export const MAX_TABLE_DRIFTS = 72;
export const MAX_DISTORTED_IMAGES = 40;
export const MAX_HEALTHY_IMAGES = 40;
export const MAX_CONTAINER_OVERFLOWS = 40;
export const MAX_OCCLUDED_CONTROLS = 12;
export const MAX_TRANSIENT_BANNERS = 16;
export const MAX_TRANSIENT_CHROME_OCCLUSIONS = 16;
export const MAX_FLOATING_BADGE_RECTS = 24;
export const MAX_TEXT_LINE_RECTS = 12;

// --- Typography Sidecar Limits ---
export const MAX_TYPOGRAPHY_SAMPLES = 512;
export const MAX_TYPOGRAPHY_LABEL_LEN = 128;
export const MAX_TYPOGRAPHY_SELECTOR_LEN = 512;
export const MAX_TYPOGRAPHY_LINE_RECTS = 12;
export const MAX_TYPOGRAPHY_FONT_SIZE = 512;
export const MAX_TYPOGRAPHY_LINE_HEIGHT = 1024;
export const MAX_TYPOGRAPHY_LINE_COUNT = 2000;
export const MAX_TYPOGRAPHY_CONTAINER_WIDTH = 16_384;

export const STOP_REASONS = [
  'complete',
  'max-atoms',
  'max-dom-nodes',
  'max-visibility-nodes',
] as const;

// --- Unified Wire Byte Budget & ID Limits ---
export const MAX_WIRE_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_WIRE_EXTRA_BYTES = 2 * 1024 * 1024;
export const MAX_COVERAGE_JSON_BYTES = MAX_WIRE_EXTRA_BYTES;
export const MAX_DYNAMIC_WIRE_BYTES = MAX_WIRE_EXTRA_BYTES;
export const MAX_STANDARDS_WIRE_BYTES = MAX_WIRE_EXTRA_BYTES;

export const MAX_WIRE_ID_LEN = 512;
export const MAX_DIRECT_CHILD_SCAN = 256;

// --- v2 Coverage Wire Limits ---
export const MAX_COVERAGE_DOM_NODES = 4000;
export const MAX_SCOPES = 64;
export const MAX_SCOPE_DEPTH = 8;
export const MAX_WITNESSES_TOTAL = 280;
export const MAX_COVER_WITNESSES = 64;
export const MAX_COVER_RAYS = 1536;
export const MAX_ACTION_WITNESSES = 160;
export const MAX_PLOT_WITNESSES = 8;
export const MAX_BREAK_WITNESSES = 128;
export const MAX_TOKEN_RANGE_PROBES = 512;
export const MAX_PIN_WITNESSES = 32;
export const MAX_BUTTON_CORNERS = 128;
export const MAX_RECALL_FACTS = 128;
export const MAX_FRAME_SKIPS = 32;
export const MAX_VISIBLE_FRAMES = 4;
export const MAX_WIRE_STRING_LEN = 2048;
export const MAX_WIRE_LABEL_LEN = 128;
export const MAX_WIRE_BREAK_LEN = 128;
export const MAX_COVER_LINES = 12;
export const MAX_COVER_RAYS_PER_WITNESS = 16;
export const MAX_ACTION_LINES = 8;
export const MAX_BREAK_LINES = 8;
export const MAX_PLOT_EXCLUDE_BOXES = 32;

// --- v2 Standards (Workspace & Style Telemetry) Wire Limits ---
export const WORKSPACE_MAX_NODES = 3_000;
export const STANDARDS_MAX_LIST = 64;
export const STANDARDS_MAX_ATOM_IDS = 32;
export const STANDARDS_MAX_ACTION_BAR_BUTTONS = 16;
export const STANDARDS_MAX_RADIUS_SAMPLES = 256;
export const STANDARDS_MAX_COLOR_SAMPLES = 256;
export const STANDARDS_MAX_NESTED_CHAINS = 32;
export const STANDARDS_MAX_FORM_PAIRS = 256;
export const STANDARDS_MAX_STRING_LEN = 512;
export const STANDARDS_MAX_FONT_SIZE_PX = 4096;

// --- v2 Dynamic Collector Wire Limits ---
export const MAX_STYLE_TARGETS = 128;
export const MAX_STYLE_ANCESTORS = 5;
export const MAX_STYLE_NODES = MAX_STYLE_TARGETS * (MAX_STYLE_ANCESTORS + 1);
export const MAX_STYLE_SELECTOR_LEN = 512;
export const MAX_LANDMARKS = 32;
export const MAX_LANDMARK_ROLE_LEN = 64;
export const MAX_LANDMARK_TAG_LEN = 64;
export const MAX_MEDIA_BREAKPOINTS = 64;
export const MAX_MEDIA_SHEETS = 32;
export const MAX_MEDIA_RULES = 2000;
export const MAX_MEDIA_RULE_DEPTH = 4;
export const MIN_MEDIA_CRITICAL_WIDTH = 200;
export const MAX_MEDIA_CRITICAL_WIDTH = 7680;

/**
 * Pure JSON-serialized UTF-8 byte length estimator for strings.
 * Browser-linker safe and shared between browser wire-budgeting (`page/wire-budget.ts`)
 * and Node wire decoders (`wire/record.ts`) with zero allocations.
 */
export function measureJsonStringUtf8Bytes(str: string, maxRemaining?: number): number {
  const len = str.length;
  if (maxRemaining !== undefined && len + 2 > maxRemaining) {
    return maxRemaining + 1;
  }
  let bytes = 2; // surrounding quotes
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) {
      if (
        c === 0x22 ||
        c === 0x5c ||
        c === 0x08 ||
        c === 0x09 ||
        c === 0x0a ||
        c === 0x0c ||
        c === 0x0d
      ) {
        bytes += 2;
      } else if (c < 0x20) {
        bytes += 6;
      } else {
        bytes += 1;
      }
    } else if (c < 0x800) {
      bytes += 2;
    } else if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 < len) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
        } else {
          bytes += 6;
        }
      } else {
        bytes += 6;
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      bytes += 6;
    } else {
      bytes += 3;
    }
    if (maxRemaining !== undefined && bytes > maxRemaining) {
      return bytes;
    }
  }
  return bytes;
}
