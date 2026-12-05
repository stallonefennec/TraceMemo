import { app, type BrowserWindow } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renderExportPage } from './export-html-template'
import {
  cancelExport,
  readHtmlArchive,
  revealExport,
  runExport,
  writeHtmlArchive,
  type HtmlExportArchive
} from './export-service'
import type { ExportCleaningOptions, ExportRequest, ExportResult } from '../shared/export'
import type { Message } from '../shared/types'

export const ZHIFOU_BRAND_NAME = 'TraceMemo(知否)'
export const DEFAULT_CLEANING_TOPICS = ['电梯', '维保', '漏水', '天台', '物业']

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

export function computeTopicMatches(
  messages: Message[],
  topic: string,
  contextWindowSec = 300
): CleaningTopicMatch {
  const keyword = topic.trim().toLowerCase()
  if (!keyword) {
    return { topic, textCount: 0, mediaCount: 0, totalCount: 0, matchedIndices: [] }
  }

  const directHits: number[] = []
  const matchedSet = new Set<number>()

  for (let i = 0; i < messages.length; i++) {
    if (messageTextForCleaning(messages[i]).includes(keyword)) {
      directHits.push(i)
      matchedSet.add(i)
    }
  }

  for (const hitIdx of directHits) {
    const anchor = messages[hitIdx]
    const anchorTime = Number(anchor.createTime || 0)
    const anchorConv = anchor.exportConversationId || ''

    for (let delta = -6; delta <= 6; delta++) {
      if (delta === 0) continue
      const idx = hitIdx + delta
      if (idx < 0 || idx >= messages.length) continue
      const candidate = messages[idx]
      if ((candidate.exportConversationId || '') !== anchorConv) continue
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
  const windowSec = options.contextWindowSec ?? 300
  for (const topic of topics) {
    for (const idx of computeTopicMatches(messages, topic, windowSec).matchedIndices) {
      union.add(idx)
    }
  }
  return Array.from(union)
    .sort((a, b) => a - b)
    .map((idx) => messages[idx])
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

function buildInlineMatchingReplacement(topics: string[], contextWindowSec: number): string {
  const safeTopicsJson = JSON.stringify(topics)
  const windowSec = Math.max(30, Number(contextWindowSec) || 300)
  return `  const ZHIFOU_TOPICS = ${safeTopicsJson}
  const ZHIFOU_CONTEXT_WINDOW_SEC = ${windowSec}
  let zhifouActiveTopic = ''
  let zhifouIncludeLinkedMedia = true
  const zhifouIsMedia = (message) => {
    const k = kindOf(message)
    return k === 'media' || k === 'file' || Boolean(message.exportMediaUrl || message.img)
  }
  const zhifouComputeMatchedSet = (term) => {
    const normalized = String(term || '').trim().toLowerCase()
    const set = new Set()
    if (!normalized) return set
    const hits = []
    for (let i = 0; i < allMessages.length; i++) {
      const m = allMessages[i]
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
      for (let d = -6; d <= 6; d++) {
        if (d === 0) continue
        const idx = hitIdx + d
        if (idx < 0 || idx >= allMessages.length) continue
        const cand = allMessages[idx]
        if ((cand.exportConversationId || '') !== anchorConv) continue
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
    panel.innerHTML =
      '<div class="zhifou-cleaning-head">' +
        '<div class="zhifou-cleaning-title"><span>数据清洗 · 专题候选记录（输入关键词或点选专题，自动列出关联图片与文字）</span></div>' +
        '<div class="zhifou-cleaning-actions">' +
          '<button type="button" class="zhifou-chip-btn active" id="zhifou-link-media-toggle">含关联图片/视频：开</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-reset-topic">查看全部</button>' +
          '<button type="button" class="zhifou-chip-btn" id="zhifou-collapse-panel">收起</button>' +
        '</div>' +
      '</div>' +
      '<div class="zhifou-candidate-grid" id="zhifou-candidate-grid">' + cardsHtml + '</div>'
    toolbar.insertAdjacentElement('afterend', panel)
    const grid = panel.querySelector('#zhifou-candidate-grid')
    const linkToggle = panel.querySelector('#zhifou-link-media-toggle')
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
      query.value = ''
      setActiveKind('all')
      syncCards()
      applyFilters(false)
    })
    linkToggle.addEventListener('click', () => {
      zhifouIncludeLinkedMedia = !zhifouIncludeLinkedMedia
      linkToggle.classList.toggle('active', zhifouIncludeLinkedMedia)
      linkToggle.textContent = zhifouIncludeLinkedMedia ? '含关联图片/视频：开' : '含关联图片/视频：关'
      applyFilters(false)
    })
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
  const contextWindowSec = cleaning?.contextWindowSec ?? 300
  if (enabled && !branded.includes('ZHIFOU_TOPICS') && branded.includes(UPSTREAM_MATCHING_SNIPPET)) {
    branded = branded.replace(
      UPSTREAM_MATCHING_SNIPPET,
      buildInlineMatchingReplacement(topics, contextWindowSec)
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
      if (request.cleaning?.enabled && request.cleaning.onlyMatched) {
        try {
          const archive = await readHtmlArchive(
            archiveDir,
            request.targets,
            request.outputName
          )
          const cleanedMessages = filterMessagesByCleaningTopics(
            archive.messages,
            request.cleaning
          )
          await writeHtmlArchive(archiveDir, {
            ...archive,
            messages: cleanedMessages
          })
          result.messageCount = cleanedMessages.length
        } catch (cleanErr) {
          console.warn('[ZhifouExport] cleaning filter skipped:', cleanErr)
        }
      }
      const raw = await readFile(targetHtml, 'utf8')
      await writeFile(targetHtml, applyZhifouBrandingToHtml(raw, request.cleaning), 'utf8')
    }
  }
  return result
}

export { cancelExport, readHtmlArchive, revealExport, writeHtmlArchive }
export type { HtmlExportArchive }
