# TraceMemo(知否)

**TraceMemo(知否)** 是一款面向 Windows 11 x64 的独立直连本机 PC 微信群聊证据整理与离线静态网站导出工具，基于开源项目 [Wxw-Gu/TraceMemo](https://github.com/Wxw-Gu/TraceMemo) Fork 并深度精简而成。

## 核心特点

- **单应用直连本机 PC 微信（严格只读）**：沿用 v2.7.1 已验证的 `TraceMemo.exe` 原生宿主与 `wx_key.dll` / `WCDB.dll` / `wcdb_api.dll`，自动识别本机微信账号目录，一键提取数据库密钥与图片解密密钥，直接加载群聊并解密图片导出。
- **与 Lucky(知否) 彻底隔离**：独立标识 `com.zhifou.tracememo`、独立用户数据目录及安装包名 `TraceMemo-Zhifou-*-win-x64-*.exe`。
- **三层无关海报与闲聊清洗**：
  1. 专题关键词（默认 `电梯, 维保, 漏水, 天台, 停运, 故障, 维修`）与可编辑排除词黑名单；
  2. 默认开启「仅同发送人 ±2 分钟强关联」（支持切换跨发送人时间窗关联）；
  3. 解密图片后自动计算 SHA-256、64 位感知哈希（dHash）识别重复模板图，并计算纯色背景占比（≥ 65%）识别平面海报，自动归入离线 HTML 中可折叠的「已过滤疑似海报核对区」，永不永久删除。
- **纯离线静态 HTML 网页导出**：双击 `index.html` 即可在浏览器查看，零服务器、零 CDN；支持专题候选卡片、时间轴跳转、单图一键「隐藏此图」与「屏蔽此人图片」（`localStorage` 持久化且可一键恢复）。
- **关于页无感检测与一键更新**：自动检查 GitHub Releases 最新版本，校验 `SHA256SUMS.txt` 后一键覆盖安装并重启。

## 快速使用

1. 从 [GitHub Releases](https://github.com/stallonefennec/TraceMemo/releases) 下载最新 Windows x64 安装包（`TraceMemo-Zhifou-*-win-x64-setup.exe`）或免安装便携版（`TraceMemo-Zhifou-*-win-x64-portable.exe`）。
2. 在 Windows 11 上启动 **TraceMemo(知否)**（需先登录 PC 微信）。
3. **第 1 步**：确认或扫描微信数据目录，点击 **「一键获取数据库密钥」** 并点击 **「只读连接并加载群聊列表」**。
4. **第 2 步**：勾选目标微信群聊、选择时间范围与清洗配置（可按需点击顶部 **「一键获取图片密钥」**），点击 **「导出离线 HTML」** 即可双击 `index.html` 离线浏览与核对。

## 开源致谢与许可

本项目基于 [Wxw-Gu/TraceMemo](https://github.com/Wxw-Gu/TraceMemo) 二次开发，保留上游版权归属与第三方组件声明，详见 [NOTICE.md](./NOTICE.md)。
