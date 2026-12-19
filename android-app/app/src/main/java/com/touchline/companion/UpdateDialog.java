package com.touchline.companion;

import android.app.Dialog;
import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * 更新弹窗：对标桌面端 UpdateDialog。
 * 检查到新版本自动弹出，弹窗内完成「下载 → 安装」全流程，
 * 显示版本跃迁、下载通道、更新说明与实时进度。
 */
public class UpdateDialog extends Dialog {
    private final UpdateManager update;
    private final OnInstallListener installListener;
    private TextView tvCur, tvLatest, tvProxy, tvLive, tvNotes, tvStatus, tvPercent;
    private ProgressBar bar;
    private View progressWrap;
    private Button btnLater, btnAction;

    private String latest = "";
    private String phase = "idle";
    private boolean actionIsInstall = false;
    private Runnable onLater;

    public interface OnInstallListener {
        void onInstall();
    }

    public UpdateDialog(Context context, UpdateManager update, OnInstallListener installListener) {
        super(context);
        this.update = update;
        this.installListener = installListener;
    }

    /** 点「稍后再说」或关闭时回调，用于本次会话记账、避免重复打扰 */
    public void setOnLater(Runnable r) { this.onLater = r; }
    private void later() {
        if (onLater != null) onLater.run();
        dismiss();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        setContentView(R.layout.dialog_update);
        setCancelable(false);
        if (getWindow() != null) {
            getWindow().setBackgroundDrawableResource(android.R.color.transparent);
            getWindow().setDimAmount(0.68f);
        }

        tvCur = findViewById(R.id.udCur);
        tvLatest = findViewById(R.id.udLatest);
        tvProxy = findViewById(R.id.udProxy);
        tvLive = findViewById(R.id.udLive);
        tvNotes = findViewById(R.id.udNotes);
        tvStatus = findViewById(R.id.udStatus);
        tvPercent = findViewById(R.id.udPercent);
        bar = findViewById(R.id.udBar);
        progressWrap = findViewById(R.id.udProgressWrap);
        btnLater = findViewById(R.id.udLater);
        btnAction = findViewById(R.id.udAction);

        tvCur.setText("v" + update.currentVersion());
        latest = update.getCandidateVersion();
        tvLatest.setText("v" + (latest.isEmpty() ? "—" : latest));
        tvProxy.setText(update.getModeLabel());

        String notes = compactNotes(update.getLatestNotes());
        if (!notes.isEmpty()) {
            tvNotes.setText(notes);
            tvNotes.setVisibility(View.VISIBLE);
        }

        findViewById(R.id.udClose).setOnClickListener(v -> later());
        btnLater.setOnClickListener(v -> later());
        btnAction.setOnClickListener(v -> {
            if (actionIsInstall) {
                if (installListener != null) installListener.onInstall();
            } else {
                update.download(UpdateDialog.this.listenerBridge);
            }
        });
    }

    /** 把发行说明压成简洁多行文本 */
    private static String compactNotes(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        int lines = 0;
        for (String line : raw.split("\n")) {
            String s = line.replaceAll("^\\s*[-*#]+\\s*", "").replace("**", "").trim();
            if (s.isEmpty() || s.startsWith("http")) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append("· ").append(s);
            if (++lines >= 8) break;
        }
        return sb.toString();
    }

    /** 由 MainActivity 的更新回调统一驱动弹窗状态；强制切主线程，防止子线程碰 UI 崩溃 */
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final UpdateManager.Listener listenerBridge = (p, detail, percent) ->
            uiHandler.post(() -> render(p, detail, percent));

    public void render(String p, String detail, int percent) {
        this.phase = p;
        // 下载进度详情（含字节数/速度）在弹窗内同步显示
        tvStatus.setText(detail);
        switch (p) {
            case "downloading":
                progressWrap.setVisibility(View.VISIBLE);
                bar.setProgress(Math.max(0, Math.min(100, percent)));
                tvPercent.setText(Math.max(0, Math.min(100, percent)) + "%");
                tvLive.setVisibility(View.VISIBLE);
                actionIsInstall = false;
                btnAction.setText("下载中 " + Math.max(0, percent) + "%");
                btnAction.setEnabled(false);
                break;
            case "downloaded":
                progressWrap.setVisibility(View.GONE);
                tvLive.setVisibility(View.GONE);
                actionIsInstall = true;
                btnAction.setText("安装并重启");
                btnAction.setEnabled(true);
                break;
            case "error":
                progressWrap.setVisibility(View.GONE);
                tvLive.setVisibility(View.GONE);
                actionIsInstall = false;
                btnAction.setText("重试下载");
                btnAction.setEnabled(true);
                break;
            case "available":
                actionIsInstall = false;
                btnAction.setText("立即更新");
                btnAction.setEnabled(true);
                break;
            default:
                break;
        }
    }
}
