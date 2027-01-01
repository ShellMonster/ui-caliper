import { GUIDELINE_PROFILES } from '../../core/guideline-catalog.js';
import {
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
} from '../request-schema.js';
import { McpInvalidParamsError } from './protocol.js';

const nonNegative = { type: 'number', minimum: 0 };
const standardProperties = {
  guidelines: {
    type: 'string',
    enum: GUIDELINE_PROFILES,
    description: 'Optional platform references (off by default). Never scored.',
  },
  layoutSpec: {
    type: 'object',
    required: ['version'],
    anyOf: [
      { required: ['rules'], properties: { rules: { type: 'array', minItems: 1 } } },
      { required: ['designTokens'], properties: { designTokens: { type: 'array', minItems: 1 } } },
      { required: ['conventions'], properties: { conventions: { type: 'object', minProperties: 1 } } },
    ],
    properties: {
      version: { enum: [2] },
      rules: {
        type: 'array',
        maxItems: 256,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'platform', 'scope', 'reference', 'pageMargin'],
          properties: {
            id: { type: 'string', minLength: 1 },
            platform: { enum: ['web', 'android', 'ios', 'macos'] },
            scope: {
              oneOf: [
                { type: 'string', description: 'main or exact testId, regionId or selector' },
                ...['testId', 'regionId', 'selector'].map((key) => ({
                  type: 'object',
                  additionalProperties: false,
                  required: [key],
                  properties: { [key]: { type: 'string' } },
                })),
              ],
            },
            reference: { enum: ['viewport', 'contentPane', 'safeContentPane'] },
            direction: { enum: ['ltr', 'rtl'] },
            excludeRoles: { type: 'array', maxItems: 64, items: { type: 'string' } },
            width: {
              type: 'object',
              additionalProperties: false,
              properties: { min: nonNegative, maxExclusive: nonNegative },
            },
            pageMargin: {
              type: 'object',
              additionalProperties: false,
              required: ['unit'],
              description: 'Specify exact or one or more min/max bounds, in platform units.',
              properties: {
                unit: { enum: ['px', 'dp', 'pt'] },
                exact: nonNegative,
                tolerance: nonNegative,
                startMin: nonNegative,
                startMax: nonNegative,
                endMin: nonNegative,
                endMax: nonNegative,
              },
            },
          },
        },
      },
      designTokens: {
        type: 'array',
        maxItems: 256,
        description: 'LayoutSpec (version: 2) discrete design-token scales and brand colors.',
      },
      conventions: {
        type: 'object',
        description: 'LayoutSpec (version: 2) single-view drawerActions/modalActions/formLabels conventions.',
      },
    },
  },
};

const paginationProperties = {
  maxFindings: {
    type: 'integer',
    minimum: 1,
    maximum: 10000,
    description: 'Maximum findings across views. Set outDir to retain the full report.',
  },
  findingOffset: {
    type: 'integer',
    minimum: 0,
    description: 'Skip this many findings on a fresh scan. Dynamic pages may change between scans.',
  },
};

export const MCP_TOOLS = [
  {
    name: 'layout_probe_scan',
    description:
      'Scan one or more web URLs with UI Caliper (46 rules: 42 core + 4 opt-in extended across global 2D pixel-rails, spacing/padding/collision/overflow, DOM integrity, pixel-ink optical centering/contrast, and multi-layer popover checks), capturing zoomed redline crops + HTML/JSON reports.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
        readySelector: { type: 'string', description: 'Wait for this visible selector instead of network idle.' },
        waitForFonts: { type: 'boolean', description: 'Wait up to 1500ms for document fonts.' },
        allowHttpErrorStatus: { type: 'boolean', description: 'Measure HTTP error pages intentionally.' },
        allowServiceWorkers: {
          type: 'boolean',
          description: 'Allow Service Workers in browser contexts (e.g. MSW local mock apps). Default: false (blocked).',
        },
        mobileEmulation: {
          type: 'boolean',
          description: 'Enable touch, mobile layout and mobile UA on phone presets (Web px).',
        },
        sharedSession: { type: 'boolean', description: 'Serially reuse a page within a browser profile.' },
        concurrency: { type: 'integer', minimum: 1, maximum: 4 },
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: 'HTTP(S) URLs to scan (e.g. ["http://127.0.0.1:5173/#/settings"]).',
        },
        viewports: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Viewport presets (13inch, 14inch, 27inch-1080p, 27inch-2k, iphone-15, pixel-8) or WxH (e.g. "1280x800"). Default: ["13inch", "27inch-1080p"].',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and cropped redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around every finding (default true).',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical text/icon/field alignment inside pills, buttons & input fields (default true).',
        },
        extendedChecks: {
          type: 'boolean',
          description:
            'Enable opt-in extended Web checks (sibling-text-occluded, empty-chart-canvas, token-mid-break, sticky-column-mid-clip, glued double-V buttons, borderless action-link contrast; default false).',
        },
        coverageMode: {
          type: 'string',
          enum: ['standard', 'enhanced'],
          description: 'Coverage runtime mode ("standard" default, or "enhanced").',
        },
        folds: {
          type: 'integer',
          minimum: 1,
          maximum: 8,
          description: 'Viewport folds to traverse (1..8, default 1; mutually exclusive with fullPage).',
        },
        fullPage: {
          type: 'boolean',
          description: 'Multi-fold preset equivalent to folds: 5 (mutually exclusive with folds).',
        },
        colorScheme: {
          type: 'string',
          enum: ['light', 'dark', 'both'],
          description: 'Isolated color scheme context(s): "light", "dark", or "both".',
        },
        maxObservations: {
          type: 'integer',
          minimum: 1,
          maximum: 32,
          description: 'Maximum observations per target (1..32, default 32).',
        },
        budgetMs: {
          type: 'number',
          minimum: 1000,
          maximum: 120000,
          description: 'Per-target deadline budget in ms (1000..120000, default 25000).',
        },
        opticalV2: {
          type: 'boolean',
          description:
            'Enable Optical v2 enrichment (APCA Lc experimental ref + Halo P15 + 2D icon centroid; never replaces WCAG).',
        },
        focusProbe: {
          type: 'boolean',
          description: 'Run read-only CDP :focus-visible probe on owned Chromium (<= 12 candidates).',
        },
        responsiveSweep: {
          type: 'boolean',
          description:
            'Run single-page responsive sweep (1440..320 + @media +/-1 up to 12 widths; mutually exclusive with folds>1 or exploreLayers).',
        },
        themeSwitchProbe: {
          type: 'boolean',
          description:
            'Run same-page live light-to-dark theme-switch regression probe (A -> B -> A\' with restoration verification; mutually exclusive with cdpUrl).',
        },
        rootCause: {
          type: 'boolean',
          description: 'Attach deterministic CSS root-cause hints (9 patterns, autoFix: false).',
        },
        advisories: {
          type: 'string',
          enum: ['off', 'craft', 'ai-slop', 'all', 'ai-slop,craft', 'craft,ai-slop'],
          description:
            'Optional L3 design advisories ("off" default, "craft", "ai-slop", "all", or "ai-slop,craft"). Written to full reports when outDir is set; never enters legacy T0 findings, gridScore, or exit gates.',
        },
        surface: {
          type: 'string',
          enum: ['auto', 'app-workspace', 'marketing-landing'],
          description: 'Optional surface profile hint ("auto" default, "app-workspace", or "marketing-landing").',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in px (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        exploreLayers: {
          type: 'boolean',
          description:
            'Safely expand visible dropdowns, menus, and inactive tab panels as isolated layers with cross-layer anchor checks (default false).',
        },
        maxLayersPerPage: {
          type: 'number',
          description: 'Maximum explored layers per page (integer 1..20, default 6).',
        },
        waitAfterLoadMs: {
          type: 'number',
          description: `Extra settle delay in ms after readiness (default ${DEFAULT_WEB_WAIT_AFTER_LOAD_MS}).`,
        },
        timeoutMs: {
          type: 'number',
          description: `Per-page timeout in ms (1000..120000, default ${DEFAULT_WEB_NAV_TIMEOUT_MS}).`,
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      required: ['urls'],
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_mobile_scan',
    description:
      'Scan a native iOS or Android screen (live device/simulator OR exported tree XML/JSON + screenshot PNG) with the shared 2D pixel-rail engine, spacing/padding/collision/mobile-spec rules, and pixel-verified optical text/icon/field analyzer.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
        platform: {
          type: 'string',
          enum: ['ios', 'android'],
          description: 'Target native platform ("ios" or "android").',
        },
        serial: {
          type: 'string',
          description: 'Optional Android ADB device serial for live capture.',
        },
        udid: {
          type: 'string',
          description: 'Optional iOS simulator UDID or "booted" for live capture.',
        },
        iosDriver: {
          type: 'string',
          enum: ['auto', 'wda', 'idb'],
          description: 'Preferred iOS accessibility tree driver (default "auto").',
        },
        wdaUrl: {
          type: 'string',
          description: 'WebDriverAgent base URL for iOS live capture (default "http://127.0.0.1:8100").',
        },
        treePath: {
          type: 'string',
          description: 'Offline mode: absolute path to UIAutomator XML (Android) or WDA/idb JSON/XML (iOS).',
        },
        screenshotPath: {
          type: 'string',
          description: 'Offline mode: absolute path to matching device screenshot PNG.',
        },
        density: {
          type: 'number',
          description: 'Optional Android density multiplier (dp divisor) or iOS scaleFactor.',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional operation timeout in ms (1000..120000, default 15000).',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around every finding when a screenshot is available (default true).',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical text/icon/field alignment inside pills, buttons & input fields (default true).',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in pt/dp (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        minTouchTarget: {
          type: 'number',
          description: 'Optional minimum touch-target size override in pt/dp (16..96). Default: iOS 44pt, Android 48dp.',
        },
        safeAreaTop: {
          type: 'number',
          description: 'Optional top safe-area inset override in pt/dp (0..200).',
        },
        safeAreaBottom: {
          type: 'number',
          description: 'Optional bottom safe-area inset override in pt/dp (0..200).',
        },
        advisories: {
          type: 'string',
          enum: ['off', 'craft'],
          description:
            'Optional L3 craft design advisories ("off" default or "craft"). Written to full reports when outDir is set; never enters legacy T0 findings, gridScore, or exit gates.',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      required: ['platform'],
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_macos_scan',
    description:
      'Scan a native macOS window in offline mode (explicit Protocol 1.0.0 capture JSON + optional explicit PNG, works on Linux without Swift) or live macOS mode (explicit single-window target via pid/bundleId/windowId, geometry-only by default unless includeScreenshot is true). Uses logical pt units without mobile touch/safe-area rules.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
        captureJsonPath: {
          type: 'string',
          description:
            'Offline mode: path to a Protocol 1.0.0 capture JSON file (works on any OS without Swift).',
        },
        screenshotPath: {
          type: 'string',
          description:
            'Offline mode: optional explicit PNG path matching captureJsonPath (JSON screenshot.filePath is never auto-read).',
        },
        pid: {
          type: 'number',
          description: 'Live macOS mode: explicit target process ID.',
        },
        bundleId: {
          type: 'string',
          description: 'Live macOS mode: explicit target bundle identifier (e.g. "com.apple.TextEdit").',
        },
        windowId: {
          type: 'number',
          description: 'Live macOS mode: explicit target CGWindowID.',
        },
        windowTitle: {
          type: 'string',
          description: 'Live macOS mode: optional window title filter to disambiguate a single window.',
        },
        includeScreenshot: {
          type: 'boolean',
          description:
            'Live macOS mode: explicitly opt in to ScreenCaptureKit window screenshot (default false, geometry-only).',
        },
        geometryRectMode: {
          type: 'string',
          enum: ['clipped', 'unclipped'],
          description: 'Window-local atom geometry mode: "clipped" (default) or "unclipped".',
        },
        maxDepth: {
          type: 'number',
          description: 'Live macOS mode: bounded AX tree depth (integer 1..64).',
        },
        maxNodes: {
          type: 'number',
          description: 'Live macOS mode: bounded AX node cap (integer 1..10000).',
        },
        redactInputValues: {
          type: 'boolean',
          description:
            'Redact non-secure editable input values in atoms (default true; AXSecureTextField is always redacted).',
        },
        timeoutMs: {
          type: 'number',
          description: 'Live macOS mode: capture helper timeout in ms (integer 100..60000, default 10000).',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and optional redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around findings when a screenshot is available (default true).',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical alignment inside pills/buttons/inputs when a screenshot is available (default true).',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in pt (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        advisories: {
          type: 'string',
          enum: ['off', 'craft'],
          description:
            'Optional L3 craft design advisories ("off" default or "craft"). Written to full reports when outDir is set; never enters legacy T0 findings, gridScore, or exit gates.',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_doctor',
    description:
      'Check Node.js, Playwright Chromium, native iOS/Android, and macOS capture toolchain availability.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
] as const;

export const MCP_ALLOWED_KEYS_BY_TOOL = new Map<string, ReadonlySet<string>>(
  MCP_TOOLS.map((tool) => [tool.name, new Set(Object.keys(tool.inputSchema.properties))]),
);

export function assertAllowedMcpKeys(toolName: string, args: Record<string, unknown>): void {
  const allowed = MCP_ALLOWED_KEYS_BY_TOOL.get(toolName);
  if (!allowed) return;
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      throw new McpInvalidParamsError(
        `Unsupported or disallowed parameter "${key}" for ${toolName}`,
      );
    }
  }
}
