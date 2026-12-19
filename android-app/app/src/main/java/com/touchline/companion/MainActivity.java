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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** 主界面：状态展示、桥接控制与分步进度、连通性自检、云更新弹窗。UI 对标桌面端冷靛蓝专业风。 */
public class MainActivity extends Activity {
    private TextView tvRoot, tvAoa, tvHelper, tvLog, tvVersion, tvAbi, tvStage, tvPercent;
    private TextView tvConnPill, tvAboutVer, tvDiag;
    private ProgressBar barProgress;

    // 固定端口（Root 免配对直连）
    private AdbPortManager portManager;
    private TextView tvPortStatus, tvPortInfo;
    private Button btnPortEnable, btnPortRestore;

    // 云更新
    private UpdateManager update;
    private UpdateDialog updateDialog;
    private TextView tvCurVersion, tvUpdateStatus, tvProxyResult;
    private ProgressBar barDownload;
    private Button btnCheckUpdate, btnTestProxy, btnSaveProxy;
    private RadioGroup rgProxy;
    private EditText etProxyUrl;

    private final StringBuilder log = new StringBuilder();
    private final SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm:ss", Locale.getDefault());
    private volatile int rootState = 0; // 0=未知 1=已授权 -1=未授权/超时
    private volatile boolean helperStarted = false;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    /** 本次会话内已忽略更新的版本：点「稍后」后同一版本不再弹窗；重启应用可再次提示 */
    private String ignoredVersion = "";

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
                detectHelperState(detail);
                refresh();
            } else if (BridgeService.ACTION_STATUS.equals(action)) {
                String s = intent.getStringExtra(BridgeService.EXTRA_STATUS);
                if (s != null) {
                    if (s.startsWith("state:")) {
                        // 轻量状态回报：解析后刷新指标，但不写入日志，避免每次回到界面刷屏
                        if (s.contains("root=true")) rootState = 1;
                        else if (s.contains("root=false") && rootState == 0) rootState = -1;
                        helperStarted = s.contains("helper=true");
                    } else {
                        appendLog(s);
                        detectRootState(s);
                        detectHelperState(s);
                    }
                }
                refresh();
            }
        }
    };

    private void detectHelperState(String s) {
        if (s == null) return;
        if (s.startsWith("helper started") || s.contains("桥接就绪")) helperStarted = true;
        else if (s.startsWith("helper failed") || s.startsWith("touchlined deploy failed")) helperStarted = false;
    }

    /** 更新回调：同时驱动主卡与更新弹窗；检查到新版自动弹窗（同一版本忽略后不重复打扰）。 */
    private final UpdateManager.Listener updateListener = (phase, detail, percent) -> runOnUiThread(() -> {
        tvUpdateStatus.setText(detail);
        if (updateDialog != null && updateDialog.isShowing()) updateDialog.render(phase, detail, percent);
        switch (phase) {
            case "checking":
                btnCheckUpdate.setEnabled(false);
                barDownload.setVisibility(View.GONE);
                break;
            case "available":
                btnCheckUpdate.setEnabled(true);
                barDownload.setVisibility(View.GONE);
                maybeShowUpdateDialog();
                break;
            case "none":
                btnCheckUpdate.setEnabled(true);
                barDownload.setVisibility(View.GONE);
                break;
            case "speed":
                tvProxyResult.setText(detail);
                break;
            case "downloading":
                barDownload.setVisibility(View.VISIBLE);
                barDownload.setProgress(Math.max(0, percent));
                btnCheckUpdate.setEnabled(false);
                break;
            case "downloaded":
                barDownload.setVisibility(View.GONE);
                btnCheckUpdate.setEnabled(true);
                break;
            case "error":
                btnCheckUpdate.setEnabled(true);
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
        tvConnPill = findViewById(R.id.tvConnPill);
        tvAboutVer = findViewById(R.id.tvAboutVer);
        tvDiag = findViewById(R.id.tvDiag);

        update = new UpdateManager(this);
        updateDialog = new UpdateDialog(this, update, this::installUpdate);
        updateDialog.setOnLater(() -> ignoredVersion = update.getCandidateVersion());
        tvCurVersion = findViewById(R.id.tvCurVersion);
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus);
        tvProxyResult = findViewById(R.id.tvProxyResult);
        barDownload = findViewById(R.id.barDownload);
        btnCheckUpdate = findViewById(R.id.btnCheckUpdate);
        btnTestProxy = findViewById(R.id.btnTestProxy);
        btnSaveProxy = findViewById(R.id.btnSaveProxy);
        rgProxy = findViewById(R.id.rgProxy);
        etProxyUrl = findViewById(R.id.etProxyUrl);

        String ver = update.currentVersion();
        tvVersion.setText("版本 " + ver + " · TLP/1 + AOA");
        tvAboutVer.setText("版本 " + ver + " · Android " + Build.VERSION.RELEASE);
        tvCurVersion.setText("v" + ver);
        tvAbi.setText("ABI: " + (Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown")
                + "\nAndroid " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");

        appendLog("伴侣应用已启动");
        appendLog("用途：root 授权 + AOA 免调试传输 + 内核驱动触控桥接");
        appendLog("点「启动桥接」查看分步进度；root 授权请在弹窗中点允许");

        // 固定端口（Root 免配对直连，独立按钮）
        portManager = new AdbPortManager();
        tvPortStatus = findViewById(R.id.tvPortStatus);
        tvPortInfo = findViewById(R.id.tvPortInfo);
        btnPortEnable = findViewById(R.id.btnPortEnable);
        btnPortRestore = findViewById(R.id.btnPortRestore);
        btnPortEnable.setOnClickListener(v -> operateFixedPort(true));
        btnPortRestore.setOnClickListener(v -> operateFixedPort(false));
        refreshPortStatusAsync();

        findViewById(R.id.btnStart).setOnClickListener(v -> startBridge());
        findViewById(R.id.btnRoot).setOnClickListener(v -> testRoot());
        findViewById(R.id.btnClear).setOnClickListener(v -> { log.setLength(0); tvLog.setText(""); });
        ((Button) findViewById(R.id.btnDiag)).setOnClickListener(v -> runDiagnostics());

        btnCheckUpdate.setOnClickListener(v -> update.check(updateListener));
        btnTestProxy.setOnClickListener(v -> {
            tvProxyResult.setText("测速中…");
            update.testSpeed(updateListener);
        });
        btnSaveProxy.setOnClickListener(v -> {
            update.setCustomUrl(etProxyUrl.getText().toString().trim());
            applyProxyMode();
            appendLog("[更新] 已保存更新通道：" + update.getModeLabel());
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

        int removed = update.cleanupStale();
        if (removed > 0) appendLog("[更新] 已清理 " + removed + " 个过期更新包");
        update.check(updateListener);
    }

    private void maybeShowUpdateDialog() {
        String latest = update.getCandidateVersion();
        if (latest.isEmpty() || latest.equals(ignoredVersion)) return;
        if (!updateDialog.isShowing()) updateDialog.show();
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
        // 轻量查询桥接服务当前状态（不触发 su 授权），避免刚进界面一直显示「未检测」
        Intent q = new Intent(this, BridgeService.class);
        q.setAction(BridgeService.ACTION_QUERY);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(q);
        else startService(q);
        refresh();
    }

    @Override
    protected void onPause() {
        try { unregisterReceiver(statusReceiver); } catch (IllegalArgumentException ignored) {}
        super.onPause();
    }

    /** 固定端口操作：enable=true 开启 5555，false 恢复默认。全部在子线程执行，UI 回主线程刷新。 */
    private void operateFixedPort(final boolean enable) {
        final Button active = enable ? btnPortEnable : btnPortRestore;
        final Button other = enable ? btnPortRestore : btnPortEnable;
        active.setEnabled(false);
        other.setEnabled(false);
        appendLog(enable ? "—— 开启固定端口 5555（root）——" : "—— 恢复 ADB 默认端口 ——");
        tvPortStatus.setText(enable ? "◌ 正在开启…（如需授权请在弹窗点允许）" : "◌ 正在恢复…");
        tvPortStatus.setTextColor(0xFFFFC36B);
        pool.execute(() -> {
            final AdbPortManager.Result r = enable ? portManager.enable(20000) : portManager.restore(20000);
            runOnUiThread(() -> {
                active.setEnabled(true);
                other.setEnabled(true);
                appendLog("[固定端口] " + r.message + (r.ip.isEmpty() ? "" : " · 本机 IP " + r.ip));
                Toast.makeText(this, r.message, r.ok ? Toast.LENGTH_LONG : Toast.LENGTH_LONG).show();
                applyPortStatus(r.ok, enable, r.ip, r.message);
            });
        });
    }

    /** 异步刷新固定端口状态（读运行时属性 + 本机 IP），不阻塞 UI、不主动触发 su 授权。 */
    private void refreshPortStatusAsync() {
        pool.execute(() -> {
            final String port = portManager.currentPort();
            final String ip = portManager.localIp();
            runOnUiThread(() -> {
                boolean on = String.valueOf(AdbPortManager.FIXED_PORT).equals(port);
                applyPortStatus(on, on, ip, on ? "固定端口已开启" : "");
            });
        });
    }

    /** 根据状态刷新固定端口卡片文案。 */
    private void applyPortStatus(boolean ok, boolean enabled, String ip, String message) {
        if (enabled) {
            tvPortStatus.setText(ok ? "● 固定端口已开启 · 5555" : "○ 未开启 / 设置未生效");
            tvPortStatus.setTextColor(ok ? 0xFF4FCEA6 : 0xFFFFC36B);
            tvPortInfo.setText(ok
                    ? "电脑端：无线/局域网 → 填 IP " + (ip.isEmpty() ? "（本机 IP 未获取）" : ip) + " · 端口 5555 → 连接\n本机 IP：" + (ip.isEmpty() ? "未获取" : ip)
                    : (message.isEmpty() ? "点「开启固定端口」，root 授权后即可免配对直连。" : message));
        } else {
            tvPortStatus.setText(ok ? "○ 已恢复默认 · 仅 USB 调试" : "◌ 未开启");
            tvPortStatus.setTextColor(0xFF748095);
            tvPortInfo.setText("电脑端填下面的 IP，端口 5555，即可免配对直连。\n本机 IP：" + (ip.isEmpty() ? "未获取" : ip));
        }
    }

    /** 连通性自检：Root / AOA / touchlined / 更新通道 四项 */
    private void runDiagnostics() {
        tvDiag.setText("自检中…");
        Button b = (Button) findViewById(R.id.btnDiag);
        b.setEnabled(false);
        pool.execute(() -> {
            StringBuilder sb = new StringBuilder();
            // 1. Root
            boolean root = checkRoot();
            sb.append(root ? "● Root     已授权 (uid=0)\n" : "○ Root     未授权 / 不可用\n");
            // 2. AOA
            UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
            boolean aoa = usb != null && usb.getAccessoryList() != null && usb.getAccessoryList().length > 0;
            sb.append(aoa ? "● AOA      配件已连接\n" : "○ AOA      等待电脑接入配件模式\n");
            // 3. touchlined
            boolean helperDeployed = false;
            try {
                Process p = Runtime.getRuntime().exec(new String[]{"su", "-c", "test -x /data/local/tmp/touchline/touchlined && echo yes"});
                BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()));
                String line;
                StringBuilder out = new StringBuilder();
                while ((line = r.readLine()) != null) out.append(line);
                helperDeployed = out.toString().contains("yes");
            } catch (Exception ignored) {}
            final boolean helperResult = helperDeployed;
            sb.append(helperResult ? "● 触控桥   touchlined 已部署\n" : "○ 触控桥   未部署（需 Root 后启动桥接）\n");
            // 4. 更新通道
            sb.append("◈ 通道     " + update.getModeLabel());
            final String result = sb.toString();
            runOnUiThread(() -> {
                tvDiag.setText(result);
                rootState = root ? 1 : -1;
                helperStarted = helperResult;
                b.setEnabled(true);
                refresh();
                appendLog("[自检] 连通性自检完成");
            });
        });
    }

    private boolean checkRoot() {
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
            boolean done = proc.waitFor(8, TimeUnit.SECONDS);
            if (!done) return false;
            reader.join(300);
            return sb.toString().contains("uid=0");
        } catch (Exception e) {
            return false;
        } finally {
            if (p != null) try { p.destroy(); } catch (Exception ignored) {}
        }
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
            final boolean ok = checkRootLong(20);
            final String d = ok ? "uid=0(root)" : "等待授权超时或未授权";
            runOnUiThread(() -> {
                rootState = ok ? 1 : -1;
                appendLog(ok ? "Root 已授权: " + d : "Root 不可用: " + d);
                refresh();
            });
        }, "tl-root-test").start();
    }

    private boolean checkRootLong(int seconds) {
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
            boolean done = proc.waitFor(seconds, TimeUnit.SECONDS);
            if (!done) return false;
            reader.join(300);
            return sb.toString().contains("uid=0");
        } catch (Exception e) {
            return false;
        } finally {
            if (p != null) try { p.destroy(); } catch (Exception ignored) {}
        }
    }

    private void refresh() {
        if (rootState == 1) {
            tvRoot.setText("● 已授权");
            tvRoot.setTextColor(0xFF4FCEA6);
        } else if (rootState == -1) {
            tvRoot.setText("○ 未授权");
            tvRoot.setTextColor(0xFFFF7D78);
        } else {
            tvRoot.setText("◌ 未检测");
            tvRoot.setTextColor(0xFF748095);
        }
        UsbManager usb = (UsbManager) getSystemService(USB_SERVICE);
        boolean aoa = usb != null && usb.getAccessoryList() != null && usb.getAccessoryList().length > 0;
        tvAoa.setText(aoa ? "● 已连接" : "○ 等待连接");
        tvAoa.setTextColor(aoa ? 0xFF4FCEA6 : 0xFF748095);
        if (helperStarted) {
            tvHelper.setText("● 已就绪");
            tvHelper.setTextColor(0xFF4FCEA6);
        } else {
            tvHelper.setText(rootState == 1 ? "◌ 待部署" : "○ 需 root");
            tvHelper.setTextColor(rootState == 1 ? 0xFFFFC36B : 0xFF748095);
        }
        if (aoa) {
            tvConnPill.setText("● 已连接 · AOA");
            tvConnPill.setTextColor(0xFF4FCEA6);
        } else {
            tvConnPill.setText("○ 等待电脑连接");
            tvConnPill.setTextColor(0xFF748095);
        }
    }

    private void appendLog(String s) {
        String line = "[" + timeFmt.format(new Date()) + "] " + s;
        log.append(line).append('\n');
        if (tvLog != null) tvLog.setText(log.toString());
    }
}
