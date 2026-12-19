package com.touchline.companion;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 云更新：GitHub Releases + 前缀式代理（内置 / 自定义 / 直连），对标桌面端 electron-updater。
 * 纯 Android framework 实现，不依赖第三方库。
 */
public final class UpdateManager {
    private static final String OWNER = "1943767778";
    private static final String REPO = "touchline-mapper";
    private static final String RELEASES_API = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/releases/latest";
    private static final String BUILTIN_PROXY = "https://ghgo.de5.net/";
    private static final String PREFS = "touchline.update";
    private static final ExecutorService POOL = Executors.newCachedThreadPool();

    public interface Listener {
        /** phase: idle/checking/available/none/error/speed/downloading/downloaded/installing；percent<0 表示无进度 */
        void onState(String phase, String detail, int percent);
    }

    private final Context app;
    /** 最近一次检查到的发行说明（供更新弹窗展示） */
    private volatile String latestNotes = "";
    /** 主线程 Handler：所有 Listener 回调必须切回主线程，否则下载线程直接碰 UI 会抛 CalledFromWrongThreadException */
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public UpdateManager(Context c) {
        this.app = c.getApplicationContext();
    }

    /** 把状态回调投递到主线程执行（UI 控件只能在创建它的线程操作） */
    private void emit(final Listener l, final String phase, final String detail, final int percent) {
        if (l == null) return;
        mainHandler.post(() -> l.onState(phase, detail, percent));
    }

    /** 最近一次检查到的版本号（供更新弹窗展示） */
    public String getCandidateVersion() { return candidateVersion(); }
    /** 最近一次检查到的发行说明 */
    public String getLatestNotes() { return latestNotes; }
    /** 当前通道的可读名称，对标桌面端「下载代理」展示 */
    public String getModeLabel() {
        String m = getMode();
        if ("direct".equals(m)) return "直连 GitHub";
        if ("custom".equals(m)) return "自定义代理";
        return "内置代理 ghgo.de5.net";
    }

    /* ------------------------- 设置持久化 ------------------------- */
    private SharedPreferences prefs() {
        return app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public String getMode() {
        return prefs().getString("mode", "builtin");
    }

    public void setMode(String mode) {
        prefs().edit().putString("mode", mode).apply();
    }

    public String getCustomUrl() {
        return prefs().getString("customUrl", "");
    }

    public void setCustomUrl(String url) {
        prefs().edit().putString("customUrl", url).apply();
    }

    /** 按当前代理模式把 GitHub URL 改写成实际请求 URL（前缀式代理）。 */
    private String proxied(String url) {
        String mode = getMode();
        if ("direct".equals(mode)) return url;
        String base = "builtin".equals(mode) ? BUILTIN_PROXY : getCustomUrl();
        if (base == null || base.trim().isEmpty()) base = BUILTIN_PROXY;
        if (!base.endsWith("/")) base += "/";
        return base + url;
    }

    /* ------------------------- 版本 ------------------------- */
    public String currentVersion() {
        try {
            PackageInfo pi = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            return pi.versionName == null ? "0.0.0" : pi.versionName;
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    public static int compareVersion(String a, String b) {
        int[] pa = parse(a), pb = parse(b);
        for (int i = 0; i < 3; i++) {
            if (pa[i] > pb[i]) return 1;
            if (pa[i] < pb[i]) return -1;
        }
        return 0;
    }

    private static int[] parse(String v) {
        int[] r = new int[3];
        String s = String.valueOf(v == null ? "" : v).replaceFirst("^v", "");
        String[] parts = s.split("[.+\\-]");
        for (int i = 0; i < 3 && i < parts.length; i++) {
            try { r[i] = Integer.parseInt(parts[i]); } catch (Exception ignored) {}
        }
        return r;
    }

    /* ------------------------- 候选缓存 ------------------------- */
    private String candidateVersion() { return prefs().getString("candVersion", ""); }
    private String candidateUrl() { return prefs().getString("candUrl", ""); }
    private String candidateName() { return prefs().getString("candName", ""); }

    private void saveCandidate(String v, String url, String name) {
        prefs().edit().putString("candVersion", v).putString("candUrl", url).putString("candName", name).apply();
    }

    public boolean hasCandidate() {
        return !candidateVersion().isEmpty() && !candidateUrl().isEmpty();
    }

    /* ------------------------- 检查更新 ------------------------- */
    public void check(final Listener l) {
        POOL.execute(() -> {
            emit(l, "checking", "正在检查更新…", -1);
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(proxied(RELEASES_API)).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "Touchline-Companion-Updater/1.0");
                int code = conn.getResponseCode();
                if (code != 200) {
                    emit(l,"error", "GitHub API 返回 " + code + "，可尝试切换更新通道", -1);
                    return;
                }
                JSONObject rel = new JSONObject(readText(conn.getInputStream()));
                latestNotes = rel.optString("body", "");
                String latest = String.valueOf(rel.optString("tag_name", "")).replaceFirst("^v", "");
                JSONArray assets = rel.optJSONArray("assets");
                String url = "", name = "";
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.getJSONObject(i);
                        String n = a.optString("name", "");
                        String lower = n.toLowerCase();
                        if (lower.endsWith(".apk") && (n.contains("伴侣") || lower.contains("companion"))) {
                            url = a.optString("browser_download_url", "");
                            name = n;
                            break;
                        }
                    }
                }
                if (latest.isEmpty() || url.isEmpty()) {
                    emit(l,"error", "更新信息不完整（缺少版本号或 APK 资产）", -1);
                    return;
                }
                saveCandidate(latest, url, name);
                if (compareVersion(latest, currentVersion()) > 0) {
                    emit(l,"available", "发现新版本 v" + latest + "（当前 v" + currentVersion() + "）", -1);
                } else {
                    emit(l,"none", "已是最新 v" + currentVersion(), -1);
                }
            } catch (Exception e) {
                emit(l,"error", "检查失败：" + msg(e), -1);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    /* ------------------------- 测速 ------------------------- */
    public void testSpeed(final Listener l) {
        POOL.execute(() -> {
            String[][] channels = {
                {"builtin", BUILTIN_PROXY},
                {"direct", ""},
                {"custom", getCustomUrl()},
            };
            StringBuilder sb = new StringBuilder();
            for (String[] ch : channels) {
                if ("custom".equals(ch[0]) && (ch[1] == null || ch[1].trim().isEmpty())) continue;
                long t0 = System.currentTimeMillis();
                HttpURLConnection conn = null;
                String label = "builtin".equals(ch[0]) ? "内置" : "custom".equals(ch[0]) ? "自定义" : "直连";
                try {
                    String base = ch[1] == null ? "" : ch[1].trim();
                    if (!base.isEmpty() && !base.endsWith("/")) base += "/";
                    conn = (HttpURLConnection) new URL(base + RELEASES_API).openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    conn.setRequestProperty("Accept", "application/vnd.github+json");
                    int code = conn.getResponseCode();
                    long ms = System.currentTimeMillis() - t0;
                    sb.append(label).append(" ").append(code == 200 ? ms + "ms" : "HTTP " + code).append("  ");
                } catch (Exception e) {
                    sb.append(label).append(" 失败  ");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
            emit(l, "speed", sb.toString().trim(), -1);
        });
    }

    /* ------------------------- 下载 ------------------------- */
    public void download(final Listener l) {
        if (!hasCandidate()) {
            emit(l, "error", "请先检查更新", -1);
            return;
        }
        POOL.execute(() -> {
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream out = null;
            File part = null;
            try {
                emit(l, "downloading", "正在连接更新服务器…", 0);
                conn = (HttpURLConnection) new URL(proxied(candidateUrl())).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setRequestProperty("User-Agent", "Touchline-Companion-Updater/1.0");
                int code = conn.getResponseCode();
                if (code != 200) {
                    emit(l, "error", "下载失败：HTTP " + code, -1);
                    return;
                }
                File dir = updatesDir();
                String name = candidateName().isEmpty() ? "touchline-" + candidateVersion() + ".apk" : candidateName();
                File target = new File(dir, name);
                part = new File(dir, name + ".part");
                in = conn.getInputStream();
                out = new FileOutputStream(part);
                byte[] buf = new byte[16384];
                long total = conn.getContentLength();
                long read = 0;
                int n;
                long lastPost = 0, lastBytes = 0;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    read += n;
                    long now = System.currentTimeMillis();
                    // 每 200ms 或每 5% 才投递一次，避免下载线程高频 post 卡住主线程
                    int pct = total > 0 ? (int) (read * 100 / total) : -1;
                    boolean tick = (now - lastPost >= 200) || (total > 0 && pct >= lastBytes + 5);
                    if (tick) {
                        long speed = now > lastPost ? (read - lastBytes) * 1000 / Math.max(1, now - lastPost) : 0;
                        String detail = "已下载 " + fmtSize(read) + (total > 0 ? " / " + fmtSize(total) : "")
                                + (speed > 0 ? "  ·  " + fmtSize(speed) + "/s" : "");
                        emit(l, "downloading", detail, pct);
                        lastPost = now; lastBytes = pct >= 0 ? pct : lastBytes;
                    }
                }
                out.flush();
                out.close(); out = null;
                if (target.exists() && !target.delete()) { /* 覆盖旧包 */ }
                if (!part.renameTo(target)) {
                    emit(l, "error", "下载完成但保存失败，请检查存储空间", -1);
                    return;
                }
                part = null;
                emit(l, "downloaded", "下载完成：" + name + "（" + fmtSize(read) + "）", 100);
            } catch (Exception e) {
                emit(l, "error", "下载失败：" + msg(e), -1);
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (conn != null) conn.disconnect();
                if (part != null && part.exists()) part.delete(); // 失败清理半成品
            }
        });
    }

    /* ------------------------- 安装 ------------------------- */
    public Intent getInstallIntent() {
        File[] files = updatesDir().listFiles((d, n) -> n.toLowerCase().endsWith(".apk"));
        if (files == null || files.length == 0) return null;
        File latest = null;
        for (File f : files) {
            if (latest == null || f.lastModified() > latest.lastModified()) latest = f;
        }
        if (latest == null) return null;
        Uri uri = ApkFileProvider.uriFor(latest);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return intent;
    }

    public boolean canInstall() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return app.getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    /* ------------------------- 清理过期包 ------------------------- */
    public int cleanupStale() {
        File[] files = updatesDir().listFiles((d, n) -> n.toLowerCase().endsWith(".apk"));
        if (files == null) return 0;
        int removed = 0;
        String cur = currentVersion();
        for (File f : files) {
            String v = versionOfPackage(f.getName());
            if (!v.isEmpty() && compareVersion(cur, v) >= 0 && f.delete()) removed++;
        }
        return removed;
    }

    private static String versionOfPackage(String name) {
        Matcher m = Pattern.compile("(\\d+\\.\\d+\\.\\d+)").matcher(name == null ? "" : name);
        return m.find() ? m.group(1) : "";
    }

    private File updatesDir() {
        File dir = new File(app.getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static String readText(InputStream in) throws Exception {
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) sb.append(line).append('\n');
        r.close();
        return sb.toString();
    }

    private static String msg(Exception e) {
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.getClass().getSimpleName() : m;
    }

    /** 字节数格式化：B / KB / MB */
    private static String fmtSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format("%.1f KB", bytes / 1024.0);
        return String.format("%.1f MB", bytes / (1024.0 * 1024.0));
    }

    /** 已下载 APK 的保存目录（供界面提示「下载到哪儿了」） */
    public String getDownloadsDir() { return updatesDir().getAbsolutePath(); }
}
