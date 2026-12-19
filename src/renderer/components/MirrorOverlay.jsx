import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronLeft, ChevronRight, Circle, Gamepad2, Home, Layers, LogOut,
  Maximize2, Minus, Plus, Power, RotateCw, Smartphone, Sparkles, Volume2, Zap,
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

  // 全屏预览：在手机壳外空白处滚轮缩放、按住拖动平移
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const stageRef = useRef(null);
  const panRef = useRef(null);
  const [hintsOpen, setHintsOpen] = useState(true);
  const clampView = (s) => Math.min(3.5, Math.max(0.6, s));

  // 事件目标是否落在可交互画面内（画面内滚轮=滑动、拖动=触点，不做缩放平移）
  const onPhone = (t) => Boolean(t && t.closest && t.closest('.mirror-phone'));
  // 交互控件（缩放条、导航、提示折叠等）不能被 stage 的 pointer capture 吞掉 click
  const onControl = (t) => Boolean(
    t && t.closest && t.closest('button, kbd, input, a, [role="toolbar"], .mirror-zoom, .mirror-rail, .mirror-side-hint')
  );

  const onStageWheel = (e) => {
    if (onPhone(e.target) || onControl(e.target)) return; // 画面内交给滑动手势；控件上交给自身
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setView((v) => ({ ...v, scale: clampView(v.scale * factor) }));
  };
  const onStagePointerDown = (e) => {
    if (e.button !== 0 || onPhone(e.target) || onControl(e.target)) return;
    const el = stageRef.current;
    if (el) { try { el.setPointerCapture(e.pointerId); } catch {} }
    panRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
  };
  const onStagePointerMove = (e) => {
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    setView((v) => ({ ...v, x: p.ox + (e.clientX - p.sx), y: p.oy + (e.clientY - p.sy) }));
  };
  const onStagePointerUp = (e) => {
    if (panRef.current && panRef.current.id === e.pointerId) panRef.current = null;
  };
  const resetView = useCallback(() => setView({ scale: 1, x: 0, y: 0 }), []);
  useEffect(() => { setView({ scale: 1, x: 0, y: 0 }); }, [landscape]);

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

      <div
        className={`mirror-stage ${panRef.current ? 'is-panning' : ''}`}
        ref={stageRef}
        onWheel={onStageWheel}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
      >
        <div className={`mirror-side-hint left ${hintsOpen ? 'is-open' : 'is-collapsed'}`}>
          <button type="button" className="hint-toggle" onClick={() => setHintsOpen((v) => !v)} title={hintsOpen ? '收起操作提示' : '展开操作提示'}>
            <Sparkles size={13} /> 操作提示 {hintsOpen ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
          </button>
          <div className="hint-card glass">
            <p className="mini-label"><Sparkles size={12} /> 直接操控</p>
            <ul>
              <li><span className="mouse-ic left" /> 左键点击 = 手机轻触</li>
              <li><span className="mouse-ic left" /> 按住拖动 = 连续滑动</li>
              <li><span className="mouse-ic wheel" /> 滚轮 = 上下滑动</li>
              <li><span className="mouse-ic right" /> 右键 = 返回</li>
            </ul>
            <div className="hint-divider" />
            <p className="mini-label"><Maximize2 size={12} /> 画面视图</p>
            <ul>
              <li>空白处滚轮 = 放大 / 缩小</li>
              <li>空白处按住拖动 = 移动画面</li>
            </ul>
          </div>
        </div>

        {/* 外层只做平移（transform），内层用 CSS zoom 缩放：zoom 触发重新栅格化，避免 transform scale 缩小时文字发虚。
            PhoneCanvas 用 getBoundingClientRect 归一化坐标，zoom 下返回的是实际像素尺寸，触点映射依然准确。 */}
        <div className="mirror-pan" style={{ transform: `translate(${view.x}px, ${view.y}px)` }}>
          <div className="mirror-viewport" style={{ zoom: view.scale }}>
            <PhoneFrame className={`mirror-phone ${landscape ? 'is-landscape-view' : ''}`} glow landscape={landscape}>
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
          </div>
        </div>

        <div className="mirror-zoom glass" role="toolbar" aria-label="画面缩放">
          <button type="button" onClick={() => setView((v) => ({ ...v, scale: clampView(v.scale / 1.15) }))} title="缩小"><Minus size={14} /></button>
          <span>{Math.round(view.scale * 100)}%</span>
          <button type="button" onClick={() => setView((v) => ({ ...v, scale: clampView(v.scale * 1.15) }))} title="放大"><Plus size={14} /></button>
          <button type="button" onClick={resetView} title="重置视图"><RotateCw size={13} /></button>
        </div>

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
