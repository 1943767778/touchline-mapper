package com.touchline.companion;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbManager;
import android.os.ParcelFileDescriptor;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * AOA (Android Open Accessory) 通信通道。
 *
 * 电脑端以 USB Host 发起 AOA 握手后，手机进入 accessory 模式，
 * 通过批量端点（bulk endpoint）交换字节流。此通道完全绕开 ADB，
 * 因此用户无需开启「开发者选项 → USB 调试」即可传输数据。
 *
 * 字节流上承载 TLP/1 帧（见 Tlp1）。
 */
final class AoaChannel {
    interface Listener {
        void onConnected();
        void onFrame(Tlp1.Frame frame);
        void onDisconnected(String reason);
        void onError(String message);
    }

    private final Context ctx;
    private final Listener listener;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private ParcelFileDescriptor pfd;
    private FileInputStream in;
    private FileOutputStream out;
    private Thread reader;

    AoaChannel(Context ctx, Listener listener) {
        this.ctx = ctx;
        this.listener = listener;
    }

    boolean isConnected() { return running.get(); }

    void attach(UsbAccessory accessory) {
        UsbManager usb = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
        if (usb == null) { listener.onError("无法获取 UsbManager"); return; }
        pfd = usb.openAccessory(accessory);
        if (pfd == null) { listener.onError("无法打开 USB accessory（可能需要授权）"); return; }
        in = new FileInputStream(pfd.getFileDescriptor());
        out = new FileOutputStream(pfd.getFileDescriptor());
        running.set(true);
        listener.onConnected();
        reader = new Thread(this::readLoop, "aoa-reader");
        reader.start();
    }

    private void readLoop() {
        // TLP/1 帧最大 24 + 8192，留足缓冲；按字节流累积并逐帧解析。
        byte[] buf = new byte[65536];
        int len = 0;
        try {
            while (running.get()) {
                int n = in.read(buf, len, buf.length - len);
                if (n < 0) throw new IOException("accessory 已断开");
                len += n;
                // 逐帧解析；脏字节同步丢弃
                while (len > 0) {
                    Tlp1.Frame f;
                    try {
                        f = Tlp1.decode(buf, len);
                    } catch (IllegalArgumentException e) {
                        // 丢弃一个脏字节重新同步
                        System.arraycopy(buf, 1, buf, 0, len - 1);
                        len--;
                        continue;
                    }
                    if (f == null) break; // 数据不足，等下一次读
                    int frameLen = Tlp1.HEADER_SIZE + f.payloadLen;
                    listener.onFrame(f);
                    System.arraycopy(buf, frameLen, buf, 0, len - frameLen);
                    len -= frameLen;
                }
            }
        } catch (IOException e) {
            if (running.get()) listener.onDisconnected(e.getMessage());
        } finally {
            running.set(false);
        }
    }

    synchronized boolean send(byte type, int flags, int seq, int x, int y, String payload) {
        if (!running.get() || out == null) return false;
        try {
            out.write(Tlp1.encode(type, flags, seq, x, y, payload));
            out.flush();
            return true;
        } catch (IOException e) {
            listener.onError("发送失败: " + e.getMessage());
            return false;
        }
    }

    void detach() {
        running.set(false);
        try { if (in != null) in.close(); } catch (IOException ignored) {}
        try { if (out != null) out.close(); } catch (IOException ignored) {}
        try { if (pfd != null) pfd.close(); } catch (IOException ignored) {}
        in = null; out = null; pfd = null;
    }

    static PendingIntent getPermissionIntent(Context ctx) {
        Intent intent = new Intent("com.touchline.companion.USB_ACCESSORY_PERMISSION");
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(ctx, 0, intent, flags);
    }
}
