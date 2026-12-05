import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { importTraceMemoExport } from './lucky-importer'
import { luckyOcrManager } from './lucky-ocr'
import { luckyWorkspaceStore } from './lucky-workspace-store'
import { exportLuckyStaticHtml } from './lucky-html-export'
import { checkForGithubUpdate, downloadAndInstallUpdate } from './lucky-updater'
import { systemOcrService } from './services/system-ocr-service'
import {
  APP_BRAND_NAME,
  APP_TAGLINE,
  type LuckyDataset,
  type LuckyDatasetSummary,
  type LuckyHtmlExportOptions,
  type LuckySearchFilter,
  type LuckyUpdateCheckResult,
  type MediaReviewStatus,
  type RelevanceMark
} from '../shared/lucky-evidence'
import { getCandidateDetail, searchLuckyDataset } from '../shared/lucky-search'

export const APP_DISPLAY_NAME = APP_BRAND_NAME

app.setName(APP_DISPLAY_NAME)

let mainWindow: BrowserWindow | null = null
let activeDataset: LuckyDataset | null = null

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

function summarizeDataset(dataset: LuckyDataset): LuckyDatasetSummary {
  return {
    datasetId: dataset.datasetId,
    name: dataset.name,
    sourcePath: dataset.sourcePath,
    sourceFormat: dataset.sourceFormat,
    importedAt: dataset.importedAt,
    messageCount: dataset.messageCount,
    conversationCount: dataset.conversationCount,
    imageCount: dataset.imageCount,
    existingImageCount: dataset.existingImageCount,
    duplicateImageCount: dataset.duplicateImageCount,
    suspectedPosterCount: dataset.suspectedPosterCount,
    ocrCompletedCount: dataset.ocrCompletedCount,
    dateRange: dataset.dateRange,
    conversations: dataset.conversations,
    senders: dataset.senders
  }
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    join(process.resourcesPath || '', 'resources', 'icon.png'),
    join(__dirname, '../../resources/icon.png'),
    join(process.cwd(), 'resources/icon.png')
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 660,
    title: APP_DISPLAY_NAME,
    icon: resolveAppIcon(),
    backgroundColor: '#f3f6f4',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  win.on('page-title-updated', (event) => {
    event.preventDefault()
    win.setTitle(APP_DISPLAY_NAME)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow = win
  return win
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getInfo', () => ({
    name: APP_DISPLAY_NAME,
    tagline: APP_TAGLINE,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    offlineOnly: true,
    readOnlySource: true,
    upstreamAttribution: '基于开源项目 Wxw-Gu/TraceMemo 二次开发并深度裁剪'
  }))

  ipcMain.handle('lucky:checkUpdate', async () => {
    return checkForGithubUpdate()
  })

  ipcMain.handle('lucky:installUpdate', async (event, update: LuckyUpdateCheckResult) => {
    return downloadAndInstallUpdate(update, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('lucky:update-progress', progress)
      }
    })
  })

  ipcMain.handle('lucky:selectImportDirectory', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择 TraceMemo 导出目录（含 data/export-data.js 或 JSON 与媒体文件）',
      properties: ['openDirectory']
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    return { canceled: false, path: result.filePaths[0] }
  })

  ipcMain.handle('lucky:selectImportJson', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择 TraceMemo 导出的 JSON 或 export-data.js 文件',
      properties: ['openFile'],
      filters: [
        { name: '聊天导出文件', extensions: ['json', 'js'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    return { canceled: false, path: result.filePaths[0] }
  })

  ipcMain.handle('lucky:importPath', async (_, inputPath: string) => {
    try {
      await luckyOcrManager.loadCache()
      const dataset = await importTraceMemoExport(inputPath, (sha256) =>
        luckyOcrManager.lookupCached(sha256)
      )
      activeDataset = dataset
      const state = await luckyWorkspaceStore.getState(dataset.datasetId)
      return {
        success: true,
        summary: summarizeDataset(dataset),
        state
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  ipcMain.handle('lucky:getDataset', async () => {
    if (!activeDataset) return { loaded: false }
    const state = await luckyWorkspaceStore.getState(activeDataset.datasetId)
    return {
      loaded: true,
      summary: summarizeDataset(activeDataset),
      state
    }
  })

  ipcMain.handle('lucky:getOcrCapability', async (_, force?: boolean) => {
    return luckyOcrManager.getCapability(Boolean(force))
  })

  ipcMain.handle('lucky:runOcr', async (event) => {
    if (!activeDataset) {
      return { success: false, error: '请先导入聊天数据' }
    }
    const progress = await luckyOcrManager.runBatchOcr(activeDataset, (p) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('lucky:ocr-progress', p)
      }
    })
    return {
      success: true,
      progress,
      summary: summarizeDataset(activeDataset)
    }
  })

  ipcMain.handle('lucky:cancelOcr', () => {
    luckyOcrManager.cancelBatch()
    return { success: true }
  })

  ipcMain.handle('lucky:search', async (_, filter: LuckySearchFilter) => {
    if (!activeDataset) {
      return { success: false, error: '尚未导入数据' }
    }
    const state = await luckyWorkspaceStore.getState(activeDataset.datasetId)
    const result = searchLuckyDataset(activeDataset, state, filter)
    return { success: true, result, state }
  })

  ipcMain.handle(
    'lucky:getCandidateDetail',
    async (_, payload: { messageId: string; activeQuery?: string; enableSynonyms?: boolean }) => {
      if (!activeDataset) return { success: false, error: '尚未导入数据' }
      const state = await luckyWorkspaceStore.getState(activeDataset.datasetId)
      const detail = getCandidateDetail(
        activeDataset,
        state,
        payload.messageId,
        payload.activeQuery || '',
        Boolean(payload.enableSynonyms)
      )
      if (!detail) return { success: false, error: '未找到对应记录' }
      return { success: true, detail }
    }
  )

  ipcMain.handle('lucky:getAllMedia', async () => {
    if (!activeDataset) return { success: false, items: [] }
    const state = await luckyWorkspaceStore.getState(activeDataset.datasetId)
    const items = activeDataset.messages
      .filter((msg) => Boolean(msg.media))
      .map((msg) => ({
        media: msg.media!,
        messageId: msg.id,
        archiveIndex: msg.archiveIndex,
        sender: msg.sender,
        datetime: msg.datetime,
        conversationName: msg.conversationName,
        content: msg.content,
        status: state.mediaStatus[msg.media!.mediaId] || 'visible'
      }))
    return { success: true, items, state }
  })

  ipcMain.handle(
    'lucky:updateMediaStatus',
    async (_, payload: { mediaIds: string[]; status: MediaReviewStatus }) => {
      if (!activeDataset) return { success: false, error: '尚未导入数据' }
      const state = await luckyWorkspaceStore.updateMediaStatus(
        activeDataset.datasetId,
        payload.mediaIds,
        payload.status
      )
      return { success: true, state }
    }
  )

  ipcMain.handle(
    'lucky:restoreAllMedia',
    async (_, payload: { targetStatus: 'hidden' | 'trashed' }) => {
      if (!activeDataset) return { success: false, error: '尚未导入数据' }
      const state = await luckyWorkspaceStore.restoreAllByStatus(
        activeDataset.datasetId,
        payload.targetStatus
      )
      return { success: true, state }
    }
  )

  ipcMain.handle('lucky:toggleBlockedSender', async (_, sender: string) => {
    if (!activeDataset) return { success: false, error: '尚未导入数据' }
    const state = await luckyWorkspaceStore.toggleBlockedSender(activeDataset.datasetId, sender)
    return { success: true, state }
  })

  ipcMain.handle('lucky:restorePosterMedia', async (_, mediaIds: string[]) => {
    if (!activeDataset) return { success: false, error: '尚未导入数据' }
    const state = await luckyWorkspaceStore.restorePosterMedia(activeDataset.datasetId, mediaIds)
    return { success: true, state }
  })

  ipcMain.handle(
    'lucky:markRelevance',
    async (_, payload: { messageIds: string[]; mark: RelevanceMark }) => {
      if (!activeDataset) return { success: false, error: '尚未导入数据' }
      const state = await luckyWorkspaceStore.markRelevance(
        activeDataset.datasetId,
        payload.messageIds,
        payload.mark
      )
      return { success: true, state }
    }
  )

  ipcMain.handle(
    'lucky:setCategories',
    async (_, payload: { messageIds: string[]; categories: string[] }) => {
      if (!activeDataset) return { success: false, error: '尚未导入数据' }
      const state = await luckyWorkspaceStore.setMessageCategories(
        activeDataset.datasetId,
        payload.messageIds,
        payload.categories
      )
      return { success: true, state }
    }
  )

  ipcMain.handle('lucky:addCustomCategory', async (_, name: string) => {
    if (!activeDataset) return { success: false, error: '尚未导入数据' }
    const state = await luckyWorkspaceStore.addCustomCategory(activeDataset.datasetId, name)
    return { success: true, state }
  })

  ipcMain.handle('lucky:readImageDataUrl', async (_, filePath: string) => {
    try {
      if (!filePath || !existsSync(filePath)) return { success: false, error: '文件不存在' }
      const ext = extname(filePath).toLowerCase()
      const mime = MIME_MAP[ext] || 'image/png'
      const buf = await readFile(filePath)
      return { success: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('lucky:revealFile', async (_, targetPath: string) => {
    if (!targetPath || !existsSync(targetPath)) return { success: false, error: '路径不存在' }
    shell.showItemInFolder(targetPath)
    return { success: true }
  })

  ipcMain.handle('lucky:openPath', async (_, targetPath: string) => {
    if (!targetPath || !existsSync(targetPath)) return { success: false, error: '路径不存在' }
    const err = await shell.openPath(targetPath)
    return err ? { success: false, error: err } : { success: true }
  })

  ipcMain.handle('lucky:selectExportDirectory', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择静态网页档案导出目录',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    return { canceled: false, path: result.filePaths[0] }
  })

  ipcMain.handle('lucky:exportHtml', async (_, options?: LuckyHtmlExportOptions) => {
    if (!activeDataset) return { success: false, error: '请先导入聊天数据' }
    const state = await luckyWorkspaceStore.getState(activeDataset.datasetId)
    return exportLuckyStaticHtml(activeDataset, state, options || {})
  })
}

async function runPackagedSmokeTest(): Promise<number> {
  const smokeRoot = await mkdtemp(join(tmpdir(), 'lucky-zhifou-smoke-'))
  try {
    const reportArg = process.argv.find((arg) => arg.startsWith('--smoke-report='))
    const reportPath = reportArg ? reportArg.slice('--smoke-report='.length) : ''

    const ocrCapability = await luckyOcrManager.getCapability(true)
    const sampleJsonPath = join(smokeRoot, 'sample-export.json')
    const sampleData = {
      name: '合成测试业主群',
      exportedAt: new Date().toISOString(),
      messages: [
        {
          localId: 1,
          createTime: 1733300000,
          datetime: '2024-12-04 09:00:00',
          type: 'text',
          name: '物业管家',
          isSender: false,
          content: '【电梯维保通知】今日下午14:00对12栋1单元电梯进行例行维保。'
        },
        {
          localId: 2,
          createTime: 1733300060,
          datetime: '2024-12-04 09:01:00',
          type: 'text',
          name: '业主甲',
          isSender: false,
          content: '好的，昨天电梯还有异响故障，请一并检查。'
        },
        {
          localId: 3,
          createTime: 1733390000,
          datetime: '2024-12-05 10:00:00',
          type: 'text',
          name: '邻居乙',
          isSender: false,
          content: '团购新鲜苹果，有需要的接龙。'
        }
      ]
    }
    await writeFile(sampleJsonPath, JSON.stringify(sampleData, null, 2), 'utf8')

    const dataset = await importTraceMemoExport(sampleJsonPath)
    const state = await luckyWorkspaceStore.getState(dataset.datasetId)
    const searchRes = searchLuckyDataset(dataset, state, {
      query: '电梯',
      enableSynonyms: true,
      includeContext: true
    })
    const exportRes = await exportLuckyStaticHtml(dataset, state, {
      outputRoot: join(smokeRoot, 'out'),
      folderName: 'smoke-archive'
    })

    const summary = {
      brand: APP_DISPLAY_NAME,
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      ocrCapability,
      importedMessages: dataset.messageCount,
      elevatorDirectHits: searchRes.directHitCount,
      exportSuccess: exportRes.success,
      indexExists: Boolean(exportRes.indexPath && existsSync(exportRes.indexPath))
    }

    if (reportPath) {
      await writeFile(reportPath, JSON.stringify(summary, null, 2), 'utf8')
    }
    console.log('[Lucky Smoke Test]', JSON.stringify(summary))
    if (dataset.messageCount !== 3 || searchRes.directHitCount < 2 || !exportRes.success || !summary.indexExists) {
      return 1
    }
    return 0
  } finally {
    await rm(smokeRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.lucky.zhifou')
  systemOcrService.bind({ locale: () => app.getLocale() })

  if (process.argv.includes('--lucky-smoke-test')) {
    const exitCode = await runPackagedSmokeTest()
    app.exit(exitCode)
    return
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
