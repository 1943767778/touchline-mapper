import React, { useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpFromLine, CheckCircle2, File, FileArchive, FileImage,
  FileText, FolderUp, HardDriveDownload, Info, Loader2, ShieldCheck, Smartphone, TriangleAlert, UploadCloud, Zap,
} from 'lucide-react';
import { formatBytes } from '../lib/data.js';

function fileIcon(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return <FileImage size={18} />;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return <FileArchive size={18} />;
  if (['txt', 'md', 'pdf', 'doc', 'docx', 'json'].includes(ext)) return <FileText size={18} />;
  return <File size={18} />;
}

export default function TransferPage({
  device, transfers, metrics, touchStatus, onPickFiles, onSimulate, onPushPaths, showToast,
}) {
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);
  const demo = Boolean(device && device.demo);

  const handlePick = () => {
    if (!device) { showToast('请先连接手机', 'warn'); return; }
    if (demo) inputRef.current && inputRef.current.click();
    else onPickFiles();
  };

  const handleFiles = (files) => {
    if (!files || !files.length) return;
    if (demo) {
      onSimulate(files.map((f) => ({ name: f.name, size: f.size || 1024 * 512 })));
    } else {
      const paths = files.map((f) => window.touchline && window.touchline.pathForFile(f)).filter(Boolean);
      if (paths.length) onPushPaths(paths);
      else showToast('无法获取文件路径，请点击「选择文件」', 'warn');
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    handleFiles(Array.from(e.dataTransfer.files || []));
  };

  const activeCount = transfers.filter((t) => t.status === 'start' || t.status === 'progress').length;
  const doneCount = transfers.filter((t) => t.status === 'done').length;
  const avg = demo ? metrics.avgAck || 1.84 : touchStatus?.avgAck || 0;
  const events = demo ? metrics.events : touchStatus?.events || metrics.events || 0;

  return (
    <div className="page page-transfer">
      <header className="page-head">
        <div>
          <p className="eyebrow">USB DATA TRANSFER</p>
          <h1>文件传输</h1>
          <p className="page-sub">拖入文件，经数据线直接写入手机 Download 目录；不经过 Wi-Fi，也不压缩画质。</p>
        </div>
        <div className="page-actions">
          <span className="dest-pill"><HardDriveDownload size={14} /> /sdcard/Download/Touchline</span>
          <button type="button" className="btn btn-primary" onClick={handlePick}>
            <FolderUp size={15} /> 选择文件
          </button>
        </div>
      </header>

      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={(e) => { handleFiles(Array.from(e.target.files || [])); e.target.value = ''; }}
      />

      <div className="transfer-grid">
        <section className="card drop-card">
          <div
            className={`dropzone ${dragOver ? 'is-over' : ''} ${!device ? 'is-disabled' : ''}`}
            onDragOver={(e) => { e.preventDefault(); if (device) setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <div className="drop-orbit">
              <span className="orbit-ring r1" />
              <span className="orbit-ring r2" />
              <span className="drop-icon"><UploadCloud size={30} /></span>
            </div>
            <h3>{!device ? '连接手机后即可发送文件' : dragOver ? '松开鼠标，开始传输' : '把文件拖到这里，或点击选择'}</h3>
            <p>通过 USB 数据线直传，保存到手机 <code>/sdcard/Download/Touchline/</code>，支持多文件同时排队。</p>
            <div className="drop-actions">
              <button type="button" className="btn btn-primary" onClick={handlePick} disabled={!device}>
                <FolderUp size={15} /> 选择文件
              </button>
              {demo && (
                <button
                  type="button"
                  className="btn btn-glass"
                  onClick={() => onSimulate([
                    { name: '原神_4.2_资源包.zip', size: 1864 * 1024 * 1024 * 0.12 },
                    { name: 'clip_20-24-08.mp4', size: 48.6 * 1024 * 1024 },
                    { name: '键位截图_1920.png', size: 3.4 * 1024 * 1024 },
                  ])}
                >
                  <Zap size={14} /> 生成示例传输
                </button>
              )}
            </div>
            <div className="drop-chips">
              <span><FileImage size={12} /> 图片</span>
              <span><FileText size={12} /> 文档</span>
              <span><FileArchive size={12} /> 压缩包</span>
              <span><Smartphone size={12} /> APK / OBB</span>
            </div>
            {demo && <div className="demo-ribbon"><Info size={12} /> 演示模式：仅模拟传输进度，不会写入真实手机</div>}
          </div>

          <div className="queue-head">
            <div>
              <h3>传输队列</h3>
              <p>{activeCount > 0 ? `${activeCount} 个进行中` : doneCount > 0 ? `已完成 ${doneCount} 个文件` : '暂无传输任务'}</p>
            </div>
            <span className="queue-dest"><Smartphone size={13} /> {device ? device.model : '未连接'}</span>
          </div>

          <div className="queue-list">
            {transfers.length === 0 && (
              <div className="queue-empty">
                <ArrowUpFromLine size={20} />
                <span>选择或拖入文件后，进度会显示在这里</span>
              </div>
            )}
            {transfers.map((t) => {
              const running = t.status === 'start' || t.status === 'progress';
              return (
                <div key={t.id} className={`queue-item is-${t.status}`}>
                  <span className="queue-ic">{fileIcon(t.name)}</span>
                  <div className="queue-main">
                    <div className="queue-line">
                      <strong>{t.name}</strong>
                      <span className="queue-size">{formatBytes(t.size)}</span>
                    </div>
                    <div className="queue-progress">
                      <span className="bar"><i style={{ width: `${t.progress || 0}%` }} /></span>
                      <em>
                        {t.status === 'done' ? '已保存到手机' : t.status === 'error' ? (t.error || '传输失败') : `传输中 ${Math.round(t.progress || 0)}%`}
                      </em>
                    </div>
                  </div>
                  <span className="queue-status">
                    {t.status === 'done' ? <CheckCircle2 size={18} /> : t.status === 'error' ? <TriangleAlert size={18} /> : <Loader2 size={18} className="spin" />}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <div className="transfer-side">
          <section className="card session-card">
            <div className="card-head">
              <div>
                <h3>本次会话</h3>
                <p>SESSION OVERVIEW</p>
              </div>
              <span className="live-tag"><span className="live-dot" /> 实时</span>
            </div>
            <div className="session-big">
              <span className="big-num">{events.toLocaleString()}</span>
              <span className="session-unit">次触控事件</span>
            </div>
            <div className="session-grid">
              <div><span>平均 ACK</span><strong>{avg ? `${avg.toFixed(2)} ms` : '—'}</strong></div>
              <div><span>已传文件</span><strong>{doneCount} 个</strong></div>
              <div><span>传输通道</span><strong>USB · ADB</strong></div>
              <div><span>保存目录</span><strong>Download/Touchline</strong></div>
            </div>
          </section>

          <section className="card protocol-card">
            <div className="card-head">
              <div>
                <h3>TLP/1 自研帧协议</h3>
                <p>TOUCHLINE PROTOCOL · 24 BYTE HEADER</p>
              </div>
              <span className="tag tag-accent">v1</span>
            </div>
            <div className="frame-visual">
              {[
                ['magic', '4B', 'TLP1'], ['ver', '1B', '01'], ['type', '1B', 'DOWN'], ['flags', '2B', 'slot'],
                ['seq', '4B', 'u32'], ['x', '4B', 'i32'], ['y', '4B', 'i32'], ['len', '2B', 'u16'], ['rsv', '2B', '00'],
              ].map(([k, sz, v]) => (
                <div key={k} className="frame-cell"><span>{k}</span><strong>{v}</strong><em>{sz}</em></div>
              ))}
            </div>
            <div className="proto-flow">
              <div><span>PC 主进程</span><em>归一化坐标 → 设备像素</em></div>
              <ArrowDownToLine size={14} />
              <div><span>adb shell · su</span><em>TLP/1 二进制帧</em></div>
              <ArrowDownToLine size={14} />
              <div><span>touchlined</span><em>TOUCH_DOWN / MOVE / UP</em></div>
              <ArrowDownToLine size={14} />
              <div className="accent"><span>TwT_driver</span><em>内核层触点注入</em></div>
            </div>
            <p className="proto-note"><ShieldCheck size={13} /> 每条触控指令都有 ACK 回执，界面中的延迟即 PC 到驱动的真实往返耗时。</p>
          </section>
        </div>
      </div>
    </div>
  );
}
