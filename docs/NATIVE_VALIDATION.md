# 原生布局离线复验

## 样本来源和证据范围

两台虚拟设备都通过各自绑定的 `agent-device` 打开系统应用，用 `snapshot --raw --json` 读取竖屏几何，再用设备面板截图核对可见布局。没有修改设置。仓库只保留最小树、匿名标签和坐标。

| 样本 | 现场观察 | 离线重建 |
| --- | --- | --- |
| [Android 系统时钟](../test/fixtures/native-layout/android-clock.xml) | API 37 模拟器，1080 × 2400 px，密度 2.625。提示窗在全屏窗口之前，五个底栏热区各宽 216 px，已选项可聚焦但不可点击。 | 将节点的 x、y、宽、高转成 UIAutomator 风格的整数 px 边界。保留窗口顺序、应用导航容器、内框和悬浮按钮，省去装饰节点。 |
| [iOS 系统设置的通用列表](../test/fixtures/native-layout/ios-list.json) | iPhone 17 模拟器，iOS 27.2，窗口 402 × 874 pt，画面 1206 × 2622 px。返回按钮 44 × 44 pt，连续列表行高约 52.3333 pt。 | 用 WDA 风格的 JSON 包装导航栏和六个相邻单元格，保留按钮层级及小数 pt，省去中间视图和文字。 |

`agent-device` 返回扁平节点列表。两个文件都经过人工重建，未验证 ADB、WDA 或 idb 直接采集的端到端行为，也未连接物理设备。界面截图仅供当场核对。测试不据此判断像素墨迹、点击可达性或系统应用是否存在缺陷。

## 离线运行

在仓库根目录运行，报告写到本机临时目录。无需设备、驱动或原始截图。

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run test/native-layout-regression.test.ts
pnpm build
out=$(mktemp -d)
node dist/interfaces/cli.js mobile --platform android \
  --tree test/fixtures/native-layout/android-clock.xml --density 2.625 \
  --safe-area-top 40 --safe-area-bottom 34 --screenshots never --out "$out/android"
node dist/interfaces/cli.js mobile --platform ios \
  --tree test/fixtures/native-layout/ios-list.json --density 3 \
  --safe-area-top 80 --safe-area-bottom 34 --screenshots never --out "$out/ios"
```

[回归测试](../test/native-layout-regression.test.ts) 使用公开的解析、加载和扫描 API。以下对照中的安全区、故障、横屏布局及空白 PNG 均为测试输入。

- Android 解析视口为 411.43 × 914.29 dp，扫描报告取整为 411 × 914 dp。主层 7 个控件，提示层 2 个。悬浮按钮与底栏相距 16 dp。底栏相邻热区接触但内容内缩，移动第三项右边界 ±21 px，分别产生 8 dp 重叠或间距异常。另用模拟进程响应验证 420 dpi 换算和无截图路径。
- iOS 的 3 倍扫描与合成 2 倍空白 PNG 得到相同的 pt 坐标。原始连续行无几何重叠，末行上移 6 pt 后与前一行重叠。末行底边为 874.33 pt，测试保留滚动内容的原始边界。
- 人为加大上下安全区，用于验证导航子树豁免和普通元素告警。Android 浮层短文本会被识别为控件，iOS 滚动列表末行进入底部区域。这些告警需要结合交互语义和可见裁剪复核。
- 两端另外构造 800 × 400 的横屏布局。菜单项与主层控件同框，分别归入各自图层。菜单贴右边时不报错，外移右边界 6 dp 或 pt 后只报右侧越界。未在设备上旋转或触发这些故障。

## Android 合成回归对照

以下用例从内存生成 XML 和像素，基准提交为 `794b162`。其中的界面、墨迹和窗口顺序均为测试构造。

| 输入 | 修复前 | 修复后 |
| --- | --- | --- |
| Toolbar 中两枚 96 × 48 dp 按钮，间隔 1 dp，子图内缩 8 dp。画出边框、底色和偏心墨迹，分别设置子图可见或隐藏。 | 两组都漏报全部 5 项 | 每组各报 1 项拥挤、2 项垂直和 2 项水平不对称 |
| 密度 1，两个普通窗口依次为 `[0,24][400,760]` 和 `[0,0][420,820]` | 后窗被选为主窗，缺省视口扩大到 420 × 820 dp | 指定 400 × 800 时报告后窗右越 20 dp。仅给宽度或不指定尺寸时，按首窗右、下边界得到 400 × 760 dp，最大越界为底部 60 dp |
| 密度 2.625，在 21 × 21 个相邻像素位置放置 209 × 209 px 可点击按钮 | 采入 365 个 | 按原始像素判定，采入全部 441 个。210 × 209 和 211 × 211 px 均未采入 |

底部导航要有同排、相接、横跨大部分屏宽的多个热区，且有选中项和可见内缩内容，才按普通导航控件处理共享边缘。单独的内框不能证明外框透明。测试用三项底栏验证相接时仍能检出偏心墨迹，用五项时钟底栏验证单条边改变后保留间距或重叠告警。

UIAutomator 的普通 `FrameLayout` 没有可靠的窗口角色。已知的宽、高分别约束候选窗口，截图提供两个维度。若最先出现的是小型内缩窗口，后续包围它的窗口还需匹配完整屏幕尺寸，或带有可见的应用内容、导航结构等证据，才会优先选用。证据不足时保留首个符合边界的候选。仅凭树无法区分所有窗口，也无法还原系统栏占用的未知尺寸，建议提供同帧截图或完整屏幕尺寸。

## Android 多帧尺寸

`scanMobileTarget` 加载 `extraLayers` 时，优先使用该帧 PNG 的物理尺寸。没有截图时，可在额外帧上指定 `screenWidthPx` 和 `screenHeightPx`，缺省的轴沿用首帧快照的 `screenSizePx`。首帧平铺或分层都保留原始像素尺寸，其他额外帧的尺寸不会影响后续帧。

以 1080 × 2400 px、420 dpi 为例，报告仍显示 411 × 914 dp。基准提交 `9ca59b1` 从报告尺寸反推得到 1079 × 2399 px，导致全屏主窗被排除。修复后，合成的 `PopupWindow` 无论排在主窗之前还是之后，额外帧都只提取 `action`。时钟额外帧只保留 `hint` 和 `action`，不再混入主层 7 个控件及 4 条拥挤告警。宽出 1 px 的普通窗口仍不能作为主窗。

## 用自有物理设备复验

1. 只在有授权的自有测试机、测试应用和空白数据上操作。准备无需登录的导航栏、连续列表及菜单。手动停在稳定画面，避免通知、键盘和账号信息。分别记录横竖屏、菜单开关、逻辑视口和应用实际安全区。
2. 用自己的测试工具导出同一帧的原生树。Android 使用 UIAutomator XML，`bounds="[left,top][right,bottom]"` 以物理 px 表示，密度取当前有效 dpi 除以 160。iOS 使用已授权的本地 WDA JSON/XML 或 idb JSON，`rect` 或 `frame` 使用 pt。保持主窗口、导航和浮层的父子结构。若驱动只导出前景窗口，不能据此验证跨层隔离。
3. 将上方命令中的树路径、倍率和安全区替换为本机实值。Android 使用 px 除以密度得到 dp。iOS 的倍率用于截图映射，树坐标保持 pt。仅在需要像素校验时提供同帧、同方向、未经缩放的 `--screenshot` PNG。几何复验可只传树。
4. 若要另验在线驱动，在本机完成授权和驱动配置后，使用下方对应命令。Android 指定唯一设备序列号。iOS 明确指定物理设备 UDID，确认本地 WDA 地址只转发到该设备。按需改用 `--ios-driver idb`。不要使用 `booted` 指代物理机。

```sh
out=$(mktemp -d)
node dist/interfaces/cli.js mobile --platform android --serial "${ANDROID_SERIAL:?}" \
  --screenshots never --out "$out/android-live"
node dist/interfaces/cli.js mobile --platform ios --udid "${IOS_UDID:?}" \
  --ios-driver wda --wda-url http://127.0.0.1:8100 --screenshots never --out "$out/ios-live"
```

在线采集仍会尝试读取画面，`--screenshots never` 仅控制报告截图落盘。报告可能包含设备标识、路径及界面文字，所有原始文件和报告都应留在仓库外。核对每层控件归属、坐标、越界方向及差值，记录驱动和截图是否成功。若树缺失控件或截图失败，单独标明未验证项。只分享匿名汇总，复验结束后清理本地材料。
