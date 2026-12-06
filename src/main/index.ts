import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { DatabaseKeyStore, isValidDatabaseKey } from './database-key-store'
import {
  DEFAULT_CLEANING_TOPICS,
  DEFAULT_EXCLUDE_KEYWORDS,
  annotateArchivePosterNoise,
  cancelExport,
  renderZhifouExportPage,
  revealExport,
  runZhifouHtmlExport
} from './zhifou-export'
import { KeyService as KeyServiceWin } from './key-service-win'
import { checkForLuckyUpdate, downloadAndInstallLuckyUpdate, evaluateReleasesForUpdate } from './lucky-updater'
import { findResource } from './resource-paths'
import { discoverAccounts } from './services/account-discovery'
import * as chat from './services/chat-service'
import { inspectImageDecryptionStatus } from './services/image-decryption-status-service'
import { ImageKeyConfigService } from './services/image-key-config-service'
import { loadSettings, saveSettings, validateDbRoot } from './services/settings-store'
import { bootstrapWcdbNative, bootstrapWcdbNativeAsync } from './wcdb4-client'
import { WechatDb } from './wechat-db'
import { discoverWindowsDbRoots } from './windows-db-root-discovery'
import { APP_BRAND_NAME, APP_TAGLINE, type LuckyUpdateInfo } from '../shared/lucky-evidence'
import type { ExportRequest } from '../shared/export'
import type { SaveImageKeyRequest } from '../shared/image-decryption'
import type { Message } from '../shared/types'

export const APP_DISPLAY_NAME = APP_BRAND_NAME

app.setName(APP_DISPLAY_NAME)

const databaseKeyStore = new DatabaseKeyStore()
const imageKeyConfigService = new ImageKeyConfigService()
const keyServiceWin = new KeyServiceWin()

let mainWindow: BrowserWindow | null = null
let appShutdownRequested = false
let dbInitInFlight: Promise<{
  success: boolean
  code?: string
  error?: string
  groupCount?: number
  accountRoot?: string
}> | null = null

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
    width: 1180,
    height: 780,
    minWidth: 940,
    minHeight: 640,
    title: APP_DISPLAY_NAME,
    icon: resolveAppIcon(),
    backgroundColor: '#f4f7f5',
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
    readOnly: true,
    offlineOnly: true
  }))

  ipcMain.handle('db:getDefaultRoots', () => {
    const settings = loadSettings()
    const discovered = process.platform === 'win32' ? discoverWindowsDbRoots() : []
    const roots = Array.from(
      new Set([settings.dbRoot, ...discovered].filter((item): item is string => Boolean(item?.trim())))
    )
    return {
      savedRoot: settings.dbRoot || '',
      roots
    }
  })

  ipcMain.handle('db:selectDirectory', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择微信本地数据目录（如 xwechat_files）',
      properties: ['openDirectory']
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true }
    }
    return { canceled: false, path: result.filePaths[0] }
  })

  ipcMain.handle('accounts:discover', async (_, inputPath: string) => {
    const trimmed = String(inputPath || '').trim()
    if (!trimmed) {
      return { success: false, accounts: [], error: '请先选择或输入微信本地数据目录' }
    }
    const settings = loadSettings()
    return discoverAccounts(trimmed, databaseKeyStore, settings.dbRoot)
  })

  ipcMain.handle('key:getSavedDbKey', async (_, accountRoot: string) => {
    const trimmed = String(accountRoot || '').trim()
    if (!trimmed) return { success: false, saved: false, encryptionAvailable: false }
    return databaseKeyStore.load(trimmed)
  })

  ipcMain.handle('key:saveDbKey', async (_, accountRoot: string, key: string) =>
    databaseKeyStore.save(String(accountRoot || ''), String(key || ''))
  )

  ipcMain.handle('key:clearSavedDbKey', async (_, accountRoot: string) =>
    databaseKeyStore.clear(String(accountRoot || ''))
  )

  ipcMain.handle('key:readClipboardDbKey', () => {
    const text = clipboard.readText().trim().replace(/^0x/i, '')
    return {
      valid: isValidDatabaseKey(text),
      key: isValidDatabaseKey(text) ? text : ''
    }
  })

  ipcMain.handle(
    'key:autoGetDbKey',
    async (event, accountRoot: string, options?: { save?: boolean }) => {
      if (process.platform !== 'win32') {
        return { success: false, error: '自动提取微信数据库密钥仅支持 Windows 平台' }
      }
      const onStatus = (message: string): void => {
        if (!event.sender.isDestroyed()) event.sender.send('key:dbKeyStatus', { message })
      }
      const result = await keyServiceWin.autoGetDbKey(60_000, onStatus)
      if (!result.success || !result.key) return result

      const selectedRoot = String(accountRoot || '').trim()
      if (!selectedRoot) return { success: false, error: '请先选择微信账号目录' }

      const validation = chat.testConnection(result.key, selectedRoot)
      if (!validation.success) {
        const errorMsg =
          validation.code === 'ACCOUNT_MISMATCH'
            ? '获取到的密钥与所选微信账号目录不匹配，请确认微信设置中的文件管理路径是否一致'
            : validation.error || `数据库连接校验失败（${validation.code || 'UNKNOWN'}）`
        return {
          ...result,
          success: false,
          key: undefined,
          error: errorMsg
        }
      }

      if (options?.save === false) return result
      const saved = await databaseKeyStore.save(selectedRoot, result.key)
      return {
        ...result,
        saved: saved.success
      }
    }
  )

  ipcMain.handle('image:getConfig', () => imageKeyConfigService.getConfig())

  ipcMain.handle('image:getStatus', async () =>
    inspectImageDecryptionStatus(imageKeyConfigService.getConfig())
  )

  ipcMain.handle('image:saveConfig', (_, request: SaveImageKeyRequest) =>
    imageKeyConfigService.save(request)
  )

  ipcMain.handle(
    'key:autoGetImageKey',
    async (event, options?: { save?: boolean; accountRoot?: string }) => {
      if (process.platform !== 'win32') {
        return { success: false, error: '自动提取图片密钥仅支持 Windows 平台' }
      }
      const onStatus = (message: string): void => {
        if (!event.sender.isDestroyed()) event.sender.send('key:imageKeyStatus', { message })
      }
      const activeRoot = String(
        options?.accountRoot || chat.getCurrentAccountRoot() || loadSettings().dbRoot || ''
      ).trim()
      const result = await keyServiceWin.autoGetImageKey(activeRoot, onStatus)
      if (!result.success || result.xorKey === undefined || !result.aesKey) {
        return result
      }
      let saved = false
      if (options?.save !== false) {
        const saveRes = imageKeyConfigService.save({
          resourceRoot: activeRoot,
          xorKey: `0x${result.xorKey.toString(16).padStart(2, '0')}`,
          aesKey: result.aesKey
        })
        saved = Boolean(saveRes.success)
      }
      return { ...result, saved, configured: saved }
    }
  )

  ipcMain.handle('db:init', async (_, key: string, accountRoot?: string) => {
    if (appShutdownRequested) {
      return { success: false, error: '应用正在退出，数据库连接已取消' }
    }
    if (dbInitInFlight) return dbInitInFlight

    dbInitInFlight = (async () => {
      try {
        const trimmedKey = String(key || '').trim().replace(/^0x/i, '')
        if (!isValidDatabaseKey(trimmedKey)) {
          return { success: false, error: '请输入有效的 64 位十六进制数据库密钥' }
        }
        const settings = loadSettings()
        const selectedRoot = String(accountRoot || settings.dbRoot || '').trim()
        const rootValidation = validateDbRoot(selectedRoot)
        if (!rootValidation.valid) {
          return {
            success: false,
            code: 'ROOT_UNAVAILABLE',
            error: rootValidation.error || '微信数据目录不可用'
          }
        }
        if (!existsSync(join(selectedRoot, 'db_storage'))) {
          return {
            success: false,
            code: 'ACCOUNT_SELECTION_REQUIRED',
            error: '所选目录不包含 db_storage，请明确选择一个微信账号目录'
          }
        }

        if (
          chat.isReady() &&
          chat.getCurrentKey().replace(/^0x/i, '').trim() === trimmedKey &&
          chat.getCurrentAccountRoot() === selectedRoot
        ) {
          const contacts = await chat.listContactsAsync()
          const groupCount = contacts.filter((item) => item.type === 'group').length
          return { success: true, groupCount, accountRoot: selectedRoot }
        }

        const nextWechatDb = await WechatDb.create(trimmedKey, selectedRoot)
        if (appShutdownRequested) {
          await nextWechatDb.closeAsync()
          return { success: false, error: '应用正在退出，数据库连接已取消' }
        }

        const resolvedRoot = nextWechatDb.getWcdb4Client().getAccountRoot() || selectedRoot
        saveSettings({
          ...settings,
          dbRoot: resolvedRoot,
          imageKeyRoot: resolvedRoot
        })

        if (!chat.setChatDb(nextWechatDb)) {
          return { success: false, error: '数据库连接失败，请重试' }
        }

        const contacts = await chat.listContactsAsync()
        const groupCount = contacts.filter((item) => item.type === 'group').length
        return { success: true, groupCount, accountRoot: resolvedRoot }
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }
      } finally {
        dbInitInFlight = null
      }
    })()

    return dbInitInFlight
  })

  ipcMain.handle('db:getGroupChats', async (_, filter?: string) => {
    if (!chat.isReady()) {
      return { success: false, groups: [], error: '尚未连接微信本地数据库' }
    }
    try {
      const contacts = await chat.listContactsAsync(filter)
      const groups = contacts
        .filter((item) => item.type === 'group')
        .map((item) => ({
          userMd5: item.md5,
          name: item.m_nsNickName || item.remark || item.wechatNickname || item.m_nsUsrName,
          remark: item.remark,
          wechatNickname: item.wechatNickname,
          type: 'group' as const,
          lastTimestamp: 0
        }))
      return { success: true, groups }
    } catch (error) {
      return {
        success: false,
        groups: [],
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  ipcMain.handle('export:selectDirectory', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择离线 HTML 导出目录',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true }
    }
    return { canceled: false, path: result.filePaths[0] }
  })

  ipcMain.handle('export:start', async (event, request: ExportRequest) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow
    if (!win) {
      return { success: false, error: '主窗口不可用' }
    }
    return runZhifouHtmlExport(request, win)
  })

  ipcMain.handle('export:cancel', (_, jobId: string) => {
    cancelExport(String(jobId || ''))
    return { success: true }
  })

  ipcMain.handle('export:reveal', async (_, targetPath: string) => {
    try {
      await revealExport(String(targetPath || ''))
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  ipcMain.handle('export:openPath', async (_, targetPath: string) => {
    const clean = String(targetPath || '').trim()
    if (!clean || !existsSync(clean)) return { success: false, error: '路径不存在' }
    const err = await shell.openPath(clean)
    return err ? { success: false, error: err } : { success: true }
  })

  ipcMain.handle('updater:check', async () => checkForLuckyUpdate(app.getVersion()))

  ipcMain.handle('updater:install', async (event, updateInfo: LuckyUpdateInfo) =>
    downloadAndInstallLuckyUpdate(
      updateInfo,
      (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('updater:progress', progress)
        }
      },
      () => app.quit()
    )
  )
}

async function runPackagedSmokeTest(): Promise<number> {
  const smokeRoot = await mkdtemp(join(tmpdir(), 'zhifou-smoke-'))
  try {
    const reportArg = process.argv.find((arg) => arg.startsWith('--smoke-report='))
    const reportPath = reportArg ? reportArg.slice('--smoke-report='.length) : ''

    const wxKeyPath = findResource('key/win32/x64/wx_key.dll')
    const wcdbPath = findResource('wcdb/win32/x64/WCDB.dll')
    const wcdbApiPath = findResource('wcdb/win32/x64/wcdb_api.dll')
    const dllsReady = Boolean(wxKeyPath && wcdbPath && wcdbApiPath)

    let wcdbInitVerified = process.platform !== 'win32'
    let wcdbInitError = ''
    if (process.platform === 'win32') {
      try {
        bootstrapWcdbNative()
        wcdbInitVerified = true
      } catch (err) {
        wcdbInitVerified = false
        wcdbInitError = err instanceof Error ? err.message : String(err)
      }
    }

    const syntheticMessages: Message[] = [
      {
        id: 'smoke-1',
        from: '业主甲',
        name: '业主甲',
        senderId: 'owner-1',
        type: '文本',
        datetime: '2026-12-01 09:00:00',
        createTime: 1764550800,
        content: '12栋1单元电梯故障停运，请物业尽快维修。',
        isSender: false,
        exportConversationId: 'smoke-room'
      },
      {
        id: 'smoke-2',
        from: '业主甲',
        name: '业主甲',
        senderId: 'owner-1',
        type: '图片',
        datetime: '2026-12-01 09:00:40',
        createTime: 1764550840,
        content: '',
        isSender: false,
        exportConversationId: 'smoke-room',
        exportMediaType: 'image',
        exportMediaUrl: 'media/photo1.png',
        exportMediaSha256: 'sha-real-photo',
        exportMediaDHash: '0f0f0f0f0f0f0f0f',
        exportMediaSolidBgRatio: 0.14
      },
      {
        id: 'smoke-3',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '图片',
        datetime: '2026-12-01 09:01:00',
        createTime: 1764550860,
        content: '文明养犬温馨提示',
        isSender: false,
        exportConversationId: 'smoke-room',
        exportMediaType: 'image',
        exportMediaUrl: 'media/poster1.png',
        exportMediaSha256: 'sha-poster',
        exportMediaDHash: 'ffffffff00000000',
        exportMediaSolidBgRatio: 0.82
      }
    ]

    const cleaningStats = await annotateArchivePosterNoise(syntheticMessages, undefined, {
      enabled: true,
      topics: DEFAULT_CLEANING_TOPICS,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      contextWindowSec: 120,
      sameSenderContextOnly: true
    })

    const html = renderZhifouExportPage('冒烟测试群', {
      enabled: true,
      topics: DEFAULT_CLEANING_TOPICS,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      contextWindowSec: 120,
      sameSenderContextOnly: true
    })
    const indexPath = join(smokeRoot, 'index.html')
    await writeFile(indexPath, html, 'utf8')

    const updateCheck = evaluateReleasesForUpdate(
      [
        {
          tag_name: 'v2.9.0',
          name: 'TraceMemo(知否) v2.9.0',
          assets: [
            {
              name: 'TraceMemo-Zhifou-2.9.0-win-x64-setup.exe',
              size: 120000000,
              browser_download_url:
                'https://example.com/TraceMemo-Zhifou-2.9.0-win-x64-setup.exe'
            },
            {
              name: 'SHA256SUMS.txt',
              size: 128,
              browser_download_url: 'https://example.com/SHA256SUMS.txt'
            }
          ]
        }
      ],
      '2.8.3',
      false
    )

    const cleaningVerified =
      cleaningStats.analyzedImages === 2 &&
      cleaningStats.suspectedPosterCount === 1 &&
      syntheticMessages[1].exportMediaIsLikelyPoster === false &&
      syntheticMessages[2].exportMediaIsLikelyPoster === true &&
      html.includes('TraceMemo(知否)') &&
      html.includes('已过滤疑似海报核对区')
    const updaterVerified =
      updateCheck.hasUpdate && updateCheck.assetName === 'TraceMemo-Zhifou-2.9.0-win-x64-setup.exe'
    const indexExists = existsSync(indexPath)

    const summary = {
      brand: APP_DISPLAY_NAME,
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      dllsReady,
      wcdbInitVerified,
      wcdbInitError: wcdbInitError || undefined,
      wxKeyPath,
      wcdbPath,
      wcdbApiPath,
      cleaningVerified,
      updaterVerified,
      indexExists
    }

    if (reportPath) {
      await writeFile(reportPath, JSON.stringify(summary, null, 2), 'utf8')
    }
    console.log('[Zhifou Smoke Test]', JSON.stringify(summary))
    if (!dllsReady || !wcdbInitVerified || !cleaningVerified || !updaterVerified || !indexExists) {
      return 1
    }
    return 0
  } finally {
    await rm(smokeRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.zhifou.tracememo')

  if (
    process.argv.includes('--zhifou-smoke-test') ||
    process.argv.includes('--miya-smoke-test') ||
    process.argv.includes('--lucky-smoke-test')
  ) {
    const exitCode = await runPackagedSmokeTest()
    app.exit(exitCode)
    return
  }

  void bootstrapWcdbNativeAsync().catch((error) => {
    console.warn('[WCDB4] async bootstrap failed:', error)
  })

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  appShutdownRequested = true
  void chat.closeChatDbForQuit(3_000)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
