# TraceMemo(知否) 云端构建与本地激活交接（LOCAL-OPS）

## 状态总览
- 仓库：`https://github.com/stallonefennec/TraceMemo`（分支：`zhifou-lite`，基于 `Wxw-Gu/TraceMemo` v2.7.1 Fork）
- 云端沙箱已验证通过：
  - `pnpm run typecheck`（Node / Web / Test 全部 0 报错）
  - `pnpm run test:unit`（Mock 群聊导出 HTML、品牌更名 `TraceMemo(知否)`、只读安全与 Windows DLL 完整性 5/5 通过）
  - `pnpm exec electron-vite build`（Main / Preload / Renderer 全部编译成功）
  - `pnpm run prepare:win-runtime`（Windows x64 微信原生 DLL 校验通过）

## LOCAL-OPS（仅一步激活 GitHub Actions Windows 打包与 Release）
由于云端 GitHub MCP OAuth Token 缺少 `workflow` scope（写入 `.github/workflows/*` 返回 `403 Forbidden`），已按约定将固定 40 位 SHA 的完整 Windows CI/CD 打包与 Release 工作流提交至 `a2_workflows/build-win-zhifou.yml`。

本地（或 Antigravity）只需执行以下命令将工作流激活并推送，即可自动触发 GitHub Actions `windows-latest` 全流程验证、打包 `.exe`（NSIS 安装包 + 便携版）并创建附带 SHA256 校验值的 GitHub Release：

```bash
git fetch origin zhifou-lite
git checkout zhifou-lite
mkdir -p .github/workflows
cp a2_workflows/build-win-zhifou.yml .github/workflows/build-win-zhifou.yml
git add .github/workflows/build-win-zhifou.yml
git commit -m "ci: activate Windows build and release workflow for TraceMemo(知否)"
git push origin zhifou-lite
```

> 若 Fork 仓库的 GitHub Actions 尚未开启，请在仓库 `Actions` 页面点击一次 `I understand my workflows, go ahead and enable them`。
