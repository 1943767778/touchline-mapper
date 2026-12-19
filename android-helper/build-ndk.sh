#!/usr/bin/env bash
# 重新编译 touchlined（需要 Android NDK r27c 或更新版本）
# 用法：ANDROID_NDK_HOME=/path/to/ndk ./android-helper/build-ndk.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NDK="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
if [[ -z "$NDK" || ! -d "$NDK/toolchains/llvm/prebuilt" ]]; then
  echo "请设置 ANDROID_NDK_HOME 指向 Android NDK 目录" >&2
  exit 1
fi
BIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
mkdir -p "$ROOT/resources/bin"
"$BIN/aarch64-linux-android21-clang++" -std=c++17 -O2 -Wall -Wextra -fPIE -pie -static-libstdc++ \
  "$ROOT/android-helper/touchlined.cpp" -o "$ROOT/resources/bin/touchlined-arm64-v8a"
"$BIN/armv7a-linux-androideabi21-clang++" -std=c++17 -O2 -Wall -Wextra -fPIE -pie -static-libstdc++ \
  "$ROOT/android-helper/touchlined.cpp" -o "$ROOT/resources/bin/touchlined-armeabi-v7a"
echo "built: resources/bin/touchlined-{arm64-v8a,armeabi-v7a}"
