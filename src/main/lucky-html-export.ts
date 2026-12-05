import { app } from 'electron'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import {
  APP_BRAND_NAME,
  DEFAULT_EVIDENCE_CATEGORIES,
  type LuckyDataset,
  type LuckyHtmlExportOptions,
  type LuckyHtmlExportResult,
  type LuckyWorkspaceState
} from '../shared/lucky-evidence'
import { getEffectiveCategories, getMediaStatus } from '../shared/lucky-search'

function safeFolderName(name: string): string {
  const cleaned = String(name || '证据档案')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 60)
  return cleaned || '证据档案'
}

function timestampSuffix(): string {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function escapeHtmlAttr(value: string): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function serializeJsAssignment(varName: string, payload: unknown): string {
  const json = JSON.stringify(payload)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
  return `window.${varName} = ${json};\n`
}

export function renderLuckyStaticHtml(title: string): string {
  const safeTitle = escapeHtmlAttr(title)
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${safeTitle} - ${APP_BRAND_NAME} 证据档案</title>
  <style>
:root {
  color-scheme: light;
  --page: #edf2f0;
  --panel: #ffffff;
  --text: #1d2a25;
  --muted: #64736c;
  --border: #d8e2dc;
  --mine: #d9f0e2;
  --accent: #176b57;
  --accent-soft: #e4f2ec;
  --warn-bg: #fff6e6;
  --warn-text: #8a5600;
  --danger: #b4392f;
}
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  background: var(--page);
  color: var(--text);
  font: 14px/1.5 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
}
.page {
  width: 100%;
  max-width: 1380px;
  height: 100vh;
  margin: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.toolbar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 14px 16px;
  box-shadow: 0 4px 16px #17352b0d;
}
.toolbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.archive-title {
  font-size: 17px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}
.search-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 240px;
}
.search-wrap input[type="search"] {
  flex: 1;
  height: 36px;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 0 12px;
  font: inherit;
  outline: none;
}
.search-wrap input[type="search"]:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px #176b571c;
}
select, button {
  font: inherit;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: #f8fbf9;
  color: var(--text);
  padding: 6px 11px;
  cursor: pointer;
}
button:hover, select:hover { border-color: #9dc5b5; background: var(--accent-soft); }
button.active { background: var(--accent); border-color: var(--accent); color: #fff; }
button.danger { color: var(--danger); border-color: #e6b8b3; background: #fff5f4; }
button.danger:hover { background: #fde6e4; }
.count-badge { font-size: 12px; color: var(--muted); font-weight: 600; }
.candidate-panel {
  background: #f7faf8;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
}
.candidate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.candidate-cards {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.candidate-panel.collapsed .candidate-cards,
.candidate-panel.collapsed .candidate-note { display: none; }
.cat-btn {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 10px;
  background: #fff;
}
.cat-btn strong { font-size: 15px; }
.cat-btn span { font-size: 12px; }
.candidate-note { margin-top: 6px; font-size: 12px; color: var(--muted); }
.selection-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 10px;
  background: var(--accent-soft);
  border: 1px solid #b8d8ca;
}
.selection-bar[hidden] { display: none; }
.archive-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 12px;
}
.timeline {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 10px;
  overflow-y: auto;
  font-size: 12px;
}
.tl-year-btn, .tl-month-btn, .tl-day-btn {
  width: 100%;
  text-align: left;
  border: none;
  background: transparent;
  padding: 5px 8px;
  border-radius: 7px;
  display: flex;
  justify-content: space-between;
}
.tl-year-btn { font-weight: 700; }
.tl-month-btn { padding-left: 16px; }
.tl-day-btn { padding-left: 28px; color: var(--muted); }
.tl-day-btn.active, .tl-month-btn.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.messages {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 14px 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.message {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid #e5ede8;
  background: #fbfdfc;
}
.message.sent { background: #f2faf5; border-color: #cde6d8; }
.message.context-only { opacity: 0.84; border-style: dashed; }
.msg-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--muted);
}
.msg-sender { font-weight: 700; color: var(--text); }
.msg-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.tag {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.tag.ctx { background: #edf1f5; color: #475569; }
.tag.ocr { background: var(--warn-bg); color: var(--warn-text); }
.msg-content { white-space: pre-wrap; word-break: break-word; }
.msg-quote {
  font-size: 12px;
  color: var(--muted);
  border-left: 3px solid var(--border);
  padding: 4px 8px;
  margin-top: 4px;
  background: #f5f8f6;
  border-radius: 4px;
}
.media-card {
  margin-top: 6px;
  display: inline-flex;
  flex-direction: column;
  gap: 6px;
  max-width: 420px;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px;
  background: #fff;
}
.media-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}
.media-card img {
  max-width: 100%;
  max-height: 260px;
  border-radius: 8px;
  object-fit: contain;
  cursor: zoom-in;
  background: #f2f5f3;
}
.ocr-box {
  font-size: 12px;
  background: #f7faf8;
  border: 1px solid #dde8e2;
  border-radius: 8px;
  padding: 6px 8px;
  color: #2c3e36;
  white-space: pre-wrap;
}
mark.hl { background: #ffe484; color: #111; border-radius: 3px; padding: 0 2px; }
.footer {
  text-align: center;
  font-size: 12px;
  color: var(--muted);
  padding: 4px 0;
}
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: #0d1b1688;
  display: grid;
  place-items: center;
  z-index: 40;
  padding: 20px;
}
.modal-backdrop[hidden] { display: none; }
.modal-card {
  background: #fff;
  border-radius: 16px;
  width: min(760px, 94vw);
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
}
.modal-head {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.modal-body {
  padding: 12px 16px;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
}
.lightbox {
  position: fixed;
  inset: 0;
  background: #0a1410d9;
  display: grid;
  place-items: center;
  z-index: 50;
}
.lightbox[hidden] { display: none; }
.lightbox img { max-width: 90vw; max-height: 86vh; border-radius: 10px; }
.lightbox-close { position: fixed; top: 18px; right: 20px; background: #fff; }
@media (max-width: 820px) {
  .archive-layout { grid-template-columns: 1fr; }
  .timeline { max-height: 150px; }
}
  </style>
</head>
<body>
  <main class="page">
    <header class="toolbar">
      <div class="toolbar-row">
        <div class="archive-title">
          <span id="archive-title">${safeTitle}</span>
          <span class="brand-pill">${APP_BRAND_NAME} · 离线静态档案</span>
        </div>
        <div class="search-wrap">
          <input id="query" type="search" placeholder="搜索发送者、聊天正文、图片 OCR 文字或文件名…" aria-label="搜索证据记录">
          <select id="conversation-filter" aria-label="筛选群聊"></select>
          <select id="media-kind-filter" aria-label="媒体筛选">
            <option value="all">全部类型</option>
            <option value="text">文字</option>
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="voice">语音</option>
            <option value="file">文件</option>
            <option value="system">系统</option>
          </select>
          <span class="count-badge" id="count"></span>
        </div>
      </div>

      <div class="toolbar-row">
        <div class="selection-bar" id="selection-bar" hidden>
          <strong id="selection-count">已选择 0 张</strong>
          <button type="button" id="btn-hide-selected">隐藏</button>
          <button type="button" id="btn-trash-selected" class="danger">移入回收站</button>
          <button type="button" id="btn-cancel-select">取消选择</button>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-left:auto;flex-wrap:wrap;">
          <button type="button" id="btn-open-hidden">已隐藏 <span id="hidden-count">0</span></button>
          <button type="button" id="btn-open-trash">回收站 <span id="trash-count">0</span></button>
        </div>
      </div>

      <section class="candidate-panel" id="candidate-panel" aria-label="证据分类">
        <div class="candidate-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>证据分类</strong>
            <button type="button" id="btn-show-all" class="active">查看全部聊天</button>
            <button type="button" id="btn-toggle-context" disabled>查看上下文</button>
          </div>
          <button type="button" id="btn-collapse-panel">折叠分类</button>
        </div>
        <div class="candidate-cards" id="candidate-cards"></div>
        <div class="candidate-note" id="candidate-note">
          以下数量系根据当前导入微信资料按本地可解释规则整理，原始聊天记录及时间均未经篡改。
        </div>
      </section>
    </header>

    <section class="archive-layout">
      <aside class="timeline" id="timeline" aria-label="时间轴"></aside>
      <section class="messages" id="messages" aria-label="聊天记录列表"></section>
    </section>

    <footer class="footer">
      由 ${APP_BRAND_NAME} 离线证据整理工具导出 · 纯本地打开，无需联网或服务器 · 原始聊天内容未经篡改
    </footer>
  </main>

  <div class="modal-backdrop" id="manager-modal" hidden>
    <div class="modal-card">
      <div class="modal-head">
        <strong id="manager-title">图片管理</strong>
        <div style="display:flex;gap:8px;">
          <button type="button" id="btn-restore-all">全部还原</button>
          <button type="button" id="btn-close-manager">关闭</button>
        </div>
      </div>
      <div class="modal-body" id="manager-list"></div>
    </div>
  </div>

  <div class="lightbox" id="lightbox" hidden>
    <button type="button" class="lightbox-close" id="lightbox-close">关闭 ×</button>
    <img id="lightbox-img" alt="图片预览">
  </div>

  <script src="data/export-data.js"></script>
  <script src="data/evidence-index.js"></script>
  <script>
(() => {
  const archive = window.__WECHAT_EXPORT__ || { name: '', conversations: [], messages: [] }
  const evidence = window.__LUCKY_EVIDENCE_INDEX__ || {
    datasetId: 'lucky',
    categories: [],
    categoryCounts: {},
    messageMeta: {},
    contextByCategory: {},
    initialMediaStatus: {}
  }

  const allMessages = Array.isArray(archive.messages) ? archive.messages : []
  const conversations = Array.isArray(archive.conversations) ? archive.conversations : []
  const STORAGE_KEY = 'lucky-zhifou-review-' + (evidence.datasetId || 'default')

  const loadReviewState = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      if (saved && typeof saved === 'object') return saved
    } catch {}
    return Object.assign({}, evidence.initialMediaStatus || {})
  }

  let mediaStatus = loadReviewState()
  const saveReviewState = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(mediaStatus)) } catch {}
  }

  let activeCategory = 'all'
  let showContext = false
  let activeConversation = 'all'
  let activeMediaKind = 'all'
  let selectedDate = ''
  let selectedMediaIds = new Set()
  let managerMode = ''

  const els = {
    query: document.getElementById('query'),
    convFilter: document.getElementById('conversation-filter'),
    mediaFilter: document.getElementById('media-kind-filter'),
    count: document.getElementById('count'),
    candidatePanel: document.getElementById('candidate-panel'),
    candidateCards: document.getElementById('candidate-cards'),
    btnShowAll: document.getElementById('btn-show-all'),
    btnToggleContext: document.getElementById('btn-toggle-context'),
    btnCollapsePanel: document.getElementById('btn-collapse-panel'),
    timeline: document.getElementById('timeline'),
    messages: document.getElementById('messages'),
    selectionBar: document.getElementById('selection-bar'),
    selectionCount: document.getElementById('selection-count'),
    hiddenCount: document.getElementById('hidden-count'),
    trashCount: document.getElementById('trash-count'),
    managerModal: document.getElementById('manager-modal'),
    managerTitle: document.getElementById('manager-title'),
    managerList: document.getElementById('manager-list'),
    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightbox-img')
  }

  const esc = (v) => String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

  const highlight = (text, term) => {
    const safe = esc(text)
    if (!term) return safe
    const escapedTerm = term.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&')
    return safe.replace(new RegExp(escapedTerm, 'gi'), (m) => '<mark class="hl">' + m + '</mark>')
  }

  const getMeta = (idx) => evidence.messageMeta[String(idx)] || {}
  const getDateKey = (msg) => String(msg.datetime || '').slice(0, 10)

  const renderConversationSelect = () => {
    const opts = ['<option value="all">全部群聊 (' + conversations.length + ')</option>']
    for (const c of conversations) {
      opts.push('<option value="' + esc(c.id) + '">' + esc(c.name) + ' (' + (c.messageCount || 0) + ')</option>')
    }
    els.convFilter.innerHTML = opts.join('')
  }

  const renderCandidateCards = () => {
    const cats = Array.isArray(evidence.categories) ? evidence.categories : []
    els.candidateCards.innerHTML = cats.map((cat) => {
      const count = evidence.categoryCounts[cat] || 0
      const active = activeCategory === cat ? ' active' : ''
      return '<button type="button" class="cat-btn' + active + '" data-cat="' + esc(cat) + '"><strong>' + count + '</strong><span>' + esc(cat) + '</span></button>'
    }).join('')
    els.btnShowAll.classList.toggle('active', activeCategory === 'all')
    els.btnToggleContext.disabled = activeCategory === 'all'
    els.btnToggleContext.classList.toggle('active', showContext)
    els.btnToggleContext.textContent = showContext ? '隐藏上下文' : '查看上下文'
  }

  const updateReviewBadges = () => {
    let hidden = 0
    let trash = 0
    Object.values(mediaStatus).forEach((st) => {
      if (st === 'hidden') hidden += 1
      if (st === 'trashed') trash += 1
    })
    els.hiddenCount.textContent = String(hidden)
    els.trashCount.textContent = String(trash)
    els.selectionBar.hidden = selectedMediaIds.size === 0
    els.selectionCount.textContent = '已选择 ' + selectedMediaIds.size + ' 张'
  }

  const getFiltered = () => {
    const term = els.query.value.trim().toLowerCase()
    const ctxSet = activeCategory !== 'all' ? new Set(evidence.contextByCategory[activeCategory] || []) : new Set()
    const out = []

    for (let i = 0; i < allMessages.length; i += 1) {
      const msg = allMessages[i]
      const meta = getMeta(i)
      if (activeConversation !== 'all' && msg.exportConversationId !== activeConversation) continue
      if (activeMediaKind !== 'all') {
        const kind = meta.mediaKind || (msg.content ? 'text' : 'other')
        if (kind !== activeMediaKind) continue
      }
      if (selectedDate && getDateKey(msg) !== selectedDate) continue

      const cats = Array.isArray(meta.categories) ? meta.categories : []
      let isContextOnly = false
      if (activeCategory !== 'all') {
        if (cats.includes(activeCategory)) {
          isContextOnly = false
        } else if (showContext && ctxSet.has(i)) {
          isContextOnly = true
        } else {
          continue
        }
      }

      if (meta.mediaId) {
        const st = mediaStatus[meta.mediaId] || 'visible'
        if (st === 'hidden' || st === 'trashed') continue
      }

      if (term) {
        const haystack = [
          msg.name || '',
          msg.content || '',
          meta.quoteText || '',
          meta.ocrText || '',
          meta.fileName || ''
        ].join(' ').toLowerCase()
        if (!haystack.includes(term)) continue
      }

      out.push({ idx: i, msg, meta, isContextOnly })
    }
    return out
  }

  const renderTimeline = (items) => {
    const byDate = new Map()
    for (const item of items) {
      const d = getDateKey(item.msg) || '未知日期'
      byDate.set(d, (byDate.get(d) || 0) + 1)
    }
    const dates = Array.from(byDate.keys()).sort()
    const parts = [
      '<button type="button" class="tl-year-btn' + (!selectedDate ? ' active' : '') + '" data-date=""><span>全部日期</span><span>' + items.length + '</span></button>'
    ]
    for (const d of dates) {
      parts.push(
        '<button type="button" class="tl-day-btn' + (selectedDate === d ? ' active' : '') + '" data-date="' + esc(d) + '"><span>' + esc(d) + '</span><span>' + byDate.get(d) + '</span></button>'
      )
    }
    els.timeline.innerHTML = parts.join('')
  }

  const renderMessages = () => {
    const items = getFiltered()
    const term = els.query.value.trim()
    els.count.textContent = '筛选 ' + items.length + ' / 全部 ' + allMessages.length
    renderTimeline(items)

    const limit = 500
    const visible = items.slice(0, limit)
    if (visible.length === 0) {
      els.messages.innerHTML = '<div style="padding:36px;text-align:center;color:var(--muted);">当前筛选条件下没有匹配的聊天记录。</div>'
      return
    }

    const html = visible.map(({ idx, msg, meta, isContextOnly }) => {
      const tags = []
      if (isContextOnly) tags.push('<span class="tag ctx">上下文关联</span>')
      for (const c of (meta.categories || [])) {
        tags.push('<span class="tag">' + esc(c) + '</span>')
      }
      if (meta.ocrText && term && meta.ocrText.toLowerCase().includes(term.toLowerCase())) {
        tags.push('<span class="tag ocr">OCR 命中</span>')
      }
      let mediaHtml = ''
      if (msg.exportMediaUrl && meta.mediaKind === 'image') {
        const checked = selectedMediaIds.has(meta.mediaId) ? ' checked' : ''
        const ocrBlock = meta.ocrText
          ? '<div class="ocr-box"><strong>本地 OCR 文字：</strong>' + highlight(meta.ocrText, term) + '</div>'
          : ''
        mediaHtml =
          '<div class="media-card">' +
            '<div class="media-card-head">' +
              '<label><input type="checkbox" data-select-media="' + esc(meta.mediaId) + '"' + checked + '> ' + esc(meta.fileName || '图片') + '</label>' +
              (meta.isDuplicate ? '<span class="tag ctx">重复图片</span>' : '') +
            '</div>' +
            '<img src="' + esc(msg.exportMediaUrl) + '" alt="' + esc(meta.fileName || '图片') + '" data-preview="' + esc(msg.exportMediaUrl) + '" loading="lazy">' +
            ocrBlock +
          '</div>'
      } else if (msg.exportMediaUrl) {
        mediaHtml = '<div class="media-card"><a href="' + esc(msg.exportMediaUrl) + '" target="_blank">' + esc(meta.fileName || '打开附件') + '</a></div>'
      }

      const quoteHtml = meta.quoteText ? '<div class="msg-quote">引用：' + highlight(meta.quoteText, term) + '</div>' : ''
      const contentHtml = msg.content ? '<div class="msg-content">' + highlight(msg.content, term) + '</div>' : ''

      return '<article class="message' + (msg.isSender ? ' sent' : '') + (isContextOnly ? ' context-only' : '') + '">' +
        '<div class="msg-meta">' +
          '<div><span class="msg-sender">' + esc(msg.name || '未知成员') + '</span> · <span>' + esc(msg.datetime || '') + '</span> · <span>#' + (idx + 1) + '</span></div>' +
          '<div class="msg-tags">' + tags.join('') + '</div>' +
        '</div>' +
        contentHtml + quoteHtml + mediaHtml +
      '</article>'
    }).join('')

    const tail = items.length > limit
      ? '<div style="text-align:center;color:var(--muted);padding:10px;">仅展示前 ' + limit + ' 条，请使用关键词或日期缩小范围（共 ' + items.length + ' 条）。</div>'
      : ''
    els.messages.innerHTML = html + tail
  }

  const renderManager = () => {
    if (!managerMode) {
      els.managerModal.hidden = true
      return
    }
    els.managerModal.hidden = false
    els.managerTitle.textContent = managerMode === 'trash' ? '回收站图片（可还原）' : '已隐藏图片（可还原）'
    const entries = []
    for (let i = 0; i < allMessages.length; i += 1) {
      const meta = getMeta(i)
      if (!meta.mediaId) continue
      if (mediaStatus[meta.mediaId] === managerMode) {
        entries.push({ msg: allMessages[i], meta })
      }
    }
    if (entries.length === 0) {
      els.managerList.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:24px;">暂无图片</div>'
      return
    }
    els.managerList.innerHTML = entries.map(({ msg, meta }) =>
      '<div class="media-card">' +
        '<img src="' + esc(msg.exportMediaUrl || '') + '" alt="' + esc(meta.fileName || '') + '" style="max-height:130px;">' +
        '<div style="font-size:12px;">' + esc(msg.name || '') + ' · ' + esc(msg.datetime || '') + '</div>' +
        '<button type="button" data-restore-media="' + esc(meta.mediaId) + '">还原</button>' +
      '</div>'
    ).join('')
  }

  els.query.addEventListener('input', renderMessages)
  els.convFilter.addEventListener('change', () => { activeConversation = els.convFilter.value; renderMessages() })
  els.mediaFilter.addEventListener('change', () => { activeMediaKind = els.mediaFilter.value; renderMessages() })
  els.candidateCards.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]')
    if (!btn) return
    activeCategory = btn.dataset.cat
    renderCandidateCards()
    renderMessages()
  })
  els.btnShowAll.addEventListener('click', () => {
    activeCategory = 'all'
    showContext = false
    renderCandidateCards()
    renderMessages()
  })
  els.btnToggleContext.addEventListener('click', () => {
    showContext = !showContext
    renderCandidateCards()
    renderMessages()
  })
  els.btnCollapsePanel.addEventListener('click', () => {
    const collapsed = els.candidatePanel.classList.toggle('collapsed')
    els.btnCollapsePanel.textContent = collapsed ? '展开分类' : '折叠分类'
  })
  els.timeline.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-date]')
    if (!btn) return
    selectedDate = btn.dataset.date
    renderMessages()
  })
  els.messages.addEventListener('change', (e) => {
    const box = e.target.closest('[data-select-media]')
    if (!box) return
    if (box.checked) selectedMediaIds.add(box.dataset.selectMedia)
    else selectedMediaIds.delete(box.dataset.selectMedia)
    updateReviewBadges()
  })
  els.messages.addEventListener('click', (e) => {
    const img = e.target.closest('[data-preview]')
    if (!img) return
    els.lightboxImg.src = img.dataset.preview
    els.lightbox.hidden = false
  })
  document.getElementById('lightbox-close').addEventListener('click', () => { els.lightbox.hidden = true })
  els.lightbox.addEventListener('click', (e) => { if (e.target === els.lightbox) els.lightbox.hidden = true })
  document.getElementById('btn-cancel-select').addEventListener('click', () => {
    selectedMediaIds.clear()
    updateReviewBadges()
    renderMessages()
  })
  document.getElementById('btn-hide-selected').addEventListener('click', () => {
    selectedMediaIds.forEach((id) => { mediaStatus[id] = 'hidden' })
    selectedMediaIds.clear()
    saveReviewState()
    updateReviewBadges()
    renderMessages()
  })
  document.getElementById('btn-trash-selected').addEventListener('click', () => {
    selectedMediaIds.forEach((id) => { mediaStatus[id] = 'trashed' })
    selectedMediaIds.clear()
    saveReviewState()
    updateReviewBadges()
    renderMessages()
  })
  document.getElementById('btn-open-hidden').addEventListener('click', () => { managerMode = 'hidden'; renderManager() })
  document.getElementById('btn-open-trash').addEventListener('click', () => { managerMode = 'trash'; renderManager() })
  document.getElementById('btn-close-manager').addEventListener('click', () => { managerMode = ''; renderManager() })
  document.getElementById('btn-restore-all').addEventListener('click', () => {
    Object.keys(mediaStatus).forEach((id) => {
      if (mediaStatus[id] === managerMode) delete mediaStatus[id]
    })
    saveReviewState()
    updateReviewBadges()
    renderManager()
    renderMessages()
  })
  els.managerList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-restore-media]')
    if (!btn) return
    delete mediaStatus[btn.dataset.restoreMedia]
    saveReviewState()
    updateReviewBadges()
    renderManager()
    renderMessages()
  })

  renderConversationSelect()
  renderCandidateCards()
  updateReviewBadges()
  renderMessages()
})()
  </script>
</body>
</html>
`
}

export async function exportLuckyStaticHtml(
  dataset: LuckyDataset,
  state: LuckyWorkspaceState,
  options: LuckyHtmlExportOptions = {}
): Promise<LuckyHtmlExportResult> {
  try {
    const title = (options.title || dataset.name || '证据档案').trim()
    const defaultRoot = join(app.getPath('documents'), 'Lucky-Zhifou', '导出档案')
    const root = options.outputRoot || defaultRoot
    const folderName =
      options.folderName || `${safeFolderName(title)}_证据档案_${timestampSuffix()}`
    const outputDir = join(root, folderName)
    const dataDir = join(outputDir, 'data')
    const mediaDir = join(outputDir, 'media')

    await mkdir(dataDir, { recursive: true })
    await mkdir(mediaDir, { recursive: true })

    const categories = Array.from(
      new Set([...DEFAULT_EVIDENCE_CATEGORIES, ...state.customCategories])
    )
    const categoryCounts: Record<string, number> = {}
    const contextByCategory: Record<string, number[]> = {}
    for (const cat of categories) {
      categoryCounts[cat] = 0
      contextByCategory[cat] = []
    }

    const exportedMessages: Array<Record<string, unknown>> = []
    const messageMeta: Record<string, Record<string, unknown>> = {}
    const initialMediaStatus: Record<string, string> = {}
    const copiedMediaBySource = new Map<string, string>()

    let exportedMediaCount = 0
    let candidateCount = 0
    const categoryIndices: Record<string, number[]> = {}

    for (let i = 0; i < dataset.messages.length; i += 1) {
      const msg = dataset.messages[i]
      const cats = getEffectiveCategories(msg, state)
      if (cats.length > 0) candidateCount += 1
      for (const cat of cats) {
        categoryCounts[cat] = (categoryCounts[cat] || 0) + 1
        if (!categoryIndices[cat]) categoryIndices[cat] = []
        categoryIndices[cat].push(i)
      }

      let exportMediaUrl = ''
      let mediaStatusValue: string | undefined
      if (msg.media) {
        mediaStatusValue = getMediaStatus(msg.media.mediaId, state)
        if (mediaStatusValue !== 'visible') {
          initialMediaStatus[msg.media.mediaId] = mediaStatusValue
        }

        const shouldSkipCopy =
          (options.excludeTrashed && mediaStatusValue === 'trashed') ||
          (options.excludeHidden && mediaStatusValue === 'hidden')

        if (!shouldSkipCopy && msg.media.exists && existsSync(msg.media.absolutePath)) {
          const existingRel = copiedMediaBySource.get(msg.media.absolutePath)
          if (existingRel) {
            exportMediaUrl = existingRel
          } else {
            const ext = extname(msg.media.absolutePath) || '.bin'
            const base = safeFolderName(basename(msg.media.fileName, ext)).slice(0, 32)
            const targetFileName = `m_${String(i + 1).padStart(5, '0')}_${base}${ext}`
            await copyFile(msg.media.absolutePath, join(mediaDir, targetFileName))
            exportMediaUrl = `media/${targetFileName}`
            copiedMediaBySource.set(msg.media.absolutePath, exportMediaUrl)
            exportedMediaCount += 1
          }
        }
      }

      exportedMessages.push({
        ...msg.rawMessage,
        name: msg.sender,
        createTime: msg.createTime,
        datetime: msg.datetime,
        content: msg.content,
        isSender: msg.isSender,
        exportConversationId: msg.conversationId,
        exportConversationName: msg.conversationName,
        exportMediaUrl: exportMediaUrl || undefined,
        exportMediaType: msg.media?.kind
      })

      messageMeta[String(i)] = {
        id: msg.id,
        categories: cats,
        quoteText: msg.quoteText || '',
        mediaId: msg.media?.mediaId || '',
        mediaKind: msg.media?.kind || '',
        fileName: msg.media?.fileName || '',
        ocrText: msg.media?.ocrText || '',
        isDuplicate: Boolean(msg.media?.duplicateOfMediaId),
        relevance: state.relevanceMarks[msg.id] || 'unreviewed'
      }
    }

    for (const [cat, indices] of Object.entries(categoryIndices)) {
      const ctxSet = new Set<number>()
      const coreSet = new Set(indices)
      for (const anchorIdx of indices) {
        const anchor = dataset.messages[anchorIdx]
        for (let j = Math.max(0, anchorIdx - 4); j <= Math.min(dataset.messages.length - 1, anchorIdx + 4); j += 1) {
          if (coreSet.has(j)) continue
          const neighbor = dataset.messages[j]
          if (neighbor.conversationId !== anchor.conversationId) continue
          if (
            anchor.createTime > 0 &&
            neighbor.createTime > 0 &&
            Math.abs(neighbor.createTime - anchor.createTime) <= 900
          ) {
            ctxSet.add(j)
          }
        }
      }
      contextByCategory[cat] = Array.from(ctxSet).sort((a, b) => a - b)
    }

    const archivePayload = {
      version: 2,
      name: title,
      exportedAt: new Date().toISOString(),
      conversations: dataset.conversations,
      messages: exportedMessages
    }

    const evidenceIndexPayload = {
      version: 1,
      generator: APP_BRAND_NAME,
      datasetId: dataset.datasetId,
      categories,
      categoryCounts,
      messageMeta,
      contextByCategory,
      initialMediaStatus
    }

    await writeFile(
      join(dataDir, 'export-data.js'),
      serializeJsAssignment('__WECHAT_EXPORT__', archivePayload),
      'utf8'
    )
    await writeFile(
      join(dataDir, 'evidence-index.js'),
      serializeJsAssignment('__LUCKY_EVIDENCE_INDEX__', evidenceIndexPayload),
      'utf8'
    )
    const indexPath = join(outputDir, 'index.html')
    await writeFile(indexPath, renderLuckyStaticHtml(title), 'utf8')

    return {
      success: true,
      outputDir,
      indexPath,
      messageCount: exportedMessages.length,
      exportedMediaCount,
      candidateCount
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
