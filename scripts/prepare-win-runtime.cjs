/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('node:fs')
const path = require('node:path')

const projectRoot = path.resolve(__dirname, '..')

function materializeLuckyIcons() {
  const b64Path = path.join(projectRoot, 'build', 'zhifou-icon.b64')
  if (!fs.existsSync(b64Path)) return
  const png = Buffer.from(fs.readFileSync(b64Path, 'utf8').trim(), 'base64')
  const header = Buffer.alloc(22)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  header.writeUInt8(0, 6)
  header.writeUInt8(0, 7)
  header.writeUInt8(0, 8)
  header.writeUInt8(0, 9)
  header.writeUInt16LE(1, 10)
  header.writeUInt16LE(32, 12)
  header.writeUInt32LE(png.length, 14)
  header.writeUInt32LE(22, 18)
  fs.writeFileSync(path.join(projectRoot, 'build', 'icon.ico'), Buffer.concat([header, png]))
  fs.writeFileSync(path.join(projectRoot, 'build', 'icon.png'), png)
  fs.writeFileSync(path.join(projectRoot, 'resources', 'icon.png'), png)
  console.log('[prepare-win-runtime] Materialized Lucky（知否） 256x256 icon.ico and icon.png.')
}

function verifyWindowsRuntime() {
  materializeLuckyIcons()
  const ocrNativePath = path.join(
    projectRoot,
    'node_modules',
    '@napi-rs',
    'system-ocr-win32-x64-msvc',
    'system-ocr.win32-x64-msvc.node'
  )
  if (!fs.existsSync(ocrNativePath)) {
    throw new Error(`[prepare-win-runtime] Missing Windows System OCR native module: ${ocrNativePath}`)
  }
  console.log('[prepare-win-runtime] Windows x64 System OCR native module verified.')
}

if (require.main === module) verifyWindowsRuntime()

module.exports = { verifyWindowsRuntime, materializeLuckyIcons }
