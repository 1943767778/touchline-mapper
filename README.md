# Touchline 触线 · ADB 映射器

一个电脑端 + 安卓端的触控映射与文件传输工具。支持全屏镜像、键鼠映射（点击键 / 长按键 / 轮盘 / 滑动键）、TwT 内核驱动触控、以及基于 ADB 通道的文件传输。

> **浏览器预览说明**：直接用浏览器打开 `dist/index.html` 可体验完整 UI 与演示模式（内置合成游戏画面、模拟触点与延迟数据）。连接真实设备、驱动桥接、scrcpy 视频流需要在 Electron 中运行。

---

## 一、快速开始

### 演示模式（无需设备）

浏览器打开 `dist/index.html`，或执行：

```bash
npm install
npm run dev      # Vite 开发预览
npm run build    # 构建单文件 dist/index.html
npm start        # 启动 Electron 桌面端
```

进入后默认是演示设备 `Aurora X`，可以：

- 首页直接鼠标点击 / 拖动手机画面，查看触点可视化
- 侧栏「键位」编辑键位、绑定按键、拖动轮盘与滑动键
- 「进入全屏镜像」后按 `F8` 切换游戏模式，`WASD` 驱动轮盘、`Space` 跳跃，`Esc` 退出
- 「传输」页生成示例传输队列，「日志」页运行完整自检

### 连接真实设备

1. 用数据线连接手机，手机端**授权 root**
2. 若未开启 ADB 调试：当前版本走 ADB 通道，需要在开发者选项中开启 USB 调试（见下方「免调试说明」）
3. 桌面端点击右上角「连接真实设备」→ 选择设备 → 连接
4. 连接时会自动向 `/data/local/tmp/touchline/` 推送 `touchlined` 桥接器与 `scrcpy-server`，**不需要安装 APK**

### 无线 / 局域网连接（免占 USB 口，解决只有一个 USB 口的问题）

如果你的电脑只有一个 USB 口（插了手机就没法用鼠标），用无线模式：

1. 先用数据线连接一次手机（授权 USB 调试）。
2. 打开「连接真实设备 → 无线 / 局域网」标签页。
3. 点「探测 Wi-Fi 地址」读取手机 IP，然后点「一键开启无线」——底层执行 `adb tcpip 5555`。
4. **拔掉数据线**，把 USB 口留给鼠标。
5. 在同一标签页点「无线连接」，或手动输入 `手机IP:5555` 连接。

之后投屏（scrcpy H.264）、触控（TLP/1）、文件传输全部走局域网 WiFi，不再占用 USB。实现位于 `electron/adb.cjs` 的 `getWifiIp / enableTcpip / connectWifi` 与 `electron/main.cjs` 的 `wifi:probe / wifi:enable / wifi:connect` IPC。注意：手机重启后无线调试端口可能变化，重新用数据线执行一次「一键开启无线」即可；对战级低延迟场景仍推荐 USB 直连。

### 无线调试配对（Android 11+，完全免数据线）

上面的「一键开启无线」仍需数据线连一次。若电脑 USB 口被占用、数据线接触不良，可用 Android 11+ 的**无线调试配对**，全程不插线：

1. 手机：设置 → 开发者选项 → **无线调试** → 开启，点「**使用配对码配对设备**」，记下弹出的 IP、端口和 6 位配对码。
2. 电脑端「连接真实设备 → 无线 / 局域网 → 无线调试配对」，填入 IP、配对端口、配对码，点「配对」——底层执行 `adb pair IP:端口 配对码`。
3. 配对成功后，回到手机「无线调试」主界面查看**连接端口**（通常与配对端口不同），填入下方「无线连接」的端口，点连接即可。

实现：`electron/adb.cjs` 的 `pairWifi`、`electron/main.cjs` 的 `wifi:pair` IPC。

### 「仅充电」时显示无设备怎么办？

「仅充电」**本身有时并不影响 ADB**，但很多机型在该模式下不会重新枚举 ADB 数据通道，加上数据线/授权等因素，容易显示无设备。连接弹窗的空态已内置分步诊断，按顺序排查：

1. USB 用途从「仅充电」切到「传输文件 / MTP」再切回来，让系统重新枚举；
2. 换一根确认支持**数据传输**的原装线（很多线只能充电）；
3. 开发者选项里关开一次「USB 调试」，解锁手机重新插拔并点「允许」；
4. 重启 ADB 服务（`adb kill-server && adb start-server`）或重启软件；
5. 台式机换主板后置 USB 口。

若 USB 口只有一个或始终不稳定，直接用上面的**无线调试配对**，绕过数据线。

---

## 二、功能与实现

| 能力 | 实现 |
| --- | --- |
| **画面通道** | scrcpy-server v5.1（仅视频，无控制通道）→ 本地 WebSocket → WebCodecs `VideoDecoder` 解码 H.264。失败自动回退 `adb exec-out screencap -p` 截图（约 3 fps） |
| **触控后端** | 三级：`driver`（TwT 内核驱动）→ `fallback`（root 下 `input motionevent`）→ `shell input`。设置页可选 auto / driver / root / shell |
| **内核驱动 ABI** | `svc #0` 传 `(0x114514, 0x1919810, 0x2778, &fd)` 调 `__NR_reboot` 获取 anon fd，失败时扫描 `/proc/self/fd` 中 `anon_inode:TwT_driver`；ioctl `TOUCH_INIT(_IOW('T',6))` / `TOUCH_DOWN(7)` / `TOUCH_UP(8)`，`struct touch_event_base { int slot; int x; int y; }` |
| **自研协议** | TLP/1，24 字节定长头 + UTF-8 payload，跑在 `adb shell su -c` 的 stdin/stdout 上：HELLO / HELLO_ACK / TOUCH_* / PROBE / PROBE_RESULT / PING / PONG / ACK / LOG / ERROR。ACK 携带 errno 与耗时统计 |
| **文件传输** | `adb push` 到 `/sdcard/Download/Touchline`，从 stderr 解析进度；协议层保留 TLP/1 扩展位 |
| **键位映射** | 基于 `KeyboardEvent.code`，支持 tap（56ms 脉冲）、hold（按下保持）、wheel（WASD 合成虚拟轮盘，支持斜向）、swipe（缓动滑动）；多键同时按住按 slot 区分，窗口失焦自动释放 |
| **UI** | 深色玻璃拟态 + Bento Grid + 荧光绿强调色，Manrope 字体，支持「降低动态效果」 |

### 键位操作

- **点击键 / 长按键**：在右侧检查器点击「触发键」后按键盘任意键完成绑定
- **轮盘**：绑定上/下/左/右四个方向键，调整半径与圆心；同时按两个方向为斜向
- **滑动键**：拖动起点/终点或用滑块调整，设置 duration，适合转视角 / 切枪

### 驱动自检

「日志」页右侧提供完整自检：Root 权限 → TwT_driver FD → touchlined 桥接器 → TOUCH_INIT，以及探测驱动、初始化触摸、发送测试触点、切换触摸模式（0/1）。

**所有检测只写日志，不代替你判断驱动是否可用** —— 日志保存为终端风格，可按 scope 过滤（驱动 / 触控 / 视频 / 传输 / 系统）。

---

## 三、目录结构

```
touchline/
├─ dist/index.html                  # 单文件前端，可直接浏览器预览
├─ electron/
│  ├─ main.cjs                      # Electron 主进程、IPC、窗口与设置持久化
│  ├─ preload.cjs                   # contextBridge 安全桥
│  ├─ adb.cjs                       # ADB 定位、设备解析、设备信息
│  ├─ tlp.cjs                       # TLP/1 帧编解码
│  ├─ touch-service.cjs             # 触控后端、TLP 握手、驱动探测、回退
│  └─ mirror-service.cjs            # scrcpy 视频服务、WebSocket 推流、截图回退
├─ android-helper/
│  ├─ driver_abi.h                  # TwT 驱动 ABI（svc #0 + /proc/self/fd 扫描）
│  ├─ touchlined.cpp                # 安卓端 root 桥接器（TLP/1 ↔ ioctl）
│  ├─ fallback.sh                   # input motionevent 回退脚本
│  └─ build-ndk.sh                  # NDK 交叉编译脚本
├─ resources/
│  ├─ bin/touchlined-arm64-v8a      # 已编译 arm64 桥接器
│  ├─ bin/touchlined-armeabi-v7a    # 已编译 armv7 桥接器
│  └─ scrcpy-server-v5.1            # scrcpy v5.1 server jar
├─ src/renderer/                    # React 前端（6 个页面 + 镜像层 + 映射引擎）
└─ tests/                           # Node 单元测试
```

---

## 四、安装包与 AOA 免调试直连

`release/` 目录提供可直接安装的产物：

| 产物 | 平台 | 说明 |
| --- | --- | --- |
| `Touchline-1.0.0-x64.exe` | Windows | NSIS 安装器，双击安装，x64 |
| `Touchline-伴侣-1.0.0.apk` | Android 5.0+ | 伴侣应用，root 授权 + AOA 免调试传输 + 桥接器部署 |
| `Touchline 触线-1.0.0.AppImage` | Linux | 免安装，赋可执行权限后直接运行 |
| `touchline_1.0.0_amd64.deb` | Linux | Debian/Ubuntu 安装包 |

### APK 伴侣应用（免开发者选项传输的关键）

安装 APK 后：

1. 打开应用，点「检测 Root」确认手机已授权 root（Magisk / SuperSU 等）。检测最多等待 20 秒，超时会明确提示去授权弹窗点「允许」，不会无限卡住。
2. 点「启动桥接」—— 界面上的**进度条 + 分步日志**会实时显示：①服务就绪 → ②请求 Root 授权 → ③选择架构/部署 → ④写入 touchlined → ⑤拉起守护进程 → ⑥就绪。每一步都有百分比和文字说明，卡在哪一步一眼可见，不用再猜「是慢还是坏了」。应用会把内置的两个 ABI 的 `touchlined` 释放到 `/data/local/tmp/touchline/`，以 root 拉起守护进程
3. 用数据线连接电脑。**APK 声明了 AOA accessory 接口**（`res/xml/accessory_filter.xml`，manufacturer=Touchline / model=Touchline Bridge），当电脑端以 USB Host 发起 AOA 握手时，系统会把附件插入事件发给本应用，应用自动进入 accessory 模式
4. accessory 模式下的 bulk 端点字节流承载 TLP/1 帧，实现**不开 USB 调试的数据传输**：触控事件透传给内核驱动，文件通过 `FILE_CHUNK` 帧写入 `/sdcard/Download/Touchline`

APK 内置能力：
- **AOA 通道** (`AoaChannel.java`)：`UsbManager.openAccessory()` + `ParcelFileDescriptor` 读写，字节流按 TLP/1 分帧，带脏字节重同步
- **内核驱动桥接** (`BridgeService.java`)：root 部署 touchlined，持有其 stdin/stdout 做 TLP 透传，支持 HELLO / PING / PROBE / TOUCH_* / ACK；`ACTION_PROGRESS` 分步广播（步骤/百分比/详情）+ `ACTION_BOOTSTRAP` 显式启动；所有 `su` 调用带超时，授权等待不再无限阻塞
- **文件接收**：`FILE_CHUNK` 分块（Base64）写入下载目录，带进度 ACK
- **前台服务** + 广播接收器：开机/插线自动拉起，状态实时显示

### 电脑端与 APK 的配合边界

桌面端当前默认走 **ADB over USB**（`electron/adb.cjs`），与 APK 的 AOA 通道共享同一套 TLP/1 应用层协议。AOA 通道已在 APK 端完整实现；桌面端要切入 AOA 需把传输层从 ADB 换成 USB Host/libusb 读写（Windows 上用 WinUSB/libusbK 驱动 accessory 设备）。这部分协议层代码在 APK 中已就绪，桌面端切换属于传输层适配工作。

### 从源码构建 APK

```bash
# 需要 JDK 17+、Android SDK（platform 34 + build-tools 34.0.0）、Gradle 9
cd android-app
# 在 local.properties 写入 sdk.dir=/path/to/android-sdk
gradle :app:assembleRelease
# 产物：app/build/outputs/apk/release/app-release.apk
```

APK 使用项目内的 `debug.keystore` 签名（便于直接安装调试）。正式发布请替换为自己的发布密钥。

---

## 五、编译安卓桥接器

```bash
export ANDROID_NDK_HOME=/path/to/android-ndk-r27c
bash android-helper/build-ndk.sh
# 产物写入 resources/bin/touchlined-arm64-v8a 与 touchlined-armeabi-v7a
```

桥接器为静态链接 C++17 PIE 可执行文件，运行时由 `su -c` 拉起，监听 stdin 的 TLP/1 帧，stdout 只输出二进制帧，日志全部走 stderr。

---

## 六、测试

```bash
npm test                 # 10 项单元测试（TLP/1 编解码往返/分片/脏数据、ADB 解析、键位结构）
```

验证结果（2026-12-18）：

- **单元测试**：10/10 通过
- **浏览器交互**：25 项断言全部通过（首页触点、键位增删改/绑定/拖动、轮盘、F8 游戏模式、Esc 退出、驱动自检、示例传输、日志过滤），0 控制台报错
- **Electron 启动**：主进程模块加载、渲染页挂载、IPC 契约（17 个 invoke 通道 + 6 个事件通道一一对应）全部通过
- **打包**：Linux AppImage + deb 均成功产出，资源（scrcpy-server + 双 ABI 桥接器）完整打包，产物可启动

## 六·补充、打包成可安装应用

已配置 `electron-builder`，可打出 Windows / macOS / Linux 安装包：

```bash
npm run dist       # 按当前平台打包
npm run dist:win   # Windows: NSIS 安装包 + 便携版
npm run dist:mac   # macOS: dmg + zip
npm run dist:linux # Linux: AppImage + deb
```

产物输出到 `release/`。`resources/` 目录（scrcpy-server 与两个 ABI 的 touchlined）会作为 `extraResources` 完整打入安装包，主进程自动从 `process.resourcesPath/resources` 读取，无需用户额外放置文件。

---

## 七、发布与自动更新

- 电脑端与安卓伴侣通过同一套 GitHub Releases + 前缀代理（内置 `ghgo.de5.net` / 自定义 / 直连）检查更新。
- 安卓伴侣在「软件更新」卡片可检查、下载、安装 APK，支持代理测速与过期包清理。
- **硬性约定：每次代码改动都必须升版本号、重建全部产物，并把 exe / latest.yml / APK 三个资产上传到最新 Release**，否则客户端会一直停在旧版本。完整步骤见 [`docs/RELEASE_PROCESS.md`](docs/RELEASE_PROCESS.md)。

---

## 八、已知边界

- 浏览器预览无 ADB / root / 文件系统访问能力，仅演示模式完整可用
- 内核驱动触控依赖设备已存在 `TwT_driver` 且 root 授权；无驱动时自动回退到 `input motionevent`
- scrcpy v5.1 协议随版本变化，server 与客户端版本需保持一致（当前锁定 v5.1）
- 文件传输目录固定为 `/sdcard/Download/Touchline`
