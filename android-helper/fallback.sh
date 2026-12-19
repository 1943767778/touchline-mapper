#!/system/bin/sh
# Touchline 回退触控桥：当 TwT 驱动不可用时，通过 root / shell 的 `input` 注入事件。
# PC 端通过 stdin 逐行发送：
#   D x y      按下 (input motionevent DOWN)
#   M x y      移动 (input motionevent MOVE)
#   U x y      抬起 (input motionevent UP)
#   T x y      轻触 (input tap)
#   K keycode  按键 (input keyevent)
#   X label    文本 (input text)
# 注意：该通道为单点触控回退，多指同时按下会互相覆盖。
while IFS=' ' read -r op a b; do
    case "$op" in
        D) input motionevent DOWN "$a" "$b" </dev/null >/dev/null 2>&1 ;;
        M) input motionevent MOVE "$a" "$b" </dev/null >/dev/null 2>&1 ;;
        U) input motionevent UP "$a" "$b" </dev/null >/dev/null 2>&1 ;;
        T) input tap "$a" "$b" </dev/null >/dev/null 2>&1 ;;
        K) input keyevent "$a" </dev/null >/dev/null 2>&1 ;;
        X) input text "$a" </dev/null >/dev/null 2>&1 ;;
        *) ;;
    esac
done
