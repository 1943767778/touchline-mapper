import { useCallback, useEffect, useRef } from 'react';
import { clamp } from './data.js';

function isEditable(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/**
 * 键鼠映射引擎：
 *  - tap   : 按下即轻触（56ms 脉冲）
 *  - hold  : 按下保持触点，抬起释放（适合蓄力/开火/蹲下）
 *  - wheel : WASD 方向合成虚拟轮盘，输出 DOWN / 连续 MOVE / UP，支持斜向
 *  - swipe : 按下后按缓动曲线从 A 点滑到 B 点
 * 键位以 KeyboardEvent.code 绑定，不受输入法/键盘布局影响。
 */
export function useInputEngine({ active, profile, aspect, emitTouch, emitKey, suspended }) {
  const activeRef = useRef(active);
  const profileRef = useRef(profile);
  const aspectRef = useRef(aspect || 0.45);
  const emitTouchRef = useRef(emitTouch);
  const emitKeyRef = useRef(emitKey);
  const suspendedRef = useRef(suspended);
  activeRef.current = active;
  profileRef.current = profile;
  aspectRef.current = aspect || 0.45;
  emitTouchRef.current = emitTouch;
  emitKeyRef.current = emitKey;
  suspendedRef.current = suspended;

  const heldRef = useRef(new Map()); // code -> [{ keyId, x, y, slot }]
  const tapsRef = useRef(new Map()); // code -> { keyId, x, y, slot, timer }
  const wheelsRef = useRef(new Map()); // keyId -> { pressed:Set, down, nx, ny }
  const swipesRef = useRef(new Map()); // keyId -> { timer, nx, ny, start, slot, active }

  const fire = useCallback((evt) => {
    try { emitTouchRef.current(evt); } catch {}
  }, []);

  const wheelSignal = useCallback((keyId, activeState, dx = 0, dy = 0) => {
    window.dispatchEvent(new CustomEvent('tl-demo-wheel', { detail: { keyId, active: activeState, dx, dy } }));
  }, []);

  const releaseAll = useCallback(() => {
    for (const [code, list] of heldRef.current) {
      for (const rec of list) fire({ action: 'up', x: rec.x, y: rec.y, slot: rec.slot, kind: 'hold', keyId: rec.keyId });
      heldRef.current.delete(code);
    }
    for (const [code, t] of tapsRef.current) {
      clearTimeout(t.timer);
      fire({ action: 'up', x: t.x, y: t.y, slot: t.slot, kind: 'tap', keyId: t.keyId });
      tapsRef.current.delete(code);
    }
    for (const [keyId, st] of wheelsRef.current) {
      if (st.down) fire({ action: 'up', x: st.nx, y: st.ny, slot: st.slot, kind: 'wheel', keyId });
      st.down = false;
      st.pressed.clear();
      wheelSignal(keyId, false);
    }
    for (const [keyId, sw] of swipesRef.current) {
      clearInterval(sw.timer);
      if (sw.active) fire({ action: 'up', x: sw.nx, y: sw.ny, slot: sw.slot, kind: 'swipe', keyId });
      sw.active = false;
      swipesRef.current.delete(keyId);
    }
  }, [fire, wheelSignal]);

  const pulseTap = useCallback((key) => {
    if (tapsRef.current.has(key.code)) return;
    fire({ action: 'down', x: key.x, y: key.y, slot: key.slot, kind: 'tap', keyId: key.id });
    const rec = { keyId: key.id, x: key.x, y: key.y, slot: key.slot, timer: null };
    rec.timer = setTimeout(() => {
      fire({ action: 'up', x: rec.x, y: rec.y, slot: rec.slot, kind: 'tap', keyId: key.id });
      tapsRef.current.delete(key.code);
    }, 56);
    tapsRef.current.set(key.code, rec);
  }, [fire]);

  const updateWheel = useCallback((key, st) => {
    const dxRaw = (st.pressed.has(key.right) ? 1 : 0) - (st.pressed.has(key.left) ? 1 : 0);
    const dyRaw = (st.pressed.has(key.down) ? 1 : 0) - (st.pressed.has(key.up) ? 1 : 0);
    const len = Math.hypot(dxRaw, dyRaw);
    if (len === 0) {
      if (st.down) fire({ action: 'up', x: st.nx, y: st.ny, slot: key.slot, kind: 'wheel', keyId: key.id });
      st.down = false;
      wheelSignal(key.id, false);
      return;
    }
    const dx = dxRaw / len;
    const dy = dyRaw / len;
    const tx = clamp(key.x + dx * key.radius, 0.02, 0.98);
    const ty = clamp(key.y + dy * key.radius * aspectRef.current, 0.02, 0.98);
    st.nx = tx;
    st.ny = ty;
    st.slot = key.slot;
    if (!st.down) {
      st.down = true;
      fire({ action: 'down', x: tx, y: ty, slot: key.slot, kind: 'wheel', keyId: key.id, dx, dy });
    } else {
      fire({ action: 'move', x: tx, y: ty, slot: key.slot, kind: 'wheel', keyId: key.id, dx, dy });
    }
    wheelSignal(key.id, true, dx, dy);
  }, [fire, wheelSignal]);

  const startSwipe = useCallback((key) => {
    if (swipesRef.current.has(key.id)) return;
    const rec = {
      keyId: key.id, slot: key.slot, nx: key.x, ny: key.y, start: performance.now(), active: true, timer: null,
    };
    swipesRef.current.set(key.id, rec);
    fire({ action: 'down', x: key.x, y: key.y, slot: key.slot, kind: 'swipe', keyId: key.id });
    const duration = Math.max(60, Number(key.duration) || 220);
    rec.timer = setInterval(() => {
      const t = Math.min(1, (performance.now() - rec.start) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const nx = key.x + (key.x2 - key.x) * e;
      const ny = key.y + (key.y2 - key.y) * e;
      rec.nx = nx;
      rec.ny = ny;
      if (t >= 1) {
        clearInterval(rec.timer);
        rec.active = false;
        fire({ action: 'up', x: nx, y: ny, slot: key.slot, kind: 'swipe', keyId: key.id });
        swipesRef.current.delete(key.id);
      } else {
        fire({ action: 'move', x: nx, y: ny, slot: key.slot, kind: 'swipe', keyId: key.id });
      }
    }, 16);
  }, [fire]);

  // 激活状态 / 配置切换时释放所有按住的触点
  useEffect(() => {
    if (!active || suspended) releaseAll();
  }, [active, suspended, profile && profile.id, releaseAll]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (suspendedRef.current || !activeRef.current) return;
      if (isEditable(e.target)) return;
      const prof = profileRef.current;
      if (!prof) return;
      const code = e.code;
      if (e.repeat) {
        const hit = prof.keys.some((k) =>
          k.type === 'wheel' ? [k.up, k.down, k.left, k.right].includes(code) : k.code === code
        );
        if (hit) e.preventDefault();
        return;
      }
      let matched = false;
      for (const key of prof.keys) {
        if (key.type === 'wheel') {
          if ([key.up, key.down, key.left, key.right].includes(code)) {
            matched = true;
            let st = wheelsRef.current.get(key.id);
            if (!st) {
              st = { pressed: new Set(), down: false, nx: key.x, ny: key.y, slot: key.slot };
              wheelsRef.current.set(key.id, st);
            }
            st.slot = key.slot;
            st.pressed.add(code);
            updateWheel(key, st);
          }
        } else if (key.type === 'swipe') {
          if (key.code === code) {
            matched = true;
            startSwipe(key);
          }
        } else if (key.code === code) {
          matched = true;
          if (key.type === 'tap') {
            pulseTap(key);
          } else {
            let list = heldRef.current.get(code);
            if (!list) {
              list = [];
              heldRef.current.set(code, list);
            }
            if (!list.some((r) => r.keyId === key.id)) {
              list.push({ keyId: key.id, x: key.x, y: key.y, slot: key.slot });
              fire({ action: 'down', x: key.x, y: key.y, slot: key.slot, kind: 'hold', keyId: key.id });
            }
          }
        }
      }
      if (matched) e.preventDefault();
    };

    const onKeyUp = (e) => {
      const prof = profileRef.current;
      const code = e.code;
      if (!prof) return;
      let matched = false;
      for (const key of prof.keys) {
        if (key.type === 'wheel') {
          if ([key.up, key.down, key.left, key.right].includes(code)) {
            const st = wheelsRef.current.get(key.id);
            if (st) {
              matched = true;
              st.pressed.delete(code);
              if (!activeRef.current || suspendedRef.current) {
                if (st.down) fire({ action: 'up', x: st.nx, y: st.ny, slot: st.slot, kind: 'wheel', keyId: key.id });
                st.down = false;
                st.pressed.clear();
                wheelSignal(key.id, false);
              } else {
                updateWheel(key, st);
              }
            }
          }
        } else if (key.type === 'hold' && key.code === code) {
          const list = heldRef.current.get(code);
          if (list && list.length) {
            matched = true;
            const rest = [];
            for (const rec of list) {
              if (rec.keyId === key.id) fire({ action: 'up', x: rec.x, y: rec.y, slot: rec.slot, kind: 'hold', keyId: key.id });
              else rest.push(rec);
            }
            if (rest.length) heldRef.current.set(code, rest);
            else heldRef.current.delete(code);
          }
        }
      }
      if (matched) e.preventDefault();
    };

    const onBlur = () => releaseAll();
    const onVisibility = () => { if (document.hidden) releaseAll(); };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseAll();
    };
  }, [fire, pulseTap, releaseAll, startSwipe, updateWheel, wheelSignal]);

  return { releaseAll };
}
