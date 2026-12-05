# Lucky（知否）

**Lucky（知否）** 是一款面向 Windows 11 x64 的极简、纯离线、零 API 费用微信聊天记录与媒体证据整理工具，基于开源项目 [Wxw-Gu/TraceMemo](https://github.com/Wxw-Gu/TraceMemo) Fork 并深度裁剪而成。

## 核心特点

- **纯离线运行、零 API 费用**：不依赖任何外部 AI API，无需配置模型或 API Key，无需注册登录，不上传任何聊天记录、图片或隐私数据。
- **只读导入 TraceMemo 导出资料**：直接选择本地已有的 TraceMemo 导出目录（含 `data/export-data.js` 与 `media/`）或导出的 JSON 文件，自动建立消息、图片、发送者、时间与原始文件路径的关联，绝不修改或删除源文件。
- **本地 Windows 系统 OCR**：复用 `@napi-rs/system-ocr`（Windows 原生 `Windows.Media.Ocr.OcrEngine`），纯离线识别图片中的中文/英文文字，并通过 SHA-256 本地缓存加速重复图片处理（不联网偷偷下载模型）。
- **可解释的关键词与上下文关联检索**：输入「电梯」等关键词，同时检索聊天正文、图片 OCR 文字、文件名、同一消息附件与前后上下文，逐条标注命中原因（`正文命中` / `OCR 命中` / `文件名命中` / `同一消息附件` / `上下文关联`），支持电梯同义词扩展、自定义关键词与多维筛选。
- **无损图片与证据清洗**：支持图片全览、重复文件（SHA-256）识别、多选隐藏、移入回收站、随时还原、标记相关/无关与证据分类，所有操作仅保存在应用内部状态。
- **独立静态 HTML 证据网页导出**：一键导出包含 `index.html`、`data/` 与 `media/` 的独立离线文件夹，双击即可在浏览器打开，无需本地服务器或外部 CDN，支持关键词搜索（含 OCR）、媒体筛选、证据分类、上下文切换、时间轴跳转及图片隐藏/回收站管理。

## 快速使用

1. 从 [GitHub Releases](https://github.com/stallonefennec/TraceMemo/releases) 下载最新 Windows x64 安装包（`-setup.exe`）或免安装便携版（`-portable.exe`）。
2. 在 Windows 11 电脑上安装并启动 **Lucky（知否）**。
3. 点击 **「导入 TraceMemo 目录」** 或 **「导入 JSON 文件」**，选择本地导出数据。
4. 点击 **「本地 OCR 识别图片」**，在本地识别图片文字（如需识别中文图片，请确保 Windows「语言和区域」已安装简体中文 OCR 语言包）。
5. 输入 **「电梯」** 查看所有候选记录，点击任一记录展开原文、图片、OCR 文字与前后上下文；在 **「图片筛选与清洗」** 中隐藏/移入回收站无关图片。
6. 点击 **「导出静态网页」** 生成可独立打开的静态 HTML 证据档案。

## 开源致谢与许可

本项目基于 [Wxw-Gu/TraceMemo](https://github.com/Wxw-Gu/TraceMemo) 二次开发，保留上游版权归属与第三方组件声明，详见 [NOTICE.md](./NOTICE.md)。
