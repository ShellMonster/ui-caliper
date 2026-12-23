#!/usr/bin/env node
import { validateGuidelineProfile, validateLayoutSpec } from '../core/guidelines.js';
import type { GuidelineProfile } from '../core/types/l1/guideline.js';
import type { LayoutSpec } from '../core/types/l2/spec.js';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { open, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ProtectedInput } from '../runtime/node-pipeline.js';
import type { ScanView } from '../core/types/scan.js';
import { describeFinding, toReportFinding } from '../report/finding-evidence.js';
import {
  formatConfidenceScoreLabel,
  safeUnitLabel,
  summarizeViewCoverage,
} from '../report/coverage-summary.js';
import { MacOSCaptureAdapterError } from '../adapters/macos/index.js';
import {
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
  summarizeMacOSCaptureError,
  type MacOSScanOutcome,
} from '../adapters/macos/scan.js';
import {
  buildCliSummaryJson, scanStatus,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
} from './coverage-output.js';
import { scanMobileTarget } from '../adapters/mobile.js';
import { scanUrls } from '../adapters/web/browser.js';
import { runDevAndScan } from '../adapters/web/dev-runner.js';
import { runDoctor, startStdioMcpServer } from './mcp.js';
import { VIEWPORT_PRESETS } from '../core/geometry.js';
import type { ReportLang } from '../core/types/base.js';
import {
  buildAnalyzerOptionsFromInput,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseBoundedNumber,
  parseCliNumber,
  parseConfigFile,
  parseMobileDensity,
  parseScanRequest,
  type ConfigFile,
} from './request-schema.js';

export async function loadOptionalConfig(cwd: string): Promise<ConfigFile> {
  const cfgPath = resolve(cwd, 'caliper.config.json');
  if (!existsSync(cfgPath)) return {};
  const raw = await readFile(cfgPath, 'utf8');
  return parseConfigFile(JSON.parse(raw) as unknown);
}

function openFileInBrowser(targetPath: string): void {
  if (process.platform === 'darwin') {
    spawn('open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', targetPath], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
  }
}

function readPackageVersion(): string {
  try {
    const pkgPath = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' && pkg.version.trim().length > 0 ? pkg.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`caliper (ui-caliper) - 跨端全局像素导轨几何布局 & 像素墨迹光学测量 CLI (Web / iOS / Android / macOS)

Usage:
  caliper scan <url1> [url2...] [options]     扫描已运行网页或本地服务
  caliper dev "<cmd>" --port <port> [options] 自动拉起开发服 -> 扫描 -> 自动关闭
  caliper mobile --platform <ios|android> ... 扫描原生 iOS / Android 设备、模拟器或离线 dump
  caliper macos (--capture <json> | --pid <n> | --bundle-id <id> | --window-id <n>) [options]
                                              扫描原生 macOS 单窗口（离线 JSON+可选PNG 或在线纯几何/显式截图）
  caliper doctor [--json]                     检测 Node / Playwright / iOS / Android / macOS 环境
  caliper init [--force]                      在当前项目生成 caliper.config.json
  caliper mcp                                 以标准 stdio MCP Server 模式启动（供 AI Agent 调用）

Common Options:
  --viewports <list>     预设 (${Object.keys(VIEWPORT_PRESETS).join(',')}) 或 WxH（默认: 13inch,27inch-1080p）
  --out <dir>            报告与红线截图输出目录（默认: ./reports/latest）
  --screenshots <mode>   always | on-finding | never（默认: on-finding）
  --no-crops             关闭问题区域局部高清红线裁剪（默认开启）
  --no-pill-optical      关闭胶囊/按钮/输入框内文字像素墨迹光学检测（默认开启）
  --guidelines <off|auto|material3|ios-hig|web-wcag|macos-hig>  平台参考（默认 off，不计分）
  --layout-spec <path>   项目布局规格 JSON（version 1）
  --grid-step <n>        开启严格间距网格节奏校验（如 4 或 8，范围 2..32，默认关闭）
  --max-crops <n>        每页最多截取的局部红线特写数 1..50（默认: 12）
  --explore-layers       自动安全展开可见下拉选择器、菜单与未激活 Tab 面板做多图层隔离巡检（默认关闭）
  --max-layers <n>       每页最多巡检的浮层/图层数量 1..20（默认: 6）
  --ready-selector <css> 等待可见元素，跳过 networkidle
  --wait-for-fonts       等待字体就绪（上限 1500ms）
  --allow-http-error-status  允许测量 HTTP 错误页
  --shared-session       串行复用同一浏览器会话
  --mobile-emulation     手机预设启用触摸、移动布局和移动 UA（Web px）
  --concurrency <n>      独立页面并发上限 1..4（默认 1）
  --wait <ms>            页面就绪后额外等待毫秒 0..60000（默认: 300）
  --timeout <ms>         单页总预算 / 移动端采集超时毫秒 1000..120000（Web 默认: 25000，dev 默认: 30000）
  --lang <zh|en>         报告与诊断文案语言：zh | en（默认: zh）
  --json                 以结构化 JSON 输出扫描汇总（适合 CI / AI Agent）
  --open                 扫描完成后自动用浏览器打开 report.html
  --fail-on-finding      检测到任何布局问题或扫描异常时退出码为 1
  -V, --version          输出当前版本号并退出
  -h, --help             显示帮助信息

Dev Subcommand Options:
  --port <port>          开发服监听端口（必填，1024..65535）
  --routes <list>        逗号分隔的路由列表，如 /,/settings 或 #/dashboard,#/settings
  --cwd <dir>            启动开发服的工作目录（默认当前目录）
  --timeout <ms>         等待服务就绪超时毫秒（默认: 30000）

Mobile Subcommand Options:
  --platform <p>         目标平台：ios | android（必填）
  --serial <id>          Android ADB 设备序列号（可选）
  --udid <id>            iOS Simulator UDID 或 booted（默认: booted）
  --ios-driver <d>       iOS 控件树驱动：auto | wda | idb（默认: auto）
  --wda-url <url>        WebDriverAgent 地址（默认: http://127.0.0.1:8100）
  --tree <file>          离线模式：已导出的 UIAutomator XML 或 WDA/idb JSON/XML 文件
  --screenshot <png>     离线模式：与 --tree 配套的原始设备截图 PNG
  --density <n>          Android dp 缩放倍率（或 iOS scaleFactor）
  --min-touch-target <n> 移动端最小触控热区标准覆盖 16..96（默认: iOS 44pt / Android 48dp）
  --safe-area-top <n>    移动端顶部安全区高度覆盖 0..200（可选）
  --safe-area-bottom <n> 移动端底部安全区高度覆盖 0..200（可选）

macOS Subcommand Options:
  --capture <file>       离线模式：Protocol 1.0.0 采集 JSON（Linux 无需 Swift 可运行）
  --screenshot <png>     离线模式：显式提供的配套窗口 PNG（绝不自动读取 JSON 内 screenshot.filePath）
  --pid <n>              在线模式：显式目标进程 PID（单窗）
  --bundle-id <id>       在线模式：显式目标应用 Bundle ID（单窗）
  --window-id <n>        在线模式：显式目标 CGWindowID（单窗）
  --window-title <str>   在线模式：可选窗口标题过滤，用于消除同应用多窗歧义
  --include-screenshot   在线模式：显式开启 ScreenCaptureKit 窗口截图（支持 --include-screenshot[=true|false] / --no-include-screenshot，默认纯几何）
  --geometry-mode <m>    窗口局部坐标模式：clipped | unclipped（默认: clipped）
  --max-depth <n>        在线模式：AX 树最大遍历深度 1..64
  --max-nodes <n>        在线模式：AX 树最大节点数 1..10000
  --no-redact-inputs     允许非敏感文本框明文进入原子（AXSecureTextField 始终强制脱敏）`);
}

function printScanSummary(
  results: readonly ScanView[],
  reportJsonPath: string | undefined,
  reportHtmlPath: string | undefined,
  reportWriteErrors: readonly string[] | undefined,
  asJson: boolean,
  lang: ReportLang = 'zh',
  macosOutcome?: MacOSScanOutcome,
): { totalFindings: number; totalErrors: number; hasReportWriteErrors: boolean } {
  let totalFindings = 0;
  let totalErrors = scanStatus(results).failures.length;

  for (const res of results) {
    if (!res.error) totalFindings += res.analysis.metrics.findingCount;
  }

  const effectiveWriteErrors = reportWriteErrors ?? macosOutcome?.reportWriteErrors ?? [];
  const hasReportWriteErrors = effectiveWriteErrors.length > 0;
  totalErrors += effectiveWriteErrors.length;

  if (asJson) {
    const payload = buildCliSummaryJson(results, {
      reportJsonPath,
      reportHtmlPath,
      reportWriteErrors: hasReportWriteErrors ? effectiveWriteErrors : undefined,
      lang,
      macosOutcome,
    });
    console.log(JSON.stringify(payload, null, 2));
    return {
      totalFindings: payload.totalFindings,
      totalErrors: payload.totalErrors,
      hasReportWriteErrors,
    };
  }

  for (const res of results) {
    if (res.error) {
      console.log(`  [${res.viewport.id}] ${res.url} -> ERROR: ${res.error}`);
      continue;
    }
    if (res.httpStatus !== undefined) console.log(`  [${res.viewport.id}] HTTP ${res.httpStatus}`);
    if (res.authRedirectWarning) {
      console.log(`  [${res.viewport.id}] ${lang === 'en' ? '[WARN]' : '[警告]'} ${res.authRedirectWarning}`);
    }
    for (const step of res.layerAttempts ?? []) {
      if (step.error) console.log(`  [${res.viewport.id}] ${step.triggerSelector} -> ERROR: ${step.error}`);
    }
    if (res.opticalSkipReason) console.log(`  Optical skipped: ${res.opticalSkipReason}`);
    for (const error of res.imageErrors ?? []) console.log(`  ERROR: ${error}`);
    const { metrics, perf, findings } = res.analysis;
    const cropCount = res.crops?.length ?? 0;
    const unit = safeUnitLabel(res.unit, res.platform);
    const layerTag = res.layer ? ` [Layer ${res.layer.index} · ${res.layer.kind} · ${res.layer.label}]` : '';
    const viewCoverage = summarizeViewCoverage(res, lang);
    const scorePart = formatConfidenceScoreLabel(
      metrics.gridScore,
      viewCoverage.extractionConfidence,
      metrics.totalAtoms,
      lang,
      'cli',
    );
    console.log(
      `  [${res.viewport.id}]${layerTag} ${res.url} -> ${scorePart} | cov=${Math.round(metrics.railCoverageRatio * 100)}% | atoms=${metrics.totalAtoms} | X:${metrics.strongXRails} Y:${metrics.strongYRails} | findings=${metrics.findingCount} | crops=${cropCount} | extract=${perf.extractTimeMs ?? 0}ms, math=${perf.analysisTimeMs}ms`,
    );
    for (const covLine of formatCliViewCoverageLines(res, lang)) {
      console.log(covLine);
    }
    for (const f of findings) {
      const fUnit = f.opticalMetrics?.unit ?? f.spacingMetrics?.unit ?? unit;
      const { basis, assessment, delta } = describeFinding(toReportFinding(f, res), lang, fUnit);
      const cropNote = f.cropScreenshotPath ? ` [crop: ${f.cropScreenshotPath}]` : '';
      console.log(
        `     - [${f.severity.toUpperCase()}] ${f.id} ${f.rule} (${delta}) · ${basis} · ${assessment}\n       ${lang === 'en' ? 'Rule inference' : '规则推断'} · ${f.message}${cropNote}`,
      );
    }
  }

  for (const summaryLine of formatCliReportCoverageLines(results, lang)) {
    console.log(summaryLine);
  }

  if (macosOutcome) {
    const m = macosOutcome.macos;
    const truncNote = m.truncation.truncated
      ? `truncated(${m.truncation.reason ?? 'unknown'})`
      : 'complete';
    console.log(
      `[caliper macos] status=${m.status} | unit=pt | ax=${m.permissions.accessibility ? 'OK' : 'DENIED'} | screenRecording=${m.permissions.screenRecording ? 'OK' : 'DENIED'} | screenshot=${m.screenshot.status} | tree=${truncNote} | warnings=${m.warnings.length}`,
    );
  }

  if (reportJsonPath) console.log(`[caliper] JSON report: ${reportJsonPath}`);
  if (reportHtmlPath) console.log(`[caliper] HTML report: ${reportHtmlPath}`);
  const errPrefix = macosOutcome ? '[caliper macos]' : '[caliper]';
  for (const writeErr of effectiveWriteErrors) {
    console.error(`${errPrefix} report write error: ${writeErr}`);
  }
  return { totalFindings, totalErrors, hasReportWriteErrors };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-V')) {
    console.log(readPackageVersion());
    return;
  }
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const first = argv[0];
  const subcommand = ['scan', 'dev', 'mobile', 'macos', 'doctor', 'init', 'mcp'].includes(first) ? first : 'scan';
  const rest = subcommand === first ? argv.slice(1) : argv;

  if (subcommand === 'mcp') {
    await startStdioMcpServer();
    return;
  }

  if (subcommand === 'doctor') {
    const asJson = rest.includes('--json');
    const diag = await runDoctor();
    if (asJson) {
      console.log(JSON.stringify(diag, null, 2));
    } else {
      console.log(`[caliper doctor] Node: ${diag.nodeVersion}`);
      console.log(
        `[caliper doctor] Web Chromium binary: ${diag.chromiumExists ? 'OK' : 'MISSING'} (${diag.chromiumExecutable || 'none'})`,
      );
      console.log(`[caliper doctor] Web Chromium launch: ${diag.chromiumLaunchOk ? 'OK' : 'FAILED'}`);
      console.log(
        `[caliper doctor] Mobile toolchains: adb=${diag.mobile.adbAvailable ? 'OK' : 'MISSING'}, simctl=${diag.mobile.simctlAvailable ? 'OK' : 'MISSING'}, idb=${diag.mobile.idbAvailable ? 'OK' : 'MISSING'}, wda=${diag.mobile.wdaReachable ? 'ONLINE' : 'OFFLINE'}`,
      );
      const mac = diag.macos;
      const macPerms = mac.permissions
        ? `ax=${mac.permissions.accessibility ? 'OK' : 'DENIED'}, screenRecording=${mac.permissions.screenRecording ? 'OK' : 'DENIED'}`
        : 'permissions=UNKNOWN';
      console.log(
        `[caliper doctor] macOS capture: host=${mac.hostPlatform}, live=${mac.liveCaptureSupported ? 'SUPPORTED' : 'UNSUPPORTED'}, offline=OK, helper=${mac.helperAvailable ? `OK(${mac.helperVersion ?? 'unknown'})` : 'MISSING'}, ${macPerms}`,
      );
      if (diag.error) console.log(`[caliper doctor] Error: ${diag.error}`);
    }
    if (!diag.ok) process.exitCode = 1;
    return;
  }

  if (subcommand === 'init') {
    const unknownInitArgs = rest.filter((arg) => arg !== '--force');
    if (unknownInitArgs.length > 0) {
      throw new Error(`Unknown option for init: ${unknownInitArgs[0]}`);
    }
    const force = rest.includes('--force');
    const targetPath = resolve(process.cwd(), 'caliper.config.json');
    if (existsSync(targetPath) && !force) {
      throw new Error(`caliper.config.json already exists at ${targetPath}. Pass --force to overwrite.`);
    }
    const template: ConfigFile = {
      viewports: ['13inch', '27inch-1080p'],
      outDir: './reports/caliper',
      screenshots: 'on-finding',
      captureCrops: true,
      maxCropsPerPage: 12,
      waitMs: 300,
      routes: ['/'],
      devCommand: 'pnpm dev',
      port: 5173,
    };
    await writeFile(targetPath, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
    console.log(`[caliper init] 已创建配置文件：${targetPath}`);
    console.log(`[caliper init] 接下来可直接运行：caliper dev "pnpm dev" --port 5173 --open`);
    return;
  }

  // Parse shared scan/dev flags (with optional caliper.config.json defaults)
  const fileCfg = await loadOptionalConfig(process.cwd());
  const positionals: string[] = [];
  let viewportsRaw = fileCfg.viewports?.join(',') ?? '13inch,27inch-1080p';
  let outDir = fileCfg.outDir ?? './reports/latest';
  let screenshots: unknown = fileCfg.screenshots ?? 'on-finding';
  let captureCrops = fileCfg.captureCrops ?? true;
  let checkPillOptical = fileCfg.checkPillOptical ?? true;
  let maxCropsPerPage = fileCfg.maxCropsPerPage ?? 12;
  let readySelector = fileCfg.readySelector;
  let waitForFonts = fileCfg.waitForFonts;
  let allowHttpErrorStatus = fileCfg.allowHttpErrorStatus;
  let sharedSession = fileCfg.sharedSession;
  let mobileEmulation = fileCfg.mobileEmulation;
  let concurrency = fileCfg.concurrency;
  let waitMs = fileCfg.waitMs ?? DEFAULT_WEB_WAIT_AFTER_LOAD_MS;
  let exploreLayers = fileCfg.exploreLayers ?? false;
  let maxLayersPerPage = fileCfg.maxLayersPerPage ?? 6;
  let guidelines: GuidelineProfile | undefined;
  let layoutSpec: LayoutSpec | undefined;
  const protectedInputPaths: ProtectedInput[] = [];
  let gridStepPx: number | undefined = fileCfg.gridStepPx;
  let minTouchTargetPx: number | undefined = fileCfg.minTouchTargetPx;
  let safeAreaTop: number | undefined = fileCfg.safeAreaTop;
  let safeAreaBottom: number | undefined = fileCfg.safeAreaBottom;
  let lang: unknown = fileCfg.lang;
  let asJson = false;
  let openReport = false;
  let failOnFinding = false;

  // Dev-only flags
  let port = fileCfg.port;
  let routesRaw = fileCfg.routes?.join(',') ?? '/';
  let devCwd = process.cwd();
  let timeoutMs =
    fileCfg.timeoutMs ?? (subcommand === 'scan' ? DEFAULT_WEB_NAV_TIMEOUT_MS : 30_000);

  // Mobile-only flags
  let mobilePlatform: 'ios' | 'android' | undefined;
  let serial: string | undefined;
  let udid: string | undefined;
  let iosDriver: 'auto' | 'wda' | 'idb' = 'auto';
  let wdaUrl: string | undefined;
  let treePath: string | undefined;
  let screenshotPath: string | undefined;
  let density: number | undefined;

  // macOS-only flags
  let captureJsonPath: string | undefined;
  let macosPid: number | undefined;
  let macosBundleId: string | undefined;
  let macosWindowId: number | undefined;
  let macosWindowTitle: string | undefined;
  let macosIncludeScreenshot: boolean | undefined;
  let macosGeometryMode: 'clipped' | 'unclipped' | undefined;
  let macosMaxDepth: number | undefined;
  let macosMaxNodes: number | undefined;
  let macosRedactInputValues: boolean | undefined;
  let explicitTimeout = false;
  let explicitMobileFlagsUsed = false;

  const setMacosIncludeScreenshot = (nextValue: boolean): void => {
    if (macosIncludeScreenshot !== undefined && macosIncludeScreenshot !== nextValue) {
      throw new RangeError(
        'Conflicting --include-screenshot flags: cannot specify both true and false',
      );
    }
    macosIncludeScreenshot = nextValue;
  };

  const parseIncludeScreenshotValue = (raw: string): boolean => {
    const lowered = raw.toLowerCase();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
    throw new RangeError(`--include-screenshot must be true or false (got "${raw}")`);
  };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const consumeFlagValue = (flag: string): string => {
      const next = rest[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith('-')) {
        throw new RangeError(
          next === undefined
            ? `Missing value for ${flag}`
            : `Missing value for ${flag} (unexpected token "${next}")`,
        );
      }
      i++;
      return next;
    };

    if (arg === '--viewports') {
      viewportsRaw = consumeFlagValue(arg);
    } else if (arg === '--out') {
      outDir = consumeFlagValue(arg);
    } else if (arg === '--screenshots') {
      screenshots = consumeFlagValue(arg);
    } else if (arg === '--no-crops') {
      captureCrops = false;
    } else if (arg === '--no-pill-optical') {
      checkPillOptical = false;
    } else if (arg === '--explore-layers') {
      exploreLayers = true;
    } else if (arg === '--max-layers') {
      maxLayersPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--guidelines') {
      const profile = consumeFlagValue(arg);
      validateGuidelineProfile(profile);
      guidelines = profile;
    } else if (arg === '--layout-spec') {
      const path = resolve(consumeFlagValue(arg));
      const canonicalPath = await realpath(path);
      const file = await open(canonicalPath, 'r');
      try {
        const { dev, ino } = await file.stat({ bigint: true });
        const spec: unknown = JSON.parse(await file.readFile('utf8'));
        validateLayoutSpec(spec);
        protectedInputPaths.push({ path, canonicalPath, dev, ino });
        layoutSpec = spec;
      } finally {
        await file.close();
      }
    } else if (arg === '--grid-step') {
      gridStepPx = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--min-touch-target') {
      explicitMobileFlagsUsed = true;
      minTouchTargetPx = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--safe-area-top') {
      explicitMobileFlagsUsed = true;
      safeAreaTop = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--safe-area-bottom') {
      explicitMobileFlagsUsed = true;
      safeAreaBottom = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--platform') {
      explicitMobileFlagsUsed = true;
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'ios' || val === 'android') {
        mobilePlatform = val;
      } else {
        throw new Error('--platform must be ios | android');
      }
    } else if (arg === '--serial') {
      explicitMobileFlagsUsed = true;
      serial = consumeFlagValue(arg);
    } else if (arg === '--udid') {
      explicitMobileFlagsUsed = true;
      udid = consumeFlagValue(arg);
    } else if (arg === '--ios-driver') {
      explicitMobileFlagsUsed = true;
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'auto' || val === 'wda' || val === 'idb') {
        iosDriver = val;
      } else {
        throw new Error('--ios-driver must be auto | wda | idb');
      }
    } else if (arg === '--wda-url') {
      explicitMobileFlagsUsed = true;
      wdaUrl = consumeFlagValue(arg);
    } else if (arg === '--tree') {
      explicitMobileFlagsUsed = true;
      treePath = consumeFlagValue(arg);
    } else if (arg === '--capture') {
      captureJsonPath = consumeFlagValue(arg);
    } else if (arg === '--pid') {
      macosPid = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--bundle-id') {
      macosBundleId = consumeFlagValue(arg);
    } else if (arg === '--window-id') {
      macosWindowId = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--window-title') {
      macosWindowTitle = consumeFlagValue(arg);
    } else if (arg === '--include-screenshot') {
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        setMacosIncludeScreenshot(parseIncludeScreenshotValue(rest[++i]));
      } else {
        setMacosIncludeScreenshot(true);
      }
    } else if (arg.startsWith('--include-screenshot=')) {
      setMacosIncludeScreenshot(
        parseIncludeScreenshotValue(arg.slice('--include-screenshot='.length)),
      );
    } else if (arg === '--no-include-screenshot') {
      setMacosIncludeScreenshot(false);
    } else if (arg === '--geometry-mode') {
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'clipped' || val === 'unclipped') {
        macosGeometryMode = val;
      } else {
        throw new Error('--geometry-mode must be clipped | unclipped');
      }
    } else if (arg === '--max-depth') {
      macosMaxDepth = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-nodes') {
      macosMaxNodes = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--no-redact-inputs') {
      macosRedactInputValues = false;
    } else if (arg === '--screenshot') {
      screenshotPath = consumeFlagValue(arg);
    } else if (arg === '--density' || arg === '--scale') {
      explicitMobileFlagsUsed = true;
      density = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-crops') {
      maxCropsPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--ready-selector') {
      readySelector = consumeFlagValue(arg);
    } else if (arg === '--wait-for-fonts') {
      waitForFonts = true;
    } else if (arg === '--allow-http-error-status') {
      allowHttpErrorStatus = true;
    } else if (arg === '--shared-session') {
      sharedSession = true;
    } else if (arg === '--mobile-emulation') {
      mobileEmulation = true;
    } else if (arg === '--concurrency') {
      concurrency = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--wait') {
      waitMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--port') {
      port = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--routes') {
      routesRaw = consumeFlagValue(arg);
    } else if (arg === '--cwd') {
      devCwd = resolve(consumeFlagValue(arg));
    } else if (arg === '--timeout') {
      explicitTimeout = true;
      timeoutMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--lang') {
      lang = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--json') {
      asJson = true;
    } else if (arg === '--open') {
      openReport = true;
    } else if (arg === '--fail-on-finding') {
      failOnFinding = true;
    } else if (!arg.startsWith('-')) {
      positionals.push(arg);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  const webOptions = { readySelector, waitForFonts, allowHttpErrorStatus, sharedSession, mobileEmulation, concurrency };
  const parsedRequest = parseScanRequest({
    ...webOptions,
    viewports: viewportsRaw,
    outDir,
    screenshots,
    captureCrops,
    checkPillOptical,
    maxCropsPerPage,
    waitAfterLoadMs: waitMs,
    timeoutMs: subcommand === 'macos' ? undefined : timeoutMs,
    exploreLayers,
    maxLayersPerPage,
    gridStepPx,
    minTouchTargetPx,
    safeAreaTop,
    safeAreaBottom,
    lang,
  });
  const validatedPort = parseBoundedNumber(port, 'port', 1024, 65_535, true);
  const validatedDensity =
    mobilePlatform === 'android'
      ? parseMobileDensity(density, 'android')
      : mobilePlatform === 'ios'
        ? parseMobileDensity(density, 'ios')
        : parseBoundedNumber(density, 'density', Number.MIN_VALUE, 10);
  const {
    viewports,
    outDir: parsedOutDir,
    screenshots: parsedScreenshots,
    captureCrops: parsedCaptureCrops,
    checkPillOptical: parsedCheckPillOptical,
    maxCropsPerPage: parsedMaxCropsPerPage,
    waitAfterLoadMs,
    timeoutMs: parsedTimeoutMs,
    exploreLayers: parsedExploreLayers,
    maxLayersPerPage: parsedMaxLayersPerPage,
    gridStepPx: parsedGridStepPx,
    minTouchTargetPx: parsedMinTouchTargetPx,
    safeAreaTop: parsedSafeAreaTop,
    safeAreaBottom: parsedSafeAreaBottom,
    lang: parsedLang,
  } = parsedRequest;

  const baseOptions = buildAnalyzerOptionsFromInput(parsedRequest, {
    includeMobile: subcommand !== 'macos',
  });

  const analyzerOptions = guidelines || layoutSpec ? { ...baseOptions, guidelines, layoutSpec } : baseOptions;

  let scanOutcome: {
    results: ScanView[];
    reportJsonPath?: string;
    reportHtmlPath?: string;
    reportWriteErrors?: readonly string[];
  };
  let macosOutcome: MacOSScanOutcome | undefined;

  if (subcommand === 'macos') {
    if (positionals.length > 0) {
      throw new RangeError(
        `caliper macos does not accept unexpected positional arguments: ${positionals.join(' ')}`,
      );
    }
    if (explicitMobileFlagsUsed) {
      throw new RangeError(
        'Mobile-only flags (--platform, --serial, --udid, --ios-driver, --wda-url, --tree, --density, --min-touch-target, --safe-area-top, --safe-area-bottom) are not supported by caliper macos',
      );
    }
    const validatedPid = parseBoundedNumber(macosPid, 'pid', 1, 2_147_483_647, true);
    const validatedWindowId = parseBoundedNumber(macosWindowId, 'windowId', 1, 4_294_967_295, true);
    const validatedMaxDepth = parseBoundedNumber(macosMaxDepth, 'maxDepth', 1, 64, true);
    const validatedMaxNodes = parseBoundedNumber(macosMaxNodes, 'maxNodes', 1, 10_000, true);
    const macosTimeoutMs = explicitTimeout
      ? parseBoundedNumber(timeoutMs, 'timeoutMs', 100, 60_000, true)
      : undefined;

    if (!asJson) {
      console.log(
        `[caliper macos] scanning (${captureJsonPath ? `offline capture: ${captureJsonPath}` : 'live window'})...`,
      );
    }
    try {
      macosOutcome = await scanMacOSWindow({
        captureJsonPath,
        screenshotPath,
        pid: validatedPid,
        bundleId: macosBundleId,
        windowId: validatedWindowId,
        windowTitle: macosWindowTitle,
        includeScreenshot: macosIncludeScreenshot,
        geometryRectMode: macosGeometryMode,
        maxDepth: validatedMaxDepth,
        maxNodes: validatedMaxNodes,
        redactInputValues: macosRedactInputValues,
        timeoutMs: macosTimeoutMs,
        protectedInputPaths,
        outDir: parsedOutDir,
        captureScreenshots: parsedScreenshots,
        captureCrops: parsedCaptureCrops,
        cropOptions: { maxCropsPerPage: parsedMaxCropsPerPage },
        analyzerOptions,
        lang: parsedLang,
        checkPillOptical: parsedCheckPillOptical,
      });
      scanOutcome = macosOutcome;
    } catch (err) {
      if (err instanceof MacOSCaptureAdapterError) {
        if (asJson) {
          console.log(JSON.stringify(summarizeMacOSCaptureError(err, parsedLang), null, 2));
        } else {
          console.error(`[caliper macos] error (${err.code}): ${err.message}`);
          console.error(
            `[caliper macos] guidance: ${formatMacOSCaptureErrorGuidance(err, parsedLang)}`,
          );
        }
        process.exitCode = 1;
        return;
      }
      throw err;
    }
  } else if (subcommand === 'mobile') {
    if (!mobilePlatform) {
      throw new Error('caliper mobile requires --platform ios | android');
    }
    if (!asJson) {
      console.log(
        `[caliper mobile] scanning ${mobilePlatform} (${treePath ? `offline dump: ${treePath}` : 'live device'})...`,
      );
    }
    scanOutcome = await scanMobileTarget({
      platform: mobilePlatform,
      serial,
      udid,
      iosDriver,
      wdaUrl,
      treePath,
      screenshotPath,
      density: validatedDensity,
      scaleFactor: validatedDensity,
      protectedInputPaths,
      outDir: parsedOutDir,
      captureScreenshots: parsedScreenshots,
      captureCrops: parsedCaptureCrops,
      cropOptions: { maxCropsPerPage: parsedMaxCropsPerPage },
      analyzerOptions,
      checkPillOptical: parsedCheckPillOptical,
      timeoutMs: parsedTimeoutMs,
    });
  } else if (subcommand === 'dev') {
    const devCommand = positionals[0] ?? fileCfg.devCommand;
    if (!devCommand) {
      throw new Error('caliper dev requires a server command, e.g. caliper dev "pnpm dev" --port 5173');
    }
    if (!validatedPort) {
      throw new Error('caliper dev requires --port <port> (or "port" in caliper.config.json)');
    }
    const routes = routesRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!asJson) {
      console.log(
        `[caliper dev] starting "${devCommand}" on port ${port} for ${routes.length} route(s)...`,
      );
    }
    scanOutcome = await runDevAndScan({
      ...webOptions,
      command: devCommand,
      port: validatedPort,
      cwd: devCwd,
      routes,
      timeoutMs: parsedTimeoutMs,
      viewports,
      protectedInputPaths,
      outDir: parsedOutDir,
      captureScreenshots: parsedScreenshots,
      captureCrops: parsedCaptureCrops,
      analyzerOptions,
      checkPillOptical: parsedCheckPillOptical,
      exploreLayers: parsedExploreLayers,
      maxLayersPerPage: parsedMaxLayersPerPage,
      cropOptions: { maxCropsPerPage: parsedMaxCropsPerPage },
      waitAfterLoadMs,
    });
  } else {
    if (positionals.length === 0) {
      throw new Error('At least one URL is required. Run with --help for usage.');
    }
    if (!asJson) {
      console.log(
        `[caliper scan] scanning ${positionals.length} URL(s) across ${viewports.map((v) => `${v.id}(${v.width}x${v.height})`).join(', ')}...`,
      );
    }
    scanOutcome = await scanUrls({
      ...webOptions,
      urls: positionals,
      viewports,
      protectedInputPaths,
      outDir: parsedOutDir,
      captureScreenshots: parsedScreenshots,
      captureCrops: parsedCaptureCrops,
      analyzerOptions,
      checkPillOptical: parsedCheckPillOptical,
      exploreLayers: parsedExploreLayers,
      maxLayersPerPage: parsedMaxLayersPerPage,
      cropOptions: { maxCropsPerPage: parsedMaxCropsPerPage },
      waitAfterLoadMs,
      timeoutMs: parsedTimeoutMs,
    });
  }

  const { totalFindings, totalErrors, hasReportWriteErrors } = printScanSummary(
    scanOutcome.results,
    scanOutcome.reportJsonPath,
    scanOutcome.reportHtmlPath,
    scanOutcome.reportWriteErrors,
    asJson,
    parsedLang,
    macosOutcome,
  );

  if (openReport && scanOutcome.reportHtmlPath) {
    openFileInBrowser(scanOutcome.reportHtmlPath);
  }

  if (hasReportWriteErrors || (failOnFinding && (totalFindings > 0 || totalErrors > 0))) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[caliper] error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
