import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LuckyUpdateInfo, LuckyUpdateProgress } from '../shared/lucky-evidence'

async function updaterFetch(url: string, init?: RequestInit): Promise<Response> {
  if (process.versions?.electron) {
    try {
      const electron = await import('electron')
      if (electron.net && typeof electron.net.fetch === 'function') {
        return await electron.net.fetch(url, init as Parameters<typeof electron.net.fetch>[1])
      }
    } catch {
      // Fallback to global fetch outside Electron runtime (e.g. unit tests)
    }
  }
  return await fetch(url, init)
}

const GITHUB_LATEST_RELEASE_API = 'https://api.github.com/repos/stallonefennec/TraceMemo/releases/latest'
const GITHUB_RELEASES_API = 'https://api.github.com/repos/stallonefennec/TraceMemo/releases?per_page=10'
const UPDATER_USER_AGENT = 'Miya-Zhifou-Updater/2.8'

export interface GitHubReleaseAsset {
  name: string
  size: number
  browser_download_url: string
}

export interface GitHubReleaseRecord {
  tag_name: string
  name?: string
  body?: string
  draft?: boolean
  prerelease?: boolean
  html_url?: string
  assets?: GitHubReleaseAsset[]
}

export function parseSemver(input: string): [number, number, number] | null {
  const match = String(input || '').match(/(?:^|[^0-9])v?(\d+)\.(\d+)\.(\d+)(?:[^0-9]|$)/i)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1
    if (pa[i] < pb[i]) return -1
  }
  return 0
}

export function selectUpdateAsset(
  release: GitHubReleaseRecord,
  isPortable: boolean
): { exeAsset: GitHubReleaseAsset | null; sha256Asset: GitHubReleaseAsset | null } {
  const assets = Array.isArray(release.assets) ? release.assets : []
  const targetSuffix = isPortable ? '-win-x64-portable.exe' : '-win-x64-setup.exe'
  const exeAsset =
    assets.find((a) => {
      const lower = a.name.toLowerCase()
      return lower.startsWith('miya-') && lower.endsWith(targetSuffix)
    }) ||
    assets.find((a) => {
      const lower = a.name.toLowerCase()
      if (!lower.startsWith('miya')) return false
      return isPortable
        ? lower.includes('portable') && lower.endsWith('.exe')
        : lower.includes('setup') && lower.endsWith('.exe')
    }) ||
    null
  const sha256Asset =
    assets.find((a) => a.name.toLowerCase() === 'sha256sums.txt') || null
  return { exeAsset, sha256Asset }
}

export function parseExpectedSha256(sumsText: string, fileName: string): string | null {
  const target = fileName.trim().toLowerCase()
  for (const rawLine of String(sumsText || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
    if (!match) continue
    const hash = match[1].toLowerCase()
    const name = match[2].trim().toLowerCase()
    if (name === target || name.endsWith(`/${target}`) || name.endsWith(`\\${target}`)) {
      return hash
    }
  }
  return null
}

function summarizeReleaseNotes(body?: string): string | undefined {
  const lines = String(body || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith('#') &&
        !line.startsWith('```') &&
        !/^[a-f0-9]{64}\s+/i.test(line) &&
        !/^- Commit:/i.test(line) &&
        !/^- 构建环境：/i.test(line)
    )
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 2)
  if (lines.length === 0) return undefined
  const joined = lines.join('；')
  return joined.length > 140 ? `${joined.slice(0, 137)}…` : joined
}

export function evaluateReleasesForUpdate(
  releases: GitHubReleaseRecord[],
  currentVersion: string,
  isPortable: boolean
): LuckyUpdateInfo {
  const base: LuckyUpdateInfo = {
    hasUpdate: false,
    currentVersion,
    latestVersion: currentVersion,
    isPortable
  }

  const candidates = releases
    .filter((r) => r && !r.draft && !r.prerelease)
    .map((release) => {
      const parsed = parseSemver(release.tag_name) || parseSemver(release.name || '')
      if (!parsed) return null
      const versionStr = `${parsed[0]}.${parsed[1]}.${parsed[2]}`
      const { exeAsset, sha256Asset } = selectUpdateAsset(release, isPortable)
      if (!exeAsset) return null
      return { release, versionStr, exeAsset, sha256Asset }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => compareSemver(b.versionStr, a.versionStr))

  if (candidates.length === 0) return base

  const best = candidates[0]
  if (compareSemver(best.versionStr, currentVersion) <= 0) {
    return {
      ...base,
      latestVersion: best.versionStr,
      releaseUrl: best.release.html_url
    }
  }

  return {
    hasUpdate: true,
    currentVersion,
    latestVersion: best.versionStr,
    releaseName: best.release.name || best.release.tag_name,
    releaseNotes: summarizeReleaseNotes(best.release.body),
    releaseUrl: best.release.html_url,
    downloadUrl: best.exeAsset.browser_download_url,
    assetName: best.exeAsset.name,
    assetSize: best.exeAsset.size,
    sha256Url: best.sha256Asset?.browser_download_url,
    isPortable
  }
}

export async function checkForLuckyUpdate(
  currentVersion: string,
  isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE)
): Promise<LuckyUpdateInfo> {
  const fallback: LuckyUpdateInfo = {
    hasUpdate: false,
    currentVersion,
    latestVersion: currentVersion,
    isPortable
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const latestRes = await updaterFetch(GITHUB_LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': UPDATER_USER_AGENT
      },
      signal: controller.signal
    })
    if (latestRes.ok) {
      const latest = (await latestRes.json()) as GitHubReleaseRecord
      if (latest && latest.tag_name) {
        const evaluatedLatest = evaluateReleasesForUpdate([latest], currentVersion, isPortable)
        if (evaluatedLatest.hasUpdate || evaluatedLatest.releaseUrl) {
          return evaluatedLatest
        }
      }
    }

    const response = await updaterFetch(GITHUB_RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': UPDATER_USER_AGENT
      },
      signal: controller.signal
    })
    if (!response.ok) return fallback
    const releases = (await response.json()) as GitHubReleaseRecord[]
    if (!Array.isArray(releases)) return fallback
    return evaluateReleasesForUpdate(releases, currentVersion, isPortable)
  } catch {
    return fallback
  } finally {
    clearTimeout(timer)
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  const { createReadStream } = await import('node:fs')
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()))
  })
}

export async function downloadAndInstallLuckyUpdate(
  updateInfo: LuckyUpdateInfo,
  onProgress: (progress: LuckyUpdateProgress) => void,
  quitApp: () => void
): Promise<{ success: boolean; error?: string }> {
  if (!updateInfo.hasUpdate || !updateInfo.downloadUrl || !updateInfo.assetName) {
    return { success: false, error: '当前没有可用的更新包' }
  }

  if (process.platform !== 'win32') {
    return { success: false, error: '自动覆盖安装仅支持 Windows 桌面端' }
  }

  const workDir = join(tmpdir(), 'miya-zhifou-update')
  await mkdir(workDir, { recursive: true })
  const targetFile = join(workDir, updateInfo.assetName)

  try {
    onProgress({
      stage: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: updateInfo.assetSize || 0,
      message: '正在连接下载服务器…'
    })

    const res = await updaterFetch(updateInfo.downloadUrl, {
      headers: { 'User-Agent': UPDATER_USER_AGENT }
    })
    if (!res.ok || !res.body) {
      throw new Error(`下载失败（HTTP ${res.status}）`)
    }

    const totalBytes = Number(res.headers.get('content-length')) || updateInfo.assetSize || 0
    let transferredBytes = 0
    let lastEmit = 0

    const writer = createWriteStream(targetFile)
    const reader = res.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
          if (!writer.write(buf)) {
            await new Promise<void>((resolve) => writer.once('drain', resolve))
          }
          transferredBytes += buf.byteLength
          const now = Date.now()
          if (now - lastEmit > 150 || (totalBytes > 0 && transferredBytes >= totalBytes)) {
            lastEmit = now
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((transferredBytes / totalBytes) * 100)) : 0
            onProgress({
              stage: 'downloading',
              percent,
              transferredBytes,
              totalBytes,
              message: `正在下载更新包（${percent}%）…`
            })
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        writer.once('error', reject)
        writer.end(() => resolve())
      })
    } catch (streamErr) {
      writer.destroy()
      throw streamErr
    } finally {
      reader.releaseLock()
    }

    if (updateInfo.sha256Url) {
      onProgress({
        stage: 'verifying',
        percent: 99,
        transferredBytes: totalBytes,
        totalBytes,
        message: '正在校验安装包 SHA256…'
      })
      const sumRes = await updaterFetch(updateInfo.sha256Url, {
        headers: { 'User-Agent': UPDATER_USER_AGENT }
      })
      if (sumRes.ok) {
        const sumText = await sumRes.text()
        const expected = parseExpectedSha256(sumText, updateInfo.assetName)
        if (expected) {
          const actual = await computeFileSha256(targetFile)
          if (actual !== expected) {
            await unlink(targetFile).catch(() => undefined)
            throw new Error('安装包 SHA256 校验未通过，已取消安装以防文件损坏')
          }
        }
      }
    }

    onProgress({
      stage: 'installing',
      percent: 100,
      transferredBytes: totalBytes,
      totalBytes,
      message: '校验通过，正在自动覆盖安装并重启…'
    })

    const helperCmd = join(workDir, 'apply-miya-update.cmd')
    const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE
    const currentPid = process.pid

    if (updateInfo.isPortable && portableTarget && existsSync(portableTarget)) {
      const script = [
        '@echo off',
        'chcp 65001 >nul',
        ':waitloop',
        `tasklist /FI "PID eq ${currentPid}" 2>nul | find "${currentPid}" >nul`,
        'if not errorlevel 1 (timeout /t 1 /nobreak >nul & goto waitloop)',
        `move /Y "${targetFile}" "${portableTarget}" >nul`,
        `start "" "${portableTarget}"`,
        'del "%~f0"'
      ].join('\r\n')
      await writeFile(helperCmd, script, 'utf8')
    } else {
      const relaunchExe = process.execPath
      const installDir = dirname(relaunchExe).replace(/[\\/]+$/, '')
      const script = [
        '@echo off',
        'chcp 65001 >nul',
        ':waitloop',
        `tasklist /FI "PID eq ${currentPid}" 2>nul | find "${currentPid}" >nul`,
        'if not errorlevel 1 (timeout /t 1 /nobreak >nul & goto waitloop)',
        `"${targetFile}" /S /D=${installDir}`,
        `if exist "${relaunchExe}" start "" "${relaunchExe}"`,
        `del /Q "${targetFile}" >nul 2>&1`,
        'del "%~f0"'
      ].join('\r\n')
      await writeFile(helperCmd, script, 'utf8')
    }

    const child = spawn('cmd.exe', ['/c', helperCmd], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore'
    })
    child.unref()

    setTimeout(() => quitApp(), 300)
    return { success: true }
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error)
    const message = /fetch failed|ERR_|ECONN|ETIMEDOUT|ENOTFOUND/i.test(rawMsg)
      ? `网络下载失败（${rawMsg}），请检查网络或代理设置，或点击下方在浏览器打开下载页`
      : rawMsg
    onProgress({
      stage: 'error',
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      message
    })
    return { success: false, error: message }
  }
}
