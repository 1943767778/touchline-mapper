import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, Check, Clipboard, Copy, Cpu, Eraser, Fingerprint, Info, Loader2, Play,
  RefreshCw, Search, ShieldCheck, Sparkles, Stethoscope, Terminal, Zap,
} from 'lucide-react';
import { BACKEND_LABEL, formatTime } from '../lib/data.js';
import { Dot, Segmented } from './ui.jsx';

const FILTERS = [
  { id: 'all', label: '全部', scopes: null },
  { id: 'driver', label: '驱动', scopes: ['驱动', 'driver', 'root'] },
  { id: 'touch', label: '触控', scopes: ['触控', 'touch'] },
  { id: 'video', label: '视频', scopes: ['视频', 'video', 'adb'] },
  { id: 'transfer', label: '传输', scopes: ['传输', 'transfer'] },
  { id: 'system', label: '系统', scopes: ['系统', 'system'] },
];

const LEVEL_LABEL = { info: 'INFO', ok: 'OK', warn: 'WARN', error: 'ERR', debug: 'DBG', driver: 'DRV' };

export default function LogsPage({
  logs, device, touchStatus, demo, diagBusy, settings,
  onProbe, onInitTouch, onTestTouch, onSelfCheck, onClearLogs, showToast,
}) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef(null);

  const filtered = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter);
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (f && f.scopes && !f.scopes.includes(l.scope)) return false;
      if (q) {
        const hay = `${l.scope} ${l.msg} ${l.level}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, filter, query]);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filtered.length, autoScroll]);

  const copyAll = async () => {
    const text = filtered.map((l) => `[${formatTime(l.ts)}] [${l.level.toUpperCase()}] [${l.scope}] ${l.msg}`).join('\n');
    try {
      await navigator.clipboard.writeText(text || '（暂无日志）');
      showToast(`已复制 ${filtered.length} 条日志到剪贴板`, 'success');
    } catch {
      showToast('复制失败：浏览器未授予剪贴板权限', 'warn');
    }
  };

  const backend = demo ? 'driver' : touchStatus?.backend || 'none';
  const root = demo ? true : Boolean(touchStatus?.root);
  const driverFd = demo ? touchStatus?.driverFd ?? 42 : touchStatus?.driverFd;
  const driverOk = demo ? true : Boolean(touchStatus?.driverFound);
  const helperOk = demo ? true : Boolean(touchStatus?.helperReady);
  const touchReady = demo ? true : Boolean(touchStatus?.helperTouchReady) || backend === 'driver';
  const mode = touchStatus?.mode ?? settings.touchMode ?? 0;

  const checks = [
    { icon: ShieldCheck, label: 'Root 权限', value: root ? '已授权（uid=0）' : '未授权', ok: root },
    { icon: Cpu, label: 'TwT_driver FD', value: driverOk ? `已连接 · fd=${driverFd}` : '未发现', ok: driverOk },
    { icon: Terminal, label: 'touchlined 桥接器', value: helperOk ? 'TLP/1 运行中' : '未启动', ok: helperOk },
    { icon: Fingerprint, label: 'TOUCH_INIT', value: touchReady ? `已初始化 · 模式 ${mode}` : '未初始化', ok: touchReady },
  ];

  return (
    <div className="page page-logs">
      <header className="page-head">
        <div>
          <p className="eyebrow">DIAGNOSTICS & LOGS</p>
          <h1>驱动与日志</h1>
          <p className="page-sub">每一次握手、探测与触控回执都会留下记录。在真机上连接 TwT 驱动后，从这里完成连通性自检。</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={copyAll}><Copy size={14} /> 复制当前日志</button>
          <button type="button" className="btn btn-ghost" onClick={onClearLogs}><Eraser size={14} /> 清空</button>
        </div>
      </header>

      <div className="logs-layout">
        {/* 日志控制台 */}
        <section className="card console-card">
          <div className="console-top">
            <div className="console-title">
              <span className="console-dots"><i /><i /><i /></span>
              <Terminal size={14} />
              <strong>touchline · live console</strong>
              <span className="console-count">{filtered.length} / {logs.length}</span>
            </div>
            <div className="console-tools">
              <label className={`auto-scroll ${autoScroll ? 'is-on' : ''}`}>
                <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
                <span>自动滚动</span>
              </label>
            </div>
          </div>
          <div className="console-filter">
            <div className="filter-chips">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`filter-chip ${filter === f.id ? 'is-active' : ''}`}
                  onClick={() => setFilter(f.id)}
                >
                  {f.label}
                  <span>{f.scopes ? logs.filter((l) => f.scopes.includes(l.scope)).length : logs.length}</span>
                </button>
              ))}
            </div>
            <div className="log-search">
              <Search size={14} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索日志…" />
            </div>
          </div>
          <div className="console-body" ref={scrollRef}>
            {filtered.length === 0 && (
              <div className="console-empty">
                <Clipboard size={22} />
                <span>没有符合条件的日志</span>
              </div>
            )}
            {filtered.map((l) => (
              <div key={l.id} className={`log-row lv-${l.level}`}>
                <span className="log-ts">{formatTime(l.ts)}</span>
                <span className={`log-level lv-${l.level}`}>{LEVEL_LABEL[l.level] || 'LOG'}</span>
                <span className="log-scope-pill">{l.scope}</span>
                <span className="log-msg">{l.msg}</span>
              </div>
            ))}
          </div>
          <div className="console-foot">
            <span><Dot tone={device ? (demo ? 'amber' : 'accent') : 'muted'} /> {device ? (demo ? '演示设备（日志为演示生成）' : `${device.model} · ${device.serial}`) : '未连接设备'}</span>
            <span>保留最近 600 条</span>
          </div>
        </section>

        {/* 右侧自检 */}
        <div className="logs-side">
          <section className="card diag-card">
            <div className="card-head">
              <div>
                <h3>驱动连通性自检</h3>
                <p>{demo ? 'DEMO DIAGNOSTICS' : 'TWT DRIVER SELF-CHECK'}</p>
              </div>
              <span className={`status-badge ${backend === 'driver' ? 'ok' : backend === 'fallback' ? 'warn' : 'muted'}`}>
                <Dot tone={backend === 'driver' ? 'accent' : backend === 'fallback' ? 'amber' : 'muted'} />
                {BACKEND_LABEL[backend] || BACKEND_LABEL.none}
              </span>
            </div>

            <div className="diag-list">
              {checks.map(({ icon: Icon, label, value, ok }) => (
                <div key={label} className={`diag-row ${ok ? 'is-ok' : 'is-warn'}`}>
                  <span className="diag-ic"><Icon size={15} /></span>
                  <div className="diag-text"><span>{label}</span><strong>{value}</strong></div>
                  <span className="diag-state">{ok ? <Check size={15} /> : <Info size={15} />}</span>
                </div>
              ))}
            </div>

            <div className="diag-mode">
              <div className="field-row">
                <span className="mini-label"><Sparkles size={12} /> 触摸模式（TOUCH_INIT）</span>
                <span className="value-badge">当前 {mode}</span>
              </div>
              <Segmented
                size="sm"
                value={mode}
                onChange={(v) => onInitTouch(v)}
                options={[
                  { value: 0, label: '模式 0' },
                  { value: 1, label: '模式 1' },
                ]}
              />
              <p className="field-hint">模式编号会作为 <code>touch_event_base.slot</code> 传入 TOUCH_INIT，与参考驱动头文件一致。</p>
            </div>

            <div className="diag-actions">
              <button type="button" className="btn btn-primary btn-block" onClick={onSelfCheck} disabled={diagBusy || !device}>
                {diagBusy ? <Loader2 size={15} className="spin" /> : <Activity size={15} />}
                {diagBusy ? '正在执行完整自检…' : '完整自检（探测 → 初始化 → 测试触点）'}
              </button>
              <div className="diag-grid">
                <button type="button" className="btn btn-soft btn-sm" onClick={onProbe} disabled={diagBusy || !device}><Stethoscope size={14} /> 探测驱动</button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => onInitTouch(mode)} disabled={diagBusy || !device}><RefreshCw size={14} /> 初始化触摸</button>
                <button type="button" className="btn btn-soft btn-sm" onClick={onTestTouch} disabled={diagBusy || !device}><Play size={14} /> 发送测试触点</button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => onInitTouch(mode === 0 ? 1 : 0)} disabled={diagBusy || !device}><Zap size={14} /> 切换模式 {mode === 0 ? 1 : 0}</button>
              </div>
            </div>

            <div className="diag-note">
              <Info size={14} />
              <p>自检只负责按真实调用顺序执行并记录日志，不代替你判断驱动功能是否正常。在没有连接真机或驱动未加载时，日志会明确标出失败步骤。</p>
            </div>
          </section>

          <section className="card abi-card">
            <div className="card-head">
              <div>
                <h3>对接 ABI 备忘</h3>
                <p>FROM driver_abi.h</p>
              </div>
              <span className="tag tag-muted">12B struct</span>
            </div>
            <pre className="abi-code">{`struct touch_event_base { int slot; int x; int y; };

#define TOUCH_INIT _IOW('T', 6, touch_event_base)
#define TOUCH_DOWN _IOW('T', 7, touch_event_base)
#define TOUCH_UP   _IOW('T', 8, touch_event_base)
// 0x400C5406 / 0x400C5407 / 0x400C5408

// 驱动 fd：先 MY_CALL(0x114514, 0x1919810, 0x2778, &fd)
// 失败后扫描 /proc/self/fd 中 anon_inode:TwT_driver`}</pre>
            <p className="field-hint">touchlined 按参考头文件实现 fd 获取与三次 ioctl；未暴露的 TOUCH_MOVE 以重复 TOUCH_DOWN 更新坐标实现。</p>
          </section>
        </div>
      </div>
    </div>
  );
}
