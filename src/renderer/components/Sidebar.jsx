import React from 'react';
import { LayoutGrid, Gamepad2, ArrowUpDown, ScrollText, SlidersHorizontal, Maximize2 } from 'lucide-react';
import { Dot } from './ui.jsx';

const ITEMS = [
  { id: 'home', label: '工作台', icon: LayoutGrid },
  { id: 'mapping', label: '键位', icon: Gamepad2 },
  { id: 'transfer', label: '传输', icon: ArrowUpDown },
  { id: 'logs', label: '日志', icon: ScrollText },
  { id: 'settings', label: '设置', icon: SlidersHorizontal },
];

export default function Sidebar({ page, onNavigate, device, onEnterMirror, activeTransfers = 0 }) {
  return (
    <aside className="sidebar">
      <nav className="sidebar-nav" aria-label="主导航">
        {ITEMS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`side-item ${page === id ? 'is-active' : ''}`}
            onClick={() => onNavigate(id)}
            aria-current={page === id ? 'page' : undefined}
            title={label}
          >
            <span className="side-icon">
              <Icon size={19} strokeWidth={1.9} />
              {id === 'transfer' && activeTransfers > 0 && <span className="side-badge">{activeTransfers}</span>}
              {id === 'logs' && device && !device.demo && <span className="side-dot" />}
            </span>
            <span className="side-label">{label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-foot">
        <button type="button" className="side-mirror" onClick={onEnterMirror} disabled={!device} title="全屏镜像">
          <Maximize2 size={18} />
        </button>
        <div className="side-state" title={device ? (device.demo ? '演示模式' : '设备已连接') : '未连接'}>
          <Dot tone={!device ? 'muted' : device.demo ? 'amber' : 'accent'} pulse={Boolean(device && !device.demo)} />
        </div>
      </div>
    </aside>
  );
}
