/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

function validatePackagedNativeDlls(resourcesDir) {
  const resRoot = path.join(resourcesDir, 'resources')
  const requiredDlls = [
    path.join(resRoot, 'key', 'win32', 'x64', 'wx_key.dll'),
    path.join(resRoot, 'wcdb', 'win32', 'x64', 'WCDB.dll'),
    path.join(resRoot, 'wcdb', 'win32', 'x64', 'wcdb_api.dll'),
    path.join(resRoot, 'wcdb', 'win32', 'x64', 'SDL2.dll'),
    path.join(resRoot, 'runtime', 'win32', 'vcruntime140.dll'),
    path.join(resRoot, 'runtime', 'win32', 'msvcp140.dll')
  ]
  const missing = requiredDlls.filter((p) => !fs.existsSync(p))
  if (missing.length > 0) {
    throw new Error(`[after-pack] Missing packaged Windows native DLLs: ${missing.join(', ')}`)
  }
  console.log('[after-pack] Packaged Windows native DLLs (wx_key.dll / WCDB.dll) verified.')
}

function validateUnpackedModules(resourcesDir) {
  const unpackedRoot = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules')
  const requiredPaths = [
    path.join(unpackedRoot, 'koffi', 'package.json'),
    path.join(unpackedRoot, '@koromix', 'koffi-win32-x64', 'package.json'),
    path.join(unpackedRoot, 'ffmpeg-static', 'ffmpeg.exe')
  ]
  const missing = requiredPaths.filter((p) => !fs.existsSync(p))
  if (missing.length > 0) {
    throw new Error(`[after-pack] Missing unpacked Windows runtime modules: ${missing.join(', ')}`)
  }
}

function runPackagedExecutableSmokeTest(appOutDir) {
  const exePath = path.join(appOutDir, 'TraceMemo.exe')
  if (!fs.existsSync(exePath)) {
    throw new Error(`[after-pack] Missing packaged executable: ${exePath}`)
  }
  const reportPath = path.join(os.tmpdir(), `zhifou-smoke-${Date.now()}.json`)
  try {
    execFileSync(exePath, ['--zhifou-smoke-test', '--disable-gpu', `--smoke-report=${reportPath}`], {
      stdio: 'inherit',
      timeout: 60_000,
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }
    })
    if (!fs.existsSync(reportPath)) {
      throw new Error('[after-pack] Smoke test did not produce report JSON')
    }
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    if (
      report.brand !== 'TraceMemo(知否)' ||
      !report.dllsReady ||
      !report.wcdbInitVerified ||
      !report.cleaningVerified ||
      !report.updaterVerified ||
      !report.indexExists
    ) {
      throw new Error(`[after-pack] Packaged smoke test assertions failed: ${JSON.stringify(report)}`)
    }
    console.log('[after-pack] Packaged TraceMemo.exe smoke test PASSED:', JSON.stringify(report))
  } finally {
    try {
      if (fs.existsSync(reportPath)) fs.unlinkSync(reportPath)
    } catch {
      // best effort cleanup
    }
  }
}

async function afterPack(context) {
  const platform = context.electronPlatformName
  if (platform !== 'win32') return

  const resourcesDir = path.join(context.appOutDir, 'resources')
  const iconPath = path.join(resourcesDir, 'resources', 'icon.png')
  if (!fs.existsSync(iconPath)) {
    throw new Error(`[after-pack] Missing app icon resource: ${iconPath}`)
  }
  validatePackagedNativeDlls(resourcesDir)
  validateUnpackedModules(resourcesDir)
  console.log('[after-pack] TraceMemo(知否) Windows x64 runtime & native DLLs verified.')
}

afterPack.runPackagedExecutableSmokeTest = runPackagedExecutableSmokeTest
module.exports = afterPack
