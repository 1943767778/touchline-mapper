import React from 'react';
import { Maximize2, Minus, Square, X, Usb, ChevronRight } from 'lucide-react';
import { Dot } from './ui.jsx';

const PAGE_LABEL = {
  home: '工作台',
  mapping: '键位映射',
  transfer: '文件传输',
  logs: '驱动与日志',
  settings: '设置',
  mirror: '全屏镜像',
};

export function LogoMark({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" className="logo-mark" aria-hidden="true">
      <defs>
        <linearGradient id="tl-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8fa6ff" />
          <stop offset="1" stopColor="#526ee6" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="27" height="27" rx="8.5" fill="url(#tl-logo-g)" />
      <path d="M9 9.2 L19 18.8" stroke="#ffffff" strokeWidth="2.3" strokeLinecap="round" />
      <circle cx="9" cy="9.2" r="3.3" fill="#ffffff" />
      <circle cx="19" cy="18.8" r="3.3" fill="#ffffff" />
      <circle cx="19" cy="9.2" r="1.6" fill="#ffffff" opacity="0.38" />
    </svg>
  );
}

export default function TitleBar({ bridge, page, device, onOpenConnect, onEnterMirror }) {
  const connected = Boolean(device);
  const demo = Boolean(device && device.demo);
  let title = 'Touchline 触线';
  if (page !== 'mirror') title = `${PAGE_LABEL[page] || '工作台'} · Touchline`;
  const statusText = !connected ? '未连接' : demo ? '演示模式' : `${device.model} · 已连接`;
  const tone = !connected ? 'muted' : demo ? 'amber' : 'accent';

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <LogoMark />
        <div className="brand-text">
          <span className="brand-name">Touchline</span>
          <span className="brand-cn">触线</span>
        </div>
      </div>

      <div className="titlebar-crumb">
        <span>映射器</span>
        <ChevronRight size={12} />
        <strong>{PAGE_LABEL[page] || '工作台'}</strong>
      </div>

      <div className="titlebar-right">
        <button type="button" className={`conn-pill tone-${tone}`} onClick={onOpenConnect} title="连接与设备">
          <Dot tone={tone} pulse={connected && !demo} />
          <span className="conn-pill-text">{statusText}</span>
          <Usb size={13} />
        </button>
        {page !== 'mirror' && (
          <button type="button" className="btn btn-soft btn-sm titlebar-mirror" onClick={onEnterMirror} disabled={!connected}>
            <Maximize2 size={14} />
            全屏镜像
          </button>
        )}
        {bridge && (
          <div className="window-controls">
            <button type="button" aria-label="最小化" onClick={() => bridge.windowControl('minimize')}><Minus size={15} /></button>
            <button type="button" aria-label="最大化" onClick={() => bridge.windowControl('maximize')}><Square size={12} /></button>
            <button type="button" aria-label="关闭" className="wc-close" onClick={() => bridge.windowControl('close')}><X size={15} /></button>
          </div>
        )}
      </div>
      <span className="sr-only">{title}</span>
    </header>
  );
}
