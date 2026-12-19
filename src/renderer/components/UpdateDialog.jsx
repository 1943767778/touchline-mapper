import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Check, CheckCircle2, CloudDownload, Download, FolderOpen, Info, Loader2,
  RefreshCw, ShieldCheck, Sparkles, X,
} from 'lucide-react';

const DISMISS_KEY = 'touchline.update.dismissed';

function readDismissed() {
  try { return sessionStorage.getItem(DISMISS_KEY) || ''; } catch { return ''; }
}
function writeDismissed(v) {
  try { sessionStorage.setItem(DISMISS_KEY, v || ''); } catch {}
}

/** 把 markdown 发行说明压成简洁的可读行 */
function notesToLines(raw) {
  return String(raw || '')
    .split('\n')
    .map((l) => l.replace(/^\s*[-*#]+\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l && !/^https?:\/\//.test(l))
    .slice(0, 10);
}

const MODE_LABEL = { builtin: '内置代理 ghgo.de5.net', custom: '自定义代理', direct: '直连 GitHub' };

/** 字节数格式化：B / KB / MB */
function fmtSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 全局更新弹窗：检查到新版本自动弹出，弹窗内完成「下载 → 安装」全流程。
 * 下载走用户在设置页选择的代理通道，进度实时显示；同一版本点「稍后」后本次会话不再打扰。
 */
export default function UpdateDialog({ updateState, setUpdateState, bridge, showToast }) {
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const dismissedRef = useRef(readDismissed());
  const phase = updateState?.phase || 'idle';
  const latest = updateState?.latest || '';
  const proxy = updateState?.proxy || null;

  // 检查到新版本即弹出（含启动静默检查与手动检查）；已忽略的版本不重复打扰
  useEffect(() => {
    if (phase === 'available' && latest && latest !== dismissedRef.current) {
      setActive(true);
    }
  }, [phase, latest]);

  const close = () => {
    dismissedRef.current = latest;
    writeDismissed(latest);
    setActive(false);
  };

  const doDownload = async () => {
    if (!bridge || !bridge.updateDownload || busy) {
      if (!bridge) showToast?.('浏览器预览不支持下载，请在桌面端使用', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await bridge.updateDownload();
      if (!res.ok) {
        showToast?.(res.error || '下载失败', 'warn');
      }
    } catch (e) {
      showToast?.(e.message || '下载失败', 'warn');
    }
    setBusy(false);
  };

  const doInstall = () => {
    if (!bridge || !bridge.updateInstall) return;
    showToast?.('正在安装更新并重启…', 'info');
    bridge.updateInstall();
  };

  const doReveal = () => {
    if (!bridge || !bridge.updateReveal) return;
    bridge.updateReveal().then((res) => {
      if (res && !res.ok) showToast?.(res.error || '打开文件夹失败', 'warn');
    }).catch(() => {});
  };

  const notes = useMemo(() => notesToLines(updateState?.releaseNotes), [updateState?.releaseNotes]);
  if (!active) return null;

  const downloading = phase === 'downloading';
  const downloaded = phase === 'downloaded';
  const errored = phase === 'error';
  const percent = Math.max(0, Math.min(100, Number(updateState?.percent) || 0));
  const received = Number(updateState?.received) || 0;
  const total = Number(updateState?.total) || 0;
  const speed = Number(updateState?.speed) || 0;
  const savePath = updateState?.path || '';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="软件更新">
      <div className="modal upd-modal">
        <div className="modal-head">
          <div className="modal-title">
            <span className="modal-icon"><CloudDownload size={21} /></span>
            <div>
              <h2>发现新版本</h2>
              <p>UPDATE AVAILABLE · GITHUB RELEASES</p>
            </div>
          </div>
          <button type="button" className="upd-close" onClick={close} aria-label="关闭"><X size={17} /></button>
        </div>

        {/* 版本跃迁 */}
        <div className="upd-version">
          <div className="upd-ver from">
            <span>当前版本</span>
            <strong>v{updateState?.currentVersion || '—'}</strong>
          </div>
          <span className="upd-arrow"><ArrowRight size={18} /></span>
          <div className="upd-ver to">
            <span>最新版本</span>
            <strong>v{latest || '—'}</strong>
            <em><Sparkles size={11} /> 新版本</em>
          </div>
        </div>

        {/* 代理通道：明确告诉用户代理正用于下载 */}
        <div className="upd-proxy">
          <ShieldCheck size={14} />
          <span>下载通道</span>
          <strong>{MODE_LABEL[proxy?.mode] || MODE_LABEL.builtin}</strong>
          {downloading && <em className="upd-live">下载中</em>}
        </div>

        {/* 更新说明 */}
        {notes.length > 0 && (
          <div className="upd-notes">
            <div className="upd-notes-head"><Info size={13} /> 本次更新</div>
            <ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </div>
        )}

        {/* 下载进度 */}
        {downloading && (
          <div className="upd-progress-wrap">
            <div className="upd-progress-line">
              <span><Loader2 size={13} className="spin" /> 正在通过代理下载…</span>
              <strong>{percent}%</strong>
            </div>
            <div className="upd-progress"><span style={{ width: `${percent}%` }} /></div>
            <div className="upd-progress-meta">
              <span>{fmtSize(received)}{total ? ` / ${fmtSize(total)}` : ''}</span>
              {speed > 0 && <span>{fmtSize(speed)}/s</span>}
            </div>
            {savePath && <div className="upd-savepath" title={savePath}>保存到：{savePath}</div>}
          </div>
        )}

        {downloaded && (
          <div className="upd-done-wrap">
            <div className="upd-done"><CheckCircle2 size={16} /> 已下载完成，安装后自动重启即可生效</div>
            {savePath ? (
              <button type="button" className="upd-reveal" onClick={doReveal} title={savePath}>
                <FolderOpen size={13} /> 打开所在文件夹
              </button>
            ) : (
              <button type="button" className="upd-reveal" onClick={doReveal}>
                <FolderOpen size={13} /> 查看下载目录
              </button>
            )}
          </div>
        )}
        {errored && (
          <div className="upd-error"><Info size={15} /> {updateState?.error || '更新失败，可切换代理后重试'}</div>
        )}

        {/* 操作区 */}
        <div className="upd-actions">
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy && downloading}>稍后再说</button>
          {!downloaded && (
            <button type="button" className="btn btn-primary" onClick={doDownload} disabled={busy || downloading}>
              {downloading ? <><Loader2 size={14} className="spin" /> 下载中 {percent}%</> : errored ? <><RefreshCw size={14} /> 重试下载</> : <><Download size={14} /> 立即更新</>}
            </button>
          )}
          {downloaded && (
            <button type="button" className="btn btn-primary" onClick={doInstall}><Check size={14} /> 安装并重启</button>
          )}
        </div>
        <p className="upd-foot">下载与安装均由你确认；可在「设置 → 下载代理」中切换内置 / 自定义 / 直连通道。</p>
      </div>
    </div>
  );
}
