'use strict';

/**
 * TLP/1 — Touchline Protocol v1
 * 24 字节定长头 + UTF-8 负载（小端序），运行在 adb shell 的 stdin/stdout 之上。
 *
 *  0      4   magic       "TLP1"
 *  4      1   version     1
 *  5      1   type
 *  6      2   flags       bit0 驱动 FD / bit1 OK / bit2 ROOT / bit3 触摸就绪；bit8-11 触点 slot
 *  8      4   seq
 * 12      4   x           int32（触摸 px 或 TOUCH_INIT 的模式）
 * 16      4   y           int32
 * 20      2   payload_len
 * 22      2   reserved
 * 24      N   payload
 */

const MAGIC = Buffer.from('TLP1', 'ascii');
const VERSION = 1;
const HEADER_SIZE = 24;
const MAX_PAYLOAD = 8192;

const TYPES = {
  HELLO: 1,
  HELLO_ACK: 2,
  TOUCH_DOWN: 3,
  TOUCH_MOVE: 4,
  TOUCH_UP: 5,
  TOUCH_INIT: 6,
  PING: 7,
  PONG: 8,
  LOG: 9,
  ERROR: 10,
  PROBE: 11,
  PROBE_RESULT: 12,
  ACK: 13,
};

const FLAGS = {
  DRIVER_FD: 1 << 0,
  OK: 1 << 1,
  ROOT: 1 << 2,
  TOUCH_READY: 1 << 3,
};

function encodeFrame({ type, flags = 0, seq = 0, x = 0, y = 0, slot = 0, payload = '' }) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  if (body.length > MAX_PAYLOAD) {
    throw new RangeError(`TLP payload too large: ${body.length}`);
  }
  const out = Buffer.alloc(HEADER_SIZE + body.length);
  MAGIC.copy(out, 0);
  out.writeUInt8(VERSION, 4);
  out.writeUInt8(type & 0xff, 5);
  out.writeUInt16LE((flags | ((slot & 0x0f) << 8)) & 0xffff, 6);
  out.writeUInt32LE(seq >>> 0, 8);
  out.writeInt32LE(x | 0, 12);
  out.writeInt32LE(y | 0, 16);
  out.writeUInt16LE(body.length, 20);
  out.writeUInt16LE(0, 22);
  body.copy(out, HEADER_SIZE);
  return out;
}

/** 从流的任意分片中解出完整帧，返回剩余字节。 */
function decodeFrames(buffer) {
  let buf = buffer;
  const frames = [];
  while (buf.length >= 4) {
    const idx = buf.indexOf(MAGIC);
    if (idx === -1) {
      buf = buf.subarray(buf.length - 3);
      break;
    }
    if (idx > 0) buf = buf.subarray(idx);
    if (buf.length < HEADER_SIZE) break;
    const version = buf.readUInt8(4);
    const type = buf.readUInt8(5);
    const flags = buf.readUInt16LE(6);
    const seq = buf.readUInt32LE(8);
    const x = buf.readInt32LE(12);
    const y = buf.readInt32LE(16);
    const plen = buf.readUInt16LE(20);
    if (version !== VERSION) {
      buf = buf.subarray(4);
      continue;
    }
    if (plen > MAX_PAYLOAD) {
      buf = buf.subarray(4);
      continue;
    }
    if (buf.length < HEADER_SIZE + plen) break;
    frames.push({
      version,
      type,
      flags,
      slot: (flags >> 8) & 0x0f,
      seq,
      x,
      y,
      payload: buf.subarray(HEADER_SIZE, HEADER_SIZE + plen).toString('utf8'),
    });
    buf = buf.subarray(HEADER_SIZE + plen);
  }
  return { frames, rest: Buffer.from(buf) };
}

module.exports = { TYPES, FLAGS, HEADER_SIZE, MAX_PAYLOAD, encodeFrame, decodeFrames };
