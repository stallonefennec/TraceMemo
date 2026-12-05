/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('node:fs')
const path = require('node:path')

const projectRoot = path.resolve(__dirname, '..')

const requiredNativeFiles = [
  'resources/key/win32/x64/wx_key.dll',
  'resources/wcdb/win32/x64/WCDB.dll',
  'resources/wcdb/win32/x64/wcdb_api.dll',
  'resources/wcdb/win32/x64/SDL2.dll',
  'resources/runtime/win32/vcruntime140.dll',
  'resources/runtime/win32/msvcp140.dll'
]

function verifyWindowsRuntime() {
  const missing = requiredNativeFiles.filter((rel) => !fs.existsSync(path.join(projectRoot, rel)))
  if (missing.length > 0) {
    throw new Error(`[prepare-win-runtime] Missing Windows native files: ${missing.join(', ')}`)
  }
  console.log('[prepare-win-runtime] All Windows x64 WeChat native DLLs are present.')
}

if (require.main === module) verifyWindowsRuntime()

module.exports = { verifyWindowsRuntime }
