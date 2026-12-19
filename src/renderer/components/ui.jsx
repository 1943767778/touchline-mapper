import React from 'react';
import { keyLabel } from '../lib/data.js';

export function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange && onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function Segmented({ value, options, onChange, size = 'md', className = '' }) {
  return (
    <div className={`segmented segmented-${size} ${className}`} role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          className={`segmented-item ${value === opt.value ? 'is-active' : ''}`}
          onClick={() => onChange && onChange(opt.value)}
          disabled={opt.disabled}
          title={opt.hint || ''}
        >
          {opt.icon}
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function KeyCap({ code, muted = false, className = '' }) {
  if (!code) return <span className={`keycap is-empty ${className}`}>未绑定</span>;
  const label = keyLabel(code);
  return <kbd className={`keycap ${muted ? 'is-muted' : ''} ${className}`}>{label}</kbd>;
}

export function Sparkbars({ values, height = 56, accent = 'var(--accent)', max = null }) {
  const list = values && values.length ? values : new Array(24).fill(0);
  const top = max || Math.max(...list, 1) * 1.15;
  const w = 100 / list.length;
  return (
    <svg className="sparkbars" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true">
      {list.map((v, i) => {
        const h = Math.max(3, Math.min(height, (v / top) * (height - 2)));
        return (
          <rect
            key={i}
            x={i * w + w * 0.22}
            y={height - h}
            width={w * 0.56}
            height={h}
            rx={Math.min(2, w * 0.28)}
            fill={i === list.length - 1 ? accent : 'rgba(255,255,255,0.16)'}
          />
        );
      })}
    </svg>
  );
}

export function Dot({ tone = 'accent', pulse = false }) {
  return <span className={`status-dot tone-${tone} ${pulse ? 'is-pulse' : ''}`} />;
}
