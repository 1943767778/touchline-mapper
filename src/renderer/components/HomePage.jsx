import React, { useMemo } from 'react';
import {
  ArrowRight, ArrowUpRight, Cpu, FolderUp, Gamepad2, Lock, Maximize2, Plug,
  Radio, RotateCw, ShieldCheck, Sparkles, Stethoscope, Usb, Wifi, Waves, Zap,
} from 'lucide-react';
import { PhoneCanvas, PhoneFrame } from './PhoneCanvas.jsx';
import { KeyCap, Sparkbars, Toggle, Dot } from './ui.jsx';
import { BACKEND_LABEL, formatTime, keyTriggerText, typeLabel } from '../lib/data.js';

function CardHead({ title, sub, action }) {
  return (
    <div className="card-head">
      <div>
        <h3>{title}</h3>
        {sub && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

function keyTypeIcon(type) {
  if (type === 'wheel') return <Waves size={13} />;
  if (type === 'swipe') return <ArrowRight size={13} />;
  if (type === 'hold') return <Zap size={13} />;
  return <Sparkles size={13} />;
}

export default function HomePage({
  device, touchStatus, metrics, logs, activeProfile, gameMode, onToggleGameMode,
  onEnterMirror, onOpenConnect, onEditProfile, onNavigate, onProbe, onNeedFallback,
  bridge, latencyHistory, mirrorStats, emitTouch, emitKey, landscape, onToggleLandscape,
}) {
  const demo = Boolean(device && device.demo);
  const backend = demo ? 'driver' : device?.backend || touchStatus?.backend || 'none';
  const backendName = BACKEND_LABEL[backend] || BACKEND_LABEL.none;
  const avg = demo ? metrics.avgAck || 1.84 : touchStatus?.avgAck || 0;
  const events = demo ? metrics.events : touchStatus?.events || metrics.events || 0;
  const driverFd = demo ? touchStatus?.driverFd ?? 42 : touchStatus?.driverFd;
  const root = demo ? true : Boolean(touchStatus?.root);
  const isWifi = !demo && device?.transport === 'wifi';
  const fps = demo ? 60 : mirrorStats?.fps || 0;
  const width = device?.videoWidth || device?.width || 0;
  const height = device?.videoHeight || device?.height || 0;
  const joyKey = activeProfile?.keys?.find((k) => k.type === 'wheel');
  const joystick = joyKey ? { x: joyKey.x, y: joyKey.y, radius: joyKey.radius } : undefined;
  const keys = activeProfile?.keys || [];

  const bars = useMemo(() => {
    if (demo) {
      return Array.from({ length: 28 }, (_, i) => {
        const base = 1.75 + Math.sin(i * 0.72 + events * 0.11) * 0.34 + Math.sin(i * 1.91) * 0.14;
        return Math.max(0.8, base);
      });
    }
    const src = (latencyHistory || []).filter((n) => Number.isFinite(n) && n > 0).slice(-28);
    if (!src.length) return new Array(28).fill(0);
    const padded = new Array(Math.max(0, 28 - src.length)).fill(0).concat(src);
    return padded;
  }, [demo, events, latencyHistory]);

  const listKeys = keys.slice(0, 7);
  const transportLabel = demo ? '演示引擎' : device?.videoMode === 'scrcpy' ? 'scrcpy v5.1 · H.264' : 'screencap 截图';

  return (
    <div className="page page-home">
      <header className="page-head">
        <div>
          <p className="eyebrow">DEVICE WORKBENCH</p>
          <h1>设备工作台</h1>
          <p className="page-sub">把键盘和鼠标，变成手机上的指尖。低延迟、可编程、看得见每一次触控。</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={onOpenConnect}>
            <Plug size={15} /> {device ? (demo ? '连接真实设备' : '设备与连接') : '连接设备'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onEnterMirror} disabled={!device}>
            <Maximize2 size={15} /> 全屏镜像
          </button>
        </div>
      </header>

      <div className="bento">
        {/* ------------------------------ Hero ------------------------------ */}
        <section className="card hero-card">
          <div className="hero-glow" />
          <div className="hero-grid">
            <div className="hero-copy">
              <div className="hero-badges">
                {device ? (
                  <>
                    <span className={`pill ${demo ? 'pill-amber' : 'pill-accent'}`}>
                      <Dot tone={demo ? 'amber' : 'accent'} pulse={!demo} />
                      {demo ? '演示模式' : isWifi ? '已连接 · WiFi' : '已连接 · USB'}
                    </span>
                    <span className={`pill ${root ? 'pill-soft' : 'pill-warn'}`}>
                      <ShieldCheck size={12} /> {root ? 'Root 已授权' : '未获取 Root'}
                    </span>
                    <span className="pill pill-soft">{isWifi ? <Wifi size={12} /> : <Usb size={12} />} {isWifi ? '无线 ADB' : 'ADB 通道'}</span>
                  </>
                ) : (
                  <span className="pill pill-muted"><Plug size={12} /> 等待设备接入</span>
                )}
              </div>

              {device ? (
                <>
                  <h2 className="hero-title">
                    <span className="hero-brand">{device.brand}</span>
                    {device.model}
                  </h2>
                  <p className="hero-meta">
                    Android {device.release} · API {device.sdk} · {device.width}×{device.height} · {device.abi}
                  </p>

                  <div className="hero-stats">
                    <div className="hero-stat">
                      <span className="stat-label"><Cpu size={12} /> 触控后端</span>
                      <strong>{backendName}</strong>
                      <em>{backend === 'driver' ? `fd=${driverFd ?? '—'} · 模式 ${touchStatus?.mode ?? 0}` : backend === 'fallback' ? '单点 input motionevent' : '等待设备'}</em>
                    </div>
                    <div className="hero-stat">
                      <span className="stat-label"><Radio size={12} /> 画面通道</span>
                      <strong>{transportLabel}</strong>
                      <em>{demo ? '60 fps · 9:20 演示画面' : `${fps || '—'} fps · ${width}×${height}`}</em>
                    </div>
                    <div className="hero-stat">
                      <span className="stat-label"><Zap size={12} /> 确认延迟</span>
                      <strong className="num">{avg ? avg.toFixed(2) : '—'}<small> ms</small></strong>
                      <em>TLP/1 ACK 往返 · {events.toLocaleString()} 次事件</em>
                    </div>
                  </div>

                  <div className="hero-cta">
                    <button type="button" className="btn btn-primary btn-lg" onClick={onEnterMirror}>
                      <Maximize2 size={16} /> 进入全屏镜像
                    </button>
                    <button type="button" className="btn btn-glass btn-lg" onClick={onEditProfile}>
                      <Gamepad2 size={16} /> 编辑键位
                    </button>
                    <button type="button" className="btn btn-icon btn-glass" onClick={onProbe} title="驱动连通性自检">
                      <Stethoscope size={16} />
                    </button>
                  </div>

                  <div className="hero-foot">
                    <span className="mono-chip">TLP/1</span>
                    <span>{demo ? '当前为演示设备，所有数字均由本地演示引擎生成' : '自研事件协议运行在 adb 根进程的标准输入输出上'}</span>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="hero-title">还没有连接手机</h2>
                  <p className="hero-meta">用数据线连接手机，并授权 USB 调试与 Root。Touchline 会自动部署触控桥并检测 TwT 驱动。</p>
                  <div className="hero-cta">
                    <button type="button" className="btn btn-primary btn-lg" onClick={onOpenConnect}>
                      <Plug size={16} /> 连接设备
                    </button>
                    <button type="button" className="btn btn-glass btn-lg" onClick={onOpenConnect}>
                      <Sparkles size={16} /> 查看连接方式
                    </button>
                  </div>
                  <ul className="hero-steps">
                    <li><span>01</span> 数据线连接电脑，手机端确认 USB 调试授权</li>
                    <li><span>02</span> 授权 Root（KernelSU / Magisk / APatch 均可）</li>
                    <li><span>03</span> 载入 TwT 驱动后，在「日志」中一键完成连通性自检</li>
                  </ul>
                </>
              )}
            </div>

            <div className="hero-visual">
              {device ? (
                <PhoneFrame className="hero-phone" glow landscape={landscape}>
                  <PhoneCanvas
                    device={device}
                    interactive
                    emitTouch={emitTouch}
                    emitKey={emitKey}
                    joystick={joystick}
                    bridge={bridge}
                    onNeedFallback={onNeedFallback}
                    landscape={landscape}
                  />
                </PhoneFrame>
              ) : (
                <div className="hero-empty-visual">
                  <div className="empty-phone-outline">
                    <Usb size={30} />
                    <span>USB-C</span>
                  </div>
                  <p>等待数据线握手</p>
                </div>
              )}
              {device && (
                <div className="hero-float-tag tag-top">
                  <span className="float-icon"><Gamepad2 size={13} /></span>
                  <div><strong>{activeProfile?.name || '默认配置'}</strong><em>{keys.length} 个键位 · {gameMode ? '游戏模式已开启' : '游戏模式已关闭'}</em></div>
                </div>
              )}
              {device && (
                <div className="hero-float-tag tag-bottom">
                  <span className="float-pulse" />
                  <div><strong>{demo ? '演示画面' : device.videoMode === 'scrcpy' ? '实时画面' : '截图镜像'}</strong><em>{demo ? '可用 WASD 与鼠标直接操作' : '左键点击 · 右键返回 · 滚轮滑动'}</em></div>
                </div>
              )}
              {device && (
                <button
                  type="button"
                  className="hero-rotate-btn"
                  onClick={onToggleLandscape}
                  title={landscape ? '切换为竖屏' : '切换为横屏（射击游戏）'}
                >
                  <RotateCw size={15} /> {landscape ? '竖屏' : '横屏'}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* ------------------------------ 链路状态 ------------------------------ */}
        <section className="card link-card">
          <CardHead
            title="链路状态"
            sub="TRANSPORT & TOUCH ENGINE"
            action={<button type="button" className="text-link" onClick={onProbe}>驱动自检 <ArrowUpRight size={13} /></button>}
          />
          <div className="link-grid">
            <div className="link-col">
              <p className="mini-label"><Usb size={12} /> 传输通道</p>
              <div className={`link-row ${device ? 'is-active' : 'is-muted'}`}>
                <span className="link-row-title">ADB over USB</span>
                <span className={`tag ${device ? 'tag-accent' : 'tag-muted'}`}>{device ? (demo ? '演示' : '已连接') : '未连接'}</span>
              </div>
              <p className="link-desc">数据线直连，不依赖手机端安装 App。</p>
              <div className={`link-row ${device?.transport === 'wifi' ? 'is-active' : 'is-muted'}`}>
                <span className="link-row-title"><Radio size={12} style={{ verticalAlign: -2, marginRight: 4 }} /> WiFi 局域网投屏</span>
                <span className={`tag ${device?.transport === 'wifi' ? 'tag-accent' : 'tag-muted'}`}>{device?.transport === 'wifi' ? '已连接' : '可用'}</span>
              </div>
              <p className="link-desc">开启一次无线调试即可拔线，投屏与触控走局域网。</p>
              <div className="link-row is-muted">
                <span className="link-row-title">AOA 免调试直连</span>
                <span className="tag tag-muted"><Lock size={10} /> 需伴侣 APK</span>
              </div>
              <p className="link-desc">需安卓伴侣 APK 切换配件模式，规划中。</p>
            </div>
            <div className="link-divider" />
            <div className="link-col">
              <p className="mini-label"><Cpu size={12} /> 触控引擎</p>
              <div className="engine-rows">
                <div><span>当前后端</span><strong className={backend === 'driver' ? 'ok' : ''}>{backendName}</strong></div>
                <div><span>驱动 FD</span><strong className="mono">{driverFd != null && driverFd >= 0 ? `fd ${driverFd}` : '未发现'}</strong></div>
                <div><span>触摸模式</span><strong>{`模式 ${touchStatus?.mode ?? 0}`}</strong></div>
                <div><span>平均 ACK</span><strong className="mono">{avg ? `${avg.toFixed(2)} ms` : '—'}</strong></div>
              </div>
              <div className={`engine-note ${backend === 'driver' ? 'is-ok' : 'is-warn'}`}>
                <span className="status-dot tone-accent" />
                {backend === 'driver' ? 'TwT 驱动已挂载，触控走内核层 ioctl' : backend === 'fallback' ? '驱动未就绪，已回退到 input 注入' : '连接设备后自动检测'}
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------ 当前键位 ------------------------------ */}
        <section className="card profile-card">
          <CardHead
            title="当前键位"
            sub={activeProfile ? `${activeProfile.name} · ${activeProfile.game}` : '尚未选择配置'}
            action={<button type="button" className="text-link" onClick={onEditProfile}>编辑 <ArrowRight size={13} /></button>}
          />
          <div className="profile-bar">
            <span className="profile-count"><Gamepad2 size={13} /> {keys.length} 个键位</span>
            <span className="profile-tip">WASD 驱动轮盘，其余按键按位置触发触点</span>
            <label className="inline-switch">
              游戏模式
              <Toggle checked={gameMode} onChange={onToggleGameMode} label="游戏模式" />
            </label>
          </div>
          <div className="key-grid">
            {listKeys.map((k) => (
              <div key={k.id} className={`key-line ${k.type === 'wheel' ? 'is-wide' : ''}`}>
                <span className={`key-type type-${k.type}`}>{keyTypeIcon(k.type)}</span>
                <span className="key-name">{k.name}</span>
                {k.type === 'wheel' ? (
                  <span className="key-bind">
                    <KeyCap code={k.up} /><KeyCap code={k.left} /><KeyCap code={k.down} /><KeyCap code={k.right} />
                  </span>
                ) : (
                  <span className="key-bind"><KeyCap code={k.code} /></span>
                )}
              </div>
            ))}
            {!keys.length && <div className="empty-inline">这个配置还没有键位，点击「编辑」开始添加。</div>}
          </div>
        </section>

        {/* ------------------------------ 性能 ------------------------------ */}
        <section className="card perf-card">
          <CardHead title="触控延迟" sub="TLP/1 ACK ROUND TRIP" action={<span className="live-tag"><span className="live-dot" /> 实时</span>} />
          <div className="perf-main">
            <span className="big-num">{avg ? avg.toFixed(2) : '—'}<small> ms</small></span>
            <span className="perf-note">{demo ? '演示采样' : '最近 28 次'}</span>
          </div>
          <Sparkbars values={bars} height={44} />
          <div className="perf-foot">
            <span>事件总数 <strong>{events.toLocaleString()}</strong></span>
            <span>目标 <strong>&lt; 3 ms</strong></span>
          </div>
        </section>

        {/* ------------------------------ 快捷操作 ------------------------------ */}
        <section className="card quick-card">
          <CardHead title="快捷操作" sub="QUICK ACTIONS" />
          <div className="quick-list">
            <button type="button" onClick={onEnterMirror} disabled={!device}>
              <span className="quick-ic"><Maximize2 size={15} /></span>
              <span><strong>全屏镜像</strong><em>进入游戏操控视图</em></span>
            </button>
            <button type="button" onClick={onProbe} disabled={!device}>
              <span className="quick-ic"><Stethoscope size={15} /></span>
              <span><strong>驱动连通性测试</strong><em>探测 TwT_driver 与 TOUCH_INIT</em></span>
            </button>
            <button type="button" onClick={() => onNavigate('transfer')}>
              <span className="quick-ic"><FolderUp size={15} /></span>
              <span><strong>发送文件到手机</strong><em>/sdcard/Download/Touchline</em></span>
            </button>
          </div>
        </section>

        {/* ------------------------------ 实时动态 ------------------------------ */}
        <section className="card log-card">
          <CardHead
            title="实时动态"
            sub="RECENT ACTIVITY"
            action={<button type="button" className="text-link" onClick={() => onNavigate('logs')}>全部日志 <ArrowUpRight size={13} /></button>}
          />
          <div className="home-logs">
            {logs.slice(-4).reverse().map((l) => (
              <div key={l.id} className="home-log-row">
                <span className={`log-dot lv-${l.level}`} />
                <span className="log-time">{formatTime(l.ts)}</span>
                <span className="log-scope">{l.scope}</span>
                <span className="log-text">{l.msg}</span>
              </div>
            ))}
            {!logs.length && <div className="empty-inline">暂无日志</div>}
          </div>
        </section>
      </div>
    </div>
  );
}
