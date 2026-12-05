import { app } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { systemOcrService } from './services/system-ocr-service'
import { classifyMessageEvidence } from '../shared/lucky-search'
import {
  APP_BRAND_NAME,
  type LuckyDataset,
  type LuckyMediaItem,
  type LuckyOcrCapability,
  type LuckyOcrProgress
} from '../shared/lucky-evidence'

interface CachedOcrEntry {
  text: string
  status: 'done' | 'empty'
  engine: string
  language: string | null
  updatedAt: string
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff'
}

export class LuckyOcrManager {
  private cache = new Map<string, CachedOcrEntry>()
  private cacheLoaded = false
  private cancelRequested = false
  private running = false
  private customCachePath?: string

  constructor(cachePath?: string) {
    this.customCachePath = cachePath
  }

  private getCachePath(): string {
    if (this.customCachePath) return this.customCachePath
    return join(app.getPath('userData'), 'lucky-ocr-cache.json')
  }

  async loadCache(): Promise<void> {
    if (this.cacheLoaded) return
    this.cacheLoaded = true
    const cachePath = this.getCachePath()
    if (!existsSync(cachePath)) return
    try {
      const raw = JSON.parse(await readFile(cachePath, 'utf8')) as Record<string, CachedOcrEntry>
      for (const [sha, entry] of Object.entries(raw || {})) {
        if (entry && typeof entry.text === 'string') {
          this.cache.set(sha, entry)
        }
      }
    } catch {
      // Ignore corrupt cache and rebuild cleanly
    }
  }

  private async saveCache(): Promise<void> {
    const cachePath = this.getCachePath()
    await mkdir(dirname(cachePath), { recursive: true })
    const serialized: Record<string, CachedOcrEntry> = {}
    for (const [sha, entry] of this.cache.entries()) {
      serialized[sha] = entry
    }
    await writeFile(cachePath, JSON.stringify(serialized, null, 2), 'utf8')
  }

  lookupCached(sha256: string): { text: string; engine?: string; language?: string | null } | null {
    const hit = this.cache.get(sha256)
    if (!hit) return null
    return { text: hit.text, engine: hit.engine, language: hit.language }
  }

  async getCapability(force = false): Promise<LuckyOcrCapability> {
    const cap = await systemOcrService.getCapability(force)
    const chineseReady =
      cap.available && (cap.platform === 'darwin' || /^zh/i.test(cap.language ?? ''))
    let message = String(cap.message || '').replaceAll('TraceMemo', APP_BRAND_NAME)
    if (cap.available && cap.platform === 'win32' && !chineseReady) {
      message = `Windows 本地 OCR 可用（当前识别语言：${cap.language ?? '跟随系统'}）。如需识别中文图片，请确认 Windows「语言和区域」已安装简体中文 OCR 组件（纯离线，应用不会自动联网下载）。`
    }
    return {
      available: cap.available,
      engine: cap.engine,
      platform: cap.platform,
      arch: cap.arch,
      language: cap.language,
      chineseReady,
      message
    }
  }

  async recognizeMediaItem(media: LuckyMediaItem): Promise<LuckyMediaItem> {
    await this.loadCache()
    if (media.kind !== 'image' || !media.exists || !existsSync(media.absolutePath)) {
      return {
        ...media,
        ocrStatus: media.kind === 'image' ? 'error' : 'unsupported',
        ocrError: media.exists ? undefined : '本地图片文件不存在'
      }
    }

    if (media.sha256) {
      const cached = this.cache.get(media.sha256)
      if (cached) {
        return {
          ...media,
          ocrText: cached.text,
          ocrStatus: cached.status,
          ocrEngine: cached.engine,
          ocrLanguage: cached.language,
          ocrError: undefined
        }
      }
    }

    const ext = extname(media.absolutePath).toLowerCase()
    const mime = MIME_BY_EXT[ext] || 'image/png'
    const buffer = await readFile(media.absolutePath)
    const imageDataUrl = `data:${mime};base64,${buffer.toString('base64')}`

    const result = await systemOcrService.recognize({
      imageDataUrl,
      imageHash: media.sha256 || undefined
    })

    if (result.success) {
      const updated: LuckyMediaItem = {
        ...media,
        ocrText: result.text,
        ocrStatus: result.text.trim() ? 'done' : 'empty',
        ocrEngine: result.engine,
        ocrLanguage: result.language,
        ocrError: undefined
      }
      if (media.sha256) {
        this.cache.set(media.sha256, {
          text: updated.ocrText,
          status: updated.ocrStatus === 'done' ? 'done' : 'empty',
          engine: result.engine,
          language: result.language,
          updatedAt: new Date().toISOString()
        })
      }
      return updated
    }

    if (result.errorCode === 'OCR_EMPTY_RESULT') {
      const updated: LuckyMediaItem = {
        ...media,
        ocrText: '',
        ocrStatus: 'empty',
        ocrEngine: result.engine,
        ocrLanguage: result.language,
        ocrError: undefined
      }
      if (media.sha256) {
        this.cache.set(media.sha256, {
          text: '',
          status: 'empty',
          engine: result.engine,
          language: result.language,
          updatedAt: new Date().toISOString()
        })
      }
      return updated
    }

    return {
      ...media,
      ocrStatus: 'error',
      ocrEngine: result.engine,
      ocrError: result.error || result.errorCode || '本地 OCR 识别失败'
    }
  }

  cancelBatch(): void {
    this.cancelRequested = true
  }

  async runBatchOcr(
    dataset: LuckyDataset,
    onProgress?: (progress: LuckyOcrProgress) => void
  ): Promise<LuckyOcrProgress> {
    await this.loadCache()
    this.cancelRequested = false
    this.running = true

    const imageMessages = dataset.messages.filter(
      (msg) => msg.media && msg.media.kind === 'image' && msg.media.exists
    )

    const progress: LuckyOcrProgress = {
      running: true,
      processed: 0,
      total: imageMessages.length,
      succeeded: 0,
      empty: 0,
      failed: 0,
      cached: 0
    }
    onProgress?.({ ...progress })

    try {
      for (const msg of imageMessages) {
        if (this.cancelRequested) break
        const media = msg.media!
        progress.currentFile = media.fileName
        const wasCached = Boolean(media.sha256 && this.cache.has(media.sha256))
        const updated = await this.recognizeMediaItem(media)
        msg.media = updated
        msg.autoCategories = classifyMessageEvidence(msg)

        progress.processed += 1
        if (wasCached) progress.cached += 1
        if (updated.ocrStatus === 'done') progress.succeeded += 1
        else if (updated.ocrStatus === 'empty') progress.empty += 1
        else progress.failed += 1

        onProgress?.({ ...progress })
      }
      await this.saveCache()
      dataset.ocrCompletedCount = dataset.messages.filter(
        (msg) =>
          msg.media?.kind === 'image' &&
          (msg.media.ocrStatus === 'done' || msg.media.ocrStatus === 'empty')
      ).length
    } finally {
      this.running = false
      progress.running = false
      progress.currentFile = undefined
      onProgress?.({ ...progress })
    }

    return progress
  }

  isRunning(): boolean {
    return this.running
  }
}

export const luckyOcrManager = new LuckyOcrManager()
