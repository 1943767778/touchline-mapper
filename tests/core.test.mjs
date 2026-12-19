import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tlp = require('../electron/tlp.cjs');
const adb = require('../electron/adb.cjs');

/* ------------------------------ TLP/1 ------------------------------ */

test('TLP/1 头长与 magic', () => {
  assert.equal(tlp.HEADER_SIZE, 24);
  const f = tlp.encodeFrame({ type: tlp.TYPES.HELLO, flags: tlp.FLAGS.ROOT, seq: 7, x: 1, y: 2, slot: 3, payload: '' });
  assert.equal(f.length, 24);
  assert.equal(f.subarray(0, 4).toString('ascii'), 'TLP1');
  assert.equal(f[4], 1);
});

test('TLP/1 往返：中英文字段与 slot 标志', () => {
  const frame = tlp.encodeFrame({
    type: tlp.TYPES.TOUCH_MOVE,
    flags: tlp.FLAGS.DRIVER_FD | (5 << 8),
    seq: 0x12345678,
    x: -372,
    y: 1080,
    slot: 5,
    payload: '驱动就绪 ok',
  });
  const { frames, rest } = tlp.decodeFrames(frame);
  assert.equal(rest.length, 0);
  assert.equal(frames.length, 1);
  const d = frames[0];
  assert.equal(d.type, tlp.TYPES.TOUCH_MOVE);
  assert.equal(d.seq, 0x12345678);
  assert.equal(d.x, -372);
  assert.equal(d.y, 1080);
  assert.equal(d.slot, 5);
  assert.equal(d.payload, '驱动就绪 ok');
});

test('TLP/1 分片与脏数据容错', () => {
  const a = tlp.encodeFrame({ type: tlp.TYPES.PING, seq: 1 });
  const b = tlp.encodeFrame({ type: tlp.TYPES.PONG, seq: 2, payload: 'x'.repeat(100) });
  const junk = Buffer.from([0x01, 0x02, 0x03]);
  const merged = Buffer.concat([junk, a.subarray(0, 9), a.subarray(9), b, Buffer.from([0xaa, 0xbb])]);
  const { frames, rest } = tlp.decodeFrames(merged);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].seq, 1);
  assert.equal(frames[1].seq, 2);
  assert.equal(frames[1].payload, 'x'.repeat(100));
  assert.equal(rest.length, 2);
});

test('TLP/1 超过上限的 payload 被拒绝', () => {
  assert.throws(
    () => tlp.encodeFrame({ type: tlp.TYPES.LOG, seq: 1, payload: 'a'.repeat(tlp.MAX_PAYLOAD + 1) }),
    /too large/i,
  );
  const ok = tlp.encodeFrame({ type: tlp.TYPES.LOG, seq: 1, payload: 'a'.repeat(tlp.MAX_PAYLOAD) });
  assert.equal(ok.readUInt16LE(20), tlp.MAX_PAYLOAD);
});

/* ------------------------------ ADB 解析 ------------------------------ */

test('parseDevices：忽略标题行与未知状态', () => {
  const out = `List of devices attached
emulator-5554\tdevice product:sdk_gphone model:Pixel_7 transport_id:1 usb:1
0123456789ABCDEF\tunauthorized model:SM_S938U product:beyond2
abc\tno permissions
* daemon started successfully

`;
  const list = adb.parseDevices(out);
  assert.equal(list.length, 3);
  assert.equal(list[0].serial, 'emulator-5554');
  assert.equal(list[0].state, 'device');
  assert.equal(list[0].model, 'Pixel 7');
  assert.equal(list[0].transportId, '1');
  assert.equal(list[1].state, 'unauthorized');
  assert.equal(list[1].model, 'SM S938U');
  assert.equal(list[2].state, 'no');
});

test('parseDevices：空输出', () => {
  assert.deepEqual(adb.parseDevices(''), []);
  assert.deepEqual(adb.parseDevices('List of devices attached\n\n'), []);
});

/* ------------------------------ 键位数据 ------------------------------ */

const data = await import('../src/renderer/lib/data.js');

test('makeKey：四种类型含默认字段', () => {
  assert.equal(data.makeKey('tap', 1).type, 'tap');
  assert.equal(data.makeKey('hold', 2).type, 'hold');
  assert.equal(data.makeKey('wheel', 3).up, 'KeyW');
  assert.equal(data.makeKey('swipe', 4).duration, 240);
});

test('findFreeSpot：避开现有键位且保留偏好附近', () => {
  const keys = [
    { type: 'wheel', x: 0.22, y: 0.79, radius: 0.105 },
    { type: 'tap', x: 0.68, y: 0.868 },
    { type: 'tap', x: 0.872, y: 0.704 },
    { type: 'swipe', x: 0.46, y: 0.45, x2: 0.34, y2: 0.45 },
  ];
  const spot = data.findFreeSpot(keys, { x: 0.62, y: 0.84 });
  const far = keys.every((k) => Math.abs(spot.x - k.x) >= 0.18 || Math.abs(spot.y - k.y) >= 0.06);
  assert.ok(far, `spot=${JSON.stringify(spot)} 与现有键位重叠`);
});

test('默认配置可用且键位 code 唯一', () => {
  const profiles = data.createDefaultProfiles();
  assert.ok(profiles.length >= 2);
  for (const p of profiles) {
    assert.ok(p.keys.length > 0);
    const codes = p.keys.flatMap((k) => (k.type === 'wheel' ? [k.up, k.down, k.left, k.right] : [k.code]));
    assert.equal(new Set(codes).size, codes.length, `${p.name} 存在重复按键`);
  }
});

test('keyLabel / typeLabel 中文标签', () => {
  assert.equal(data.keyLabel('Space'), '空格');
  assert.equal(data.typeLabel('wheel'), '轮盘');
});

/* ------------------------------ 无线连接 ------------------------------ */

test('无线 ADB 辅助函数已导出', () => {
  for (const fn of ['getWifiIp', 'enableTcpip', 'connectWifi', 'disconnectWifi', 'pairWifi']) {
    assert.equal(typeof adb[fn], 'function', `缺少 ${fn}`);
  }
});

test('pairWifi：校验 IP / 6 位配对码（校验失败不启动 adb）', async () => {
  const badIp = await adb.pairWifi('adb-stub', 'not-an-ip', 37121, '123456');
  assert.equal(badIp.ok, false);
  assert.match(badIp.raw, /IP/);

  const badCode = await adb.pairWifi('adb-stub', '192.168.1.100', 37121, '123');
  assert.equal(badCode.ok, false);
  assert.match(badCode.raw, /配对码/);

  // 合法参数会尝试启动 adb（二进制不存在），只断言返回结构完整、不抛异常
  const okShape = await adb.pairWifi('adb-stub', '192.168.1.100', 37121, '123456');
  assert.equal(typeof okShape.ok, 'boolean');
  assert.equal(typeof okShape.raw, 'string');
  assert.equal(okShape.target, '192.168.1.100:37121');
});

test('WiFi serial（ip:port）格式判定与 USB serial 区分', () => {
  const isWifi = (s) => /^\d{1,3}(\.\d{1,3}){3}:/.test(s || '');
  assert.equal(isWifi('192.168.1.100:5555'), true);
  assert.equal(isWifi('10.0.0.2:5557'), true);
  assert.equal(isWifi('emulator-5554'), false);
  assert.equal(isWifi('0123456789ABCDEF'), false);
  assert.equal(isWifi(''), false);
});

/* ------------------------------ 更新器 ------------------------------ */

const updater = require('../electron/updater.cjs');

test('compareVersion：三段版本比较（含 v 前缀）', () => {
  assert.equal(updater.compareVersion('1.0.0', '1.0.1'), -1);
  assert.equal(updater.compareVersion('1.2.0', '1.1.9'), 1);
  assert.equal(updater.compareVersion('v1.0.0', '1.0.0'), 0);
  assert.equal(updater.compareVersion('2.0.0', '1.9.9'), 1);
});

test('adb 导出局域网固定端口扫描接口', () => {
  assert.equal(typeof adb.scanLanDevices, 'function', '缺少 scanLanDevices');
});

test('更新器导出代理/测速/清理接口', () => {
  for (const fn of ['setupUpdater', 'checkForUpdates', 'downloadUpdate', 'installUpdate', 'revealDownload', 'testProxies', 'getProxyConfig', 'cleanupStalePackages']) {
    assert.equal(typeof updater[fn], 'function', `缺少 ${fn}`);
  }
});

test('更新事件 payload 是状态对象而非 channel 字符串（防双重打包回归）', () => {
  // 复现曾经的 bug：main.cjs 传入 (data)=>send('tl:update',data)，
  // 若 updater 内 emit 又调 send('tl:update', payload)，前端会收到字符串 'tl:update'。
  const received = [];
  // setupUpdater 内部会 emit('idle')，注入的 sendFn 收到的第一个参数应是有 phase 的对象
  updater.setupUpdater((payload) => received.push(payload), () => ({}), () => {});
  assert.ok(received.length >= 1, 'setupUpdater 应发出初始状态事件');
  const first = received[0];
  assert.equal(typeof first, 'object', 'payload 必须是对象，不能是 channel 字符串');
  assert.notEqual(first, 'tl:update');
  assert.equal(first.phase, 'idle');
  assert.ok('version' in first, 'payload 应带 version 字段');
  assert.ok('proxy' in first, 'payload 应带 proxy 配置');
});
