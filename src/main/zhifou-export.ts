import { app, type BrowserWindow } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { renderExportPage } from './export-html-template'
import {
  cancelExport,
  readHtmlArchive,
  revealExport,
  runExport,
  writeHtmlArchive,
  type HtmlExportArchive
} from './export-service'
import { hammingDistanceHex64, inspectImageFileNoise } from './lucky-image-noise'
import type { ExportCleaningOptions, ExportRequest, ExportResult } from '../shared/export'
import type { Message } from '../shared/types'

export const ZHIFOU_BRAND_NAME = 'Lucky(知否)'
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

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])

type TaggedMessage = Message & {
  zhifouSuspectedPoster?: boolean
  zhifouPosterReason?: string
}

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
.zhifou-candidate-card strong { font-size: 15px; }
.zhifou-candidate-card span { font-size: 12px; opacity: .9; }
.zhifou-cleaning-panel.collapsed .zhifou-candidate-grid { display: none; }
.zhifou-poster-drawer {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #fff8eb;
  border: 1px solid #f0d7a8;
  font-size: 12.5px;
  color: #7c4d00;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.zhifou-msg-tools {
  margin-top: 6px;
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.zhifou-mini-btn {
  border: 1px solid #d5dfd9;
  background: #ffffff;
  color: #4b5c54;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
}
.zhifou-mini-btn:hover { background: #eef6f1; color: #165e4b; }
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

const messageTextForCleaning = (message: Message): string =>
  [
    message.content || '',
    message.name || '',
    message.from || '',
    message.exportMediaUrl || ''
  ]
    .join(' ')
    .toLowerCase()

const messageSenderKey = (message: Message): string =>
  String(message.senderId || message.from || message.name || '').trim()

const hitsExcludeKeywords = (message: Message, excludeKeywords: string[]): boolean => {
  if (!excludeKeywords.length) return false
  const text = `${message.content || ''} ${message.exportMediaName || ''}`.toLowerCase()
  if (!text.trim()) return false
  return excludeKeywords.some((kw) => kw && text.includes(kw.toLowerCase()))
}

export function computeTopicMatches(
  messages: Message[],
  topic: string,
  contextWindowSecOrOpts:
    | number
    | {
        contextWindowSec?: number
        excludeKeywords?: string[]
        sameSenderOnly?: boolean
        hideSuspectedPosters?: boolean
      } = 120
): CleaningTopicMatch {
  const keyword = topic.trim().toLowerCase()
  if (!keyword) {
    return { topic, textCount: 0, mediaCount: 0, totalCount: 0, matchedIndices: [] }
  }

  const opts =
    typeof contextWindowSecOrOpts === 'number'
      ? { contextWindowSec: contextWindowSecOrOpts }
      : contextWindowSecOrOpts || {}
  const sameSenderOnly = opts.sameSenderOnly !== false
  const hideSuspectedPosters = opts.hideSuspectedPosters !== false
  const contextWindowSec = opts.contextWindowSec ?? (sameSenderOnly ? 120 : 300)
  const excludeKeywords = (opts.excludeKeywords || []).map((k) => k.trim()).filter(Boolean)

  const directHits: number[] = []
  const matchedSet = new Set<number>()

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i] as TaggedMessage
    if (hitsExcludeKeywords(msg, excludeKeywords)) continue
    if (hideSuspectedPosters && msg.zhifouSuspectedPoster) continue
    if (messageTextForCleaning(msg).includes(keyword)) {
      directHits.push(i)
      matchedSet.add(i)
    }
  }

  for (const hitIdx of directHits) {
    const anchor = messages[hitIdx]
    const anchorTime = Number(anchor.createTime || 0)
    const anchorConv = anchor.exportConversationId || ''
    const anchorSender = messageSenderKey(anchor)

    for (let delta = -6; delta <= 6; delta++) {
      if (delta === 0) continue
      const idx = hitIdx + delta
      if (idx < 0 || idx >= messages.length) continue
      const candidate = messages[idx] as TaggedMessage
      if ((candidate.exportConversationId || '') !== anchorConv) continue
      if (sameSenderOnly && anchorSender && messageSenderKey(candidate) !== anchorSender) continue
      if (hitsExcludeKeywords(candidate, excludeKeywords)) continue
      if (hideSuspectedPosters && candidate.zhifouSuspectedPoster) continue
      const candTime = Number(candidate.createTime || 0)
      const timeOk =
        anchorTime > 0 && candTime > 0
          ? Math.abs(candTime - anchorTime) <= contextWindowSec
          : Math.abs(delta) <= 2
      if (timeOk && isMediaMessage(candidate)) {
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
  const topics = (options.topics || []).map((t) => t.trim()).filter(Boolean)
  if (!options.enabled || !options.onlyMatched || topics.length === 0) {
    return messages
  }
  const union = new Set<number>()
  for (const topic of topics) {
    const match = computeTopicMatches(messages, topic, {
      contextWindowSec: options.contextWindowSec,
      excludeKeywords: options.excludeKeywords,
      sameSenderOnly: options.sameSenderOnly,
      hideSuspectedPosters: options.hideSuspectedPosters
    })
    for (const idx of match.matchedIndices) {
      union.add(idx)
    }
  }
  return Array.from(union)
    .sort((a, b) => a - b)
    .map((idx) => messages[idx])
}

async function annotateSuspectedPosterImages(
  archiveDir: string,
  messages: Message[],
  excludeKeywords: string[]
): Promise<TaggedMessage[]> {
  const shaCounts = new Map<string, number>()
  const imageMeta = new Map<number, { sha256: string; dHash?: string; solidBgRatio: number }>()

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    const rel = msg.exportMediaUrl
    if (!rel || rel.startsWith('data:')) continue
    const cleanRel = rel.split(/[?#]/, 1)[0].replace(/^\.\//, '')
    const ext = extname(cleanRel).toLowerCase()
    if (!IMAGE_EXTS.has(ext)) continue
    const absPath = resolve(archiveDir, cleanRel)
    if (!existsSync(absPath)) continue
    try {
      const buf = await readFile(absPath)
      const sha256 = createHash('sha256').update(buf).digest('hex')
      shaCounts.set(sha256, (shaCounts.get(sha256) || 0) + 1)
      const noise = await inspectImageFileNoise(absPath)
      imageMeta.set(i, { sha256, dHash: noise.dHash, solidBgRatio: noise.solidBgRatio })
    } catch {
      // Ignore unreadable image
    }
  }

  const seenDHashes: string[] = []
  return messages.map((msg, i) => {
    const tagged: TaggedMessage = { ...msg }
    const meta = imageMeta.get(i)
    if (!meta) return tagged

    if (hitsExcludeKeywords(msg, excludeKeywords)) {
      tagged.zhifouSuspectedPoster = true
      tagged.zhifouPosterReason = '疑似宣传海报（命中排除词）'
      return tagged
    }

    if ((shaCounts.get(meta.sha256) || 0) >= 2) {
      tagged.zhifouSuspectedPoster = true
      tagged.zhifouPosterReason = '疑似重复宣传模板图'
      return tagged
    }

    if (meta.dHash) {
      const similar = seenDHashes.some((prev) => hammingDistanceHex64(prev, meta.dHash!) <= 6)
      seenDHashes.push(meta.dHash)
      if (similar) {
        tagged.zhifouSuspectedPoster = true
        tagged.zhifouPosterReason = '疑似同模板宣传海报'
        return tagged
      }
    }

    if (meta.solidBgRatio >= 0.45) {
      tagged.zhifouSuspectedPoster = true
      tagged.zhifouPosterReason = `疑似纯色平面宣传海报（纯色占比 ${Math.round(meta.solidBgRatio * 100)}%）`
    }
    return tagged
  })
}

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

function buildInlineMatchingReplacement(
  topics: string[],
  excludeKeywords: string[],
  sameSenderOnly: boolean,
  hideSuspectedPosters: boolean,
  contextWindowSec: number
): string {
  const safeTopicsJson = JSON.stringify(topics)
  const safeExcludesJson = JSON.stringify(excludeKeywords.map((k) => k.toLowerCase()))
  const windowSec = Math.max(30, Number(contextWindowSec) || 120)
  return `  const ZHIFOU_TOPICS = ${safeTopicsJson}
  const ZHIFOU_EXCLUDES = ${safeExcludesJson}
  const ZHIFOU_CONTEXT_WINDOW_SEC = ${windowSec}
  let zhifouActiveTopic = ''
  let zhifouIncludeLinkedMedia = true
  let zhifouSameSenderOnly = ${sameSenderOnly ? 'true' : 'false'}
  let zhifouHidePosters = ${hideSuspectedPosters ? 'true' : 'false'}
  const zhifouHiddenIndices = new Set()
  const zhifouBlockedSenders = new Set()
  const zhifouSenderOf = (m) => String(m.senderId || m.from || m.name || '').trim()
  const zhifouIsMedia = (message) => {
    const k = kindOf(message)
    return k === 'media' || k === 'file' || Boolean(message.exportMediaUrl || message.img)
  }
  const zhifouHitsExclude = (m) => {
    if (!ZHIFOU_EXCLUDES.length) return false
    const t = String(m.content || '').toLowerCase()
    return t && ZHIFOU_EXCLUDES.some((kw) => t.includes(kw))
  }
  const zhifouIsFilteredOut = (m, idx) => {
    if (zhifouHiddenIndices.has(idx)) return true
    if (zhifouIsMedia(m) && zhifouBlockedSenders.has(zhifouSenderOf(m))) return true
    if (zhifouHidePosters && m.zhifouSuspectedPoster) return true
    if (zhifouHitsExclude(m)) return true
    return false
  }
  const zhifouComputeMatchedSet = (term) => {
    const normalized = String(term || '').trim().toLowerCase()
    const set = new Set()
    if (!normalized) return set
    const hits = []
    for (let i = 0; i < allMessages.length; i++) {
      const m = allMessages[i]
      if (zhifouIsFilteredOut(m, i)) continue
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
      const anchorSender = zhifouSenderOf(anchor)
      for (let d = -6; d <= 6; d++) {
        if (d === 0) continue
        const idx = hitIdx + d
        if (idx < 0 || idx >= allMessages.length) continue
        const cand = allMessages[idx]
        if ((cand.exportConversationId || '') !== anchorConv) continue
        if (zhifouSameSenderOnly && anchorSender && zhifouSenderOf(cand) !== anchorSender) continue
        if (zhifouIsFilteredOut(cand, idx)) continue
        const candTime = Number(cand.createTime || 0)
        const timeOk = anchorTime > 0 && candTime > 0
          ? Math.abs(candTime - anchorTime) <= ZHIFOU_CONTEXT_WINDOW_SEC
          : Math.abs(d) <= 2
        if (timeOk && zhifouIsMedia(cand)) set.add(idx)
      }
    }
    return set
  }
  const zhifouMountPanel = () => {
    const toolbar = document.querySelector('.toolbar')
    if (!toolbar || document.getElementById('zhifou-cleaning-panel')) return
    const posterCount = allMessages.filter((m) => m.zhifouSuspectedPoster).length
    const panel = document.createElement('section')
    panel.className = 'zhifou-cleaning-panel'
    panel.id = 'zhifou-cleaning-panel'
    panel.setAttribute('aria-label', '数据清洗与候选记录筛选')
    const cardsHtml = ZHIFOU_TOPICS.map((topic) => {
      const set = zhifouComputeMatchedSet(topic)
      let imgCount = 0
      set.forEach((idx) => { if (zhifouIsMedia(allMessages[idx])) imgCount++ })
      return '<button type="button" class="zhifou-candidate-card" data-zhifou-topic="' +
        esc(topic) + '"><strong>' + set.size + '</strong><span>' +
        esc(topic) + '候选记录（含 ' + imgCount + ' 图文媒体）</span></button>'
    }).join('')
    const posterBannerHtml = posterCount > 0
      ? '<div class="zhifou-poster-drawer" id="zhifou-poster-drawer">' +
          '<span id="zhifou-poster-status">已自动识别并折叠 ' + posterCount + ' 张疑似物业宣传海报/重复模板图（原始图片未删除）</span>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-toggle-posters">' +
            (zhifouHidePosters ? '展开核对疑似海报' : '收起疑似海报') +
          '</button>' +
        '</div>'
      : ''
    panel.innerHTML =
      '<div class="zhifou-cleaning-head">' +
        '<div class="zhifou-cleaning-title"><span>Lucky(知否) 数据清洗 · 专题候选记录（点击专题或搜索关键词，自动过滤宣传海报并列出关联实拍图）</span></div>' +
        '<div class="zhifou-cleaning-actions">' +
          '<button type="button" class="zhifou-chip-btn ' + (zhifouSameSenderOnly ? 'active' : '') + '" id="zhifou-same-sender-toggle">同发送人强关联：' + (zhifouSameSenderOnly ? '开' : '关') + '</button>' +
          '<button type="button" class="zhifou-chip-btn active" id="zhifou-link-media-toggle">含关联图片/视频：开</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-reset-topic">查看全部 / 重置隐藏</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-collapse-panel">收起</button>' +
        '</div>' +
      '</div>' +
      '<div class="zhifou-candidate-grid" id="zhifou-candidate-grid">' + cardsHtml + '</div>' +
      posterBannerHtml
    toolbar.insertAdjacentElement('afterend', panel)
    const grid = panel.querySelector('#zhifou-candidate-grid')
    const linkToggle = panel.querySelector('#zhifou-link-media-toggle')
    const sameSenderToggle = panel.querySelector('#zhifou-same-sender-toggle')
    const posterToggle = panel.querySelector('#zhifou-toggle-posters')
    const resetBtn = panel.querySelector('#zhifou-reset-topic')
    const collapseBtn = panel.querySelector('#zhifou-collapse-panel')
    const syncCards = () => {
      grid.querySelectorAll('[data-zhifou-topic]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.zhifouTopic === zhifouActiveTopic)
      })
    }
    grid.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-zhifou-topic]')
      if (!btn) return
      const chosen = btn.dataset.zhifouTopic || ''
      zhifouActiveTopic = zhifouActiveTopic === chosen ? '' : chosen
      syncCards()
      applyFilters(false)
    })
    resetBtn.addEventListener('click', () => {
      zhifouActiveTopic = ''
      zhifouHiddenIndices.clear()
      zhifouBlockedSenders.clear()
      query.value = ''
      setActiveKind('all')
      syncCards()
      applyFilters(false)
    })
    sameSenderToggle.addEventListener('click', () => {
      zhifouSameSenderOnly = !zhifouSameSenderOnly
      sameSenderToggle.classList.toggle('active', zhifouSameSenderOnly)
      sameSenderToggle.textContent = zhifouSameSenderOnly ? '同发送人强关联：开' : '同发送人强关联：关'
      applyFilters(false)
    })
    linkToggle.addEventListener('click', () => {
      zhifouIncludeLinkedMedia = !zhifouIncludeLinkedMedia
      linkToggle.classList.toggle('active', zhifouIncludeLinkedMedia)
      linkToggle.textContent = zhifouIncludeLinkedMedia ? '含关联图片/视频：开' : '含关联图片/视频：关'
      applyFilters(false)
    })
    if (posterToggle) {
      posterToggle.addEventListener('click', () => {
        zhifouHidePosters = !zhifouHidePosters
        posterToggle.textContent = zhifouHidePosters ? '展开核对疑似海报' : '收起疑似海报'
        applyFilters(false)
      })
    }
    collapseBtn.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('collapsed')
      collapseBtn.textContent = collapsed ? '展开' : '收起'
    })
  }
  const matchingMessages = () => {
    const term = query.value.trim().toLowerCase()
    const topicSet = zhifouActiveTopic ? zhifouComputeMatchedSet(zhifouActiveTopic) : null
    const querySet = term ? zhifouComputeMatchedSet(term) : null
    return allMessages.filter((message, index) =>
      !zhifouIsFilteredOut(message, index) &&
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
  const topics =
    cleaning?.topics && cleaning.topics.length > 0 ? cleaning.topics : DEFAULT_CLEANING_TOPICS
  const excludeKeywords =
    cleaning?.excludeKeywords !== undefined ? cleaning.excludeKeywords : DEFAULT_EXCLUDE_KEYWORDS
  const sameSenderOnly = cleaning?.sameSenderOnly !== false
  const hideSuspectedPosters = cleaning?.hideSuspectedPosters !== false
  const contextWindowSec = cleaning?.contextWindowSec ?? (sameSenderOnly ? 120 : 300)
  if (enabled && !branded.includes('ZHIFOU_TOPICS') && branded.includes(UPSTREAM_MATCHING_SNIPPET)) {
    branded = branded.replace(
      UPSTREAM_MATCHING_SNIPPET,
      buildInlineMatchingReplacement(
        topics,
        excludeKeywords,
        sameSenderOnly,
        hideSuspectedPosters,
        contextWindowSec
      )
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
  return join(app.getPath('documents'), 'Lucky-Zhifou', '导出')
}

export async function runZhifouHtmlExport(
  request: ExportRequest,
  win: BrowserWindow
): Promise<ExportResult> {
  const htmlOnlyRequest: ExportRequest = {
    ...request,
    format: 'html',
    outputDirectory: request.outputDirectory?.trim() || getZhifouDefaultExportRoot(),
    downloadOriginalMedia: false,
    includeVoiceTranscripts: false
  }
  const result = await runExport(htmlOnlyRequest, win)
  if (result.success && result.outputPath) {
    const htmlCandidate = result.outputPath.endsWith('.html')
      ? result.outputPath
      : join(result.outputPath, 'index.html')
    const fallbackCandidate = join(dirname(result.outputPath), 'index.html')
    const targetHtml = existsSync(htmlCandidate)
      ? htmlCandidate
      : existsSync(fallbackCandidate)
        ? fallbackCandidate
        : ''
    if (targetHtml) {
      const archiveDir = dirname(targetHtml)
      const excludeKeywords =
        request.cleaning?.excludeKeywords !== undefined
          ? request.cleaning.excludeKeywords
          : DEFAULT_EXCLUDE_KEYWORDS
      try {
        const archive = await readHtmlArchive(
          archiveDir,
          request.targets,
          request.outputName
        )
        const taggedMessages = await annotateSuspectedPosterImages(
          archiveDir,
          archive.messages,
          excludeKeywords
        )
        const finalMessages =
          request.cleaning?.enabled && request.cleaning.onlyMatched
            ? filterMessagesByCleaningTopics(taggedMessages, request.cleaning)
            : taggedMessages
        await writeHtmlArchive(archiveDir, {
          ...archive,
          messages: finalMessages
        })
        result.messageCount = finalMessages.length
      } catch (cleanErr) {
        console.warn('[LuckyExport] poster tagging / cleaning skipped:', cleanErr)
      }
      const raw = await readFile(targetHtml, 'utf8')
      await writeFile(targetHtml, applyZhifouBrandingToHtml(raw, request.cleaning), 'utf8')
    }
  }
  return result
}

export { cancelExport, readHtmlArchive, revealExport, writeHtmlArchive }
export type { HtmlExportArchive }
