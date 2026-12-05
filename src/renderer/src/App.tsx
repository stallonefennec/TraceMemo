import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  APP_BRAND_NAME,
  DEFAULT_EVIDENCE_CATEGORIES,
  DEFAULT_EXCLUDE_KEYWORDS,
  DEFAULT_TOPIC_KEYWORDS,
  type LuckyCandidateDetail,
  type LuckyDatasetSummary,
  type LuckyMediaItem,
  type LuckyOcrCapability,
  type LuckyOcrProgress,
  type LuckySearchHit,
  type LuckySearchResult,
  type LuckyUpdateCheckResult,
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

  if (failed) return <div className="img-fallback">图片不可用</div>
  if (!src) return <div className="img-fallback">加载中…</div>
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
  const [appVersion, setAppVersion] = useState('2.8.0')
  const [ocrCap, setOcrCap] = useState<LuckyOcrCapability | null>(null)
  const [updateInfo, setUpdateInfo] = useState<LuckyUpdateCheckResult | null>(null)
  const [updateProgress, setUpdateProgress] = useState<LuckyUpdateProgress | null>(null)
  const [updating, setUpdating] = useState(false)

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
  const [excludeKeywordsText, setExcludeKeywordsText] = useState(
    DEFAULT_EXCLUDE_KEYWORDS.join(', ')
  )
  const [includeContext, setIncludeContext] = useState(true)
  const [allowCrossSenderContext, setAllowCrossSenderContext] = useState(false)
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

  const silentCheckUpdate = useCallback(() => {
    window.api
      .checkUpdate()
      .then((res) => {
        setUpdateInfo(res)
      })
      .catch(() => {
        // 断网或受限时静默忽略
      })
  }, [])

  useEffect(() => {
    window.api.getAppInfo().then((info: { version?: string }) => {
      if (info?.version) setAppVersion(info.version)
    })
    window.api.getOcrCapability().then((cap: LuckyOcrCapability) => setOcrCap(cap))
    silentCheckUpdate()

    const unsubOcr = window.api.onOcrProgress((progress: LuckyOcrProgress) => {
      setOcrProgress(progress)
    })
    const unsubUpdate = window.api.onUpdateProgress((progress: LuckyUpdateProgress) => {
      setUpdateProgress(progress)
      if (progress.phase === 'error') {
        setUpdating(false)
      }
    })
    return () => {
      unsubOcr()
      unsubUpdate()
    }
  }, [silentCheckUpdate])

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
      allowCrossSenderContext,
      contextWindowMinutes: 2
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
    excludeKeywords,
    conversationId,
    sender,
    category,
    mediaKind,
    relevanceFilter,
    startDate,
    endDate,
    includeContext,
    allowCrossSenderContext
  ])

  const loadAllChat = useCallback(async () => {
    if (!dataset) return
    const res = await window.api.search({
      query: '',
      excludeKeywords: [],
      conversationId,
      sender,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      includeContext: false,
      includeHidden: true,
      includeTrashed: false,
      includeSuspectedPosters: true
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
          text: res.error || '导入失败，请确认选择了导出目录或 JSON 文件。'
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
        text: `已只读导入「${res.summary.name}」：共 ${res.summary.messageCount} 条消息、${res.summary.imageCount} 张图片（疑似宣传海报 ${res.summary.suspectedPosterCount} 张已归入核对区）。源文件未做任何修改。`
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

  const handleToggleBlockSender = async (senderName: string): Promise<void> => {
    const res = await window.api.toggleBlockedSender(senderName)
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      void loadMediaGallery()
      void runSearch()
    }
  }

  const handleRestorePoster = async (mediaIds: string[]): Promise<void> => {
    const res = await window.api.restorePosterMedia(mediaIds)
    if (res.success && res.state) {
      setWorkspaceState(res.state)
      void loadMediaGallery()
      void runSearch()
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
        excludeKeywords,
        allowCrossSenderContext,
        excludeHidden: excludeHiddenOnExport,
        excludeTrashed: excludeTrashedOnExport
      })
      if (res.success && res.indexPath) {
        setLastExportPath(res.indexPath)
        setBanner({
          type: 'success',
          text: `静态 HTML 证据档案已导出：${res.messageCount} 条消息、${res.exportedMediaCount} 个媒体文件（疑似海报 ${res.suspectedPosterCount ?? 0} 张已归入核对区）。`
        })
      } else {
        setBanner({ type: 'error', text: res.error || '导出静态网页失败' })
      }
    } finally {
      setExporting(false)
    }
  }

  const handleInstallUpdate = async (): Promise<void> => {
    if (!updateInfo || updateInfo.status !== 'update-available') return
    setUpdating(true)
    setUpdateProgress({ phase: 'downloading', percent: 1, message: '准备下载更新…' })
    const res = await window.api.installUpdate(updateInfo)
    if (!res.success) {
      setUpdating(false)
      setUpdateProgress({ phase: 'error', percent: 0, message: res.error || '更新失败' })
    }
  }

  const blockedSenders = useMemo(
    () => new Set(workspaceState?.blockedSenders || []),
    [workspaceState]
  )
  const restoredPosters = useMemo(
    () => new Set(workspaceState?.unfilteredPosterMediaIds || []),
    [workspaceState]
  )

  const isEffectivePoster = useCallback(
    (entry: MediaGalleryEntry) =>
      Boolean(entry.media.suspectedPoster) && !restoredPosters.has(entry.media.mediaId),
    [restoredPosters]
  )

  const filteredGallery = useMemo(() => {
    const kw = imageKeyword.trim().toLowerCase()
    return mediaEntries.filter((entry) => {
      if (entry.media.kind !== 'image') return false
      if (imageFilterMode === 'hidden') return entry.status === 'hidden'
      if (imageFilterMode === 'trashed') return entry.status === 'trashed'
      if (entry.status !== 'visible') return false
      if (imageFilterMode === 'poster') return isEffectivePoster(entry)
      if (isEffectivePoster(entry)) return false
      if (blockedSenders.has(entry.sender)) return false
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
  }, [mediaEntries, imageFilterMode, imageKeyword, query, blockedSenders, isEffectivePoster])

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
  const suspectedPosterCount = useMemo(
    () =>
      mediaEntries.filter(
        (e) => e.media.kind === 'image' && e.status === 'visible' && isEffectivePoster(e)
      ).length,
    [mediaEntries, isEffectivePoster]
  )

  const hasUpdate = updateInfo?.status === 'update-available'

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
                ? `${dataset.name} · ${dataset.messageCount} 条消息 · ${dataset.existingImageCount}/${dataset.imageCount} 张本地图片 · 疑似海报 ${suspectedPosterCount} 张`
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
            导入导出目录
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
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setShowAbout(true)
              silentCheckUpdate()
            }}
          >
            关于{hasUpdate ? ' · 有更新' : ''}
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
              无需配置 AI 模型或 API Key、不上传任何聊天记录与图片。导入本地导出的聊天目录或 JSON 文件，按具体事件词与同发送人 2 分钟强关联快速定位实拍证据，自动将同模板宣传图/纯色海报隔离至核对区，一键导出独立静态网页档案。
            </p>

            <div className="welcome-steps">
              <div className="step-item">
                <span className="step-num">1</span>
                <div>
                  <strong>只读导入导出数据</strong>
                  <p>支持导出目录（data/export-data.js + media）与 JSON 文件，严格只读不修改源文件。</p>
                </div>
              </div>
              <div className="step-item">
                <span className="step-num">2</span>
                <div>
                  <strong>事件词 + 排除词 + 三层图片清洗</strong>
                  <p>默认同发送人 ±2 分钟强关联，自动识别同模板宣传图与高纯色海报并隔离至核对区防误杀。</p>
                </div>
              </div>
              <div className="step-item">
                <span className="step-num">3</span>
                <div>
                  <strong>导出独立离线静态 HTML 网页</strong>
                  <p>双击即可打开，默认聚焦强关联实拍图，支持单图隐藏、屏蔽发送人与疑似海报核对。</p>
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
                {importing ? '正在解析数据…' : '选择导出目录'}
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
              图片筛选与清洗 ({dataset.imageCount} 张 · 疑似海报 {suspectedPosterCount} · 隐藏{' '}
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
                    placeholder="输入事件关键词，例如：电梯（支持空格/逗号分隔）"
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
                    同发送人 ±2 分钟强关联
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={allowCrossSenderContext}
                      onChange={(e) => setAllowCrossSenderContext(e.target.checked)}
                    />
                    允许跨发送人时间窗关联
                  </label>
                </div>

                <div className="search-bar-row">
                  <span className="muted">常用事件词：</span>
                  {DEFAULT_TOPIC_KEYWORDS.map((kw) => (
                    <button
                      key={kw}
                      type="button"
                      className={`cat-chip-sm ${query === kw ? 'active' : ''}`}
                      onClick={() => setQuery(kw)}
                    >
                      {kw}
                    </button>
                  ))}
                  <input
                    className="custom-kw-input"
                    type="text"
                    value={customKeywordsText}
                    onChange={(e) => setCustomKeywordsText(e.target.value)}
                    placeholder="自定义追加词（逗号分隔）"
                  />
                  <input
                    className="exclude-kw-input"
                    type="text"
                    value={excludeKeywordsText}
                    onChange={(e) => setExcludeKeywordsText(e.target.value)}
                    placeholder="排除词（逗号分隔）"
                    title="命中这些排除词的公告/广告正文不会误判为证据"
                  />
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
                      没有匹配的候选记录。可调整关键词、排除词或勾选「允许跨发送人时间窗关联」。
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
                                  ? '实拍图（可按需运行本地 OCR）'
                                  : '图片未识别出文字'}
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
                      点击左侧任意候选记录，展开原文、关联图片、本地 OCR 文字、原始文件路径及前后上下文。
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
                      ['visible', '实拍证据图'],
                      ['keyword', '关键词相关图'],
                      ['poster', `已过滤疑似海报核对区 (${suspectedPosterCount})`],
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
                      {imageFilterMode === 'poster' ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleRestorePoster(Array.from(selectedMediaIds))}
                        >
                          移回正常证据区
                        </button>
                      ) : imageFilterMode !== 'hidden' && imageFilterMode !== 'trashed' ? (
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

              {(workspaceState?.blockedSenders || []).length > 0 && (
                <div className="blocked-bar">
                  <span>已屏蔽图片发送人：</span>
                  {(workspaceState?.blockedSenders || []).map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="cat-chip-sm"
                      onClick={() => handleToggleBlockSender(name)}
                      title="点击解除屏蔽"
                    >
                      {name} ×
                    </button>
                  ))}
                </div>
              )}

              <div className="gallery-grid">
                {filteredGallery.length === 0 && (
                  <div className="empty-hint" style={{ gridColumn: '1 / -1' }}>
                    当前视图下没有图片。所有隐藏、回收站与疑似海报隔离均不删除磁盘原始文件。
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
                        {entry.media.suspectedPoster && (
                          <span className="reason-badge reason-ocr">
                            {(entry.media.suspectedPosterReasons || ['疑似海报'])[0]}
                          </span>
                        )}
                        {!entry.media.suspectedPoster && entry.media.duplicateOfMediaId && (
                          <span className="reason-badge reason-ctx">重复文件</span>
                        )}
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
                        {imageFilterMode === 'poster' ? (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => handleRestorePoster([entry.media.mediaId])}
                          >
                            移回正常证据
                          </button>
                        ) : entry.status === 'visible' ? (
                          <>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => handleMediaAction([entry.media.mediaId], 'hidden')}
                            >
                              隐藏此图
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => handleToggleBlockSender(entry.sender)}
                            >
                              屏蔽该发送人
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
              <div className="update-card">
                <div className="update-card-left">
                  <div className="update-title">
                    {hasUpdate
                      ? `发现新版本 v${updateInfo?.latestVersion}`
                      : `${APP_BRAND_NAME} v${appVersion}`}
                  </div>
                  <div className="update-sub">
                    {hasUpdate
                      ? updateInfo?.releaseNotes || '包含功能优化与问题修复，点击右侧按钮一键覆盖升级。'
                      : '当前已是最新版本'}
                  </div>
                  {updateProgress && (
                    <div className="update-progress-wrap">
                      <div className="update-progress-bar">
                        <div
                          className="update-progress-fill"
                          style={{ width: `${updateProgress.percent}%` }}
                        />
                      </div>
                      <span className="muted">{updateProgress.message}</span>
                    </div>
                  )}
                </div>

                {hasUpdate && (
                  <div className="update-card-right">
                    <button
                      type="button"
                      className="btn-update-blue"
                      disabled={updating}
                      onClick={handleInstallUpdate}
                    >
                      {updating ? `${updateProgress?.percent ?? 0}%` : '立即更新'}
                    </button>
                  </div>
                )}
              </div>

              <p className="muted" style={{ margin: 0 }}>
                纯离线核心处理、零外部 AI API、零账号登录、不上传任何聊天记录或图片。仅在打开「关于」页或启动时静默检查 GitHub Releases 公开版本信息，断网自动跳过。
              </p>
              <p className="muted" style={{ margin: 0 }}>
                上游开源致谢：基于 <strong>Wxw-Gu/TraceMemo</strong> 二次开发并深度裁剪，保留其开源许可证与第三方版权声明。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
