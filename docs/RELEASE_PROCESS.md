# 发布流程 · 每次更新必须上传最新发行版

> 硬性约定：**任何代码改动（电脑端或安卓端）只要改变了可交付产物，就必须升版本号、重新构建全部产物，并把最新发行版上传到 GitHub Release。** 绝不允许"源码升了版本但 Release 仍是旧的"——这会导致客户端检查更新永远停留在旧版本、用户装不到新功能。

仓库：`https://github.com/1943767778/touchline-mapper`
更新源：`GitHub Releases` + 前缀代理 `https://ghgo.de5.net/`（电脑端与安卓端共用同一套通道）。

## 版本号单一真源

| 位置 | 字段 | 说明 |
| --- | --- | --- |
| `package.json` | `version` | 电脑端版本，`app.getVersion()` 读取 |
| `android-app/app/build.gradle` | `versionName` / `versionCode` | 安卓伴侣版本，`versionCode` 每次 +1 |

**两者必须保持同一个版本号**（如都改到 `1.0.3`）。Release 的 tag 用 `v` + 该版本号。

> 版本号只改一处：`package.json` 的 `version`（桌面，经 `app.getVersion()` 自动呈现在界面）与 `android-app/app/build.gradle` 的 `versionName/versionCode`。**界面不得写死版本号**——桌面端所有版本展示都读 `app:info` 返回的真实版本，安卓端读 `PackageManager.getPackageInfo().versionName`。这样构建时改一次版本号，界面自动跟随，不会遗漏。

## 每次发布的完整步骤（缺一不可）

```bash
cd /workspace/touchline

# 1. 升版本号：package.json 的 version、build.gradle 的 versionName/versionCode

# 2. 重新构建全部产物（源码变了产物必须跟着变）
npm run dist:win                       # → release/Touchline-<版本>-x64.exe + latest.yml
cd android-app && \
  GRADLE_USER_HOME=<隔离目录> gradle :app:assembleRelease --offline --no-daemon
cp app/build/outputs/apk/release/app-release.apk \
   /workspace/touchline/release/Touchline-伴侣-<版本>.apk
cd /workspace/touchline

# 3. 跑测试
npm test

# 4. 提交源码并推送
git add -A && git commit -m "chore: release v<版本>" && git push origin master

# 5. 上传最新发行版（关键！）
gh release create v<版本> --repo 1943767778/touchline-mapper \
  --title "Touchline 触线 v<版本>" --notes "<更新说明>" \
  release/Touchline-<版本>-x64.exe \
  release/latest.yml \
  release/Touchline-伴侣-<版本>.apk
```

## 资产清单（三个都不能少）

| 资产 | 消费者 | 作用 |
| --- | --- | --- |
| `Touchline-<版本>-x64.exe` | 电脑端 | NSIS 安装包，更新下载目标 |
| `latest.yml` | 电脑端 electron-updater | 版本元数据（本项目的更新器直接读 API，此文件为兼容性保留） |
| `Touchline-伴侣-<版本>.apk` | 安卓端 | 伴侣 APK，`UpdateManager` 按 `伴侣` / `.apk` 关键字匹配 |

> 安卓端 `UpdateManager.check()` 从 releases API 的 `assets` 里找名字含「伴侣」或 `companion` 且以 `.apk` 结尾的资产。若漏传 APK，安卓端会提示"更新信息不完整"。

## 发布后验证（端到端）

```bash
# 代理下 API 能读到新 tag 与三个资产
curl -sS "https://ghgo.de5.net/https://api.github.com/repos/1943767778/touchline-mapper/releases/latest" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['tag_name'],[a['name'] for a in d['assets']])"

# 每条下载直链走代理返回 206（Range 有效、是真实二进制）
URL=$(curl -sS "https://ghgo.de5.net/https://api.github.com/repos/1943767778/touchline-mapper/releases/latest" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print([a['browser_download_url'] for a in d['assets'] if a['name'].endswith('.apk')][0])")
curl -sS -L -r 0-64 -o /dev/null -w "APK HTTP %{http_code} size %{size_download}\n" "https://ghgo.de5.net/${URL}"
```

## 检查更新的状态显示约定

客户端检查更新必须**明确结束**，不允许永久停留在"正在检查"：

- 电脑端 `doCheckUpdate` 用 `bridge.updateCheck()` 的返回值直接落定 `phase`（`none` / `available` / `error`），并带 `checkedAt` 时间戳；另有 12 秒超时兜底强制结束 checking。
- 安卓端 `UpdateManager.check()` 通过 `Listener` 回投 `none` / `available` / `error`，`MainActivity` 切回 UI 线程更新卡片。
- 只有当前版本 `>=` 远端版本时才显示"已是最新版本"；这要求远端 Release 版本已随每次更新发布——即严格遵守上面的发布流程。

## 发现新版本必须弹窗 + 一键更新

检查到新版本时，不能只显示一行"发现新版本"文字或 toast 就结束——用户配置了下载代理就是要用它完成升级的。两端都必须：

- **自动弹窗**：`phase === 'available'` 时弹出更新对话框，展示版本跃迁、更新说明与当前下载通道。
- **一键更新**：对话框内「立即更新」直接走代理下载（`proxiedUrl`），实时显示进度；下载完成后就地出现「安装并重启」，无需跳转到设置页。
- **免打扰**：点「稍后再说」后，同一版本在本次会话内不再重复弹窗（电脑端 sessionStorage，安卓端内存变量）。
- **代理可见**：对话框明确展示当前通道（内置 / 自定义 / 直连），让下载代理的作用可见可感。
