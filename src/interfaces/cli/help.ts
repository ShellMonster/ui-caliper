import { VIEWPORT_PRESETS } from '../../core/geometry.js';

export function printHelp(): void {
  console.log(`caliper (ui-caliper) - 跨端全局像素导轨几何布局 & 像素墨迹光学测量 CLI (Web / iOS / Android / macOS)

Usage:
  caliper scan <url1> [url2...] [options]     扫描已运行网页或本地服务
  caliper dev "<cmd>" --port <port> [options] 自动拉起开发服 -> 扫描 -> 自动关闭
  caliper mobile --platform <ios|android> ... 扫描原生 iOS / Android 设备、模拟器或离线 dump
  caliper macos (--capture <json> | --pid <n> | --bundle-id <id> | --window-id <n>) [options]
                                              扫描原生 macOS 单窗口（离线 JSON+可选PNG 或在线纯几何/显式截图）
  caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json> [--json]
                                              离线编译 DTCG 2025.10 Token 文件为 LayoutSpec (version 2) JSON
  caliper consistency <report1.json> [report2.json ...] [--out <dir>] [--lang zh|en] [--json]
                                              离线跨视图/跨抽屉结构一致性分析（L3 非门禁建议）
  caliper doctor [--json]                     检测 Node / Playwright / iOS / Android / macOS 环境
  caliper init [--force]                      在当前项目生成 caliper.config.json
  caliper mcp                                 以标准 stdio MCP Server 模式启动（供 AI Agent 调用）

Common Options:
  --viewports <list>     预设 (${Object.keys(VIEWPORT_PRESETS).join(',')}) 或 WxH（默认: 13inch,27inch-1080p）
  --out <dir>            报告与红线截图输出目录（默认: ./reports/latest）
  --screenshots <mode>   always | on-finding | never（默认: on-finding）
  --[no-]crops           开启/关闭问题区域局部高清红线裁剪（默认开启）
  --[no-]pill-optical    开启/关闭胶囊/按钮/输入框内文字像素墨迹光学检测（默认开启）
  --[no-]extended-checks 开启/关闭扩展 Web 物理检查（兄弟遮挡、空图表、词中断行、固定列切表头、双V按钮与无框操作对比度；默认关闭）
  --coverage-mode <standard|enhanced>  采集运行模式（默认 standard；--folds > 1 或 --full-page 自动进入 enhanced）
  --folds <1..8>         多屏滚动巡检折数（默认 1，与 --full-page 互斥）
  --[no-]full-page       全页多屏巡检快捷模式（等价上限 5 屏，与 --folds 互斥）
  --color-scheme <light|dark|both>  独立上下文主题模式（light / dark / both）
  --consent-mode <isolate|dismiss>  隐私横幅处理（默认 isolate 零点击；dismiss 仅在专有页安全拒绝）
  --storage-state <path> 本地 Playwright storageState JSON（受保护只读输入，不暴露于 MCP）
  --cdp-url <url>        只读附着本机 Chromium CDP（127.0.0.1/localhost；与写操作互斥，不关闭原页，不暴露于 MCP）
  --max-observations <n> 单目标最大观察槽位数 1..32（默认 32）
  --budget-ms <ms>       单目标总预算毫秒 1000..120000（默认 25000）
  --[no-]optical-v2      开启 Optical v2（APCA Lc 实验参考 + Halo P15 + 2D 图标质心；不替代 WCAG 判据）
  --[no-]focus-probe     专有 Chromium 只读 CDP :focus-visible 焦点探针（≤12 候选，A/B/A' 校验）
  --[no-]responsive-sweep 单页响应式宽度扫描（1440..320 + @media ±1 最多 12 宽；与 folds>1/explore-layers 互斥）
  --[no-]root-cause      在编号后附加 9 项确定性 CSS 根因提示（autoFix: false，零自动改写）
  --advisories <off|craft|ai-slop|all|ai-slop,craft>  L3 设计建议（支持 all 或逗号组合，默认 off；不影响评分、红线、裁图或 --fail-on-finding）
  --surface <auto|app-workspace|marketing-landing>  可选页面形态提示（默认 auto）
  --guidelines <off|auto|material3|ios-hig|web-wcag|macos-hig>  平台参考（默认 off，不计分）
  --layout-spec <path>   项目布局规格 JSON（LayoutSpec version 2）
  --grid-step <n>        开启严格间距网格节奏校验（如 4 或 8，范围 2..32，默认关闭）
  --max-crops <n>        每页最多截取的局部红线特写数 1..50（默认: 12）
  --[no-]explore-layers  自动安全展开可见下拉选择器、菜单与未激活 Tab 面板做多图层隔离巡检（默认关闭）
  --max-layers <n>       每页最多巡检的浮层/图层数量 1..20（默认: 6）
  --ready-selector <css> 等待可见元素，跳过 networkidle
  --[no-]wait-for-fonts  等待字体就绪（上限 1500ms）
  --[no-]allow-http-error-status  允许测量 HTTP 错误页
  --[no-]allow-service-workers  允许页面注册 Service Worker（如本地 MSW Mock 应用；默认阻止）
  --[no-]shared-session  串行复用同一浏览器会话
  --[no-]mobile-emulation 手机预设启用触摸、移动布局和移动 UA（enhanced 下手机预设默认开启，显式开关优先）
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
