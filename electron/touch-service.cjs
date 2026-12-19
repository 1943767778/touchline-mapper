'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { TYPES, FLAGS, encodeFrame, decodeFrames } = require('./tlp.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowMs = () => Number(process.hrtime.bigint()) / 1e6;

/**
 * TouchService — 负责把归一化触点送到手机。
 * 优先级：TwT 内核驱动（TLP/1 + touchlined）→ root input 回退 → shell input 回退。
 */
class TouchService extends EventEmitter {
  constructor({ adbPath, serial, info, settings, resourcesPath, log }) {
    super();
    this.adbPath = adbPath;
    this.serial = serial;
    this.info = info;
    this.settings = settings || {};
    this.resourcesPath = resourcesPath;
    this.log = log;
    this.remoteDir = '/data/local/tmp/touchline';
    this.remoteHelper = `${this.remoteDir}/touchlined`;
    this.remoteFallback = `${this.remoteDir}/fallback.sh`;
    this.root = false;
    this.backend = 'none';
    this.helper = null;
    this.helperBuf = Buffer.alloc(0);
    this.helperStarting = null;
    this.helperFlags = 0;
    this.driverFd = -1;
    this.helperTouchReady = false;
    this.fallback = null;
    this.fallbackMode = '';
    this.fallbackStarting = null;
    this.pending = new Map();
    this.latencySent = new Map();
    this.latencies = [];
    this.avgAck = 0;
    this.events = 0;
    this.seq = 0;
    this.stopping = false;
    this.helperLocal = '';
    this.lastStatusAt = 0;
  }

  _nextSeq() {
    this.seq = (this.seq + 1) >>> 0;
    return this.seq || (this.seq = 1);
  }

  _adb(args, timeout = 12000) {
    return new Promise((resolve) => {
      const child = spawn(this.adbPath, args, { windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
      }, timeout);
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { err += d.toString(); });
      child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out, err: String(e) }); });
      child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out, err }); });
    });
  }

  getStatus() {
    return {
      backend: this.backend,
      root: this.root,
      driverFd: this.driverFd,
      driverFound: this.driverFd >= 0,
      helperReady: Boolean(this.helper && !this.helper.killed),
      helperTouchReady: this.helperTouchReady,
      fallbackMode: this.fallbackMode,
      fallbackReady: Boolean(this.fallback && !this.fallback.killed),
      mode: this.settings.touchMode ?? 0,
      avgAck: Number(this.avgAck.toFixed(2)),
      events: this.events,
    };
  }

  _emitStatus() {
    this.lastStatusAt = Date.now();
    this.emit('status', this.getStatus());
  }

  _emitMetrics() {
    this.emit('metrics', { events: this.events, avgAck: Number(this.avgAck.toFixed(2)) });
  }

  async setup() {
    const mk = await this._adb(['-s', this.serial, 'shell', 'mkdir', '-p', this.remoteDir]);
    if (!mk.ok) this.log('warn', 'touch', `创建远端目录失败: ${mk.err.trim()}`);

    // root 检查
    const rootRes = await this._adb(['-s', this.serial, 'shell', 'su -c id'], 8000);
    const rootOut = `${rootRes.out}\n${rootRes.err}`;
    this.root = rootRes.ok && /uid=0/.test(rootOut);
    if (this.root) {
      const uidLine = rootOut.split(/\r?\n/).find((l) => l.includes('uid=0')) || 'uid=0(root)';
      this.log('ok', 'root', `Root 权限已授权：${uidLine.trim()}`);
    } else {
      this.log('warn', 'root', '未获取到 root（su 不可用或被拒绝），驱动模式不可用，将尝试 shell input 回退');
    }

    // 推送回退脚本
    const localFallback = path.join(this.resourcesPath, 'fallback.sh');
    if (fs.existsSync(localFallback)) {
      const p = await this._adb(['-s', this.serial, 'push', localFallback, this.remoteFallback]);
      if (!p.ok) this.log('warn', 'touch', `推送 fallback.sh 失败: ${p.err.trim()}`);
      await this._adb(['-s', this.serial, 'shell', 'chmod', '755', this.remoteFallback]);
    } else {
      this.log('warn', 'touch', `缺少 ${localFallback}`);
    }

    // 推送与 ABI 匹配的 touchlined
    const abi = String(this.info.abi || 'arm64-v8a').includes('64') ? 'arm64-v8a' : 'armeabi-v7a';
    const localHelper = path.join(this.resourcesPath, 'bin', `touchlined-${abi}`);
    this.helperLocal = localHelper;
    this.helperAbi = abi;
    if (fs.existsSync(localHelper)) {
      this.log('info', 'driver', `推送 touchlined (${abi}) → ${this.remoteHelper}`);
      const p = await this._adb(['-s', this.serial, 'push', localHelper, this.remoteHelper], 20000);
      if (p.ok) {
        await this._adb(['-s', this.serial, 'shell', 'chmod', '755', this.remoteHelper]);
      } else {
        this.log('warn', 'driver', `推送 touchlined 失败: ${p.err.trim()}`);
      }
    } else {
      this.log('warn', 'driver', `安装包内未找到 ${localHelper}，驱动模式不可用（可运行 android-helper/build-ndk.sh 重新编译）`);
    }

    const requested = this.settings.touchBackend || 'auto';
    let driverOk = false;

    if (requested === 'auto' || requested === 'driver') {
      const h = await this.startHelper(true).catch((e) => {
        this.log('warn', 'driver', `touchlined 启动失败：${e.message}`);
        return null;
      });
      if (h) {
        driverOk = h.driverReady && h.touchReady;
        if (!h.driverReady) {
          this.log('warn', 'driver', 'TwT_driver 未就绪（MY_CALL 与 /proc/self/fd 均未取得驱动 fd），无法使用内核驱动触控');
        } else if (!h.touchReady) {
          this.log('warn', 'driver', `驱动 fd=${h.driverFd} 已连接，但 TOUCH_INIT(${this.settings.touchMode ?? 0}) 未成功`);
        }
      }
    }

    if (driverOk) {
      this.backend = 'driver';
      this.log('ok', 'driver', `触控后端：TwT 内核驱动（TLP/1，fd=${this.driverFd}，模式 ${this.settings.touchMode ?? 0}）`);
    } else {
      if (requested === 'driver') {
        this.log('warn', 'touch', '按设置要求使用驱动但驱动不可用，已自动回退到 input 注入');
      }
      if (requested === 'root' && !this.root) {
        this.log('warn', 'touch', '设置要求 root 注入，但未获取 root，降级为 shell input');
      }
      const preferRoot = requested !== 'shell' && this.root;
      await this.startFallback(preferRoot);
      if (this.fallback) {
        this.backend = 'fallback';
        this.log('ok', 'touch', `触控后端：${preferRoot && this.fallbackMode === 'root' ? 'root' : 'shell'} input 回退（单点，input motionevent）`);
      } else {
        this.log('error', 'touch', '没有可用的触控后端');
      }
    }
    this._emitStatus();
    return this.getStatus();
  }

  _helperArgs() {
    if (this.root) {
      return ['-s', this.serial, 'shell', 'su', '-c', this.remoteHelper];
    }
    return ['-s', this.serial, 'shell', this.remoteHelper];
  }

  startHelper(initTouch = true) {
    if (this.helper && !this.helper.killed) {
      return Promise.resolve({
        driverReady: this.driverFd >= 0,
        touchReady: this.helperTouchReady,
        driverFd: this.driverFd,
      });
    }
    if (this.helperStarting) return this.helperStarting;
    this.helperStarting = (async () => {
      if (!this.helperLocal || !fs.existsSync(this.helperLocal)) {
        throw new Error('本机缺少 touchlined 可执行文件');
      }
      this.log('info', 'driver', `启动 ${this.remoteHelper}（${this.root ? 'root' : 'shell'}）`);
      const child = spawn(this.adbPath, this._helperArgs(), { windowsHide: true });
      this.helper = child;
      this.helperBuf = Buffer.alloc(0);
      this.driverFd = -1;
      this.helperTouchReady = false;
      this.helperFlags = 0;

      child.stdout.on('data', (chunk) => this._onHelperData(chunk));
      child.stderr.on('data', (chunk) => {
        for (const line of chunk.toString().split(/\r?\n/)) {
          const text = line.trim();
          if (text) this.log('driver', 'driver', text);
        }
      });
      child.on('error', (e) => {
        this.log('error', 'driver', `touchlined 进程错误：${e.message}`);
      });
      child.on('exit', (code) => {
        if (this.helper === child) this.helper = null;
        this._rejectAllPending(new Error(`touchlined 已退出 (code=${code})`));
        if (this.stopping) return;
        if (!this.helper && this.backend === 'driver') {
          this.log('error', 'driver', `touchlined 异常退出 (code=${code})，切换到 input 回退`);
          this.helperTouchReady = false;
          this.backend = 'fallback';
          this.startFallback(this.root).then(() => this._emitStatus());
        }
      });

      const hello = await this._request(TYPES.HELLO, {}, 2500);
      this.helperFlags = hello.flags;
      this.driverFd = hello.x;
      const driverReady = (hello.flags & FLAGS.DRIVER_FD) !== 0 && hello.x >= 0;
      this.log(
        driverReady ? 'ok' : 'warn',
        'driver',
        `TLP/1 握手成功：${hello.payload || 'touchlined'}；driver_fd=${hello.x}${driverReady ? '' : '（驱动未就绪）'}`
      );

      let touchReady = false;
      if (initTouch && driverReady) {
        try {
          const init = await this._request(TYPES.TOUCH_INIT, { x: this.settings.touchMode ?? 0 }, 2500);
          touchReady = (init.flags & FLAGS.OK) !== 0;
          this.helperTouchReady = touchReady;
          this.log(touchReady ? 'ok' : 'warn', 'driver', `TOUCH_INIT → ${init.payload || (touchReady ? 'ok' : 'failed')}`);
        } catch (e) {
          this.log('warn', 'driver', `TOUCH_INIT 失败：${e.message}`);
        }
      }
      return { driverReady, touchReady, driverFd: this.driverFd };
    })();
    return this.helperStarting.finally(() => {
      this.helperStarting = null;
    });
  }

  _onHelperData(chunk) {
    this.helperBuf = Buffer.concat([this.helperBuf, chunk]);
    let idx = this.helperBuf.indexOf('TLP1');
    if (idx > 0) {
      const junk = this.helperBuf.subarray(0, idx).toString('utf8').trim();
      if (junk) this.log('driver', 'driver', `(stdout) ${junk.slice(0, 300)}`);
      this.helperBuf = this.helperBuf.subarray(idx);
    }
    if (idx === -1) {
      if (this.helperBuf.length > 4096) {
        const junk = this.helperBuf.toString('utf8').trim();
        if (junk) this.log('driver', 'driver', `(stdout) ${junk.slice(0, 300)}`);
        this.helperBuf = Buffer.alloc(0);
      }
      return;
    }
    const { frames, rest } = decodeFrames(this.helperBuf);
    this.helperBuf = rest;
    for (const frame of frames) this._handleFrame(frame);
  }

  _handleFrame(frame) {
    const pending = this.pending.get(frame.seq);
    if (frame.type === TYPES.ACK) {
      const ok = (frame.flags & FLAGS.OK) !== 0;
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(frame.seq);
        if (ok) pending.resolve(frame);
        else {
          const err = new Error(frame.payload || `TLP 请求失败 (errno=${frame.x})`);
          err.errno = frame.x;
          pending.reject(err);
        }
        return;
      }
      // 非阻塞触控帧的 ACK：用于统计延迟 / 报告错误
      const sentAt = this.latencySent.get(frame.seq);
      if (sentAt !== undefined) {
        this.latencySent.delete(frame.seq);
        const dt = nowMs() - sentAt;
        this.latencies.push(dt);
        if (this.latencies.length > 60) this.latencies.shift();
        this.avgAck = this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length;
        if (this.events % 12 === 0) this.emit('metrics', { events: this.events, avgAck: Number(this.avgAck.toFixed(2)) });
      }
      if (!ok) this.log('warn', 'driver', `触控帧被驱动拒绝：${frame.payload || 'errno=' + frame.x}`);
      return;
    }
    if (frame.type === TYPES.ERROR) {
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(frame.seq);
        pending.reject(new Error(frame.payload || 'TLP error'));
      } else {
        this.log('warn', 'driver', `helper error：${frame.payload}`);
      }
      return;
    }
    if (frame.type === TYPES.LOG) {
      this.log('driver', 'driver', frame.payload);
      return;
    }
    if (pending) {
      clearTimeout(pending.timer);
      this.pending.delete(frame.seq);
      pending.resolve(frame);
    }
  }

  _rejectAllPending(err) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  _request(type, fields = {}, timeout = 1800) {
    if (!this.helper || this.helper.killed) return Promise.reject(new Error('touchlined 未运行'));
    const seq = this._nextSeq();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error(`TLP 请求超时（type=${type}, seq=${seq}）`));
      }, timeout);
      this.pending.set(seq, { resolve, reject, timer, type });
      try {
        this.helper.stdin.write(encodeFrame({ type, seq, ...fields }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(seq);
        reject(e);
      }
    });
  }

  _sendTracked(type, fields = {}) {
    if (!this.helper || this.helper.killed) return false;
    const seq = this._nextSeq();
    try {
      this.helper.stdin.write(encodeFrame({ type, seq, ...fields }));
    } catch {
      return false;
    }
    this.latencySent.set(seq, nowMs());
    if (this.latencySent.size > 240) {
      const oldest = this.latencySent.keys().next().value;
      this.latencySent.delete(oldest);
    }
    this.events += 1;
    return true;
  }

  async startFallback(preferRoot) {
    if (this.fallback && !this.fallback.killed) return;
    if (this.fallbackStarting) return this.fallbackStarting;
    this.fallbackStarting = (async () => {
      const useRoot = Boolean(preferRoot && this.root);
      const args = useRoot
        ? ['-s', this.serial, 'shell', 'su', '-c', `sh ${this.remoteFallback}`]
        : ['-s', this.serial, 'shell', `sh ${this.remoteFallback}`];
      const child = spawn(this.adbPath, args, { windowsHide: true });
      this.fallback = child;
      this.fallbackMode = useRoot ? 'root' : 'shell';
      child.stdin.on('error', () => {});
      child.stderr.on('data', (d) => {
        const text = d.toString().trim();
        if (text) this.log('touch', 'touch', `fallback: ${text.slice(0, 240)}`);
      });
      child.on('error', () => {});
      child.on('exit', (code) => {
        if (this.fallback === child) {
          this.fallback = null;
          if (!this.stopping && this.backend === 'fallback') {
            this.log('warn', 'touch', `input 回退桥已退出 (code=${code})`);
          }
        }
      });
      this.log('info', 'touch', `启动 input 回退桥（${useRoot ? 'su root' : 'shell'}）`);
      await sleep(260);
      if (child.exitCode !== null && useRoot && !this.stopping) {
        this.log('warn', 'touch', 'root 回退桥未能保持运行，降级为 shell input');
        this.fallback = null;
        this.fallbackStarting = null;
        return this.startFallback(false);
      }
    })();
    try {
      await this.fallbackStarting;
    } finally {
      this.fallbackStarting = null;
    }
  }

  async ensureFallback() {
    if (this.fallback && !this.fallback.killed && this.fallback.exitCode === null) return this.fallback;
    await this.startFallback(this.root);
    return this.fallback;
  }

  _toPx(nx, ny) {
    const clamp = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
    return {
      x: Math.min(this.info.width - 1, Math.round(clamp(nx) * this.info.width)),
      y: Math.min(this.info.height - 1, Math.round(clamp(ny) * this.info.height)),
    };
  }

  async send(action, nx, ny, slot = 0) {
    const { x, y } = this._toPx(nx, ny);
    if (this.backend === 'driver' && this.helper) {
      const type = action === 'down' ? TYPES.TOUCH_DOWN : action === 'up' ? TYPES.TOUCH_UP : TYPES.TOUCH_MOVE;
      const ok = this._sendTracked(type, { x, y, slot: slot & 0x0f });
      if (ok && this.events % 20 === 0) this._emitMetrics();
      return ok;
    }
    if (this.backend === 'fallback') {
      const bridge = await this.ensureFallback();
      if (!bridge || !bridge.stdin.writable) return false;
      const op = action === 'down' ? 'D' : action === 'up' ? 'U' : 'M';
      try {
        bridge.stdin.write(`${op} ${x} ${y}\n`);
      } catch {
        return false;
      }
      this.events += 1;
      if (this.events % 20 === 0) this._emitMetrics();
      return true;
    }
    return false;
  }

  async keyevent(keycode) {
    if (!/^[A-Z0-9_]+$/.test(String(keycode))) return false;
    const bridge = await this.ensureFallback();
    if (!bridge || !bridge.stdin.writable) return false;
    try {
      bridge.stdin.write(`K ${keycode}\n`);
      return true;
    } catch {
      return false;
    }
  }

  async probeDriver() {
    if (!this.helper || this.helper.killed) {
      try {
        await this.startHelper(false);
      } catch (e) {
        return { ok: false, lines: [`无法启动 touchlined：${e.message}`], flags: 0, driverFd: -1 };
      }
    }
    try {
      const res = await this._request(TYPES.PROBE, {}, 3000);
      this.driverFd = res.x;
      this.helperFlags = res.flags;
      return {
        ok: true,
        lines: String(res.payload || '').split(/\r?\n/).filter(Boolean),
        flags: res.flags,
        driverFd: res.x,
      };
    } catch (e) {
      return { ok: false, lines: [`驱动探测失败：${e.message}`], flags: 0, driverFd: -1 };
    }
  }

  async driverInit(mode) {
    if (mode !== 0 && mode !== 1) return { ok: false, message: '仅支持触摸模式 0 或 1' };
    if (!this.helper || this.helper.killed) {
      try {
        await this.startHelper(false);
      } catch (e) {
        return { ok: false, message: `无法启动 touchlined：${e.message}` };
      }
    }
    try {
      const res = await this._request(TYPES.TOUCH_INIT, { x: mode }, 2500);
      this.helperTouchReady = true;
      this.settings.touchMode = mode;
      this._emitStatus();
      return { ok: true, message: res.payload || `触摸初始化成功（模式 ${mode}）` };
    } catch (e) {
      this.helperTouchReady = false;
      this._emitStatus();
      return { ok: false, message: e.message };
    }
  }

  async testTouch(nx = 0.5, ny = 0.5) {
    const okDown = await this.send('down', nx, ny, 0);
    await sleep(80);
    const okUp = await this.send('up', nx, ny, 0);
    return okDown && okUp;
  }

  stop() {
    this.stopping = true;
    this._rejectAllPending(new Error('TouchService stopped'));
    for (const child of [this.helper, this.fallback]) {
      if (!child) continue;
      try { child.stdin.end(); } catch {}
      try { child.kill(); } catch {}
    }
    this.helper = null;
    this.fallback = null;
    this.helperStarting = null;
    this.fallbackStarting = null;
    this.backend = 'none';
  }
}

module.exports = { TouchService };
