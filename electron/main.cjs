'use strict';

const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  resolveAdb, run, parseDevices, getDeviceInfo,
  getWifiIp, enableTcpip, connectWifi, disconnectWifi, pairWifi,
  listMdnsServices, discoverPairTarget, discoverConnectTarget, findWifiDevice, scanLanDevices,
} = require('./adb.cjs');
const { TouchService } = require('./touch-service.cjs');
const { MirrorService, SCRCPY_VERSION } = require('./mirror-service.cjs');
const {
  setupUpdater, scheduleSilentCheck, checkForUpdates,
  downloadUpdate, installUpdate, revealDownload, getStatus: getUpdateStatus,
  testProxies, getProxyConfig, cleanupStalePackages,
} = require('./updater.cjs');

const IS_DEV = !app.isPackaged;
const DEFAULT_SETTINGS = {
  adbPath: '',
  touchBackend: 'auto',
  touchMode: 0,
  videoMaxSize: 1280,
  maxFps: 60,
  reduceMotion: false,
  updateProxyMode: 'builtin',   // builtin | custom | direct
  updateProxyUrl: '',           // 自定义代理 URL 前缀
};

let win = null;
let adb = { found: false, path: '', version: '' };
let resourcesPath = '';
let settings = { ...DEFAULT_SETTINGS };
let touchService = null;
let mirrorService = null;
let connected = null; // { serial, info, touch, mirror }
let connecting = false;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    Object.assign(settings, DEFAULT_SETTINGS, raw || {});
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.warn('save settings failed', e.message);
  }
}

function send(channel, data) {
  if (win && !win.isDestroyed()) {
    try { win.webContents.send(channel, data); } catch {}
  }
}

function appLog(level, scope, msg) {
  const line = `[${scope}] ${msg}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
  send('tl:log', { ts: Date.now(), level, scope, msg: String(msg) });
}

function resolveResources() {
  const candidates = [
    path.join(process.resourcesPath || '', 'resources'),
    path.join(__dirname, '..', 'resources'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(path.join(p, 'scrcpy-server-v' + SCRCPY_VERSION))) return p;
  }
  return path.join(__dirname, '..', 'resources');
}

function envInfo() {
  return {
    adb: { found: adb.found, path: adb.path, version: adb.version },
    resourcesPath,
    helper: {
      arm64: fs.existsSync(path.join(resourcesPath, 'bin', 'touchlined-arm64-v8a')),
      armv7: fs.existsSync(path.join(resourcesPath, 'bin', 'touchlined-armeabi-v7a')),
    },
    scrcpyServer: fs.existsSync(path.join(resourcesPath, `scrcpy-server-v${SCRCPY_VERSION}`)),
    scrcpyVersion: SCRCPY_VERSION,
  };
}

async function refreshAdb(logMissing = false) {
  adb = await resolveAdb({
    customPath: settings.adbPath,
    resourcesPath,
    appPath: app.getAppPath(),
    log: logMissing ? (m) => appLog('warn', 'adb', m) : null,
  });
  if (adb.found) appLog('ok', 'adb', `ADB 就绪：${adb.path} · ${adb.version}`);
  return adb;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 940,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: '#090b10',
    title: 'Touchline 触线',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
  });
  win.on('enter-full-screen', () => send('tl:fullscreen', { value: true }));
  win.on('leave-full-screen', () => send('tl:fullscreen', { value: false }));
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

async function listDevices() {
  if (!adb.found) await refreshAdb(true);
  if (!adb.found) {
    return {
      ok: false,
      devices: [],
      error: '未找到 adb。请安装 Android platform-tools 并加入 PATH，或在「设置 → ADB 路径」中指定可执行文件。',
      env: envInfo(),
    };
  }
  const res = await run(adb.path, ['devices', '-l'], { timeout: 10000 });
  const devices = res.ok ? parseDevices(res.stdout) : [];
  return {
    ok: res.ok,
    devices,
    error: res.ok ? '' : (res.stderr || res.error || 'adb devices 执行失败').trim(),
    env: envInfo(),
  };
}

async function stopConnected(logIt = true) {
  if (mirrorService) {
    try { await mirrorService.stop(); } catch {}
    mirrorService = null;
  }
  if (touchService) {
    try { touchService.stop(); } catch {}
    touchService = null;
  }
  if (connected && logIt) appLog('info', 'adb', `已断开 ${connected.info.brand} ${connected.info.model}`);
  connected = null;
}

async function connectDevice(serial) {
  if (connecting) return { ok: false, error: '正在连接中，请稍候' };
  connecting = true;
  try {
    await stopConnected(false);
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb，无法通过 ADB 通道连接' };
    if (!serial) {
      const list = await listDevices();
      const first = (list.devices || []).find((d) => d.state === 'device');
      if (!first) return { ok: false, error: '未发现已授权的 USB 设备' };
      serial = first.serial;
    }
    const list = await run(adb.path, ['devices', '-l'], { timeout: 10000 });
    const dev = parseDevices(list.stdout).find((d) => d.serial === serial);
    if (!dev) return { ok: false, error: `未找到设备 ${serial}，请确认数据线已连接` };
    if (dev.state === 'unauthorized') {
      return { ok: false, error: '设备尚未授权：请在手机弹窗中允许 USB 调试，然后重新连接' };
    }
    if (dev.state !== 'device') return { ok: false, error: `设备状态异常（${dev.state}）` };

    appLog('info', 'adb', `正在连接 ${serial}…`);
    const info = await getDeviceInfo(adb.path, serial);
    appLog('ok', 'adb', `设备信息：${info.brand} ${info.model} · Android ${info.release} (API ${info.sdk}) · ${info.width}×${info.height} · ${info.abi}`);

    const ts = new TouchService({
      adbPath: adb.path,
      serial,
      info,
      settings: { ...settings },
      resourcesPath,
      log: appLog,
    });
    ts.on('status', (s) => send('tl:touch-status', s));
    ts.on('metrics', (m) => send('tl:touch-metrics', m));
    const touchStatus = await ts.setup();

    const ms = new MirrorService({
      adbPath: adb.path,
      serial,
      info,
      settings: { ...settings },
      resourcesPath,
      log: appLog,
    });
    ms.on('status', (s) => {
      if (s.mode === 'failed') send('tl:mirror-status', s);
    });
    const mirror = await ms.start();

    touchService = ts;
    mirrorService = ms;
    connected = { serial, info, touch: touchStatus, mirror };
    appLog(
      'ok',
      'adb',
      `连接完成：触控后端=${touchStatus.backend === 'driver' ? 'TwT 驱动' : touchStatus.backend === 'fallback' ? 'input 回退' : '无'}；画面通道=${mirror.mode === 'scrcpy' ? 'scrcpy v' + SCRCPY_VERSION : 'screencap 截图'}`
    );
    return {
      ok: true,
      serial,
      device: {
        ...info,
        root: ts.root,
        backend: touchStatus.backend,
        transport: /^\d{1,3}(\.\d{1,3}){3}:/.test(serial) ? 'wifi' : 'usb',
        videoMode: mirror.mode,
        wsUrl: mirror.wsUrl || '',
        videoWidth: mirror.width || info.width,
        videoHeight: mirror.height || info.height,
      },
      touch: touchStatus,
      mirror: { mode: mirror.mode, wsUrl: mirror.wsUrl || '', error: mirror.error || '' },
    };
  } catch (e) {
    appLog('error', 'adb', `连接失败：${e.message}`);
    await stopConnected(false);
    return { ok: false, error: e.message || String(e) };
  } finally {
    connecting = false;
  }
}

async function pushFiles(paths) {
  if (!connected || !adb.found) return { ok: false, error: '请先通过 USB 连接手机' };
  const destDir = '/sdcard/Download/Touchline';
  await run(adb.path, ['-s', connected.serial, 'shell', 'mkdir', '-p', destDir], { timeout: 8000 });
  const results = [];
  for (const file of paths || []) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const name = path.basename(file);
    let size = 0;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) throw new Error('不是文件');
      size = st.size;
    } catch (e) {
      send('tl:transfer', { id, name, status: 'error', progress: 0, size: 0, error: e.message });
      results.push({ ok: false, name, error: e.message });
      continue;
    }
    appLog('info', 'transfer', `开始推送 ${name}（${(size / 1024 / 1024).toFixed(2)} MB）→ ${destDir}/`);
    send('tl:transfer', { id, name, status: 'start', progress: 0, size });
    const code = await new Promise((resolve) => {
      const child = spawn(adb.path, ['-s', connected.serial, 'push', file, `${destDir}/${name}`], { windowsHide: true });
      const onData = (buf) => {
        const text = buf.toString();
        const matches = [...text.matchAll(/\[\s*(\d+)%\]/g)];
        if (matches.length) {
          const pct = Number(matches[matches.length - 1][1]);
          send('tl:transfer', { id, name, status: 'progress', progress: pct, size });
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (e) => {
        appLog('error', 'transfer', `${name} 推送失败：${e.message}`);
        resolve(-1);
      });
      child.on('close', (c) => resolve(c));
    });
    if (code === 0) {
      send('tl:transfer', { id, name, status: 'done', progress: 100, size });
      appLog('ok', 'transfer', `${name} 已保存到 ${destDir}/${name}`);
      results.push({ ok: true, name, dest: `${destDir}/${name}` });
    } else {
      send('tl:transfer', { id, name, status: 'error', progress: 0, size, error: `adb push 退出码 ${code}` });
      appLog('error', 'transfer', `${name} 推送失败（adb push code=${code}）`);
      results.push({ ok: false, name, error: `adb push 退出码 ${code}` });
    }
  }
  return { ok: results.every((r) => r.ok), results, destDir };
}

function registerIpc() {
  ipcMain.handle('app:info', async () => {
    if (!adb.found) await refreshAdb(false);
    return {
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
      settings: { ...settings },
      env: envInfo(),
    };
  });

  ipcMain.handle('settings:set', async (_e, patch) => {
    const allowed = Object.keys(DEFAULT_SETTINGS);
    for (const key of allowed) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, key)) settings[key] = patch[key];
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'adbPath')) {
      adb = { found: false, path: '', version: '' };
      await refreshAdb(true);
    }
    saveSettings();
    return { ok: true, settings: { ...settings }, env: envInfo() };
  });

  ipcMain.handle('adb:devices', async () => listDevices());
  ipcMain.handle('device:connect', async (_e, { serial }) => connectDevice(serial));
  ipcMain.handle('device:disconnect', async () => {
    const wasWifi = connected && /^\d{1,3}(\.\d{1,3}){3}:/.test(connected.serial || '');
    const serial = connected && connected.serial;
    await stopConnected(true);
    // 注意：不主动 adb disconnect，保留配对便于下次快速重连；仅断开本软件的服务
    return { ok: true, wifi: wasWifi, serial };
  });

  // ---- 无线（局域网）连接 ----

  // 扫描局域网：基于已 USB 连接的设备，读取其 Wi-Fi IP
  ipcMain.handle('wifi:probe', async () => {
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };
    const list = await run(adb.path, ['devices', '-l'], { timeout: 10000 });
    const usb = parseDevices(list.stdout).find((d) => d.state === 'device');
    if (!usb) return { ok: false, error: '未发现已授权的 USB 设备。请先用数据线连接一次以开启无线。' };
    const ip = await getWifiIp(adb.path, usb.serial);
    if (!ip) return { ok: false, error: '未能读取手机 Wi-Fi IP，请确认手机与电脑在同一局域网、已连接 Wi-Fi。' };
    appLog('ok', 'wifi', `发现设备 Wi-Fi 地址：${ip}（当前 USB：${usb.serial}）`);
    return { ok: true, ip, usbSerial: usb.serial };
  });

  // 一键开启无线：对 USB 设备执行 tcpip，然后连接其 Wi-Fi 地址
  ipcMain.handle('wifi:enable', async (_e, { port } = {}) => {
    const tcpPort = Number(port) || 5555;
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };
    const list = await run(adb.path, ['devices', '-l'], { timeout: 10000 });
    const usb = parseDevices(list.stdout).find((d) => d.state === 'device');
    if (!usb) return { ok: false, error: '未发现已授权的 USB 设备' };
    appLog('info', 'wifi', `正在为 ${usb.serial} 开启无线调试（端口 ${tcpPort}）…`);
    const ip = await getWifiIp(adb.path, usb.serial);
    const tcp = await enableTcpip(adb.path, usb.serial, tcpPort);
    if (!ip || !tcp.ok) {
      return { ok: false, error: `开启失败：${!ip ? '未获取到 Wi-Fi IP' : tcp.raw || 'tcpip 命令失败'}` };
    }
    appLog('ok', 'wifi', `无线调试已开启：${ip}:${tcpPort}。现在可以拔掉数据线。`);
    return { ok: true, ip, port: tcpPort, target: `${ip}:${tcpPort}` };
  });

  // 直接用 IP:端口连接（设备已开启无线调试的场景）
  ipcMain.handle('wifi:connect', async (_e, { host, port } = {}) => {
    const h = String(host || '').trim();
    const p = Number(port) || 5555;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return { ok: false, error: '请输入正确的 IP 地址' };
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };
    appLog('info', 'wifi', `正在连接 ${h}:${p}…`);
    const res = await connectWifi(adb.path, h, p);
    appLog(res.ok ? 'ok' : 'warn', 'wifi', res.ok ? `已连接无线设备 ${h}:${p}` : `无线连接失败：${res.raw}`);
    if (!res.ok) return { ok: false, error: res.raw || '无法连接，请确认 IP 正确、设备已开启无线调试且在同一局域网' };
    return await connectDevice(res.serial);
  });

  // 扫描局域网中已开启固定端口（默认 5555）的设备 —— 配合手机端「开启固定端口」
  ipcMain.handle('wifi:scanLan', async (_e, { port } = {}) => {
    const p = Number(port) || 5555;
    appLog('info', 'wifi', `正在扫描局域网开放 ${p} 端口的设备…`);
    const res = await scanLanDevices(p);
    if (!res.ok) {
      appLog('warn', 'wifi', `局域网扫描失败：${res.raw}`);
      return { ok: false, error: res.raw, subnets: res.subnets, hosts: [] };
    }
    appLog('ok', 'wifi', res.raw);
    return { ok: true, hosts: res.hosts, subnets: res.subnets, port: p, raw: res.raw };
  });

  // 扫描 mDNS：自动发现配对服务的 IP:端口（用户在手机上只需给出配对码）
  ipcMain.handle('wifi:discover', async () => {
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };
    const res = await listMdnsServices(adb.path);
    const pairs = res.services.filter((s) => s.type === 'pairing');
    const connects = res.services.filter((s) => s.type === 'connect');
    appLog('info', 'wifi', `mDNS 扫描：配对服务 ${pairs.length} 个，连接服务 ${connects.length} 个`);
    return {
      ok: res.ok, pairs, connects,
      pair: pairs[0] || null,
      connect: connects[0] || null,
      raw: res.raw,
    };
  });

  // 配对后自动连接：优先用 mDNS 发现的连接端口，其次用 adb devices 里已授权的无线设备
  ipcMain.handle('wifi:autoConnect', async (_e, { host } = {}) => {
    const h = String(host || '').trim();
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };

    // 1) 尝试 mDNS 发现连接端口（Android 11+ 配对成功后设备会广播 adb-tls-connect）
    let disc = await discoverConnectTarget(adb.path, h);
    let target = disc.ok ? disc.target : '';
    let source = disc.ok ? 'mDNS' : '';

    // 2) 回退：从 adb devices 里找已授权的无线设备
    if (!target) {
      const found = await findWifiDevice(adb.path, h);
      if (found.ok) { target = found.target; source = '设备列表'; }
    }

    if (!target) {
      return {
        ok: false, auto: true, host: h,
        error: '配对成功，但暂未发现连接端口。请在手机「无线调试」主界面查看 IP 与端口后手动连接。',
      };
    }

    appLog('info', 'wifi', `自动发现连接端口（${source}）：${target}`);
    const conn = await connectWifi(adb.path, target.split(':')[0], Number(target.split(':')[1]));
    if (!conn.ok) return { ok: false, auto: true, host: h, target, error: conn.raw || '自动连接失败' };
    appLog('ok', 'wifi', `自动连接成功：${target}`);
    return await connectDevice(conn.serial);
  });

  // Android 11+ 无线调试配对（adb pair）——完全免 USB 数据线
  ipcMain.handle('wifi:pair', async (_e, { host, port, code } = {}) => {
    const h = String(host || '').trim();
    const p = Number(port) || 0;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return { ok: false, error: '请输入正确的 IP 地址' };
    if (!p) return { ok: false, error: '请输入配对端口号' };
    if (!adb.found) await refreshAdb(true);
    if (!adb.found) return { ok: false, error: '未找到 adb' };
    appLog('info', 'wifi', `正在配对无线调试 ${h}:${p}…`);
    const res = await pairWifi(adb.path, h, p, code);
    appLog(res.ok ? 'ok' : 'warn', 'wifi', res.ok ? `配对成功：${h}:${p}` : `配对失败：${res.raw}`);
    if (!res.ok) return { ok: false, error: res.raw || '配对失败，请确认 IP、端口与 6 位配对码正确' };
    // 配对成功后自动发现连接端口并连接（用户不再需要手动输入一遍端口）
    // mDNS 广播可能需要几百毫秒才出现，做一次短重试。
    let autoRes = null;
    for (let i = 0; i < 3 && !autoRes; i++) {
      const disc = await discoverConnectTarget(adb.path, h);
      const found = disc.ok ? disc : await findWifiDevice(adb.path, h);
      if (!found.ok) { await new Promise((r) => setTimeout(r, 600)); continue; }
      const target = found.target;
      appLog('info', 'wifi', `配对成功，自动发现连接端口：${target}`);
      const conn = await connectWifi(adb.path, target.split(':')[0], Number(target.split(':')[1]));
      if (conn.ok) {
        appLog('ok', 'wifi', `配对后自动连接成功：${target}`);
        autoRes = await connectDevice(conn.serial);
        if (autoRes && autoRes.ok) return { ...autoRes, autoConnected: true, connectTarget: target };
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    // 自动连接未成功：回传给界面，让用户手动填入连接端口（兜底）
    return { ok: true, paired: true, host: h, autoFailed: true, raw: res.raw,
      error: '配对成功，但暂未自动发现连接端口。可在下方手动填入「无线调试」主界面显示的连接端口。' };
  });

  ipcMain.handle('touch:send', async (_e, evt) => {
    if (!touchService) return { ok: false };
    try {
      const ok = await touchService.send(evt.action, evt.x, evt.y, evt.slot || 0);
      return { ok };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('touch:key', async (_e, { code }) => {
    if (!touchService) return { ok: false };
    return { ok: await touchService.keyevent(code) };
  });

  ipcMain.handle('touch:status', async () => (touchService ? touchService.getStatus() : null));

  ipcMain.handle('touch:probe', async () => {
    if (!touchService) return { ok: false, lines: ['尚未连接设备'], flags: 0, driverFd: -1 };
    appLog('info', 'driver', '开始 TwT 驱动连通性探测（MY_CALL → /proc/self/fd 回退）…');
    const res = await touchService.probeDriver();
    for (const line of res.lines) appLog('info', 'driver', `probe | ${line}`);
    appLog(res.driverFd >= 0 ? 'ok' : 'warn', 'driver', res.driverFd >= 0 ? `探测完成：TwT_driver 已连接，fd=${res.driverFd}` : '探测完成：未发现 TwT_driver');
    send('tl:touch-status', touchService.getStatus());
    return res;
  });

  ipcMain.handle('touch:init', async (_e, { mode }) => {
    if (!touchService) return { ok: false, message: '尚未连接设备' };
    appLog('info', 'driver', `执行 TOUCH_INIT（模式 ${mode}）…`);
    const res = await touchService.driverInit(Number(mode));
    appLog(res.ok ? 'ok' : 'warn', 'driver', res.message);
    send('tl:touch-status', touchService.getStatus());
    return res;
  });

  ipcMain.handle('touch:test', async (_e, coords) => {
    if (!touchService) return { ok: false };
    const nx = typeof coords?.x === 'number' ? coords.x : 0.5;
    const ny = typeof coords?.y === 'number' ? coords.y : 0.5;
    appLog('info', 'touch', `发送测试触点 (${nx.toFixed(3)}, ${ny.toFixed(3)})，后端=${touchService.backend}`);
    const ok = await touchService.testTouch(nx, ny);
    appLog(ok ? 'ok' : 'warn', 'touch', ok ? '测试触点已发送（DOWN → 80ms → UP）' : '测试触点发送失败');
    return { ok };
  });

  ipcMain.handle('mirror:fallback', async () => {
    if (!mirrorService || !connected) return { ok: false, error: '未连接' };
    const res = await mirrorService.fallback();
    connected.mirror = { mode: res.mode, wsUrl: '' };
    return { ok: true, ...res };
  });

  let frameErrorLogged = 0;
  ipcMain.handle('mirror:frame', async () => {
    if (!mirrorService || !connected) return { ok: false, error: '未连接' };
    try {
      const frame = await mirrorService.grabFrame();
      return { ok: true, ...frame };
    } catch (e) {
      const now = Date.now();
      if (now - frameErrorLogged > 6000) {
        frameErrorLogged = now;
        appLog('warn', 'video', `截图镜像失败：${e.message}`);
      }
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('transfer:pick', async () => {
    if (!connected) return { ok: false, canceled: true, error: '请先连接手机' };
    const res = await dialog.showOpenDialog(win, {
      title: '选择要发送到手机的文件',
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    return pushFiles(res.filePaths);
  });

  ipcMain.handle('transfer:push', async (_e, { paths }) => {
    if (!connected) return { ok: false, error: '请先连接手机' };
    return pushFiles(paths || []);
  });

  // 通用路径选择：供「进入文件夹 / 输入路径」二选一使用
  ipcMain.handle('system:pickPath', async (_e, { kind = 'file' } = {}) => {
    const properties = kind === 'folder' ? ['openDirectory'] : ['openFile'];
    const res = await dialog.showOpenDialog(win, {
      title: kind === 'folder' ? '选择 platform-tools 文件夹' : '选择 adb 可执行文件',
      properties,
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    let picked = res.filePaths[0];
    // 选择文件夹时，若文件夹内直接含 adb，则自动补全到可执行文件
    if (kind === 'folder') {
      const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
      const direct = path.join(picked, exe);
      if (fs.existsSync(direct)) picked = direct;
    }
    return { ok: true, path: picked };
  });

  ipcMain.handle('window:fullscreen', async (_e, { value }) => {
    if (!win) return { value: false };
    win.setFullScreen(Boolean(value));
    return { value: win.isFullScreen() };
  });

  ipcMain.handle('window:control', async (_e, { action }) => {
    if (!win) return { ok: false };
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
    return { ok: true };
  });

  // ---- 云更新（GitHub Releases）----
  ipcMain.handle('update:check', async () => {
    appLog('info', 'update', '检查更新…');
    const res = await checkForUpdates();
    if (!res.ok) appLog('warn', 'update', `检查更新不可用：${res.error}`);
    else if (res.available) appLog('ok', 'update', `发现新版本 ${res.latest}（当前 ${res.currentVersion}）`);
    else appLog('info', 'update', `已是最新版本 ${res.currentVersion}`);
    return res;
  });
  ipcMain.handle('update:download', async () => {
    appLog('info', 'update', '开始下载更新…');
    const res = await downloadUpdate();
    if (!res.ok) appLog('error', 'update', `下载失败：${res.error}`);
    return res;
  });
  ipcMain.handle('update:install', async () => {
    appLog('info', 'update', '安装更新并重启…');
    return installUpdate();
  });
  ipcMain.handle('update:reveal', async () => revealDownload());
  ipcMain.handle('update:status', async () => getUpdateStatus());
  // 代理配置读取 / 连通性测速 / 手动清理无用更新包
  ipcMain.handle('update:proxy', async () => getProxyConfig());
  ipcMain.handle('update:proxyTest', async () => {
    appLog('info', 'update', '正在测速代理通道…');
    const res = await testProxies();
    if (res.ok) {
      const summary = res.results.map((r) => `${r.mode}:${r.ok ? r.ms + 'ms' : r.detail}`).join(' | ');
      appLog('info', 'update', `代理测速结果 → ${summary}`);
    }
    return res;
  });
  ipcMain.handle('update:cleanup', async () => {
    const removed = cleanupStalePackages(appLog);
    return { ok: true, removed };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    loadSettings();
    resourcesPath = resolveResources();
    registerIpc();
    setupUpdater((data) => send('tl:update', data), () => settings, appLog);
    await refreshAdb(false);
    createWindow();
    appLog('info', 'system', `Touchline v${app.getVersion()} 启动（${process.platform}，Electron ${process.versions.electron}）`);
    // 进入软件自动检查更新一次（含代理），无新版本则清理过期更新包
    scheduleSilentCheck(9000, appLog);
  });

  app.on('before-quit', async () => {
    try { await stopConnected(false); } catch {}
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
