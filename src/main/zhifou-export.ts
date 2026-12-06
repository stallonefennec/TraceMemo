import { app, type BrowserWindow } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { renderExportPage } from './export-html-template'
import {
  cancelExport,
  readHtmlArchive,
  revealExport,
  runExport,
  writeHtmlArchive,
  writeZipArchive,
  type HtmlExportArchive
} from './export-service'
import {
  DHASH_TEMPLATE_MAX_DISTANCE,
  POSTER_SOLID_BG_THRESHOLD,
  hammingDistanceHex64,
  inspectImageFileNoise
} from './lucky-image-noise'
import type { ExportCleaningOptions, ExportRequest, ExportResult } from '../shared/export'
import type { Message } from '../shared/types'

export const ZHIFOU_BRAND_NAME = 'TraceMemo(知否)'
export const DEFAULT_CLEANING_TOPICS = ['电梯', '维保', '漏水', '天台', '停运', '故障', '维修']
export const DEFAULT_EXCLUDE_KEYWORDS = [
  '文明养犬',
  '文明停车',
  '温馨提示',
  '节日快乐',
  '社区活动',
  '便民服务',
  '缴费通知',
  '广告'
]
export const DEFAULT_CONTEXT_WINDOW_SEC = 120

const IMAGE_EXT_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp)$/i

const ZHIFOU_ENHANCED_CSS = `
.zhifou-cleaning-panel {
  margin-top: 12px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 12px 16px;
  box-shadow: 0 4px 16px #29483b0d;
}
.zhifou-cleaning-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.zhifou-cleaning-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
}
.zhifou-cleaning-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.zhifou-chip-btn {
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 5px 11px;
  background: #f7faf8;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.zhifou-chip-btn:hover { background: var(--accent-soft); border-color: #b7d7c8; }
.zhifou-chip-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
.zhifou-candidate-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.zhifou-candidate-card {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 7px 12px;
  background: #f7faf8;
  color: var(--text);
  font: inherit;
  cursor: pointer;
  transition: all .15s ease;
}
.zhifou-candidate-card:hover { background: var(--accent-soft); border-color: #9bc8b5; }
.zhifou-candidate-card.active {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.zhifou-candidate-card strong { font-size: 15px; font-variant-numeric: tabular-nums; }
.zhifou-candidate-card span { font-size: 12px; opacity: .9; }
.zhifou-cleaning-panel.collapsed .zhifou-candidate-grid,
.zhifou-cleaning-panel.collapsed .zhifou-poster-drawer { display: none; }
.zhifou-media-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 6px;
}
.zhifou-mini-btn {
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 3px 8px;
  background: #f7faf8;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.zhifou-mini-btn:hover {
  background: var(--accent-soft);
  border-color: #9bc8b5;
  color: var(--accent);
}
.zhifou-poster-drawer {
  margin-top: 10px;
  border: 1px dashed #c8d7cf;
  border-radius: 12px;
  padding: 8px 12px;
  background: #f9fbfa;
}
.zhifou-poster-summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.zhifou-poster-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.zhifou-blocked-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.zhifou-poster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px;
  margin-top: 10px;
  max-height: 320px;
  overflow-y: auto;
}
.zhifou-poster-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px;
  background: #fff;
}
.zhifou-poster-card img {
  width: 100%;
  height: 112px;
  object-fit: cover;
  border-radius: 6px;
  background: #edf2f0;
  cursor: zoom-in;
}
.zhifou-poster-meta {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.4;
}
.zhifou-poster-reason {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 5px;
  background: #fff3e0;
  color: #8a5300;
  font-size: 11px;
  font-weight: 600;
}
.archive-footer {
  margin-top: 10px;
  padding: 8px 4px 2px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  border-top: 1px solid var(--border);
}
`

export interface CleaningTopicMatch {
  topic: string
  textCount: number
  mediaCount: number
  totalCount: number
  matchedIndices: number[]
}

export interface TopicMatchOptions {
  contextWindowSec?: number
  sameSenderOnly?: boolean
  excludeKeywords?: string[]
  excludeLikelyPosters?: boolean
}

const isMediaMessage = (message: Message): boolean => {
  const type = String(message.type || '')
  return (
    type === '图片' ||
    type === '视频' ||
    type === '文件' ||
    type === 'image' ||
    type === 'video' ||
    Boolean(message.exportMediaUrl) ||
    Boolean(message.img)
  )
}

const isImageMessage = (message: Message): boolean => {
  const mediaType = String(message.exportMediaType || message.contentData?.type || '').toLowerCase()
  if (mediaType === 'image') return true
  const type = String(message.type || '').toLowerCase()
  if ((type === '图片' || type === 'image') && Boolean(message.exportMediaUrl)) return true
  return Boolean(message.exportMediaUrl && IMAGE_EXT_PATTERN.test(message.exportMediaUrl))
}

const messageTextForCleaning = (message: Message): string =>
  [
    message.content || '',
    message.name || '',
    message.from || '',
    message.exportMediaName || '',
    message.exportMediaUrl || ''
  ]
    .join(' ')
    .toLowerCase()

const messageBodyForExclude = (message: Message): string =>
  [
    message.content || '',
    message.exportMediaName || '',
    message.contentData && 'title' in message.contentData ? message.contentData.title || '' : ''
  ]
    .join(' ')
    .toLowerCase()

const normalizeSenderIdentity = (message: Message): string => {
  if (message.senderId && message.senderId.trim()) return message.senderId.trim()
  if (message.isSender) return '__self__'
  return String(message.name || message.from || '').trim()
}

function findMatchingExcludeKeyword(text: string, excludeKeywords: string[]): string | null {
  const lower = text.toLowerCase()
  for (const kw of excludeKeywords) {
    const normalized = kw.trim().toLowerCase()
    if (normalized && lower.includes(normalized)) {
      return kw.trim()
    }
  }
  return null
}

function normalizeExcludeKeywords(options?: ExportCleaningOptions): string[] {
  if (options?.excludeKeywords) {
    return options.excludeKeywords.map((k) => k.trim()).filter(Boolean)
  }
  return [...DEFAULT_EXCLUDE_KEYWORDS]
}

function normalizeTopics(options?: ExportCleaningOptions): string[] {
  const raw = options?.topics && options.topics.length > 0 ? options.topics : DEFAULT_CLEANING_TOPICS
  return raw.map((t) => t.trim()).filter(Boolean)
}

async function computeFileSha256(filePath: string): Promise<string> {
  const buf = await readFile(filePath)
  return createHash('sha256').update(buf).digest('hex')
}

export async function annotateArchivePosterNoise(
  messages: Message[],
  outputDir?: string,
  cleaning?: ExportCleaningOptions
): Promise<{ analyzedImages: number; suspectedPosterCount: number }> {
  const topics = normalizeTopics(cleaning).map((t) => t.toLowerCase())
  const excludeKeywords = normalizeExcludeKeywords(cleaning)

  const seenSha256 = new Set<string>()
  const seenDHashes: string[] = []
  let analyzedImages = 0
  let suspectedPosterCount = 0

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]
    if (!isImageMessage(msg)) continue
    analyzedImages += 1

    if (outputDir && msg.exportMediaUrl) {
      const cleanRel = msg.exportMediaUrl.split(/[?#]/, 1)[0].replace(/^\/+/, '')
      const absPath = join(outputDir, cleanRel)
      if (existsSync(absPath)) {
        if (!msg.exportMediaSha256) {
          msg.exportMediaSha256 = await computeFileSha256(absPath)
        }
        if (!msg.exportMediaDHash || typeof msg.exportMediaSolidBgRatio !== 'number') {
          const metrics = await inspectImageFileNoise(absPath)
          if (!msg.exportMediaDHash && metrics.dHash) msg.exportMediaDHash = metrics.dHash
          if (typeof msg.exportMediaSolidBgRatio !== 'number') {
            msg.exportMediaSolidBgRatio = metrics.solidBgRatio
          }
        }
      }
    }

    let isPoster = false
    let reason: string | undefined

    // Layer 1: Exclude blacklist on message itself or same-sender adjacent text (±120s)
    const ownText = messageBodyForExclude(msg)
    const ownTopicHit = topics.some((t) => ownText.includes(t))
    const ownExcludeHit = !ownTopicHit ? findMatchingExcludeKeyword(ownText, excludeKeywords) : null
    if (ownExcludeHit) {
      isPoster = true
      reason = `命中排除词黑名单（${ownExcludeHit}）`
    } else if (!ownTopicHit) {
      const msgSender = normalizeSenderIdentity(msg)
      const msgTime = Number(msg.createTime || 0)
      const msgConv = msg.exportConversationId || ''
      for (let d = -4; d <= 4; d += 1) {
        if (d === 0) continue
        const j = i + d
        if (j < 0 || j >= messages.length) continue
        const adj = messages[j]
        if ((adj.exportConversationId || '') !== msgConv) continue
        if (msgSender && normalizeSenderIdentity(adj) !== msgSender) continue
        const adjTime = Number(adj.createTime || 0)
        if (msgTime > 0 && adjTime > 0 && Math.abs(adjTime - msgTime) > DEFAULT_CONTEXT_WINDOW_SEC) {
          continue
        }
        const adjText = messageBodyForExclude(adj)
        if (topics.some((t) => adjText.includes(t))) continue
        const adjExcludeHit = findMatchingExcludeKeyword(adjText, excludeKeywords)
        if (adjExcludeHit) {
          isPoster = true
          reason = `命中排除词黑名单（${adjExcludeHit}）`
          break
        }
      }
    }

    // Layer 2: Exact SHA-256 duplicate or 64-bit dHash template similarity
    if (!isPoster && msg.exportMediaSha256) {
      if (seenSha256.has(msg.exportMediaSha256)) {
        isPoster = true
        reason = '疑似重复宣传模板图（SHA-256 一致）'
      } else {
        seenSha256.add(msg.exportMediaSha256)
      }
    }

    if (!isPoster && msg.exportMediaDHash) {
      const similar = seenDHashes.some(
        (prev) => hammingDistanceHex64(prev, msg.exportMediaDHash!) <= DHASH_TEMPLATE_MAX_DISTANCE
      )
      if (similar) {
        isPoster = true
        reason = '疑似同模板宣传图（dHash 近似）'
      }
      seenDHashes.push(msg.exportMediaDHash)
    } else if (msg.exportMediaDHash) {
      seenDHashes.push(msg.exportMediaDHash)
    }

    // Layer 3: Flat solid-color background >= 65%
    if (
      !isPoster &&
      typeof msg.exportMediaSolidBgRatio === 'number' &&
      msg.exportMediaSolidBgRatio >= POSTER_SOLID_BG_THRESHOLD
    ) {
      isPoster = true
      reason = `疑似平面宣传海报（纯色占比 ${Math.round(msg.exportMediaSolidBgRatio * 100)}%）`
    }

    msg.exportMediaIsLikelyPoster = isPoster
    msg.exportMediaPosterReason = reason
    if (isPoster) suspectedPosterCount += 1
  }

  return { analyzedImages, suspectedPosterCount }
}

export function computeTopicMatches(
  messages: Message[],
  topic: string,
  optionsOrWindowSec: number | TopicMatchOptions = DEFAULT_CONTEXT_WINDOW_SEC
): CleaningTopicMatch {
  const opts: TopicMatchOptions =
    typeof optionsOrWindowSec === 'number'
      ? { contextWindowSec: optionsOrWindowSec }
      : optionsOrWindowSec
  const contextWindowSec = opts.contextWindowSec ?? DEFAULT_CONTEXT_WINDOW_SEC
  const sameSenderOnly = opts.sameSenderOnly ?? true
  const excludeLikelyPosters = opts.excludeLikelyPosters ?? true
  const excludeKeywords = opts.excludeKeywords ?? DEFAULT_EXCLUDE_KEYWORDS

  const keyword = topic.trim().toLowerCase()
  if (!keyword) {
    return { topic, textCount: 0, mediaCount: 0, totalCount: 0, matchedIndices: [] }
  }

  const directHits: number[] = []
  const matchedSet = new Set<number>()

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (excludeLikelyPosters && msg.exportMediaIsLikelyPoster) continue
    if (findMatchingExcludeKeyword(messageBodyForExclude(msg), excludeKeywords)) continue
    if (messageTextForCleaning(msg).includes(keyword)) {
      directHits.push(i)
      matchedSet.add(i)
    }
  }

  for (const hitIdx of directHits) {
    const anchor = messages[hitIdx]
    const anchorTime = Number(anchor.createTime || 0)
    const anchorConv = anchor.exportConversationId || ''
    const anchorSender = normalizeSenderIdentity(anchor)

    for (let delta = -6; delta <= 6; delta++) {
      if (delta === 0) continue
      const idx = hitIdx + delta
      if (idx < 0 || idx >= messages.length) continue
      const candidate = messages[idx]
      if ((candidate.exportConversationId || '') !== anchorConv) continue
      if (!isMediaMessage(candidate)) continue
      if (excludeLikelyPosters && candidate.exportMediaIsLikelyPoster) continue
      if (findMatchingExcludeKeyword(messageBodyForExclude(candidate), excludeKeywords)) continue
      if (sameSenderOnly && anchorSender) {
        const candSender = normalizeSenderIdentity(candidate)
        if (candSender && candSender !== anchorSender) continue
      }
      const candTime = Number(candidate.createTime || 0)
      const timeOk =
        anchorTime > 0 && candTime > 0
          ? Math.abs(candTime - anchorTime) <= contextWindowSec
          : Math.abs(delta) <= 2
      if (timeOk) {
        matchedSet.add(idx)
      }
    }
  }

  const matchedIndices = Array.from(matchedSet).sort((a, b) => a - b)
  let mediaCount = 0
  let textCount = 0
  for (const idx of matchedIndices) {
    if (isMediaMessage(messages[idx])) mediaCount++
    else textCount++
  }

  return {
    topic: topic.trim(),
    textCount,
    mediaCount,
    totalCount: matchedIndices.length,
    matchedIndices
  }
}

export function filterMessagesByCleaningTopics(
  messages: Message[],
  options: ExportCleaningOptions
): Message[] {
  const topics = normalizeTopics(options)
  if (!options.enabled || !options.onlyMatched || topics.length === 0) {
    return messages
  }
  const union = new Set<number>()
  const windowSec = options.contextWindowSec ?? DEFAULT_CONTEXT_WINDOW_SEC
  const sameSenderOnly = options.sameSenderContextOnly ?? true
  const excludeKeywords = normalizeExcludeKeywords(options)
  for (const topic of topics) {
    for (const idx of computeTopicMatches(messages, topic, {
      contextWindowSec: windowSec,
      sameSenderOnly,
      excludeKeywords,
      excludeLikelyPosters: true
    }).matchedIndices) {
      union.add(idx)
    }
  }
  return Array.from(union)
    .sort((a, b) => a - b)
    .map((idx) => messages[idx])
}

const UPSTREAM_IMAGE_RENDER_SNIPPET = `    if (mediaUrl && mediaType === 'image') {
      media = '<img class="media-image" data-preview src="' + mediaUrl + '" alt="图片">'
    }`

const UPSTREAM_MATCHING_SNIPPET = `  const matchingMessages = () => {
    const term = query.value.trim().toLowerCase()
    return allMessages.filter((message) =>
      (activeConversation === 'all' || message.exportConversationId === activeConversation) &&
      (activeKind === 'all' || kindOf(message) === activeKind) &&
      (!term ||
        searchText(message).includes(term) ||
        exportedImageOrVideoFileStem(message) === term)
    )
  }`

const UPSTREAM_LIST_CLICK_SNIPPET = `    const image = event.target.closest('img[data-preview]')
    if (!image) return
    openLightbox(image.src)`

function buildInlineMatchingReplacement(
  topics: string[],
  excludeKeywords: string[],
  contextWindowSec: number,
  sameSenderOnlyDefault: boolean
): string {
  const safeTopicsJson = JSON.stringify(topics)
  const safeExcludeJson = JSON.stringify(excludeKeywords)
  const windowSec = Math.max(30, Number(contextWindowSec) || DEFAULT_CONTEXT_WINDOW_SEC)
  const sameSenderJson = JSON.stringify(Boolean(sameSenderOnlyDefault))
  return `  const ZHIFOU_TOPICS = ${safeTopicsJson}
  const ZHIFOU_EXCLUDE_KEYWORDS = ${safeExcludeJson}
  const ZHIFOU_CONTEXT_WINDOW_SEC = ${windowSec}
  let zhifouActiveTopic = ''
  let zhifouIncludeLinkedMedia = true
  let zhifouSameSenderOnly = ${sameSenderJson}
  const zhifouStorageKey = 'zhifou_filter_v1::' + (archive.name || 'default')
  const zhifouLoadFilterState = () => {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(zhifouStorageKey) : null
      if (!raw) return { hiddenMediaKeys: [], blockedSenders: [], restoredPosterKeys: [] }
      const parsed = JSON.parse(raw)
      return {
        hiddenMediaKeys: Array.isArray(parsed.hiddenMediaKeys) ? parsed.hiddenMediaKeys : [],
        blockedSenders: Array.isArray(parsed.blockedSenders) ? parsed.blockedSenders : [],
        restoredPosterKeys: Array.isArray(parsed.restoredPosterKeys) ? parsed.restoredPosterKeys : []
      }
    } catch {
      return { hiddenMediaKeys: [], blockedSenders: [], restoredPosterKeys: [] }
    }
  }
  const zhifouFilterState = zhifouLoadFilterState()
  const zhifouSaveFilterState = () => {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(zhifouStorageKey, JSON.stringify(zhifouFilterState))
      }
    } catch {
      // ignore file:// storage errors
    }
  }
  const zhifouMsgKey = (message) =>
    String(
      message.id ||
        ((message.exportConversationId || '') + '_' + (message.localId ?? '') + '_' + (message.createTime ?? '') + '_' + (message.exportMediaUrl || ''))
    )
  const zhifouSenderName = (message) =>
    String(message.name || (message.isSender ? '我' : '联系人')).trim()
  const zhifouSenderIdentity = (message) => {
    if (message.senderId && String(message.senderId).trim()) return String(message.senderId).trim()
    if (message.isSender) return '__self__'
    return zhifouSenderName(message)
  }
  const zhifouIsMedia = (message) => {
    const k = kindOf(message)
    return k === 'media' || k === 'file' || Boolean(message.exportMediaUrl || message.img)
  }
  const zhifouIsImage = (message) => {
    const mt = String(message.exportMediaType || (message.contentData && message.contentData.type) || '').toLowerCase()
    if (mt === 'image') return true
    return Boolean(message.exportMediaUrl && /\\.(?:png|jpe?g|webp|gif|bmp)$/i.test(String(message.exportMediaUrl)))
  }
  const zhifouSuppressedReason = (message) => {
    if (!zhifouIsImage(message)) return ''
    const key = zhifouMsgKey(message)
    if (zhifouFilterState.hiddenMediaKeys.includes(key)) return 'hidden'
    if (zhifouFilterState.blockedSenders.includes(zhifouSenderName(message))) return 'blocked'
    if (message.exportMediaIsLikelyPoster && !zhifouFilterState.restoredPosterKeys.includes(key)) return 'poster'
    return ''
  }
  const zhifouHitsExclude = (message) => {
    if (!ZHIFOU_EXCLUDE_KEYWORDS.length) return false
    const text = [
      message.content || '',
      message.exportMediaName || '',
      (message.contentData && message.contentData.title) || ''
    ].join(' ').toLowerCase()
    if (!text.trim()) return false
    return ZHIFOU_EXCLUDE_KEYWORDS.some((kw) => text.includes(String(kw).toLowerCase()))
  }
  const zhifouComputeMatchedSet = (term) => {
    const normalized = String(term || '').trim().toLowerCase()
    const set = new Set()
    if (!normalized) return set
    const hits = []
    for (let i = 0; i < allMessages.length; i++) {
      const m = allMessages[i]
      if (zhifouSuppressedReason(m)) continue
      if (zhifouHitsExclude(m)) continue
      if (searchText(m).includes(normalized) || exportedImageOrVideoFileStem(m) === normalized) {
        hits.push(i)
        set.add(i)
      }
    }
    if (!zhifouIncludeLinkedMedia) return set
    for (const hitIdx of hits) {
      const anchor = allMessages[hitIdx]
      const anchorTime = Number(anchor.createTime || 0)
      const anchorConv = anchor.exportConversationId || ''
      const anchorSender = zhifouSenderIdentity(anchor)
      for (let d = -6; d <= 6; d++) {
        if (d === 0) continue
        const idx = hitIdx + d
        if (idx < 0 || idx >= allMessages.length) continue
        const cand = allMessages[idx]
        if ((cand.exportConversationId || '') !== anchorConv) continue
        if (!zhifouIsMedia(cand)) continue
        if (zhifouSuppressedReason(cand)) continue
        if (zhifouHitsExclude(cand)) continue
        if (zhifouSameSenderOnly && anchorSender) {
          const candSender = zhifouSenderIdentity(cand)
          if (candSender && candSender !== anchorSender) continue
        }
        const candTime = Number(cand.createTime || 0)
        const timeOk = anchorTime > 0 && candTime > 0
          ? Math.abs(candTime - anchorTime) <= ZHIFOU_CONTEXT_WINDOW_SEC
          : Math.abs(d) <= 2
        if (timeOk) set.add(idx)
      }
    }
    return set
  }
  const zhifouRenderTopicCards = () => {
    const grid = document.getElementById('zhifou-candidate-grid')
    if (!grid) return
    grid.innerHTML = ZHIFOU_TOPICS.map((topic) => {
      const set = zhifouComputeMatchedSet(topic)
      let imgCount = 0
      set.forEach((idx) => { if (zhifouIsMedia(allMessages[idx])) imgCount++ })
      const activeCls = zhifouActiveTopic === topic ? ' active' : ''
      return '<button type="button" class="zhifou-candidate-card' + activeCls + '" data-zhifou-topic="' +
        esc(topic) + '"><strong>' + set.size + '</strong><span>' +
        esc(topic) + '候选（含 ' + imgCount + ' 图文）</span></button>'
    }).join('')
  }
  const zhifouRenderPosterDrawer = () => {
    const drawer = document.getElementById('zhifou-poster-drawer')
    if (!drawer) return
    const suppressed = []
    let posterCount = 0
    let hiddenCount = 0
    for (const m of allMessages) {
      const reason = zhifouSuppressedReason(m)
      if (!reason) continue
      if (reason === 'poster') posterCount += 1
      else hiddenCount += 1
      suppressed.push({ message: m, reason })
    }
    const blockedCount = zhifouFilterState.blockedSenders.length
    const summaryEl = drawer.querySelector('#zhifou-poster-summary-text')
    if (summaryEl) {
      summaryEl.textContent = '已过滤疑似海报核对区（疑似海报 ' + posterCount + ' 张 · 手动隐藏/屏蔽 ' + hiddenCount + ' 张 · 已屏蔽发送人 ' + blockedCount + ' 人）'
    }
    const bodyEl = drawer.querySelector('#zhifou-poster-body')
    if (!bodyEl) return
    const blockedHtml = blockedCount > 0
      ? '<div class="zhifou-blocked-row"><span style="font-size:12px;color:var(--muted)">已屏蔽发送人：</span>' +
          zhifouFilterState.blockedSenders.map((s) =>
            '<button type="button" class="zhifou-mini-btn" data-zhifou-unblock-sender="' + esc(s) + '">解除屏蔽：' + esc(s) + ' ×</button>'
          ).join('') +
        '</div>'
      : ''
    const restoreAllBtn = (suppressed.length > 0 || blockedCount > 0)
      ? '<button type="button" class="zhifou-chip-btn" id="zhifou-restore-all-btn">一键恢复全部隐藏与屏蔽</button>'
      : ''
    const cardsHtml = suppressed.length > 0
      ? '<div class="zhifou-poster-grid">' + suppressed.slice(0, 120).map(({ message, reason }) => {
          const key = zhifouMsgKey(message)
          const src = esc(String(message.exportMediaUrl || ''))
          const sender = esc(zhifouSenderName(message))
          const reasonLabel = reason === 'poster'
            ? (message.exportMediaPosterReason || '疑似广告/宣传海报')
            : reason === 'hidden'
              ? '手动隐藏此图'
              : '已屏蔽该发送人图片'
          return '<div class="zhifou-poster-card">' +
            (src ? '<img data-preview src="' + src + '" alt="已过滤图片">' : '') +
            '<div class="zhifou-poster-meta"><strong>' + sender + '</strong> · ' + esc(fullTime(message)) + '</div>' +
            '<span class="zhifou-poster-reason">' + esc(reasonLabel) + '</span>' +
            '<button type="button" class="zhifou-mini-btn" data-zhifou-restore-key="' + esc(key) + '" data-zhifou-restore-sender="' + sender + '">移回主视图</button>' +
          '</div>'
        }).join('') + '</div>'
      : '<div style="font-size:12px;color:var(--muted);margin-top:8px;">暂无被过滤的海报或隐藏图片。</div>'
    bodyEl.innerHTML =
      '<div class="zhifou-poster-controls">' + blockedHtml + restoreAllBtn + '</div>' + cardsHtml
  }
  const zhifouRefreshAll = (restorePosition) => {
    zhifouRenderTopicCards()
    zhifouRenderPosterDrawer()
    applyFilters(Boolean(restorePosition))
  }
  const zhifouMountPanel = () => {
    const toolbar = document.querySelector('.toolbar')
    if (!toolbar || document.getElementById('zhifou-cleaning-panel')) return
    const panel = document.createElement('section')
    panel.className = 'zhifou-cleaning-panel'
    panel.id = 'zhifou-cleaning-panel'
    panel.setAttribute('aria-label', '数据清洗与候选记录筛选')
    panel.innerHTML =
      '<div class="zhifou-cleaning-head">' +
        '<div class="zhifou-cleaning-title"><span>三层清洗 · 专题候选记录（主视图聚焦强关联实拍图，疑似海报自动归入核对区）</span></div>' +
        '<div class="zhifou-cleaning-actions">' +
          '<button type="button" class="zhifou-chip-btn' + (zhifouSameSenderOnly ? ' active' : '') + '" id="zhifou-same-sender-toggle">' +
            (zhifouSameSenderOnly ? '仅同发送人 ±2 分钟：开' : '允许跨发送人关联：开') +
          '</button>' +
          '<button type="button" class="zhifou-chip-btn active" id="zhifou-link-media-toggle">含关联图片/视频：开</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-reset-topic">查看全部</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-collapse-panel">收起</button>' +
        '</div>' +
      '</div>' +
      '<div class="zhifou-candidate-grid" id="zhifou-candidate-grid"></div>' +
      '<details class="zhifou-poster-drawer" id="zhifou-poster-drawer">' +
        '<summary class="zhifou-poster-summary"><span id="zhifou-poster-summary-text">已过滤疑似海报核对区</span><span>点击展开核对 / 移回主视图</span></summary>' +
        '<div id="zhifou-poster-body"></div>' +
      '</details>'
    toolbar.insertAdjacentElement('afterend', panel)
    zhifouRenderTopicCards()
    zhifouRenderPosterDrawer()

    const grid = panel.querySelector('#zhifou-candidate-grid')
    const sameSenderToggle = panel.querySelector('#zhifou-same-sender-toggle')
    const linkToggle = panel.querySelector('#zhifou-link-media-toggle')
    const resetBtn = panel.querySelector('#zhifou-reset-topic')
    const collapseBtn = panel.querySelector('#zhifou-collapse-panel')
    const drawer = panel.querySelector('#zhifou-poster-drawer')

    grid.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-zhifou-topic]')
      if (!btn) return
      const chosen = btn.dataset.zhifouTopic || ''
      zhifouActiveTopic = zhifouActiveTopic === chosen ? '' : chosen
      zhifouRefreshAll(false)
    })
    resetBtn.addEventListener('click', () => {
      zhifouActiveTopic = ''
      query.value = ''
      setActiveKind('all')
      zhifouRefreshAll(false)
    })
    sameSenderToggle.addEventListener('click', () => {
      zhifouSameSenderOnly = !zhifouSameSenderOnly
      sameSenderToggle.classList.toggle('active', zhifouSameSenderOnly)
      sameSenderToggle.textContent = zhifouSameSenderOnly
        ? '仅同发送人 ±2 分钟：开'
        : '允许跨发送人关联：开'
      zhifouRefreshAll(false)
    })
    linkToggle.addEventListener('click', () => {
      zhifouIncludeLinkedMedia = !zhifouIncludeLinkedMedia
      linkToggle.classList.toggle('active', zhifouIncludeLinkedMedia)
      linkToggle.textContent = zhifouIncludeLinkedMedia ? '含关联图片/视频：开' : '含关联图片/视频：关'
      zhifouRefreshAll(false)
    })
    collapseBtn.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('collapsed')
      collapseBtn.textContent = collapsed ? '展开' : '收起'
    })
    drawer.addEventListener('click', (event) => {
      const previewImg = event.target.closest('img[data-preview]')
      if (previewImg) {
        openLightbox(previewImg.src)
        return
      }
      const restoreAll = event.target.closest('#zhifou-restore-all-btn')
      if (restoreAll) {
        zhifouFilterState.hiddenMediaKeys = []
        zhifouFilterState.blockedSenders = []
        zhifouFilterState.restoredPosterKeys = []
        zhifouSaveFilterState()
        zhifouRefreshAll(true)
        return
      }
      const unblockBtn = event.target.closest('[data-zhifou-unblock-sender]')
      if (unblockBtn) {
        const sender = unblockBtn.dataset.zhifouUnblockSender || ''
        zhifouFilterState.blockedSenders = zhifouFilterState.blockedSenders.filter((s) => s !== sender)
        zhifouSaveFilterState()
        zhifouRefreshAll(true)
        return
      }
      const restoreBtn = event.target.closest('[data-zhifou-restore-key]')
      if (restoreBtn) {
        const key = restoreBtn.dataset.zhifouRestoreKey || ''
        const sender = restoreBtn.dataset.zhifouRestoreSender || ''
        zhifouFilterState.hiddenMediaKeys = zhifouFilterState.hiddenMediaKeys.filter((k) => k !== key)
        if (sender) {
          zhifouFilterState.blockedSenders = zhifouFilterState.blockedSenders.filter((s) => s !== sender)
        }
        if (key && !zhifouFilterState.restoredPosterKeys.includes(key)) {
          zhifouFilterState.restoredPosterKeys.push(key)
        }
        zhifouSaveFilterState()
        zhifouRefreshAll(true)
      }
    })
  }
  const matchingMessages = () => {
    const term = query.value.trim().toLowerCase()
    const topicSet = zhifouActiveTopic ? zhifouComputeMatchedSet(zhifouActiveTopic) : null
    const querySet = term ? zhifouComputeMatchedSet(term) : null
    return allMessages.filter((message, index) =>
      !zhifouSuppressedReason(message) &&
      (activeConversation === 'all' || message.exportConversationId === activeConversation) &&
      (activeKind === 'all' || kindOf(message) === activeKind) &&
      (!topicSet || topicSet.has(index)) &&
      (!querySet || querySet.has(index))
    )
  }`
}

export function applyZhifouBrandingToHtml(
  html: string,
  cleaning?: ExportCleaningOptions
): string {
  let branded = html.replace(
    /<title>([^<]*) - 聊天记录<\/title>/,
    `<title>$1 - ${ZHIFOU_BRAND_NAME}</title>`
  )
  if (!branded.includes('.archive-footer')) {
    branded = branded.replace('</style>', `${ZHIFOU_ENHANCED_CSS}</style>`)
  }
  if (!branded.includes(`由 ${ZHIFOU_BRAND_NAME} 纯离线导出`)) {
    branded = branded.replace(
      '    </section>\n  </main>',
      `    </section>\n    <footer class="archive-footer">由 ${ZHIFOU_BRAND_NAME} 纯离线导出</footer>\n  </main>`
    )
  }
  const enabled = cleaning?.enabled !== false
  const topics = normalizeTopics(cleaning)
  const excludeKeywords = normalizeExcludeKeywords(cleaning)
  const contextWindowSec = cleaning?.contextWindowSec ?? DEFAULT_CONTEXT_WINDOW_SEC
  const sameSenderOnly = cleaning?.sameSenderContextOnly ?? true
  if (enabled && !branded.includes('ZHIFOU_TOPICS') && branded.includes(UPSTREAM_MATCHING_SNIPPET)) {
    branded = branded.replace(
      UPSTREAM_IMAGE_RENDER_SNIPPET,
      `    if (mediaUrl && mediaType === 'image') {
      const mKey = esc(zhifouMsgKey(message))
      const mSender = esc(zhifouSenderName(message))
      media = '<img class="media-image" data-preview src="' + mediaUrl + '" alt="图片">' +
        '<div class="zhifou-media-actions">' +
          '<button type="button" class="zhifou-mini-btn" data-zhifou-hide-key="' + mKey + '">隐藏此图</button>' +
          '<button type="button" class="zhifou-mini-btn" data-zhifou-block-sender="' + mSender + '">屏蔽此人图片</button>' +
        '</div>'
    }`
    )
    branded = branded.replace(
      UPSTREAM_MATCHING_SNIPPET,
      buildInlineMatchingReplacement(topics, excludeKeywords, contextWindowSec, sameSenderOnly)
    )
    branded = branded.replace(
      UPSTREAM_LIST_CLICK_SNIPPET,
      `    const hideBtn = event.target.closest('[data-zhifou-hide-key]')
    if (hideBtn) {
      const key = hideBtn.dataset.zhifouHideKey || ''
      if (key && !zhifouFilterState.hiddenMediaKeys.includes(key)) {
        zhifouFilterState.hiddenMediaKeys.push(key)
        zhifouSaveFilterState()
        zhifouRefreshAll(true)
      }
      return
    }
    const blockBtn = event.target.closest('[data-zhifou-block-sender]')
    if (blockBtn) {
      const sender = blockBtn.dataset.zhifouBlockSender || ''
      if (sender && !zhifouFilterState.blockedSenders.includes(sender)) {
        zhifouFilterState.blockedSenders.push(sender)
        zhifouSaveFilterState()
        zhifouRefreshAll(true)
      }
      return
    }
    const image = event.target.closest('img[data-preview]')
    if (!image) return
    openLightbox(image.src)`
    )
    branded = branded.replace(
      '  renderConversations()\n  applyFilters()',
      '  zhifouMountPanel()\n  renderConversations()\n  applyFilters()'
    )
  }
  return branded
}

export function renderZhifouExportPage(
  name: string,
  cleaning?: ExportCleaningOptions
): string {
  return applyZhifouBrandingToHtml(renderExportPage(name), cleaning)
}

export function getZhifouDefaultExportRoot(): string {
  return join(app.getPath('documents'), ZHIFOU_BRAND_NAME, '导出')
}

async function finalizeArchiveDirectory(
  archiveDir: string,
  request: ExportRequest
): Promise<number | undefined> {
  const htmlPath = join(archiveDir, 'index.html')
  if (!existsSync(htmlPath)) return undefined
  let updatedMessageCount: number | undefined

  try {
    const archive = await readHtmlArchive(
      archiveDir,
      request.targets,
      request.outputName,
      true
    )
    await annotateArchivePosterNoise(archive.messages, archiveDir, request.cleaning)
    let finalMessages = archive.messages
    if (request.cleaning?.enabled && request.cleaning.onlyMatched) {
      finalMessages = filterMessagesByCleaningTopics(archive.messages, request.cleaning)
      updatedMessageCount = finalMessages.length
    }
    await writeHtmlArchive(archiveDir, {
      ...archive,
      messages: finalMessages
    })
  } catch (cleanErr) {
    console.warn('[ZhifouExport] cleaning post-process skipped:', cleanErr)
  }

  const raw = await readFile(htmlPath, 'utf8')
  await writeFile(htmlPath, applyZhifouBrandingToHtml(raw, request.cleaning), 'utf8')
  return updatedMessageCount
}

async function collectArchiveDirectories(rootDir: string): Promise<string[]> {
  const dirs: string[] = []
  if (existsSync(join(rootDir, 'index.html'))) {
    dirs.push(rootDir)
    return dirs
  }
  for (const category of ['群聊', '联系人']) {
    const categoryDir = join(rootDir, category)
    if (!existsSync(categoryDir)) continue
    const entries = await readdir(categoryDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const candidate = join(categoryDir, entry.name)
      if (existsSync(join(candidate, 'index.html'))) {
        dirs.push(candidate)
      }
    }
  }
  return dirs
}

export async function runZhifouHtmlExport(
  request: ExportRequest,
  win: BrowserWindow
): Promise<ExportResult> {
  const wantZip = Boolean(request.zip)
  const htmlOnlyRequest: ExportRequest = {
    ...request,
    format: 'html',
    outputDirectory: request.outputDirectory?.trim() || getZhifouDefaultExportRoot(),
    downloadOriginalMedia: false,
    includeVoiceTranscripts: false,
    zip: false
  }
  const result = await runExport(htmlOnlyRequest, win)
  if (result.success && result.outputPath) {
    const outputStat = existsSync(result.outputPath) ? await stat(result.outputPath) : null
    const baseDir = outputStat?.isDirectory() ? result.outputPath : dirname(result.outputPath)
    const archiveDirs = await collectArchiveDirectories(baseDir)

    let totalFilteredMessages = 0
    let usedFilteredCount = false
    for (const archiveDir of archiveDirs) {
      const count = await finalizeArchiveDirectory(archiveDir, request)
      if (typeof count === 'number') {
        totalFilteredMessages += count
        usedFilteredCount = true
      }
    }
    if (usedFilteredCount) {
      result.messageCount = totalFilteredMessages
    }

    if (wantZip && existsSync(baseDir)) {
      const zipParent = dirname(baseDir)
      const folderName = baseDir.split(/[\\/]/).filter(Boolean).pop() || 'archive'
      const zipPath = join(zipParent, `${folderName}.zip`)
      await writeZipArchive(baseDir, zipPath, folderName)
      result.outputPath = zipPath
    }
  }
  return result
}

export { cancelExport, readHtmlArchive, revealExport, writeHtmlArchive }
export type { HtmlExportArchive }
