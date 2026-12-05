import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  GITHUB_REPO_NAME,
  GITHUB_REPO_OWNER,
  type LuckyUpdateCheckResult,
  type LuckyUpdateProgress
} from '../shared/lucky-evidence'

interface GithubReleaseAsset {
  name: string
  browser_download_url: string
  size: number
}

interface GithubReleasePayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  assets?: GithubReleaseAsset[]
}

export function parseSemver(raw: string): [number, number, number] | null {
  const match = String(raw || '').match(/v?(\d+)\.(\d+)\.(\d+)/i)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isNewerVersion(remote: string, current: string): boolean {
  const r = parseSemver(remote)
  const c = parseSemver(current)
  if (!r || !c) return false
  if (r[0] !== c[0]) return r[0] > c[0]
  if (r[1] !== c[1]) return r[1] > c[1]
  return r[2] > c[2]
}

export function parseSha256Sums(content: string): Record<string, string> {
  const map: Record<string, string> = {}
  for (const line of String(content || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/)
    if (match) {
      map[match[2].trim()] = match[1].toLowerCase()
    }
  }
  return map
}

export function detectInstallMode(): 'setup' | 'portable' {
  return process.env['PORTABLE_EXECUTABLE_FILE'] ? 'portable' : 'setup'
}

export function selectReleaseAsset(
  assets: GithubReleaseAsset[],
  installMode: 'setup' | 'portable'
): { exeAsset?: GithubReleaseAsset; sha256Asset?: GithubReleaseAsset } {
  const sha256Asset = assets.find((a) => a.name.toLowerCase() === 'sha256sums.txt')
  const suffix = installMode === 'portable' ? 'portable.exe' : 'setup.exe'
  const exeAsset =
    assets.find((a) => a.name.toLowerCase().endsWith(suffix) && a.name.toLowerCase().startsWith('lucky')) ||
    assets.find((a) => a.name.toLowerCase().endsWith(suffix))
  return { exeAsset, sha256Asset }
}

export async function checkForGithubUpdate(currentVersion?: string): Promise<LuckyUpdateCheckResult> {
  const current = currentVersion || app.getVersion()
  const installMode = detectInstallMode()
  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    const resp = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Lucky-Zhifou/${current}`
      },
      signal: controller.signal
    })
    clearTimeout(timer)

    if (!resp.ok) {
      return { status: 'up-to-date', currentVersion: current, installMode }
    }

    const release = (await resp.json()) as GithubReleasePayload
    const tag = String(release.tag_name || release.name || '')
    const parsedRemote = parseSemver(tag)
    if (!parsedRemote) {
      return { status: 'up-to-date', currentVersion: current, installMode }
    }
    const latestVersion = `${parsedRemote[0]}.${parsedRemote[1]}.${parsedRemote[2]}`

    if (!isNewerVersion(latestVersion, current)) {
      return {
        status: 'up-to-date',
        currentVersion: current,
        latestVersion,
        releaseUrl: release.html_url,
        installMode
      }
    }

    const assets = Array.isArray(release.assets) ? release.assets : []
    const { exeAsset, sha256Asset } = selectReleaseAsset(assets, installMode)
    if (!exeAsset) {
      return {
        status: 'up-to-date',
        currentVersion: current,
        latestVersion,
        releaseUrl: release.html_url,
        installMode
      }
    }

    const summaryLines = String(release.body || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('```') && !/^[a-f0-9]{64}\s+/i.test(l))
      .slice(0, 4)

    return {
      status: 'update-available',
      currentVersion: current,
      latestVersion,
      releaseNotes: summaryLines.join('\n') || `Lucky(知否) v${latestVersion} 离线更新包`,
      releaseUrl: release.html_url,
      downloadUrl: exeAsset.browser_download_url,
      sha256Url: sha256Asset?.browser_download_url,
      assetName: exeAsset.name,
      installMode
    }
  } catch {
    return { status: 'up-to-date', currentVersion: current, installMode }
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  const buf = await readFile(filePath)
  return createHash('sha256').update(buf).digest('hex').toLowerCase()
}

export async function downloadAndInstallUpdate(
  update: LuckyUpdateCheckResult,
  onProgress?: (progress: LuckyUpdateProgress) => void
): Promise<{ success: boolean; error?: string }> {
  if (!update.downloadUrl || !update.assetName) {
    return { success: false, error: '缺少新版安装包下载地址' }
  }
  if (process.platform !== 'win32') {
    return { success: false, error: '自动覆盖安装仅支持 Windows 平台' }
  }

  const updateDir = join(tmpdir(), 'lucky-zhifou-updater')
  await mkdir(updateDir, { recursive: true })
  const targetExePath = join(updateDir, update.assetName)

  try {
    onProgress?.({ phase: 'downloading', percent: 2, message: `正在下载 ${update.assetName}…` })

    const resp = await fetch(update.downloadUrl, {
      headers: { 'User-Agent': `Lucky-Zhifou/${update.currentVersion}` }
    })
    if (!resp.ok || !resp.body) {
      throw new Error(`下载失败（HTTP ${resp.status}）`)
    }

    const totalBytes = Number(resp.headers.get('content-length') || 0)
    let downloadedBytes = 0
    const writer = createWriteStream(targetExePath)
    const reader = resp.body.getReader()

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        writer.write(Buffer.from(value))
        downloadedBytes += value.byteLength
        const percent = totalBytes > 0 ? Math.min(95, Math.round((downloadedBytes / totalBytes) * 95)) : 50
        onProgress?.({
          phase: 'downloading',
          percent,
          message: `正在下载新版 (${percent}%)…`
        })
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.on('finish', resolve)
      writer.on('error', reject)
      writer.end()
    })

    if (update.sha256Url) {
      onProgress?.({ phase: 'verifying', percent: 97, message: '正在校验 SHA256 完整性…' })
      const sumResp = await fetch(update.sha256Url, {
        headers: { 'User-Agent': `Lucky-Zhifou/${update.currentVersion}` }
      })
      if (sumResp.ok) {
        const sums = parseSha256Sums(await sumResp.text())
        const expected = sums[update.assetName]
        if (expected) {
          const actual = await computeFileSha256(targetExePath)
          if (actual !== expected) {
            await rm(targetExePath, { force: true })
            throw new Error(`SHA256 校验失败（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`)
          }
        }
      }
    }

    onProgress?.({ phase: 'installing', percent: 100, message: '校验通过，正在覆盖更新并重启…' })

    const scriptPath = join(updateDir, 'apply-update.ps1')
    const currentPid = process.pid
    const portablePath = process.env['PORTABLE_EXECUTABLE_FILE'] || ''
    const currentExePath = app.getPath('exe')
    const installDir = dirname(currentExePath)

    const psScript =
      update.installMode === 'portable' && portablePath && existsSync(portablePath)
        ? [
            `$ErrorActionPreference = 'Stop'`,
            `try { Wait-Process -Id ${currentPid} -Timeout 20 -ErrorAction SilentlyContinue } catch {}`,
            `Start-Sleep -Milliseconds 800`,
            `Copy-Item -LiteralPath '${targetExePath.replaceAll("'", "''")}' -Destination '${portablePath.replaceAll("'", "''")}' -Force`,
            `Start-Process -FilePath '${portablePath.replaceAll("'", "''")}'`
          ].join('\r\n')
        : [
            `$ErrorActionPreference = 'Stop'`,
            `try { Wait-Process -Id ${currentPid} -Timeout 20 -ErrorAction SilentlyContinue } catch {}`,
            `Start-Sleep -Milliseconds 800`,
            `$proc = Start-Process -FilePath '${targetExePath.replaceAll("'", "''")}' -ArgumentList '/S', '/D=${installDir.replaceAll("'", "''")}' -Wait -PassThru`,
            `if ($proc.ExitCode -eq 0 -and (Test-Path -LiteralPath '${currentExePath.replaceAll("'", "''")}')) {`,
            `  Start-Process -FilePath '${currentExePath.replaceAll("'", "''")}'`,
            `}`
          ].join('\r\n')

    await writeFile(scriptPath, psScript, 'utf8')
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
      { detached: true, stdio: 'ignore', windowsHide: true }
    )
    child.unref()

    setTimeout(() => app.quit(), 300)
    return { success: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    onProgress?.({ phase: 'error', percent: 0, message })
    return { success: false, error: message }
  }
}
