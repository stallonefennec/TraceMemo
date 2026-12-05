<#
.SYNOPSIS
  Lucky（知否）统一 Windows x64 构建、校验与发布脚本。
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
  Write-Host "=== Lucky（知否）Windows x64 构建流水线 (v$($pkg.version)) ===" -ForegroundColor Cyan

  if (-not $SkipInstall) {
    Write-Host '[1/6] 安装依赖 (pnpm install --no-frozen-lockfile)...'
    pnpm install --no-frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed with exit code $LASTEXITCODE" }
  }

  Write-Host '[2/6] TypeScript 类型检查...'
  pnpm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "typecheck failed with exit code $LASTEXITCODE" }

  Write-Host '[3/6] 运行单元测试、OCR 与静态 HTML 导出测试...'
  pnpm run test:unit
  if ($LASTEXITCODE -ne 0) { throw "test:unit failed with exit code $LASTEXITCODE" }

  Write-Host '[4/6] 准备并校验 Windows 本地 OCR 运行时与图标...'
  pnpm run prepare:win-runtime
  if ($LASTEXITCODE -ne 0) { throw "prepare:win-runtime failed with exit code $LASTEXITCODE" }

  Write-Host '[5/6] 构建 Electron 应用并封装 Windows 安装包（含打包成品启动冒烟测试）...'
  pnpm exec electron-vite build
  if ($LASTEXITCODE -ne 0) { throw "electron-vite build failed with exit code $LASTEXITCODE" }

  pnpm exec electron-builder --config electron-builder.win.yml --win --x64 --publish never
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed with exit code $LASTEXITCODE" }

  Write-Host '[6/6] 校验成品安装包并生成 SHA256SUMS.txt...'
  $expected = @(
    'Lucky-Zhifou-Setup.exe',
    'Lucky-Zhifou-Portable.exe'
  )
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
    $runNum = if ($env:GITHUB_RUN_NUMBER) { "r$($env:GITHUB_RUN_NUMBER)" } else { (Get-Date -Format 'yyyyMMddHHmm') }
    $runId = if ($env:GITHUB_RUN_ID) { $env:GITHUB_RUN_ID } else { 'local' }
    $tag = "lucky-v$($pkg.version)-$shortSha-$runNum"
    $sums = Get-Content $sumsPath -Raw

    $notes = @(
      "## Lucky（知否）Windows x64 离线安装包 (v$($pkg.version))",
      '',
      '- 纯离线运行、零外部 AI API、零账号登录、不上传用户数据。',
      '- 支持只读导入 TraceMemo 导出目录/JSON、Windows 本地 OCR、电梯关键词与上下文关联检索、无损图片清洗及独立静态 HTML 证据网页导出。',
      "- 构建环境：$(if ($env:RUNNER_NAME) { $env:RUNNER_NAME } else { $env:COMPUTERNAME }) (Windows x64)",
      "- Commit：`$sha` | Run ID：`$runId`",
      '',
      '### SHA256 校验清单',
      '```',
      $sums.Trim(),
      '```'
    ) -join "`n"

    $notesFile = Join-Path 'dist' 'RELEASE_NOTES.md'
    $notes | Out-File -FilePath $notesFile -Encoding utf8

    $setupExe = Join-Path 'dist' 'Lucky-Zhifou-Setup.exe'
    $portableExe = Join-Path 'dist' 'Lucky-Zhifou-Portable.exe'

    Write-Host "正在发布 GitHub Release: $tag ..." -ForegroundColor Cyan
    gh release create $tag $setupExe $portableExe $sumsPath `
      --title "Lucky（知否） v$($pkg.version) ($shortSha)" `
      --notes-file $notesFile
    if ($LASTEXITCODE -ne 0) { throw "gh release create failed with exit code $LASTEXITCODE" }
  } else {
    Write-Host "本地离线构建完成！成品位于：$((Resolve-Path 'dist').Path)" -ForegroundColor Green
  }
}
finally {
  Pop-Location
}
