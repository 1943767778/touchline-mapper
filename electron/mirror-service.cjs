'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { WebSocketServer } = require('ws');
const { run, getFreePort } = require('./adb.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const H264_FOURCC = 0x68323634; // 'h264'
const SCRCPY_VERSION = '5.1';

/**
 * MirrorService — 手机画面采集与转发。
 * 主通道：scrcpy-server v5.1（仅视频、raw 帧透传），H.264 经本地 WebSocket 交给渲染进程 WebCodecs 解码。
 * 回退通道：定时 `adb exec-out screencap -p` 截图（2~3 fps，无需额外二进制）。
 */
class MirrorService extends EventEmitter {
  constructor({ adbPath, serial, info, settings, resourcesPath, log }) {
    super();
    this.adbPath = adbPath;
    this.serial = serial;
    this.info = info;
    this.settings = settings || {};
    this.resourcesPath = resourcesPath;
    this.log = log;
    this.mode = 'idle';
    this.wss = null;
    this.wsUrl = '';
    this.client = null;
    this.server = null;
    this.socket = null;
    this.forwardPort = 0;
    this.remoteJar = '/data/local/tmp/touchline/scrcpy-server.jar';
    this.stopping = false;
    this.pending = [];
    this.pendingBytes = 0;
    this.meta = null;
    this._metaWaiter = null;
    this._serverLogs = [];
    this._buf = Buffer.alloc(0);
    this._phase = 'codec';
    this._wsToken = '';
    this._wsPath = '';
  }

  async _startWs() {
    this._wsToken = crypto.randomBytes(12).toString('hex');
    this._wsPath = `/stream/${this._wsToken}`;
    this.meta = null;
    this.pending = [];
    this.pendingBytes = 0;
    this.client = null;
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: this._wsPath });
    this.wss = wss;
    await new Promise((resolve, reject) => {
      wss.once('listening', resolve);
      wss.once('error', reject);
    });
    const port = wss.address().port;
    this.wsUrl = `ws://127.0.0.1:${port}${this._wsPath}`;
    wss.on('connection', (ws) => {
      this.client = ws;
      ws.on('close', () => {
        if (this.client === ws) this.client = null;
      });
      ws.on('error', () => {});
      if (this.meta) {
        try { ws.send(JSON.stringify({ type: 'meta', ...this.meta })); } catch {}
      }
      const queued = this.pending;
      this.pending = [];
      this.pendingBytes = 0;
      for (const frame of queued) {
        if (ws.readyState === 1) ws.send(frame, { binary: true });
      }
      this.log('info', 'video', '渲染端已连接 H.264 本地视频流');
    });
  }

  _broadcastMeta() {
    if (this.client && this.client.readyState === 1) {
      try { this.client.send(JSON.stringify({ type: 'meta', ...this.meta })); } catch {}
    }
  }

  _broadcastPacket(flagsByte, payload) {
    const frame = Buffer.allocUnsafe(payload.length + 1);
    frame[0] = flagsByte;
    payload.copy(frame, 1);
    if (this.client && this.client.readyState === 1) {
      this.client.send(frame, { binary: true });
      return;
    }
    this.pending.push(frame);
    this.pendingBytes += frame.length;
    while (this.pendingBytes > 8 * 1024 * 1024 && this.pending.length > 1) {
      const dropped = this.pending.shift();
      this.pendingBytes -= dropped.length;
    }
  }

  _rejectMeta(err) {
    if (this._metaWaiter) {
      const w = this._metaWaiter;
      this._metaWaiter = null;
      w.reject(err);
    }
  }

  _attachSocket(socket) {
    this.socket = socket;
    this._buf = Buffer.alloc(0);
    this._phase = 'codec';
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onVideoData(chunk));
    socket.on('error', (e) => {
      if (this.stopping) return;
      this.log('warn', 'video', `scrcpy 视频 socket 错误：${e.message}`);
      this._rejectMeta(e);
    });
    socket.on('close', () => {
      if (this.stopping) return;
      this._rejectMeta(new Error('scrcpy 视频流提前关闭'));
      if (this.mode === 'scrcpy') {
        this.log('warn', 'video', 'scrcpy 视频流已断开');
        this.emit('status', { mode: 'failed', error: 'scrcpy 视频流已断开' });
      }
    });
  }

  _onVideoData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    try {
      for (;;) {
        if (this._phase === 'codec') {
          if (this._buf.length < 4) return;
          const fourcc = this._buf.readUInt32BE(0);
          this._buf = this._buf.subarray(4);
          if (fourcc !== H264_FOURCC) {
            throw new Error(`不支持的视频编码 fourcc=0x${fourcc.toString(16)}（仅支持 H.264）`);
          }
          this._phase = 'session';
        } else if (this._phase === 'session') {
          if (this._buf.length < 12) return;
          const flags = this._buf.readUInt32BE(0);
          const width = this._buf.readUInt32BE(4);
          const height = this._buf.readUInt32BE(8);
          this._buf = this._buf.subarray(12);
          if ((flags & 0x80000000) === 0 || width < 16 || height < 16 || width > 10000 || height > 10000) {
            throw new Error(`无效的会话元数据 flags=0x${flags.toString(16)} size=${width}x${height}`);
          }
          this.meta = { width, height, codec: 'h264' };
          this._phase = 'packets';
          this._broadcastMeta();
          this.log('ok', 'video', `scrcpy 会话已建立：${width}×${height} H.264`);
          if (this._metaWaiter) {
            const w = this._metaWaiter;
            this._metaWaiter = null;
            w.resolve(this.meta);
          }
        } else {
          if (this._buf.length < 12) return;
          const ptsFlags = this._buf.readBigUInt64BE(0);
          const size = this._buf.readUInt32BE(8);
          if (size === 0 || size > 24 * 1024 * 1024) throw new Error(`异常的视频包大小：${size}`);
          if (this._buf.length < 12 + size) return;
          const payload = Buffer.from(this._buf.subarray(12, 12 + size));
          this._buf = this._buf.subarray(12 + size);
          const isConfig = (ptsFlags & (1n << 62n)) !== 0n;
          const isKey = (ptsFlags & (1n << 61n)) !== 0n;
          this._broadcastPacket(isConfig ? 1 : isKey ? 2 : 0, payload);
        }
      }
    } catch (e) {
      this.log('error', 'video', `解析视频流失败：${e.message}`);
      this._rejectMeta(e);
      this.emit('status', { mode: 'failed', error: e.message });
    }
  }

  _openSocket(port, timeoutMs = 1200) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        socket.destroy();
        reject(new Error('connect timeout'));
      }, timeoutMs);
      socket.once('connect', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once('error', (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  _waitForMeta(timeoutMs) {
    if (this.meta) return Promise.resolve(this.meta);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._metaWaiter) this._metaWaiter = null;
        reject(new Error('等待 scrcpy 会话元数据超时'));
      }, timeoutMs);
      this._metaWaiter = {
        resolve: (m) => { clearTimeout(timer); resolve(m); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
    });
  }

  async _startScrcpy() {
    const jar = path.join(this.resourcesPath, `scrcpy-server-v${SCRCPY_VERSION}`);
    if (!fs.existsSync(jar)) throw new Error(`缺少 ${path.basename(jar)}`);
    const maxSize = Number(this.settings.videoMaxSize) || 1280;
    const maxFps = Number(this.settings.maxFps) || 60;
    const bitrate = maxSize >= 1600 ? 12000000 : maxSize >= 1080 ? 8000000 : 5000000;

    this.log('info', 'video', `推送 scrcpy-server v${SCRCPY_VERSION}（Android 端仅负责采集与 H.264 编码）`);
    const push = await run(this.adbPath, ['-s', this.serial, 'push', jar, this.remoteJar], { timeout: 25000 });
    if (!push.ok) throw new Error(`推送 scrcpy-server 失败：${(push.stderr || push.error).trim()}`);

    const port = await getFreePort();
    this.forwardPort = port;
    const scid = crypto.randomInt(0, 0x7fffffff);
    const scidHex = scid.toString(16).padStart(8, '0');
    const socketName = `scrcpy_${scidHex}`;
    const fwd = await run(this.adbPath, ['-s', this.serial, 'forward', `tcp:${port}`, `localabstract:${socketName}`]);
    if (!fwd.ok) throw new Error(`adb forward 失败：${(fwd.stderr || fwd.error).trim()}`);

    const serverArgs = [
      '-s', this.serial, 'shell',
      `CLASSPATH=${this.remoteJar}`, 'app_process', '/', 'com.genymobile.scrcpy.Server', SCRCPY_VERSION,
      `scid=${scidHex}`,
      'log_level=info',
      'audio=false',
      'video=true',
      'control=false',
      'tunnel_forward=true',
      'send_dummy_byte=false',
      'send_device_meta=false',
      'cleanup=false',
      `max_size=${maxSize}`,
      `max_fps=${maxFps}`,
      `video_bit_rate=${bitrate}`,
    ];
    this.log('info', 'video', `启动采集：max_size=${maxSize}, max_fps=${maxFps}, bitrate=${(bitrate / 1e6).toFixed(1)}Mbps`);
    const child = spawn(this.adbPath, serverArgs, { windowsHide: true });
    this.server = child;
    this._serverLogs = [];
    const collect = (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        this._serverLogs.push(t);
        if (this._serverLogs.length > 20) this._serverLogs.shift();
        if (/error|exception|fail|fatal/i.test(t)) this.log('warn', 'video', `scrcpy: ${t.slice(0, 260)}`);
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (e) => this.log('warn', 'video', `scrcpy 进程错误：${e.message}`));
    child.on('exit', (code) => {
      if (this.stopping) return;
      if (this.mode !== 'scrcpy' && this._metaWaiter) {
        this._rejectMeta(new Error(`scrcpy-server 提前退出 (code=${code})`));
      } else if (this.mode === 'scrcpy' && code !== 0) {
        this.log('warn', 'video', `scrcpy-server 退出 (code=${code})`);
      }
    });

    // 等待 adb forward 与设备端 LocalServerSocket 就绪
    const deadline = Date.now() + 9000;
    let socket = null;
    let lastErr = null;
    while (Date.now() < deadline && !this.stopping) {
      if (child.exitCode !== null) break;
      try {
        socket = await this._openSocket(port);
        break;
      } catch (e) {
        lastErr = e;
        await sleep(180);
      }
    }
    if (!socket) {
      const tail = this._serverLogs.slice(-3).join(' | ');
      throw new Error(`连接 scrcpy 视频流超时${lastErr ? `（${lastErr.message}）` : ''}${tail ? `：${tail}` : ''}`);
    }
    this._attachSocket(socket);
    await this._waitForMeta(6000);
    this.mode = 'scrcpy';
    return { mode: 'scrcpy', wsUrl: this.wsUrl, width: this.meta.width, height: this.meta.height, transport: 'scrcpy-v5.1' };
  }

  async _stopScrcpy() {
    if (this.socket) {
      try { this.socket.destroy(); } catch {}
      this.socket = null;
    }
    if (this.server) {
      try { this.server.kill(); } catch {}
      this.server = null;
    }
    if (this.forwardPort) {
      await run(this.adbPath, ['-s', this.serial, 'forward', '--remove', `tcp:${this.forwardPort}`], { timeout: 4000 }).catch(() => {});
      this.forwardPort = 0;
    }
    this._rejectMeta(new Error('mirror stopped'));
    this.meta = null;
    this._phase = 'codec';
    this._buf = Buffer.alloc(0);
  }

  async start() {
    await this.stop();
    this.stopping = false;
    await this._startWs();
    try {
      return await this._startScrcpy();
    } catch (e) {
      this.log('warn', 'video', `scrcpy 通道不可用：${e.message}；回退为 screencap 截图镜像`);
      await this._stopScrcpy();
      this.mode = 'screencap';
      return { mode: 'screencap', wsUrl: '', error: e.message };
    }
  }

  /** 会话进行中手动切换到截图镜像 */
  async fallback() {
    this.stopping = true;
    await this._stopScrcpy();
    if (this.wss) {
      for (const c of this.wss.clients) { try { c.close(); } catch {} }
      try { this.wss.close(); } catch {}
      this.wss = null;
    }
    this.mode = 'screencap';
    this.stopping = false;
    this.log('warn', 'video', '已切换到 screencap 截图镜像');
    return { mode: 'screencap' };
  }

  async grabFrame() {
    const res = await run(this.adbPath, ['-s', this.serial, 'exec-out', 'screencap', '-p'], { timeout: 8000, maxBuffer: 48 * 1024 * 1024 });
    if (!res.ok || !res.raw || res.raw.length < 100) {
      throw new Error((res.stderr || res.error || 'screencap 无输出').trim().slice(0, 200));
    }
    const b64 = res.raw.toString('base64');
    return { dataUrl: `data:image/png;base64,${b64}`, width: this.info.width, height: this.info.height, at: Date.now() };
  }

  async stop() {
    this.stopping = true;
    await this._stopScrcpy();
    if (this.wss) {
      for (const c of this.wss.clients) { try { c.close(); } catch {} }
      try { this.wss.close(); } catch {}
      this.wss = null;
    }
    this.client = null;
    this.mode = 'idle';
    this.wsUrl = '';
    this.pending = [];
    this.pendingBytes = 0;
  }
}

module.exports = { MirrorService, SCRCPY_VERSION };
