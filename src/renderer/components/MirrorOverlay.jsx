import React, { useEffect } from 'react';
import {
  ArrowLeft, Circle, Gamepad2, Home, Layers, LogOut, Minus, Plus, Power,
  RotateCw, Smartphone, Sparkles, Volume2, Zap,
} from 'lucide-react';
import { PhoneCanvas, PhoneFrame } from './PhoneCanvas.jsx';
import { Toggle } from './ui.jsx';
import { BACKEND_LABEL, keyLabel } from '../lib/data.js';

const NAV = [
  { code: 'KEYCODE_BACK', label: '返回', icon: ArrowLeft, hint: '鼠标右键同样触发' },
  { code: 'KEYCODE_HOME', label: '主屏', icon: Home },
  { code: 'KEYCODE_APP_SWITCH', label: '多任务', icon: Layers },
  { code: 'KEYCODE_VOLUME_UP', label: '音量 +', icon: Volume2 },
  { code: 'KEYCODE_VOLUME_DOWN', label: '音量 −', icon: Volume2 },
  { code: 'KEYCODE_POWER', label: '电源键', icon: Power, danger: true },
];

export default function MirrorOverlay({
  device, touchStatus, activeProfile, gameMode, onToggleGameMode, onExit,
  emitTouch, emitKey, joystick, bridge, onNeedFallback, onStats,
  landscape, onToggleLandscape,
}) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onExit();
      } else if (e.code === 'F8' || e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        onToggleGameMode();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onExit, onToggleGameMode]);

  const demo = Boolean(device?.demo);
  const backend = demo ? 'driver' : device?.backend || touchStatus?.backend || 'none';
  const keys = activeProfile?.keys || [];
  const keySummary = keys.slice(0, 6);

  return (
    <div className="mirror-overlay">
      <div className="mirror-ambient" />

      <div className="mirror-top glass">
        <div className="mirror-top-left">
          <span className="mirror-device-ic"><Smartphone size={16} /></span>
          <div className="mirror-device-text">
            <strong>{device?.brand} {device?.model}</strong>
            <span>{demo ? '演示画面 · 数据由本地演示引擎生成' : `${device?.width}×${device?.height} · ${device?.videoMode === 'scrcpy' ? 'H.264 实时流' : '截图镜像'}`}</span>
          </div>
          {demo && <span className="pill pill-amber tiny">演示</span>}
        </div>

        <div className="mirror-top-center">
          <div className={`mirror-game-switch ${gameMode ? 'is-on' : ''}`}>
            <Gamepad2 size={15} />
            <span>游戏模式</span>
            <Toggle checked={gameMode} onChange={onToggleGameMode} label="游戏模式" />
            <kbd>F8</kbd>
          </div>
          <span className="mirror-profile-name">{activeProfile?.name || '默认配置'}</span>
        </div>

        <div className="mirror-top-right">
          <div className="mirror-stats">
            <span><em>后端</em><strong>{BACKEND_LABEL[backend] || '—'}</strong></span>
            <span><em>模式</em><strong>{touchStatus?.mode ?? 0}</strong></span>
          </div>
          <button type="button" className="btn btn-glass btn-sm" onClick={onToggleLandscape} title={landscape ? '切换为竖屏' : '切换为横屏（射击游戏）'}>
            <RotateCw size={14} /> {landscape ? '竖屏' : '横屏'}
          </button>
          <button type="button" className="btn btn-glass btn-sm mirror-exit" onClick={onExit}>
            <LogOut size={14} /> 退出全屏 <kbd>Esc</kbd>
          </button>
        </div>
      </div>

      <div className="mirror-stage">
        <div className="mirror-side-hint left">
          <div className="hint-card glass">
            <p className="mini-label"><Sparkles size={12} /> 直接操控</p>
            <ul>
              <li><span className="mouse-ic left" /> 左键点击 = 手机轻触</li>
              <li><span className="mouse-ic left" /> 按住拖动 = 连续滑动</li>
              <li><span className="mouse-ic wheel" /> 滚轮 = 上下滑动</li>
              <li><span className="mouse-ic right" /> 右键 = 返回</li>
            </ul>
          </div>
        </div>

        <PhoneFrame className="mirror-phone" glow landscape={landscape}>
          <PhoneCanvas
            device={device}
            interactive
            emitTouch={emitTouch}
            emitKey={emitKey}
            joystick={joystick}
            bridge={bridge}
            onNeedFallback={onNeedFallback}
            onStats={onStats}
            landscape={landscape}
          />
        </PhoneFrame>

        <div className="mirror-rail glass" role="toolbar" aria-label="手机导航">
          {NAV.map(({ code, label, icon: Icon, danger, hint }) => (
            <button
              key={code}
              type="button"
              className={`rail-btn ${danger ? 'is-danger' : ''}`}
              onClick={() => emitKey(code)}
              title={hint ? `${label} · ${hint}` : label}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mirror-bottom glass">
        <div className={`mirror-game-state ${gameMode ? 'is-on' : 'is-off'}`}>
          <span className="game-led" />
          {gameMode ? (
            <>
              <strong>游戏模式已开启</strong>
              <span className="mirror-game-keys">
                {keySummary.map((k) => (
                  <kbd key={k.id}>{k.type === 'wheel' ? `${keyLabel(k.up)}${keyLabel(k.left)}${keyLabel(k.down)}${keyLabel(k.right)}` : keyLabel(k.code)}</kbd>
                ))}
                {keys.length > keySummary.length && <em>+{keys.length - keySummary.length}</em>}
              </span>
            </>
          ) : (
            <>
              <strong>游戏模式已关闭</strong>
              <span>当前仅响应触摸与导航按钮，按 F8 重新开启键位映射</span>
            </>
          )}
        </div>
        <div className="mirror-hint">
          {demo ? '试试按住 W A S D 让角色移动，或点击画面上的按钮' : '左键点击/拖拽 · 右键返回 · 滚轮滑动 · F8 开关游戏模式 · Esc 退出'}
        </div>
      </div>
    </div>
  );
}
