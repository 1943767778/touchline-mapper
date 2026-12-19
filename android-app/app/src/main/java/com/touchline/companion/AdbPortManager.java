package com.touchline.companion;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.concurrent.TimeUnit;

/**
 * 固定 ADB TCP 端口管理（利用 Root，绝不改动分区）。
 *
 * <p>原理：仅设置 Android 运行时属性 {@code service.adb.tcp.port} 并重启 adbd。
 * 该属性存在于 property 服务的内存中，不写入 /system、不写 persist.* 前缀、
 * 不 remount、不改任何分区文件。手机重启后属性自动回到默认（不监听 TCP），
 * 因此天然安全、可恢复，非常适合临时 Root 环境。</p>
 *
 * <p>恢复：把属性设回 0 并重启 adbd，即回到"仅 USB 调试"默认状态。</p>
 */
public final class AdbPortManager {
    /** 固定的无线调试端口，与配对端口无关，恒定不变。 */
    public static final int FIXED_PORT = 5555;

    public static final class Result {
        public final boolean ok;
        public final String message;
        public final String ip;

        Result(boolean ok, String message, String ip) {
            this.ok = ok;
            this.message = message;
            this.ip = ip;
        }
    }

    /** 检测 Root 是否可用（uid=0）。带超时，避免临时 Root 授权弹窗卡死。 */
    public boolean hasRoot(long timeoutMs) {
        Process p = null;
        try {
            p = Runtime.getRuntime().exec(new String[]{"su", "-c", "id"});
            final Process proc = p;
            final StringBuilder sb = new StringBuilder();
            BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()));
            Thread reader = new Thread(() -> {
                String line;
                try { while ((line = r.readLine()) != null) sb.append(line); }
                catch (Exception ignored) {}
            });
            reader.setDaemon(true);
            reader.start();
            if (!proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) return false;
            reader.join(300);
            return sb.toString().contains("uid=0");
        } catch (Exception e) {
            return false;
        } finally {
            if (p != null) try { p.destroy(); } catch (Exception ignored) {}
        }
    }

    /**
     * 开启固定端口：setprop service.adb.tcp.port 5555 + 重启 adbd。
     * 只改运行时属性，不动分区、不写持久属性。
     */
    public Result enable(long timeoutMs) {
        if (!hasRoot(timeoutMs)) {
            return new Result(false, "未获得 Root 授权，无法设置 ADB 端口", localIp());
        }
        String script = "setprop service.adb.tcp.port " + FIXED_PORT
                + "; setprop ctl.restart adbd 2>/dev/null || (stop adbd; start adbd)"
                + "; echo PORT=" + "$(getprop service.adb.tcp.port)";
        String out = su(script, timeoutMs);
        String port = currentPort();
        boolean portOk = String.valueOf(FIXED_PORT).equals(port) || out.contains("PORT=" + FIXED_PORT);
        boolean listening = isListeningLocal(FIXED_PORT);
        String ip = localIp();
        if (!portOk && !listening) {
            return new Result(false, "设置未生效：" + (out.isEmpty() ? "adbd 未响应" : out.trim()), ip);
        }
        String msg = "固定端口已开启：" + FIXED_PORT
                + (listening ? "（adbd 已监听）" : "（属性已设，若未连接请重启手机后再试）");
        return new Result(true, msg, ip);
    }

    /** 恢复默认：属性设回 0 + 重启 adbd，回到"仅 USB 调试"。 */
    public Result restore(long timeoutMs) {
        if (!hasRoot(timeoutMs)) {
            return new Result(false, "未获得 Root 授权，无法恢复", localIp());
        }
        String script = "setprop service.adb.tcp.port 0"
                + "; setprop ctl.restart adbd 2>/dev/null || (stop adbd; start adbd)"
                + "; echo PORT=$(getprop service.adb.tcp.port)";
        String out = su(script, timeoutMs);
        String port = currentPort();
        boolean restored = "0".equals(port) || port.isEmpty() || out.contains("PORT=0");
        return new Result(restored,
                restored ? "已恢复默认：关闭固定端口，回到仅 USB 调试" : "恢复命令已执行，当前属性=" + (port.isEmpty() ? "未设置" : port),
                localIp());
    }

    /** 读取当前 service.adb.tcp.port 属性；未设置返回空串。 */
    public String currentPort() {
        String out = su("getprop service.adb.tcp.port", 5000).trim();
        return out.matches("\\d+") ? out : "";
    }

    /** 本机 TCP 端口是否有进程监听（连 127.0.0.1 探测，判断 adbd 是否起来）。 */
    private boolean isListeningLocal(int port) {
        java.net.Socket s = new java.net.Socket();
        try {
            s.connect(new java.net.InetSocketAddress("127.0.0.1", port), 800);
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    /** 读取本机局域网 IPv4（纯 Java 枚举网卡，无需任何权限）。 */
    public String localIp() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            String fallback = "";
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (!(a instanceof Inet4Address)) continue;
                    String ip = a.getHostAddress();
                    if (ip.startsWith("127.")) continue;
                    // 优先常见私网地址段
                    if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.matches("172\\.(1[6-9]|2\\d|3[01])\\..*")) {
                        return ip;
                    }
                    if (fallback.isEmpty()) fallback = ip;
                }
            }
            return fallback;
        } catch (Exception e) {
            return "";
        }
    }

    /** 以 root 执行单条 shell 命令并收集 stdout，带超时。 */
    private String su(String command, long timeoutMs) {
        Process p = null;
        try {
            p = Runtime.getRuntime().exec(new String[]{"su", "-c", command});
            final Process proc = p;
            final StringBuilder sb = new StringBuilder();
            BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()));
            Thread reader = new Thread(() -> {
                String line;
                try { while ((line = r.readLine()) != null) sb.append(line).append('\n'); }
                catch (Exception ignored) {}
            });
            reader.setDaemon(true);
            reader.start();
            if (!proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                proc.destroy();
                return sb.toString();
            }
            reader.join(300);
            return sb.toString();
        } catch (Exception e) {
            return "";
        } finally {
            if (p != null) try { p.destroy(); } catch (Exception ignored) {}
        }
    }
}
