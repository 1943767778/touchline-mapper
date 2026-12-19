import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Check, CircleCheck, Cpu, KeyRound, Loader2, Plug, RefreshCw, ShieldCheck,
  Smartphone, Sparkles, Terminal, Usb, Wifi, WifiOff, Zap, X,
} from 'lucide-react';
import { Dot } from './ui.jsx';
import { BACKEND_LABEL } from '../lib/data.js';

export default function ConnectModal({
  open, onClose, bridge, env, device, onConnected, onDisconnect, onUseDemo, showToast,
}) {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [listError, setListError] = useState('');
  const [tab, setTab] = useState('usb');            // 'usb' | 'wifi'
  const [wifiIp, setWifiIp] = useState('');
  const [wifiHost, setWifiHost] = useState('');
  const [wifiPort, setWifiPort] = useState('5555');
  const [wifiInfo, setWifiInfo] = useState('');
  // Android 11+ 无线调试配对（免 USB）：配对端口/配对码，与连接端口分离
  const [pairHost, setPairHost] = useState('');
  const [pairPort, setPairPort] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [pairInfo, setPairInfo] = useState('');
  const [pairDone, setPairDone] = useState('');            // 配对成功的主机 IP
  const [pairConnectPort, setPairConnectPort] = useState(''); // 配对后的连接端口（兜底：自动发现失败时手填）
  const [discovering, setDiscovering] = useState(false);   // mDNS 自动发现中
  const [discoverHint, setDiscoverHint] = useState('');    // 自动发现结果提示
  // 局域网固定端口扫描（配合手机端「开启固定端口」）
  const [scanningLan, setScanningLan] = useState(false);
  const [lanHosts, setLanHosts] = useState([]);
  const [lanHint, setLanHint] = useState('');

  const refresh = useCallback(async () => {
    if (!bridge) return;
    setLoading(true);
    setError('');
    try {
      const res = await bridge.listDevices();
      setDevices(res.devices || []);
      setListError(res.ok ? '' : res.error || '无法获取设备列表');
    } catch (e) {
      setDevices([]);
      setListError(e.message || '无法获取设备列表');
    }
    setLoading(false);
  }, [bridge]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setBusy('');
    if (bridge) refresh();
  }, [open, bridge, refresh, env?.adb?.path]);

  // mDNS 自动发现配对服务：自动填入 IP 与配对端口，用户只需输入配对码
  const discover = useCallback(async (announce = false) => {
    if (!bridge || !bridge.wifiDiscover) return;
    setDiscovering(true);
    try {
      const res = await bridge.wifiDiscover();
      if (res && res.ok && res.pair) {
        if (!pairHost) setPairHost(res.pair.host);
        if (!pairPort) setPairPort(String(res.pair.port));
        setDiscoverHint(`已自动发现设备 ${res.pair.host}:${res.pair.port}，只需填入配对码即可`);
        if (announce) showToast(`已自动发现设备 ${res.pair.host}`, 'success');
      } else {
        setDiscoverHint('');
        if (announce) showToast('暂未自动发现设备，请手动填写 IP 与配对端口', 'info');
      }
    } catch (e) {
      setDiscoverHint('');
    }
    setDiscovering(false);
  }, [bridge, pairHost, pairPort, showToast]);

  // 切到「无线」页时自动跑一次发现
  useEffect(() => {
    if (open && tab === 'wifi' && bridge) discover(false);
  }, [open, tab, bridge]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, busy]);

  if (!open) return null;

  const connectedReal = Boolean(device && !device.demo);
  const adbReady = Boolean(env?.adb?.found);

  const connect = async (serial) => {
    if (!bridge || busy) return;
    setBusy(serial);
    setError('');
    try {
      const res = await bridge.connect(serial);
      if (res && res.ok) {
        onConnected(res);
        onClose();
      } else {
        setError((res && res.error) || '连接失败，请查看日志');
      }
    } catch (e) {
      setError(e.message || '连接失败');
    }
    setBusy('');
  };

  const disconnect = async () => {
    if (!bridge) return;
    setBusy('__disconnect__');
    try {
      await bridge.disconnect();
      onDisconnect();
      showToast('已断开与手机的连接', 'info');
    } catch (e) {
      showToast(`断开失败：${e.message}`, 'error');
    }
    setBusy('');
  };

  // 探测当前 USB 设备的 Wi-Fi IP
  const probeWifi = async () => {
    if (!bridge || busy) return;
    setBusy('__wifi_probe__');
    setError('');
    setWifiInfo('');
    try {
      const res = await bridge.wifiProbe();
      if (res && res.ok) {
        setWifiIp(res.ip);
        setWifiHost(res.ip);
        setWifiInfo(`已发现 ${res.ip} · USB：${res.usbSerial}`);
        showToast(`发现设备 Wi-Fi：${res.ip}`, 'success');
      } else {
        setError((res && res.error) || '探测失败');
      }
    } catch (e) {
      setError(e.message || '探测失败');
    }
    setBusy('');
  };

  // 一键开启无线（tcpip），成功后可拔线
  const enableWifi = async () => {
    if (!bridge || busy) return;
    setBusy('__wifi_enable__');
    setError('');
    try {
      const res = await bridge.wifiEnable(Number(wifiPort) || 5555);
      if (res && res.ok) {
        setWifiIp(res.ip);
        setWifiHost(res.ip);
        setWifiInfo(`无线已开启：${res.target} —— 现在可以拔掉数据线了`);
        showToast('无线调试已开启，可拔掉数据线', 'success');
      } else {
        setError((res && res.error) || '开启失败');
      }
    } catch (e) {
      setError(e.message || '开启失败');
    }
    setBusy('');
  };

  // 扫描局域网开放 5555 的设备（手机端需先用「开启固定端口」）
  const scanLan = useCallback(async () => {
    if (!bridge || scanningLan || busy) return;
    setScanningLan(true);
    setLanHint('');
    setLanHosts([]);
    setError('');
    try {
      const res = await bridge.wifiScanLan(5555);
      if (res && res.ok) {
        setLanHosts(res.hosts || []);
        setLanHint(res.raw || `发现 ${(res.hosts || []).length} 台设备`);
        setWifiPort('5555');
      } else {
        setLanHint((res && res.error) || '未发现设备');
      }
    } catch (e) {
      setLanHint(e.message || '扫描失败');
    }
    setScanningLan(false);
  }, [bridge, scanningLan, busy]);

  // 连接扫描到的固定端口设备
  const connectLanHost = async (host) => {
    if (!bridge || busy) return;
    setBusy(`__lan_${host}__`);
    setError('');
    try {
      const res = await bridge.wifiConnect(host, 5555);
      if (res && res.ok) {
        showToast(`已连接 ${host}`, 'success');
        onConnected(res);
        onClose();
      } else {
        setError((res && res.error) || `连接 ${host} 失败，请确认手机已开启固定端口`);
      }
    } catch (e) {
      setError(e.message || '连接失败');
    }
    setBusy('');
  };

  // 手动输入 IP 连接
  const connectWifi = async () => {
    if (!bridge || busy) return;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(wifiHost.trim())) {
      setError('请输入正确的 IP 地址');
      return;
    }
    setBusy('__wifi_connect__');
    setError('');
    try {
      const res = await bridge.wifiConnect(wifiHost.trim(), Number(wifiPort) || 5555);
      if (res && res.ok) {
        onConnected(res);
        onClose();
      } else {
        setError((res && res.error) || '无线连接失败');
      }
    } catch (e) {
      setError(e.message || '无线连接失败');
    }
    setBusy('');
  };

  // Android 11+ 无线调试配对：完全不需要数据线
  const doPair = async () => {
    if (!bridge || busy) return;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pairHost.trim())) {
      setError('请输入手机「无线调试」界面显示的 IP 地址');
      return;
    }
    if (!/^\d{2,5}$/.test(pairPort.trim())) {
      setError('请输入「使用配对码配对设备」窗口显示的端口号');
      return;
    }
    if (!/^\d{6}$/.test(pairCode.trim())) {
      setError('配对码为 6 位数字');
      return;
    }
    setBusy('__wifi_pair__');
    setError('');
    setPairInfo('');
    try {
      const res = await bridge.wifiPair(pairHost.trim(), Number(pairPort.trim()), pairCode.trim());
      if (res && res.ok && res.autoConnected) {
        // 配对成功后已自动发现连接端口并完成连接，直接切换设备、关闭弹窗
        setPairDone('');
        setPairInfo('');
        showToast('配对成功，已自动连接设备', 'success');
        onConnected(res);
        onClose();
      } else if (res && res.ok && res.paired) {
        // 配对成功但自动连接失败：保留手动输入连接端口作为兜底
        setPairDone(res.host);
        setPairInfo('配对成功。自动发现连接端口失败，请在下方手动填入手机「无线调试」主界面显示的连接端口。');
        setWifiHost(res.host);
        showToast('配对完成，需手动输入连接端口', 'info');
      } else if (res && res.ok) {
        setPairDone(res.host);
        setPairInfo(`已与 ${res.host} 完成配对，请在下方输入连接端口后连接。`);
        setWifiHost(res.host);
        showToast('配对完成，请输入连接端口', 'success');
      } else {
        setError((res && res.error) || '配对失败');
      }
    } catch (e) {
      setError(e.message || '配对失败');
    }
    setBusy('');
  };

  // 配对完成后，用「无线调试」主界面显示的连接端口直接连接
  const doPairConnect = async () => {
    if (!bridge || busy) return;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pairDone.trim())) {
      setError('配对信息已丢失，请重新配对');
      return;
    }
    if (!/^\d{2,5}$/.test(pairConnectPort.trim())) {
      setError('请输入手机「无线调试」主界面显示的连接端口');
      return;
    }
    setBusy('__pair_connect__');
    setError('');
    try {
      const res = await bridge.wifiConnect(pairDone.trim(), Number(pairConnectPort.trim()));
      if (res && res.ok) {
        onConnected(res);
        onClose();
      } else {
        setError((res && res.error) || '连接失败，请确认端口是「无线调试」主界面显示的连接端口');
      }
    } catch (e) {
      setError(e.message || '连接失败');
    }
    setBusy('');
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal connect-modal" role="dialog" aria-modal="true" aria-label="连接设备">
        <div className="modal-head">
          <div className="modal-title">
            <span className="modal-icon"><Plug size={19} /></span>
            <div>
              <h2>连接设备</h2>
              <p>USB 数据线或局域网无线连接，授权 Root 后即可开始映射</p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={Boolean(busy)} aria-label="关闭"><X size={18} /></button>
        </div>

        {bridge && connectedReal && (
          <div className="connect-current">
            <div className="connect-current-ic"><CircleCheck size={18} /></div>
            <div className="connect-current-text">
              <strong>已连接：{device.brand} {device.model}</strong>
              <span>{device.serial} · {device.transport === 'wifi' ? 'WiFi 无线' : 'USB 数据线'} · {BACKEND_LABEL[device.backend] || '触控未就绪'}</span>
            </div>
            <span className="tag tag-accent">当前设备</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>返回工作台</button>
            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={disconnect} disabled={Boolean(busy)}>
              {busy === '__disconnect__' ? <Loader2 size={14} className="spin" /> : <X size={14} />} 断开
            </button>
          </div>
        )}

        <div className="connect-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'usb'} className={`connect-tab ${tab === 'usb' ? 'is-active' : ''}`} onClick={() => setTab('usb')}>
            <Usb size={15} /> USB 数据线
          </button>
          <button type="button" role="tab" aria-selected={tab === 'wifi'} className={`connect-tab ${tab === 'wifi' ? 'is-active' : ''}`} onClick={() => setTab('wifi')}>
            <Wifi size={15} /> 无线 / 局域网 <span className="tab-badge">免占 USB</span>
          </button>
        </div>

        {tab === 'usb' && (
        <div className="connect-pane">
        <div className="connect-steps">
          <div className="cstep"><span>1</span><div><strong>数据线连接</strong><em>使用支持数据传输的 USB 线</em></div></div>
          <i />
          <div className="cstep"><span>2</span><div><strong>授权 USB 调试</strong><em>手机弹窗点击「允许」</em></div></div>
          <i />
          <div className="cstep"><span>3</span><div><strong>Root 与驱动</strong><em>su 授权后自动探测 TwT_driver</em></div></div>
        </div>

        {!bridge && (
          <div className="callout amber">
            <AlertTriangle size={16} />
            <p>当前是浏览器预览页面，无法调用本机 ADB 与文件系统。你可以继续使用演示设备体验全部界面、键位编辑与映射逻辑；真实连接请在可运行的 Electron 桌面端中进行。</p>
          </div>
        )}

        {bridge && (
          <div className="device-section">
            <div className="section-line">
              <div>
                <h3><Usb size={15} /> {connectedReal ? '切换 USB 设备' : '发现的 USB 设备'}</h3>
                <p>{loading ? '正在扫描…' : `共 ${devices.length} 台设备${connectedReal ? ' · 点「连接」即可切换' : ''}`}</p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={refresh} disabled={loading || Boolean(busy)}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} /> 刷新
              </button>
            </div>

            {!adbReady && !loading && (
              <div className="callout red">
                <AlertTriangle size={16} />
                <p>未找到 ADB。请安装 Android platform-tools 并把 <code>adb</code> 加入 PATH，或在「设置 → 连接与 ADB」中填写可执行文件的绝对路径。</p>
              </div>
            )}
            {(error || listError) && (
              <div className="callout red"><AlertTriangle size={16} /><p>{error || listError}</p></div>
            )}

            <div className="device-list">
              {loading && (
                <div className="device-empty"><Loader2 size={20} className="spin" /><span>adb devices -l 扫描中…</span></div>
              )}
              {!loading && devices.map((d) => {
                const unauthorized = d.state === 'unauthorized';
                const ok = d.state === 'device';
                return (
                  <div key={d.serial} className={`device-card ${ok ? '' : 'is-warn'}`}>
                    <span className="device-ic"><Smartphone size={20} /></span>
                    <div className="device-text">
                      <strong>{d.model || (ok ? 'Android 设备' : '未识别设备')}</strong>
                      <span>{d.serial}{d.usb ? ` · USB ${d.usb}` : ''}</span>
                    </div>
                    {ok && <span className="tag tag-accent"><Dot tone="accent" /> 已授权</span>}
                    {unauthorized && <span className="tag tag-warn">待授权</span>}
                    {!ok && !unauthorized && <span className="tag tag-muted">{d.state}</span>}
                    {ok ? (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => connect(d.serial)} disabled={Boolean(busy)}>
                        {busy === d.serial ? <><Loader2 size={14} className="spin" /> 连接中…</> : '连接'}
                      </button>
                    ) : (
                      <button type="button" className="btn btn-soft btn-sm" onClick={refresh} disabled={Boolean(busy)}>
                        <RefreshCw size={13} /> 重新检测
                      </button>
                    )}
                  </div>
                );
              })}
              {!loading && devices.length === 0 && adbReady && (
                <div className="device-empty device-empty-diag">
                  <Terminal size={22} />
                  <strong>没有发现 USB 设备</strong>
                  <span>adb 已就绪，但设备列表为空。按顺序排查下面几项，绝大多数是 USB 连接模式导致的：</span>
                  <ul className="diag-list">
                    <li><b>「仅充电」不一定是原因，但先切一次：</b>把手机 USB 用途从「仅充电」改为<b>「传输文件 / MTP」</b>再改回来。部分机型只有在切换瞬间才会重新枚举 ADB 数据通道。</li>
                    <li><b>数据线：</b>换一根确认<b>支持数据传输</b>的原装线；很多线只能充电，插上只会显示充电而无设备。</li>
                    <li><b>重新授权：</b>开发者选项里关闭再打开「USB 调试」，解锁手机，重新插拔，弹窗点「允许」（勾选始终允许）。</li>
                    <li><b>重启 ADB 服务：</b>关闭软件重开，或命令行执行 <code>adb kill-server &amp;&amp; adb start-server</code>。</li>
                    <li><b>换个 USB 口：</b>台式机优先用主板后置接口，避开前置面板与无供电的 USB 集线器。</li>
                  </ul>
                  <span className="diag-alt">电脑只有一个 USB 口、或线总不稳定？直接切到「无线 / 局域网」用<b>无线调试配对</b>，全程不用数据线。</span>
                </div>
              )}
              {!loading && devices.some((d) => d.state === 'unauthorized') && (
                <p className="device-tip"><AlertTriangle size={13} /> 有设备处于「待授权」状态：请解锁手机，在「允许 USB 调试吗？」弹窗中勾选始终允许并确认。</p>
              )}
            </div>

            {busy && busy !== '__disconnect__' && (
              <div className="connecting-bar">
                <Loader2 size={15} className="spin" />
                <span>正在连接：检查 Root → 部署 touchlined → 探测 TwT 驱动 → 启动画面通道，约 3–10 秒…</span>
              </div>
            )}

            <div className="connect-note">
              <strong>连接过程会做什么？</strong>
              <ul>
                <li>通过 <code>adb shell su -c id</code> 检查 Root 授权；未授权时回退到 input 注入。</li>
                <li>推送 <code>touchlined</code> 与 <code>scrcpy-server</code> 到 <code>/data/local/tmp/touchline/</code>，不安装任何 APK。</li>
                <li>探测 <code>TwT_driver</code> 并尝试 <code>TOUCH_INIT</code>；驱动对接结果全部写入日志。</li>
              </ul>
            </div>
          </div>
        )}
        </div>
        )}

        {tab === 'wifi' && (
        <div className="connect-pane">
          <div className="wifi-hero">
            <span className="wifi-hero-ic"><Wifi size={24} /></span>
            <div>
              <h3><Zap size={14} /> 无线投屏 · 免占 USB 口</h3>
              <p>开启一次无线调试后即可拔掉数据线，把电脑唯一的 USB 口留给鼠标。投屏、触控、传文件全部走局域网，速度取决于你的 Wi-Fi。</p>
            </div>
          </div>

          {!bridge && (
            <div className="callout amber">
              <AlertTriangle size={16} />
              <p>浏览器预览无法调用本机 ADB。无线连接需在 Electron 桌面端使用。</p>
            </div>
          )}

          {(error || listError) && (
            <div className="callout red"><AlertTriangle size={16} /><p>{error || listError}</p></div>
          )}

          {/* Root 固定端口：手机端一键开启后，局域网扫描即连，免配对码免端口 */}
          <div className="wifi-lan-card">
            <div className="wifi-pair-head">
              <span className="wifi-pair-ic"><Zap size={18} /></span>
              <div>
                <strong>Root 固定端口 · 一键扫描</strong>
                <p>手机端点「开启固定端口」后，这里扫到就直接连——不用配对码、不用端口。</p>
              </div>
              <span className="tag tag-accent">最省事</span>
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={scanLan} disabled={!bridge || scanningLan || Boolean(busy)}>
              {scanningLan ? <><Loader2 size={14} className="spin" /> 正在扫描局域网…</> : <><Wifi size={14} /> 扫描局域网设备</>}
            </button>
            {lanHint && <div className="wifi-lan-hint"><CircleCheck size={13} /> {lanHint}</div>}
            {lanHosts.length > 0 && (
              <div className="wifi-lan-hosts">
                {lanHosts.map((h) => (
                  <button type="button" key={h} className="wifi-lan-host" onClick={() => connectLanHost(h)} disabled={Boolean(busy)}>
                    <Smartphone size={14} />
                    <span>{h}</span>
                    <em>{busy === `__lan_${h}__` ? '连接中…' : '连接'}</em>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Android 11+ 免数据线配对：彻底绕开 USB 口与「仅充电」问题 */}
          <div className="wifi-pair-card">
            <div className="wifi-pair-head">
              <span className="wifi-pair-ic"><KeyRound size={18} /></span>
              <div>
                <strong>无线调试配对 · 完全免数据线</strong>
                <p>Android 11+ 专用。适合电脑只有一个 USB 口、或数据线时好时坏的情况。</p>
              </div>
              <span className="tag tag-accent">推荐</span>
            </div>
            <p className="wifi-pair-guide">
              手机：<b>设置 → 开发者选项 → 无线调试 → 使用配对码配对设备</b>，记下 6 位配对码即可。IP 与配对端口程序会自动抓取，配对成功后<b>自动连接，无需再输端口</b>。
            </p>
            <div className="wifi-discover-row">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => discover(true)} disabled={!bridge || discovering || Boolean(busy)}>
                <RefreshCw size={13} className={discovering ? 'spin' : ''} /> {discovering ? '正在发现…' : '自动发现设备'}
              </button>
              {discoverHint && <span className="wifi-discover-hint"><CircleCheck size={13} /> {discoverHint}</span>}
            </div>
            <div className="wifi-form">
              <label className="wifi-field">
                <span>IP 地址（自动或手填）</span>
                <input className="text-input" value={pairHost} onChange={(e) => setPairHost(e.target.value)}
                  placeholder="192.168.1.100" spellCheck={false} />
              </label>
              <label className="wifi-field wifi-field-port">
                <span>配对端口</span>
                <input className="text-input" value={pairPort} onChange={(e) => setPairPort(e.target.value.replace(/\D/g, ''))}
                  placeholder="37121" spellCheck={false} />
              </label>
              <label className="wifi-field wifi-field-port">
                <span>配对码</span>
                <input className="text-input" value={pairCode} onChange={(e) => setPairCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456" maxLength={6} spellCheck={false} />
              </label>
              <button type="button" className="btn btn-primary" onClick={doPair} disabled={!bridge || Boolean(busy)}>
                {busy === '__wifi_pair__' ? <><Loader2 size={15} className="spin" /> 配对中…</> : <><KeyRound size={15} /> 配对</>}
              </button>
            </div>
            {pairInfo && <p className="wifi-ok"><CircleCheck size={13} /> {pairInfo}</p>}

            {pairDone && (
              <div className="pair-connect-step">
                <div className="pair-connect-title"><span className="pair-step-dot" /> 备用 · 手动输入连接端口</div>
                <p>通常配对后会自动连接。若自动发现失败，请查看手机 <b>设置 → 开发者选项 → 无线调试</b> 主界面顶部显示的端口（不是配对端口），填入后连接：</p>
                <div className="wifi-form">
                  <label className="wifi-field">
                    <span>设备 IP（已配对）</span>
                    <input className="text-input" value={pairDone} readOnly spellCheck={false} />
                  </label>
                  <label className="wifi-field wifi-field-port">
                    <span>连接端口</span>
                    <input className="text-input" value={pairConnectPort}
                      onChange={(e) => setPairConnectPort(e.target.value.replace(/\D/g, ''))}
                      placeholder="如 44901" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') doPairConnect(); }} />
                  </label>
                  <button type="button" className="btn btn-primary" onClick={doPairConnect} disabled={Boolean(busy)}>
                    {busy === '__pair_connect__' ? <><Loader2 size={15} className="spin" /> 连接中…</> : <><Wifi size={15} /> 连接设备</>}
                  </button>
                </div>
                <p className="pair-connect-tip">连接成功后弹窗自动关闭、设备即切换。若端口变化，回到手机「无线调试」页面查看最新端口。</p>
              </div>
            )}
          </div>

          <div className="wifi-divider"><span>或 · 用数据线开启一次无线</span></div>

          <div className="wifi-section">
            <div className="wifi-step">
              <span className="wifi-step-n">1</span>
              <div className="wifi-step-body">
                <strong>用数据线连接一次手机</strong>
                <p>无线调试需要通过 USB 开启一次。手机需开启开发者选项与 USB 调试并授权。</p>
                <div className="wifi-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={probeWifi} disabled={!bridge || Boolean(busy)}>
                    {busy === '__wifi_probe__' ? <Loader2 size={14} className="spin" /> : <Wifi size={14} />} 探测 Wi-Fi 地址
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={enableWifi} disabled={!bridge || Boolean(busy)}>
                    {busy === '__wifi_enable__' ? <Loader2 size={14} className="spin" /> : <Zap size={14} />} 一键开启无线
                  </button>
                </div>
                {wifiInfo && <p className="wifi-ok"><CircleCheck size={13} /> {wifiInfo}</p>}
              </div>
            </div>

            <div className="wifi-step">
              <span className="wifi-step-n">2</span>
              <div className="wifi-step-body">
                <strong>拔掉数据线，连接或输入地址</strong>
                <p>手机与电脑需在同一局域网。已探测到的地址会自动填入，也可手动输入。</p>
                <div className="wifi-form">
                  <label className="wifi-field">
                    <span>IP 地址</span>
                    <input
                      className="text-input"
                      value={wifiHost}
                      onChange={(e) => setWifiHost(e.target.value)}
                      placeholder="192.168.1.100"
                      spellCheck={false}
                    />
                  </label>
                  <label className="wifi-field wifi-field-port">
                    <span>端口</span>
                    <input
                      className="text-input"
                      value={wifiPort}
                      onChange={(e) => setWifiPort(e.target.value.replace(/\D/g, ''))}
                      placeholder="5555"
                      spellCheck={false}
                    />
                  </label>
                  <button type="button" className="btn btn-primary" onClick={connectWifi} disabled={!bridge || Boolean(busy)}>
                    {busy === '__wifi_connect__' ? <><Loader2 size={15} className="spin" /> 连接中…</> : <><Wifi size={15} /> 无线连接</>}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {(busy === '__wifi_probe__' || busy === '__wifi_enable__' || busy === '__wifi_connect__') && (
            <div className="connecting-bar">
              <Loader2 size={15} className="spin" />
              <span>正在通过局域网通信，请稍候…</span>
            </div>
          )}

          <div className="connect-note">
            <strong>常见提示</strong>
            <ul>
              <li>若提示连接失败，请确认手机 Wi-Fi 与电脑在同一路由器下，且未开启「隔离访客网络」。</li>
              <li>部分手机重启后无线调试端口会变化，重新用数据线执行「一键开启无线」即可。</li>
              <li>无线延迟取决于路由器质量；追求最低延迟的对战场景仍推荐 USB 直连。</li>
            </ul>
          </div>
        </div>
        )}

        <div className="demo-card">
          <span className="demo-card-ic"><Sparkles size={19} /></span>
          <div className="demo-card-text">
            <strong>使用演示设备体验</strong>
            <p>无需手机与 ADB。内置一台 1080×2400 的虚拟设备，可直接点击画面、拖动轮盘、测试映射与驱动自检流程（所有数据均标注为演示）。</p>
          </div>
          {device?.demo ? (
            <button type="button" className="btn btn-soft btn-sm" onClick={onClose}><Check size={14} /> 当前为演示模式</button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { onUseDemo(); onClose(); }} disabled={Boolean(busy)}>
              <Sparkles size={14} /> 进入演示
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
