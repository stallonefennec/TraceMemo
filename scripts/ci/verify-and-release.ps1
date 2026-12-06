<#
.SYNOPSIS
  TraceMemo(知否) 统一 Windows x64 构建、校验与发布脚本。
  同时支持：
    1) GitHub Actions windows-latest Runner
    2) 本机 Windows 11 GitHub Self-Hosted Runner（0 额度消耗）
    3) 纯本地离线构建（-LocalOnly，完全脱离 GitHub Actions）
#>
[CmdletBinding()]
param(
  [switch]$LocalOnly,
  [switch]$PublishRelease,
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$env:ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES = 'true'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Push-Location $repoRoot

try {
  $pkg = Get-Content 'package.json' -Raw | ConvertFrom-Json
  $version = [string]$pkg.version
  Write-Host "=== TraceMemo(知否) Windows x64 构建流水线 (v$version) ===" -ForegroundColor Cyan

  if (-not $SkipInstall) {
    Write-Host '[1/6] 安装依赖 (pnpm install --no-frozen-lockfile)...'
    pnpm install --no-frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed with exit code $LASTEXITCODE" }
  }

  Write-Host '[2/6] TypeScript 类型检查...'
  pnpm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "typecheck failed with exit code $LASTEXITCODE" }

  Write-Host '[3/6] 运行单元测试（直连导出、三层海报清洗、更新器与品牌校验）...'
  pnpm run test:unit
  if ($LASTEXITCODE -ne 0) { throw "test:unit failed with exit code $LASTEXITCODE" }

  Write-Host '[4/6] 准备并校验 Windows 原生微信 DLL (wx_key.dll / WCDB.dll / wcdb_api.dll) 与图标...'
  pnpm run prepare:win-runtime
  if ($LASTEXITCODE -ne 0) { throw "prepare:win-runtime failed with exit code $LASTEXITCODE" }

  Write-Host '[5/6] 构建 Electron 应用并封装 Windows 安装包...'
  pnpm exec electron-vite build
  if ($LASTEXITCODE -ne 0) { throw "electron-vite build failed with exit code $LASTEXITCODE" }

  pnpm exec electron-builder --config electron-builder.win.yml --win --x64 --publish never
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed with exit code $LASTEXITCODE" }

  Write-Host '[5.5/6] 运行打包成品 TraceMemo.exe 启动与 WCDB 原生初始化冒烟测试...'
  node -e "require('./scripts/after-pack.cjs').runPackagedExecutableSmokeTest('dist/win-unpacked')"
  if ($LASTEXITCODE -ne 0) { throw "Packaged executable smoke test failed with exit code $LASTEXITCODE" }

  Write-Host '[6/6] 校验成品安装包并生成 SHA256SUMS.txt...'
  $setupName = "TraceMemo-Zhifou-$version-win-x64-setup.exe"
  $portableName = "TraceMemo-Zhifou-$version-win-x64-portable.exe"
  $expected = @($setupName, $portableName)
  $sumLines = @()
  foreach ($name in $expected) {
    $filePath = Join-Path 'dist' $name
    if (-not (Test-Path $filePath)) {
      throw "Missing required packaged executable: $filePath"
    }
    $item = Get-Item $filePath
    if ($item.Length -lt 10485760) {
      throw "Packaged executable is unexpectedly small ($($item.Length) bytes): $filePath"
    }
    $hash = (Get-FileHash -Path $item.FullName -Algorithm SHA256).Hash.ToLower()
    $sizeMB = [math]::Round($item.Length / 1MB, 2)
    $sumLines += "$hash  $($item.Name)"
    Write-Host "Verified: $($item.Name) | Size: ${sizeMB} MB ($($item.Length) bytes) | SHA256: $hash" -ForegroundColor Green
  }

  $sumsPath = Join-Path 'dist' 'SHA256SUMS.txt'
  $sumLines | Out-File -FilePath $sumsPath -Encoding utf8

  $shouldPublish = $PublishRelease -or (-not $LocalOnly -and $env:GITHUB_ACTIONS -eq 'true')
  if ($shouldPublish) {
    $sha = if ($env:GITHUB_SHA) { $env:GITHUB_SHA } else { (git rev-parse HEAD).Trim() }
    $shortSha = $sha.Substring(0, [Math]::Min(7, $sha.Length))
    $runId = if ($env:GITHUB_RUN_ID) { $env:GITHUB_RUN_ID } else { 'local' }
    $runnerName = if ($env:RUNNER_NAME) { $env:RUNNER_NAME } else { $env:COMPUTERNAME }

    $tag = "v$version"
    $existingRelease = gh release view $tag 2>$null
    if ($LASTEXITCODE -eq 0 -and $existingRelease) {
      $tag = "v$version-$shortSha"
    }

    $sums = Get-Content $sumsPath -Raw
    $notesLines = @(
      "## TraceMemo(知否) Windows x64 独立离线安装包 (v$version)",
      '',
      '- 恢复 v2.7.1 已验证的 `TraceMemo.exe` 原生宿主与只读直连本机 PC 微信链路（`wx_key.dll` + `WCDB.dll` + `wcdb_api.dll`），一步导出群聊离线 HTML。',
      '- 采用独立标识 `com.zhifou.tracememo` 与用户级安装目录隔离，与本地其他工具互不冲突。',
      '- 内置三层海报清洗：专题关键词 + 排除词黑名单 + 同发送人 ±2 分钟强关联 + SHA-256 / 64 位 dHash 模板去重 + 高纯色平面海报识别（自动归入可折叠核对区）。',
      '- 「关于」页支持无感检测最新版与 SHA256 校验后一键覆盖更新重启。',
      ('- 构建环境：{0} (Windows x64)' -f $runnerName),
      ('- Commit: {0} | Run ID: {1}' -f $sha, $runId),
      '',
      '### SHA256 校验清单',
      '```',
      $sums.Trim(),
      '```'
    )
    $notesFile = Join-Path 'dist' 'RELEASE_NOTES.md'
    ($notesLines -join "`n") | Out-File -FilePath $notesFile -Encoding utf8

    $setupExe = Join-Path 'dist' $setupName
    $portableExe = Join-Path 'dist' $portableName

    Write-Host "正在发布 GitHub Release: $tag ..." -ForegroundColor Cyan
    gh release create $tag $setupExe $portableExe $sumsPath `
      --title "TraceMemo(知否) v$version" `
      --notes-file $notesFile
    if ($LASTEXITCODE -ne 0) { throw "gh release create failed with exit code $LASTEXITCODE" }
  } else {
    Write-Host "本地离线构建完成！成品位于：$((Resolve-Path 'dist').Path)" -ForegroundColor Green
  }
}
finally {
  Pop-Location
}
