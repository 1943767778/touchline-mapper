# Touchline 技术架构

## 全链路数据流

```
电脑端 Electron 主进程
  ├─ 画面: scrcpy-server → adb forward → WebSocket → WebCodecs VideoDecoder → Canvas
  └─ 控制: 键鼠事件 → 映射引擎 → TLP/1 帧 → adb shell su -c → touchlined → ioctl(TwT_driver)
                                                                    └→ 失败回退 input motionevent
```

1. **连接**：`adb devices` 发现设备 → `getDeviceInfo` 读型号/ABI/分辨率 → `su -c id` 校验 root。
2. **部署**：向 `/data/local/tmp/touchline/` 推送 `touchlined`（按 ABI 选 arm64/armv7）与 `scrcpy-server`，chmod 755。**不安装 APK**。
3. **触控握手**：主进程向 helper 的 stdin 写 `HELLO` → 收 `HELLO_ACK`（带 root/driver_fd 标志）→ 写 `TOUCH_INIT` → 收 ACK 确认触摸就绪。
4. **运行**：每个触点转成 `TOUCH_DOWN/MOVE/UP` 帧（slot 取 flags bit8-11），helper 调 ioctl；同一 seq 回 `ACK`（带 errno + 耗时），主进程统计平均确认延迟。
5. **回退**：helper 异常退出或握手失败 → 自动切到 root `input motionevent`，再不行退回 shell `input`。

## TLP/1 协议

24 字节定长头（小端）：

| 偏移 | 字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | magic | 4B | `"TLP1"` |
| 4 | version | u8 | 1 |
| 5 | type | u8 | 见下 |
| 6 | flags | u16 | bit0 DRIVER_FD, bit1 OK, bit2 ROOT, bit3 TOUCH_READY, bit8-11 slot |
| 8 | seq | u32 | 请求/确认配对 |
| 12 | x | i32 | 归一化横坐标 ×1000 或像素（视消息而定） |
| 16 | y | i32 | 纵坐标 |
| 20 | payload_len | u16 | UTF-8 payload 长度 |
| 22 | reserved | u16 | 保留 |

消息类型：HELLO=1, HELLO_ACK=2, TOUCH_DOWN=3, TOUCH_MOVE=4, TOUCH_UP=5, TOUCH_INIT=6, PING=7, PONG=8, LOG=9, ERROR=10, PROBE=11, PROBE_RESULT=12, ACK=13。

编解码实现见 `electron/tlp.cjs`；安卓端 C++ 实现在 `touchlined.cpp`。

## TwT 驱动 ABI（来自用户提供的对接示例）

- **获取 fd**：`svc #0` 携带 `(0x114514, 0x1919810, 0x2778, &fd)` 调用 `__NR_reboot`；失败时扫描 `/proc/self/fd` 中指向 `anon_inode:TwT_driver` 的项。
- **ioctl**：
  - `TOUCH_INIT = _IOW('T', 6, struct touch_event_base)`
  - `TOUCH_DOWN = _IOW('T', 7, struct touch_event_base)`
  - `TOUCH_UP   = _IOW('T', 8, struct touch_event_base)`
  - `struct touch_event_base { int slot; int x; int y; }`
- 参考头文件未暴露 `TOUCH_MOVE`，移动通过重复 `TOUCH_DOWN` 更新坐标实现。`EALREADY` 视为已初始化。

详见 `android-helper/driver_abi.h`。

## 画面通道（scrcpy v5.1）

仅视频、无控制通道：启动参数 `control=false tunnel_forward=true send_dummy_byte=false send_device_meta=false cleanup=false`，`adb forward tcp:port localabstract:scrcpy_<scid>`。从 socket 解析：4 字节 fourcc `0x68323634` → 12 字节会话头（宽高，最高位标志）→ 每包 8 字节 pts/flags（bit62=config、bit61=keyframe）+ 4 字节长度 + H.264 Annex-B 负载。经本地 WebSocket 加 1 字节前缀（1=config、2=key、0=delta）推给渲染进程 WebCodecs 解码。失败回退 `adb exec-out screencap -p` 定时截图。

## 映射引擎

`src/renderer/lib/useInputEngine.js`，键位绑定用 `KeyboardEvent.code`（不受输入法/布局影响）：

- **tap**：56ms 按下—抬起脉冲
- **hold**：按下保持，抬起释放
- **wheel**：WASD 合成方向向量（支持斜向归一化），输出 DOWN→连续 MOVE→UP，半径按屏宽百分比
- **swipe**：easeInOutQuad 缓动从起点滑到终点

多键同时按住按 slot 分配；窗口 blur / 页面隐藏时自动释放全部触点，避免"卡键"。

## IPC 通道

主进程 20 个 invoke 通道与 preload 一一对应（含新增 `wifi:probe`、`wifi:enable`、`wifi:connect`）；6 个事件通道：`tl:log`、`tl:touch-status`、`tl:touch-metrics`、`tl:mirror-status`、`tl:transfer`、`tl:fullscreen`。见 `electron/main.cjs` 与 `electron/preload.cjs`。

## 无线 / 局域网投屏

面向"电脑只有一个 USB 口"的场景，投屏/触控/传输全部走 WiFi，不占用 USB：

- `getWifiIp`：从 `ip addr show wlan0` / `ifconfig` / `getprop` 读取手机局域网 IPv4
- `enableTcpip`：`adb -s <usb> tcpip 5555`，让手机在局域网开启 ADB TCP 监听
- `connectWifi`：`adb connect <ip>:<port>`，成功后 serial 形如 `192.168.1.100:5555`
- 由于所有服务（TouchService / MirrorService / pushFiles）都以 serial 为参数，无线 serial 天然复用现有链路，无需改动服务层；仅 `connectDevice` 按 serial 格式标记 `transport: 'wifi'`
- UI：连接弹窗「无线 / 局域网」Tab 提供探测 / 一键开启 / 手动 IP 连接；设置页与首页链路卡片展示该通道

流程：数据线连一次 → 一键开启无线 → 拔线 → 无线连接。手机重启后端口可能变化，重新执行一次开启即可。

## 免调试直连（AOA）

安卓伴侣 APK（`android-app/`，产物 `release/Touchline-伴侣-1.0.0.apk`）已完整实现 AOA accessory 端：

- `AndroidManifest.xml` + `accessory_filter.xml`：声明 `android.hardware.usb.accessory`（manufacturer=Touchline, model=Touchline Bridge），USB 附件插入/拔出广播拉起服务
- `UsbAccessoryReceiver`：接收 AOA 事件，启动前台服务
- `AoaChannel.java`：`UsbManager.openAccessory()` 拿 `ParcelFileDescriptor`，bulk 字节流按 TLP/1 分帧，脏字节重同步，`send()` 写帧
- `BridgeService.java`：root 检测 → 释放内置双 ABI touchlined 到 `/data/local/tmp` → `su -c` 拉起并持有 stdin/stdout → TLP 帧透传；`FILE_CHUNK` 分块写 `/sdcard/Download/Touchline`
- `Tlp1.java`：与 `electron/tlp.cjs` 对齐的 Java 编解码（24B 头 + UTF-8 payload）

桌面端默认传输仍是 ADB over USB，与 APK 共享 TLP/1 应用层协议。桌面端切入 AOA 需将传输层替换为 USB Host（Windows WinUSB/libusbK、Linux libusb）读写 accessory 端点，协议层无需改动。

构建：`cd android-app && gradle :app:assembleRelease`（需 JDK 17+、SDK platform 34、build-tools 34.0.0、Gradle 9）。APK 用项目内 debug.keystore 签名。
