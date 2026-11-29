#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { scanMobileTarget } from '../adapters/mobile.js';
import { scanUrls, VIEWPORT_PRESETS } from '../adapters/web/browser.js';
import { runDevAndScan } from '../adapters/web/dev-runner.js';
import { runDoctor, startStdioMcpServer } from './mcp.js';
import type { AnalyzerOptions, PageScanResult, ReportLang, ViewportPreset } from '../core/types.js';

interface ConfigFile {
  viewports?: string[];
  outDir?: string;
  lang?: ReportLang;
  screenshots?: 'always' | 'on-finding' | 'never';
  captureCrops?: boolean;
  checkPillOptical?: boolean;
  maxCropsPerPage?: number;
  waitMs?: number;
  exploreLayers?: boolean;
  maxLayersPerPage?: number;
  gridStepPx?: number;
  minTouchTargetPx?: number;
  safeAreaTop?: number;
  safeAreaBottom?: number;
  routes?: string[];
  devCommand?: string;
  port?: number;
}

function parseViewportSpec(raw: string): ViewportPreset[] {
  const tokens = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new Error('--viewports cannot be empty.');
  }
  return tokens.map((token) => {
    if (VIEWPORT_PRESETS[token]) return VIEWPORT_PRESETS[token];
    const match = /^(\d+)x(\d+)$/i.exec(token);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (width < 200 || width > 7680 || height < 200 || height > 4320) {
        throw new Error(
          `Viewport "${token}" out of supported bounds (width 200..7680, height 200..4320).`,
        );
      }
      return { id: `${width}x${height}`, label: `${width}×${height}`, width, height };
    }
    throw new Error(
      `Unknown viewport preset "${token}". Use presets (${Object.keys(VIEWPORT_PRESETS).join(', ')}) or WxH (e.g. 1280x800).`,
    );
  });
}

async function loadOptionalConfig(cwd: string): Promise<ConfigFile> {
  const cfgPath = resolve(cwd, 'caliper.config.json');
  if (!existsSync(cfgPath)) return {};
  const raw = await readFile(cfgPath, 'utf8');
  return JSON.parse(raw) as ConfigFile;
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

function printHelp(): void {
  console.log(`caliper (ui-caliper) - 跨端全局像素导轨几何布局 & 像素墨迹光学测量 CLI (Web / iOS / Android)

Usage:
  caliper scan <url1> [url2...] [options]     扫描已运行网页或本地服务
  caliper dev "<cmd>" --port <port> [options] 自动拉起开发服 -> 扫描 -> 自动关闭
  caliper mobile --platform <ios|android> ... 扫描原生 iOS / Android 设备、模拟器或离线 dump
  caliper doctor [--json]                     检测 Node / Playwright / iOS / Android 环境
  caliper init [--force]                      在当前项目生成 caliper.config.json
  caliper mcp                                 以标准 stdio MCP Server 模式启动（供 AI Agent 调用）

Common Options:
  --viewports <list>     预设 (${Object.keys(VIEWPORT_PRESETS).join(',')}) 或 WxH（默认: 13inch,27inch-1080p）
  --out <dir>            报告与红线截图输出目录（默认: ./reports/latest）
  --screenshots <mode>   always | on-finding | never（默认: on-finding）
  --no-crops             关闭问题区域局部高清红线裁剪（默认开启）
  --no-pill-optical      关闭胶囊/按钮/输入框内文字像素墨迹光学检测（默认开启）
  --grid-step <n>        开启严格间距网格节奏校验（如 4 或 8，范围 2..32，默认关闭）
  --max-crops <n>        每页最多截取的局部红线特写数 1..50（默认: 12）
  --explore-layers       自动安全展开可见下拉选择器、菜单与未激活 Tab 面板做多图层隔离巡检（默认关闭）
  --max-layers <n>       每页最多巡检的浮层/图层数量 1..20（默认: 6）
  --wait <ms>            页面 networkidle 后额外等待毫秒 0..60000（默认: 300）
  --lang <zh|en>         报告与诊断文案语言：zh | en（默认: zh）
  --json                 以结构化 JSON 输出扫描汇总（适合 CI / AI Agent）
  --open                 扫描完成后自动用浏览器打开 report.html
  --fail-on-finding      检测到任何布局问题或扫描异常时退出码为 1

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
  --safe-area-bottom <n> 移动端底部安全区高度覆盖 0..200（可选）`);
}

function printScanSummary(
  results: readonly PageScanResult[],
  reportJsonPath: string | undefined,
  reportHtmlPath: string | undefined,
  asJson: boolean,
): { totalFindings: number; totalErrors: number } {
  let totalFindings = 0;
  let totalErrors = 0;

  for (const res of results) {
    if (res.error) totalErrors++;
    else totalFindings += res.analysis.metrics.findingCount;
  }

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          totalFindings,
          totalErrors,
          reportJsonPath,
          reportHtmlPath,
          views: results.map((r) => ({
            url: r.url,
            platform: r.platform ?? 'web',
            unit: r.unit ?? 'px',
            viewport: r.viewport.id,
            layer: r.layer,
            error: r.error,
            metrics: r.analysis.metrics,
            perf: r.analysis.perf,
            screenshotPath: r.screenshotPath,
            crops: r.crops,
            findings: r.analysis.findings.map((f) => ({
              id: f.id,
              rule: f.rule,
              severity: f.severity,
              deltaPx: f.deltaPx,
              crossRegion: f.crossRegion,
              message: f.message,
              subjectSelector: f.subject.selector,
              anchorSelector: f.anchor.selector,
              opticalMetrics: f.opticalMetrics,
              spacingMetrics: f.spacingMetrics,
              cropScreenshotPath: f.cropScreenshotPath,
            })),
          })),
        },
        null,
        2,
      ),
    );
    return { totalFindings, totalErrors };
  }

  for (const res of results) {
    if (res.error) {
      console.log(`  [${res.viewport.id}] ${res.url} -> ERROR: ${res.error}`);
      continue;
    }
    const { metrics, perf, findings } = res.analysis;
    const cropCount = res.crops?.length ?? 0;
    const unit = res.unit ?? 'px';
    const layerTag = res.layer ? ` [Layer ${res.layer.index} · ${res.layer.kind} · ${res.layer.label}]` : '';
    console.log(
      `  [${res.viewport.id}]${layerTag} ${res.url} -> Score ${metrics.gridScore}/100 | cov=${Math.round(metrics.railCoverageRatio * 100)}% | atoms=${metrics.totalAtoms} | X:${metrics.strongXRails} Y:${metrics.strongYRails} | findings=${metrics.findingCount} | crops=${cropCount} | extract=${perf.extractTimeMs ?? 0}ms, math=${perf.analysisTimeMs}ms`,
    );
    for (const f of findings) {
      const fUnit = f.opticalMetrics?.unit ?? unit;
      const cropNote = f.cropScreenshotPath ? ` [crop: ${f.cropScreenshotPath}]` : '';
      console.log(
        `     - [${f.severity.toUpperCase()}] ${f.rule} (${f.deltaPx > 0 ? `+${f.deltaPx}` : f.deltaPx}${fUnit}): ${f.message}${cropNote}`,
      );
    }
  }

  if (reportJsonPath) console.log(`[caliper] JSON report: ${reportJsonPath}`);
  if (reportHtmlPath) console.log(`[caliper] HTML report: ${reportHtmlPath}`);
  return { totalFindings, totalErrors };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const first = argv[0];
  const subcommand = ['scan', 'dev', 'mobile', 'doctor', 'init', 'mcp'].includes(first) ? first : 'scan';
  const rest = subcommand === first ? argv.slice(1) : argv;

  if (subcommand === 'mcp') {
    startStdioMcpServer();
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
      if (diag.error) console.log(`[caliper doctor] Error: ${diag.error}`);
    }
    if (!diag.ok) process.exitCode = 1;
    return;
  }

  if (subcommand === 'init') {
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
  let screenshots: 'always' | 'on-finding' | 'never' = fileCfg.screenshots ?? 'on-finding';
  let captureCrops = fileCfg.captureCrops ?? true;
  let checkPillOptical = fileCfg.checkPillOptical ?? true;
  let maxCropsPerPage = fileCfg.maxCropsPerPage ?? 12;
  let waitMs = fileCfg.waitMs ?? 300;
  let exploreLayers = fileCfg.exploreLayers ?? false;
  let maxLayersPerPage = fileCfg.maxLayersPerPage ?? 6;
  let gridStepPx: number | undefined = fileCfg.gridStepPx;
  let minTouchTargetPx: number | undefined = fileCfg.minTouchTargetPx;
  let safeAreaTop: number | undefined = fileCfg.safeAreaTop;
  let safeAreaBottom: number | undefined = fileCfg.safeAreaBottom;
  let lang: ReportLang | undefined = fileCfg.lang;
  let asJson = false;
  let openReport = false;
  let failOnFinding = false;

  // Dev-only flags
  let port = fileCfg.port;
  let routesRaw = fileCfg.routes?.join(',') ?? '/';
  let devCwd = process.cwd();
  let timeoutMs = 30_000;

  // Mobile-only flags
  let mobilePlatform: 'ios' | 'android' | undefined;
  let serial: string | undefined;
  let udid: string | undefined;
  let iosDriver: 'auto' | 'wda' | 'idb' = 'auto';
  let wdaUrl: string | undefined;
  let treePath: string | undefined;
  let screenshotPath: string | undefined;
  let density: number | undefined;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--viewports' && rest[i + 1]) {
      viewportsRaw = rest[++i];
    } else if (arg === '--out' && rest[i + 1]) {
      outDir = rest[++i];
    } else if (arg === '--screenshots' && rest[i + 1]) {
      const val = rest[++i];
      if (val === 'always' || val === 'on-finding' || val === 'never') {
        screenshots = val;
      } else {
        throw new Error('--screenshots must be always | on-finding | never');
      }
    } else if (arg === '--no-crops') {
      captureCrops = false;
    } else if (arg === '--no-pill-optical') {
      checkPillOptical = false;
    } else if (arg === '--explore-layers') {
      exploreLayers = true;
    } else if (arg === '--max-layers' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
        throw new RangeError('--max-layers must be an integer in [1, 20]');
      }
      maxLayersPerPage = parsed;
    } else if (arg === '--grid-step' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 2 || parsed > 32) {
        throw new RangeError('--grid-step must be a finite number in [2, 32]');
      }
      gridStepPx = parsed;
    } else if (arg === '--min-touch-target' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 16 || parsed > 96) {
        throw new RangeError('--min-touch-target must be a finite number in [16, 96]');
      }
      minTouchTargetPx = parsed;
    } else if (arg === '--safe-area-top' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 200) {
        throw new RangeError('--safe-area-top must be a finite number in [0, 200]');
      }
      safeAreaTop = parsed;
    } else if (arg === '--safe-area-bottom' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 200) {
        throw new RangeError('--safe-area-bottom must be a finite number in [0, 200]');
      }
      safeAreaBottom = parsed;
    } else if (arg === '--platform' && rest[i + 1]) {
      const val = rest[++i].toLowerCase();
      if (val === 'ios' || val === 'android') {
        mobilePlatform = val;
      } else {
        throw new Error('--platform must be ios | android');
      }
    } else if (arg === '--serial' && rest[i + 1]) {
      serial = rest[++i];
    } else if (arg === '--udid' && rest[i + 1]) {
      udid = rest[++i];
    } else if (arg === '--ios-driver' && rest[i + 1]) {
      const val = rest[++i].toLowerCase();
      if (val === 'auto' || val === 'wda' || val === 'idb') {
        iosDriver = val;
      } else {
        throw new Error('--ios-driver must be auto | wda | idb');
      }
    } else if (arg === '--wda-url' && rest[i + 1]) {
      wdaUrl = rest[++i];
    } else if (arg === '--tree' && rest[i + 1]) {
      treePath = rest[++i];
    } else if (arg === '--screenshot' && rest[i + 1]) {
      screenshotPath = rest[++i];
    } else if ((arg === '--density' || arg === '--scale') && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10) {
        throw new Error('--density/--scale must be a finite number in (0, 10]');
      }
      density = parsed;
    } else if (arg === '--max-crops' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        throw new Error('--max-crops must be an integer in [1, 50]');
      }
      maxCropsPerPage = parsed;
    } else if (arg === '--wait' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 60_000) {
        throw new Error('--wait must be a finite number in [0, 60000] ms');
      }
      waitMs = parsed;
    } else if (arg === '--port' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
        throw new Error('--port must be an integer in [1024, 65535]');
      }
      port = parsed;
    } else if (arg === '--routes' && rest[i + 1]) {
      routesRaw = rest[++i];
    } else if (arg === '--cwd' && rest[i + 1]) {
      devCwd = resolve(rest[++i]);
    } else if (arg === '--timeout' && rest[i + 1]) {
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 120_000) {
        throw new Error('--timeout must be a finite number in [1000, 120000] ms');
      }
      timeoutMs = parsed;
    } else if (arg === '--lang' && rest[i + 1]) {
      const val = rest[++i].toLowerCase();
      if (val === 'zh' || val === 'en') {
        lang = val;
      } else {
        throw new RangeError('--lang must be zh | en');
      }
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

  const analyzerOptions: AnalyzerOptions | undefined =
    gridStepPx !== undefined ||
    minTouchTargetPx !== undefined ||
    safeAreaTop !== undefined ||
    safeAreaBottom !== undefined ||
    lang !== undefined
      ? {
          gridStepPx,
          minTouchTargetPx,
          lang,
          safeAreaInsets:
            safeAreaTop !== undefined || safeAreaBottom !== undefined
              ? { top: safeAreaTop, bottom: safeAreaBottom }
              : undefined,
        }
      : undefined;

  let scanOutcome: {
    results: PageScanResult[];
    reportJsonPath?: string;
    reportHtmlPath?: string;
  };

  if (subcommand === 'mobile') {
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
      density,
      scaleFactor: density,
      outDir,
      captureScreenshots: screenshots,
      captureCrops,
      cropOptions: { maxCropsPerPage },
      analyzerOptions,
      checkPillOptical,
      timeoutMs,
    });
  } else if (subcommand === 'dev') {
    const viewports = parseViewportSpec(viewportsRaw);
    const devCommand = positionals[0] ?? fileCfg.devCommand;
    if (!devCommand) {
      throw new Error('caliper dev requires a server command, e.g. caliper dev "pnpm dev" --port 5173');
    }
    if (!port) {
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
      command: devCommand,
      port,
      cwd: devCwd,
      routes,
      timeoutMs,
      viewports,
      outDir,
      captureScreenshots: screenshots,
      captureCrops,
      analyzerOptions,
      checkPillOptical,
      exploreLayers,
      maxLayersPerPage,
      cropOptions: { maxCropsPerPage },
      waitAfterLoadMs: waitMs,
    });
  } else {
    const viewports = parseViewportSpec(viewportsRaw);
    if (positionals.length === 0) {
      throw new Error('At least one URL is required. Run with --help for usage.');
    }
    if (!asJson) {
      console.log(
        `[caliper scan] scanning ${positionals.length} URL(s) across ${viewports.map((v) => `${v.id}(${v.width}x${v.height})`).join(', ')}...`,
      );
    }
    scanOutcome = await scanUrls({
      urls: positionals,
      viewports,
      outDir,
      captureScreenshots: screenshots,
      captureCrops,
      analyzerOptions,
      checkPillOptical,
      exploreLayers,
      maxLayersPerPage,
      cropOptions: { maxCropsPerPage },
      waitAfterLoadMs: waitMs,
    });
  }

  const { totalFindings, totalErrors } = printScanSummary(
    scanOutcome.results,
    scanOutcome.reportJsonPath,
    scanOutcome.reportHtmlPath,
    asJson,
  );

  if (openReport && scanOutcome.reportHtmlPath) {
    openFileInBrowser(scanOutcome.reportHtmlPath);
  }

  if (failOnFinding && (totalFindings > 0 || totalErrors > 0)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[caliper] error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
