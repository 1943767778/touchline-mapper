import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { clamp } from '../lib/data.js';

const W = 360;
const H = 800;
// 横屏逻辑画布（20:9）——与竖屏 9:20 对应，场景旋转铺满，HUD 按横屏重新布局
const LW = 800;
const LH = 360;
// 画布渲染倍率：背衬分辨率 = 逻辑尺寸 × RS。竖屏 360×800 ×3 = 1080×2400，
// 与设备声明分辨率一致；放大后文字依然清晰。
const RS = 3;
const FONT = 'Manrope, "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/* ------------------------------ 演示画面：黄昏开放世界 ------------------------------ */
/* 所有场景函数接受 (ctx, W, H, ...)，竖屏传 360×800、横屏传 800×360，
   使 HUD / 技能键真正按横屏布局，而不是把竖屏画面整体旋转。 */

function drawSky(ctx, t) {
  let g = ctx.createLinearGradient(0, 0, 0, 470);
  g.addColorStop(0, '#070d1e');
  g.addColorStop(0.32, '#15264a');
  g.addColorStop(0.52, '#583f70');
  g.addColorStop(0.68, '#d57c5e');
  g.addColorStop(0.82, '#f3ad6b');
  g.addColorStop(1, '#a65f58');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 480);

  // 星点
  for (let i = 0; i < 42; i += 1) {
    const x = (i * 97 + 31) % W;
    const y = (i * 53 + 17) % 250;
    const a = 0.18 + 0.32 * Math.abs(Math.sin(t * 0.7 + i));
    ctx.fillStyle = `rgba(255,244,224,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, i % 5 === 0 ? 1.2 : 0.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // 落日辉光
  const sx = 266;
  const sy = 338;
  const glow = ctx.createRadialGradient(sx, sy, 6, sx, sy, 200);
  glow.addColorStop(0, 'rgba(255,224,170,0.92)');
  glow.addColorStop(0.16, 'rgba(255,183,120,0.55)');
  glow.addColorStop(0.45, 'rgba(238,126,98,0.22)');
  glow.addColorStop(1, 'rgba(238,126,98,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 80, W, 450);
  ctx.beginPath();
  ctx.arc(sx, sy, 25, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,228,181,0.96)';
  ctx.fill();

  // 云层
  for (let i = 0; i < 5; i += 1) {
    const cx = ((t * (4 + i) + i * 97) % (W + 160)) - 80;
    const cy = 150 + (i % 3) * 42;
    const cw = 80 + (i % 3) * 36;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,188,144,0.12)' : 'rgba(160,160,210,0.10)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, cw, 9 + (i % 2) * 3, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + cw * 0.25, cy - 8, cw * 0.5, 7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMountains(ctx) {
  // 远山
  ctx.beginPath();
  ctx.moveTo(0, 430);
  for (let x = 0; x <= W; x += 6) {
    const y = 392 - Math.sin(x * 0.021 + 1.2) * 26 - Math.sin(x * 0.047 + 0.4) * 12;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, 440);
  ctx.lineTo(W, 480);
  ctx.lineTo(0, 480);
  ctx.closePath();
  const g1 = ctx.createLinearGradient(0, 350, 0, 470);
  g1.addColorStop(0, '#2a2f58');
  g1.addColorStop(1, '#3a3158');
  ctx.fillStyle = g1;
  ctx.fill();
  // 山脊高光
  ctx.beginPath();
  for (let x = 0; x <= W; x += 6) {
    const y = 392 - Math.sin(x * 0.021 + 1.2) * 26 - Math.sin(x * 0.047 + 0.4) * 12;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(255,190,140,0.30)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 近山
  ctx.beginPath();
  ctx.moveTo(0, 452);
  for (let x = 0; x <= W; x += 5) {
    const y = 435 - Math.sin(x * 0.028 + 3.1) * 18 - Math.sin(x * 0.07 + 1.7) * 7;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, 500);
  ctx.lineTo(0, 500);
  ctx.closePath();
  const g2 = ctx.createLinearGradient(0, 410, 0, 500);
  g2.addColorStop(0, '#1a2042');
  g2.addColorStop(1, '#131a34');
  ctx.fillStyle = g2;
  ctx.fill();

  // 湖面
  const lake = ctx.createLinearGradient(0, 452, 0, 520);
  lake.addColorStop(0, 'rgba(244,161,110,0.55)');
  lake.addColorStop(0.35, 'rgba(120,110,146,0.55)');
  lake.addColorStop(1, '#12243c');
  ctx.fillStyle = lake;
  ctx.fillRect(0, 452, W, 70);
  for (let i = 0; i < 12; i += 1) {
    const y = 460 + i * 4.5;
    const w = 30 + (i % 4) * 16;
    const x = 266 - w / 2 + Math.sin(i * 1.7) * 14;
    ctx.fillStyle = `rgba(255,214,160,${0.24 - i * 0.015})`;
    rr(ctx, x, y, w, 1.4, 1);
    ctx.fill();
  }
}

function drawGround(ctx, t) {
  ctx.beginPath();
  ctx.moveTo(0, 500);
  ctx.bezierCurveTo(80, 478, 150, 505, 236, 492);
  ctx.bezierCurveTo(292, 484, 330, 498, W, 486);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, 486, 0, H);
  g.addColorStop(0, '#143436');
  g.addColorStop(0.44, '#0c2427');
  g.addColorStop(1, '#061114');
  ctx.fillStyle = g;
  ctx.fill();

  // 小径
  ctx.beginPath();
  ctx.moveTo(118, 520);
  ctx.bezierCurveTo(190, 590, 70, 660, 160, 800);
  ctx.lineTo(246, 800);
  ctx.bezierCurveTo(170, 668, 262, 588, 176, 512);
  ctx.closePath();
  const path = ctx.createLinearGradient(0, 512, 0, 800);
  path.addColorStop(0, 'rgba(212,168,120,0.20)');
  path.addColorStop(1, 'rgba(212,168,120,0.02)');
  ctx.fillStyle = path;
  ctx.fill();

  // 草叶
  for (let i = 0; i < 90; i += 1) {
    const x = ((i * 173 + 29) % (W + 20)) - 10;
    const base = 510 + ((i * 61) % 250);
    const h = 5 + (i % 4) * 3;
    const sway = Math.sin(t * 1.2 + i * 0.7) * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.quadraticCurveTo(x + sway, base - h * 0.6, x + sway * 1.6, base - h);
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(150,196,140,0.22)' : 'rgba(90,150,130,0.18)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
}

function drawFireflies(ctx, t) {
  for (let i = 0; i < 14; i += 1) {
    const bx = (i * 83 + 17) % W;
    const by = 400 + ((i * 47) % 260);
    const x = bx + Math.sin(t * 0.8 + i * 1.3) * 12;
    const y = by + Math.cos(t * 0.6 + i * 0.9) * 8;
    const a = 0.25 + 0.55 * Math.abs(Math.sin(t * 1.6 + i));
    const g = ctx.createRadialGradient(x, y, 0, x, y, 7);
    g.addColorStop(0, `rgba(94,224,196,${a})`);
    g.addColorStop(1, 'rgba(94,224,196,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPlayer(ctx, player, t) {
  const px = player.x * W;
  const py = player.y * H + Math.sin(t * 2.1) * 1.8;
  ctx.save();
  ctx.translate(px, py);

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 58);
  glow.addColorStop(0, 'rgba(94,224,196,0.26)');
  glow.addColorStop(0.5, 'rgba(94,224,196,0.08)');
  glow.addColorStop(1, 'rgba(94,224,196,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 58, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(0,0,0,0.36)';
  ctx.beginPath();
  ctx.ellipse(0, 23, 19, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 披风
  const cape = ctx.createLinearGradient(-18, -6, 16, 22);
  cape.addColorStop(0, '#d8e6ef');
  cape.addColorStop(1, '#7d93a8');
  ctx.beginPath();
  ctx.moveTo(-15, 18);
  ctx.quadraticCurveTo(-4, -8, 0, -7);
  ctx.quadraticCurveTo(8, -3, 17, 17 + Math.sin(t * 3) * 1.5);
  ctx.quadraticCurveTo(8, 21, 0, 19);
  ctx.quadraticCurveTo(-8, 22, -15, 18);
  ctx.closePath();
  ctx.fillStyle = cape;
  ctx.fill();

  // 披风内衬与飘带
  ctx.beginPath();
  ctx.moveTo(-8, 16);
  ctx.quadraticCurveTo(0, 4, 6, -2);
  ctx.strokeStyle = '#5edcc4';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 头部
  ctx.beginPath();
  ctx.arc(0, -14, 7.6, 0, Math.PI * 2);
  ctx.fillStyle = '#f4d3b4';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -16, 7.8, Math.PI * 1.04, Math.PI * 1.96);
  ctx.strokeStyle = '#22314d';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.stroke();

  // 武器 / 光刃
  ctx.save();
  ctx.rotate(-0.42);
  ctx.beginPath();
  ctx.moveTo(8, 2);
  ctx.lineTo(29, -18);
  ctx.strokeStyle = 'rgba(94,224,196,0.95)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.strokeStyle = 'rgba(94,224,196,0.28)';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.restore();

  // 伴随光球
  const ox = 24 + Math.sin(t * 1.4) * 3;
  const oy = -26 + Math.cos(t * 1.8) * 4;
  const og = ctx.createRadialGradient(ox, oy, 0, ox, oy, 10);
  og.addColorStop(0, 'rgba(94,224,196,0.95)');
  og.addColorStop(1, 'rgba(94,224,196,0)');
  ctx.fillStyle = og;
  ctx.beginPath();
  ctx.arc(ox, oy, 10, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawActionButton(ctx, cw, ch, nx, ny, rNorm, label, opts = {}) {
  const cx = nx * cw;
  const cy = ny * ch;
  const r = rNorm * Math.min(cw, ch);
  ctx.save();
  if (opts.primary) {
    const glow = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.8);
    glow.addColorStop(0, 'rgba(94,224,196,0.32)');
    glow.addColorStop(1, 'rgba(94,224,196,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  if (opts.primary) {
    g.addColorStop(0, 'rgba(224,255,140,0.96)');
    g.addColorStop(1, 'rgba(160,214,64,0.94)');
  } else {
    g.addColorStop(0, 'rgba(26,40,56,0.72)');
    g.addColorStop(1, 'rgba(10,18,28,0.78)');
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = opts.primary ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.32)';
  ctx.stroke();
  if (!opts.primary) {
    ctx.beginPath();
    ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = opts.primary ? '#10200a' : 'rgba(255,255,255,0.92)';
  ctx.font = `700 ${opts.primary ? 15 : 10.5}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + 0.5);
  ctx.restore();
}

function drawJoystick(ctx, cw, ch, joy, wheel, t) {
  const cx = joy.x * cw;
  const cy = joy.y * ch;
  const r = joy.radius * Math.min(cw, ch);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,16,24,0.34)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.30)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // 方向刻度
  for (let i = 0; i < 4; i += 1) {
    const a = (Math.PI / 2) * i;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7));
    ctx.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  const kx = cx + (wheel.active ? wheel.dx : 0) * r * 0.56;
  const ky = cy + (wheel.active ? wheel.dy : 0) * r * 0.56;
  const pulse = wheel.active ? 1 : 0.94 + Math.sin(t * 2.4) * 0.04;
  const kg = ctx.createRadialGradient(kx - 3, ky - 4, 1, kx, ky, r * 0.4);
  kg.addColorStop(0, wheel.active ? '#e6ffa4' : 'rgba(255,255,255,0.92)');
  kg.addColorStop(1, wheel.active ? '#b2e04c' : 'rgba(190,204,218,0.82)');
  ctx.beginPath();
  ctx.arc(kx, ky, r * 0.38 * pulse, 0, Math.PI * 2);
  ctx.fillStyle = kg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.stroke();
  ctx.restore();
}

function drawHud(ctx, t, deviceName) {
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  ctx.save();
  // 顶部状态栏
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `700 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(hhmm, 22, 24);
  // 信号与电池
  for (let i = 0; i < 4; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${0.4 + i * 0.18})`;
    rr(ctx, 298 + i * 4, 27 - (3 + i * 1.6), 2.4, 3 + i * 1.6, 1);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1;
  rr(ctx, 322, 20, 20, 9.5, 2.6);
  ctx.stroke();
  rr(ctx, 324, 22, 13, 5.5, 1.4);
  ctx.fillStyle = 'rgba(94,224,196,0.95)';
  ctx.fill();
  rr(ctx, 343, 23, 1.8, 3.6, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fill();

  // 小地图
  const mx = 62;
  const my = 104;
  const mr = 40;
  ctx.save();
  ctx.beginPath();
  ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(7,15,24,0.62)';
  ctx.fill();
  ctx.clip();
  // 地形斑块
  ctx.fillStyle = 'rgba(90,140,120,0.22)';
  ctx.beginPath();
  ctx.ellipse(mx - 10, my + 8, 28, 17, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(60,96,140,0.28)';
  ctx.beginPath();
  ctx.ellipse(mx + 16, my - 14, 20, 12, -0.3, 0, Math.PI * 2);
  ctx.fill();
  // 雷达扫描
  const ang = (t * 0.8) % (Math.PI * 2);
  const sweep = ctx.createConicGradient ? ctx.createConicGradient(ang - 0.9, mx, my) : null;
  if (sweep) {
    sweep.addColorStop(0, 'rgba(94,224,196,0)');
    sweep.addColorStop(0.12, 'rgba(94,224,196,0.26)');
    sweep.addColorStop(0.15, 'rgba(94,224,196,0)');
    sweep.addColorStop(1, 'rgba(94,224,196,0)');
    ctx.fillStyle = sweep;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i += 1) {
    ctx.beginPath();
    ctx.arc(mx, my, (mr / 3) * i, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(mx - mr, my);
  ctx.lineTo(mx + mr, my);
  ctx.moveTo(mx, my - mr);
  ctx.lineTo(mx, my + mr);
  ctx.stroke();
  // 点位
  [[-18, -12, '#ffb45e'], [14, 16, '#ff7b76'], [22, -6, '#8fc7ff'], [-8, 20, '#ffb45e']].forEach(([dx, dy, c], i) => {
    const pulse = 1 + Math.sin(t * 2 + i) * 0.18;
    ctx.beginPath();
    ctx.arc(mx + dx, my + dy, 2.4 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  });
  // 玩家箭头
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(-0.3 + Math.sin(t * 0.7) * 0.12);
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(4.6, 5);
  ctx.lineTo(0, 3);
  ctx.lineTo(-4.6, 5);
  ctx.closePath();
  ctx.fillStyle = '#5edcc4';
  ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 罗盘
  ctx.fillStyle = 'rgba(8,16,26,0.38)';
  rr(ctx, 136, 42, 88, 16, 8);
  ctx.fill();
  ctx.font = `700 8px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#5edcc4';
  ctx.fillText('N', 180, 50.5);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillText('NW', 156, 50.5);
  ctx.fillText('NE', 204, 50.5);

  // 任务卡
  ctx.fillStyle = 'rgba(8,16,26,0.42)';
  rr(ctx, 262, 76, 84, 55, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#5edcc4';
  ctx.font = `700 7px ${FONT}`;
  ctx.fillText('当前任务', 272, 89);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `600 9.5px ${FONT}`;
  ctx.fillText('暮色遗迹 · 探索', 272, 102);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  rr(ctx, 272, 114, 64, 3.5, 2);
  ctx.fill();
  ctx.fillStyle = '#5edcc4';
  rr(ctx, 272, 114, 40, 3.5, 2);
  ctx.fill();

  // 场景提示
  ctx.fillStyle = 'rgba(255,255,255,0.38)';
  ctx.font = `600 8px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(deviceName ? `${deviceName}` : 'Aurora Valley · 20:24', 20, 170);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillText('LEVEL 24  ·  HP 1860 / 1860', 20, 183);
  rr(ctx, 20, 189, 92, 3, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill();
  rr(ctx, 20, 189, 92, 3, 2);
  ctx.fillStyle = 'rgba(94,224,196,0.85)';
  ctx.fill();
}

/** 横屏 HUD：按 800×360 逻辑坐标正向布局（状态栏/信号/小地图/任务卡），文字不旋转。 */
/** 横屏专用游戏场景：真正的 800×360 横向布局（地平线在上、地面在下），不旋转竖屏场景。 */
function drawLandscapeScene(ctx, t, player) {
  // 天空
  let g = ctx.createLinearGradient(0, 0, 0, 230);
  g.addColorStop(0, '#070d1e');
  g.addColorStop(0.35, '#15264a');
  g.addColorStop(0.6, '#583f70');
  g.addColorStop(0.82, '#d57c5e');
  g.addColorStop(1, '#f3ad6b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, LW, 232);

  // 星点
  for (let i = 0; i < 46; i += 1) {
    const x = (i * 137 + 29) % LW;
    const y = (i * 61 + 13) % 110;
    const a = 0.18 + 0.32 * Math.abs(Math.sin(t * 0.7 + i));
    ctx.fillStyle = `rgba(255,244,224,${a})`;
    ctx.beginPath(); ctx.arc(x, y, i % 5 === 0 ? 1.2 : 0.7, 0, Math.PI * 2); ctx.fill();
  }
  // 落日（右侧）
  const sx = 585, sy = 158;
  const glow = ctx.createRadialGradient(sx, sy, 6, sx, sy, 150);
  glow.addColorStop(0, 'rgba(255,224,170,0.92)');
  glow.addColorStop(0.16, 'rgba(255,183,120,0.55)');
  glow.addColorStop(0.45, 'rgba(238,126,98,0.22)');
  glow.addColorStop(1, 'rgba(238,126,98,0)');
  ctx.fillStyle = glow; ctx.fillRect(300, 30, LW - 300, 200);
  ctx.beginPath(); ctx.arc(sx, sy, 21, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,228,181,0.96)'; ctx.fill();
  // 云层
  for (let i = 0; i < 6; i += 1) {
    const cx = ((t * (5 + i) + i * 151) % (LW + 200)) - 100;
    const cy = 92 + (i % 3) * 30;
    const cw = 90 + (i % 3) * 40;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,188,144,0.12)' : 'rgba(160,160,210,0.10)';
    ctx.beginPath(); ctx.ellipse(cx, cy, cw, 8, 0, 0, Math.PI * 2); ctx.fill();
  }
  // 远山
  ctx.beginPath(); ctx.moveTo(0, 205);
  for (let x = 0; x <= LW; x += 6) {
    const y = 178 - Math.sin(x * 0.011 + 1.2) * 20 - Math.sin(x * 0.026 + 0.4) * 9;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(LW, 232); ctx.lineTo(0, 232); ctx.closePath();
  const mg = ctx.createLinearGradient(0, 160, 0, 232);
  mg.addColorStop(0, '#2a2f58'); mg.addColorStop(1, '#3a3158');
  ctx.fillStyle = mg; ctx.fill();
  // 近山与湖
  ctx.beginPath(); ctx.moveTo(0, 218);
  for (let x = 0; x <= LW; x += 5) {
    const y = 208 - Math.sin(x * 0.015 + 3.1) * 13 - Math.sin(x * 0.04 + 1.7) * 5;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(LW, 250); ctx.lineTo(0, 250); ctx.closePath();
  const ng = ctx.createLinearGradient(0, 200, 0, 250);
  ng.addColorStop(0, '#1a2042'); ng.addColorStop(1, '#131a34');
  ctx.fillStyle = ng; ctx.fill();
  const lake = ctx.createLinearGradient(0, 224, 0, 262);
  lake.addColorStop(0, 'rgba(244,161,110,0.5)'); lake.addColorStop(1, '#12243c');
  ctx.fillStyle = lake; ctx.fillRect(0, 224, LW, 38);
  // 地面
  ctx.beginPath(); ctx.moveTo(0, 252);
  ctx.bezierCurveTo(180, 240, 420, 256, LW, 246);
  ctx.lineTo(LW, LH); ctx.lineTo(0, LH); ctx.closePath();
  const gg = ctx.createLinearGradient(0, 248, 0, LH);
  gg.addColorStop(0, '#143436'); gg.addColorStop(0.5, '#0c2427'); gg.addColorStop(1, '#061114');
  ctx.fillStyle = gg; ctx.fill();
  // 草叶
  for (let i = 0; i < 70; i += 1) {
    const x = ((i * 173 + 29) % (LW + 20)) - 10;
    const base = 262 + ((i * 47) % 92);
    const h = 4 + (i % 4) * 3;
    const sway = Math.sin(t * 1.2 + i * 0.7) * 1.4;
    ctx.beginPath(); ctx.moveTo(x, base);
    ctx.quadraticCurveTo(x + sway, base - h * 0.6, x + sway * 1.6, base - h);
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(150,196,140,0.22)' : 'rgba(90,150,130,0.18)';
    ctx.lineWidth = 1; ctx.stroke();
  }
  // 萤火虫
  for (let i = 0; i < 12; i += 1) {
    const bx = (i * 97 + 17) % LW;
    const by = 200 + ((i * 53) % 130);
    const x = bx + Math.sin(t * 0.8 + i * 1.3) * 10;
    const y = by + Math.cos(t * 0.6 + i * 0.9) * 7;
    const a = 0.25 + 0.55 * Math.abs(Math.sin(t * 1.6 + i));
    const fg = ctx.createRadialGradient(x, y, 0, x, y, 6);
    fg.addColorStop(0, `rgba(94,224,196,${a})`); fg.addColorStop(1, 'rgba(94,224,196,0)');
    ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
  }
  // 角色（横屏版，缩小）
  const px = player.x * LW;
  const py = player.y * LH + Math.sin(t * 2.1) * 1.4;
  ctx.save(); ctx.translate(px, py);
  const pg = ctx.createRadialGradient(0, 0, 2, 0, 0, 42);
  pg.addColorStop(0, 'rgba(94,224,196,0.26)'); pg.addColorStop(1, 'rgba(94,224,196,0)');
  ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(0, 0, 42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.36)'; ctx.beginPath(); ctx.ellipse(0, 17, 14, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-11, 13); ctx.quadraticCurveTo(-3, -6, 0, -5);
  ctx.quadraticCurveTo(6, -2, 13, 13 + Math.sin(t * 3)); ctx.quadraticCurveTo(6, 16, 0, 14);
  ctx.quadraticCurveTo(-6, 17, -11, 13); ctx.closePath();
  const cape = ctx.createLinearGradient(-13, -4, 12, 14);
  cape.addColorStop(0, '#d8e6ef'); cape.addColorStop(1, '#7d93a8');
  ctx.fillStyle = cape; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -10, 5.6, 0, Math.PI * 2);
  ctx.fillStyle = '#f4d3b4'; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -12, 5.8, Math.PI * 1.04, Math.PI * 1.96);
  ctx.strokeStyle = '#22314d'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.stroke();
  ctx.save(); ctx.rotate(-0.42); ctx.beginPath(); ctx.moveTo(6, 2); ctx.lineTo(22, -13);
  ctx.strokeStyle = 'rgba(94,224,196,0.95)'; ctx.lineWidth = 1.8; ctx.stroke(); ctx.restore();
  ctx.restore();
}

function drawHudLandscape(ctx, t, deviceName) {
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  ctx.save();
  // 顶部状态栏（横屏沿上边缘铺开）
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `700 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(hhmm, 26, 20);
  for (let i = 0; i < 4; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${0.4 + i * 0.18})`;
    rr(ctx, 748 + i * 4, 23 - (3 + i * 1.6), 2.4, 3 + i * 1.6, 1);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1;
  rr(ctx, 772, 16, 20, 9.5, 2.6);
  ctx.stroke();
  rr(ctx, 774, 18, 13, 5.5, 1.4);
  ctx.fillStyle = 'rgba(94,224,196,0.95)';
  ctx.fill();

  // 小地图（左上，横屏缩小一点）
  const mx = 62, my = 78, mr = 38;
  ctx.save();
  ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(7,15,24,0.62)'; ctx.fill(); ctx.clip();
  ctx.fillStyle = 'rgba(90,140,120,0.22)';
  ctx.beginPath(); ctx.ellipse(mx - 10, my + 8, 26, 15, 0.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(60,96,140,0.28)';
  ctx.beginPath(); ctx.ellipse(mx + 16, my - 12, 18, 11, -0.3, 0, Math.PI * 2); ctx.fill();
  const ang = (t * 0.8) % (Math.PI * 2);
  const sweep = ctx.createConicGradient ? ctx.createConicGradient(ang - 0.9, mx, my) : null;
  if (sweep) {
    sweep.addColorStop(0, 'rgba(94,224,196,0)');
    sweep.addColorStop(0.12, 'rgba(94,224,196,0.26)');
    sweep.addColorStop(0.15, 'rgba(94,224,196,0)');
    sweep.addColorStop(1, 'rgba(94,224,196,0)');
    ctx.fillStyle = sweep; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i += 1) { ctx.beginPath(); ctx.arc(mx, my, (mr / 3) * i, 0, Math.PI * 2); ctx.stroke(); }
  ctx.save(); ctx.translate(mx, my); ctx.rotate(-0.3 + Math.sin(t * 0.7) * 0.12);
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4.6, 5); ctx.lineTo(0, 3); ctx.lineTo(-4.6, 5);
  ctx.closePath(); ctx.fillStyle = '#5edcc4'; ctx.fill(); ctx.restore();
  ctx.restore();
  ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.32)'; ctx.lineWidth = 1.4; ctx.stroke();

  // 罗盘（顶部中央）
  ctx.fillStyle = 'rgba(8,16,26,0.38)'; rr(ctx, 356, 14, 88, 16, 8); ctx.fill();
  ctx.font = `700 8px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#5edcc4'; ctx.fillText('N', 400, 22.5);
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillText('NW', 376, 22.5); ctx.fillText('NE', 424, 22.5);

  // 任务卡（右上）
  ctx.fillStyle = 'rgba(8,16,26,0.42)'; rr(ctx, 660, 44, 124, 52, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.textAlign = 'left'; ctx.fillStyle = '#5edcc4'; ctx.font = `700 7px ${FONT}`; ctx.fillText('当前任务', 670, 57);
  ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = `600 9.5px ${FONT}`; ctx.fillText('暮色遗迹 · 探索', 670, 70);
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; rr(ctx, 670, 80, 104, 3.5, 2); ctx.fill();
  ctx.fillStyle = '#5edcc4'; rr(ctx, 670, 80, 68, 3.5, 2); ctx.fill();

  // 场景提示（左下）
  ctx.fillStyle = 'rgba(255,255,255,0.38)'; ctx.font = `600 8px ${FONT}`; ctx.textAlign = 'left';
  ctx.fillText(deviceName ? `${deviceName} · 横屏` : 'Aurora Valley · 20:24', 22, 330);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillText('LEVEL 24  ·  HP 1860 / 1860', 22, 342);
  ctx.restore();
}

function SyntheticCanvas({ device, joystick, onStats, landscape = false }) {
  const canvasRef = useRef(null);
  const joyRef = useRef(joystick || { x: 0.22, y: 0.79, radius: 0.105 });
  joyRef.current = joystick || { x: 0.22, y: 0.79, radius: 0.105 };
  const labelRef = useRef(device?.model || '');
  labelRef.current = device?.model || '';

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    // 逻辑画布：竖屏 360×800、横屏 800×360；背衬 ×RS 保证放大后文字清晰
    const CW = landscape ? LW : W;
    const CH = landscape ? LH : H;
    canvas.width = CW * RS;
    canvas.height = CH * RS;
    let raf = 0;
    let last = performance.now();
    let t = 0;
    const player = { x: 0.5, y: 0.555 };
    const wheel = { active: false, dx: 0, dy: 0 };
    let frames = 0;
    let fpsAt = last;

    const onWheel = (e) => {
      const d = e.detail || {};
      if (d.active) {
        wheel.active = true;
        wheel.dx = Number(d.dx) || 0;
        wheel.dy = Number(d.dy) || 0;
      } else {
        wheel.active = false;
        wheel.dx = 0;
        wheel.dy = 0;
      }
    };
    window.addEventListener('tl-demo-wheel', onWheel);

    const draw = (now) => {
      const rawDt = now - last;
      const dt = Number.isFinite(rawDt) ? Math.min(40, Math.max(0, rawDt)) : 16;
      last = now;
      t += dt / 1000;
      if (wheel.active) {
        player.x = clamp(player.x + wheel.dx * 0.00062 * dt, 0.18, 0.82);
        player.y = clamp(player.y + wheel.dy * 0.00048 * dt, 0.38, 0.69);
      }
      ctx.setTransform(RS, 0, 0, RS, 0, 0);
      ctx.clearRect(0, 0, CW, CH);

      if (landscape) {
        /* ---- 横屏：绘制专门的 800×360 横向场景（地平线在上、地面在下），不旋转竖屏画面 ---- */
        drawLandscapeScene(ctx, t, player);
        // 横屏 HUD 与控件：按 800×360 正向布局，文字不旋转
        drawHudLandscape(ctx, t, labelRef.current);
        drawJoystick(ctx, LW, LH, { x: 0.14, y: 0.66, radius: 0.13 }, wheel, t);
        drawActionButton(ctx, LW, LH, 0.93, 0.58, 0.055, '开火', { primary: true });
        drawActionButton(ctx, LW, LH, 0.965, 0.36, 0.046, '瞄准');
        drawActionButton(ctx, LW, LH, 0.83, 0.82, 0.046, '跳跃');
        drawActionButton(ctx, LW, LH, 0.73, 0.88, 0.042, '换弹');
        drawActionButton(ctx, LW, LH, 0.09, 0.14, 0.038, '地图');
        // 暗角（横屏）
        const vgL = ctx.createRadialGradient(LW / 2, LH / 2, 120, LW / 2, LH / 2, 460);
        vgL.addColorStop(0, 'rgba(0,0,0,0)');
        vgL.addColorStop(1, 'rgba(0,0,0,0.30)');
        ctx.fillStyle = vgL;
        ctx.fillRect(0, 0, LW, LH);
      } else {
        /* ---- 竖屏：原有 360×800 布局 ---- */
        drawSky(ctx, t);
        drawMountains(ctx);
        drawGround(ctx, t);
        drawFireflies(ctx, t);
        drawPlayer(ctx, player, t);
        drawHud(ctx, t, labelRef.current);
        drawJoystick(ctx, W, H, joyRef.current, wheel, t);
        drawActionButton(ctx, W, H, 0.83, 0.85, 0.075, '攻', { primary: true });
        drawActionButton(ctx, W, H, 0.68, 0.868, 0.053, '跳跃');
        drawActionButton(ctx, W, H, 0.872, 0.704, 0.052, '交互');
        drawActionButton(ctx, W, H, 0.70, 0.70, 0.048, '战技');
        drawActionButton(ctx, W, H, 0.906, 0.135, 0.046, '背包');
        const vg = ctx.createRadialGradient(W / 2, H / 2, 180, W / 2, H / 2, 520);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.34)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, H);
        rr(ctx, 132, 787, 96, 4, 2);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fill();
      }

      frames += 1;
      if (now - fpsAt >= 1000) {
        if (onStats) onStats({ fps: frames, width: CW, height: CH });
        frames = 0;
        fpsAt = now;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('tl-demo-wheel', onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landscape]);

  return <canvas ref={canvasRef} className="screen-canvas" />;
}

/* ------------------------------ 触摸可视化层 ------------------------------ */

function TouchOverlay({ landscape = false }) {
  const ref = useRef(null);
  const landRef = useRef(landscape);
  landRef.current = landscape;
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const dots = new Map();
    // 逻辑竖屏坐标 → 显示坐标：横屏时画面旋转 90°，显示位 = (1-y, x)
    const toDisplay = (x, y) => (landRef.current ? { x: 1 - y, y: x } : { x, y });
    const spawnRipple = (lx, ly, strong) => {
      const p = toDisplay(lx, ly);
      const el = document.createElement('span');
      el.className = `touch-ripple${strong ? ' strong' : ''}`;
      el.style.left = `${p.x * 100}%`;
      el.style.top = `${p.y * 100}%`;
      root.appendChild(el);
      setTimeout(() => el.remove(), 560);
    };
    const onTouch = (e) => {
      const d = e.detail || {};
      const key = String(d.slot ?? 0);
      let dot = dots.get(key);
      if (d.action === 'down') {
        if (dot) dot.remove();
        dot = document.createElement('span');
        dot.className = 'touch-dot';
        root.appendChild(dot);
        dots.set(key, dot);
        spawnRipple(d.x, d.y, true);
      } else if (d.action === 'up') {
        if (dot) {
          dot.remove();
          dots.delete(key);
        }
        spawnRipple(d.x, d.y, false);
        return;
      }
      if (!dot) {
        dot = document.createElement('span');
        dot.className = 'touch-dot';
        root.appendChild(dot);
        dots.set(key, dot);
      }
      const p = toDisplay(clamp(d.x, 0, 1), clamp(d.y, 0, 1));
      dot.style.left = `${p.x * 100}%`;
      dot.style.top = `${p.y * 100}%`;
    };
    window.addEventListener('tl-touch-visual', onTouch);
    return () => {
      window.removeEventListener('tl-touch-visual', onTouch);
      root.innerHTML = '';
    };
  }, []);
  return <div ref={ref} className="touch-overlay" aria-hidden="true" />;
}

/* ------------------------------ scrcpy H.264 视频 ------------------------------ */

function concatBytes(a, b) {
  if (!a || !a.length) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function codecFromAnnexB(bytes) {
  for (let i = 0; i + 4 < bytes.length; i += 1) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      const j = i + 3;
      if ((bytes[j] & 0x1f) === 7 && j + 3 < bytes.length) {
        const hex = (n) => n.toString(16).padStart(2, '0');
        return `avc1.${hex(bytes[j + 1])}${hex(bytes[j + 2])}${hex(bytes[j + 3])}`;
      }
    }
  }
  return 'avc1.42E01E';
}

function ScrcpyCanvas({ device, onStats, onNeedFallback }) {
  const canvasRef = useRef(null);
  const [state, setState] = useState({ status: 'connecting', message: '正在接入视频流…' });
  const statsRef = useRef(onStats);
  statsRef.current = onStats;
  const fallbackRef = useRef(onNeedFallback);
  fallbackRef.current = onNeedFallback;

  useEffect(() => {
    const wsUrl = device.wsUrl;
    const canvas = canvasRef.current;
    if (!wsUrl) {
      setState({ status: 'error', message: '没有可用的视频流地址' });
      return undefined;
    }
    if (typeof window.VideoDecoder === 'undefined') {
      setState({ status: 'error', message: '当前内核不支持 WebCodecs，请切换为截图镜像' });
      return undefined;
    }
    let closed = false;
    let ws;
    let decoder;
    let configured = false;
    let config = null;
    let timestamp = 0;
    let frames = 0;
    let fpsAt = performance.now();
    const ctx = canvas.getContext('2d');

    const configure = (bytes) => {
      const codec = codecFromAnnexB(bytes);
      const base = { codec, avc: { format: 'annexb' }, optimizeForLatency: true };
      try {
        decoder.configure({ ...base, hardwareAcceleration: 'prefer-hardware' });
      } catch {
        decoder.configure(base);
      }
      configured = true;
    };

    try {
      decoder = new VideoDecoder({
        output: (frame) => {
          if (closed) { frame.close(); return; }
          if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
            canvas.width = frame.displayWidth;
            canvas.height = frame.displayHeight;
          }
          ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
          frame.close();
          frames += 1;
          const now = performance.now();
          if (now - fpsAt >= 1000) {
            if (statsRef.current) statsRef.current({ fps: frames, width: canvas.width, height: canvas.height });
            frames = 0;
            fpsAt = now;
          }
          setState((prev) => (prev.status === 'live' ? prev : { status: 'live', message: '' }));
        },
        error: (e) => {
          if (closed) return;
          setState({ status: 'error', message: `解码失败：${e.message || e}` });
        },
      });
    } catch (e) {
      setState({ status: 'error', message: `初始化解码器失败：${e.message || e}` });
      return undefined;
    }

    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      setState({ status: 'error', message: `连接视频流失败：${e.message || e}` });
      return undefined;
    }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (!closed) setState({ status: 'connecting', message: '视频流已连接，等待首帧…' });
    };
    ws.onmessage = (ev) => {
      if (closed) return;
      try {
        if (typeof ev.data === 'string') {
          const meta = JSON.parse(ev.data);
          if (meta.type === 'meta' && meta.width && meta.height) {
            if (!canvas.width) { canvas.width = meta.width; canvas.height = meta.height; }
            if (statsRef.current) statsRef.current({ fps: 0, width: meta.width, height: meta.height });
          }
          return;
        }
        const buf = new Uint8Array(ev.data);
        if (buf.length < 2) return;
        const flags = buf[0];
        const payload = buf.subarray(1);
        if (flags & 1) {
          config = payload.slice();
          if (config.length > 4) configure(config);
          return;
        }
        if (flags & 2) {
          const data = config ? concatBytes(config, payload) : payload;
          if (!configured) configure(data);
          decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: (timestamp += 16666), data }));
        } else {
          if (!configured) configure(config || payload);
          decoder.decode(new EncodedVideoChunk({ type: 'delta', timestamp: (timestamp += 16666), data: payload }));
        }
      } catch (e) {
        setState({ status: 'error', message: `视频流处理失败：${e.message || e}` });
      }
    };
    ws.onerror = () => {
      if (!closed) setState({ status: 'error', message: '本地视频流连接失败' });
    };
    ws.onclose = () => {
      if (!closed) setState((prev) => (prev.status === 'error' ? prev : { status: 'error', message: '视频流已断开' }));
    };

    return () => {
      closed = true;
      try { ws.close(); } catch {}
      try { if (decoder && decoder.state !== 'closed') decoder.close(); } catch {}
    };
  }, [device.wsUrl]);

  return (
    <>
      <canvas ref={canvasRef} className="screen-canvas video-canvas" />
      {state.status !== 'live' && (
        <div className={`video-state ${state.status === 'error' ? 'is-error' : ''}`}>
          {state.status === 'error' ? (
            <>
              <span className="video-state-icon"><WifiOff size={20} /></span>
              <strong>视频流不可用</strong>
              <span>{state.message}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => fallbackRef.current && fallbackRef.current()}>
                <RefreshCw size={14} /> 切换为截图镜像
              </button>
            </>
          ) : (
            <>
              <span className="spinner" />
              <span>{state.message}</span>
            </>
          )}
        </div>
      )}
    </>
  );
}

/* ------------------------------ screencap 截图镜像 ------------------------------ */

function ScreencapCanvas({ device, bridge, onStats }) {
  const canvasRef = useRef(null);
  const [capturing, setCapturing] = useState(true);
  const statsRef = useRef(onStats);
  statsRef.current = onStats;
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bridge) return undefined;
    let stopped = false;
    let timer = null;
    let frames = 0;
    let fpsAt = performance.now();
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let fails = 0;

    const tick = async () => {
      if (stopped) return;
      try {
        const res = await bridge.grabFrame();
        if (stopped) return;
        if (res && res.ok) {
          fails = 0;
          setError('');
          const img = new Image();
          img.onload = () => {
            if (stopped) return;
            if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              if (statsRef.current) statsRef.current({ fps: 0, width: img.naturalWidth, height: img.naturalHeight });
            }
            ctx.drawImage(img, 0, 0);
            frames += 1;
            const now = performance.now();
            if (now - fpsAt >= 1000) {
              if (statsRef.current) statsRef.current({ fps: frames, width: canvas.width, height: canvas.height });
              frames = 0;
              fpsAt = now;
            }
            setCapturing(false);
          };
          img.src = res.dataUrl;
        } else {
          fails += 1;
          setError((res && res.error) || '截图失败');
        }
      } catch (e) {
        fails += 1;
        setError(e.message || '截图失败');
      }
      if (!stopped) timer = setTimeout(tick, fails > 2 ? 1200 : 300);
    };
    tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [bridge, device.serial]);

  return (
    <>
      <canvas ref={canvasRef} className="screen-canvas video-canvas" />
      {capturing && (
        <div className="video-state">
          <span className="spinner" />
          <span>正在获取截图镜像…</span>
        </div>
      )}
      {error && !capturing && (
        <div className="video-badge warn"><AlertCircle size={12} /> 截图重试中：{error}</div>
      )}
      <div className="video-badge">截图镜像 · 约 3 fps</div>
    </>
  );
}

/* ------------------------------ 屏幕外壳与交互 ------------------------------ */

export function PhoneFrame({ children, className = '', showIsland = true, glow = true, onClickCapture, landscape = false }) {
  return (
    <div className={`phone-frame ${glow ? 'has-glow' : ''} ${landscape ? 'is-landscape' : ''} ${className}`} onClickCapture={onClickCapture}>
      <div className="phone-frame-inner">
        {showIsland && <div className="phone-island" />}
        <div className="phone-viewport">{children}</div>
      </div>
      <span className="phone-btn phone-btn-a" />
      <span className="phone-btn phone-btn-b" />
      <span className="phone-btn phone-btn-c" />
    </div>
  );
}

/**
 * PhoneCanvas — 一块 9:20 的手机画面，自带演示画面 / 真实视频 / 触摸可视化 / 交互点击。
 */
export function PhoneCanvas({
  device,
  interactive = false,
  emitTouch,
  emitKey,
  joystick,
  bridge,
  onStats,
  onNeedFallback,
  landscape = false,
}) {
  const surfaceRef = useRef(null);
  const pointerRef = useRef(null);
  const lastMoveRef = useRef(0);
  const wheelBusyRef = useRef(false);
  const [fallbackTick, setFallbackTick] = useState(0);

  const emitRef = useRef(emitTouch);
  const keyRef = useRef(emitKey);
  const deviceRef = useRef(device);
  emitRef.current = emitTouch;
  keyRef.current = emitKey;
  deviceRef.current = device;

  const norm = (e) => {
    const rect = surfaceRef.current.getBoundingClientRect();
    let nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    let ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    // 横屏：画面内容层被 CSS 旋转 90°（顺时针），点击坐标需逆变换回逻辑竖屏坐标。
    // 容器 AABB 宽高比 20:9，旋转后原始逻辑 x = ny，y = 1 - nx。
    if (landscape) {
      const lx = ny;
      const ly = 1 - nx;
      return { x: clamp(lx, 0, 1), y: clamp(ly, 0, 1) };
    }
    return { x: nx, y: ny };
  };

  const onPointerDown = (e) => {
    if (!interactive || e.button !== 0 || !emitRef.current) return;
    e.preventDefault();
    try { surfaceRef.current.setPointerCapture(e.pointerId); } catch {}
    pointerRef.current = { id: e.pointerId };
    const p = norm(e);
    emitRef.current({ action: 'down', x: p.x, y: p.y, slot: 0, kind: 'pointer' });
  };
  const onPointerMove = (e) => {
    if (!interactive || !pointerRef.current || pointerRef.current.id !== e.pointerId) return;
    const now = performance.now();
    if (now - lastMoveRef.current < 7) return;
    lastMoveRef.current = now;
    const p = norm(e);
    emitRef.current({ action: 'move', x: p.x, y: p.y, slot: 0, kind: 'pointer' });
  };
  const endPointer = (e) => {
    if (!pointerRef.current || pointerRef.current.id !== e.pointerId) return;
    pointerRef.current = null;
    const p = norm(e);
    if (emitRef.current) emitRef.current({ action: 'up', x: p.x, y: p.y, slot: 0, kind: 'pointer' });
  };
  const onWheel = (e) => {
    if (!interactive || !emitRef.current || wheelBusyRef.current) return;
    e.preventDefault();
    const p = norm(e);
    const dir = e.deltaY >= 0 ? 1 : -1;
    const steps = 6;
    const dist = 0.09 * dir;
    let i = 0;
    wheelBusyRef.current = true;
    emitRef.current({ action: 'down', x: p.x, y: p.y, slot: 0, kind: 'pointer' });
    const timer = setInterval(() => {
      i += 1;
      const k = i / steps;
      const ny = clamp(p.y + dist * k, 0.01, 0.99);
      if (i >= steps) {
        clearInterval(timer);
        wheelBusyRef.current = false;
        emitRef.current({ action: 'up', x: p.x, y: ny, slot: 0, kind: 'pointer' });
      } else {
        emitRef.current({ action: 'move', x: p.x, y: ny, slot: 0, kind: 'pointer' });
      }
    }, 18);
  };

  const isDemo = !device || device.demo;
  const mode = isDemo ? 'demo' : device.videoMode || 'screencap';
  const canFallback = mode === 'scrcpy' && onNeedFallback;
  const needFallback = () => {
    if (canFallback) onNeedFallback();
    else setFallbackTick((n) => n + 1);
  };

  return (
    <div
      ref={surfaceRef}
      className={`screen-surface ${interactive ? 'is-interactive' : ''} ${landscape ? 'is-landscape' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onContextMenu={(e) => {
        if (!interactive) return;
        e.preventDefault();
        if (keyRef.current) keyRef.current('KEYCODE_BACK');
      }}
      onWheel={onWheel}
    >
      <div className="screen-visual">
        {isDemo ? (
          <SyntheticCanvas device={device} joystick={joystick} onStats={onStats} landscape={landscape} />
        ) : mode === 'scrcpy' ? (
          <ScrcpyCanvas device={device} onStats={onStats} onNeedFallback={needFallback} />
        ) : (
          <ScreencapCanvas device={device} bridge={bridge} onStats={onStats} />
        )}
        <TouchOverlay landscape={landscape} />
      </div>
      {fallbackTick > 0 && mode === 'scrcpy' && !canFallback && null}
    </div>
  );
}
