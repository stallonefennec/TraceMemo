import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { classifyMessageEvidence, isBoilerplateNotice } from '../shared/lucky-search'
import { hammingDistanceHex64, inspectImageFileNoise } from './lucky-image-noise'
import type {
  LuckyConversation,
  LuckyDataset,
  LuckyMediaItem,
  LuckyMessage,
  MediaKind
} from '../shared/lucky-evidence'
import type { Message } from '../shared/types'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm'])
const VOICE_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.opus', '.silk', '.amr'])

const ARCHIVE_JS_PREFIX = 'window.__WECHAT_EXPORT__'

interface RawExportConversation {
  id?: string
  name?: string
  type?: 'group' | 'user'
  avatarUrl?: string
  messageCount?: number
}

interface RawExportArchive {
  version?: number
  sourceId?: string
  name?: string
  exportedAt?: string
  conversations?: RawExportConversation[]
  messages?: Message[]
}

function formatUnixTimestamp(createTime: number): string {
  if (!createTime || !Number.isFinite(createTime)) return ''
  const ms = createTime > 1e12 ? createTime : createTime * 1000
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function normalizeCreateTimeSeconds(raw: unknown): number {
  const num = Number(raw || 0)
  if (!Number.isFinite(num) || num <= 0) return 0
  return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num)
}

function inferMediaKind(rawType: string | undefined, filePath: string): MediaKind {
  const typeLower = String(rawType || '').toLowerCase()
  if (typeLower === 'image' || typeLower === 'photo' || typeLower === 'sticker') return 'image'
  if (typeLower === 'video') return 'video'
  if (typeLower === 'voice' || typeLower === 'audio') return 'voice'
  if (typeLower === 'file') return 'file'

  const ext = extname(filePath).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (VOICE_EXTENSIONS.has(ext)) return 'voice'
  if (ext) return 'file'
  return 'other'
}

function extractRawMediaPath(message: Message): { relativePath: string; mediaType?: string; fileName?: string } | null {
  const anyMsg = message as unknown as Record<string, unknown>
  const contentData = (message.contentData || {}) as Record<string, unknown>

  const candidates = [
    message.exportMediaUrl,
    typeof anyMsg.mediaPath === 'string' ? anyMsg.mediaPath : undefined,
    typeof anyMsg.imagePath === 'string' ? anyMsg.imagePath : undefined,
    typeof anyMsg.filePath === 'string' ? anyMsg.filePath : undefined,
    typeof contentData.mediaPath === 'string' ? contentData.mediaPath : undefined,
    typeof contentData.filePath === 'string' ? contentData.filePath : undefined,
    message.voiceDataUrl && !message.voiceDataUrl.startsWith('data:') ? message.voiceDataUrl : undefined
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && !v.startsWith('data:'))

  if (candidates.length === 0) return null

  const relativePath = candidates[0].replaceAll('\\', '/')
  const mediaType =
    message.exportMediaType ||
    (typeof contentData.type === 'string' ? contentData.type : undefined) ||
    message.type
  const fileName =
    message.exportMediaName ||
    (typeof contentData.title === 'string' && mediaType === 'file' ? contentData.title : undefined) ||
    basename(relativePath.split(/[?#]/, 1)[0])

  return { relativePath, mediaType, fileName }
}

function resolveMediaAbsolutePath(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.split(/[?#]/, 1)[0].replace(/^\.\//, '')
  if (isAbsolute(cleanRel)) return cleanRel

  const direct = resolve(baseDir, cleanRel)
  if (existsSync(direct)) return direct

  const inMedia = resolve(baseDir, 'media', basename(cleanRel))
  if (existsSync(inMedia)) return inMedia

  const inImages = resolve(baseDir, 'images', basename(cleanRel))
  if (existsSync(inImages)) return inImages

  const inFiles = resolve(baseDir, 'files', basename(cleanRel))
  if (existsSync(inFiles)) return inFiles

  return direct
}

function parseExportDataJs(raw: string): RawExportArchive {
  const trimmed = raw.trim()
  const prefixIndex = trimmed.indexOf(ARCHIVE_JS_PREFIX)
  if (prefixIndex < 0) {
    return JSON.parse(trimmed) as RawExportArchive
  }
  const eqIndex = trimmed.indexOf('=', prefixIndex)
  let jsonText = trimmed.slice(eqIndex + 1).trim()
  if (jsonText.endsWith(';')) {
    jsonText = jsonText.slice(0, -1).trim()
  }
  return JSON.parse(jsonText) as RawExportArchive
}

async function locateSourceArchive(
  inputPath: string
): Promise<{
  baseDir: string
  archive: RawExportArchive
  sourceFormat: LuckyDataset['sourceFormat']
  fallbackName: string
}> {
  const resolved = resolve(inputPath)
  if (!existsSync(resolved)) {
    throw new Error(`路径不存在：${resolved}`)
  }

  const stat = statSync(resolved)
  if (stat.isFile()) {
    const rawText = await readFile(resolved, 'utf8')
    const baseDir = dirname(resolved)
    const fallbackName = basename(resolved, extname(resolved))
    if (resolved.endsWith('.js')) {
      return {
        baseDir: basename(baseDir) === 'data' ? dirname(baseDir) : baseDir,
        archive: parseExportDataJs(rawText),
        sourceFormat: 'tracememo-html-dir',
        fallbackName
      }
    }
    const parsed = JSON.parse(rawText) as RawExportArchive | Message[]
    if (Array.isArray(parsed)) {
      return {
        baseDir,
        archive: { name: fallbackName, messages: parsed },
        sourceFormat: 'generic-json',
        fallbackName
      }
    }
    return {
      baseDir,
      archive: parsed,
      sourceFormat: 'tracememo-json',
      fallbackName
    }
  }

  const htmlExportDataPath = join(resolved, 'data', 'export-data.js')
  if (existsSync(htmlExportDataPath)) {
    const rawText = await readFile(htmlExportDataPath, 'utf8')
    return {
      baseDir: resolved,
      archive: parseExportDataJs(rawText),
      sourceFormat: 'tracememo-html-dir',
      fallbackName: basename(resolved)
    }
  }

  const rootExportDataPath = join(resolved, 'export-data.js')
  if (existsSync(rootExportDataPath)) {
    const rawText = await readFile(rootExportDataPath, 'utf8')
    return {
      baseDir: resolved,
      archive: parseExportDataJs(rawText),
      sourceFormat: 'tracememo-html-dir',
      fallbackName: basename(resolved)
    }
  }

  const entries = await readdir(resolved, { withFileTypes: true })
  const jsonFiles = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase().endsWith('.json') &&
        entry.name !== '导出清单.json' &&
        entry.name !== 'conversations.json' &&
        entry.name !== 'package.json'
    )
    .map((entry) => join(resolved, entry.name))

  for (const jsonFile of jsonFiles) {
    try {
      const rawText = await readFile(jsonFile, 'utf8')
      const parsed = JSON.parse(rawText) as RawExportArchive | Message[]
      if (Array.isArray(parsed) && parsed.length > 0) {
        return {
          baseDir: resolved,
          archive: { name: basename(jsonFile, '.json'), messages: parsed },
          sourceFormat: 'generic-json',
          fallbackName: basename(resolved)
        }
      }
      if (!Array.isArray(parsed) && Array.isArray(parsed.messages)) {
        return {
          baseDir: resolved,
          archive: parsed,
          sourceFormat: 'tracememo-json',
          fallbackName: basename(resolved)
        }
      }
    } catch {
      // Skip non-chat JSON files
    }
  }

  throw new Error(
    '所选目录中未找到 TraceMemo 导出的 data/export-data.js 或包含 messages 的聊天记录 JSON 文件。'
  )
}

function extractQuoteText(message: Message): string {
  const data = (message.contentData || {}) as Record<string, unknown>
  const parts: string[] = []
  if (data.type === 'quote') {
    if (typeof data.referName === 'string' && data.referName) parts.push(data.referName)
    if (typeof data.referContent === 'string' && data.referContent) parts.push(data.referContent)
    if (typeof data.title === 'string' && data.title) parts.push(data.title)
  }
  if (Array.isArray(data.items)) {
    for (const item of data.items as Array<Record<string, unknown>>) {
      if (typeof item.content === 'string') parts.push(item.content)
      if (typeof item.title === 'string') parts.push(item.title)
    }
  }
  return parts.join(' ').trim()
}

export async function importTraceMemoExport(
  inputPath: string,
  ocrCacheLookup?: (sha256: string) => { text: string; engine?: string; language?: string | null } | null
): Promise<LuckyDataset> {
  const { baseDir, archive, sourceFormat, fallbackName } = await locateSourceArchive(inputPath)
  const rawMessages = Array.isArray(archive.messages) ? archive.messages : []
  const archiveName = String(archive.name || fallbackName || '微信聊天档案').trim()

  const convMap = new Map<string, LuckyConversation>()
  if (Array.isArray(archive.conversations)) {
    for (const conv of archive.conversations) {
      const id = String(conv.id || 'default')
      convMap.set(id, {
        id,
        name: String(conv.name || archiveName),
        type: conv.type === 'user' ? 'user' : 'group',
        messageCount: 0,
        avatarUrl: conv.avatarUrl
      })
    }
  }

  const defaultConvId = String(archive.sourceId || archive.conversations?.[0]?.id || 'default-chat')
  if (!convMap.has(defaultConvId)) {
    convMap.set(defaultConvId, {
      id: defaultConvId,
      name: archiveName,
      type: 'group',
      messageCount: 0
    })
  }

  const firstMediaBySha256 = new Map<string, string>()
  const senderSet = new Set<string>()
  const messages: LuckyMessage[] = []

  let imageCount = 0
  let existingImageCount = 0
  let duplicateImageCount = 0
  let likelyPosterImageCount = 0
  let ocrCompletedCount = 0
  const seenImageDHashes: Array<{ mediaId: string; dHash: string }> = []
  let minDate = ''
  let maxDate = ''

  for (let index = 0; index < rawMessages.length; index += 1) {
    const raw = rawMessages[index]
    const convId = String(raw.exportConversationId || defaultConvId)
    let conv = convMap.get(convId)
    if (!conv) {
      conv = {
        id: convId,
        name: String(raw.exportConversationName || archiveName),
        type: 'group',
        messageCount: 0
      }
      convMap.set(convId, conv)
    }
    conv.messageCount += 1

    const createTime = normalizeCreateTimeSeconds(raw.createTime)
    const datetime = String(raw.datetime || formatUnixTimestamp(createTime) || '')
    const datePart = datetime.slice(0, 10)
    if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
      if (!minDate || datePart < minDate) minDate = datePart
      if (!maxDate || datePart > maxDate) maxDate = datePart
    }

    const sender = String(raw.name || (raw.isSender ? '我' : raw.from || '未知成员')).trim()
    const senderId = String(raw.senderId || raw.from || sender)
    senderSet.add(sender)

    const stableId = String(raw.serverId || raw.localId || raw.id || `msg-${index}`)
    const messageId = `${convId}:${stableId}:${index}`
    const quoteText = extractQuoteText(raw)
    const content = String(raw.content || '')

    let media: LuckyMediaItem | undefined
    const mediaInfo = extractRawMediaPath(raw)
    if (mediaInfo) {
      const absolutePath = resolveMediaAbsolutePath(baseDir, mediaInfo.relativePath)
      const kind = inferMediaKind(mediaInfo.mediaType, mediaInfo.relativePath)
      let exists = false
      let sizeBytes = 0
      let sha256 = ''

      if (existsSync(absolutePath)) {
        try {
          const st = statSync(absolutePath)
          if (st.isFile()) {
            exists = true
            sizeBytes = st.size
            const fileBuffer = await readFile(absolutePath)
            sha256 = createHash('sha256').update(fileBuffer).digest('hex')
          }
        } catch {
          exists = false
        }
      }

      const mediaId = `${messageId}::${mediaInfo.relativePath}`
      let duplicateOfMediaId: string | undefined
      if (sha256) {
        const existingFirst = firstMediaBySha256.get(sha256)
        if (existingFirst) {
          duplicateOfMediaId = existingFirst
          if (kind === 'image') duplicateImageCount += 1
        } else {
          firstMediaBySha256.set(sha256, mediaId)
        }
      }

      const cachedOcr = sha256 && ocrCacheLookup ? ocrCacheLookup(sha256) : null
      const prefilledOcr =
        typeof (raw as unknown as Record<string, unknown>).ocrText === 'string'
          ? String((raw as unknown as Record<string, unknown>).ocrText)
          : ''
      const ocrText = cachedOcr?.text ?? prefilledOcr
      const ocrStatus =
        kind !== 'image'
          ? 'unsupported'
          : cachedOcr
            ? cachedOcr.text
              ? 'done'
              : 'empty'
            : prefilledOcr
              ? 'done'
              : 'pending'

      let dHash: string | undefined
      let solidBgRatio: number | undefined
      let isLikelyPoster = false
      let posterReason: string | undefined

      if (kind === 'image') {
        imageCount += 1
        if (exists) {
          existingImageCount += 1
          const noise = await inspectImageFileNoise(absolutePath)
          dHash = noise.dHash
          solidBgRatio = noise.solidBgRatio
        }
        if (ocrStatus === 'done' || ocrStatus === 'empty') ocrCompletedCount += 1

        if (isBoilerplateNotice(content) || isBoilerplateNotice(ocrText)) {
          isLikelyPoster = true
          posterReason = '疑似宣传海报（文案/OCR命中）'
        } else if (duplicateOfMediaId) {
          isLikelyPoster = true
          posterReason = '疑似重复宣传模板图'
        } else if (dHash) {
          const similar = seenImageDHashes.find((item) => hammingDistanceHex64(item.dHash, dHash!) <= 6)
          if (similar) {
            isLikelyPoster = true
            posterReason = '疑似同模板宣传海报'
          }
          seenImageDHashes.push({ mediaId, dHash })
        }

        if (!isLikelyPoster && typeof solidBgRatio === 'number' && solidBgRatio >= 0.45) {
          isLikelyPoster = true
          posterReason = `疑似纯色平面宣传海报（纯色占比 ${Math.round(solidBgRatio * 100)}%）`
        }

        if (isLikelyPoster) {
          likelyPosterImageCount += 1
        }
      }

      media = {
        mediaId,
        messageId,
        archiveIndex: index,
        kind,
        fileName: mediaInfo.fileName || basename(absolutePath),
        relativePath: mediaInfo.relativePath,
        absolutePath,
        exists,
        sizeBytes,
        sha256,
        duplicateOfMediaId,
        dHash,
        solidBgRatio,
        isLikelyPoster,
        posterReason,
        suspectedPosterReasons: posterReason ? [posterReason] : [],
        ocrText,
        ocrStatus,
        ocrEngine: cachedOcr?.engine,
        ocrLanguage: cachedOcr?.language
      }
    }

    const autoCategories = classifyMessageEvidence({ content, quoteText, media })

    messages.push({
      id: messageId,
      archiveIndex: index,
      conversationId: convId,
      conversationName: conv.name,
      sender,
      senderId,
      isSender: Boolean(raw.isSender),
      createTime,
      datetime,
      type: String(raw.type || (media ? media.kind : 'text')),
      content,
      quoteText: quoteText || undefined,
      media,
      autoCategories,
      rawMessage: raw
    })
  }

  const datasetId = createHash('sha1')
    .update(`${resolve(inputPath)}::${messages.length}::${archiveName}`)
    .digest('hex')
    .slice(0, 16)

  return {
    datasetId,
    name: archiveName,
    sourcePath: resolve(inputPath),
    sourceFormat,
    importedAt: new Date().toISOString(),
    messageCount: messages.length,
    conversationCount: convMap.size,
    imageCount,
    existingImageCount,
    duplicateImageCount,
    likelyPosterImageCount,
    ocrCompletedCount,
    dateRange: { start: minDate, end: maxDate },
    conversations: Array.from(convMap.values()),
    senders: Array.from(senderSet).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    messages
  }
}
