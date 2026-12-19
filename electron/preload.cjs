'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);
const on = (channel, cb) => {
  const listener = (_event, data) => cb(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('touchline', {
  isElectron: true,
  appInfo: () => invoke('app:info'),
  setSettings: (patch) => invoke('settings:set', patch),
  listDevices: () => invoke('adb:devices'),
  connect: (serial) => invoke('device:connect', { serial }),
  disconnect: () => invoke('device:disconnect'),
  wifiProbe: () => invoke('wifi:probe'),
  wifiEnable: (port) => invoke('wifi:enable', { port }),
  wifiConnect: (host, port) => invoke('wifi:connect', { host, port }),
  wifiPair: (host, port, code) => invoke('wifi:pair', { host, port, code }),
  wifiDiscover: () => invoke('wifi:discover'),
  wifiAutoConnect: (host) => invoke('wifi:autoConnect', { host }),
  wifiScanLan: (port) => invoke('wifi:scanLan', { port }),
  touchSend: (evt) => invoke('touch:send', evt),
  touchKey: (code) => invoke('touch:key', { code }),
  touchProbe: () => invoke('touch:probe'),
  touchInit: (mode) => invoke('touch:init', { mode }),
  touchTest: (coords) => invoke('touch:test', coords || {}),
  touchStatus: () => invoke('touch:status'),
  mirrorFallback: () => invoke('mirror:fallback'),
  grabFrame: () => invoke('mirror:frame'),
  pickFiles: () => invoke('transfer:pick'),
  pickPath: (kind) => invoke('system:pickPath', { kind }),
  pushFiles: (paths) => invoke('transfer:push', { paths }),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
  setFullscreen: (value) => invoke('window:fullscreen', { value: Boolean(value) }),
  windowControl: (action) => invoke('window:control', { action }),
  updateCheck: () => invoke('update:check'),
  updateDownload: () => invoke('update:download'),
  updateInstall: () => invoke('update:install'),
  updateReveal: () => invoke('update:reveal'),
  updateStatus: () => invoke('update:status'),
  updateProxy: () => invoke('update:proxy'),
  updateProxyTest: () => invoke('update:proxyTest'),
  updateCleanup: () => invoke('update:cleanup'),
  onLog: (cb) => on('tl:log', cb),
  onTouchStatus: (cb) => on('tl:touch-status', cb),
  onTouchMetrics: (cb) => on('tl:touch-metrics', cb),
  onMirrorStatus: (cb) => on('tl:mirror-status', cb),
  onTransfer: (cb) => on('tl:transfer', cb),
  onFullscreen: (cb) => on('tl:fullscreen', cb),
  onUpdate: (cb) => on('tl:update', cb),
});
