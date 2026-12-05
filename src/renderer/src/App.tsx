import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  APP_BRAND_NAME,
  DEFAULT_EVIDENCE_CATEGORIES,
  DEFAULT_EXCLUDE_KEYWORDS,
  type LuckyCandidateDetail,
  type LuckyDatasetSummary,
  type LuckyMediaItem,
  type LuckyOcrCapability,
  type LuckyOcrProgress,
  type LuckySearchHit,
  type LuckySearchResult,
  type LuckyUpdateInfo,
  type LuckyUpdateProgress,
  type LuckyWorkspaceState,
  type MediaReviewStatus,
  type RelevanceMark
} from '../../shared/lucky-evidence'

interface MediaGalleryEntry {
  media: LuckyMediaItem
  messageId: string
  archiveIndex: number
  sender: string
  datetime: string
  conversationName: string
  content: string
  status: MediaReviewStatus
}

type WorkspaceTab = 'search' | 'images' | 'all'
type ImageFilterMode = 'visible' | 'keyword' | 'poster' | 'duplicate' | 'hidden' | 'trashed'

const imageDataUrlCache = new Map<string, string>()

function LocalImageThumb({
  filePath,
  alt,
  className,
  onClick
}: {
  filePath: string
  alt: string
  className?: string
  onClick?: (dataUrl: string) => void
}): React.JSX.Element {
  const [src, setSrc] = useState<string>(() => imageDataUrlCache.get(filePath) || '')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    if (!filePath) {
      setFailed(true)
      return
    }
    const cached = imageDataUrlCache.get(filePath)
    if (cached) {
      setSrc(cached)
      return
    }
    window.api
      .readImageDataUrl(filePath)
      .then((res: { success: boolean; dataUrl?: string }) => {
        if (!active) return
        if (res.success && res.dataUrl) {
          imageDataUrlCache.set(filePath, res.dataUrl)
          setSrc(res.dataUrl)
        } else {
          setFailed(true)
        }
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [filePath])

  if (failed) {
    return <div className="img-fallback">图片不可用</div>
  }
  if (!src) {
    return <div className="img-fallback">加载中…</div>
  }
  return <img src={src} alt={alt} className={className} onClick={() => onClick?.(src)} />
}

function highlightText(text: string, terms: string[]): React.ReactNode {
  if (!text || terms.length === 0) return text
  const escaped = terms
    .filter((t) => t.length > 0)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (escaped.length === 0) return text
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="hl">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  )
}

export function App(): React.JSX.Element {
  const [appVersion, setAppVersion] = useState('2.8.1')
  const [updateInfo, setUpdateInfo] = useState<LuckyUpdateInfo | null>(null)
  const [updateProgress, setUpdateProgress] = useState<LuckyUpdateProgress | null>(null)
  const [updatingApp, setUpdatingApp] = useState(false)
  const [ocrCap, setOcrCap] = useState<LuckyOcrCapability | null>(null)
  const [dataset, setDataset] = useState<LuckyDatasetSummary | null>(null)
  const [workspaceState, setWorkspaceState] = useState<LuckyWorkspaceState | null>(null)
  const [importing, setImporting] = useState(false)
  const [banner, setBanner] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(
    null
  )

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('search')
  const [query, setQuery] = useState('电梯')
  const [enableSynonyms, setEnableSynonyms] = useState(true)
  const [customKeywordsText, setCustomKeywordsText] = useState('')
  const [excludeKeywordsText, setExcludeKeywordsText] = useState(() =>
    DEFAULT_EXCLUDE_KEYWORDS.join(', ')
  )
  const [includeContext, setIncludeContext] = useState(true)
  const [sameSenderContextOnly, setSameSenderContextOnly] = useState(true)
  const [hidePosterImages, setHidePosterImages] = useState(true)
  const [conversationId, setConversationId] = useState('all')
  const [sender, setSender] = useState('all')
  const [category, setCategory] = useState('all')
  const [mediaKind, setMediaKind] = useState<'all' | 'text' | 'image' | 'video' | 'voice' | 'file'>(
    'all'
  )
  const [relevanceFilter, setRelevanceFilter] = useState<'all' | RelevanceMark>('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  const [searchResult, setSearchResult] = useState<LuckySearchResult | null>(null)
  const [allChatResult, setAllChatResult] = useState<LuckySearchResult | null>(null)
  const [selectedHitId, setSelectedHitId] = useState<string>('')
  const [candidateDetail, setCandidateDetail] = useState<LuckyCandidateDetail | null>(null)

  const [ocrProgress, setOcrProgress] = useState<LuckyOcrProgress | null>(null)

  const [mediaEntries, setMediaEntries] = useState<MediaGalleryEntry[]>([])
  const [imageFilterMode, setImageFilterMode] = useState<ImageFilterMode>('visible')
  const [imageKeyword, setImageKeyword] = useState('')
  const [selectedMediaIds, setSelectedMediaIds] = useState<Set<string>>(new Set())

  const [lightbox, setLightbox] = useState<{
    src: string
    caption: string
    ocrText?: string
  } | null>(null)
  const [showAbout, setShowAbout] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportDir, setExportDir] = useState('')
  const [exportTitle, setExportTitle] = useState('')
  const [excludeHiddenOnExport, setExcludeHiddenOnExport] = useState(false)
  const [excludeTrashedOnExport, setExcludeTrashedOnExport] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [lastExportPath, setLastExportPath] = useState('')
  const [newCategoryName, setNewCategoryName] = useState('')

  useEffect(() => {
    window.api.getAppInfo().then((info: { version?: string }) => {
      if (info?.version) setAppVersion(info.version)
    })
    window.api.getOcrCapability().then((cap: LuckyOcrCapability) => setOcrCap(cap))
    // Silent background update check: only shows button in About when a newer version exists
    window.api
      .checkUpdate()
      .then((info: LuckyUpdateInfo) => {
        if (info) setUpdateInfo(info)
      })
      .catch(() => undefined)
    const unsubscribe = window.api.onOcrProgress((progress: LuckyOcrProgress) => {
      setOcrProgress(progress)
    })
    const unsubscribeUpdate = window.api.onUpdateProgress((progress: LuckyUpdateProgress) => {
      setUpdateProgress(progress)
      if (progress.stage === 'error') {
        setUpdatingApp(false)
      }
    })
    return () => {
      unsubscribe()
      unsubscribeUpdate()
    }
  }, [])

  const customKeywords = useMemo(
    () =>
      customKeywordsText
        .split(/[\s,，、]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [customKeywordsText]
  )

  const excludeKeywords = useMemo(
    () =>
      excludeKeywordsText
        .split(/[\s,，、]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [excludeKeywordsText]
  )

  const allCategories = useMemo(
    () => [...DEFAULT_EVIDENCE_CATEGORIES, ...(workspaceState?.customCategories || [])],
    [workspaceState]
  )

  const runSearch = useCallback(async () => {
    if (!dataset) return
    const res = await window.api.search({
      query,
      enableSynonyms,
      customKeywords,
      excludeKeywords,
      conversationId,
      sender,
      category,
      mediaKind,
      relevance: relevanceFilter,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      includeContext,
      sameSenderContextOnly,
      hidePosterImages
    })
    if (res.success && res.result) {
      setSearchResult(res.result)
      if (res.state) setWorkspaceState(res.state)
    }
  }, [
    dataset,
    query,
    enableSynonyms,
    customKeywords,
    conversationId,
    sender,
    category,
    mediaKind,
    relevanceFilter,
    startDate,
    endDate,
    includeContext,
    excludeKeywords,
    sameSenderContextOnly,
    hidePosterImages
  ])

  const loadAllChat = useCallback(async () => {
    if (!dataset) return
    const res = await window.api.search({
      query: '',
      conversationId,
      sender,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      includeContext: false,
      includeHidden: true,
      includeTrashed: false
    })
    if (res.success && res.result) {
      setAllChatResult(res.result)
    }
  }, [dataset, conversationId, sender, startDate, endDate])

  const loadMediaGallery = useCallback(async () => {
    if (!dataset) return
    const res = await window.api.getAllMedia()
    if (res.success) {
      setMediaEntries(res.items || [])
      if (res.state) setWorkspaceState(res.state)
    }
  }, [dataset])

  useEffect(() => {
    void runSearch()
  }, [runSearch])

  useEffect(() => {
    if (activeTab === 'all') void loadAllChat()
    if (activeTab === 'images') void loadMediaGallery()
  }, [activeTab, loadAllChat, loadMediaGallery])

  const openCandidateDetail = useCallback(
    async (messageId: string) => {
      setSelectedHitId(messageId)
      const res = await window.api.getCandidateDetail({
        messageId,
        activeQuery: query,
        enableSynonyms
      })
      if (res.success && res.detail) {
        setCandidateDetail(res.detail)
      }
    },
    [query, enableSynonyms]
  )

  const handleImport = async (mode: 'dir' | 'json'): Promise<void> => {
    setBanner(null)
    const picked =
      mode === 'dir'
        ? await window.api.selectImportDirectory()
        : await window.api.selectImportJson()
    if (picked.canceled || !picked.path) return

    setImporting(true)
    try {
      const res = await window.api.importPath(picked.path)
      if (!res.success || !res.summary) {
        setBanner({
          type: 'error',
          text: res.error || '导入失败，请确认选择了 TraceMemo 导出目录或 JSON 文件。'
        })
        return
      }
      setDataset(res.summary)
      setWorkspaceState(res.state || null)
      setExportTitle(res.summary.name)
      setSelectedHitId('')
      setCandidateDetail(null)
      setSelectedMediaIds(new Set())
      setBanner({
        type: 'success',
        text: `已只读导入「${res.summary.name}」：共 ${res.summary.messageCount} 条消息、${res.summary.imageCount} 张图片（重复 ${res.summary.duplicateImageCount} 张）。原始文件未做任何修改。`
      })
    } finally {
      setImporting(false)
    }
  }

  const handleRunOcr = async (): Promise<void> => {
    if (!dataset) return
    setBanner({
      type: 'info',
      text: '正在使用 Windows 本地系统 OCR 识别图片文字（纯离线，不上传任何图片）…'
    })
    const res = await window.api.runOcr()
    if (res.success && res.summary) {
      setDataset(res.summary)
      const p = res.progress
      setBanner({
        type: 'success',
        text: `本地 OCR 完成：已处理 ${p.processed}/${p.total} 张图片（识别出文字 ${p.succeeded} 张，无文字 ${p.empty} 张，命中缓存 ${p.cached} 张，失败 ${p.failed} 张）。`
      })
      void runSearch()
      void loadMediaGallery()
      if (selectedHitId) void openCandidateDetail(selectedHitId)
    } else {
      setBanner({ type: 'error', text: res.error || '本地 OCR 执行失败' })
    }
  }

  const handleMediaAction = async (mediaIds: string[], status: MediaReviewStatus): Promise<void> => {
    if (mediaIds.length === 0) return
    const res = await window.api.updateMediaStatus({ mediaIds, status })
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      setSelectedMediaIds(new Set())
      void loadMediaGallery()
      void runSearch()
      if (selectedHitId) void openCandidateDetail(selectedHitId)
    }
  }

  const handleRestoreAll = async (targetStatus: 'hidden' | 'trashed'): Promise<void> => {
    const res = await window.api.restoreAllMedia({ targetStatus })
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      void loadMediaGallery()
      void runSearch()
    }
  }

  const handleMarkRelevance = async (messageId: string, mark: RelevanceMark): Promise<void> => {
    const res = await window.api.markRelevance({ messageIds: [messageId], mark })
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      void runSearch()
      if (selectedHitId === messageId) void openCandidateDetail(messageId)
    }
  }

  const handleToggleCategory = async (
    messageId: string,
    currentCategories: string[],
    catName: string
  ): Promise<void> => {
    const next = currentCategories.includes(catName)
      ? currentCategories.filter((c) => c !== catName)
      : [...currentCategories, catName]
    const res = await window.api.setCategories({ messageIds: [messageId], categories: next })
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      void runSearch()
      if (selectedHitId === messageId) void openCandidateDetail(messageId)
    }
  }

  useEffect(() => {
    if (!showAbout) return
    window.api
      .checkUpdate()
      .then((info: LuckyUpdateInfo) => {
        if (info) setUpdateInfo(info)
      })
      .catch(() => undefined)
  }, [showAbout])

  const handleInstallUpdate = async (): Promise<void> => {
    if (!updateInfo?.hasUpdate || updatingApp) return
    setUpdatingApp(true)
    setUpdateProgress({
      stage: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: updateInfo.assetSize || 0,
      message: '正在准备下载更新…'
    })
    const res = await window.api.installUpdate(updateInfo)
    if (!res.success) {
      setUpdatingApp(false)
      setUpdateProgress({
        stage: 'error',
        percent: 0,
        transferredBytes: 0,
        totalBytes: 0,
        message: res.error || '自动更新失败，请稍后重试'
      })
    }
  }

  const handleHideAllSenderImages = async (senderName: string): Promise<void> => {
    const ids = mediaEntries
      .filter((e) => e.media.kind === 'image' && e.status === 'visible' && e.sender === senderName)
      .map((e) => e.media.mediaId)
    if (ids.length === 0) return
    await handleMediaAction(ids, 'hidden')
    setBanner({
      type: 'success',
      text: `已隐藏「${senderName}」发出的全部 ${ids.length} 张图片（原始文件不受影响，随时可在“已隐藏”中还原）。`
    })
  }

  const handleHideAllLikelyPosters = async (): Promise<void> => {
    const ids = mediaEntries
      .filter((e) => e.media.kind === 'image' && e.status === 'visible' && e.media.isLikelyPoster)
      .map((e) => e.media.mediaId)
    if (ids.length === 0) return
    await handleMediaAction(ids, 'hidden')
    setBanner({
      type: 'success',
      text: `已一键隐藏 ${ids.length} 张疑似宣传海报/重复模板图（随时可在“已隐藏”中核对还原）。`
    })
  }

  const handleAddCategory = async (): Promise<void> => {
    const trimmed = newCategoryName.trim()
    if (!trimmed) return
    const res = await window.api.addCustomCategory(trimmed)
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      setNewCategoryName('')
    }
  }

  const handleExportStaticHtml = async (): Promise<void> => {
    setExporting(true)
    try {
      const res = await window.api.exportHtml({
        outputRoot: exportDir || undefined,
        title: exportTitle || dataset?.name || '证据档案',
        activeQuery: query,
        enableSynonyms,
        excludeHidden: excludeHiddenOnExport,
        excludeTrashed: excludeTrashedOnExport
      })
      if (res.success && res.indexPath) {
        setLastExportPath(res.indexPath)
        setBanner({
          type: 'success',
          text: `静态 HTML 证据档案已导出：${res.messageCount} 条消息、${res.exportedMediaCount} 个媒体文件。可直接双击 index.html 离线打开。`
        })
      } else {
        setBanner({ type: 'error', text: res.error || '导出静态网页失败' })
      }
    } finally {
      setExporting(false)
    }
  }

  const filteredGallery = useMemo(() => {
    const kw = imageKeyword.trim().toLowerCase()
    return mediaEntries.filter((entry) => {
      if (entry.media.kind !== 'image') return false
      if (imageFilterMode === 'hidden') return entry.status === 'hidden'
      if (imageFilterMode === 'trashed') return entry.status === 'trashed'
      if (entry.status !== 'visible') return false
      if (imageFilterMode === 'poster') return Boolean(entry.media.isLikelyPoster)
      if (imageFilterMode === 'duplicate') return Boolean(entry.media.duplicateOfMediaId)
      if (imageFilterMode === 'keyword') {
        const term = (kw || query.trim()).toLowerCase()
        if (!term) return true
        const hay =
          `${entry.content} ${entry.media.ocrText} ${entry.media.fileName} ${entry.sender}`.toLowerCase()
        return hay.includes(term)
      }
      if (kw) {
        const hay =
          `${entry.content} ${entry.media.ocrText} ${entry.media.fileName} ${entry.sender}`.toLowerCase()
        return hay.includes(kw)
      }
      return true
    })
  }, [mediaEntries, imageFilterMode, imageKeyword, query])

  const hiddenMediaCount = useMemo(
    () => mediaEntries.filter((e) => e.media.kind === 'image' && e.status === 'hidden').length,
    [mediaEntries]
  )
  const trashedMediaCount = useMemo(
    () => mediaEntries.filter((e) => e.media.kind === 'image' && e.status === 'trashed').length,
    [mediaEntries]
  )
  const duplicateMediaCount = useMemo(
    () =>
      mediaEntries.filter((e) => e.media.kind === 'image' && Boolean(e.media.duplicateOfMediaId))
        .length,
    [mediaEntries]
  )
  const posterMediaCount = useMemo(
    () =>
      mediaEntries.filter(
        (e) => e.media.kind === 'image' && e.status === 'visible' && Boolean(e.media.isLikelyPoster)
      ).length,
    [mediaEntries]
  )

  return (
    <div className="lucky-app">
      <header className="topbar">
        <div className="brand-block">
          <div className="brand-mark">知</div>
          <div>
            <div className="brand-title">
              {APP_BRAND_NAME}
              <span className="pill-offline">纯离线 · 零 API</span>
            </div>
            <div className="brand-sub">
              {dataset
                ? `${dataset.name} · ${dataset.messageCount} 条消息 · ${dataset.existingImageCount}/${dataset.imageCount} 张本地图片 · OCR 已完成 ${dataset.ocrCompletedCount} 张`
                : '极简 Windows 离线微信聊天与媒体证据整理工具'}
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn"
            onClick={() => handleImport('dir')}
            disabled={importing}
          >
            导入聊天导出目录
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => handleImport('json')}
            disabled={importing}
          >
            导入 JSON 文件
          </button>
          {dataset && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => (ocrProgress?.running ? window.api.cancelOcr() : handleRunOcr())}
              >
                {ocrProgress?.running
                  ? `停止 OCR (${ocrProgress.processed}/${ocrProgress.total})`
                  : '本地 OCR 识别图片'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setLastExportPath('')
                  setShowExportModal(true)
                }}
              >
                导出静态网页
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => setShowAbout(true)}>
            关于
          </button>
        </div>
      </header>

      {banner && (
        <div className={`banner banner-${banner.type}`}>
          <span>{banner.text}</span>
          <button type="button" className="btn-close" onClick={() => setBanner(null)}>
            ×
          </button>
        </div>
      )}

      {!dataset ? (
        <main className="welcome-wrap">
          <section className="welcome-card">
            <h1>{APP_BRAND_NAME}</h1>
            <p className="welcome-lead">
              无需联网、无需配置 AI 模型或 API Key、不上传任何隐私数据。直接导入 TraceMemo 导出的聊天目录或 JSON 文件，秒级定位「电梯」等关键聊天、图片与 OCR 文字，完成无损清洗并导出独立静态网页档案。
            </p>

            <div className="welcome-steps">
              <div className="step-item">
                <span className="step-num">1</span>
                <div>
                  <strong>导入 TraceMemo 导出数据</strong>
                  <p>支持导出目录（data/export-data.js + media）与 JSON 文件，严格只读不修改源文件。</p>
                </div>
              </div>
              <div className="step-item">
                <span className="step-num">2</span>
                <div>
                  <strong>关键词 + 本地 OCR 关联检索</strong>
                  <p>输入「电梯」，自动覆盖正文、图片 OCR 文字、文件名、同一消息附件与前后上下文，逐条标注命中原因。</p>
                </div>
              </div>
              <div className="step-item">
                <span className="step-num">3</span>
                <div>
                  <strong>无损图片清洗与静态 HTML 导出</strong>
                  <p>支持隐藏、回收站、还原、重复图识别与证据分类，导出双击即开的独立离线网页档案。</p>
                </div>
              </div>
            </div>

            <div className="welcome-cta">
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => handleImport('dir')}
                disabled={importing}
              >
                {importing ? '正在解析数据…' : '选择 TraceMemo 导出目录'}
              </button>
              <button
                type="button"
                className="btn btn-lg"
                onClick={() => handleImport('json')}
                disabled={importing}
              >
                选择 JSON 文件导入
              </button>
            </div>

            {ocrCap && (
              <div className={`ocr-status ${ocrCap.chineseReady ? 'ready' : 'warn'}`}>
                <strong>本地 OCR 状态：</strong>
                <span>{ocrCap.message}</span>
              </div>
            )}
          </section>
        </main>
      ) : (
        <main className="workspace">
          <nav className="workspace-tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'search' ? 'active' : ''}`}
              onClick={() => setActiveTab('search')}
            >
              候选检索与证据 ({searchResult?.directHitCount ?? 0} 直接命中 /{' '}
              {searchResult?.contextHitCount ?? 0} 上下文)
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'images' ? 'active' : ''}`}
              onClick={() => setActiveTab('images')}
            >
              图片筛选与清洗 ({dataset.imageCount} 张 · 重复 {duplicateMediaCount} · 隐藏{' '}
              {hiddenMediaCount} · 回收站 {trashedMediaCount})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'all' ? 'active' : ''}`}
              onClick={() => setActiveTab('all')}
            >
              全部聊天记录 ({dataset.messageCount})
            </button>
          </nav>

          {activeTab === 'search' && (
            <section className="search-workspace">
              <div className="filter-panel">
                <div className="search-bar-row">
                  <input
                    className="search-input"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="输入关键词，例如：电梯（空格或逗号分隔多个关键词）"
                  />
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={enableSynonyms}
                      onChange={(e) => setEnableSynonyms(e.target.checked)}
                    />
                    电梯同义词扩展
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={includeContext}
                      onChange={(e) => setIncludeContext(e.target.checked)}
                    />
                    包含前后上下文
                  </label>
                  <input
                    className="custom-kw-input"
                    type="text"
                    value={customKeywordsText}
                    onChange={(e) => setCustomKeywordsText(e.target.value)}
                    placeholder="自定义扩展词（逗号分隔）"
                  />
                </div>
                <div className="search-bar-row" style={{ marginTop: 8 }}>
                  <input
                    className="custom-kw-input"
                    style={{ flex: 1 }}
                    type="text"
                    value={excludeKeywordsText}
                    onChange={(e) => setExcludeKeywordsText(e.target.value)}
                    placeholder="排除词黑名单（逗号分隔，如：文明养犬, 文明停车, 温馨提示）"
                  />
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={sameSenderContextOnly}
                      onChange={(e) => setSameSenderContextOnly(e.target.checked)}
                    />
                    仅同发送人 2 分钟强关联
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={hidePosterImages}
                      onChange={(e) => setHidePosterImages(e.target.checked)}
                    />
                    自动过滤疑似宣传海报
                  </label>
                  {(searchResult?.filteredPosterCount || 0) > 0 && (
                    <button
                      type="button"
                      className="cat-chip"
                      onClick={() => {
                        setActiveTab('images')
                        setImageFilterMode('poster')
                      }}
                    >
                      已自动过滤 {searchResult?.filteredPosterCount} 张疑似海报（核对）
                    </button>
                  )}
                </div>

                <div className="filter-controls-row">
                  <select value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
                    <option value="all">全部群聊 ({dataset.conversationCount})</option>
                    {dataset.conversations.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.messageCount})
                      </option>
                    ))}
                  </select>
                  <select value={sender} onChange={(e) => setSender(e.target.value)}>
                    <option value="all">全部发送人 ({dataset.senders.length})</option>
                    {dataset.senders.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <select
                    value={mediaKind}
                    onChange={(e) =>
                      setMediaKind(
                        e.target.value as 'all' | 'text' | 'image' | 'video' | 'voice' | 'file'
                      )
                    }
                  >
                    <option value="all">全部媒体类型</option>
                    <option value="text">纯文字</option>
                    <option value="image">图片</option>
                    <option value="video">视频</option>
                    <option value="voice">语音</option>
                    <option value="file">文件</option>
                  </select>
                  <select
                    value={relevanceFilter}
                    onChange={(e) => setRelevanceFilter(e.target.value as 'all' | RelevanceMark)}
                  >
                    <option value="all">全部审阅状态</option>
                    <option value="relevant">已标记相关</option>
                    <option value="irrelevant">已标记无关</option>
                    <option value="unreviewed">未审阅</option>
                  </select>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    title="开始日期"
                  />
                  <span className="muted">至</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    title="结束日期"
                  />
                </div>

                <div className="category-bar">
                  <button
                    type="button"
                    className={`cat-chip ${category === 'all' ? 'active' : ''}`}
                    onClick={() => setCategory('all')}
                  >
                    全部分类
                  </button>
                  {allCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`cat-chip ${category === cat ? 'active' : ''}`}
                      onClick={() => setCategory(cat)}
                    >
                      {cat} <span>({searchResult?.categoryCounts[cat] ?? 0})</span>
                    </button>
                  ))}
                  <div className="add-cat-inline">
                    <input
                      type="text"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder="新增分类"
                    />
                    <button type="button" className="btn btn-sm" onClick={handleAddCategory}>
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="split-pane">
                <div className="hit-list">
                  {(!searchResult || searchResult.hits.length === 0) && (
                    <div className="empty-hint">
                      没有匹配的候选记录。可尝试缩短关键词、开启“电梯同义词扩展”或先执行“本地 OCR 识别图片”。
                    </div>
                  )}
                  {(searchResult?.hits || []).slice(0, 300).map((hit: LuckySearchHit) => (
                    <article
                      key={hit.message.id}
                      className={`hit-card ${hit.isContextOnly ? 'context-card' : ''} ${
                        selectedHitId === hit.message.id ? 'selected' : ''
                      }`}
                      onClick={() => openCandidateDetail(hit.message.id)}
                    >
                      <div className="hit-card-head">
                        <div>
                          <strong>{hit.message.sender}</strong>
                          <span className="muted"> · {hit.message.datetime}</span>
                          <span className="muted"> · {hit.message.conversationName}</span>
                          <span className="muted"> · #{hit.message.archiveIndex + 1}</span>
                        </div>
                        <div className="badge-group">
                          {hit.reasons.map((r) => (
                            <span
                              key={r}
                              className={`reason-badge reason-${
                                r === 'OCR 命中' ? 'ocr' : r === '上下文关联' ? 'ctx' : 'hit'
                              }`}
                            >
                              {r}
                            </span>
                          ))}
                          {hit.relevance === 'relevant' && (
                            <span className="reason-badge reason-rel">已标相关</span>
                          )}
                          {hit.relevance === 'irrelevant' && (
                            <span className="reason-badge reason-irrel">已标无关</span>
                          )}
                        </div>
                      </div>

                      {hit.message.content && (
                        <div className="hit-content">
                          {highlightText(hit.message.content, searchResult?.effectiveTerms || [])}
                        </div>
                      )}

                      {hit.message.media && hit.message.media.kind === 'image' && (
                        <div className="hit-media-preview">
                          <LocalImageThumb
                            filePath={hit.message.media.absolutePath}
                            alt={hit.message.media.fileName}
                            className="thumb-sm"
                          />
                          <div className="hit-media-info">
                            <div className="muted">{hit.message.media.fileName}</div>
                            {hit.message.media.ocrText ? (
                              <div className="ocr-snippet">
                                OCR：
                                {highlightText(
                                  hit.message.media.ocrText.slice(0, 120),
                                  searchResult?.effectiveTerms || []
                                )}
                              </div>
                            ) : (
                              <div className="muted">
                                {hit.message.media.ocrStatus === 'pending'
                                  ? '待本地 OCR 识别'
                                  : '图片未识别出文字（不会伪造视觉识别结果）'}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="hit-card-foot" onClick={(e) => e.stopPropagation()}>
                        <div className="badge-group">
                          {hit.categories.map((c) => (
                            <span key={c} className="cat-tag">
                              {c}
                            </span>
                          ))}
                        </div>
                        <div className="quick-actions">
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() =>
                              handleMarkRelevance(
                                hit.message.id,
                                hit.relevance === 'relevant' ? 'unreviewed' : 'relevant'
                              )
                            }
                          >
                            {hit.relevance === 'relevant' ? '取消相关' : '标记相关'}
                          </button>
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() =>
                              handleMarkRelevance(
                                hit.message.id,
                                hit.relevance === 'irrelevant' ? 'unreviewed' : 'irrelevant'
                              )
                            }
                          >
                            {hit.relevance === 'irrelevant' ? '取消无关' : '标记无关'}
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <aside className="detail-drawer">
                  {!candidateDetail ? (
                    <div className="empty-hint">
                      点击左侧任意候选记录，展开该条原文、关联图片、本地 OCR 文字、原始文件路径及前后聊天上下文。
                    </div>
                  ) : (
                    <div className="detail-body">
                      <div className="detail-section">
                        <div className="detail-title">
                          <strong>候选记录详情 #{candidateDetail.target.archiveIndex + 1}</strong>
                          <span className="muted">ID: {candidateDetail.target.id}</span>
                        </div>
                        <div className="muted">
                          {candidateDetail.target.sender} · {candidateDetail.target.datetime} ·{' '}
                          {candidateDetail.target.conversationName}
                        </div>
                        <div className="badge-group" style={{ marginTop: 6 }}>
                          {candidateDetail.targetReasons.map((r) => (
                            <span key={r} className="reason-badge reason-hit">
                              {r}
                            </span>
                          ))}
                        </div>
                        <div className="detail-text">
                          {candidateDetail.target.content || '（无文字正文，参见下方附件）'}
                        </div>

                        <div className="cat-assign-row">
                          <span className="muted">证据分类：</span>
                          {allCategories.map((c) => (
                            <button
                              key={c}
                              type="button"
                              className={`cat-chip-sm ${
                                candidateDetail.categories.includes(c) ? 'active' : ''
                              }`}
                              onClick={() =>
                                handleToggleCategory(
                                  candidateDetail.target.id,
                                  candidateDetail.categories,
                                  c
                                )
                              }
                            >
                              {c}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="detail-section">
                        <h3>关联图片与原始文件 ({candidateDetail.relatedMedia.length})</h3>
                        {candidateDetail.relatedMedia.length === 0 ? (
                          <div className="muted">该记录及上下文窗口内无关联图片或文件。</div>
                        ) : (
                          <div className="related-media-list">
                            {candidateDetail.relatedMedia.map((item) => (
                              <div key={item.media.mediaId} className="related-media-card">
                                <div className="hit-card-head">
                                  <span
                                    className={`reason-badge ${
                                      item.relation === '同一消息附件' ? 'reason-hit' : 'reason-ctx'
                                    }`}
                                  >
                                    {item.relation}
                                  </span>
                                  <span className="muted">
                                    {item.sender} · {item.datetime}
                                  </span>
                                </div>
                                {item.media.kind === 'image' && (
                                  <LocalImageThumb
                                    filePath={item.media.absolutePath}
                                    alt={item.media.fileName}
                                    className="thumb-md"
                                    onClick={(src) =>
                                      setLightbox({
                                        src,
                                        caption: `${item.sender} · ${item.datetime} · ${item.media.fileName}`,
                                        ocrText: item.media.ocrText
                                      })
                                    }
                                  />
                                )}
                                <div className="ocr-box">
                                  <strong>本地 OCR：</strong>
                                  {item.media.ocrText || '（未识别出文字或尚未运行 OCR）'}
                                </div>
                                <div className="path-row">
                                  <span className="path-text" title={item.media.absolutePath}>
                                    {item.media.absolutePath}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    onClick={() => window.api.revealFile(item.media.absolutePath)}
                                  >
                                    定位原文件
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="detail-section">
                        <h3>前后聊天上下文 ({candidateDetail.contextMessages.length} 条)</h3>
                        <div className="context-list">
                          {candidateDetail.contextMessages.map((ctx) => (
                            <div
                              key={ctx.message.id}
                              className={`ctx-item ${ctx.relation === 'target' ? 'ctx-target' : ''}`}
                            >
                              <div className="ctx-meta">
                                <strong>{ctx.message.sender}</strong>
                                <span className="muted">
                                  {ctx.message.datetime} · #{ctx.message.archiveIndex + 1}
                                </span>
                                {ctx.relation === 'target' && (
                                  <span className="reason-badge reason-hit">当前候选</span>
                                )}
                              </div>
                              <div>
                                {ctx.message.content ||
                                  (ctx.message.media
                                    ? `[${ctx.message.media.kind}] ${ctx.message.media.fileName}`
                                    : '')}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            </section>
          )}

          {activeTab === 'images' && (
            <section className="gallery-workspace">
              <div className="gallery-toolbar">
                <div className="badge-group">
                  {(
                    [
                      ['visible', '全部可见图片'],
                      ['keyword', '关键词相关图片'],
                      ['poster', `疑似宣传海报 (${posterMediaCount})`],
                      ['duplicate', `重复文件 (${duplicateMediaCount})`],
                      ['hidden', `已隐藏 (${hiddenMediaCount})`],
                      ['trashed', `回收站 (${trashedMediaCount})`]
                    ] as Array<[ImageFilterMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`cat-chip ${imageFilterMode === mode ? 'active' : ''}`}
                      onClick={() => {
                        setImageFilterMode(mode)
                        setSelectedMediaIds(new Set())
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <input
                  className="custom-kw-input"
                  type="search"
                  value={imageKeyword}
                  onChange={(e) => setImageKeyword(e.target.value)}
                  placeholder="按关键词或 OCR 筛选图片…"
                />

                <div className="badge-group">
                  {selectedMediaIds.size > 0 && (
                    <>
                      <span className="muted">已选 {selectedMediaIds.size} 张</span>
                      {imageFilterMode !== 'hidden' && imageFilterMode !== 'trashed' ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleMediaAction(Array.from(selectedMediaIds), 'hidden')}
                          >
                            隐藏无关图片
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() =>
                              handleMediaAction(Array.from(selectedMediaIds), 'trashed')
                            }
                          >
                            移入回收站
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleMediaAction(Array.from(selectedMediaIds), 'visible')}
                        >
                          还原选中图片
                        </button>
                      )}
                    </>
                  )}
                  {posterMediaCount > 0 &&
                    (imageFilterMode === 'poster' || imageFilterMode === 'visible') && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={handleHideAllLikelyPosters}
                      >
                        一键隐藏全部疑似海报 ({posterMediaCount})
                      </button>
                    )}
                  {(imageFilterMode === 'hidden' || imageFilterMode === 'trashed') && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleRestoreAll(imageFilterMode)}
                    >
                      全部还原
                    </button>
                  )}
                </div>
              </div>

              <div className="gallery-grid">
                {filteredGallery.length === 0 && (
                  <div className="empty-hint" style={{ gridColumn: '1 / -1' }}>
                    当前视图下没有图片。所有隐藏与回收站操作均只改变应用内部状态，不会删除磁盘上的原始文件。
                  </div>
                )}
                {filteredGallery.map((entry) => {
                  const checked = selectedMediaIds.has(entry.media.mediaId)
                  return (
                    <div
                      key={entry.media.mediaId}
                      className={`gallery-card ${checked ? 'selected' : ''}`}
                    >
                      <div className="gallery-card-head">
                        <label className="check-label">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = new Set(selectedMediaIds)
                              if (e.target.checked) next.add(entry.media.mediaId)
                              else next.delete(entry.media.mediaId)
                              setSelectedMediaIds(next)
                            }}
                          />
                          <span>#{entry.archiveIndex + 1}</span>
                        </label>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {entry.media.isLikelyPoster && (
                            <span
                              className="reason-badge reason-ctx"
                              title={entry.media.posterReason || '疑似宣传海报'}
                            >
                              疑似海报
                            </span>
                          )}
                          {entry.media.duplicateOfMediaId && (
                            <span className="reason-badge reason-ctx">重复文件</span>
                          )}
                        </div>
                      </div>
                      <LocalImageThumb
                        filePath={entry.media.absolutePath}
                        alt={entry.media.fileName}
                        className="gallery-thumb"
                        onClick={(src) =>
                          setLightbox({
                            src,
                            caption: `${entry.sender} · ${entry.datetime} · ${entry.media.fileName}`,
                            ocrText: entry.media.ocrText
                          })
                        }
                      />
                      <div className="gallery-meta">
                        <strong>{entry.sender}</strong> · {entry.datetime}
                      </div>
                      <div className="gallery-ocr">
                        {entry.media.ocrText || entry.content || entry.media.fileName}
                      </div>
                      <div className="gallery-actions">
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => {
                            setActiveTab('search')
                            void openCandidateDetail(entry.messageId)
                          }}
                        >
                          看上下文
                        </button>
                        {entry.status === 'visible' ? (
                          <>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => handleMediaAction([entry.media.mediaId], 'hidden')}
                            >
                              隐藏
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              title={`一键隐藏「${entry.sender}」发出的所有可见图片`}
                              onClick={() => handleHideAllSenderImages(entry.sender)}
                            >
                              屏蔽此人图
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => handleMediaAction([entry.media.mediaId], 'trashed')}
                            >
                              回收站
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => handleMediaAction([entry.media.mediaId], 'visible')}
                          >
                            还原
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {activeTab === 'all' && (
            <section className="all-chat-workspace">
              <div className="hit-list">
                {(allChatResult?.hits || []).slice(0, 500).map((hit) => (
                  <article
                    key={hit.message.id}
                    className="hit-card"
                    onClick={() => {
                      setActiveTab('search')
                      void openCandidateDetail(hit.message.id)
                    }}
                  >
                    <div className="hit-card-head">
                      <div>
                        <strong>{hit.message.sender}</strong>
                        <span className="muted"> · {hit.message.datetime}</span>
                        <span className="muted"> · {hit.message.conversationName}</span>
                        <span className="muted"> · #{hit.message.archiveIndex + 1}</span>
                      </div>
                    </div>
                    <div className="hit-content">
                      {hit.message.content ||
                        (hit.message.media
                          ? `[${hit.message.media.kind}] ${hit.message.media.fileName}`
                          : '')}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </main>
      )}

      {lightbox && (
        <div className="modal-backdrop" onClick={() => setLightbox(null)}>
          <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>{lightbox.caption}</strong>
              <button type="button" className="btn btn-sm" onClick={() => setLightbox(null)}>
                关闭 ×
              </button>
            </div>
            <img src={lightbox.src} alt={lightbox.caption} className="lightbox-img" />
            {lightbox.ocrText && (
              <div className="ocr-box" style={{ marginTop: 10 }}>
                <strong>本地 OCR 识别文字：</strong>
                {lightbox.ocrText}
              </div>
            )}
          </div>
        </div>
      )}

      {showExportModal && (
        <div className="modal-backdrop" onClick={() => setShowExportModal(false)}>
          <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>导出独立静态 HTML 证据网站</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowExportModal(false)}>
                关闭
              </button>
            </div>
            <div className="dialog-body">
              <label className="field-label">
                <span>档案标题</span>
                <input
                  type="text"
                  value={exportTitle}
                  onChange={(e) => setExportTitle(e.target.value)}
                />
              </label>
              <label className="field-label">
                <span>导出位置（留空则导出至“文档/Lucky-Zhifou/导出档案”）</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    value={exportDir}
                    onChange={(e) => setExportDir(e.target.value)}
                    placeholder="默认目录"
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const picked = await window.api.selectExportDirectory()
                      if (!picked.canceled && picked.path) setExportDir(picked.path)
                    }}
                  >
                    选择目录
                  </button>
                </div>
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={excludeTrashedOnExport}
                  onChange={(e) => setExcludeTrashedOnExport(e.target.checked)}
                />
                导出时排除“回收站”图片（原始文件不受影响）
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={excludeHiddenOnExport}
                  onChange={(e) => setExcludeHiddenOnExport(e.target.checked)}
                />
                导出时排除“已隐藏”图片
              </label>

              {lastExportPath && (
                <div className="banner banner-success" style={{ margin: 0 }}>
                  <span>导出成功：{lastExportPath}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => window.api.openPath(lastExportPath)}
                    >
                      立即打开网页
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => window.api.revealFile(lastExportPath)}
                    >
                      打开文件夹
                    </button>
                  </div>
                </div>
              )}

              <div className="dialog-foot">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={exporting}
                  onClick={handleExportStaticHtml}
                >
                  {exporting ? '正在打包静态网页…' : '开始导出静态 HTML 网站'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAbout && (
        <div className="modal-backdrop" onClick={() => setShowAbout(false)}>
          <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>关于 {APP_BRAND_NAME}</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowAbout(false)}>
                关闭
              </button>
            </div>
            <div className="dialog-body">
              <div className="update-plan-section">
                <div className="update-plan-label">版本与更新</div>
                <div className="update-plan-card">
                  <div className="update-plan-text">
                    <div className="update-plan-title">
                      当前版本：{APP_BRAND_NAME} v{appVersion}
                    </div>
                    <div className="update-plan-sub">
                      {updateProgress
                        ? updateProgress.message
                        : updateInfo?.hasUpdate
                          ? `发现新版本 v${updateInfo.latestVersion}，点击右侧按钮将自动下载、校验 SHA256 并覆盖安装。`
                          : '当前已是最新版本（Windows x64 离线桌面版）。'}
                    </div>
                  </div>
                  {updateInfo?.hasUpdate && (
                    <button
                      type="button"
                      className="btn-update-cta"
                      disabled={updatingApp}
                      onClick={handleInstallUpdate}
                    >
                      {updatingApp
                        ? updateProgress?.stage === 'downloading'
                          ? `下载中 ${updateProgress.percent}%`
                          : updateProgress?.stage === 'verifying'
                            ? '校验中…'
                            : '安装中…'
                        : `立即更新 v${updateInfo.latestVersion}`}
                    </button>
                  )}
                </div>
              </div>
              <p className="muted">
                纯离线运行、零外部 AI API、零账号登录、不上传任何聊天记录或图片。所有检索、本地 OCR、图片清洗、分类与静态网页导出均在您的本地电脑完成。
              </p>
              <p className="muted">
                上游开源致谢：本项目基于 <strong>Wxw-Gu/TraceMemo</strong> 二次开发并深度裁剪，保留其开源许可证与第三方版权声明。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
