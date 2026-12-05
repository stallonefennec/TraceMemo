/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

function validateUnpackedModules(resourcesDir) {
  const unpackedRoot = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules')
  const requiredPaths = [
    path.join(unpackedRoot, '@napi-rs', 'system-ocr', 'package.json'),
    path.join(unpackedRoot, '@napi-rs', 'system-ocr', 'index.js'),
    path.join(
      unpackedRoot,
      '@napi-rs',
      'system-ocr-win32-x64-msvc',
      'system-ocr.win32-x64-msvc.node'
    ),
    path.join(unpackedRoot, 'ffmpeg-static', 'ffmpeg.exe')
  ]
  const missing = requiredPaths.filter((p) => !fs.existsSync(p))
  if (missing.length > 0) {
    throw new Error(`[after-pack] Missing unpacked Windows runtime modules: ${missing.join(', ')}`)
  }
}

function runPackagedExecutableSmokeTest(appOutDir) {
  const exePath = path.join(appOutDir, 'Lucky-Zhifou.exe')
  if (!fs.existsSync(exePath)) {
    throw new Error(`[after-pack] Missing packaged executable: ${exePath}`)
  }
  const reportPath = path.join(os.tmpdir(), `lucky-zhifou-smoke-${Date.now()}.json`)
  try {
    execFileSync(exePath, ['--lucky-smoke-test', `--smoke-report=${reportPath}`], {
      stdio: 'inherit',
      timeout: 60_000,
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }
    })
    if (!fs.existsSync(reportPath)) {
      throw new Error('[after-pack] Smoke test did not produce report JSON')
    }
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    if (
      report.brand !== 'Lucky(知否)' ||
      report.importedMessages !== 3 ||
      report.elevatorDirectHits < 2 ||
      !report.exportSuccess ||
      !report.indexExists
    ) {
      throw new Error(`[after-pack] Packaged smoke test assertions failed: ${JSON.stringify(report)}`)
    }
    console.log('[after-pack] Packaged Lucky-Zhifou.exe smoke test PASSED:', JSON.stringify(report))
  } finally {
    try {
      if (fs.existsSync(reportPath)) fs.unlinkSync(reportPath)
    } catch {
      // best effort cleanup
    }
  }
}

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName
  if (platform !== 'win32') return

  const resourcesDir = path.join(context.appOutDir, 'resources')
  const iconPath = path.join(resourcesDir, 'resources', 'icon.png')
  if (!fs.existsSync(iconPath)) {
    throw new Error(`[after-pack] Missing app icon resource: ${iconPath}`)
  }
  validateUnpackedModules(resourcesDir)
  if (process.platform === 'win32') {
    runPackagedExecutableSmokeTest(context.appOutDir)
  }
  console.log('[after-pack] Lucky(知否) Windows x64 runtime & executable smoke test passed.')
}
