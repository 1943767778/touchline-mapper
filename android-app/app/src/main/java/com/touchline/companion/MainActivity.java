package com.touchline.companion;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.os.Bundle;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/** 主界面：展示 root / AOA / 桥接器状态，提供一键启动、分步进度与自检。 */
public class MainActivity extends Activity {
    private TextView tvRoot, tvAoa, tvHelper, tvLog, tvVersion, tvAbi, tvStage;
    private ProgressBar barProgress;
    private final StringBuilder log = new StringBuilder();
    private final SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm:ss", Locale.getDefault());
    private volatile int rootState = 0; // 0=未知 1=已授权 -1=未授权/超时

    private final BroadcastReceiver statusReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (BridgeService.ACTION_PROGRESS.equals(action)) {
                int step = intent.getIntExtra(BridgeService.EXTRA_STEP, 0);
                int total = intent.getIntExtra(BridgeService.EXTRA_TOTAL, 6);
                int pct = intent.getIntExtra(BridgeService.EXTRA_PCT, -1);
                String detail = intent.getStringExtra(BridgeService.EXTRA_DETAIL);
                if (detail != null) appendLog(detail);
                if (pct >= 0) updateProgress(step, total, pct, detail);
                detectRootState(detail);
                refresh();
            } else if (BridgeService.ACTION_STATUS.equals(action)) {
                String s = intent.getStringExtra(BridgeService.EXTRA_STATUS);
                if (s != null) appendLog(s);
                detectRootState(s);
                refresh();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        tvRoot = findViewById(R.id.tvRoot);
        tvAoa = findViewById(R.id.tvAoa);
        tvHelper = findViewById(R.id.tvHelper);
        tvLog = findViewById(R.id.tvLog);
        tvVersion = findViewById(R.id.tvVersion);
        tvAbi = findViewById(R.id.tvAbi);
        tvStage = findViewById(R.id.tvStage);
        barProgress = findViewById(R.id.barProgress);

        ((TextView) findViewById(R.id.tvTitle)).setText("Touchline 触线 · 伴侣");
        tvVersion.setText("版本 1.0.0 · TLP/1 + AOA");
        tvAbi.setText("ABI: " + (Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown")
                + "\nAndroid " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");

        appendLog("伴侣应用已启动");
        appendLog("用途：root 授权 + AOA 免调试传输 + 内核驱动触控桥接");
        appendLog("点「启动桥接」查看分步进度；root 授权请在弹窗中点允许");

        findViewById(R.id.btnStart).setOnClickListener(v -> startBridge());
        findViewById(R.id.btnRoot).setOnClickListener(v -> testRoot());
        findViewById(R.id.btnClear).setOnClickListener(v -> { log.setLength(0); tvLog.setText(""); });

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(new Intent(this, BridgeService.class));
        } else {
            startService(new Intent(this, BridgeService.class));
        }
        refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter f = new IntentFilter();
        f.addAction(BridgeService.ACTION_PROGRESS);
        f.addAction(BridgeService.ACTION_STATUS);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(statusReceiver, f, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(statusReceiver, f);
        }
        refresh();
    }

    @Override
    protected void onPause() {
        try { unregisterReceiver(statusReceiver); } catch (IllegalArgumentException ignored) {}
        super.onPause();
    }

    private void startBridge() {
        appendLog("—— 启动桥接 ——");
        updateProgress(0, 6, 0, "等待服务响应…");
        Intent it = new Intent(this, BridgeService.class);
        it.setAction(BridgeService.ACTION_BOOTSTRAP);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(it);
        } else {
            startService(it);
        }
    }

    private void detectRootState(String s) {
        if (s == null) return;
        if (s.contains("root authorized")) rootState = 1;
        else if (s.contains("root unavailable") || s.contains("未获得 Root")) rootState = -1;
    }

    private void updateProgress(int step, int total, int pct, String detail) {
        barProgress.setMax(100);
        barProgress.setProgress(Math.max(0, Math.min(100, pct)));
        if (step > 0) {
            tvStage.setText("步骤 " + step + "/" + total + " · " + pct + "%\n" + (detail == null ? "" : detail));
        } else {
            tvStage.setText(detail == null ? "待机" : detail);
        }
    }

    private void testRoot() {
        appendLog("—— 检测 Root ——");
        appendLog("正在请求 su 授权（最多等待 20 秒，请在弹窗点允许）…");
        new Thread(() -> {
            boolean ok = false;
            String detail = "";
            Process p = null;
            try {
                p = Runtime.getRuntime().exec(new String[]{"su", "-c", "id"});
                final Process proc = p;
                StringBuilder sb = new StringBuilder();
                BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()));
                // 在独立线程读取，避免 su 等待授权时本线程阻塞在 readLine
                Thread reader = new Thread(() -> {
                    String line;
                    try { while ((line = r.readLine()) != null) sb.append(line).append('\n'); }
                    catch (Exception ignored) {}
                });
                reader.setDaemon(true);
                reader.start();
                boolean done = proc.waitFor(20, TimeUnit.SECONDS);
                if (!done) {
                    detail = "等待授权超时（20 秒），请在 Magisk/Superuser 弹窗点「允许」后重试";
                } else {
                    reader.join(300);
                    detail = sb.toString().trim();
                    ok = detail.contains("uid=0");
                }
            } catch (Exception e) {
                detail = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            } finally {
                if (p != null) try { p.destroy(); } catch (Exception ignored) {}
            }
            final boolean rok = ok; final String d = detail;
            runOnUiThread(() -> {
                rootState = rok ? 1 : -1;
                appendLog(rok ? "Root 已授权: " + d : "Root 不可用: " + d);
                refresh();
            });
        }, "tl-root-test").start();
    }

    private void refresh() {
        if (rootState == 1) {
            tvRoot.setText("● 已授权");
            tvRoot.setTextColor(0xFFC8F560);
        } else if (rootState == -1) {
            tvRoot.setText("○ 未授权 / 等待授权超时");
            tvRoot.setTextColor(0xFFFF8D6B);
        } else {
            tvRoot.setText("◌ 未检测（点「检测 Root」）");
            tvRoot.setTextColor(0xFF9AA3B2);
        }
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        boolean aoa = usb != null && usb.getAccessoryList() != null && usb.getAccessoryList().length > 0;
        tvAoa.setText(aoa ? "● Accessory 已连接" : "○ 等待电脑连接");
        tvAoa.setTextColor(aoa ? 0xFFC8F560 : 0xFF9AA3B2);
        tvHelper.setText(rootState == 1 ? "● 可部署 touchlined" : "○ 需 root 才能部署");
        tvHelper.setTextColor(rootState == 1 ? 0xFFC8F560 : 0xFF9AA3B2);
    }

    private void appendLog(String s) {
        String line = "[" + timeFmt.format(new Date()) + "] " + s;
        log.append(line).append('\n');
        if (tvLog != null) {
            tvLog.setText(log.toString());
        }
    }
}
