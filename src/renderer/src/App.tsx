import React, { useEffect, useMemo, useState } from 'react'
import type { AppInfo, GroupChatItem } from '../../preload/index.d'
import type { WechatAccountCandidate } from '../../shared/database-key'
import type { ExportJobProgress, ExportMessageKind } from '../../shared/export'
import type { ImageDecryptionStatus } from '../../shared/image-decryption'
import {
  APP_BRAND_NAME,
  DEFAULT_EXCLUDE_KEYWORDS,
  type LuckyUpdateInfo,
  type LuckyUpdateProgress
} from '../../shared/lucky-evidence'
import { ZHIFOU_LOGO_DATA_URL } from './assets/zhifou-logo'

const DEFAULT_TOPICS_TEXT = '电梯, 维保, 漏水, 天台, 停运, 故障, 维修'
const DEFAULT_EXCLUDE_TEXT = DEFAULT_EXCLUDE_KEYWORDS.join(', ')

const DEFAULT_KINDS: { id: ExportMessageKind; label: string }[] = [
  { id: 'text', label: '文字' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'voice', label: '语音' },
  { id: 'sticker', label: '表情' },
  { id: 'file', label: '文件' },
  { id: 'share', label: '分享' },
  { id: 'location', label: '位置' },
  { id: 'system', label: '系统' }
]

const PHASE_LABELS: Record<ExportJobProgress['phase'], string> = {
  reading: '正在只读读取群聊消息…',
  parsing: '正在解析聊天记录…',
  media: '正在解密图片并分析海报特征…',
  transcribing: '正在整理媒体资源…',
  writing: '正在写入离线 HTML 网页…',
  compressing: '正在打包 ZIP…',
  completed: '导出完成',
  cancelled: '已取消导出',
  failed: '导出失败'
}

type DatePreset = 'all' | '7d' | '30d' | '90d' | 'custom'

function parseKeywordsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,，、;；\n]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

function computeTimeRange(
  preset: DatePreset,
  customStart: string,
  customEnd: string
): { startTime?: number; endTime?: number } {
  const nowSec = Math.floor(Date.now() / 1000)
  if (preset === '7d') return { startTime: nowSec - 7 * 86400, endTime: nowSec }
  if (preset === '30d') return { startTime: nowSec - 30 * 86400, endTime: nowSec }
  if (preset === '90d') return { startTime: nowSec - 90 * 86400, endTime: nowSec }
  if (preset === 'custom') {
    const startTime = customStart
      ? Math.floor(new Date(`${customStart}T00:00:00`).getTime() / 1000)
      : undefined
    const endTime = customEnd
      ? Math.floor(new Date(`${customEnd}T23:59:59`).getTime() / 1000)
      : undefined
    return {
      startTime: Number.isFinite(startTime) ? startTime : undefined,
      endTime: Number.isFinite(endTime) ? endTime : undefined
    }
  }
  return {}
}

export default function App(): React.JSX.Element {
  const [appInfo, setAppInfo] = useState<AppInfo>({
    name: APP_BRAND_NAME,
    tagline: '单应用直连 PC 微信 · 三层海报清洗 · 离线 HTML 导出工具',
    version: '2.8.3',
    platform: 'win32',
    arch: 'x64',
    readOnly: true,
    offlineOnly: true
  })

  const [step, setStep] = useState<'connect' | 'export'>('connect')
  const [showAbout, setShowAbout] = useState(false)

  const [scanPath, setScanPath] = useState('')
  const [accounts, setAccounts] = useState<WechatAccountCandidate[]>([])
  const [selectedAccountRoot, setSelectedAccountRoot] = useState('')
  const [dbKey, setDbKey] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [imageXorKey, setImageXorKey] = useState('')
  const [imageAesKey, setImageAesKey] = useState('')
  const [imageKeyConfigured, setImageKeyConfigured] = useState(false)
  const [imageStatus, setImageStatus] = useState<ImageDecryptionStatus | null>(null)

  const [groups, setGroups] = useState<GroupChatItem[]>([])
  const [groupQuery, setGroupQuery] = useState('')
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  const [outputDirectory, setOutputDirectory] = useState('')
  const [outputName, setOutputName] = useState('微信群聊归档')
  const [datePreset, setDatePreset] = useState<DatePreset>('all')
  const [customStartDate, setCustomStartDate] = useState('')
  const [customEndDate, setCustomEndDate] = useState('')
  const [selectedKinds, setSelectedKinds] = useState<ExportMessageKind[]>(
    DEFAULT_KINDS.map((item) => item.id)
  )
  const [includeMedia, setIncludeMedia] = useState(true)
  const [zipOutput, setZipOutput] = useState(false)

  const [cleaningEnabled, setCleaningEnabled] = useState(true)
  const [cleaningTopicsInput, setCleaningTopicsInput] = useState(DEFAULT_TOPICS_TEXT)
  const [cleaningExcludeInput, setCleaningExcludeInput] = useState(DEFAULT_EXCLUDE_TEXT)
  const [sameSenderContextOnly, setSameSenderContextOnly] = useState(true)
  const [cleaningOnlyMatched, setCleaningOnlyMatched] = useState(false)

  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<ExportJobProgress | null>(null)
  const [lastExportPath, setLastExportPath] = useState('')

  const [updateInfo, setUpdateInfo] = useState<LuckyUpdateInfo | null>(null)
  const [updateProgress, setUpdateProgress] = useState<LuckyUpdateProgress | null>(null)
  const [updatingApp, setUpdatingApp] = useState(false)

  async function refreshImageKeyStatus(): Promise<void> {
    if (!window.api) return
    const [cfg, status] = await Promise.all([
      window.api.getImageKeyConfig(),
      window.api.getImageDecryptionStatus().catch(() => null)
    ])
    if (cfg.xorKey) setImageXorKey(cfg.xorKey)
    if (cfg.aesKey) setImageAesKey(cfg.aesKey)
    setImageKeyConfigured(Boolean(cfg.configured || status?.configured))
    if (status) setImageStatus(status)
  }

  async function silentCheckUpdate(): Promise<void> {
    if (!window.api) return
    try {
      const info = await window.api.checkUpdate()
      setUpdateInfo(info)
    } catch {
      // ignore offline update check failures silently
    }
  }

  useEffect(() => {
    document.title = APP_BRAND_NAME
    if (!window.api) return

    void window.api.getAppInfo().then((info) => {
      setAppInfo(info)
    })

    void refreshImageKeyStatus()
    void silentCheckUpdate()

    void window.api.getDefaultRoots().then(async ({ savedRoot, roots }) => {
      const initial = savedRoot || roots[0] || ''
      if (initial) {
        setScanPath(initial)
        await handleDiscoverAccounts(initial)
      }
    })

    const offKeyStatus = window.api.onDbKeyStatus(({ message }) => {
      setStatusMessage(message)
    })
    const offImageKeyStatus = window.api.onImageKeyStatus(({ message }) => {
      setStatusMessage(message)
    })
    const offExportProgress = window.api.onExportProgress((progress) => {
      setExportProgress(progress)
      if (progress.outputPath) {
        setLastExportPath(progress.outputPath)
      }
      if (
        progress.phase === 'completed' ||
        progress.phase === 'cancelled' ||
        progress.phase === 'failed'
      ) {
        setActiveJobId(null)
      }
    })
    const offUpdateProgress = window.api.onUpdateProgress((progress) => {
      setUpdateProgress(progress)
      if (progress.stage === 'error') {
        setUpdatingApp(false)
      }
    })

    return () => {
      offKeyStatus()
      offImageKeyStatus()
      offExportProgress()
      offUpdateProgress()
    }
  }, [])

  async function handleDiscoverAccounts(pathInput: string): Promise<void> {
    if (!window.api || !pathInput.trim()) return
    setErrorMessage('')
    setBusyAction('discover')
    try {
      const res = await window.api.discoverAccounts(pathInput.trim())
      if (!res.success) {
        setAccounts([])
        setErrorMessage(res.error || '未在该目录下发现微信账号数据（db_storage）')
        return
      }
      setAccounts(res.accounts)
      if (res.accounts.length > 0) {
        const first = res.accounts[0]
        setSelectedAccountRoot(first.accountRoot)
        const saved = await window.api.getSavedDbKey(first.accountRoot)
        if (saved.success && saved.key) {
          setDbKey(saved.key)
          setStatusMessage('已自动加载本机安全存储的数据库密钥')
        }
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleBrowseDbDir(): Promise<void> {
    if (!window.api) return
    const res = await window.api.selectDbDirectory()
    if (!res.canceled && res.path) {
      setScanPath(res.path)
      await handleDiscoverAccounts(res.path)
    }
  }

  async function handleSelectAccount(accountRoot: string): Promise<void> {
    setSelectedAccountRoot(accountRoot)
    setErrorMessage('')
    if (!window.api) return
    const saved = await window.api.getSavedDbKey(accountRoot)
    if (saved.success && saved.key) {
      setDbKey(saved.key)
      setStatusMessage('已加载该账号已保存的密钥')
    } else {
      setDbKey('')
    }
  }

  async function handleAutoGetDbKey(): Promise<void> {
    if (!window.api) return
    const targetRoot = selectedAccountRoot || scanPath.trim()
    if (!targetRoot) {
      setErrorMessage('请先选择微信账号目录')
      return
    }
    setErrorMessage('')
    setStatusMessage('正在尝试从本机运行中的 PC 微信提取数据库密钥…')
    setBusyAction('key')
    try {
      const res = await window.api.autoGetDbKey(targetRoot, { save: true })
      if (!res.success || !res.key) {
        setErrorMessage(res.error || '未能自动提取数据库密钥，请确认 PC 微信已登录或手动粘贴 64 位密钥')
        return
      }
      setDbKey(res.key)
      setStatusMessage('数据库密钥提取成功并已验证匹配当前账号')
    } finally {
      setBusyAction(null)
    }
  }

  async function handlePasteKey(): Promise<void> {
    if (!window.api) return
    const res = await window.api.readClipboardDbKey()
    if (res.valid && res.key) {
      setDbKey(res.key)
      setErrorMessage('')
      setStatusMessage('已从剪贴板读取 64 位十六进制密钥')
    } else {
      setErrorMessage('剪贴板中未检测到有效的 64 位十六进制密钥')
    }
  }

  async function handleSaveImageKeys(): Promise<void> {
    if (!window.api) return
    const res = await window.api.saveImageKeyConfig({
      resourceRoot: selectedAccountRoot || scanPath.trim(),
      xorKey: imageXorKey.trim(),
      aesKey: imageAesKey.trim()
    })
    if (res.success) {
      await refreshImageKeyStatus()
      setStatusMessage('图片解密密钥已保存（导出离线 HTML 将自动解密图片）')
      setErrorMessage('')
    } else {
      setErrorMessage(res.error || '保存图片密钥失败，请先连接微信数据库后再保存')
    }
  }

  async function handleAutoGetImageKey(): Promise<void> {
    if (!window.api) return
    setBusyAction('image-key')
    setErrorMessage('')
    setStatusMessage('正在从本机运行中的 PC 微信自动提取图片解密密钥…')
    try {
      const res = await window.api.autoGetImageKey({
        save: true,
        accountRoot: selectedAccountRoot || scanPath.trim()
      })
      if (!res.success) {
        setErrorMessage(
          res.error || '自动获取图片密钥失败：请确认 PC 微信已在登录状态，并在微信中任意点开一张图片后重试'
        )
        return
      }
      if (res.xorKey !== undefined) {
        setImageXorKey(`0x${res.xorKey.toString(16).padStart(2, '0')}`)
      }
      if (res.aesKey) setImageAesKey(res.aesKey)
      await refreshImageKeyStatus()
      if (res.saved) {
        setImageKeyConfigured(true)
        setStatusMessage('图片解密密钥获取成功！导出离线 HTML 时将自动解密图片并执行三层海报清洗')
      } else {
        setStatusMessage('已提取到图片解密密钥，连接数据库后将自动生效')
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleConnect(): Promise<void> {
    if (!window.api) return
    const targetRoot = selectedAccountRoot || scanPath.trim()
    if (!targetRoot) {
      setErrorMessage('请先选择包含 db_storage 的微信账号目录')
      return
    }
    if (!dbKey.trim()) {
      setErrorMessage('请先获取或输入 64 位数据库密钥')
      return
    }
    setErrorMessage('')
    setBusyAction('connect')
    setStatusMessage('正在以只读模式打开微信本地数据库…')
    try {
      const initRes = await window.api.initDb(dbKey.trim(), targetRoot)
      if (!initRes.success) {
        setErrorMessage(initRes.error || '连接微信本地数据库失败')
        return
      }
      await window.api.saveDbKey(targetRoot, dbKey.trim())

      // If user extracted image keys on Step 1 before connecting DB, persist them now that wxid is identified.
      if (imageXorKey.trim() && imageAesKey.trim()) {
        await window.api.saveImageKeyConfig({
          resourceRoot: initRes.accountRoot || targetRoot,
          xorKey: imageXorKey.trim(),
          aesKey: imageAesKey.trim()
        })
      }

      await refreshImageKeyStatus()
      const groupRes = await window.api.getGroupChats()
      if (!groupRes.success) {
        setErrorMessage(groupRes.error || '读取微信群聊列表失败')
        return
      }
      setGroups(groupRes.groups)
      setSelectedGroupIds(groupRes.groups.slice(0, 1).map((item) => item.userMd5))
      setStatusMessage(`已直连只读加载 ${groupRes.groups.length} 个微信群聊`)
      setStep('export')
    } finally {
      setBusyAction(null)
    }
  }

  const filteredGroups = useMemo(() => {
    const q = groupQuery.trim().toLowerCase()
    if (!q) return groups
    return groups.filter(
      (group) =>
        group.name.toLowerCase().includes(q) ||
        (group.remark || '').toLowerCase().includes(q) ||
        group.userMd5.toLowerCase().includes(q)
    )
  }, [groups, groupQuery])

  function toggleGroup(id: string): void {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  function toggleKind(kind: ExportMessageKind): void {
    setSelectedKinds((prev) =>
      prev.includes(kind) ? prev.filter((item) => item !== kind) : [...prev, kind]
    )
  }

  async function handleChooseExportDir(): Promise<void> {
    if (!window.api) return
    const res = await window.api.selectExportDirectory()
    if (!res.canceled && res.path) {
      setOutputDirectory(res.path)
    }
  }

  async function handleStartExport(): Promise<void> {
    if (!window.api) return
    const targets = groups
      .filter((group) => selectedGroupIds.includes(group.userMd5))
      .map((group) => ({
        userMd5: group.userMd5,
        name: group.name,
        type: 'group' as const
      }))

    if (!targets.length) {
      setErrorMessage('请至少勾选一个微信群聊')
      return
    }
    if (!selectedKinds.length) {
      setErrorMessage('请至少勾选一种消息类型')
      return
    }

    const { startTime, endTime } = computeTimeRange(datePreset, customStartDate, customEndDate)
    if (startTime && endTime && startTime > endTime) {
      setErrorMessage('开始日期不能晚于结束日期')
      return
    }

    const topics = parseKeywordsInput(cleaningTopicsInput)
    const excludeKeywords = parseKeywordsInput(cleaningExcludeInput)
    setErrorMessage('')
    const jobId = `zhifou-${Date.now()}`
    setActiveJobId(jobId)
    setLastExportPath('')
    setExportProgress({
      jobId,
      phase: 'reading',
      processed: 0,
      percent: 5
    })

    const res = await window.api.startExport({
      jobId,
      scope: targets.length > 5 ? 'all' : 'selected',
      allContactTypes: ['group'],
      targets,
      format: 'html',
      outputName: outputName.trim() || (targets.length === 1 ? targets[0].name : '微信群聊归档'),
      outputDirectory: outputDirectory.trim() || undefined,
      startTime,
      endTime,
      kinds: selectedKinds,
      includeMedia,
      includeAvatars: true,
      zip: zipOutput,
      cleaning: {
        enabled: cleaningEnabled,
        topics,
        excludeKeywords,
        contextWindowSec: 120,
        sameSenderContextOnly,
        onlyMatched: cleaningOnlyMatched
      }
    })

    setActiveJobId(null)
    if (!res.success) {
      setErrorMessage(res.error || '导出离线 HTML 失败')
      return
    }
    if (res.outputPath) {
      setLastExportPath(res.outputPath)
    }
    setStatusMessage(`已导出 ${res.messageCount ?? 0} 条群聊消息为独立离线 HTML 网页`)
  }

  async function handleCancelExport(): Promise<void> {
    if (!window.api || !activeJobId) return
    await window.api.cancelExport(activeJobId)
  }

  async function handleRevealExport(): Promise<void> {
    if (!window.api || !lastExportPath) return
    await window.api.revealExport(lastExportPath)
  }

  async function handleOpenExportHtml(): Promise<void> {
    if (!window.api || !lastExportPath) return
    await window.api.openPath(lastExportPath)
  }

  async function handleInstallUpdate(): Promise<void> {
    if (!window.api || !updateInfo?.hasUpdate) return
    setUpdatingApp(true)
    setUpdateProgress({
      stage: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: updateInfo.assetSize || 0,
      message: '准备下载更新包…'
    })
    const res = await window.api.installUpdate(updateInfo)
    if (!res.success) {
      setUpdatingApp(false)
      setErrorMessage(res.error || '自动更新失败')
    }
  }

  function handleOpenAbout(): void {
    setShowAbout(true)
    if (!updatingApp) {
      void silentCheckUpdate()
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img
            className="brand-mark"
            src={ZHIFOU_LOGO_DATA_URL}
            alt={APP_BRAND_NAME}
            style={{ background: 'transparent', objectFit: 'cover' }}
          />
          <div>
            <h1 className="brand-title">{APP_BRAND_NAME}</h1>
            <p className="brand-subtitle">直连本机 PC 微信 · 三层海报清洗 · 一步导出离线 HTML</p>
          </div>
        </div>
        <div className="topbar-right">
          <div className="step-pills" aria-label="工作流步骤">
            <span className={`step-pill ${step === 'connect' ? 'active' : ''}`}>
              1. 直连本机微信
            </span>
            <span className={`step-pill ${step === 'export' ? 'active' : ''}`}>
              2. 选群清洗与导出 HTML
            </span>
          </div>
          {step === 'export' && (
            <button className="btn" type="button" onClick={() => setStep('connect')}>
              切换账号
            </button>
          )}
          <button
            className="btn about-trigger"
            type="button"
            onClick={handleOpenAbout}
          >
            <span>关于</span>
            {updateInfo?.hasUpdate && <span className="update-dot" aria-label="有可用更新" />}
          </button>
        </div>
      </header>

      {errorMessage && (
        <div className="alert alert-error" role="alert">
          {errorMessage}
        </div>
      )}
      {statusMessage && !errorMessage && (
        <div className="alert alert-info" role="status">
          {statusMessage}
        </div>
      )}

      <main className="content-area">
        {step === 'connect' ? (
          <section className="card connect-card">
            <div>
              <h2 className="section-title">第 1 步：直连本机 PC 微信（严格只读）</h2>
              <p className="section-desc">
                无需先安装其他软件。确认微信数据目录（含 db_storage）并一键获取数据库密钥，即可直接读取群聊并导出离线网页。
              </p>
            </div>

            <div className="field">
              <label htmlFor="db-root-input">本机微信数据目录</label>
              <div className="row">
                <input
                  id="db-root-input"
                  className="input"
                  value={scanPath}
                  onChange={(e) => setScanPath(e.target.value)}
                  placeholder="例如：C:\Users\你的用户名\Documents\xwechat_files"
                />
                <button className="btn" type="button" onClick={() => void handleBrowseDbDir()}>
                  选择目录
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busyAction === 'discover'}
                  onClick={() => void handleDiscoverAccounts(scanPath)}
                >
                  扫描账号
                </button>
              </div>
            </div>

            {accounts.length > 0 && (
              <div className="field">
                <label>自动识别的本机微信账号</label>
                <div className="account-list">
                  {accounts.map((acc) => {
                    const selected = acc.accountRoot === selectedAccountRoot
                    return (
                      <div
                        key={acc.id}
                        className={`account-item ${selected ? 'selected' : ''}`}
                        onClick={() => void handleSelectAccount(acc.accountRoot)}
                      >
                        <div className="account-meta">
                          <div className="account-name">{acc.nickname || acc.directoryName}</div>
                          <div className="account-path">{acc.accountRoot}</div>
                        </div>
                        {acc.hasSavedDbKey && <span className="badge">已存密钥</span>}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="db-key-input">数据库解密密钥（64 位十六进制）</label>
              <div className="row">
                <input
                  id="db-key-input"
                  className="input"
                  type="password"
                  value={dbKey}
                  onChange={(e) => setDbKey(e.target.value)}
                  placeholder="点击右侧一键获取，或手动粘贴 64 位十六进制密钥"
                />
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busyAction === 'key'}
                  onClick={() => void handleAutoGetDbKey()}
                >
                  {busyAction === 'key' ? '提取中…' : '一键获取数据库密钥'}
                </button>
                <button className="btn" type="button" onClick={() => void handlePasteKey()}>
                  粘贴
                </button>
              </div>
            </div>

            <details className="details-box" open={!imageKeyConfigured}>
              <summary>
                图片解密密钥（{imageKeyConfigured ? '已就绪 · 导出图片自动解密' : '可选提前配置，也可在下一步顶部一键获取'}）
              </summary>
              <div className="row" style={{ marginTop: 10 }}>
                <input
                  className="input"
                  value={imageXorKey}
                  onChange={(e) => setImageXorKey(e.target.value)}
                  placeholder="XOR 密钥（例如 0x12）"
                />
                <input
                  className="input"
                  value={imageAesKey}
                  onChange={(e) => setImageAesKey(e.target.value)}
                  placeholder="AES 密钥（16/32 字符）"
                />
                <button
                  className="btn"
                  type="button"
                  disabled={busyAction === 'image-key'}
                  onClick={() => void handleAutoGetImageKey()}
                >
                  {busyAction === 'image-key' ? '提取中…' : '一键获取图片密钥'}
                </button>
                <button className="btn" type="button" onClick={() => void handleSaveImageKeys()}>
                  保存
                </button>
              </div>
            </details>

            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busyAction === 'connect'}
                onClick={() => void handleConnect()}
              >
                {busyAction === 'connect' ? '正在只读连接…' : '只读连接并加载群聊列表'}
              </button>
            </div>
          </section>
        ) : (
          <div className="export-workspace">
            <div
              className={`image-status-bar ${imageKeyConfigured ? 'ready' : 'pending'}`}
              role="region"
              aria-label="图片解密密钥状态条"
            >
              <div className="image-status-copy">
                <strong>
                  {imageKeyConfigured
                    ? '图片解密密钥已就绪'
                    : '图片解密密钥未配置（建议先一键获取，否则导出的图片将无法解密显示）'}
                </strong>
                <span className="image-status-meta">
                  {imageStatus
                    ? `微信状态：${imageStatus.wechatRunning ? '运行中' : '未运行'} · 图片目录：${imageStatus.resources.imageDirectory.detail}`
                    : '点击右侧按钮可从当前 PC 微信自动提取图片 XOR/AES 解密密钥'}
                </span>
              </div>
              <button
                className={`btn ${imageKeyConfigured ? '' : 'btn-primary'}`}
                type="button"
                disabled={busyAction === 'image-key'}
                onClick={() => void handleAutoGetImageKey()}
              >
                {busyAction === 'image-key'
                  ? '提取中…'
                  : imageKeyConfigured
                    ? '重新获取图片密钥'
                    : '一键获取图片密钥'}
              </button>
            </div>

            <section className="export-grid">
              <div className="card group-panel">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="section-title">勾选目标微信群聊</h2>
                    <p className="section-desc">
                      共 {groups.length} 个群聊，已勾选 {selectedGroupIds.length} 个
                    </p>
                  </div>
                  <div className="row">
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setSelectedGroupIds(filteredGroups.map((g) => g.userMd5))}
                    >
                      全选
                    </button>
                    <button className="btn" type="button" onClick={() => setSelectedGroupIds([])}>
                      清空
                    </button>
                  </div>
                </div>

                <input
                  className="input"
                  type="search"
                  value={groupQuery}
                  onChange={(e) => setGroupQuery(e.target.value)}
                  placeholder="搜索群聊名称…"
                  aria-label="搜索群聊名称"
                />

                <div className="group-list">
                  {filteredGroups.length === 0 ? (
                    <p className="section-desc">未找到匹配的微信群聊</p>
                  ) : (
                    filteredGroups.map((group) => {
                      const checked = selectedGroupIds.includes(group.userMd5)
                      return (
                        <label
                          key={group.userMd5}
                          className={`group-item ${checked ? 'checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGroup(group.userMd5)}
                          />
                          <div>
                            <div className="group-name">{group.name}</div>
                          </div>
                        </label>
                      )
                    })
                  )}
                </div>
              </div>

              <div className="card config-panel" style={{ overflowY: 'auto' }}>
                <div>
                  <h2 className="section-title">第 2 步：时间范围、三层海报清洗与导出</h2>
                  <p className="section-desc">
                    导出解密时自动识别重复模板图与高纯色平面海报，归入离线 HTML 可折叠核对区，主视图聚焦强关联实拍图。
                  </p>
                </div>

                <div className="field">
                  <label>时间范围</label>
                  <div className="kind-grid">
                    {(
                      [
                        ['all', '全部时间'],
                        ['7d', '近 7 天'],
                        ['30d', '近 30 天'],
                        ['90d', '近 90 天'],
                        ['custom', '自定义日期']
                      ] as [DatePreset, string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`btn ${datePreset === id ? 'btn-primary' : ''}`}
                        style={{ padding: '5px 10px', fontSize: 12 }}
                        onClick={() => setDatePreset(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {datePreset === 'custom' && (
                    <div className="row" style={{ marginTop: 6 }}>
                      <input
                        type="date"
                        className="input"
                        value={customStartDate}
                        onChange={(e) => setCustomStartDate(e.target.value)}
                        aria-label="开始日期"
                      />
                      <span>至</span>
                      <input
                        type="date"
                        className="input"
                        value={customEndDate}
                        onChange={(e) => setCustomEndDate(e.target.value)}
                        aria-label="结束日期"
                      />
                    </div>
                  )}
                </div>

                <div className="details-box">
                  <label className="row" style={{ fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={cleaningEnabled}
                      onChange={(e) => setCleaningEnabled(e.target.checked)}
                    />
                    <span>启用三层无关图片与海报清洗（自动生成 SHA-256 / dHash 与纯色占比分析）</span>
                  </label>
                  {cleaningEnabled && (
                    <div className="field" style={{ marginTop: 10, gap: 10 }}>
                      <div className="field">
                        <label htmlFor="cleaning-topics-input">专题关键词（逗号分隔）</label>
                        <input
                          id="cleaning-topics-input"
                          className="input"
                          value={cleaningTopicsInput}
                          onChange={(e) => setCleaningTopicsInput(e.target.value)}
                          placeholder={DEFAULT_TOPICS_TEXT}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="cleaning-exclude-input">排除词黑名单（命中文案或海报将自动归入核对区）</label>
                        <input
                          id="cleaning-exclude-input"
                          className="input"
                          value={cleaningExcludeInput}
                          onChange={(e) => setCleaningExcludeInput(e.target.value)}
                          placeholder={DEFAULT_EXCLUDE_TEXT}
                        />
                      </div>
                      <div className="field" style={{ gap: 6 }}>
                        <label className="row" style={{ fontWeight: 500 }}>
                          <input
                            type="checkbox"
                            checked={sameSenderContextOnly}
                            onChange={(e) => setSameSenderContextOnly(e.target.checked)}
                          />
                          <span>仅同发送人 2 分钟强关联（±120 秒）</span>
                        </label>
                        <label className="row" style={{ fontWeight: 500 }}>
                          <input
                            type="checkbox"
                            checked={!sameSenderContextOnly}
                            onChange={(e) => setSameSenderContextOnly(!e.target.checked)}
                          />
                          <span>允许跨发送人时间窗关联</span>
                        </label>
                        <label className="row" style={{ fontWeight: 500 }}>
                          <input
                            type="checkbox"
                            checked={cleaningOnlyMatched}
                            onChange={(e) => setCleaningOnlyMatched(e.target.checked)}
                          />
                          <span>仅导出命中专题及关联图片的清洗精简版（过滤无关闲聊）</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="export-name-input">导出归档名称</label>
                  <input
                    id="export-name-input"
                    className="input"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="微信群聊归档"
                  />
                </div>

                <div className="field">
                  <label htmlFor="export-dir-input">
                    保存位置（留空默认保存至“文档/TraceMemo(知否)/导出”）
                  </label>
                  <div className="row">
                    <input
                      id="export-dir-input"
                      className="input"
                      value={outputDirectory}
                      onChange={(e) => setOutputDirectory(e.target.value)}
                      placeholder="默认：文档/TraceMemo(知否)/导出"
                    />
                    <button
                      className="btn"
                      type="button"
                      onClick={() => void handleChooseExportDir()}
                    >
                      选择目录
                    </button>
                  </div>
                </div>

                <details className="details-box">
                  <summary>高级导出选项（消息类型与打包格式）</summary>
                  <div className="field" style={{ marginTop: 10 }}>
                    <label>包含消息类型</label>
                    <div className="kind-grid">
                      {DEFAULT_KINDS.map((kind) => (
                        <label key={kind.id} className="kind-chip">
                          <input
                            type="checkbox"
                            checked={selectedKinds.includes(kind.id)}
                            onChange={() => toggleKind(kind.id)}
                          />
                          <span>{kind.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="field" style={{ marginTop: 8 }}>
                    <label className="row" style={{ fontWeight: 500 }}>
                      <input
                        type="checkbox"
                        checked={includeMedia}
                        onChange={(e) => setIncludeMedia(e.target.checked)}
                      />
                      <span>导出并解密本地图片 / 语音 / 视频 / 文件</span>
                    </label>
                    <label className="row" style={{ fontWeight: 500 }}>
                      <input
                        type="checkbox"
                        checked={zipOutput}
                        onChange={(e) => setZipOutput(e.target.checked)}
                      />
                      <span>同时打包为单个 ZIP 压缩包</span>
                    </label>
                  </div>
                </details>

                {exportProgress && (
                  <div className="field">
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span>{PHASE_LABELS[exportProgress.phase]}</span>
                      <span className="tabular-nums">{Math.round(exportProgress.percent ?? 0)}%</span>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.min(100, Math.max(0, exportProgress.percent ?? 0))}%`
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="row" style={{ marginTop: 'auto', justifyContent: 'flex-end' }}>
                  {activeJobId ? (
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={() => void handleCancelExport()}
                    >
                      取消导出
                    </button>
                  ) : (
                    <>
                      {lastExportPath && (
                        <>
                          <button
                            className="btn"
                            type="button"
                            onClick={() => void handleOpenExportHtml()}
                          >
                            立即打开网页
                          </button>
                          <button
                            className="btn"
                            type="button"
                            onClick={() => void handleRevealExport()}
                          >
                            打开导出目录
                          </button>
                        </>
                      )}
                      <button
                        className="btn btn-primary"
                        type="button"
                        disabled={selectedGroupIds.length === 0}
                        onClick={() => void handleStartExport()}
                      >
                        导出离线 HTML
                      </button>
                    </>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {showAbout && (
        <div className="modal-backdrop" onClick={() => setShowAbout(false)}>
          <div
            className="dialog-card"
            role="dialog"
            aria-modal="true"
            aria-label={`关于 ${APP_BRAND_NAME}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <strong>关于 {APP_BRAND_NAME}</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowAbout(false)}>
                关闭
              </button>
            </div>
            <div className="dialog-body">
              <div className="update-plan-section">
                <div className="update-plan-label">软件版本与自动更新</div>
                <div className="update-plan-card">
                  <div className="update-plan-text">
                    <div className="update-plan-title">
                      {updateInfo?.hasUpdate
                        ? `发现新版本 v${updateInfo.latestVersion}`
                        : `当前版本：${APP_BRAND_NAME} v${appInfo.version}`}
                    </div>
                    <div className="update-plan-sub">
                      {updateProgress
                        ? updateProgress.message
                        : updateInfo?.hasUpdate
                          ? updateInfo.releaseNotes ||
                            '点击右侧「立即更新」将自动下载、校验 SHA256 并覆盖安装重启。'
                          : '当前已是最新版本'}
                    </div>
                    {updateProgress && updateProgress.stage !== 'error' && (
                      <div className="update-progress-wrap">
                        <div className="progress-track">
                          <div
                            className="progress-fill update-progress-fill"
                            style={{
                              width: `${Math.min(100, Math.max(0, updateProgress.percent))}%`
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  {updateInfo?.hasUpdate && (
                    <button
                      type="button"
                      className="btn-update-cta"
                      disabled={updatingApp}
                      onClick={() => void handleInstallUpdate()}
                    >
                      {updatingApp
                        ? updateProgress?.stage === 'downloading'
                          ? `下载中 ${updateProgress.percent}%`
                          : updateProgress?.stage === 'verifying'
                            ? '校验中…'
                            : '安装中…'
                        : '立即更新'}
                    </button>
                  )}
                </div>
              </div>
              <p className="section-desc">
                {APP_BRAND_NAME} 是一款独立单应用 Windows 桌面工具，直接只读连接本机 PC 微信数据库与图片缓存，内置三层无关海报清洗并一步导出零 CDN 离线 HTML 网页（基于 Wxw-Gu/TraceMemo 二次开发）。
              </p>
            </div>
          </div>
        </div>
      )}

      <footer className="footer-bar">
        <span>{APP_BRAND_NAME} · 单应用直连 PC 微信 · 三层海报清洗 · 离线 HTML 导出</span>
        <span className="tabular-nums">v{appInfo.version} · 严格只读</span>
      </footer>
    </div>
  )
}
