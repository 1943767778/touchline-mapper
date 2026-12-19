import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import TitleBar from './components/TitleBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import HomePage from './components/HomePage.jsx';
import MappingPage from './components/MappingPage.jsx';
import TransferPage from './components/TransferPage.jsx';
import LogsPage from './components/LogsPage.jsx';
import SettingsPage from './components/SettingsPage.jsx';
import MirrorOverlay from './components/MirrorOverlay.jsx';
import ConnectModal from './components/ConnectModal.jsx';
import UpdateDialog from './components/UpdateDialog.jsx';
import { useInputEngine } from './lib/useInputEngine.js';
import {
  DEFAULT_SETTINGS, DEMO_DEVICE, DEMO_TOUCH_STATUS, STORAGE_KEY, SETTINGS_KEY,
  createDefaultProfiles, normalizeProfile, makeKey, nextSlot, uid, typeLabel, findFreeSpot,
} from './lib/data.js';

const bridge = typeof window !== 'undefined' && window.touchline ? window.touchline : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function loadProfiles() {
  const arr = readJson(STORAGE_KEY, null);
  if (Array.isArray(arr)) {
    const norm = arr.map(normalizeProfile).filter(Boolean);
    if (norm.length) return norm;
  }
  return createDefaultProfiles();
}

const INITIAL_PROFILES = loadProfiles();
const INITIAL_UI = readJson(SETTINGS_KEY, {});
const INITIAL_SETTINGS = { ...DEFAULT_SETTINGS, ...readJson('touchline.settings', {}) };
const INITIAL_PROFILE_ID = INITIAL_PROFILES.some((p) => p.id === INITIAL_UI.activeProfileId)
  ? INITIAL_UI.activeProfileId
  : INITIAL_PROFILES[0].id;

const TOAST_ICONS = {
  success: CheckCircle2,
  error: XCircle,
  warn: AlertTriangle,
  info: Info,
};

function ToastStack({ toasts, onDismiss }) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => {
        const Icon = TOAST_ICONS[t.tone] || Info;
        return (
          <div key={t.id} className={`toast tone-${t.tone}`}>
            <Icon size={16} />
            <span>{t.text}</span>
            <button type="button" onClick={() => onDismiss(t.id)} aria-label="关闭提示"><X size={13} /></button>
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState('home');
  const [device, setDevice] = useState(DEMO_DEVICE);
  const [touchStatus, setTouchStatus] = useState(DEMO_TOUCH_STATUS);
  const [metrics, setMetrics] = useState({ events: 0, avgAck: 1.84 });
  const [latencyHistory, setLatencyHistory] = useState([]);
  const [mirrorStats, setMirrorStats] = useState({ fps: 60, width: 1080, height: 2400 });
  const [logs, setLogs] = useState([]);
  const [profiles, setProfiles] = useState(INITIAL_PROFILES);
  const [activeProfileId, setActiveProfileId] = useState(INITIAL_PROFILE_ID);
  const [selectedKeyId, setSelectedKeyId] = useState(() => {
    const p = INITIAL_PROFILES.find((x) => x.id === INITIAL_PROFILE_ID);
    if (p && p.keys.some((k) => k.id === INITIAL_UI.selectedKeyId)) return INITIAL_UI.selectedKeyId;
    return p && p.keys[1] ? p.keys[1].id : p?.keys[0]?.id || null;
  });
  const [gameMode, setGameMode] = useState(INITIAL_UI.gameMode !== false);
  const [landscapeOverride, setLandscapeOverride] = useState(
    Object.prototype.hasOwnProperty.call(INITIAL_UI, 'landscape') ? INITIAL_UI.landscape : null
  );
  const [testMode, setTestMode] = useState(false);
  const [bindingCapture, setBindingCapture] = useState(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [settings, setSettings] = useState(INITIAL_SETTINGS);
  const [env, setEnv] = useState(null);
  const [info, setInfo] = useState(null);
  const [transfers, setTransfers] = useState([]);
  const [toasts, setToasts] = useState([]);
  // 当前版本由软件自身提供（app:info 来自 app.getVersion()/package.json），此处不写死版本号
  const [updateState, setUpdateState] = useState({ phase: 'idle', currentVersion: '', enabled: false });

  const mainRef = useRef(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const returnPageRef = useRef('home');
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const bridgeRef = useRef(bridge);
  const toastTimers = useRef(new Map());
  const transferTimers = useRef(new Map());
  const bootLogged = useRef(false);

  /* ------------------------------ 基础反馈 ------------------------------ */

  const addLog = useCallback((level, scope, msg) => {
    const entry = {
      id: uid('log'), ts: Date.now(), level: level || 'info', scope: scope || '系统', msg: String(msg ?? ''),
    };
    setLogs((prev) => {
      const next = [...prev, entry];
      return next.length > 600 ? next.slice(next.length - 600) : next;
    });
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const tm = toastTimers.current.get(id);
    if (tm) {
      clearTimeout(tm);
      toastTimers.current.delete(id);
    }
  }, []);

  const showToast = useCallback((text, tone = 'info') => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    const tm = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      toastTimers.current.delete(id);
    }, 3600);
    toastTimers.current.set(id, tm);
  }, []);

  const pushTransfer = useCallback((d) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((x) => x.id === d.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...d };
        return next;
      }
      return [d, ...prev].slice(0, 24);
    });
  }, []);

  /* ------------------------------ 启动与主进程事件 ------------------------------ */

  useEffect(() => {
    if (bootLogged.current) return;
    bootLogged.current = true;
    addLog('info', '系统', 'Touchline 已启动');
    if (!bridge) addLog('info', '系统', '浏览器预览环境：仅启用演示设备');
    addLog('ok', 'root', 'demo: Root 权限已授权：uid=0(root)');
    addLog('ok', 'driver', 'demo: TLP/1 握手成功：touchlined 1.0.0；driver_fd=42');
    addLog('ok', 'driver', 'demo: TOUCH_INIT → 触摸初始化成功，模式 0');
    addLog('ok', '触控', 'demo: 触控后端 TwT 内核驱动（TLP/1，fd=42，模式 0）');
    addLog('ok', '系统', '演示设备 Aurora X 已就绪 · 1080×2400 · 60 fps');
  }, [addLog]);

  useEffect(() => {
    if (!bridge) return undefined;
    let alive = true;
    bridge.appInfo().then((d) => {
      if (!alive || !d) return;
      setInfo(d);
      setEnv(d.env);
      // 版本号以软件自身为准，界面一律显示真实版本，不写死
      if (d.version) setUpdateState((prev) => ({ ...prev, currentVersion: d.version }));
      setSettings((prev) => ({ ...prev, ...d.settings }));
      if (d.env?.adb?.found) addLog('ok', '系统', `ADB 环境就绪：${d.env.adb.version}`);
      else addLog('warn', '系统', '未检测到 ADB：连接真实设备前请安装 platform-tools，或在「设置 → 连接与 ADB」中指定 adb 路径');
      const helperOk = d.env?.helper?.arm64 || d.env?.helper?.armv7;
      addLog(helperOk ? 'ok' : 'warn', '系统', helperOk ? 'touchlined 触控桥已内置（arm64-v8a / armeabi-v7a）' : '未找到内置 touchlined 二进制，驱动模式不可用');
      addLog(d.env?.scrcpyServer ? 'ok' : 'warn', '系统', d.env?.scrcpyServer ? `scrcpy-server v${d.env.scrcpyVersion} 已内置，用于 H.264 画面采集` : '缺少 scrcpy-server，将仅能使用截图镜像');
    }).catch((e) => addLog('warn', '系统', `读取环境信息失败：${e.message}`));

    const offs = [
      bridge.onLog((l) => addLog(l.level, l.scope, l.msg)),
      bridge.onTouchStatus((s) => {
        if (!s) return;
        setTouchStatus(s);
        if (s.avgAck > 0) setLatencyHistory((h) => [...h.slice(-27), s.avgAck]);
      }),
      bridge.onTouchMetrics((m) => {
        if (!m) return;
        setMetrics((prev) => ({ ...prev, ...m }));
        if (m.avgAck > 0) setLatencyHistory((h) => [...h.slice(-27), m.avgAck]);
      }),
      bridge.onMirrorStatus((s) => {
        if (s && s.mode === 'failed') showToast('视频流中断：可在画面上点击「切换为截图镜像」', 'warn');
      }),
      bridge.onTransfer((d) => pushTransfer(d)),
      bridge.onUpdate((u) => {
        if (!u) return;
        setUpdateState((prev) => ({
          ...prev, ...u,
          // updater 事件里带的是 version；以软件自身版本为准，不落回固定值
          currentVersion: u.currentVersion || u.version || prev.currentVersion,
        }));
        if (u.phase === 'available') showToast(`发现新版本 ${u.latest || ''}，已为你打开更新窗口`, 'info');
        else if (u.phase === 'downloaded') showToast('新版本已下载完成，点击「安装并重启」即可更新', 'success');
        else if (u.phase === 'error') addLog('error', '更新', u.error || '更新检查失败');
      }),
    ];
    return () => {
      alive = false;
      offs.forEach((off) => { if (typeof off === 'function') off(); });
    };
  }, [addLog, pushTransfer, showToast]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles)); } catch {}
  }, [profiles]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ activeProfileId, selectedKeyId, gameMode, landscape: landscapeOverride }));
    } catch {}
  }, [activeProfileId, selectedKeyId, gameMode, landscapeOverride]);

  useEffect(() => () => {
    for (const tm of toastTimers.current.values()) clearTimeout(tm);
    for (const iv of transferTimers.current.values()) clearInterval(iv);
  }, []);

  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [page]);

  /* ------------------------------ 触点与按键发送 ------------------------------ */

  const emitTouch = useCallback((evt) => {
    window.dispatchEvent(new CustomEvent('tl-touch-visual', { detail: evt }));
    const dev = deviceRef.current;
    if (!dev) return;
    if (dev.demo) {
      if (evt.action !== 'move') {
        setMetrics((m) => {
          const n = m.events + 1;
          const avg = 1.66 + Math.abs(Math.sin(n * 0.63)) * 0.42 + Math.sin(n * 0.11) * 0.08;
          return { events: n, avgAck: Number(avg.toFixed(2)) };
        });
      }
      return;
    }
    const b = bridgeRef.current;
    if (!b) return;
    b.touchSend({ action: evt.action, x: evt.x, y: evt.y, slot: evt.slot ?? 0 }).catch(() => {});
  }, []);

  const emitKey = useCallback((code) => {
    const dev = deviceRef.current;
    if (!dev) return;
    const pretty = String(code).replace('KEYCODE_', '');
    addLog('info', '触控', `${dev.demo ? '演示：' : ''}发送按键事件 ${pretty}`);
    if (dev.demo) return;
    const b = bridgeRef.current;
    if (!b) return;
    b.touchKey(code).then((r) => {
      if (!r || !r.ok) addLog('warn', '触控', `按键 ${pretty} 发送失败（未连接或按键桥未就绪）`);
    }).catch(() => {});
  }, [addLog]);

  /* ------------------------------ 配置与键位操作 ------------------------------ */

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) || profiles[0],
    [profiles, activeProfileId]
  );
  // 横屏：手动切换优先，否则跟随当前配置的 landscape 标记
  const isLandscape = landscapeOverride === null ? Boolean(activeProfile?.landscape) : landscapeOverride;
  const toggleLandscape = useCallback(() => {
    setLandscapeOverride((prev) => {
      const current = prev === null ? Boolean(activeProfile?.landscape) : prev;
      return !current;
    });
  }, [activeProfile?.landscape]);
  const selectedKey = useMemo(
    () => activeProfile?.keys.find((k) => k.id === selectedKeyId) || null,
    [activeProfile, selectedKeyId]
  );

  const updateKey = useCallback((keyId, patch) => {
    setProfiles((prev) => prev.map((p) => {
      if (p.id !== activeProfileId) return p;
      return { ...p, keys: p.keys.map((k) => (k.id === keyId ? { ...k, ...patch } : k)) };
    }));
  }, [activeProfileId]);

  useEffect(() => {
    if (!bindingCapture) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        setBindingCapture(null);
        return;
      }
      const { keyId, field } = bindingCapture;
      updateKey(keyId, { [field]: e.code });
      setBindingCapture(null);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [bindingCapture, updateKey]);

  const selectProfile = useCallback((id) => {
    setActiveProfileId(id);
    setBindingCapture(null);
    setTestMode(false);
    setLandscapeOverride(null); // 横屏跟随新配置的 landscape 标记
    const p = profiles.find((x) => x.id === id);
    setSelectedKeyId(p?.keys[0]?.id || null);
  }, [profiles]);

  const addProfile = useCallback(() => {
    const keys = [
      makeKey('wheel', 1, { id: uid('k'), name: '移动轮盘', x: 0.22, y: 0.79, radius: 0.105 }),
      makeKey('tap', 2, { id: uid('k'), name: '跳跃', code: 'Space', x: 0.68, y: 0.868 }),
    ];
    const p = { id: uid('p'), name: `自定义配置 ${profiles.length + 1}`, game: '自定义', tag: '', keys };
    setProfiles((prev) => [...prev, p]);
    setActiveProfileId(p.id);
    setSelectedKeyId(keys[0].id);
    setTestMode(false);
    showToast('已新建空白配置，可继续添加键位', 'success');
  }, [profiles.length, showToast]);

  const deleteProfile = useCallback((id) => {
    if (profiles.length <= 1) return;
    const rest = profiles.filter((p) => p.id !== id);
    setProfiles(rest);
    if (id === activeProfileId) {
      setActiveProfileId(rest[0].id);
      setSelectedKeyId(rest[0].keys[0]?.id || null);
    }
    showToast('已删除配置', 'info');
  }, [profiles, activeProfileId, showToast]);

  const renameProfile = useCallback((id, name) => {
    setProfiles((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
  }, []);

  const addKey = useCallback((type) => {
    if (!activeProfile) return;
    const keys = activeProfile.keys;
    const used = new Set(keys.flatMap((k) => (k.type === 'wheel' ? [k.up, k.down, k.left, k.right] : [k.code])));
    const pool = ['KeyG', 'KeyH', 'KeyT', 'KeyY', 'KeyU', 'KeyO', 'KeyP', 'KeyV', 'KeyB', 'Digit1', 'Digit2', 'Digit3', 'F1', 'F2'];
    const pick = pool.find((c) => !used.has(c)) || pool[0];
    let overrides = { id: uid('k') };
    if (type === 'tap') {
      const s = findFreeSpot(keys, { x: 0.5, y: 0.56 });
      overrides = { ...overrides, name: '新点击键', code: pick, ...s };
    } else if (type === 'hold') {
      const s = findFreeSpot(keys, { x: 0.62, y: 0.84 });
      overrides = { ...overrides, name: '新长按键', code: pick, ...s };
    } else if (type === 'wheel') {
      const s = findFreeSpot(keys, { x: 0.24, y: 0.79 });
      overrides = { ...overrides, name: '新轮盘', radius: 0.105, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', ...s };
    } else if (type === 'swipe') {
      const dx = 0.16, dy = 0;
      const s = findFreeSpot(keys, { x: 0.42, y: 0.5 }, [{ dx, dy, x: 0.58, y: 0.5 }]);
      overrides = { ...overrides, name: '新滑动键', code: pick, x: s.x, y: s.y, x2: s.x + dx, y2: s.y + dy, duration: 240 };
    }
    const key = makeKey(type, nextSlot(keys), overrides);
    setProfiles((prev) => prev.map((p) => (p.id === activeProfileId ? { ...p, keys: [...p.keys, key] } : p)));
    setSelectedKeyId(key.id);
    showToast(`已添加${typeLabel(type)}「${key.name}」，拖动到目标位置`, 'success');
  }, [activeProfile, activeProfileId, showToast]);

  const deleteKey = useCallback((keyId) => {
    if (!activeProfile) return;
    const idx = activeProfile.keys.findIndex((k) => k.id === keyId);
    const rest = activeProfile.keys.filter((k) => k.id !== keyId);
    setProfiles((prev) => prev.map((p) => (p.id === activeProfileId ? { ...p, keys: p.keys.filter((k) => k.id !== keyId) } : p)));
    if (selectedKeyId === keyId) {
      setSelectedKeyId(rest.length ? rest[Math.min(Math.max(idx, 0), rest.length - 1)].id : null);
    }
  }, [activeProfile, activeProfileId, selectedKeyId]);

  const resetProfile = useCallback(() => {
    if (!activeProfile) return;
    const defs = createDefaultProfiles();
    const def = defs.find((p) => p.id === activeProfile.id) || defs[0];
    const keys = def.keys.map((k) => ({ ...k, id: uid('k') }));
    setProfiles((prev) => prev.map((p) => (p.id === activeProfileId ? { ...p, keys } : p)));
    setSelectedKeyId(keys[0].id);
    setBindingCapture(null);
  }, [activeProfile, activeProfileId]);

  const importProfiles = useCallback((data) => {
    const arr = Array.isArray(data) ? data : Array.isArray(data?.profiles) ? data.profiles : null;
    if (!arr || !arr.length) {
      showToast('导入失败：文件中没有可用的映射配置', 'error');
      return;
    }
    const imported = arr.map((p) => normalizeProfile({
      ...p,
      id: uid('p'),
      keys: (Array.isArray(p.keys) ? p.keys : []).map((k, i) => ({ ...k, id: uid('k'), slot: k.slot || i + 1 })),
    })).filter((p) => p && p.keys.length);
    if (!imported.length) {
      showToast('导入失败：配置格式不正确或没有键位', 'error');
      return;
    }
    setProfiles((prev) => [...prev, ...imported]);
    setActiveProfileId(imported[0].id);
    setSelectedKeyId(imported[0].keys[0]?.id || null);
    showToast(`已导入 ${imported.length} 套配置`, 'success');
    addLog('info', '系统', `导入 ${imported.length} 套键位配置`);
  }, [showToast, addLog]);

  const exportProfiles = useCallback(() => {
    try {
      const payload = { app: 'Touchline', version: 1, exportedAt: new Date().toISOString(), profiles };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'touchline-profiles.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`已导出 ${profiles.length} 套键位配置`, 'success');
      addLog('info', '系统', `导出 ${profiles.length} 套键位配置到 touchline-profiles.json`);
    } catch (e) {
      showToast(`导出失败：${e.message}`, 'error');
    }
  }, [profiles, showToast, addLog]);

  /* ------------------------------ 映射引擎 ------------------------------ */

  const engineActive = Boolean(device) && ((page === 'mirror' && gameMode) || (page === 'mapping' && testMode));
  useInputEngine({
    active: engineActive,
    profile: activeProfile,
    aspect: device ? device.width / device.height : 0.45,
    emitTouch,
    emitKey,
    suspended: Boolean(bindingCapture),
  });

  /* ------------------------------ 诊断与自检 ------------------------------ */

  const runProbe = useCallback(async () => {
    const dev = deviceRef.current;
    if (!dev) {
      showToast('请先连接设备', 'warn');
      return { ok: false };
    }
    if (dev.demo) {
      addLog('info', '驱动', '开始 TwT 驱动连通性探测（演示模式）…');
      await sleep(160);
      for (const line of [
        'helper=touchlined 1.0.0', 'abi=arm64-v8a', 'uid=0 euid=0 root=yes',
        'driver_fd=42', 'driver_found=yes', 'touch_ready=yes', 'touch_mode=' + (settingsRef.current.touchMode ?? 0),
      ]) {
        addLog('info', '驱动', `probe | ${line}`);
        await sleep(50);
      }
      setTouchStatus((prev) => ({ ...prev, driverFd: 42, driverFound: true, helperReady: true }));
      addLog('ok', '驱动', '探测完成：TwT_driver 已连接，fd=42（演示数据）');
      return { ok: true, driverFd: 42 };
    }
    // 主进程会记录开始、probe 明细与结论日志
    const res = await bridge.touchProbe();
    const st = await bridge.touchStatus();
    if (st) setTouchStatus(st);
    return res;
  }, [addLog, showToast]);

  const runInitTouch = useCallback(async (mode) => {
    const dev = deviceRef.current;
    if (!dev) {
      showToast('请先连接设备', 'warn');
      return { ok: false };
    }
    if (dev.demo) {
      addLog('info', '驱动', `执行 TOUCH_INIT（模式 ${mode}，演示模式）…`);
      await sleep(180);
      setSettings((prev) => ({ ...prev, touchMode: mode }));
      setTouchStatus((prev) => ({ ...prev, mode, helperTouchReady: true }));
      addLog('ok', '驱动', `TOUCH_INIT → 触摸初始化成功，模式 ${mode}（演示数据）`);
      showToast(`触摸模式已切换为 ${mode}（演示）`, 'success');
      return { ok: true };
    }
    const res = await bridge.touchInit(mode);
    if (res && res.ok) {
      setSettings((prev) => ({ ...prev, touchMode: mode }));
      try { await bridge.setSettings({ touchMode: mode }); } catch {}
    }
    const st = await bridge.touchStatus();
    if (st) setTouchStatus(st);
    return res;
  }, [addLog, showToast]);

  const runTestTouch = useCallback(async (coords) => {
    const dev = deviceRef.current;
    if (!dev) {
      showToast('请先连接设备', 'warn');
      return { ok: false };
    }
    const x = typeof coords?.x === 'number' ? coords.x : 0.5;
    const y = typeof coords?.y === 'number' ? coords.y : 0.5;
    if (dev.demo) {
      addLog('info', '触控', `发送测试触点 (${x.toFixed(3)}, ${y.toFixed(3)})，后端=demo-driver`);
      emitTouch({ action: 'down', x, y, slot: 0, kind: 'test' });
      await sleep(90);
      emitTouch({ action: 'up', x, y, slot: 0, kind: 'test' });
      addLog('ok', '触控', '测试触点已发送（DOWN → 90ms → UP，演示数据）');
      return { ok: true };
    }
    const res = await bridge.touchTest({ x, y });
    const st = await bridge.touchStatus();
    if (st) setTouchStatus(st);
    return res;
  }, [addLog, emitTouch, showToast]);

  const runSelfCheck = useCallback(async () => {
    const dev = deviceRef.current;
    if (!dev) {
      showToast('请先连接设备', 'warn');
      return;
    }
    if (diagBusy) return;
    setDiagBusy(true);
    const mode = Number(settingsRef.current.touchMode) === 1 ? 1 : 0;
    addLog('info', '系统', '════════ 开始完整自检：探测驱动 → TOUCH_INIT → 测试触点 ════════');
    try {
      if (dev.demo) {
        const probe = await runProbe();
        await sleep(240);
        const init = await runInitTouch(mode);
        await sleep(240);
        const test = await runTestTouch({ x: 0.5, y: 0.5 });
        await sleep(180);
        const ok = probe?.ok && init?.ok && test?.ok;
        addLog(ok ? 'ok' : 'warn', '系统', `════════ 自检结束：结果仅写入日志，请结合真机表现判断（${ok ? '演示步骤全部通过' : '部分步骤未通过'}）════════`);
        showToast(ok ? '完整自检已执行（演示），请查看日志' : '自检存在失败步骤，请查看日志', ok ? 'success' : 'warn');
      } else {
        addLog('info', 'driver', '开始 TwT 驱动连通性探测（MY_CALL → /proc/self/fd 回退）…');
        const probe = await bridge.touchProbe();
        for (const line of probe?.lines || []) addLog('info', 'driver', `probe | ${line}`);
        addLog(probe?.driverFd >= 0 ? 'ok' : 'warn', 'driver', probe?.driverFd >= 0 ? `探测完成：TwT_driver 已连接，fd=${probe.driverFd}` : '探测完成：未发现 TwT_driver');
        await sleep(200);
        addLog('info', 'driver', `执行 TOUCH_INIT（模式 ${mode}）…`);
        const init = await bridge.touchInit(mode);
        addLog(init?.ok ? 'ok' : 'warn', 'driver', init?.message || (init?.ok ? 'TOUCH_INIT 成功' : 'TOUCH_INIT 失败'));
        await sleep(200);
        addLog('info', 'touch', '发送测试触点 (0.500, 0.500)');
        const test = await bridge.touchTest({ x: 0.5, y: 0.5 });
        addLog(test?.ok ? 'ok' : 'warn', 'touch', test?.ok ? '测试触点已发送（DOWN → 80ms → UP）' : '测试触点发送失败');
        const st = await bridge.touchStatus();
        if (st) setTouchStatus(st);
        const allOk = probe?.driverFd >= 0 && init?.ok && test?.ok;
        addLog(allOk ? 'ok' : 'warn', '系统', `════════ 自检结束：驱动 fd=${probe?.driverFd ?? '—'} · 初始化=${init?.ok ? '成功' : '失败'} · 测试触点=${test?.ok ? '已发送' : '失败'} ════════`);
        showToast('完整自检已执行，请查看日志确认各步骤结果', allOk ? 'success' : 'warn');
      }
    } catch (e) {
      addLog('error', '系统', `自检中断：${e.message}`);
      showToast(`自检中断：${e.message}`, 'error');
    }
    setDiagBusy(false);
  }, [diagBusy, addLog, runProbe, runInitTouch, runTestTouch, showToast]);

  /* ------------------------------ 设置 ------------------------------ */

  const changeSettings = useCallback(async (patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem('touchline.settings', JSON.stringify(next)); } catch {}
      return next;
    });
    if (!bridge) {
      if (patch.reduceMotion !== undefined) showToast('显示偏好已更新', 'info');
      return;
    }
    try {
      const res = await bridge.setSettings(patch);
      if (res?.env) setEnv(res.env);
      if (patch.adbPath !== undefined) {
        if (res?.env?.adb?.found) addLog('ok', '系统', `ADB 路径已更新：${res.env.adb.path}（${res.env.adb.version}）`);
        else addLog('warn', '系统', 'ADB 路径无效或未找到 adb，请在「连接与 ADB」中检查');
      }
      if (patch.touchBackend !== undefined) addLog('info', '触控', `触控后端策略已设为：${patch.touchBackend}，下次连接生效`);
      if (patch.touchMode !== undefined && patch.touchMode !== settingsRef.current.touchMode) {
        addLog('info', '触控', `触摸模式已设为 ${patch.touchMode}，重新连接或到日志页初始化后生效`);
      }
      if (patch.videoMaxSize !== undefined || patch.maxFps !== undefined) addLog('info', '视频', '画面参数已更新，重新连接后生效');
    } catch (e) {
      addLog('warn', '系统', `保存设置失败：${e.message}`);
    }
  }, [addLog, showToast]);

  /* ------------------------------ 连接、镜像与传输 ------------------------------ */

  const onConnected = useCallback((res) => {
    const dev = {
      ...res.device,
      demo: false,
      wsUrl: res.mirror?.wsUrl || res.device.wsUrl || '',
      videoMode: res.mirror?.mode || res.device.videoMode || 'screencap',
    };
    setDevice(dev);
    deviceRef.current = dev;
    setTouchStatus(res.touch);
    setMetrics({ events: res.touch?.events || 0, avgAck: res.touch?.avgAck || 0 });
    setLatencyHistory(res.touch?.avgAck > 0 ? [res.touch.avgAck] : []);
    setMirrorStats({ fps: 0, width: res.device.videoWidth || dev.width, height: res.device.videoHeight || dev.height });
    setPage('home');
    returnPageRef.current = 'home';
    setTestMode(false);
    setBindingCapture(null);
    addLog('ok', '系统', `真实设备已连接：${dev.brand} ${dev.model}（${dev.serial}）`);
    showToast(`已连接 ${dev.model}`, 'success');
  }, [addLog, showToast]);

  const onDisconnect = useCallback(() => {
    setDevice(null);
    setTouchStatus(null);
    setMetrics({ events: 0, avgAck: 0 });
    setLatencyHistory([]);
    setPage('home');
    setTestMode(false);
    setBindingCapture(null);
    addLog('info', '系统', '设备已断开，回到未连接状态');
  }, [addLog]);

  const onUseDemo = useCallback(() => {
    const prev = deviceRef.current;
    if (prev && !prev.demo && bridgeRef.current) {
      bridgeRef.current.disconnect().catch(() => {});
    }
    setDevice(DEMO_DEVICE);
    deviceRef.current = DEMO_DEVICE;
    setTouchStatus(DEMO_TOUCH_STATUS);
    setMetrics({ events: 0, avgAck: 1.84 });
    setLatencyHistory([]);
    setMirrorStats({ fps: 60, width: 1080, height: 2400 });
    setPage('home');
    setTestMode(false);
    setBindingCapture(null);
    addLog('info', '系统', '已切换到演示设备（不连接真实手机）');
    showToast('已进入演示模式', 'info');
  }, [addLog, showToast]);

  const enterMirror = useCallback(async () => {
    if (!deviceRef.current) {
      setConnectOpen(true);
      return;
    }
    if (pageRef.current !== 'mirror') returnPageRef.current = pageRef.current;
    setPage('mirror');
    if (bridgeRef.current) {
      try { await bridgeRef.current.setFullscreen(true); } catch {}
    }
    addLog('info', '系统', deviceRef.current.demo ? '进入全屏镜像（演示设备）' : '进入全屏镜像（真实设备）');
  }, [addLog]);

  const exitMirror = useCallback(async () => {
    setPage(returnPageRef.current || 'home');
    if (bridgeRef.current) {
      try { await bridgeRef.current.setFullscreen(false); } catch {}
    }
    addLog('info', '系统', '退出全屏镜像');
  }, [addLog]);

  useEffect(() => {
    if (page === 'mirror' && !device) exitMirror();
  }, [page, device, exitMirror]);

  const handleNeedFallback = useCallback(async () => {
    const dev = deviceRef.current;
    if (!dev || dev.demo || !bridgeRef.current) return;
    try {
      const res = await bridgeRef.current.mirrorFallback();
      if (res && res.ok) {
        setDevice((prev) => (prev ? { ...prev, videoMode: 'screencap', wsUrl: '' } : prev));
        showToast('已切换为截图镜像（约 3 fps）', 'info');
      }
    } catch (e) {
      addLog('error', '视频', `切换截图镜像失败：${e.message}`);
    }
  }, [addLog, showToast]);

  const handleMirrorStats = useCallback((s) => {
    if (s) setMirrorStats(s);
  }, []);

  const pickRealFiles = useCallback(async () => {
    if (!bridgeRef.current) return;
    try {
      const res = await bridgeRef.current.pickFiles();
      if (res && res.canceled) return;
      if (res && res.ok === false && res.error) showToast(res.error, 'error');
    } catch (e) {
      showToast(`选择文件失败：${e.message}`, 'error');
    }
  }, [showToast]);

  const pushRealPaths = useCallback(async (paths) => {
    if (!bridgeRef.current) return;
    try {
      const res = await bridgeRef.current.pushFiles(paths);
      if (res && res.ok === false && res.error) showToast(res.error, 'error');
    } catch (e) {
      showToast(`推送失败：${e.message}`, 'error');
    }
  }, [showToast]);

  const simulateTransfers = useCallback((files) => {
    (files || []).forEach((f, idx) => {
      const id = uid('tr');
      const size = f.size || Math.round(1024 * 1024 * 2);
      const item = { id, name: f.name, size, status: 'start', progress: 0, demo: true };
      setTimeout(() => {
        setTransfers((prev) => [item, ...prev].slice(0, 24));
        addLog('info', '传输', `演示：开始推送 ${f.name}（${(size / 1024 / 1024).toFixed(2)} MB）→ /sdcard/Download/Touchline/`);
        let p = 0;
        const iv = setInterval(() => {
          p = Math.min(100, p + 4 + Math.random() * 10);
          setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, status: p >= 100 ? 'done' : 'progress', progress: Math.round(p) } : t)));
          if (p >= 100) {
            clearInterval(iv);
            transferTimers.current.delete(id);
            addLog('ok', '传输', `演示：${f.name} 已保存到 /sdcard/Download/Touchline/${f.name}`);
          }
        }, 150);
        transferTimers.current.set(id, iv);
      }, idx * 240);
    });
  }, [addLog]);

  const toggleGameMode = useCallback((value) => {
    const next = typeof value === 'boolean' ? value : !gameMode;
    setGameMode(next);
    addLog('info', '触控', next ? '游戏模式已开启：映射键开始生效' : '游戏模式已关闭：仅响应鼠标与导航按钮');
  }, [gameMode, addLog]);

  const clearLogs = useCallback(() => {
    setLogs([]);
    addLog('info', '系统', '日志已清空');
  }, [addLog]);

  const joyKey = activeProfile?.keys?.find((k) => k.type === 'wheel');
  const joystick = joyKey ? { x: joyKey.x, y: joyKey.y, radius: joyKey.radius } : undefined;
  const activeTransfers = transfers.filter((t) => t.status === 'start' || t.status === 'progress').length;

  const navigate = useCallback((next) => {
    if (next === 'mirror') { enterMirror(); return; }
    setPage(next);
  }, [enterMirror]);

  const onSelectKey = useCallback((id) => setSelectedKeyId(id), []);
  const onStartCapture = useCallback((cap) => setBindingCapture(cap), []);
  const onCancelCapture = useCallback(() => setBindingCapture(null), []);

  return (
    <div className={`app ${settings.reduceMotion ? 'reduce-motion' : ''}`} data-page={page}>
      <TitleBar
        bridge={bridge}
        page={page}
        device={device}
        onOpenConnect={() => setConnectOpen(true)}
        onEnterMirror={enterMirror}
      />
      <div className="app-body">
        <Sidebar page={page} onNavigate={navigate} device={device} onEnterMirror={enterMirror} activeTransfers={activeTransfers} />
        <main className="main-scroll" ref={mainRef}>
          {page === 'home' && (
            <HomePage
              device={device}
              touchStatus={touchStatus}
              metrics={metrics}
              logs={logs}
              activeProfile={activeProfile}
              gameMode={gameMode}
              onToggleGameMode={toggleGameMode}
              onEnterMirror={enterMirror}
              onOpenConnect={() => setConnectOpen(true)}
              onEditProfile={() => setPage('mapping')}
              onNavigate={navigate}
              onProbe={runProbe}
              onNeedFallback={handleNeedFallback}
              bridge={bridge}
              latencyHistory={latencyHistory}
              mirrorStats={mirrorStats}
              emitTouch={emitTouch}
              emitKey={emitKey}
              landscape={isLandscape}
              onToggleLandscape={toggleLandscape}
            />
          )}

          {page === 'mapping' && activeProfile && (
            <MappingPage
              profiles={profiles}
              activeProfile={activeProfile}
              activeProfileId={activeProfileId}
              onSelectProfile={selectProfile}
              onAddProfile={addProfile}
              onDeleteProfile={deleteProfile}
              onRenameProfile={renameProfile}
              selectedKey={selectedKey}
              selectedKeyId={selectedKeyId}
              onSelectKey={onSelectKey}
              onAddKey={addKey}
              onUpdateKey={updateKey}
              onDeleteKey={deleteKey}
              onResetProfile={resetProfile}
              bindingCapture={bindingCapture}
              onStartCapture={onStartCapture}
              onCancelCapture={onCancelCapture}
              testMode={testMode}
              onToggleTestMode={(v) => {
                setTestMode(v);
                if (v) showToast('测试模式已开启：保持焦点在页面，按映射键即可在画面上看到触点', 'info');
              }}
              device={device}
              gameMode={gameMode}
              onToggleGameMode={toggleGameMode}
              emitTouch={emitTouch}
              emitKey={emitKey}
              bridge={bridge}
              onImportProfiles={importProfiles}
              onExportProfiles={exportProfiles}
              showToast={showToast}
              landscape={isLandscape}
              onToggleLandscape={toggleLandscape}
            />
          )}

          {page === 'transfer' && (
            <TransferPage
              device={device}
              transfers={transfers}
              metrics={metrics}
              touchStatus={touchStatus}
              onPickFiles={pickRealFiles}
              onSimulate={simulateTransfers}
              onPushPaths={pushRealPaths}
              showToast={showToast}
            />
          )}

          {page === 'logs' && (
            <LogsPage
              logs={logs}
              device={device}
              touchStatus={touchStatus}
              demo={Boolean(device && device.demo)}
              diagBusy={diagBusy}
              settings={settings}
              onProbe={runProbe}
              onInitTouch={runInitTouch}
              onTestTouch={() => runTestTouch({ x: 0.5, y: 0.5 })}
              onSelfCheck={runSelfCheck}
              onClearLogs={clearLogs}
              showToast={showToast}
            />
          )}

          {page === 'settings' && (
            <SettingsPage
              settings={settings}
              env={env}
              info={info}
              device={device}
              bridge={bridge}
              updateState={updateState}
              setUpdateState={setUpdateState}
              onChangeSettings={changeSettings}
              onOpenLogs={() => setPage('logs')}
              showToast={showToast}
            />
          )}
        </main>
      </div>

      {page === 'mirror' && device && (
        <MirrorOverlay
          device={device}
          touchStatus={touchStatus}
          activeProfile={activeProfile}
          gameMode={gameMode}
          onToggleGameMode={toggleGameMode}
          onExit={exitMirror}
          emitTouch={emitTouch}
          emitKey={emitKey}
          joystick={joystick}
          bridge={bridge}
          onNeedFallback={handleNeedFallback}
          onStats={handleMirrorStats}
          landscape={isLandscape}
          onToggleLandscape={toggleLandscape}
        />
      )}

      <ConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        bridge={bridge}
        env={env}
        device={device}
        onConnected={onConnected}
        onDisconnect={onDisconnect}
        onUseDemo={onUseDemo}
        showToast={showToast}
      />

      <UpdateDialog
        updateState={updateState}
        setUpdateState={setUpdateState}
        bridge={bridge}
        showToast={showToast}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
