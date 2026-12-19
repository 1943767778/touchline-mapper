'use strict';

const { app, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');

/** 版本只有一个来源：Electron 用 app.getVersion()，其余环境读 package.json。绝不写死。 */
function currentVersion() {
  try { if (app && typeof app.getVersion === 'function') return app.getVersion(); } catch {}
  try { return require('../package.json').version || ''; } catch {}
  return '';
}

const OWNER = '1943767778';
const REPO = 'touchline-mapper';
const BUILTIN_PROXY = 'https://ghgo.de5.net/';
const RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
/** 内置的连通性/测速探针：一个体积很小的 GitHub 原始文件 */
const PROBE_URL = 'https://raw.githubusercontent.com/electron/electron/main/README.md';

let getSettings = () => ({});
let send = null;
let lastState = { phase: 'idle', version: currentVersion() };
let enabled = false;
let cachedUpdate = null;      // { version, url, name, notes, asset }
let downloadedFile = '';      // 最新已下载的安装包绝对路径

function emit(phase, extra = {}) {
  lastState = { phase, version: currentVersion(), ...extra };
  // sendFn 在 main.cjs 里已绑定 channel：(data) => send('tl:update', data)
  // 这里只传 payload，切勿再传一次 channel，否则前端收到的是字符串 'tl:update'
  // 而非状态对象，导致 phase 永远读不到 'downloading'、进度条不渲染。
  if (send) send({ ...lastState, proxy: getProxyConfig() });
}

/* --------------------------- 代理配置 --------------------------- */

/** 返回当前代理配置：mode = builtin | custom | direct */
function getProxyConfig() {
  const s = getSettings() || {};
  const mode = ['builtin', 'custom', 'direct'].includes(s.updateProxyMode) ? s.updateProxyMode : 'builtin';
  const custom = String(s.updateProxyUrl || '').trim();
  return { mode, customUrl: custom, builtinUrl: BUILTIN_PROXY };
}

/** 把任意 GitHub URL 按当前代理模式改写成实际请求 URL（前缀式代理）。 */
function proxiedUrl(url) {
  const { mode, customUrl } = getProxyConfig();
  if (mode === 'direct') return url;
  let base = mode === 'builtin' ? BUILTIN_PROXY : customUrl;
  if (!base) base = BUILTIN_PROXY;          // 自定义为空时回退内置，避免直连失败
  if (!/\/+$/.test(base)) base += '/';
  return base + url;
}

/* --------------------------- HTTP 工具 --------------------------- */

/** 带超时、重定向、二进制安全的 GET；underlyingProxy 只对 GitHub 网址生效 */
function httpGet(url, { timeout = 20000, headers = {}, onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    let target = url;
    let hops = 0;
    const go = (u) => {
      let parsed;
      try { parsed = new URL(u); } catch (e) { return reject(new Error('URL 解析失败: ' + u)); }
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: 'GET',
        headers: { 'User-Agent': 'Touchline-Updater/1.0', ...headers },
      }, (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (++hops > 5) return reject(new Error('重定向次数过多'));
          return go(new URL(res.headers.location, u).toString());
        }
        const chunks = [];
        let received = 0;
        const total = Number(res.headers['content-length'] || 0);
        res.on('data', (c) => {
          chunks.push(c);
          received += c.length;
          // 即使没有 content-length 也推送：total=0 时前端显示已下载 MB 而非卡在 0%
          if (onProgress) onProgress({ received, total, percent: total ? received / total * 100 : 0 });
        });
        res.on('end', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      });
      req.setTimeout(timeout, () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      req.end();
    };
    go(target);
  });
}

/**
 * 流式下载大文件到磁盘（边下边写 .part），带真实进度。
 * 相比 httpGet 全缓存内存：内存占用低、进度实时、能看到文件在增长。
 * onProgress({ received, total, percent, speed }) —— total 可能为 0（chunked）。
 */
function httpDownloadToFile(url, dest, { timeout = 180000, onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    let hops = 0;
    const go = (u) => {
      let parsed;
      try { parsed = new URL(u); } catch (e) { return reject(new Error('URL 解析失败: ' + u)); }
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: 'GET',
        headers: { 'User-Agent': 'Touchline-Updater/1.0', Accept: 'application/octet-stream' },
      }, (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (++hops > 5) return reject(new Error('重定向次数过多'));
          return go(new URL(res.headers.location, u).toString());
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`下载失败：HTTP ${status}`));
        }
        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        let lastTick = Date.now();
        let lastBytes = 0;
        let speed = 0;
        const part = dest + '.part';
        const out = fs.createWriteStream(part);
        res.on('data', (c) => {
          received += c.length;
          const now = Date.now();
          if (now - lastTick >= 500) {
            speed = (received - lastBytes) / ((now - lastTick) / 1000);
            lastTick = now; lastBytes = received;
          }
          if (onProgress) onProgress({
            received, total, speed,
            percent: total ? Math.min(100, received / total * 100) : 0,
          });
        });
        res.on('error', (e) => { out.destroy(); try { fs.unlinkSync(part); } catch {} reject(e); });
        out.on('error', (e) => { res.destroy(); try { fs.unlinkSync(part); } catch {} reject(e); });
        res.pipe(out);
        out.on('finish', () => {
          try {
            fs.renameSync(part, dest);
            resolve({ status, size: received, path: dest });
          } catch (e) {
            try { fs.unlinkSync(part); } catch {}
            reject(e);
          }
        });
      });
      req.setTimeout(timeout, () => req.destroy(new Error('下载超时，请切换代理通道重试')));
      req.on('error', (e) => reject(e));
      req.end();
    };
    go(url);
  });
}

/* --------------------------- 版本与包管理 --------------------------- */

function compareVersion(a, b) {
  const parse = (v) => String(v || '').replace(/^v/, '').split(/[.+\-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const pa = parse(a); const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function updatesDir() {
  const dir = path.join(app.getPath('userData'), 'updates');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}

/** 解析缓存文件名里的版本号：Touchline-1.2.3-x64.exe → 1.2.3 */
function versionOfPackage(name) {
  const m = /Touchline-(\d+\.\d+\.\d+)[-_.]/.exec(name || '');
  return m ? m[1] : '';
}

/**
 * 启动时清理无用的更新包：当「当前版本 >= 包版本」时删除该包。
 * 避免版本相同/更旧的包长期占用空间、或在安装后被反复误用。
 * @returns {number} 删除的包数量
 */
function cleanupStalePackages(log) {
  const dir = updatesDir();
  let removed = 0;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  const current = currentVersion();
  for (const ent of entries) {
    if (!ent.isFile() || !/\.(exe|dmg|zip|AppImage|deb)$/i.test(ent.name)) continue;
    const v = versionOfPackage(ent.name);
    if (!v) continue;
    if (compareVersion(current, v) >= 0) {
      try {
        fs.unlinkSync(path.join(dir, ent.name));
        removed++;
        if (log) log('info', 'update', `清理过期更新包 ${ent.name}（当前 v${current} ≥ 包 v${v}）`);
      } catch {}
    }
  }
  if (log && removed) log('ok', 'update', `已清理 ${removed} 个无用更新包`);
  return removed;
}

function pickAsset(assets) {
  if (!Array.isArray(assets)) return null;
  const platform = process.platform;
  let candidates = [];
  if (platform === 'win32') candidates = assets.filter((a) => /\.exe$/i.test(a.name));
  else if (platform === 'darwin') candidates = assets.filter((a) => /\.(dmg|zip)$/i.test(a.name));
  else candidates = assets.filter((a) => /AppImage$|\.deb$/i.test(a.name));
  // 优先匹配架构关键字
  const arch = process.arch === 'arm64' ? /arm64|aarch64/i : /x64|x86_64|amd64/i;
  return candidates.find((a) => arch.test(a.name)) || candidates[0] || null;
}

/* --------------------------- 更新器主体 --------------------------- */

function setupUpdater(sendFn, settingsGetter, log) {
  send = sendFn || null;
  getSettings = settingsGetter || (() => ({}));
  enabled = true; // 检查/测速不依赖是否打包；安装/install 仍以桌面端为准
  emit('idle', { available: false });
  // 启动即清理无用更新包
  try { cleanupStalePackages(log); } catch {}
  return { enabled: true, proxy: getProxyConfig() };
}

/** 启动时静默检查一次（延迟，避免阻塞首屏） */
function scheduleSilentCheck(delayMs = 8000, log) {
  if (!enabled) return;
  setTimeout(() => {
    checkForUpdates().then((res) => {
      if (log && res.ok && res.available) log('ok', 'update', `发现新版本 ${res.latest}（当前 ${res.currentVersion}）`);
    }).catch(() => {});
  }, delayMs).unref?.();
}

async function checkForUpdates() {
  if (!enabled) return { ok: false, error: '更新器未初始化' };
  emit('checking');
  try {
    const res = await httpGet(proxiedUrl(RELEASES_API), {
      timeout: 20000,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status !== 200) {
      const msg = `GitHub API 返回 ${res.status}`;
      emit('error', { error: msg });
      return { ok: false, error: msg };
    }
    let rel;
    try { rel = JSON.parse(res.body.toString('utf8')); } catch (e) {
      emit('error', { error: '更新信息解析失败' });
      return { ok: false, error: '更新信息解析失败' };
    }
    const latest = String(rel.tag_name || '').replace(/^v/, '');
    const current = currentVersion();
    const available = Boolean(latest) && compareVersion(latest, current) > 0;
    const asset = pickAsset(rel.assets);
    cachedUpdate = {
      version: latest,
      name: asset ? asset.name : '',
      url: asset ? asset.browser_download_url : '',
      size: asset ? asset.size : 0,
      notes: rel.body || '',
      publishedAt: rel.published_at || '',
    };
    if (available) emit('available', { available: true, latest, releaseNotes: rel.body || '' });
    else emit('none', { available: false, latest });
    return {
      ok: true, available, latest, currentVersion: current,
      asset: cachedUpdate.name, proxy: getProxyConfig(),
    };
  } catch (e) {
    emit('error', { error: e.message });
    return { ok: false, error: e.message, proxy: getProxyConfig() };
  }
}

async function downloadUpdate() {
  if (!enabled) return { ok: false, error: '更新器未初始化' };
  if (!cachedUpdate || !cachedUpdate.url) {
    const c = await checkForUpdates();
    if (!c.ok || !c.available) return { ok: false, error: '没有可下载的更新' };
  }
  const target = path.join(updatesDir(), `Touchline-${cachedUpdate.version}-x64.exe`);
  try {
    // 首帧就带上目标路径与预期总大小（来自 GitHub asset.size），进度条立即有据可依
    emit('downloading', {
      percent: 0, latest: cachedUpdate.version,
      received: 0, total: Number(cachedUpdate.size) || 0, speed: 0, path: target,
    });
    const res = await httpDownloadToFile(proxiedUrl(cachedUpdate.url), target, {
      timeout: 180000,
      onProgress: (p) => emit('downloading', {
        percent: p.total ? Math.round(p.percent) : 0,
        // HTTP 层没给 content-length 时，用 GitHub API 记录的 asset.size 兜底
        received: p.received,
        total: p.total || Number(cachedUpdate.size) || 0,
        speed: p.speed,
        latest: cachedUpdate.version, path: target,
      }),
    });
    downloadedFile = res.path;
    emit('downloaded', {
      available: true, latest: cachedUpdate.version, path: res.path,
      received: res.size, total: res.size, percent: 100,
    });
    return { ok: true, path: res.path, version: cachedUpdate.version, size: res.size };
  } catch (e) {
    emit('error', { error: e.message });
    return { ok: false, error: e.message };
  }
}

/** 打开已下载安装包所在的文件夹（供界面「下载完成」后定位文件） */
function revealDownload() {
  if (!downloadedFile || !fs.existsSync(downloadedFile)) return { ok: false, error: '未找到已下载的安装包' };
  shell.showItemInFolder(downloadedFile);
  return { ok: true, path: downloadedFile };
}

function installUpdate() {
  if (!enabled) return { ok: false, error: '更新器未初始化' };
  if (!downloadedFile || !fs.existsSync(downloadedFile)) {
    // 尝试从更新目录里找最新版安装包
    try {
      const dir = updatesDir();
      const files = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f))
        .map((f) => ({ f, v: versionOfPackage(f) })).filter((x) => x.v)
        .sort((a, b) => compareVersion(b.v, a.v));
      if (files.length) downloadedFile = path.join(dir, files[0].f);
    } catch {}
  }
  if (!downloadedFile || !fs.existsSync(downloadedFile)) return { ok: false, error: '未找到已下载的安装包' };
  try {
    if (process.platform === 'win32') {
      // NSIS 静默安装，安装器自行替换正在运行的程序
      const { spawn } = require('node:child_process');
      const child = spawn(downloadedFile, ['/S'], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      shell.openPath(downloadedFile).catch(() => {});
    }
    emit('installing', { latest: cachedUpdate && cachedUpdate.version });
    setTimeout(() => app.quit(), 600);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 对三种代理模式做连通性/延迟测速。
 * 返回 [{ mode, ok, ms, status, detail }]，供界面展示并据此选择。
 */
async function testProxies() {
  const cfg = getProxyConfig();
  const modes = [
    { mode: 'builtin', base: BUILTIN_PROXY },
    { mode: 'direct', base: '' },
  ];
  if (cfg.customUrl) modes.push({ mode: 'custom', base: cfg.customUrl });

  const results = [];
  for (const m of modes) {
    let base = m.base;
    if (base && !/\/+$/.test(base)) base += '/';
    const url = base ? base + RELEASES_API : RELEASES_API;
    const t0 = Date.now();
    try {
      const res = await httpGet(url, { timeout: 12000, headers: { Accept: 'application/vnd.github+json' } });
      const ms = Date.now() - t0;
      results.push({ mode: m.mode, ok: res.status === 200, ms, status: res.status, detail: res.status === 200 ? '可用' : `HTTP ${res.status}` });
    } catch (e) {
      results.push({ mode: m.mode, ok: false, ms: Date.now() - t0, status: 0, detail: e.message });
    }
  }
  return { ok: true, results, current: cfg.mode };
}

function getStatus() {
  return { ok: true, ...lastState, currentVersion: currentVersion(), enabled, proxy: getProxyConfig(), cached: cachedUpdate };
}

module.exports = {
  setupUpdater, scheduleSilentCheck, checkForUpdates, downloadUpdate, installUpdate, revealDownload,
  getStatus, testProxies, getProxyConfig, cleanupStalePackages, compareVersion,
};
