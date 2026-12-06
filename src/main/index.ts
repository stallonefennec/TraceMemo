import { app, BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import { existsSync } from 'fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { DatabaseKeyStore, isValidDatabaseKey } from './database-key-store'
import { cancelExport, computeTopicMatches, renderZhifouExportPage, revealExport, runZhifouHtmlExport } from './zhifou-export'
import { checkForLuckyUpdate, downloadAndInstallLuckyUpdate } from './lucky-updater'
import type { LuckyUpdateInfo } from '../shared/lucky-evidence'
import { KeyService as KeyServiceWin } from './key-service-win'
import { discoverAccounts } from './services/account-discovery'
import * as chat from './services/chat-service'
import { ImageKeyConfigService } from './services/image-key-config-service'
import { loadSettings, saveSettings, validateDbRoot } from './services/settings-store'
import { WechatDb } from './wechat-db'
import { discoverWindowsDbRoots } from './windows-db-root-discovery'
import type { ExportRequest } from '../shared/export'
import type { SaveImageKeyRequest } from '../shared/image-decryption'

export const APP_DISPLAY_NAME = 'Lucky(知否)'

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
    width: 1120,
    height: 760,
    minWidth: 920,
    minHeight: 620,
    title: APP_DISPLAY_NAME,
    icon: resolveAppIcon(),
    backgroundColor: '#f5f7f6',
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
      title: '选择微信本地数据目录',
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
        return {
          ...result,
          success: false,
          key: undefined,
          error:
            '获取到的密钥与所选微信账号目录不匹配，请确认微信设置中的文件管理路径是否一致'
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

  ipcMain.handle('image:saveConfig', (_, request: SaveImageKeyRequest) =>
    imageKeyConfigService.save(request)
  )

  ipcMain.handle('key:autoGetImageKey', async (event, options?: { save?: boolean; accountRoot?: string }) => {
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
    if (options?.save !== false) {
      imageKeyConfigService.save({
        resourceRoot: activeRoot,
        xorKey: `0x${result.xorKey.toString(16).padStart(2, '0')}`,
        aesKey: result.aesKey
      })
    }
    return { ...result, configured: true }
  })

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
      title: '选择 HTML 导出目录',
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

  ipcMain.handle('lucky:checkUpdate', async () => {
    return checkForLuckyUpdate(app.getVersion())
  })

  ipcMain.handle('lucky:installUpdate', async (event, updateInfo: LuckyUpdateInfo) => {
    return downloadAndInstallLuckyUpdate(
      updateInfo,
      (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('lucky:update-progress', progress)
        }
      },
      () => app.quit()
    )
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
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.lucky.zhifou')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  if (process.argv.includes('--lucky-smoke-test')) {
    void (async () => {
      const smokeRoot = await mkdtemp(join(tmpdir(), 'lucky-zhifou-smoke-'))
      try {
        const reportArg = process.argv.find((arg) => arg.startsWith('--smoke-report='))
        const reportPath = reportArg ? reportArg.slice('--smoke-report='.length) : ''
        const sampleMessages = [
          { localId: 1, createTime: 1733300000, type: 'text', name: '物业管家', content: '【电梯维保通知】今日对12栋电梯进行例行维保。' },
          { localId: 2, createTime: 1733300060, type: 'text', name: '业主甲', content: '昨天电梯还有异响故障，请一并检查。' },
          { localId: 3, createTime: 1733390000, type: 'text', name: '邻居乙', content: '团购新鲜苹果，有需要的接龙。' }
        ] as unknown as import('../shared/types').Message[]
        const match = computeTopicMatches(sampleMessages, '电梯')
        const html = renderZhifouExportPage('冒烟测试群聊', { enabled: true, topics: ['电梯'] })
        const indexPath = join(smokeRoot, 'index.html')
        await writeFile(indexPath, html, 'utf8')
        const summary = {
          brand: APP_DISPLAY_NAME,
          version: app.getVersion(),
          directWechat: true,
          importedMessages: sampleMessages.length,
          elevatorDirectHits: match.textCount,
          exportSuccess: html.includes(APP_DISPLAY_NAME),
          indexExists: existsSync(indexPath)
        }
        if (reportPath) {
          await writeFile(reportPath, JSON.stringify(summary, null, 2), 'utf8')
        }
        console.log('[Lucky Smoke Test]', JSON.stringify(summary))
        app.exit(summary.exportSuccess && summary.indexExists && summary.elevatorDirectHits >= 2 ? 0 : 1)
      } catch (err) {
        console.error('[Lucky Smoke Test] failed:', err)
        app.exit(1)
      } finally {
        await rm(smokeRoot, { recursive: true, force: true }).catch(() => undefined)
      }
    })()
    return
  }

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
