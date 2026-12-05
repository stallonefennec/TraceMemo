import { existsSync } from 'node:fs'
import type { LuckyMediaItem } from '../shared/lucky-evidence'

export interface ImageVisualMetrics {
  dHash: string
  solidColorRatio: number
}

export interface PosterDetectionOptions {
  templateRepeatThreshold?: number
  dHashMaxDistance?: number
  solidColorRatioThreshold?: number
}

export function computeDHashFromBitmap(
  bitmap: Uint8Array | Buffer,
  width = 9,
  height = 8,
  isBgra = true
): string {
  if (bitmap.length < width * height * 4) return ''
  const gray = new Float32Array(width * height)
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 4
    const r = isBgra ? bitmap[offset + 2] : bitmap[offset]
    const g = bitmap[offset + 1]
    const b = isBgra ? bitmap[offset] : bitmap[offset + 2]
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b
  }

  let bits = 0n
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const left = gray[y * width + x]
      const right = gray[y * width + x + 1]
      bits = (bits << 1n) | (left > right ? 1n : 0n)
    }
  }
  return bits.toString(16).padStart(16, '0')
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64
  try {
    let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
    let dist = 0
    while (x > 0n) {
      x &= x - 1n
      dist += 1
    }
    return dist
  } catch {
    return 64
  }
}

export function computeSolidColorRatioFromBitmap(
  bitmap: Uint8Array | Buffer,
  pixelCount: number,
  isBgra = true
): number {
  if (pixelCount <= 0 || bitmap.length < pixelCount * 4) return 0
  const buckets = new Map<number, number>()
  let maxBucket = 0

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4
    const r = (isBgra ? bitmap[offset + 2] : bitmap[offset]) >> 4
    const g = bitmap[offset + 1] >> 4
    const b = (isBgra ? bitmap[offset] : bitmap[offset + 2]) >> 4
    const key = (r << 8) | (g << 4) | b
    const next = (buckets.get(key) || 0) + 1
    buckets.set(key, next)
    if (next > maxBucket) maxBucket = next
  }

  return Number((maxBucket / pixelCount).toFixed(4))
}

export function analyzeImageFileWithElectron(filePath: string): ImageVisualMetrics | null {
  if (!filePath || !process.versions?.electron || !existsSync(filePath)) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron')
    if (!electron?.nativeImage?.createFromPath) return null
    const img = electron.nativeImage.createFromPath(filePath)
    if (!img || img.isEmpty()) return null

    const dHashImg = img.resize({ width: 9, height: 8, quality: 'good' })
    const dHash = computeDHashFromBitmap(dHashImg.toBitmap(), 9, 8, true)

    const colorImg = img.resize({ width: 32, height: 32, quality: 'good' })
    const solidColorRatio = computeSolidColorRatioFromBitmap(colorImg.toBitmap(), 32 * 32, true)
    return { dHash, solidColorRatio }
  } catch {
    return null
  }
}

export function detectSuspectedPosters(
  mediaItems: LuckyMediaItem[],
  options: PosterDetectionOptions = {}
): number {
  const repeatThreshold = Math.max(2, options.templateRepeatThreshold ?? 3)
  const maxDist = Math.max(0, options.dHashMaxDistance ?? 5)
  const solidThreshold = options.solidColorRatioThreshold ?? 0.65

  const images = mediaItems.filter((item) => item.kind === 'image')
  const shaCounts = new Map<string, number>()
  for (const img of images) {
    if (img.sha256) {
      shaCounts.set(img.sha256, (shaCounts.get(img.sha256) || 0) + 1)
    }
  }

  const clusters: Array<{ representative: string; members: LuckyMediaItem[] }> = []
  for (const img of images) {
    if (!img.dHash) continue
    let matched = false
    for (const cluster of clusters) {
      if (hammingDistanceHex64(cluster.representative, img.dHash) <= maxDist) {
        cluster.members.push(img)
        matched = true
        break
      }
    }
    if (!matched) {
      clusters.push({ representative: img.dHash, members: [img] })
    }
  }

  const repeatedByDHash = new Set<string>()
  for (const cluster of clusters) {
    if (cluster.members.length >= repeatThreshold) {
      for (const member of cluster.members) {
        repeatedByDHash.add(member.mediaId)
      }
    }
  }

  let suspectedCount = 0
  for (const img of images) {
    const reasons: string[] = []
    if (
      (img.sha256 && (shaCounts.get(img.sha256) || 0) >= repeatThreshold) ||
      repeatedByDHash.has(img.mediaId)
    ) {
      reasons.push('高频同模板宣传图')
    }
    if (typeof img.solidColorRatio === 'number' && img.solidColorRatio >= solidThreshold) {
      reasons.push(`高纯色平面海报 (${Math.round(img.solidColorRatio * 100)}%)`)
    }
    if (reasons.length > 0) {
      img.suspectedPoster = true
      img.suspectedPosterReasons = reasons
      suspectedCount += 1
    } else {
      img.suspectedPoster = false
      img.suspectedPosterReasons = undefined
    }
  }

  return suspectedCount
}
