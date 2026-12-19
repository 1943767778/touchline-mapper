package com.touchline.companion;

import java.nio.charset.StandardCharsets;

/**
 * TLP/1 协议编解码（安卓端）。
 * 24 字节定长头（小端）+ UTF-8 payload，与 electron/tlp.cjs 完全对齐。
 */
final class Tlp1 {
    static final int HEADER_SIZE = 24;
    static final int MAX_PAYLOAD = 8192;

    // flags bits
    static final int FLAG_DRIVER_FD = 1 << 0;
    static final int FLAG_OK = 1 << 1;
    static final int FLAG_ROOT = 1 << 2;
    static final int FLAG_TOUCH_READY = 1 << 3;
    static final int SLOT_SHIFT = 8;

    // message types
    static final byte HELLO = 1, HELLO_ACK = 2, TOUCH_DOWN = 3, TOUCH_MOVE = 4,
            TOUCH_UP = 5, TOUCH_INIT = 6, PING = 7, PONG = 8, LOG = 9,
            ERROR = 10, PROBE = 11, PROBE_RESULT = 12, ACK = 13,
            FILE_CHUNK = 20, FILE_ACK = 21;

    static final class Frame {
        byte version, type;
        int flags, seq, x, y, payloadLen;
        String payload;

        int slot() { return (flags >> SLOT_SHIFT) & 0xF; }
    }

    private static void put32LE(byte[] b, int off, int v) {
        b[off] = (byte) v; b[off + 1] = (byte) (v >>> 8);
        b[off + 2] = (byte) (v >>> 16); b[off + 3] = (byte) (v >>> 24);
    }
    private static void put16LE(byte[] b, int off, int v) {
        b[off] = (byte) v; b[off + 1] = (byte) (v >>> 8);
    }
    private static int get32LE(byte[] b, int off) {
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8)
                | ((b[off + 2] & 0xFF) << 16) | ((b[off + 3] & 0xFF) << 24);
    }
    private static int get16LE(byte[] b, int off) {
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8);
    }

    static byte[] encode(byte type, int flags, int seq, int x, int y, String payload) {
        byte[] body = (payload == null ? "" : payload).getBytes(StandardCharsets.UTF_8);
        if (body.length > MAX_PAYLOAD) {
            body = new String(body, 0, MAX_PAYLOAD, StandardCharsets.UTF_8).getBytes(StandardCharsets.UTF_8);
        }
        byte[] out = new byte[HEADER_SIZE + body.length];
        out[0] = 'T'; out[1] = 'L'; out[2] = 'P'; out[3] = '1';
        out[4] = 1;
        out[5] = type;
        put16LE(out, 6, flags & 0xFFFF);
        put32LE(out, 8, seq);
        put32LE(out, 12, x);
        put32LE(out, 16, y);
        put16LE(out, 20, body.length);
        put16LE(out, 22, 0);
        System.arraycopy(body, 0, out, HEADER_SIZE, body.length);
        return out;
    }

    /** 从缓冲区解析出一帧，返回 null 表示数据不足。调用方自行移除已消费字节。 */
    static Frame decode(byte[] buf, int len) {
        if (len < HEADER_SIZE) return null;
        if (buf[0] != 'T' || buf[1] != 'L' || buf[2] != 'P' || buf[3] != '1') {
            throw new IllegalArgumentException("bad TLP magic");
        }
        int payloadLen = get16LE(buf, 20) & 0xFFFF;
        if (payloadLen > MAX_PAYLOAD || len < HEADER_SIZE + payloadLen) return null;
        Frame f = new Frame();
        f.version = buf[4];
        f.type = buf[5];
        f.flags = get16LE(buf, 6) & 0xFFFF;
        f.seq = get32LE(buf, 8);
        f.x = get32LE(buf, 12);
        f.y = get32LE(buf, 16);
        f.payloadLen = payloadLen;
        f.payload = new String(buf, HEADER_SIZE, payloadLen, StandardCharsets.UTF_8);
        return f;
    }
}
