import React, { useRef, useState } from 'react';
import {
  ArrowRight, Check, Download, Gamepad2, Info, Move, Plus, RotateCcw, RotateCw, Save,
  SlidersHorizontal, Sparkles, Trash2, Upload, Waves, Zap, MousePointerClick,
} from 'lucide-react';
import { PhoneCanvas } from './PhoneCanvas.jsx';
import { KeyCap, Segmented, Toggle } from './ui.jsx';
import { clamp, keyLabel, typeLabel } from '../lib/data.js';

function KeyTypeIcon({ type, size = 13 }) {
  if (type === 'wheel') return <Waves size={size} />;
  if (type === 'swipe') return <ArrowRight size={size} />;
  if (type === 'hold') return <Zap size={size} />;
  return <Sparkles size={size} />;
}

export default function MappingPage({
  profiles, activeProfile, activeProfileId, onSelectProfile, onAddProfile, onDeleteProfile, onRenameProfile,
  selectedKey, selectedKeyId, onSelectKey, onAddKey, onUpdateKey, onDeleteKey, onResetProfile,
  bindingCapture, onStartCapture, onCancelCapture, testMode, onToggleTestMode, device, gameMode, onToggleGameMode,
  emitTouch, emitKey, bridge, onImportProfiles, onExportProfiles, showToast, landscape = false, onToggleLandscape,
}) {
  const [draggingId, setDraggingId] = useState(null);
  const dragRef = useRef(null);
  const chipLayerRef = useRef(null);
  const fileRef = useRef(null);

  const keys = activeProfile?.keys || [];
  const joyKey = keys.find((k) => k.type === 'wheel');
  const joystick = joyKey ? { x: joyKey.x, y: joyKey.y, radius: joyKey.radius } : undefined;
  const editorDevice = { demo: true, model: activeProfile?.name || '编辑画面' };

  // 逻辑竖屏坐标 → 编辑器显示坐标：横屏时画面旋转 90°，显示位 = (1-y, x)
  const toDisplay = (x, y) => (landscape ? { x: 1 - y, y: x } : { x, y });
  const posStyle = (x, y) => {
    const p = toDisplay(x, y);
    return { left: `${p.x * 100}%`, top: `${p.y * 100}%` };
  };
  // 显示坐标增量 → 逻辑坐标增量：横屏时 dx↔dy 互换并取反
  const deltaToLogic = (dx, dy) => (landscape ? { dx: dy, dy: -dx } : { dx, dy });
  // 轮盘直径百分比：横屏时逻辑宽度方向映射到显示高度方向，修正 9:20 ↔ 20:9
  const wheelWidth = (radius) => `${radius * (landscape ? 90 : 200)}%`;

  const startDrag = (e, key, mode = 'move') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectKey(key.id);
    const rect = chipLayerRef.current.getBoundingClientRect();
    dragRef.current = {
      keyId: key.id, mode, startX: e.clientX, startY: e.clientY, rect,
      orig: { ...key },
    };
    setDraggingId(key.id);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };

  const onLayerPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    let dx = (e.clientX - d.startX) / d.rect.width;
    let dy = (e.clientY - d.startY) / d.rect.height;
    const ld = deltaToLogic(dx, dy);
    dx = ld.dx;
    dy = ld.dy;
    if (d.mode === 'end') {
      onUpdateKey(d.keyId, {
        x2: Math.round(clamp(d.orig.x2 + dx, 0.02, 0.98) * 1000) / 1000,
        y2: Math.round(clamp(d.orig.y2 + dy, 0.02, 0.98) * 1000) / 1000,
      });
      return;
    }
    const nx = Math.round(clamp(d.orig.x + dx, 0.03, 0.97) * 1000) / 1000;
    const ny = Math.round(clamp(d.orig.y + dy, 0.03, 0.97) * 1000) / 1000;
    const patch = { x: nx, y: ny };
    if (d.orig.type === 'swipe') {
      patch.x2 = Math.round(clamp(d.orig.x2 + (nx - d.orig.x), 0.02, 0.98) * 1000) / 1000;
      patch.y2 = Math.round(clamp(d.orig.y2 + (ny - d.orig.y), 0.02, 0.98) * 1000) / 1000;
    }
    onUpdateKey(d.keyId, patch);
  };

  const endDrag = () => {
    dragRef.current = null;
    setDraggingId(null);
  };

  const onImportFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      onImportProfiles(data);
    } catch (err) {
      showToast(`导入失败：${err.message || 'JSON 无法解析'}`, 'error');
    }
  };

  const bindButton = (key, field, label) => {
    const capturing = bindingCapture && bindingCapture.keyId === key.id && bindingCapture.field === field;
    return (
      <button
        key={field}
        type="button"
        className={`bind-row ${capturing ? 'is-capturing' : ''}`}
        onClick={() => (capturing ? onCancelCapture() : onStartCapture({ keyId: key.id, field }))}
      >
        <span className="bind-label">{label}</span>
        <span className="bind-value">
          {capturing ? (
            <><span className="capture-dot" /> 请按下按键…</>
          ) : (
            <><KeyCap code={key[field]} /> <em>点击修改</em></>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className="page page-mapping">
      <header className="page-head">
        <div>
          <p className="eyebrow">KEY MAPPING STUDIO</p>
          <h1>游戏模式 · 键位映射</h1>
          <p className="page-sub">把键位拖到画面中的触控点。轮盘把 WASD 合成为持续滑动，支持斜向与多指同时按下。</p>
        </div>
        <div className="page-actions">
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={onImportFile} />
          <button type="button" className="btn btn-ghost" onClick={() => fileRef.current && fileRef.current.click()}>
            <Upload size={15} /> 导入配置
          </button>
          <button type="button" className="btn btn-ghost" onClick={onExportProfiles}>
            <Download size={15} /> 导出配置
          </button>
          <div className={`test-pill ${testMode ? 'is-on' : ''}`} title="开启后，直接按映射键即可在当前画面测试触点">
            <span className="test-pill-label"><span className="live-dot" /> 测试模式</span>
            <Toggle checked={testMode} onChange={onToggleTestMode} label="测试模式" />
          </div>
        </div>
      </header>

      <div className="mapping-layout">
        {/* 配置列表 */}
        <aside className="card profiles-panel">
          <div className="card-head">
            <div>
              <h3>映射配置</h3>
              <p>{profiles.length} 套配置 · 本地自动保存</p>
            </div>
          </div>
          <div className="profile-list">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`profile-item ${p.id === activeProfileId ? 'is-active' : ''}`}
                onClick={() => onSelectProfile(p.id)}
              >
                <span className="profile-glyph"><Gamepad2 size={16} /></span>
                <span className="profile-item-text">
                  <strong>{p.name}</strong>
                  <em>{p.game} · {p.keys.length} 个键位</em>
                </span>
                {p.id === activeProfileId && <span className="profile-check"><Check size={14} /></span>}
                {profiles.length > 1 && p.id !== activeProfileId && (
                  <span
                    role="button"
                    tabIndex={-1}
                    className="profile-del"
                    title="删除配置"
                    onClick={(e) => { e.stopPropagation(); onDeleteProfile(p.id); }}
                  >
                    <Trash2 size={13} />
                  </span>
                )}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-soft add-profile-btn" onClick={onAddProfile}>
            <Plus size={15} /> 新建配置
          </button>

          <div className="panel-tip">
            <p className="mini-label"><Info size={12} /> 使用提示</p>
            <ul>
              <li>拖动键位可调整触控位置，落点即手机上的点击坐标。</li>
              <li>轮盘按 <KeyCap code="KeyW" /> <KeyCap code="KeyA" /> <KeyCap code="KeyS" /> <KeyCap code="KeyD" /> 输出方向，同时按两个键即斜向移动。</li>
              <li>开启顶部「测试模式」后，按绑定键会在画面中显示真实触点。</li>
              <li>游戏模式在进入全屏镜像后生效，按 <KeyCap code="F8" /> 可随时开关。</li>
            </ul>
          </div>
        </aside>

        {/* 画面编辑器 */}
        <section className="card editor-card">
          <div className="editor-title-row">
            <div className="editor-title-left">
              <span className="editor-glyph"><SlidersHorizontal size={15} /></span>
              <input
                className="profile-title-input"
                value={activeProfile?.name || ''}
                onChange={(e) => onRenameProfile(activeProfileId, e.target.value)}
                aria-label="配置名称"
                spellCheck={false}
              />
              <span className="tag tag-muted">{activeProfile?.game || '通用'}</span>
              <span className="save-hint"><Save size={12} /> 自动保存</span>
            </div>
            <div className="editor-title-right">
              <span className="chip-count">{keys.length} 键位</span>
              {onToggleLandscape && (
                <button type="button" className={`icon-btn ${landscape ? 'is-accent' : ''}`} title={landscape ? '切换为竖屏编辑' : '切换为横屏编辑（射击游戏）'} onClick={onToggleLandscape}>
                  <RotateCw size={15} />
                </button>
              )}
              <button type="button" className="icon-btn" title="重置为默认配置" onClick={() => { onResetProfile(); showToast('已还原当前配置的默认键位', 'info'); }}>
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          <div className="editor-toolbar">
            <div className="tool-group">
              <button type="button" className="tool-btn" onClick={() => onAddKey('tap')}><MousePointerClick size={14} /> 点击键</button>
              <button type="button" className="tool-btn" onClick={() => onAddKey('hold')}><Zap size={14} /> 长按键</button>
              <button type="button" className="tool-btn is-accent" onClick={() => onAddKey('wheel')}><Waves size={14} /> 轮盘</button>
              <button type="button" className="tool-btn" onClick={() => onAddKey('swipe')}><Move size={14} /> 滑动键</button>
            </div>
            <div className="tool-right">
              {bindingCapture ? (
                <span className="capture-banner"><span className="capture-dot" /> 正在监听按键，按 Esc 取消</span>
              ) : (
                <span className="tool-hint">拖动键位定位 · 右侧调整参数</span>
              )}
            </div>
          </div>

          <div className="editor-stage-wrap">
            <div className={`editor-stage ${draggingId ? 'is-dragging' : ''} ${landscape ? 'is-landscape' : ''}`}>
              <PhoneCanvas
                device={editorDevice}
                interactive={false}
                emitTouch={emitTouch}
                emitKey={emitKey}
                joystick={joystick}
                bridge={bridge}
                landscape={landscape}
              />
              <div
                ref={chipLayerRef}
                className="chip-layer"
                onPointerMove={onLayerPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {/* 滑动连线 */}
                <svg className="swipe-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  {keys.filter((k) => k.type === 'swipe').map((k) => {
                    const s = toDisplay(k.x, k.y);
                    const e = toDisplay(k.x2, k.y2);
                    return (
                    <line
                      key={k.id}
                      x1={s.x * 100}
                      y1={s.y * 100}
                      x2={e.x * 100}
                      y2={e.y * 100}
                      stroke={k.id === selectedKeyId ? '#6c8cff' : 'rgba(255,255,255,0.55)'}
                      strokeWidth={k.id === selectedKeyId ? 2.2 : 1.6}
                      strokeDasharray="5 5"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    );
                  })}
                </svg>

                {keys.map((k) => {
                  const selected = k.id === selectedKeyId;
                  const common = {
                    onPointerDown: (e) => startDrag(e, k, 'move'),
                    onClick: (e) => { e.stopPropagation(); onSelectKey(k.id); },
                  };
                  if (k.type === 'wheel') {
                    return (
                      <div
                        key={k.id}
                        {...common}
                        className={`map-wheel ${selected ? 'is-selected' : ''} ${draggingId === k.id ? 'is-dragging' : ''}`}
                        style={{ ...posStyle(k.x, k.y), width: wheelWidth(k.radius) }}
                        title={`${k.name} · ${typeLabel(k.type)}`}
                      >
                        <span className="wheel-ring" />
                        <span className="wheel-knob">
                          <KeyTypeIcon type="wheel" size={12} />
                          <b>{keyLabel(k.up)}{keyLabel(k.left)}{keyLabel(k.down)}{keyLabel(k.right)}</b>
                        </span>
                        <span className="map-tag">{k.name}</span>
                      </div>
                    );
                  }
                  if (k.type === 'swipe') {
                    const mx = (k.x + k.x2) / 2;
                    const my = (k.y + k.y2) / 2;
                    return (
                      <React.Fragment key={k.id}>
                        <span className="swipe-node" style={posStyle(k.x, k.y)} />
                        <span
                          className={`swipe-end ${selected ? 'is-selected' : ''}`}
                          style={posStyle(k.x2, k.y2)}
                          onPointerDown={(e) => startDrag(e, k, 'end')}
                          title="拖动滑动终点"
                        >
                          <ArrowRight size={11} />
                        </span>
                        <div
                          {...common}
                          className={`map-chip is-swipe ${selected ? 'is-selected' : ''} ${draggingId === k.id ? 'is-dragging' : ''}`}
                          style={posStyle(mx, my)}
                        >
                          <span className="chip-ic"><Move size={12} /></span>
                          <kbd>{keyLabel(k.code)}</kbd>
                          <span className="map-tag">{k.name}</span>
                        </div>
                      </React.Fragment>
                    );
                  }
                  return (
                    <div
                      key={k.id}
                      {...common}
                      className={`map-chip type-${k.type} ${selected ? 'is-selected' : ''} ${draggingId === k.id ? 'is-dragging' : ''}`}
                      style={posStyle(k.x, k.y)}
                      title={`${k.name} · ${typeLabel(k.type)}`}
                    >
                      <span className="chip-ic"><KeyTypeIcon type={k.type} size={12} /></span>
                      <kbd>{keyLabel(k.code)}</kbd>
                      {k.type === 'hold' && <span className="hold-mark" />}
                      <span className="map-tag">{k.name}</span>
                    </div>
                  );
                })}

                {!keys.length && (
                  <div className="empty-stage">
                    <MousePointerClick size={22} />
                    <strong>画面还没有键位</strong>
                    <span>从上方工具栏添加「点击键」或「轮盘」</span>
                  </div>
                )}
              </div>
            </div>
            <div className="stage-legend">
              <span><i className="lg-dot tap" /> 点击</span>
              <span><i className="lg-dot hold" /> 长按</span>
              <span><i className="lg-dot wheel" /> 轮盘</span>
              <span><i className="lg-dot swipe" /> 滑动</span>
              <em>画面为 9:20 示意底图，坐标按比例保存，适配任意分辨率</em>
            </div>
          </div>
        </section>

        {/* 属性面板 */}
        <aside className="card inspector-panel">
          <div className="card-head">
            <div>
              <h3>键位属性</h3>
              <p>{selectedKey ? `${typeLabel(selectedKey.type)} · 槽位 ${selectedKey.slot}` : 'INSPECTOR'}</p>
            </div>
            {selectedKey && (
              <button type="button" className="icon-btn danger" title="删除键位" onClick={() => { onDeleteKey(selectedKey.id); showToast('已删除键位', 'info'); }}>
                <Trash2 size={15} />
              </button>
            )}
          </div>

          {selectedKey ? (
            <div className="inspector-body">
              <div className="field">
                <label htmlFor="key-name">名称</label>
                <input
                  id="key-name"
                  className="text-input"
                  value={selectedKey.name}
                  onChange={(e) => onUpdateKey(selectedKey.id, { name: e.target.value })}
                  placeholder="例如：跳跃"
                  maxLength={18}
                />
              </div>

              <div className="field">
                <label>{selectedKey.type === 'wheel' ? '方向键绑定' : '按键绑定'}</label>
                {selectedKey.type === 'wheel' ? (
                  <div className="bind-grid">
                    {bindButton(selectedKey, 'up', '上')}
                    {bindButton(selectedKey, 'down', '下')}
                    {bindButton(selectedKey, 'left', '左')}
                    {bindButton(selectedKey, 'right', '右')}
                  </div>
                ) : (
                  <div className="bind-grid single">{bindButton(selectedKey, 'code', '触发键')}</div>
                )}
              </div>

              {(selectedKey.type === 'tap' || selectedKey.type === 'hold') && (
                <div className="field">
                  <label>触发方式</label>
                  <Segmented
                    value={selectedKey.type}
                    onChange={(v) => onUpdateKey(selectedKey.id, { type: v })}
                    options={[
                      { value: 'tap', label: '轻触', icon: <Sparkles size={13} /> },
                      { value: 'hold', label: '长按', icon: <Zap size={13} /> },
                    ]}
                  />
                  <p className="field-hint">
                    {selectedKey.type === 'hold' ? '按住时保持触点，松开抬起，适合蓄力、开火或蹲下。' : '按下瞬间完成一次 56ms 的轻触并自动抬起。'}
                  </p>
                </div>
              )}

              {selectedKey.type === 'wheel' && (
                <>
                  <div className="field">
                    <div className="field-row"><label>轮盘半径</label><span className="value-badge">{Math.round(selectedKey.radius * 100)}% 屏宽</span></div>
                    <input
                      type="range" min="6" max="18" step="0.5"
                      value={Math.round(selectedKey.radius * 100)}
                      onChange={(e) => onUpdateKey(selectedKey.id, { radius: Number(e.target.value) / 100 })}
                    />
                    <p className="field-hint">按下方向键时，触点从圆心向对应方向移动一个半径；同时按两个方向键即为斜向。</p>
                  </div>
                  <div className="field">
                    <div className="field-row"><label>圆心位置</label><span className="value-badge">X {Math.round(selectedKey.x * 100)}% · Y {Math.round(selectedKey.y * 100)}%</span></div>
                    <div className="range-row"><span>X</span><input type="range" min="5" max="95" step="0.5" value={selectedKey.x * 100} onChange={(e) => onUpdateKey(selectedKey.id, { x: Number(e.target.value) / 100 })} /></div>
                    <div className="range-row"><span>Y</span><input type="range" min="5" max="95" step="0.5" value={selectedKey.y * 100} onChange={(e) => onUpdateKey(selectedKey.id, { y: Number(e.target.value) / 100 })} /></div>
                  </div>
                </>
              )}

              {selectedKey.type === 'swipe' && (
                <>
                  <div className="field">
                    <div className="field-row"><label>起点位置</label><span className="value-badge">X {Math.round(selectedKey.x * 100)}% · Y {Math.round(selectedKey.y * 100)}%</span></div>
                    <div className="range-row"><span>X</span><input type="range" min="2" max="98" step="0.5" value={selectedKey.x * 100} onChange={(e) => onUpdateKey(selectedKey.id, { x: Number(e.target.value) / 100 })} /></div>
                    <div className="range-row"><span>Y</span><input type="range" min="2" max="98" step="0.5" value={selectedKey.y * 100} onChange={(e) => onUpdateKey(selectedKey.id, { y: Number(e.target.value) / 100 })} /></div>
                  </div>
                  <div className="field">
                    <div className="field-row"><label>终点位置</label><span className="value-badge">X {Math.round(selectedKey.x2 * 100)}% · Y {Math.round(selectedKey.y2 * 100)}%</span></div>
                    <div className="range-row"><span>X</span><input type="range" min="2" max="98" step="0.5" value={selectedKey.x2 * 100} onChange={(e) => onUpdateKey(selectedKey.id, { x2: Number(e.target.value) / 100 })} /></div>
                    <div className="range-row"><span>Y</span><input type="range" min="2" max="98" step="0.5" value={selectedKey.y2 * 100} onChange={(e) => onUpdateKey(selectedKey.id, { y2: Number(e.target.value) / 100 })} /></div>
                  </div>
                  <div className="field">
                    <div className="field-row"><label>滑动时长</label><span className="value-badge">{selectedKey.duration} ms</span></div>
                    <input type="range" min="80" max="700" step="10" value={selectedKey.duration} onChange={(e) => onUpdateKey(selectedKey.id, { duration: Number(e.target.value) })} />
                    <p className="field-hint">按下后从起点沿缓动曲线滑到终点，再抬起触点，可用于转视角、切枪或丝滑滑动。</p>
                  </div>
                </>
              )}

              {(selectedKey.type === 'tap' || selectedKey.type === 'hold') && (
                <div className="field">
                  <div className="field-row"><label>触控位置</label><span className="value-badge">X {Math.round(selectedKey.x * 100)}% · Y {Math.round(selectedKey.y * 100)}%</span></div>
                  <div className="range-row"><span>X</span><input type="range" min="3" max="97" step="0.5" value={selectedKey.x * 100} onChange={(e) => onUpdateKey(selectedKey.id, { x: Number(e.target.value) / 100 })} /></div>
                  <div className="range-row"><span>Y</span><input type="range" min="3" max="97" step="0.5" value={selectedKey.y * 100} onChange={(e) => onUpdateKey(selectedKey.id, { y: Number(e.target.value) / 100 })} /></div>
                </div>
              )}

              <div className="inspector-summary">
                <div><span>画面落点</span><strong>{Math.round(selectedKey.x * 1080)} × {Math.round(selectedKey.y * 2400)}<small> px @1080p</small></strong></div>
                <div><span>占用槽位</span><strong>slot {selectedKey.slot}</strong></div>
              </div>
              <button type="button" className="btn btn-danger-ghost btn-block" onClick={() => { onDeleteKey(selectedKey.id); showToast('已删除键位', 'info'); }}>
                <Trash2 size={14} /> 删除此键位
              </button>
            </div>
          ) : (
            <div className="inspector-empty">
              <div className="inspector-empty-ic"><MousePointerClick size={22} /></div>
              <strong>选择一个键位</strong>
              <p>点击画面中的键位即可编辑绑定、位置、半径与滑动轨迹。</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
