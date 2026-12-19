import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight, Check, CloudDownload, Cpu, Download, FileCode2, Film, Gauge, Info,
  Laptop, MonitorPlay, PlugZap, RefreshCw, ShieldAlert, Sparkles, Terminal, Usb, Waves, Wifi,
} from 'lucide-react';
import { Segmented, Toggle } from './ui.jsx';

const BACKENDS = [
  { value: 'auto', title: '自动（推荐）', desc: '优先 TwT 驱动，不可用时依次回退 root / shell input' },
  { value: 'driver', title: '仅 TwT 驱动', desc: '要求 touchlined 取得驱动 fd 并完成 TOUCH_INIT，否则回退并告警' },
  { value: 'root', title: 'Root input', desc: '跳过驱动，通过 root 进程执行 input motionevent，单点触控' },
  { value: 'shell', title: 'Shell input', desc: '不依赖 root，通过 shell 权限执行 input，兼容性最好但延迟更高' },
];

function StatusLine({ ok, label, value }) {
  return (
    <div className={`status-line ${ok ? 'is-ok' : 'is-warn'}`}>
      <span className="status-ic">{ok ? <Check size={13} /> : <Info size={13} />}</span>
      <span className="status-name">{label}</span>
      <span className="status-val">{value}</span>
    </div>
  );
}

export default function SettingsPage({ settings, env, info, device, bridge, updateState, setUpdateState, onChangeSettings, onOpenLogs, showToast }) {
  const [draftAdb, setDraftAdb] = useState(settings.adbPath || '');
  const [adbMode, setAdbMode] = useState('browse');   // 'browse' | 'input'
  const [updateBusy, setUpdateBusy] = useState(false);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyResults, setProxyResults] = useState(null);   // [{ mode, ok, ms, status, detail }]
  const [draftProxyUrl, setDraftProxyUrl] = useState(settings.updateProxyUrl || '');
  useEffect(() => { setDraftAdb(settings.adbPath || ''); }, [settings.adbPath]);
  useEffect(() => { setDraftProxyUrl(settings.updateProxyUrl || ''); }, [settings.updateProxyUrl]);

  // 规范化路径：全角冒号/反斜杠/斜杠 → 半角，去首尾空白（输入法中文冒号导致路径失效）
  const normalizePath = (s) => String(s || '')
    .replace(/：/g, ':').replace(/＼/g, '\\').replace(/／/g, '/').trim();

  const applyAdb = () => {
    const normalized = normalizePath(draftAdb);
    setDraftAdb(normalized);
    onChangeSettings({ adbPath: normalized });
    showToast('已保存 ADB 路径并重新检测', 'success');
  };

  const browseAdb = async (kind) => {
    if (!bridge || !bridge.pickPath) {
      showToast('浏览器预览无法访问文件系统，请在桌面端使用', 'info');
      return;
    }
    const res = await bridge.pickPath(kind);
    if (res && res.ok && res.path) {
      setDraftAdb(normalizePath(res.path));
      showToast('已选择路径，点击「应用并检测」生效', 'success');
    }
  };

  const doCheckUpdate = async () => {
    if (!bridge || !bridge.updateCheck || updateBusy) {
      showToast('浏览器预览不支持自动更新，请在桌面端使用', 'info');
      return;
    }
    setUpdateBusy(true);
    setUpdateState((s) => ({ ...s, phase: 'checking', checkedAt: undefined }));
    // 兜底：即使事件或 return 因任何原因丢失，12 秒后也强制结束 checking，绝不永久卡住
    const guard = setTimeout(() => {
      setUpdateState((s) => (s.phase === 'checking' ? { ...s, phase: 'error', error: '检查超时，请检查网络或切换代理通道', checkedAt: Date.now() } : s));
      setUpdateBusy(false);
    }, 12000);
    try {
      const res = await bridge.updateCheck();
      clearTimeout(guard);
      if (!res.ok) {
        setUpdateState((s) => ({ ...s, phase: 'error', error: res.error || '检查失败', checkedAt: Date.now() }));
        showToast(res.error || '检查更新失败', 'warn');
      } else if (res.available) {
        // 用返回值强制落定，不依赖 tl:update 事件竞态
        setUpdateState((s) => ({ ...s, phase: 'available', latest: res.latest, available: true, checkedAt: Date.now() }));
        showToast(`发现新版本 ${res.latest || ''}`, 'info');
      } else {
        setUpdateState((s) => ({ ...s, phase: 'none', latest: res.latest, available: false, checkedAt: Date.now() }));
        showToast('已是最新版本', 'success');
      }
    } catch (e) {
      clearTimeout(guard);
      setUpdateState((s) => ({ ...s, phase: 'error', error: e.message || '检查更新失败', checkedAt: Date.now() }));
      showToast(e.message || '检查更新失败', 'warn');
    }
    setUpdateBusy(false);
  };

  const doDownloadUpdate = async () => {
    if (!bridge || !bridge.updateDownload || updateBusy) return;
    setUpdateBusy(true);
    try {
      const res = await bridge.updateDownload();
      if (!res.ok) showToast(res.error || '下载失败', 'warn');
      else showToast('更新已下载，点击「安装并重启」完成升级', 'success');
    } catch (e) {
      showToast(e.message || '下载失败', 'warn');
    }
    setUpdateBusy(false);
  };

  const doInstallUpdate = () => {
    if (!bridge || !bridge.updateInstall) return;
    showToast('正在安装更新并重启…', 'info');
    bridge.updateInstall();
  };

  // 切换代理模式并持久化（内置 ghgo.de5.net / 自定义 / 直连）
  const setProxyMode = (mode) => {
    const patch = { updateProxyMode: mode };
    if (mode === 'custom') patch.updateProxyUrl = draftProxyUrl.trim();
    onChangeSettings(patch);
    setProxyResults(null);
    const label = { builtin: '内置代理 ghgo.de5.net', custom: '自定义代理', direct: '直连' }[mode];
    showToast(`已切换为「${label}」`, 'success');
  };

  const applyProxyUrl = () => {
    const url = draftProxyUrl.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      showToast('代理地址需以 http:// 或 https:// 开头', 'warn');
      return;
    }
    onChangeSettings({ updateProxyUrl: url, updateProxyMode: 'custom' });
    setProxyResults(null);
    showToast('自定义代理地址已保存', 'success');
  };

  const doProxyTest = async () => {
    if (!bridge || !bridge.updateProxyTest || proxyBusy) {
      showToast('浏览器预览不支持代理测速，请在桌面端使用', 'info');
      return;
    }
    setProxyBusy(true);
    setProxyResults(null);
    try {
      const res = await bridge.updateProxyTest();
      if (res && res.ok) {
        setProxyResults(res.results || []);
        const best = (res.results || []).filter((r) => r.ok).sort((a, b) => a.ms - b.ms)[0];
        if (best) showToast(`最快通道：${best.mode}（${best.ms}ms）`, 'success');
        else showToast('所有通道都不可用，请检查网络', 'warn');
      } else {
        showToast((res && res.error) || '测速失败', 'warn');
      }
    } catch (e) {
      showToast(e.message || '测速失败', 'warn');
    }
    setProxyBusy(false);
  };

  const doCleanup = async () => {
    if (!bridge || !bridge.updateCleanup) {
      showToast('浏览器预览不支持，请在桌面端使用', 'info');
      return;
    }
    const res = await bridge.updateCleanup();
    showToast(res && res.removed ? `已清理 ${res.removed} 个无用更新包` : '没有需要清理的更新包', 'success');
  };

  const refresh = () => {
    onChangeSettings({ adbPath: (settings.adbPath || '').trim() });
    showToast('正在重新检测 ADB 环境…', 'info');
  };

  const adb = env?.adb || { found: false, path: '', version: '' };

  return (
    <div className="page page-settings">
      <header className="page-head">
        <div>
          <p className="eyebrow">PREFERENCES</p>
          <h1>设置</h1>
          <p className="page-sub">选择触控后端、调整镜像性能，并管理 Touchline 与手机之间的连接方式。</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={refresh}><RefreshCw size={14} /> 重新检测环境</button>
        </div>
      </header>

      <div className="settings-grid">
        {/* 触控引擎 */}
        <section className="card settings-card span-7">
          <div className="card-head">
            <div>
              <h3><span className="head-ic"><Cpu size={15} /></span> 触控引擎</h3>
              <p>TOUCH BACKEND</p>
            </div>
            <span className="tag tag-muted">重新连接后生效</span>
          </div>
          <div className="choice-grid">
            {BACKENDS.map((b) => (
              <button
                key={b.value}
                type="button"
                className={`choice-tile ${settings.touchBackend === b.value ? 'is-active' : ''}`}
                onClick={() => onChangeSettings({ touchBackend: b.value })}
              >
                <span className="choice-radio">{settings.touchBackend === b.value && <span />}</span>
                <span className="choice-text"><strong>{b.title}</strong><em>{b.desc}</em></span>
              </button>
            ))}
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>触摸模式</strong>
              <em>作为 TOUCH_INIT 的 slot 字段写入，与驱动支持的模式 0 / 1 对应；切换时会立即尝试初始化</em>
            </div>
            <Segmented
              value={Number(settings.touchMode) === 1 ? 1 : 0}
              onChange={(v) => onChangeSettings({ touchMode: v })}
              options={[{ value: 0, label: '模式 0' }, { value: 1, label: '模式 1' }]}
            />
          </div>

          <div className="callout amber">
            <ShieldAlert size={16} />
            <p>Touchline 不会替你判定驱动是否“连通”。它只按参考头文件调用 <code>TOUCH_INIT / TOUCH_DOWN / TOUCH_UP</code> 并把返回值写入日志——请到「驱动与日志」中运行自检并确认真机表现。</p>
          </div>
          <button type="button" className="text-link strong" onClick={onOpenLogs}>前往驱动与日志 <ArrowUpRight size={14} /></button>
        </section>

        {/* 画面与性能 */}
        <section className="card settings-card span-5">
          <div className="card-head">
            <div>
              <h3><span className="head-ic"><Film size={15} /></span> 画面与性能</h3>
              <p>VIDEO PIPELINE</p>
            </div>
            <span className="tag tag-muted">重连后生效</span>
          </div>

          <div className="setting-row stacked">
            <div className="setting-label">
              <strong><Gauge size={13} /> 镜像分辨率上限</strong>
              <em>scrcpy 按设备比例缩放，H.264 硬编码；触控坐标始终按物理分辨率换算</em>
            </div>
            <Segmented
              value={Number(settings.videoMaxSize) || 1280}
              onChange={(v) => onChangeSettings({ videoMaxSize: v })}
              options={[{ value: 720, label: '720p' }, { value: 1080, label: '1080p' }, { value: 1600, label: '高清 1600' }]}
            />
          </div>

          <div className="setting-row stacked">
            <div className="setting-label">
              <strong><Waves size={13} /> 最大帧率</strong>
              <em>仅限制编码帧率，触控事件不受此设置影响</em>
            </div>
            <Segmented
              value={Number(settings.maxFps) || 60}
              onChange={(v) => onChangeSettings({ maxFps: v })}
              options={[{ value: 30, label: '30 fps' }, { value: 45, label: '45 fps' }, { value: 60, label: '60 fps' }]}
            />
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong><Sparkles size={13} /> 降低动态效果</strong>
              <em>关闭界面过渡、光晕呼吸与背景动效，适合低配电脑或远程桌面</em>
            </div>
            <Toggle checked={Boolean(settings.reduceMotion)} onChange={(v) => onChangeSettings({ reduceMotion: v })} label="降低动态效果" />
          </div>

          <div className="callout">
            <MonitorPlay size={16} />
            <p>画面主通道使用随包内置的 <code>scrcpy-server v5.1</code>（仅视频、无控制通道），若设备不支持则自动回退到 <code>screencap</code> 截图镜像。</p>
          </div>
        </section>

        {/* 连接与 ADB */}
        <section className="card settings-card span-7">
          <div className="card-head">
            <div>
              <h3><span className="head-ic"><PlugZap size={15} /></span> 连接与 ADB</h3>
              <p>TRANSPORT</p>
            </div>
            <span className={`status-badge ${adb.found ? 'ok' : 'warn'}`}>
              {adb.found ? 'ADB 已就绪' : '未找到 ADB'}
            </span>
          </div>

          <div className="adb-field">
            <label>ADB 可执行文件路径</label>
            <div className="adb-mode-switch">
              <button type="button" className={`adb-mode-btn ${adbMode === 'browse' ? 'is-active' : ''}`} onClick={() => setAdbMode('browse')} title="进入文件夹选择">
                <PlugZap size={13} /> 进入文件夹选择
              </button>
              <button type="button" className={`adb-mode-btn ${adbMode === 'input' ? 'is-active' : ''}`} onClick={() => setAdbMode('input')} title="手动输入路径">
                <Terminal size={13} /> 手动输入路径
              </button>
            </div>

            {adbMode === 'browse' ? (
              <div className="adb-browse-row">
                <button type="button" className="btn btn-soft" onClick={() => browseAdb('folder')}>
                  <PlugZap size={14} /> 选择 platform-tools 文件夹
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => browseAdb('file')}>
                  <Terminal size={14} /> 选择 adb 可执行文件
                </button>
              </div>
            ) : (
              <div className="adb-input-row">
                <div className="input-with-ic">
                  <Terminal size={14} />
                  <input
                    id="adb-path"
                    className="path-input"
                    value={draftAdb}
                    onChange={(e) => setDraftAdb(e.target.value)}
                    onBlur={() => setDraftAdb(normalizePath(draftAdb))}
                    placeholder="例如 C:\platform-tools\adb.exe 或 /usr/bin/adb"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </div>
              </div>
            )}

            {draftAdb && (
              <div className="adb-preview">
                <span>已填写：</span><code className="path-preview">{draftAdb}</code>
              </div>
            )}
            <div className="adb-apply-row">
              <button type="button" className="btn btn-primary" onClick={applyAdb}>应用并检测</button>
            </div>
            <p className="field-hint">
              当前解析结果：{adb.found ? <><code className="path-preview">{adb.path}</code> · {adb.version}</> : '未找到。自动检查会扫描以 platform 开头的文件夹；也可进入文件夹选择或手动输入绝对路径。'}
            </p>
            <p className="field-hint is-tip">
              中文输入法会把冒号「:」和反斜杠「\」变成全角字符导致路径失效，输入后会自动规范化为半角。
            </p>
          </div>

          <div className="env-grid">
            <StatusLine ok={Boolean(adb.found)} label="ADB" value={adb.found ? '已就绪' : '缺失'} />
            <StatusLine ok={Boolean(env?.helper?.arm64 || env?.helper?.armv7)} label="touchlined" value={env?.helper?.arm64 ? 'arm64-v8a 已内置' : env?.helper?.armv7 ? 'armeabi-v7a 已内置' : '未内置'} />
            <StatusLine ok={Boolean(env?.scrcpyServer)} label="scrcpy-server" value={env?.scrcpyServer ? `v${env.scrcpyVersion}` : '缺失'} />
            <StatusLine ok={Boolean(device)} label="当前设备" value={device ? (device.demo ? '演示设备' : device.model) : '未连接'} />
          </div>

          <div className="transport-options">
            <div className="transport-tile is-active">
              <span className="transport-ic"><Usb size={18} /></span>
              <div>
                <strong>ADB over USB <span className="tag tag-accent">已支持</span></strong>
                <p>数据线直连，自研 TLP/1 触控帧跑在 <code>adb shell su</code> 的标准输入输出上，画面走 adb forward 的本地 H.264 流。</p>
              </div>
            </div>
            <div className="transport-tile is-active">
              <span className="transport-ic"><Wifi size={18} /></span>
              <div>
                <strong>WiFi 局域网投屏 <span className="tag tag-accent">已支持 · 免占 USB</span></strong>
                <p>用数据线开启一次无线调试（<code>adb tcpip</code>）后即可拔线，投屏、触控、传文件全部走局域网。在「连接设备 → 无线 / 局域网」中一键开启或输入 IP 连接。</p>
              </div>
            </div>
            <div className="transport-tile is-planned">
              <span className="transport-ic"><Laptop size={18} /></span>
              <div>
                <strong>AOA 免调试直连 <span className="tag tag-muted">规划中</span></strong>
                <p>不开启 USB 调试时，普通应用无法从 PC 侧获得采屏与注入触控的权限。该通道需要先安装安卓伴侣 APK，再以 USB 配件模式（AOA）重新枚举设备并实现整套传输协议。</p>
              </div>
            </div>
          </div>
        </section>

        {/* 关于 */}
        <section className="card settings-card span-5 about-card">
          <div className="card-head">
            <div>
              <h3><span className="head-ic"><FileCode2 size={15} /></span> 关于 Touchline</h3>
              <p>ABOUT</p>
            </div>
          </div>
          <div className="about-hero">
            <div className="about-mark">TL</div>
            <div>
              <strong>Touchline 触线</strong>
              <span>版本 v{updateState?.currentVersion || info?.version || '—'} · {info?.platform || '桌面预览'}</span>
            </div>
          </div>
          <div className="about-rows">
            <div><span>事件协议</span><strong>TLP/1 · 24B 帧头 + 负载</strong></div>
            <div><span>触控桥</span><strong>touchlined 1.0.0（arm64-v8a / armeabi-v7a）</strong></div>
            <div><span>驱动 ABI</span><strong>TwT_driver · TOUCH_INIT / DOWN / UP</strong></div>
            <div><span>画面采集</span><strong>scrcpy-server v5.1（仅视频）</strong></div>
            <div><span>数据去向</span><strong>全部本机处理，不上传云端</strong></div>
          </div>
          <div className="callout">
            <Info size={16} />
            <p>键位配置保存在本机浏览器存储中；ADB 路径与触控选项保存在应用配置目录。<code>导出配置</code> 可把全部键位方案分享给另一台电脑。</p>
          </div>
        </section>

        {/* 软件更新 */}
        <section className="card settings-card span-12 update-card">
          <div className="card-head">
            <div>
              <h3><span className="head-ic"><CloudDownload size={15} /></span> 软件更新</h3>
              <p>UPDATE · GITHUB RELEASES</p>
            </div>
            {updateState?.enabled && <span className="tag tag-accent">云更新已启用</span>}
          </div>
          <div className="update-body">
            <div className="update-info">
              <div className="update-ver-row">
                <span className="update-cur">当前版本 <strong>v{updateState?.currentVersion || info?.version || '—'}</strong></span>
                {updateState?.latest && updateState.latest !== (updateState?.currentVersion || info?.version) && (
                  <span className="update-latest">最新版本 <strong>v{updateState.latest}</strong></span>
                )}
              </div>
              <div className={`update-phase phase-${updateState?.phase || 'idle'}`}>
                {updateState?.phase === 'checking' && <><RefreshCw size={14} className="spin" /> 正在检查更新…</>}
                {updateState?.phase === 'available' && <><Download size={14} /> 发现新版本 v{updateState.latest}，可下载</>}
                {updateState?.phase === 'downloading' && <><Download size={14} /> 下载中 {updateState.percent || 0}%</>}
                {updateState?.phase === 'downloaded' && <><Check size={14} /> 已下载完成，等待安装</>}
                {updateState?.phase === 'none' && <><Check size={14} /> 已是最新版本{updateState?.checkedAt ? ` · 检查于 ${new Date(updateState.checkedAt).toLocaleTimeString()}` : ''}</>}
                {updateState?.phase === 'error' && <><Info size={14} /> {updateState.error || '检查失败'}</>}
                {(updateState?.phase === 'idle' || !updateState?.phase) && <><CloudDownload size={14} /> 启动时自动检查，也可手动检查</>}
              </div>
              {updateState?.phase === 'downloading' && (
                <div className="update-progress"><span style={{ width: `${updateState.percent || 0}%` }} /></div>
              )}
            </div>
            <div className="update-actions">
              <button type="button" className="btn btn-ghost" onClick={doCheckUpdate} disabled={updateBusy || !bridge}>
                <RefreshCw size={14} className={updateBusy && updateState?.phase === 'checking' ? 'spin' : ''} /> 检查更新
              </button>
              {(updateState?.phase === 'available' || updateState?.phase === 'downloaded') && (
                <button type="button" className="btn btn-ghost" onClick={doDownloadUpdate} disabled={updateBusy || updateState?.phase === 'downloaded'}>
                  <Download size={14} /> 下载更新
                </button>
              )}
              {updateState?.phase === 'downloaded' && (
                <button type="button" className="btn btn-primary" onClick={doInstallUpdate}>
                  <RefreshCw size={14} /> 安装并重启
                </button>
              )}
            </div>
          </div>

          <div className="proxy-section">
            <div className="proxy-head">
              <span className="head-ic"><Wifi size={15} /></span>
              <div>
                <strong>下载代理</strong>
                <p>GitHub 直连常超时，用代理加速检查与下载；可测速后选择最快通道。</p>
              </div>
            </div>
            <div className="proxy-modes">
              {[
                { value: 'builtin', label: '内置', desc: 'ghgo.de5.net' },
                { value: 'custom', label: '自定义', desc: '自己的代理' },
                { value: 'direct', label: '直连', desc: '不用代理' },
              ].map((m) => (
                <button
                  type="button" key={m.value}
                  className={`proxy-mode ${(settings.updateProxyMode || 'builtin') === m.value ? 'is-active' : ''}`}
                  onClick={() => setProxyMode(m.value)}
                >
                  <strong>{m.label}</strong><span>{m.desc}</span>
                </button>
              ))}
            </div>
            {(settings.updateProxyMode || 'builtin') === 'custom' && (
              <div className="proxy-custom">
                <input
                  className="text-input" value={draftProxyUrl}
                  onChange={(e) => setDraftProxyUrl(e.target.value)}
                  placeholder="https://your-proxy.example/"
                  spellCheck={false}
                />
                <button type="button" className="btn btn-ghost btn-sm" onClick={applyProxyUrl}>保存地址</button>
              </div>
            )}
            <div className="proxy-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={doProxyTest} disabled={proxyBusy || !bridge}>
                {proxyBusy ? <RefreshCw size={13} className="spin" /> : <Gauge size={13} />} 测速
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={doCleanup} disabled={!bridge}>
                <Info size={13} /> 清理更新包
              </button>
              {proxyResults && (
                <div className="proxy-results">
                  {proxyResults.map((r) => (
                    <span key={r.mode} className={`proxy-result ${r.ok ? 'is-ok' : 'is-bad'} ${r.mode === (settings.updateProxyMode || 'builtin') ? 'is-current' : ''}`}>
                      <b>{r.mode}</b> {r.ok ? `${r.ms}ms` : r.detail}{r.mode === (settings.updateProxyMode || 'builtin') ? ' ·当前' : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="callout">
            <Info size={16} />
            <p>进入软件会自动检查更新一次；当前版本 ≥ 更新目录中某个安装包的版本时，会自动删除该无用包。检查到新版本仅提示，下载与安装由你确认。浏览器预览模式不支持自动更新与代理。</p>
          </div>
        </section>
      </div>
    </div>
  );
}
