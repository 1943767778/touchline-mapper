export const STORAGE_KEY = 'touchline.profiles.v1';
export const SETTINGS_KEY = 'touchline.ui.v1';

export const DEFAULT_SETTINGS = {
  adbPath: '',
  touchBackend: 'auto',
  touchMode: 0,
  videoMaxSize: 1280,
  maxFps: 60,
  reduceMotion: false,
};

let seq = 0;
export function uid(prefix = 'id') {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const CODE_LABELS = {
  Space: '空格',
  ShiftLeft: '左Shift',
  ShiftRight: '右Shift',
  ControlLeft: '左Ctrl',
  ControlRight: '右Ctrl',
  AltLeft: '左Alt',
  AltRight: '右Alt',
  Tab: 'Tab',
  Enter: '回车',
  Backspace: '退格',
  CapsLock: 'Caps',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Insert: 'Ins',
  Delete: 'Del',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

export function keyLabel(code) {
  if (!code) return '未绑定';
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad/.test(code)) return `小键盘${code.slice(6)}`;
  return code.replace(/^Intl/, '');
}

export function nextSlot(keys) {
  const used = new Set((keys || []).map((k) => k.slot));
  for (let i = 1; i <= 15; i += 1) {
    if (!used.has(i)) return i;
  }
  return 1;
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function typeLabel(type) {
  if (type === 'wheel') return '轮盘';
  if (type === 'swipe') return '滑动';
  if (type === 'hold') return '长按';
  return '点击';
}

export function keyTriggerText(key) {
  if (key.type === 'wheel') {
    return `${keyLabel(key.up)}/${keyLabel(key.left)}/${keyLabel(key.down)}/${keyLabel(key.right)}`;
  }
  return keyLabel(key.code);
}

/** 为新增键位寻找一个不与现有键位重叠的空位（舞台坐标 0..1） */
export function findFreeSpot(keys, preferred, extra = []) {
  const spots = [];
  for (const k of keys) {
    const r = k.type === 'wheel' ? (k.radius || 0.1) : 0;
    spots.push({ x: k.x, y: k.y, rx: Math.max(0.19, r + 0.08), ry: Math.max(0.065, r * 0.45 + 0.05) });
    if (k.type === 'swipe') spots.push({ x: k.x2, y: k.y2, rx: 0.19, ry: 0.065 });
  }
  const candidates = [];
  for (let gy = 0.14; gy <= 0.9; gy += 0.045) {
    for (let gx = 0.12; gx <= 0.92; gx += 0.1) candidates.push({ x: gx, y: gy });
  }
  const fits = (c) => spots.every((s) => Math.abs(c.x - s.x) >= s.rx || Math.abs(c.y - s.y) >= s.ry);
  const free = candidates.filter(fits);
  if (!free.length) return preferred;
  const score = (c) => {
    let v = (c.x - preferred.x) ** 2 + ((c.y - preferred.y) * 2.2) ** 2;
    for (const e of extra) v += (c.x + e.dx - e.x) ** 2 + ((c.y + e.dy - e.y) * 2.2) ** 2;
    return v;
  };
  free.sort((a, b) => score(a) - score(b));
  return free[0];
}

export function makeKey(type, slot, overrides = {}) {
  const base = { id: uid('k'), type, name: '新键位', slot };
  if (type === 'wheel') {
    return { ...base, name: '移动轮盘', x: 0.22, y: 0.79, radius: 0.105, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', ...overrides };
  }
  if (type === 'swipe') {
    return { ...base, name: '滑动键', code: 'KeyQ', x: 0.42, y: 0.45, x2: 0.56, y2: 0.45, duration: 240, ...overrides };
  }
  return { ...base, name: type === 'hold' ? '长按键' : '点击键', code: 'KeyQ', x: 0.5, y: 0.5, ...overrides };
}

export function createDefaultProfiles() {
  return [
    {
      id: 'openworld',
      name: '开放世界 · 探索',
      game: '开放世界 / 动作',
      tag: '推荐',
      keys: [
        { id: 'ow-wheel', type: 'wheel', name: '移动轮盘', slot: 1, x: 0.22, y: 0.79, radius: 0.105, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
        { id: 'ow-jump', type: 'tap', name: '跳跃', slot: 2, code: 'Space', x: 0.68, y: 0.868 },
        { id: 'ow-interact', type: 'tap', name: '交互', slot: 3, code: 'KeyF', x: 0.872, y: 0.704 },
        { id: 'ow-attack', type: 'hold', name: '蓄力攻击', slot: 4, code: 'KeyJ', x: 0.83, y: 0.85 },
        { id: 'ow-skill', type: 'tap', name: '元素战技', slot: 5, code: 'KeyE', x: 0.70, y: 0.70 },
        { id: 'ow-bag', type: 'tap', name: '背包', slot: 6, code: 'Tab', x: 0.906, y: 0.135 },
        { id: 'ow-swl', type: 'swipe', name: '视角左滑', slot: 7, code: 'KeyQ', x: 0.46, y: 0.45, x2: 0.34, y2: 0.45, duration: 240 },
        { id: 'ow-swr', type: 'swipe', name: '视角右滑', slot: 8, code: 'KeyR', x: 0.54, y: 0.45, x2: 0.66, y2: 0.45, duration: 240 },
      ],
    },
    {
      id: 'shooter',
      name: '通用射击 · 四指',
      game: 'FPS / 射击',
      tag: '四指',
      keys: [
        { id: 'fps-wheel', type: 'wheel', name: '移动轮盘', slot: 1, x: 0.17, y: 0.80, radius: 0.10, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
        { id: 'fps-fire', type: 'hold', name: '开火', slot: 2, code: 'KeyJ', x: 0.87, y: 0.80 },
        { id: 'fps-jump', type: 'tap', name: '跳跃', slot: 3, code: 'Space', x: 0.79, y: 0.905 },
        { id: 'fps-reload', type: 'tap', name: '换弹', slot: 4, code: 'KeyR', x: 0.70, y: 0.765 },
        { id: 'fps-interact', type: 'tap', name: '交互', slot: 5, code: 'KeyE', x: 0.80, y: 0.72 },
        { id: 'fps-crouch', type: 'hold', name: '蹲下', slot: 6, code: 'KeyC', x: 0.63, y: 0.905 },
        { id: 'fps-bag', type: 'tap', name: '背包', slot: 7, code: 'Tab', x: 0.91, y: 0.125 },
        { id: 'fps-swap', type: 'swipe', name: '切枪滑动', slot: 8, code: 'KeyV', x: 0.76, y: 0.56, x2: 0.76, y2: 0.66, duration: 200 },
      ],
    },
    {
      // 三角洲行动：横屏射击，全部技能键均为点击（tap），无复杂手势
      id: 'delta-force',
      name: '三角洲行动 · 横屏',
      game: '战术射击 / 横屏',
      tag: '横屏',
      landscape: true,
      keys: [
        { id: 'df-wheel', type: 'wheel', name: '移动轮盘', slot: 1, x: 0.14, y: 0.66, radius: 0.13, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
        { id: 'df-fire', type: 'hold', name: '开火', slot: 2, code: 'KeyJ', x: 0.90, y: 0.60 },
        { id: 'df-aim', type: 'hold', name: '瞄准', slot: 3, code: 'KeyK', x: 0.955, y: 0.40 },
        { id: 'df-jump', type: 'tap', name: '跳跃', slot: 4, code: 'Space', x: 0.80, y: 0.80 },
        { id: 'df-crouch', type: 'tap', name: '蹲下', slot: 5, code: 'KeyC', x: 0.70, y: 0.86 },
        { id: 'df-prone', type: 'tap', name: '趴下', slot: 6, code: 'KeyZ', x: 0.60, y: 0.90 },
        { id: 'df-reload', type: 'tap', name: '换弹', slot: 7, code: 'KeyR', x: 0.86, y: 0.36 },
        { id: 'df-skill1', type: 'tap', name: '战术技能 1', slot: 8, code: 'KeyQ', x: 0.74, y: 0.30 },
        { id: 'df-skill2', type: 'tap', name: '战术技能 2', slot: 9, code: 'KeyE', x: 0.66, y: 0.24 },
        { id: 'df-gadget', type: 'tap', name: '投掷物', slot: 10, code: 'KeyG', x: 0.83, y: 0.86 },
        { id: 'df-interact', type: 'tap', name: '交互 / 拾取', slot: 11, code: 'KeyF', x: 0.52, y: 0.62 },
        { id: 'df-map', type: 'tap', name: '地图', slot: 12, code: 'KeyM', x: 0.06, y: 0.10 },
      ],
    },
  ];
}

export const DEMO_DEVICE = {
  demo: true,
  serial: 'DEMO-TL01',
  brand: 'Touchline',
  model: 'Aurora X（演示设备）',
  release: '15',
  sdk: '35',
  abi: 'arm64-v8a',
  width: 1080,
  height: 2400,
  transport: 'adb',
  backend: 'driver',
  root: true,
  videoMode: 'demo',
  wsUrl: '',
};

export const DEMO_TOUCH_STATUS = {
  backend: 'driver',
  root: true,
  driverFd: 42,
  driverFound: true,
  helperReady: true,
  helperTouchReady: true,
  fallbackMode: '',
  fallbackReady: false,
  mode: 0,
  avgAck: 1.84,
  events: 0,
};

export const BACKEND_LABEL = {
  driver: 'TwT 内核驱动',
  fallback: 'input 回退',
  none: '未就绪',
};

export function formatTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function formatBytes(n) {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function normalizeProfile(profile) {
  if (!profile || !Array.isArray(profile.keys)) return null;
  const keys = profile.keys
    .filter((k) => k && typeof k === 'object')
    .map((k, i) => ({
      ...makeKey(['tap', 'hold', 'swipe', 'wheel'].includes(k.type) ? k.type : 'tap', k.slot || i + 1),
      ...k,
      slot: k.slot || i + 1,
      x: clamp(Number(k.x) || 0.5, 0.02, 0.98),
      y: clamp(Number(k.y) || 0.5, 0.02, 0.98),
    }));
  return {
    id: profile.id || uid('p'), name: profile.name || '未命名配置',
    game: profile.game || '通用', tag: profile.tag || '',
    landscape: Boolean(profile.landscape), keys,
  };
}
