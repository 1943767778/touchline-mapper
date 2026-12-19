/*
 * touchlined — Touchline 安卓端根权限桥接器（TLP/1）
 *
 * 运行方式（PC 端通过 adb 启动）：
 *   adb shell su -c /data/local/tmp/touchline/touchlined
 *
 * 职责：
 *   1. 复刻《驱动对接例子.h》初始化的驱动 fd 获取流程（MY_CALL + /proc/self/fd 回退）
 *   2. 通过 TOUCH_INIT / TOUCH_DOWN / TOUCH_UP 向 TwT 驱动注入真实触点
 *   3. 在 stdin/stdout 上使用自研 TLP/1 二进制帧与 PC 通信
 *      stdout 只写二进制帧；所有人类可读日志写到 stderr
 *
 * 说明：参考头文件未暴露独立的 TOUCH_MOVE，连续滑动通过重复 TOUCH_DOWN 更新坐标实现，
 *       移动帧统一标记为 MOVE 命令，便于 PC 端日志与延迟统计。
 */
#include "driver_abi.h"

#include <atomic>
#include <cerrno>
#include <csignal>
#include <cstdarg>
#include <cstdlib>
#include <string>
#include <vector>

namespace {

constexpr uint8_t TLP_VERSION = 1;
constexpr size_t TLP_HEADER_SIZE = 24;
constexpr size_t TLP_MAX_PAYLOAD = 8192;

/* TLP/1 消息类型 */
enum MessageType : uint8_t {
    MSG_HELLO = 1,
    MSG_HELLO_ACK = 2,
    MSG_TOUCH_DOWN = 3,
    MSG_TOUCH_MOVE = 4,
    MSG_TOUCH_UP = 5,
    MSG_TOUCH_INIT = 6,
    MSG_PING = 7,
    MSG_PONG = 8,
    MSG_LOG = 9,
    MSG_ERROR = 10,
    MSG_PROBE = 11,
    MSG_PROBE_RESULT = 12,
    MSG_ACK = 13,
};

/* TLP/1 flags */
constexpr uint16_t FLAG_DRIVER_FD = 1u << 0;
constexpr uint16_t FLAG_OK = 1u << 1;
constexpr uint16_t FLAG_ROOT = 1u << 2;
constexpr uint16_t FLAG_TOUCH_READY = 1u << 3;

std::atomic<bool> g_running{true};
int g_driver_fd = -1;
bool g_touch_ready = false;
int g_touch_mode = -1;
constexpr const char *HELPER_VERSION = "1.0.0";

void on_signal(int)
{
    g_running = false;
}

void log_stderr(const char *level, const char *fmt, ...)
{
    char buf[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof(buf), fmt, ap);
    va_end(ap);
    fprintf(stderr, "[touchlined][%s] %s\n", level, buf);
    fflush(stderr);
}

void put_u16(std::vector<uint8_t> &b, uint16_t v)
{
    b.push_back(static_cast<uint8_t>(v & 0xff));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xff));
}

void put_u32(std::vector<uint8_t> &b, uint32_t v)
{
    b.push_back(static_cast<uint8_t>(v & 0xff));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xff));
    b.push_back(static_cast<uint8_t>((v >> 16) & 0xff));
    b.push_back(static_cast<uint8_t>((v >> 24) & 0xff));
}

bool write_all(int fd, const uint8_t *data, size_t len)
{
    size_t off = 0;
    while (off < len && g_running.load()) {
        ssize_t n = write(fd, data + off, len - off);
        if (n < 0) {
            if (errno == EINTR)
                continue;
            return false;
        }
        off += static_cast<size_t>(n);
    }
    return off == len;
}

void send_frame(uint8_t type, uint16_t flags, uint32_t seq, int32_t x, int32_t y,
                const std::string &payload = std::string())
{
    const size_t plen = payload.size() > TLP_MAX_PAYLOAD ? TLP_MAX_PAYLOAD : payload.size();
    std::vector<uint8_t> out;
    out.reserve(TLP_HEADER_SIZE + plen);
    out.push_back('T');
    out.push_back('L');
    out.push_back('P');
    out.push_back('1');
    out.push_back(TLP_VERSION);
    out.push_back(type);
    put_u16(out, flags);
    put_u32(out, seq);
    put_u32(out, static_cast<uint32_t>(x));
    put_u32(out, static_cast<uint32_t>(y));
    put_u16(out, static_cast<uint16_t>(plen));
    put_u16(out, 0);
    out.insert(out.end(), payload.begin(), payload.begin() + static_cast<long>(plen));
    if (!write_all(STDOUT_FILENO, out.data(), out.size()))
        g_running = false;
}

void send_ack(uint32_t seq, bool ok, int err, const std::string &message)
{
    send_frame(MSG_ACK, ok ? FLAG_OK : 0, seq, err, 0, message);
}

uint16_t read_u16(const uint8_t *p)
{
    return static_cast<uint16_t>(p[0] | (p[1] << 8));
}

uint32_t read_u32(const uint8_t *p)
{
    return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}

bool read_exact(int fd, uint8_t *buf, size_t len)
{
    size_t off = 0;
    while (off < len && g_running.load()) {
        ssize_t n = read(fd, buf + off, len - off);
        if (n == 0)
            return false;
        if (n < 0) {
            if (errno == EINTR)
                continue;
            return false;
        }
        off += static_cast<size_t>(n);
    }
    return off == len;
}

bool is_root()
{
    return geteuid() == 0;
}

int extract_slot(uint16_t flags)
{
    return static_cast<int>((flags >> 8) & 0x0f);
}

void probe_driver(bool verbose)
{
    int fd = -1;
    errno = 0;
    long ret = twt_driver_call(&fd);
    if (verbose)
        log_stderr("info", "MY_CALL(0x114514,0x1919810,0x2778,&fd) ret=%ld fd=%d errno=%d(%s)",
                   ret, fd, errno, strerror(errno));
    if (fd < 0) {
        int scanned = twt_scan_driver_fd();
        if (verbose)
            log_stderr("info", "/proc/self/fd scan anon_inode:TwT_driver -> %d", scanned);
        if (scanned >= 0)
            fd = scanned;
    }
    if (fd >= 0) {
        if (g_driver_fd >= 0 && g_driver_fd != fd)
            close(g_driver_fd);
        g_driver_fd = fd;
        if (verbose)
            log_stderr("ok", "driver fd ready: %d", g_driver_fd);
    } else {
        if (verbose)
            log_stderr("warn", "TwT_driver not found (MY_CALL and /proc scan both failed)");
    }
}

std::string build_probe_report()
{
    char buf[1024];
    snprintf(buf, sizeof(buf),
             "helper=touchlined %s\n"
             "abi=%s\n"
             "uid=%d euid=%d root=%s\n"
             "driver_fd=%d\n"
             "driver_found=%s\n"
             "touch_ready=%s\n"
             "touch_mode=%d\n"
             "pid=%d",
             HELPER_VERSION,
#if defined(__aarch64__)
             "arm64-v8a",
#else
             "host-test",
#endif
             static_cast<int>(getuid()), static_cast<int>(geteuid()), is_root() ? "yes" : "no",
             g_driver_fd, g_driver_fd >= 0 ? "yes" : "no",
             g_touch_ready ? "yes" : "no", g_touch_mode,
             static_cast<int>(getpid()));
    return std::string(buf);
}

bool init_touch(int mode, std::string &message)
{
    if (mode < 0 || mode > 1) {
        message = "仅支持触摸模式 0 或 1";
        return false;
    }
    if (g_driver_fd < 0) {
        message = "TwT_driver 未连接";
        errno = ENODEV;
        return false;
    }
    touch_event_base teb{};
    teb.slot = mode;
    teb.x = 0;
    teb.y = 0;
    errno = 0;
    int rc = ioctl(g_driver_fd, TOUCH_INIT, &teb);
    if (rc != 0) {
        if (errno == EALREADY) {
            g_touch_ready = true;
            g_touch_mode = mode;
            message = "触摸已开启（EALREADY），沿用当前模式";
            log_stderr("info", "TOUCH_INIT mode=%d -> EALREADY, treat as ready", mode);
            return true;
        }
        int e = errno;
        message = std::string("TOUCH_INIT 失败: ") + strerror(e);
        log_stderr("error", "TOUCH_INIT mode=%d failed errno=%d(%s)", mode, e, strerror(e));
        errno = e;
        return false;
    }
    g_touch_ready = true;
    g_touch_mode = mode;
    message = "触摸初始化成功，模式 " + std::to_string(mode);
    log_stderr("ok", "TOUCH_INIT mode=%d ok, touch_ready=1", mode);
    return true;
}

void handle_touch(uint8_t type, uint16_t flags, uint32_t seq, int32_t x, int32_t y)
{
    const int slot = extract_slot(flags);
    if (g_driver_fd < 0) {
        send_ack(seq, false, ENODEV, "TwT_driver 未连接");
        return;
    }
    if (type != MSG_TOUCH_UP && !g_touch_ready) {
        send_ack(seq, false, EPERM, "触摸尚未初始化，请先执行 TOUCH_INIT");
        return;
    }
    touch_event_base teb{};
    teb.slot = slot;
    teb.x = x;
    teb.y = y;
    int cmd = type == MSG_TOUCH_UP ? TOUCH_UP : TOUCH_DOWN;
    errno = 0;
    int rc = ioctl(g_driver_fd, cmd, &teb);
    if (rc != 0) {
        int e = errno;
        send_ack(seq, false, e, std::string(type == MSG_TOUCH_UP ? "TOUCH_UP" : "TOUCH_DOWN") +
                                  " 失败: " + strerror(e));
        log_stderr("error", "ioctl %s slot=%d x=%d y=%d errno=%d(%s)",
                   type == MSG_TOUCH_UP ? "TOUCH_UP" : "TOUCH_DOWN", slot, x, y, e, strerror(e));
        return;
    }
    send_ack(seq, true, 0, type == MSG_TOUCH_UP ? "up" : (type == MSG_TOUCH_MOVE ? "move" : "down"));
}

void handle_frame(uint8_t type, uint16_t flags, uint32_t seq, int32_t x, int32_t y,
                  const std::string &payload)
{
    switch (type) {
    case MSG_HELLO: {
        uint16_t reply_flags = 0;
        if (g_driver_fd >= 0)
            reply_flags |= FLAG_DRIVER_FD;
        if (is_root())
            reply_flags |= FLAG_ROOT;
        if (g_touch_ready)
            reply_flags |= FLAG_TOUCH_READY;
        std::string info = std::string("touchlined ") + HELPER_VERSION + "; abi=" +
#if defined(__aarch64__)
                           "arm64-v8a"
#else
                           "host-test"
#endif
                           + "; pid=" + std::to_string(getpid());
        send_frame(MSG_HELLO_ACK, reply_flags, seq, g_driver_fd, 0, info);
        log_stderr("info", "HELLO seq=%u -> ack driver_fd=%d root=%d", seq, g_driver_fd, is_root() ? 1 : 0);
        break;
    }
    case MSG_PING:
        send_frame(MSG_PONG, FLAG_OK, seq, 0, 0);
        break;
    case MSG_PROBE:
        probe_driver(true);
        send_frame(MSG_PROBE_RESULT,
                   (g_driver_fd >= 0 ? FLAG_DRIVER_FD : 0) | (is_root() ? FLAG_ROOT : 0) |
                       (g_touch_ready ? FLAG_TOUCH_READY : 0),
                   seq, g_driver_fd, 0, build_probe_report());
        break;
    case MSG_TOUCH_INIT: {
        std::string msg;
        bool ok = init_touch(x, msg);
        send_ack(seq, ok, ok ? 0 : errno, msg);
        break;
    }
    case MSG_TOUCH_DOWN:
    case MSG_TOUCH_MOVE:
    case MSG_TOUCH_UP:
        handle_touch(type, flags, seq, x, y);
        break;
    case MSG_LOG:
        log_stderr("info", "%s", payload.c_str());
        break;
    default:
        send_frame(MSG_ERROR, 0, seq, 0, 0, "未知消息类型: " + std::to_string(type));
        log_stderr("warn", "unknown message type=%u seq=%u", type, seq);
        break;
    }
}

} // namespace

int main()
{
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    signal(SIGPIPE, SIG_IGN);

    log_stderr("info", "touchlined %s starting, uid=%d euid=%d", HELPER_VERSION,
               static_cast<int>(getuid()), static_cast<int>(geteuid()));
    probe_driver(true);

    uint8_t header[TLP_HEADER_SIZE];
    while (g_running.load()) {
        if (!read_exact(STDIN_FILENO, header, TLP_HEADER_SIZE))
            break;
        if (memcmp(header, "TLP1", 4) != 0) {
            log_stderr("warn", "bad magic, closing stream");
            break;
        }
        if (header[4] != TLP_VERSION) {
            log_stderr("warn", "unsupported protocol version %u", header[4]);
            break;
        }
        const uint8_t type = header[5];
        const uint16_t flags = read_u16(header + 6);
        const uint32_t seq = read_u32(header + 8);
        const int32_t x = static_cast<int32_t>(read_u32(header + 12));
        const int32_t y = static_cast<int32_t>(read_u32(header + 16));
        const uint16_t plen = read_u16(header + 20);
        if (plen > TLP_MAX_PAYLOAD) {
            log_stderr("warn", "payload too large: %u", plen);
            break;
        }
        std::string payload;
        if (plen > 0) {
            payload.resize(plen);
            if (!read_exact(STDIN_FILENO, reinterpret_cast<uint8_t *>(payload.data()), plen))
                break;
        }
        handle_frame(type, flags, seq, x, y, payload);
    }

    log_stderr("info", "touchlined exiting");
    if (g_driver_fd >= 0)
        close(g_driver_fd);
    return 0;
}
