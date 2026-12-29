# TokenTier v1.6.4

## 中文

修复了更新按钮反复重试旧版本的问题，v1.6.2 用户可以直接检查并升级到 v1.6.4。

### 更新内容

- **恢复旧版兼容性**。本次使用三段版本号，macOS 安装包保留旧版更新器要求的可执行文件名。
- **确认最新版本**。如果点击更新时已有更新的版本，按钮和变更说明会一起刷新。再次点击确认后才会下载。
- **清除过期按钮**。如果重新检查失败或版本已撤回，客户端会移除旧的更新按钮。下载或校验失败时仍可重试。

### 下载与安装

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/TokenTier-1.6.4-macOS-Universal.dmg) · 适用于 macOS 13 及以上版本的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。退出 TokenTier，打开磁盘映像并将应用拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/TokenTier-1.6.4-Windows-x64-Setup.exe) · 安装包尚未签名，Windows 可能提示发布者未知。请核对下载来源和 SHA-256 后运行安装程序。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.3.1...v1.6.4)

### 升级须知

如果按钮还显示「更新失败，重试 v1.6.3」，请在「设置 → 关于」点击「检查更新」，等按钮显示 v1.6.4 后再点击「立即更新」。若无法连接 GitHub，可从[官网](https://tokentier.app/?lang=zh-CN#downloads)选择国内镜像。

## English

The update button no longer gets stuck retrying an outdated release. You can update directly from v1.6.2 to v1.6.4.

### What's new

- **Compatibility with older clients.** This release uses a three-part version number and keeps the executable name required by earlier macOS updaters.
- **Confirm a newer release.** If a newer version appears before you click Update now, the button and release notes refresh together. Click again to confirm the download.
- **Clear outdated offers.** A failed recheck or a withdrawn release clears the old button. You can still retry a failed download or verification.

### Download and install

- [macOS Universal](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/TokenTier-1.6.4-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Developer ID signed and notarized by Apple. Quit TokenTier, open the disk image and drag the app to Applications.
- [Windows x64](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/TokenTier-1.6.4-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and SHA-256 checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.4/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.3.1...v1.6.4)

### Upgrade notes

If the button still offers to retry v1.6.3, open Settings → About and select Check for Updates. Wait for v1.6.4 to appear, then select Update now. If you cannot reach GitHub, the Simplified Chinese [download page](https://tokentier.app/?lang=zh-CN#downloads) offers a mirror.
