package com.touchline.companion;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 桥接服务：root 授权 + touchlined 部署 + AOA/root 双通道 + TLP/1 帧处理。
 *
 * 数据流：
 *   电脑 → AOA accessory → 本服务 → TLP 帧 → touchlined(stdin) → ioctl 内核驱动
 *   电脑 → AOA accessory → FILE_CHUNK → 写入 /sdcard/Download/Touchline（免 ADB 传输）
 *
 * 启动流程会逐步广播 ACTION_PROGRESS（步骤号/总数/百分比/说明），
 * 解决「启动慢、只有一句正在启动、不知道卡在哪」的问题。
 */
public class BridgeService extends Service {
    private static final String TAG = "TouchlineBridge";
    public static final String ACTION_STATUS = "com.touchline.companion.STATUS";
    public static final String EXTRA_STATUS = "status";
    /** 分步进度广播：step/total/pct/detail */
    public static final String ACTION_PROGRESS = "com.touchline.companion.PROGRESS";
    public static final String EXTRA_STEP = "step";
    public static final String EXTRA_TOTAL = "total";
    public static final String EXTRA_PCT = "pct";
    public static final String EXTRA_DETAIL = "detail";
    /** MainActivity「启动桥接」显式触发的引导动作 */
    public static final String ACTION_BOOTSTRAP = "com.touchline.companion.BOOTSTRAP";
    /** 轻量查询当前状态：只回报、不触发 su 授权，避免每次回到界面重复弹授权 */
    public static final String ACTION_QUERY = "com.touchline.companion.QUERY";

    private static final String CHANNEL_ID = "touchline_bridge";
    private static final String DESC = "/data/local/tmp/touchline/touchlined";
    private static final String DOWNLOAD_DIR = "/sdcard/Download/Touchline";
    /** 等待 su 授权的最长时间：给用户留出在 Magisk/Superuser 弹窗点「允许」的时间，但不至于无限卡死 */
    private static final long ROOT_TIMEOUT_MS = 20000;

    private AoaChannel aoa;
    private Process helper;
    private OutputStream helperIn;
    private InputStream helperOut;
    private Thread helperReader;
    private final AtomicInteger seq = new AtomicInteger(1);
    private volatile boolean rootOk = false;
    private volatile boolean helperOk = false;
    private volatile boolean ensuring = false;

    // 当前文件传输状态
    private String fileName;
    private RandomAccessFile fileOut;
    private long fileExpected;
    private long fileReceived;

    private final BroadcastReceiver accessoryReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (UsbManager.ACTION_USB_ACCESSORY_ATTACHED.equals(action)) {
                UsbAccessory acc;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    acc = intent.getParcelableExtra(UsbManager.EXTRA_ACCESSORY, UsbAccessory.class);
                } else {
                    acc = intent.getParcelableExtra(UsbManager.EXTRA_ACCESSORY);
                }
                if (acc != null) connectAoa(acc);
            } else if (UsbManager.ACTION_USB_ACCESSORY_DETACHED.equals(action)) {
                disconnectAoa();
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        startForeground(1, buildNotification("Touchline 桥接服务待机"));
        IntentFilter filter = new IntentFilter();
        filter.addAction(UsbManager.ACTION_USB_ACCESSORY_ATTACHED);
        filter.addAction(UsbManager.ACTION_USB_ACCESSORY_DETACHED);
        // Android 14 (targetSdk 34)：动态注册必须显式声明 exported；
        // 该接收器监听系统 USB 广播，属外部广播，用 RECEIVER_EXPORTED。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(accessoryReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(accessoryReceiver, filter);
        }
        // 检查已附着的 accessory（应用已被 AOA intent 拉起的情况）
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        if (usb != null) {
            UsbAccessory[] accs = usb.getAccessoryList();
            if (accs != null && accs.length > 0) connectAoa(accs[0]);
        }
        postStatus("service started");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String action = intent.getAction();
            // 「启动桥接」按钮显式触发：即使还没有 AOA 接入，也要把 root/helper 引导跑一遍并回报进度。
            if (ACTION_BOOTSTRAP.equals(action)) {
                ensureRootAndHelper();
            } else if (ACTION_QUERY.equals(action)) {
                // 轻量状态回报：让界面即时显示当前链路状态，不触发 su 授权
                boolean aoaLinked = aoa != null && aoa.isConnected();
                postStatus("state: root=" + rootOk + " helper=" + helperOk + " aoa=" + aoaLinked);
            }
        }
        return START_STICKY;
    }

    private void connectAoa(UsbAccessory acc) {
        Log.i(TAG, "AOA accessory attached: " + acc.getModel());
        if (aoa != null) aoa.detach();
        aoa = new AoaChannel(this, new AoaChannel.Listener() {
            @Override public void onConnected() {
                postStatus("AOA connected");
                updateNotification("AOA 已连接 · 免调试通道就绪");
                ensureRootAndHelper();
            }
            @Override public void onFrame(Tlp1.Frame f) { handleFrame(f); }
            @Override public void onDisconnected(String reason) {
                postStatus("AOA disconnected: " + reason);
                updateNotification("AOA 已断开");
            }
            @Override public void onError(String message) { Log.e(TAG, message); postStatus("error: " + message); }
        });
        aoa.attach(acc);
    }

    private void disconnectAoa() {
        if (aoa != null) { aoa.detach(); aoa = null; }
        stopHelper();
    }

    /** root 检测 + 部署 touchlined + 启动守护进程（带分步进度） */
    private void ensureRootAndHelper() {
        if (ensuring) return;
        ensuring = true;
        new Thread(() -> {
            try {
                postProgress(1, 6, 8, "服务已就绪，准备检查 Root 权限");
                sleep(150);
                // 关键：先把「请授权」广播出去，再调用 su。旧版在 su 上无限 waitFor，
                // 用户没看到任何提示，误以为「卡死」。
                postProgress(2, 6, 20, "正在请求 Root 授权 —— 若弹出 Magisk/Superuser 窗口，请在 20 秒内点「允许」");
                String idOut = runShell("id", true, ROOT_TIMEOUT_MS);
                rootOk = idOut.contains("uid=0");
                if (!rootOk) {
                    postProgress(6, 6, 100, "未获得 Root 权限（或授权等待超时）。请在授权弹窗点「允许」后重试；无 Root 时触控只能走 input 回退。");
                    postStatus("root unavailable");
                    Log.w(TAG, "root check timeout/denied, out=" + idOut.trim());
                    return;
                }
                postStatus("root authorized");
                postProgress(3, 6, 45, "Root 已授权，正在选择设备架构并部署 touchlined");
                if (startHelper()) {
                    postProgress(6, 6, 100, "桥接就绪：touchlined 已启动，等待电脑连接");
                } else {
                    postProgress(6, 6, 100, "touchlined 部署失败，请查看下方运行日志后重试");
                }
            } finally {
                ensuring = false;
            }
        }, "tl-ensure").start();
    }

    /** 释放内置 ABI 对应的 touchlined 到 /data/local/tmp 并拉起（持有 stdin/stdout 做 TLP 透传） */
    private boolean startHelper() {
        try {
            String abi = Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "arm64-v8a";
            String asset = abi.startsWith("arm64") ? "bin/touchlined-arm64-v8a" : "bin/touchlined-armeabi-v7a";

            postProgress(4, 6, 62, "创建 /data/local/tmp/touchline 并写入 touchlined（" + abi + "）");
            runShell("mkdir -p /data/local/tmp/touchline", true, 8000);
            File tmp = new File(getCacheDir(), "touchlined");
            try (InputStream is = getAssets().open(asset); FileOutputStream fos = new FileOutputStream(tmp)) {
                byte[] b = new byte[8192]; int n;
                while ((n = is.read(b)) > 0) fos.write(b, 0, n);
            }
            if (!tmp.canExecute()) tmp.setExecutable(true);

            postProgress(5, 6, 84, "设置可执行权限并拉起 touchlined 守护进程");
            String copy = runShell("cp " + tmp.getAbsolutePath() + " " + DESC + " && chmod 755 " + DESC, true, 10000);
            File deployed = new File(DESC);
            if (!deployed.exists()) {
                postStatus("touchlined deploy failed: " + copy.trim());
                throw new IOException("无法写入 " + DESC);
            }

            // 以 root 启动，stdin/stdout 保持管道，用于承载 TLP/1 二进制帧
            ProcessBuilder pb = new ProcessBuilder("su", "-c", DESC);
            helper = pb.start();
            helperIn = helper.getOutputStream();  // 写入 helper 的 stdin
            helperOut = helper.getInputStream();  // 读取 helper 的 stdout（二进制帧）
            helperOk = true;
            Log.i(TAG, "touchlined started (" + abi + ") pid holder");
            postStatus("helper started (" + abi + ")");
            startHelperReader();
            sendHello();
            return true;
        } catch (Exception e) {
            helperOk = false;
            Log.e(TAG, "startHelper failed: " + e.getMessage());
            postStatus("helper failed: " + e.getMessage());
            return false;
        }
    }

    private void startHelperReader() {
        if (helper == null) return;
        helperOut = helper.getInputStream();
        helperReader = new Thread(() -> {
            byte[] buf = new byte[65536]; int len = 0;
            try {
                while (helper != null) {
                    int n = helperOut.read(buf, len, buf.length - len);
                    if (n < 0) break;
                    len += n;
                    while (len > 0) {
                        Tlp1.Frame f;
                        try { f = Tlp1.decode(buf, len); }
                        catch (IllegalArgumentException e) { System.arraycopy(buf, 1, buf, 0, len - 1); len--; continue; }
                        if (f == null) break;
                        int fl = Tlp1.HEADER_SIZE + f.payloadLen;
                        onHelperFrame(f);
                        System.arraycopy(buf, fl, buf, 0, len - fl);
                        len -= fl;
                    }
                }
            } catch (IOException ignored) {}
        }, "tl-helper-reader");
        helperReader.start();
    }

    private void sendHello() {
        if (aoa != null) aoa.send(Tlp1.HELLO, Tlp1.FLAG_ROOT | (rootOk ? Tlp1.FLAG_DRIVER_FD : 0), seq.getAndIncrement(), 0, 0,
                "touchline-companion 1.0.0");
    }

    private void onHelperFrame(Tlp1.Frame f) {
        // helper stdout 是二进制 TLP 帧，直接透传回 AOA 电脑端
        if (aoa != null) {
            aoa.send(f.type, f.flags, f.seq, f.x, f.y, f.payload);
        }
    }

    /** 处理来自电脑的 TLP 帧 */
    private void handleFrame(Tlp1.Frame f) {
        switch (f.type) {
            case Tlp1.PING:
                if (aoa != null) aoa.send(Tlp1.PONG, 0, f.seq, 0, 0, "pong");
                break;
            case Tlp1.HELLO:
                int flags = Tlp1.FLAG_OK | Tlp1.FLAG_ROOT | (rootOk ? Tlp1.FLAG_DRIVER_FD : 0) | (helperOk ? Tlp1.FLAG_TOUCH_READY : 0);
                if (aoa != null) aoa.send(Tlp1.HELLO_ACK, flags, f.seq, 0, 0, "touchlined 1.0.0 companion");
                break;
            case Tlp1.PROBE:
                String report = "root=" + rootOk + "\nhelper=" + helperOk + "\nabi=" + Build.SUPPORTED_ABIS[0];
                if (aoa != null) aoa.send(Tlp1.PROBE_RESULT, Tlp1.FLAG_OK, f.seq, 0, 0, report);
                break;
            case Tlp1.TOUCH_DOWN: case Tlp1.TOUCH_MOVE: case Tlp1.TOUCH_UP:
            case Tlp1.TOUCH_INIT:
                // 透传给 touchlined（helper stdin）
                if (helperIn != null) {
                    try { helperIn.write(Tlp1.encode(f.type, f.flags, f.seq, f.x, f.y, f.payload)); helperIn.flush(); }
                    catch (IOException e) { Log.e(TAG, "helper write: " + e.getMessage()); }
                }
                // ACK
                if (aoa != null) aoa.send(Tlp1.ACK, Tlp1.FLAG_OK | (helperOk ? Tlp1.FLAG_TOUCH_READY : 0), f.seq, 0, 0, "ok");
                break;
            case Tlp1.FILE_CHUNK:
                handleFileChunk(f);
                break;
            default:
                break;
        }
    }

    /**
     * 免 ADB 文件传输：FILE_CHUNK payload = "文件名|总大小|偏移量|Base64数据(可选)"
     * 首块 offset=0 打开文件，末块带 END 标记关闭。
     */
    private void handleFileChunk(Tlp1.Frame f) {
        try {
            String[] parts = f.payload.split("\\|", 4);
            if (parts.length < 3) return;
            String name = parts[0];
            long total = Long.parseLong(parts[1]);
            long offset = Long.parseLong(parts[2]);
            String data = parts.length > 3 ? parts[3] : "";

            if (offset == 0) {
                if (fileOut != null) { try { fileOut.close(); } catch (IOException ignored) {} }
                new File(DOWNLOAD_DIR).mkdirs();
                fileName = sanitize(name);
                fileOut = new RandomAccessFile(new File(DOWNLOAD_DIR, fileName), "rw");
                fileExpected = total;
                fileReceived = 0;
                postStatus("recv start: " + fileName);
            }
            if (fileOut != null && !data.isEmpty()) {
                byte[] bytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT);
                fileOut.seek(offset);
                fileOut.write(bytes);
                fileReceived += bytes.length;
                if (aoa != null) aoa.send(Tlp1.FILE_ACK, Tlp1.FLAG_OK, f.seq, (int) Math.min(Integer.MAX_VALUE, fileReceived), 0, "chunk");
            }
            if (fileReceived >= fileExpected && fileExpected > 0) {
                fileOut.close(); fileOut = null;
                postStatus("recv done: " + fileName + " (" + fileReceived + "B)");
                Log.i(TAG, "file received: " + fileName + " " + fileReceived + " bytes");
                fileReceived = 0; fileExpected = 0;
            }
        } catch (Exception e) {
            Log.e(TAG, "file chunk error: " + e.getMessage());
            postStatus("recv error: " + e.getMessage());
        }
    }

    private static String sanitize(String n) {
        String s = new File(n).getName().replaceAll("[\\r\\n|]", "_");
        return s.isEmpty() ? "received.bin" : s;
    }

    /** 带超时的 shell 执行：避免 su 授权不点确认时无限期阻塞。timeoutMs<=0 表示不限时。 */
    private String runShell(String cmd, boolean asRoot, long timeoutMs) {
        Process p = null;
        try {
            String[] args = asRoot ? new String[]{"su", "-c", cmd} : new String[]{"sh", "-c", cmd};
            p = Runtime.getRuntime().exec(args);
            final StringBuilder sb = new StringBuilder();
            final Process proc = p;
            Thread reader = new Thread(() -> {
                try (BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()))) {
                    String line; while ((line = r.readLine()) != null) sb.append(line).append('\n');
                } catch (Exception ignored) {}
            }, "tl-shell-reader");
            reader.setDaemon(true);
            reader.start();
            boolean done;
            if (timeoutMs > 0) done = p.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            else { p.waitFor(); done = true; }
            if (!done) {
                p.destroy();
                return "";
            }
            reader.join(400);
            return sb.toString();
        } catch (Exception e) {
            return "";
        } finally {
            if (p != null) try { p.destroy(); } catch (Exception ignored) {}
        }
    }

    private String runShell(String cmd, boolean asRoot) {
        return runShell(cmd, asRoot, 8000);
    }

    private static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) {}
    }

    private void stopHelper() {
        if (helper != null) { helper.destroy(); helper = null; }
        helperIn = null; helperOut = null; helperOk = false;
    }

    private void postStatus(String s) {
        Intent i = new Intent(ACTION_STATUS).setPackage(getPackageName());
        i.putExtra(EXTRA_STATUS, s);
        sendBroadcast(i);
    }

    /** 广播一个分步进度，并镜像到状态日志与通知栏 */
    private void postProgress(int step, int total, int pct, String detail) {
        Intent p = new Intent(ACTION_PROGRESS).setPackage(getPackageName());
        p.putExtra(EXTRA_STEP, step);
        p.putExtra(EXTRA_TOTAL, total);
        p.putExtra(EXTRA_PCT, pct);
        p.putExtra(EXTRA_DETAIL, detail);
        sendBroadcast(p);
        // 进度详情已通过 ACTION_PROGRESS 写入日志，避免再广播 ACTION_STATUS 造成重复行
        updateNotification(step + "/" + total + " · " + detail);
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Touchline 桥接", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    private Notification buildNotification(String text) {
        Intent it = new Intent(this, MainActivity.class);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) fl |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, it, fl);
        return new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Touchline 触线")
                .setContentText(text)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentIntent(pi)
                .build();
    }

    private void updateNotification(String text) {
        getSystemService(NotificationManager.class).notify(1, buildNotification(text));
    }

    @Override
    public void onDestroy() {
        disconnectAoa();
        stopHelper();
        unregisterReceiver(accessoryReceiver);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
