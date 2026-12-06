import { createHash } from 'node:crypto'

export const POSTER_SOLID_BG_THRESHOLD = 0.65
export const DHASH_TEMPLATE_MAX_DISTANCE = 6

export interface ImageNoiseMetrics {
  dHash?: string
  solidBgRatio: number
  isLikelyPoster: boolean
  posterReason?: string
}

export interface RgbaFrame {
  width: number
  height: number
  data: Uint8Array | Buffer
}

/**
 * Compute 64-bit difference hash (dHash) and dominant flat-color background ratio
 * from a downsampled RGBA/BGRA bitmap (e.g. 32x32). Pure JS, zero native deps.
 */
export function analyzeRgbaBitmapForPoster(frame: RgbaFrame): {
  dHash: string
  solidBgRatio: number
} {
  const { width, height, data } = frame
  if (!width || !height || data.length < width * height * 4) {
    return { dHash: '', solidBgRatio: 0 }
  }

  // 1. Dominant quantized color bucket ratio (quantize RGB into 16-step buckets)
  // Flat promotional posters (e.g. property notices with solid pink/white/blue canvas)
  // typically have >= 65% of pixels falling into the top 2 flat color buckets.
  const bucketCounts = new Map<number, number>()
  const totalPixels = width * height
  for (let i = 0; i < totalPixels; i += 1) {
    const offset = i * 4
    const r = data[offset] >> 4
    const g = data[offset + 1] >> 4
    const b = data[offset + 2] >> 4
    const key = (r << 8) | (g << 4) | b
    bucketCounts.set(key, (bucketCounts.get(key) || 0) + 1)
  }

  let top1 = 0
  let top2 = 0
  for (const count of bucketCounts.values()) {
    if (count >= top1) {
      top2 = top1
      top1 = count
    } else if (count > top2) {
      top2 = count
    }
  }
  const solidBgRatio = Number(((top1 + top2) / totalPixels).toFixed(3))

  // 2. 8x8 dHash by sampling a 9x8 grid of luma values
  let bits = 0n
  for (let row = 0; row < 8; row += 1) {
    const y = Math.min(height - 1, Math.floor(((row + 0.5) * height) / 8))
    for (let col = 0; col < 8; col += 1) {
      const x1 = Math.min(width - 1, Math.floor(((col + 0.5) * width) / 9))
      const x2 = Math.min(width - 1, Math.floor(((col + 1.5) * width) / 9))
      const o1 = (y * width + x1) * 4
      const o2 = (y * width + x2) * 4
      const l1 = data[o1] * 0.299 + data[o1 + 1] * 0.587 + data[o1 + 2] * 0.114
      const l2 = data[o2] * 0.299 + data[o2 + 1] * 0.587 + data[o2 + 2] * 0.114
      bits = (bits << 1n) | (l1 > l2 ? 1n : 0n)
    }
  }

  const dHash = bits.toString(16).padStart(16, '0')
  return { dHash, solidBgRatio }
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64
  try {
    let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
    let dist = 0
    while (xor > 0n) {
      dist += Number(xor & 1n)
      xor >>= 1n
    }
    return dist
  } catch {
    return 64
  }
}

export async function inspectImageFileNoise(filePath: string): Promise<{
  dHash?: string
  solidBgRatio: number
}> {
  try {
    const electronMod = await import('electron')
    const nativeImage = electronMod.nativeImage
    if (!nativeImage) return { solidBgRatio: 0 }

    const img = nativeImage.createFromPath(filePath)
    if (img.isEmpty()) return { solidBgRatio: 0 }

    const resized = img.resize({ width: 32, height: 32, quality: 'good' })
    const bitmap = resized.toBitmap()
    const size = resized.getSize()
    if (!size.width || !size.height || bitmap.length < size.width * size.height * 4) {
      return { solidBgRatio: 0 }
    }
    return analyzeRgbaBitmapForPoster({
      width: size.width,
      height: size.height,
      data: bitmap
    })
  } catch {
    return { solidBgRatio: 0 }
  }
}

export async function inspectImageBufferNoise(buffer: Buffer): Promise<{
  sha256: string
  dHash?: string
  solidBgRatio: number
}> {
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  try {
    const electronMod = await import('electron')
    const nativeImage = electronMod.nativeImage
    if (!nativeImage) return { sha256, solidBgRatio: 0 }

    const img = nativeImage.createFromBuffer(buffer)
    if (img.isEmpty()) return { sha256, solidBgRatio: 0 }

    const resized = img.resize({ width: 32, height: 32, quality: 'good' })
    const bitmap = resized.toBitmap()
    const size = resized.getSize()
    if (!size.width || !size.height || bitmap.length < size.width * size.height * 4) {
      return { sha256, solidBgRatio: 0 }
    }
    const metrics = analyzeRgbaBitmapForPoster({
      width: size.width,
      height: size.height,
      data: bitmap
    })
    return { sha256, ...metrics }
  } catch {
    return { sha256, solidBgRatio: 0 }
  }
}
