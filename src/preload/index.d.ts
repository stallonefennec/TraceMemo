import type { AccountDiscoveryResult, DatabaseKeyStorageResult } from '../shared/database-key'
import type { ExportJobProgress, ExportRequest, ExportResult } from '../shared/export'
import type { ImageDecryptionStatus, SaveImageKeyRequest } from '../shared/image-decryption'
import type { LuckyUpdateInfo, LuckyUpdateProgress } from '../shared/lucky-evidence'

export interface AppInfo {
  name: string
  tagline: string
  version: string
  platform: string
  arch: string
  readOnly: boolean
  offlineOnly: boolean
}

export interface GroupChatItem {
  userMd5: string
  name: string
  remark?: string
  wechatNickname?: string
  type: 'group'
  lastTimestamp: number
}

export interface ZhifouApi {
  getAppInfo: () => Promise<AppInfo>
  getDefaultRoots: () => Promise<{ savedRoot: string; roots: string[] }>
  selectDbDirectory: () => Promise<{ canceled: boolean; path?: string }>
  discoverAccounts: (inputPath: string) => Promise<AccountDiscoveryResult>
  getSavedDbKey: (accountRoot: string) => Promise<DatabaseKeyStorageResult>
  saveDbKey: (accountRoot: string, key: string) => Promise<DatabaseKeyStorageResult>
  clearSavedDbKey: (accountRoot: string) => Promise<DatabaseKeyStorageResult>
  readClipboardDbKey: () => Promise<{ valid: boolean; key: string }>
  autoGetDbKey: (
    accountRoot: string,
    options?: { save?: boolean }
  ) => Promise<{ success: boolean; key?: string; saved?: boolean; error?: string }>
  onDbKeyStatus: (callback: (payload: { message: string }) => void) => () => void
  getImageKeyConfig: () => Promise<{ xorKey?: string; aesKey?: string; configured?: boolean }>
  getImageDecryptionStatus: () => Promise<ImageDecryptionStatus>
  saveImageKeyConfig: (request: SaveImageKeyRequest) => Promise<{ success: boolean; error?: string }>
  autoGetImageKey: (options?: {
    save?: boolean
    accountRoot?: string
  }) => Promise<{
    success: boolean
    xorKey?: number
    aesKey?: string
    saved?: boolean
    configured?: boolean
    error?: string
  }>
  onImageKeyStatus: (callback: (payload: { message: string }) => void) => () => void
  initDb: (
    key: string,
    accountRoot?: string
  ) => Promise<{
    success: boolean
    code?: string
    error?: string
    groupCount?: number
    accountRoot?: string
  }>
  getGroupChats: (
    filter?: string
  ) => Promise<{ success: boolean; groups: GroupChatItem[]; error?: string }>
  selectExportDirectory: () => Promise<{ canceled: boolean; path?: string }>
  startExport: (request: ExportRequest) => Promise<ExportResult>
  cancelExport: (jobId: string) => Promise<{ success: boolean }>
  revealExport: (path: string) => Promise<{ success: boolean; error?: string }>
  openPath: (path: string) => Promise<{ success: boolean; error?: string }>
  checkUpdate: () => Promise<LuckyUpdateInfo>
  installUpdate: (updateInfo: LuckyUpdateInfo) => Promise<{ success: boolean; error?: string }>
  onUpdateProgress: (callback: (progress: LuckyUpdateProgress) => void) => () => void
  onExportProgress: (callback: (progress: ExportJobProgress) => void) => () => void
}

declare global {
  interface Window {
    api: ZhifouApi
  }
}
