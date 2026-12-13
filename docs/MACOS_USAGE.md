# macOS Native Window Scanning (`scanMacOSWindow` / `caliper macos` / MCP)

UI Caliper scans native macOS windows through the Protocol `1.0.0` adapter (`src/adapters/macos/`) and the shared platform-agnostic analysis pipeline (`src/core/` + `src/runtime/node-pipeline.ts`).

- **Units & rules**: All measurements stay in logical `pt` with `platform: 'macos'`. Mobile-only rules (`touch-target-too-small`, `safe-area-violation`) are disabled (`mobileRulesApplicable: false`, `safeArea.applicable: false`).
- **Reports & redlines**: Reuses the shared bilingual (`zh` / `en`) `report.json` and `report.html` writer plus optional offscreen redline PNGs and zoomed finding crops when a validated screenshot is supplied.
- **Evidence preserved**: Retains window metadata, `pt` coordinates, Retina `scaleFactor`, permission status, degraded/geometry-only state, truncation counters (`max_nodes`, `max_depth`, `timeout`), clipped-node evidence, privacy redaction counts, and warnings.

## Operating Modes

### 1. Offline Mode (Works on Linux / macOS / Windows without Swift)

Supply a Protocol `1.0.0` capture JSON file explicitly, with an optional explicit PNG file:

- `screenshot.filePath` embedded inside the JSON is **metadata only** and is never read from disk automatically.
- No Swift toolchain or `ui-caliper-macos-capture` binary is invoked in offline mode.

### 2. Live macOS Mode (Explicit Single Window, Geometry-Only by Default)

Live mode targets **one explicit window** via `--pid`, `--bundle-id`, or `--window-id` (with optional `--window-title` disambiguation):

- **Geometry-only by default**: Live scans pass `--geometry-only` to `ui-caliper-macos-capture` unless you explicitly opt in to screenshots (`--include-screenshot` / `includeScreenshot: true`).
- **No auto-authorization**: UI Caliper never prompts for or mutates Accessibility or Screen Recording permissions.
- **No app enumeration**: UI Caliper never lists or enumerates personal applications or windows.
- **Graceful permission handling**:
  - Accessibility granted + Screen Recording denied -> returns a **degraded** geometry-only result (`degraded: true`, `macos.status === 'degraded'`, `deviceInfo.screenshotError` populated).
  - Accessibility denied -> fails with structured `ax_permission_denied` error, permission snapshot, and manual System Settings guidance.

## SDK Usage

```ts
import { scanMacOSWindow } from 'ui-caliper';

// Offline mode (works on Linux without Swift)
const offline = await scanMacOSWindow({
  captureJsonPath: './capture.json',
  screenshotPath: './window-2x.png', // optional explicit PNG
  outDir: './reports/macos-offline',
  lang: 'en',
});

// Live macOS mode (geometry-only by default)
const liveGeometryOnly = await scanMacOSWindow({
  bundleId: 'com.example.App',
  windowTitle: 'Settings',
  outDir: './reports/macos-live',
});

// Live macOS mode with explicit screenshot opt-in
const liveWithOptical = await scanMacOSWindow({
  windowId: 4096,
  includeScreenshot: true,
  outDir: './reports/macos-live-optical',
});
```

## CLI Usage

```bash
# Offline JSON only (geometry-only, runs on Linux)
caliper macos --capture ./capture.json --out ./reports/macos --lang en

# Offline JSON + explicit PNG (enables optical checks and redline crops)
caliper macos --capture ./capture.json --screenshot ./window.png --out ./reports/macos --json

# Live macOS single window (geometry-only default)
caliper macos --bundle-id com.example.App --window-title "Settings" --out ./reports/macos

# Live macOS single window with explicit screenshot opt-in (or explicit opt-out via --include-screenshot=false / --no-include-screenshot)
caliper macos --pid 12345 --window-id 4096 --include-screenshot --out ./reports/macos

# Check Node / Chromium / Mobile / macOS capture toolchain & read-only permissions
caliper doctor --json
```

Mobile-only flags (`--platform`, `--min-touch-target`, `--safe-area-top`, `--safe-area-bottom`, `--density`, `--tree`, etc.), unexpected positional arguments, malformed `--include-screenshot` values, and conflicting screenshot flags are rejected by `caliper macos`. If writing report files fails (for example, `--out` points to an existing regular file with `EEXIST`), `caliper macos` preserves partial analysis output, reports the write errors explicitly in text/JSON output, and exits non-zero.

## MCP Usage (`caliper mcp`)

Exposed tools:

- `layout_probe_macos_scan`
- `layout_probe_doctor` (includes `macos` toolchain & read-only permission diagnostics)

Example JSON-RPC `tools/call` for offline mode:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "layout_probe_macos_scan",
    "arguments": {
      "captureJsonPath": "/abs/path/capture.json",
      "screenshotPath": "/abs/path/window.png",
      "outDir": "/abs/path/out",
      "lang": "en"
    }
  }
}
```

### MCP Security Boundaries

- `layout_probe_macos_scan` uses a strict parameter allowlist (`additionalProperties: false`).
- Executable overrides (`binaryPath`, `helperPath`, `executablePath`) and internal execution hooks (`_execFile`) are **rejected** with JSON-RPC `-32602`.
- Mobile-only parameters (`minTouchTarget`, `safeAreaTop`, `safeAreaBottom`, `density`) and mixed offline+live parameters are rejected with `-32602`.
- Live calls default to `includeScreenshot: false` (geometry-only).
- If `outDir` report persistence fails (e.g. `EEXIST` on an existing regular file), `layout_probe_macos_scan` returns `isError: true` with `ok: false`, `error.code: "report_write_failed"`, and `reportWriteErrors` while preserving partial scan results.

## Stacked Dependencies & Known Limitations

- Depends on **#23** (Swift `ui-caliper-macos-capture` helper, Protocol `1.0.0`), **#25** (core `PlatformKind` `'macos'` + `CaptureEvidence` + runtime coverage), and **#28** (`src/adapters/macos/` bounded parser, mapper, and helper client).
- HTML report platform badge rendering for `'macos'` is tracked in a separate report-layer PR; `report.json`, CLI `--json`, SDK, and MCP already preserve `platform: 'macos'` and `unit: 'pt'`.
- Live capture is single-window only and requires the compiled `ui-caliper-macos-capture` binary on `PATH` on macOS.
