/*
 * driver_abi.h — TwT 内核驱动触控 ABI（节选自用户提供的《驱动对接例子.h》）
 *
 * 这里只保留 Touchline 映射器实际使用的部分：
 *   - MY_CALL 直接通过 reboot 系统调用号进入驱动获取 anon fd
 *   - /proc/self/fd 回退扫描 anon_inode:TwT_driver
 *   - TOUCH_INIT / TOUCH_DOWN / TOUCH_UP 三个 ioctl
 *
 * 其余内存读写、断点、UDP 抓包等接口与本产品无关，未包含。
 */
#pragma once

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/input.h>
#include <sys/ioctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#define TWT_MARK 'T'
#define TOUCH_INIT _IOW(TWT_MARK, 6, touch_event_base)
#define TOUCH_DOWN _IOW(TWT_MARK, 7, touch_event_base)
#define TOUCH_UP   _IOW(TWT_MARK, 8, touch_event_base)

struct touch_event_base {
    int slot;
    int x;
    int y;
};

/*
 * 原头文件中的 MY_CALL(magic1, magic2, cmd, arg)：
 * 通过 __NR_reboot 的 svc #0 携带四个参数进入内核驱动，arg 传 &fd，
 * 驱动把分配好的 anon fd 写回该地址。这里保持一致，并额外返回原始返回值用于日志。
 */
static inline long twt_driver_call(int *fd_out)
{
#if defined(__aarch64__) && !defined(TOUCHLINE_HOST_TEST)
    long _ret;
    register long _x0 __asm__("x0") = (long)0x114514;
    register long _x1 __asm__("x1") = (long)0x1919810;
    register long _x2 __asm__("x2") = (long)0x2778;
    register long _x3 __asm__("x3") = (long)fd_out;
    register long _nr __asm__("x8") = __NR_reboot;
    __asm__ __volatile__(
        "svc #0"
        : "=r"(_ret)
        : "r"(_x0), "r"(_x1), "r"(_x2), "r"(_x3), "r"(_nr)
        : "memory", "cc");
    return _ret;
#else
    (void)fd_out;
    errno = ENOSYS;
    return -ENOSYS;
#endif
}

/* 与参考头文件 getFd() 相同的回退逻辑：扫描本进程 fd，寻找 anon_inode:TwT_driver */
static inline int twt_scan_driver_fd()
{
    DIR *dir = opendir("/proc/self/fd");
    if (!dir)
        return -1;
    int found = -1;
    struct dirent *entry;
    char path[PATH_MAX];
    char link[PATH_MAX];
    while ((entry = readdir(dir)) != nullptr) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0)
            continue;
        snprintf(path, sizeof(path), "/proc/self/fd/%s", entry->d_name);
        ssize_t len = readlink(path, link, sizeof(link) - 1);
        if (len <= 0)
            continue;
        link[len] = '\0';
        if (strstr(link, "TwT_driver") != nullptr && strstr(link, "anon_inode:") != nullptr) {
            found = atoi(entry->d_name);
            break;
        }
    }
    closedir(dir);
    return found;
}
