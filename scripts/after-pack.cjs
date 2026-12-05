/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('node:fs')
const path = require('node:path')

const REQUIRED_WINDOWS_RESOURCES = [
  ['icon.png'],
  ['key', 'win32', 'x64', 'wx_key.dll'],
  ['wcdb', 'win32', 'x64', 'WCDB.dll'],
  ['wcdb', 'win32', 'x64', 'wcdb_api.dll'],
  ['wcdb', 'win32', 'x64', 'SDL2.dll'],
  ['runtime', 'win32', 'vcruntime140.dll'],
  ['runtime', 'win32', 'msvcp140.dll']
]

function validateWindowsResources(resourcesDir) {
  const missing = []
  for (const segments of REQUIRED_WINDOWS_RESOURCES) {
    const target = path.join(resourcesDir, 'resources', ...segments)
    if (!fs.existsSync(target)) {
      missing.push(segments.join('/'))
    }
  }
  if (missing.length > 0) {
    throw new Error(`[after-pack] Missing required Windows WeChat native resources: ${missing.join(', ')}`)
  }
}

function validateUnpackedModules(resourcesDir) {
  const unpackedRoot = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules')
  const requiredPaths = [
    path.join(unpackedRoot, 'koffi', 'package.json'),
    path.join(unpackedRoot, 'silk-wasm', 'package.json'),
    path.join(unpackedRoot, 'ffmpeg-static', 'package.json')
  ]
  const missing = requiredPaths.filter((p) => !fs.existsSync(p))
  if (missing.length > 0) {
    throw new Error(`[after-pack] Missing unpacked runtime modules: ${missing.join(', ')}`)
  }
}

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName
  if (platform !== 'win32') return

  const resourcesDir = path.join(context.appOutDir, 'resources')
  validateWindowsResources(resourcesDir)
  validateUnpackedModules(resourcesDir)
  console.log('[after-pack] TraceMemo(知否) Windows x64 runtime validation passed.')
}
