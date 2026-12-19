'use strict';

const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** 执行 adb，二进制安全（返回 Buffer），带超时与最大输出限制。 */
function run(binary, args, { timeout = 15000, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      { timeout, maxBuffer, encoding: 'buffer', windowsHide: true },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error && typeof error.code === 'number' ? error.code : error ? 1 : 0,
          killed: Boolean(error && error.killed),
          stdout: stdout ? stdout.toString('utf8') : '',
          stderr: stderr ? stderr.toString('utf8') : '',
          raw: stdout || Buffer.alloc(0),
          error: error ? error.message : '',
        });
      }
    );
  });
}

/**
 * 扫描若干根目录下所有以 platform 开头的文件夹（platform-tools / platform-tools-latest 等），
 * 在其根目录及 bin/ 子目录里寻找 adb 可执行文件。用于「自动检查 ADB 路径」。
 * @returns {string[]} 候选 adb 绝对路径
 */
function findAdbInPlatformDirs(roots, exe) {
  const out = [];
  const rootsToScan = (roots || []).filter(Boolean);
  for (const root of rootsToScan) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory() || !/^platform/i.test(ent.name)) continue;
      const dir = path.join(root, ent.name);
      // platform-tools 根目录里的 adb
      out.push(path.join(dir, exe));
      // 常见 Android SDK 布局：platform-tools/<exe>，或 <sdk>/platform-tools；也检查 bin/ 与 libexec/
      for (const sub of ['bin', 'libexec']) {
        out.push(path.join(dir, sub, exe));
      }
    }
  }
  return out;
}

async function resolveAdb({ customPath, resourcesPath, appPath, log } = {}) {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const roots = [
    resourcesPath,
    appPath,
    appPath && path.join(appPath, 'resources'),
    path.join(process.cwd(), 'resources'),
    path.join(process.cwd(), 'platform-tools'),
  ];
  // 追加环境变量里常见的 SDK 根目录，扫描其 platform* 文件夹
  for (const envKey of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (process.env[envKey]) roots.push(process.env[envKey]);
    if (process.env[envKey]) roots.push(path.join(process.env[envKey], 'platform-tools'));
  }
  const platformCandidates = findAdbInPlatformDirs(roots, exe);

  const candidates = [
    customPath,
    process.env.ADB_PATH,
    resourcesPath && path.join(resourcesPath, 'platform-tools', exe),
    appPath && path.join(appPath, 'platform-tools', exe),
    appPath && path.join(appPath, 'resources', 'platform-tools', exe),
    ...platformCandidates,
    'adb',
  ].filter(Boolean);

  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    // 对显式路径先做存在性判断；裸 'adb' 交给 PATH 解析
    if ((candidate.includes('/') || candidate.includes('\\')) && !fs.existsSync(candidate)) {
      continue;
    }
    const res = await run(candidate, ['version'], { timeout: 5000 });
    if (res.ok) {
      const version = (res.stdout || res.stderr).split('\n')[0].trim();
      return { found: true, path: candidate, version, tried: [...seen] };
    }
  }
  if (log) log('adb 未找到：请安装 Android platform-tools 并加入 PATH，或在设置中指定 adb 路径');
  return { found: false, path: '', version: '', tried: [...seen] };
}

function parseDevices(stdout) {
  const devices = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const [serial, state] = parts;
    const meta = {};
    for (const token of parts.slice(2)) {
      const i = token.indexOf(':');
      if (i > 0) meta[token.slice(0, i)] = token.slice(i + 1);
    }
    devices.push({
      serial,
      state,
      model: (meta.model || meta.device || '').replace(/_/g, ' '),
      product: meta.product || '',
      transportId: meta.transport_id || '',
      usb: meta.usb || '',
    });
  }
  return devices;
}

function pickSize(text) {
  const override = /Override size:\s*(\d+)x(\d+)/i.exec(text || '');
  const physical = /Physical size:\s*(\d+)x(\d+)/i.exec(text || '');
  const hit = override || physical;
  if (!hit) return null;
  return { width: Number(hit[1]), height: Number(hit[2]) };
}

async function getDeviceInfo(adbPath, serial) {
  const script = [
    'echo "MODEL=$(getprop ro.product.model)"',
    'echo "BRAND=$(getprop ro.product.brand)"',
    'echo "RELEASE=$(getprop ro.build.version.release)"',
    'echo "SDK=$(getprop ro.build.version.sdk)"',
    'echo "ABI=$(getprop ro.product.cpu.abi)"',
    'echo "ABILIST=$(getprop ro.product.cpu.abilist)"',
    'echo "SIZE=$(wm size 2>/dev/null | tr "\\n" " ")"',
    'echo "DENSITY=$(wm density 2>/dev/null | tr "\\n" " ")"',
  ].join('; ');

  const res = await run(adbPath, ['-s', serial, 'shell', script], { timeout: 12000 });
  const out = res.stdout || '';
  const get = (key) => {
    const m = new RegExp(`^${key}=(.*)$`, 'm').exec(out);
    return m ? m[1].trim() : '';
  };
  const size = pickSize(get('SIZE'));
  const densityMatch = /(\d+)/.exec(get('DENSITY'));
  const abilist = get('ABILIST') || get('ABI');
  const abi = abilist.includes('arm64') ? 'arm64-v8a' : abilist.includes('armeabi') ? 'armeabi-v7a' : get('ABI') || 'arm64-v8a';
  return {
    serial,
    model: get('MODEL') || 'Android 设备',
    brand: get('BRAND') || '',
    release: get('RELEASE') || '',
    sdk: get('SDK') || '',
    abi,
    abiRaw: abilist,
    width: size ? size.width : 1080,
    height: size ? size.height : 2400,
    density: densityMatch ? Number(densityMatch[1]) : 0,
  };
}

async function checkRoot(adbPath, serial) {
  const res = await run(adbPath, ['-s', serial, 'shell', 'su -c id'], { timeout: 8000 });
  const out = `${res.stdout}\n${res.stderr}`;
  const granted = res.ok && /uid=0/.test(out);
  return { granted, raw: out.trim().split('\n').slice(0, 3).join(' | ') };
}

/** 从设备读取当前 Wi-Fi IP（wlan0）。返回首个 IPv4 地址或空串。 */
async function getWifiIp(adbPath, serial) {
  const script = [
    'ip -4 addr show wlan0 2>/dev/null | awk \'/inet /{print $2}\' | cut -d/ -f1',
    'ifconfig wlan0 2>/dev/null | awk \'/inet /{print $2}\' | grep -E "^[0-9]"',
    'getprop dhcp.wlan0.ipaddress 2>/dev/null',
  ].join('; ');
  const res = await run(adbPath, ['-s', serial, 'shell', script], { timeout: 8000 });
  const out = `${res.stdout}\n${res.stderr}`;
  const m = /(?:^|\s)((?:10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\s|$)/m.exec(out);
  return m ? m[1] : '';
}

/** 让 USB 连接的设备在指定端口开启 ADB over TCP（adb tcpip）。 */
async function enableTcpip(adbPath, serial, port = 5555) {
  const res = await run(adbPath, ['-s', serial, 'tcpip', String(port)], { timeout: 10000 });
  const out = `${res.stdout}\n${res.stderr}`;
  return { ok: /restarting|tcpip|5555/i.test(out) || res.ok, port, raw: out.trim() };
}

/** 通过 Wi-Fi 连接设备（adb connect ip:port）。 */
async function connectWifi(adbPath, host, port = 5555) {
  const target = `${host}:${port}`;
  const res = await run(adbPath, ['connect', target], { timeout: 12000 });
  const out = `${res.stdout}\n${res.stderr}`;
  const ok = /connected to/i.test(out);
  return { ok, serial: ok ? target : '', target, raw: out.trim() };
}

/**
 * Android 11+「无线调试配对」：adb pair host:port pairingCode。
 * 完全免 USB 数据线 —— 手机「开发者选项 → 无线调试 → 使用配对码配对设备」会显示
 * IP、端口和 6 位配对码，输入后即可配对。配对成功后设备监听端口通常与配对端口不同，
 * 需用 connectWifi(host, connectPort) 连接（界面上单独填写连接端口）。
 */
async function pairWifi(adbPath, host, port, code) {
  const target = `${host}:${port}`;
  const cleanCode = String(code || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { ok: false, target, raw: 'IP 地址格式不正确' };
  if (!/^\d{6}$/.test(cleanCode)) return { ok: false, target, raw: '配对码应为 6 位数字' };
  const res = await run(adbPath, ['pair', target, cleanCode], { timeout: 15000 });
  const out = `${res.stdout}\n${res.stderr}`.trim();
  // 部分 adb 版本在 pair 实际成功后仍输出 "protocol fault / couldn't read status message"，
  // 这是已知误报；只要没有明确的失败关键字，就视为可能成功，交给下一步连接来验证。
  const paired = /successfully paired|paired to/i.test(out);
  const softFault = /protocol fault|couldn't read status message/i.test(out)
    && !/failed to pair|incorrect pair|invalid pair|bad port|connection refused/i.test(out);
  const ok = paired || softFault;
  const raw = paired ? (out || '配对成功')
    : softFault ? `${out}\n（adb 报告了状态读取异常，通常是配对成功的误报，请直接用下方的连接端口连接验证）`
      : (out || '配对失败');
  return { ok, target, raw, softFault };
}

/**
 * 列出 mDNS 发现的 adb 服务（Android 11+ 无线调试会广播）。
 * 返回 [{ name, host, port, type }]，type ∈ 'connect' | 'pairing'。
 * 典型输出行：
 *   adb-abbacd1234567890._adb-tls-connect._tcp  192.168.1.100  37315
 *   adb-abbacd1234567890._adb-tls-pairing._tcp  192.168.1.100  41203
 */
async function listMdnsServices(adbPath) {
  const res = await run(adbPath, ['mdns', 'services'], { timeout: 8000 });
  const out = `${res.stdout}\n${res.stderr}`;
  const services = [];
  for (const raw of String(out).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^List of/i.test(line)) continue;
    const m = /^(\S+)\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{2,5})/.exec(line);
    if (!m) continue;
    const name = m[1];
    let type = '';
    if (/adb-tls-connect|adb-connect|_adb-connect/i.test(name)) type = 'connect';
    else if (/adb-tls-pairing|adb-pairing|_adb-pairing/i.test(name)) type = 'pairing';
    if (!type) continue;
    services.push({ name, host: m[2], port: Number(m[3]), type });
  }
  return { ok: res.ok || services.length > 0, services, raw: out.trim() };
}

/** 从 mDNS 服务里找配对目标（用于自动填入 IP + 配对端口，用户只需填配对码）。 */
async function discoverPairTarget(adbPath) {
  const res = await listMdnsServices(adbPath);
  const pairs = res.services.filter((s) => s.type === 'pairing' && s.port);
  if (!pairs.length) return { ok: false, raw: '未发现配对服务（请先在手机上打开「使用配对码配对设备」）' };
  const p = pairs[0];
  return { ok: true, host: p.host, port: p.port, target: `${p.host}:${p.port}`, count: pairs.length };
}

/** 从 mDNS 服务里找连接目标，优先匹配指定 host。 */
async function discoverConnectTarget(adbPath, host = '') {
  const res = await listMdnsServices(adbPath);
  const connects = res.services.filter((s) => s.type === 'connect' && s.port);
  if (!connects.length) return { ok: false, raw: 'mDNS 未发现无线调试连接服务' };
  const t = connects.find((s) => !host || s.host === host) || connects[0];
  return { ok: true, host: t.host, port: t.port, target: `${t.host}:${t.port}`, count: connects.length };
}

/** 从 adb devices 列表里找已授权的无线设备（serial 形如 ip:port）。 */
async function findWifiDevice(adbPath, host = '') {
  const res = await run(adbPath, ['devices', '-l'], { timeout: 10000 });
  const devices = parseDevices(res.stdout);
  const wifi = devices.filter(
    (d) => /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(d.serial) && d.state === 'device'
  );
  if (!wifi.length) return { ok: false, raw: 'adb devices 中未发现无线设备' };
  const d = wifi.find((x) => !host || x.serial.startsWith(`${host}:`)) || wifi[0];
  return {
    ok: true, host: d.serial.split(':')[0], port: Number(d.serial.split(':')[1]),
    target: d.serial, serial: d.serial,
  };
}

/** 断开 Wi-Fi 设备（adb disconnect ip:port）。 */
async function disconnectWifi(adbPath, target) {
  const res = await run(adbPath, ['disconnect', target], { timeout: 8000 });
  return { ok: res.ok, raw: `${res.stdout}\n${res.stderr}`.trim() };
}

/**
 * 扫描本机所在 /24 网段中开放指定 TCP 端口的主机（用于发现已开启固定端口 5555 的手机）。
 * 只做 TCP connect 探测，不读写设备、不改动任何分区。
 * @returns {Promise<{ok:boolean, subnets:string[], hosts:string[], raw:string}>}
 */
async function scanLanDevices(port = 5555) {
  const os = require('node:os');
  const net = require('node:net');
  const targetPort = Number(port) || 5555;

  // 1) 收集本机所有私网 IPv4 的 /24 网段
  const subnets = new Set();
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const ip = info.address;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
        subnets.add(ip.split('.').slice(0, 3).join('.'));
      }
    }
  }
  const list = [...subnets];
  if (!list.length) return { ok: false, subnets: [], hosts: [], raw: '未检测到本机私网网段，请确认已连接 Wi-Fi/局域网' };

  // 2) 并发 TCP 探测每个网段的 1-254
  const tasks = [];
  for (const sub of list) {
    for (let i = 1; i <= 254; i++) {
      tasks.push(`${sub}.${i}`);
    }
  }

  const open = [];
  const CONCURRENCY = 64;
  let cursor = 0;
  const probe = (host) => new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (hit) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch {}
      if (hit) open.push(host);
      resolve();
    };
    socket.setTimeout(1200);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    try { socket.connect(targetPort, host); } catch { finish(false); }
  });
  const worker = async () => {
    while (cursor < tasks.length) {
      const host = tasks[cursor++];
      await probe(host);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, () => worker()));

  open.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return {
    ok: true,
    subnets: list,
    hosts: open,
    raw: open.length ? `发现 ${open.length} 台设备开放 ${targetPort}` : `在 ${list.length} 个网段未发现开放 ${targetPort} 的设备`,
  };
}

function getFreePort() {
  const net = require('node:net');
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

module.exports = {
  run, resolveAdb, parseDevices, getDeviceInfo, checkRoot, getFreePort, spawn,
  getWifiIp, enableTcpip, connectWifi, disconnectWifi, pairWifi, findAdbInPlatformDirs,
  listMdnsServices, discoverPairTarget, discoverConnectTarget, findWifiDevice, scanLanDevices,
};
