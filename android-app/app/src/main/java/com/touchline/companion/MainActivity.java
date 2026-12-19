package com.touchline.companion;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/** 主界面：状态展示、桥接控制与分步进度、云更新。UI 对标桌面端冷靛蓝专业风。 */
public class MainActivity extends Activity {
    private TextView tvRoot, tvAoa, tvHelper, tvLog, tvVersion, tvAbi, tvStage, tvPercent;
    private ProgressBar barProgress;
    // 云更新控件
    private UpdateManager update;
    private TextView tvCurVersion, tvUpdateStatus, tvProxyResult;
    private ProgressBar barDownload;
    private Button btnCheckUpdate, btnDownload, btnInstall, btnTestProxy, btnSaveProxy;
    private RadioGroup rgProxy;
    private EditText etProxyUrl;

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

    /** 把更新器的状态回投到更新卡片 UI。所有回调都切回 UI 线程。 */
    private final UpdateManager.Listener updateListener = (phase, detail, percent) -> runOnUiThread(() -> {
        tvUpdateStatus.setText(detail);
        switch (phase) {
            case "checking":
                setUpdateButtons(false, false, false);
                break;
            case "available":
                setUpdateButtons(true, true, false);
                barDownload.setVisibility(View.GONE);
                break;
            case "none":
                setUpdateButtons(true, false, false);
                barDownload.setVisibility(View.GONE);
                break;
            case "speed":
                tvProxyResult.setText(detail);
                break;
            case "downloading":
                barDownload.setVisibility(View.VISIBLE);
                barDownload.setProgress(Math.max(0, percent));
                setUpdateButtons(false, false, false);
                break;
            case "downloaded":
                barDownload.setVisibility(View.GONE);
                setUpdateButtons(true, true, true);
                break;
            case "error":
                setUpdateButtons(true, false, false);
                barDownload.setVisibility(View.GONE);
                break;
            default:
                break;
        }
        appendLog("[更新] " + detail);
    });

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
        tvPercent = findViewById(R.id.tvPercent);
        barProgress = findViewById(R.id.barProgress);

        update = new UpdateManager(this);
        tvCurVersion = findViewById(R.id.tvCurVersion);
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus);
        tvProxyResult = findViewById(R.id.tvProxyResult);
        barDownload = findViewById(R.id.barDownload);
        btnCheckUpdate = findViewById(R.id.btnCheckUpdate);
        btnDownload = findViewById(R.id.btnDownload);
        btnInstall = findViewById(R.id.btnInstall);
        btnTestProxy = findViewById(R.id.btnTestProxy);
        btnSaveProxy = findViewById(R.id.btnSaveProxy);
        rgProxy = findViewById(R.id.rgProxy);
        etProxyUrl = findViewById(R.id.etProxyUrl);

        String ver = update.currentVersion();
        tvVersion.setText("版本 " + ver + " · TLP/1 + AOA");
        tvCurVersion.setText("v" + ver);
        tvAbi.setText("ABI: " + (Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown")
                + "\nAndroid " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");

        appendLog("伴侣应用已启动");
        appendLog("用途：root 授权 + AOA 免调试传输 + 内核驱动触控桥接");
        appendLog("点「启动桥接」查看分步进度；root 授权请在弹窗中点允许");

        findViewById(R.id.btnStart).setOnClickListener(v -> startBridge());
        findViewById(R.id.btnRoot).setOnClickListener(v -> testRoot());
        findViewById(R.id.btnClear).setOnClickListener(v -> { log.setLength(0); tvLog.setText(""); });

        // 云更新：检查 / 下载 / 安装 / 代理切换 / 测速 / 保存
        btnCheckUpdate.setOnClickListener(v -> update.check(updateListener));
        btnDownload.setOnClickListener(v -> update.download(updateListener));
        btnInstall.setOnClickListener(v -> installUpdate());
        btnTestProxy.setOnClickListener(v -> {
            tvProxyResult.setText("测速中…");
            update.testSpeed(updateListener);
        });
        btnSaveProxy.setOnClickListener(v -> {
            update.setCustomUrl(etProxyUrl.getText().toString().trim());
            applyProxyMode();
            appendLog("[更新] 已保存更新通道：" + update.getMode());
            Toast.makeText(this, "更新通道已保存", Toast.LENGTH_SHORT).show();
        });
        rgProxy.setOnCheckedChangeListener((group, checkedId) -> applyProxyMode());
        restoreProxyUi();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(new Intent(this, BridgeService.class));
        } else {
            startService(new Intent(this, BridgeService.class));
        }
        refresh();

        // 进入即静默检查一次，并清理过期更新包
        int removed = update.cleanupStale();
        if (removed > 0) appendLog("[更新] 已清理 " + removed + " 个过期更新包");
        update.check(updateListener);
    }

    private void applyProxyMode() {
        String mode;
        if (rgProxy.getCheckedRadioButtonId() == R.id.rbProxyCustom) mode = "custom";
        else if (rgProxy.getCheckedRadioButtonId() == R.id.rbProxyDirect) mode = "direct";
        else mode = "builtin";
        update.setMode(mode);
        etProxyUrl.setEnabled("custom".equals(mode));
    }

    private void restoreProxyUi() {
        String mode = update.getMode();
        if ("custom".equals(mode)) rgProxy.check(R.id.rbProxyCustom);
        else if ("direct".equals(mode)) rgProxy.check(R.id.rbProxyDirect);
        else rgProxy.check(R.id.rbProxyBuiltin);
        etProxyUrl.setText(update.getCustomUrl());
        etProxyUrl.setEnabled("custom".equals(mode));
    }

    private void setUpdateButtons(boolean check, boolean download, boolean install) {
        btnCheckUpdate.setEnabled(check);
        btnDownload.setVisibility(download ? View.VISIBLE : View.GONE);
        btnInstall.setVisibility(install ? View.VISIBLE : View.GONE);
    }

    private void installUpdate() {
        if (!update.canInstall()) {
            appendLog("[更新] 需要允许安装未知来源应用，正在打开设置");
            try {
                Intent in = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                startActivity(in);
            } catch (Exception e) {
                Toast.makeText(this, "请到系统设置中允许本应用安装未知来源应用", Toast.LENGTH_LONG).show();
            }
            return;
        }
        Intent in = update.getInstallIntent();
        if (in == null) {
            Toast.makeText(this, "未找到已下载的更新包，请先下载", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            startActivity(in);
        } catch (Exception e) {
            Toast.makeText(this, "无法打开安装器：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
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
        tvPercent.setText(pct + "%");
        if (step > 0) {
            tvStage.setText("步骤 " + step + "/" + total + "\n" + (detail == null ? "" : detail));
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
            tvRoot.setTextColor(0xFF4FCEA6);
        } else if (rootState == -1) {
            tvRoot.setText("○ 未授权 / 超时");
            tvRoot.setTextColor(0xFFFF7D78);
        } else {
            tvRoot.setText("◌ 未检测");
            tvRoot.setTextColor(0xFF748095);
        }
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        boolean aoa = usb != null && usb.getAccessoryList() != null && usb.getAccessoryList().length > 0;
        tvAoa.setText(aoa ? "● Accessory 已连接" : "○ 等待电脑连接");
        tvAoa.setTextColor(aoa ? 0xFF4FCEA6 : 0xFF748095);
        tvHelper.setText(rootState == 1 ? "● 可部署 touchlined" : "○ 需 root 才能部署");
        tvHelper.setTextColor(rootState == 1 ? 0xFF4FCEA6 : 0xFF748095);
    }

    private void appendLog(String s) {
        String line = "[" + timeFmt.format(new Date()) + "] " + s;
        log.append(line).append('\n');
        if (tvLog != null) {
            tvLog.setText(log.toString());
        }
    }
}
