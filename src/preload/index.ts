import { contextBridge, ipcRenderer } from 'electron'
import type { ExportJobProgress, ExportRequest, ExportResult } from '../shared/export'
import type { SaveImageKeyRequest } from '../shared/image-decryption'

const api = {
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  getDefaultRoots: () => ipcRenderer.invoke('db:getDefaultRoots'),
  selectDbDirectory: () => ipcRenderer.invoke('db:selectDirectory'),
  discoverAccounts: (inputPath: string) => ipcRenderer.invoke('accounts:discover', inputPath),
  getSavedDbKey: (accountRoot: string) => ipcRenderer.invoke('key:getSavedDbKey', accountRoot),
  saveDbKey: (accountRoot: string, key: string) =>
    ipcRenderer.invoke('key:saveDbKey', accountRoot, key),
  clearSavedDbKey: (accountRoot: string) => ipcRenderer.invoke('key:clearSavedDbKey', accountRoot),
  readClipboardDbKey: () => ipcRenderer.invoke('key:readClipboardDbKey'),
  autoGetDbKey: (accountRoot: string, options?: { save?: boolean }) =>
    ipcRenderer.invoke('key:autoGetDbKey', accountRoot, options),
  onDbKeyStatus: (callback: (payload: { message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { message: string }): void => {
      callback(payload)
    }
    ipcRenderer.on('key:dbKeyStatus', listener)
    return () => ipcRenderer.removeListener('key:dbKeyStatus', listener)
  },
  getImageKeyConfig: () => ipcRenderer.invoke('image:getConfig'),
  saveImageKeyConfig: (request: SaveImageKeyRequest) =>
    ipcRenderer.invoke('image:saveConfig', request),
  autoGetImageKey: (options?: { save?: boolean; accountRoot?: string }) =>
    ipcRenderer.invoke('key:autoGetImageKey', options),
  onImageKeyStatus: (callback: (payload: { message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { message: string }): void => {
      callback(payload)
    }
    ipcRenderer.on('key:imageKeyStatus', listener)
    return () => ipcRenderer.removeListener('key:imageKeyStatus', listener)
  },
  initDb: (key: string, accountRoot?: string) => ipcRenderer.invoke('db:init', key, accountRoot),
  getGroupChats: (filter?: string) => ipcRenderer.invoke('db:getGroupChats', filter),
  selectExportDirectory: () => ipcRenderer.invoke('export:selectDirectory'),
  startExport: (request: ExportRequest): Promise<ExportResult> =>
    ipcRenderer.invoke('export:start', request),
  cancelExport: (jobId: string) => ipcRenderer.invoke('export:cancel', jobId),
  revealExport: (path: string) => ipcRenderer.invoke('export:reveal', path),
  onExportProgress: (callback: (progress: ExportJobProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ExportJobProgress): void => {
      callback(progress)
    }
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  }
}

export type ZhifouApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[Preload] Failed to expose api:', error)
  }
} else {
  // @ts-expect-error fallback when contextIsolation is disabled
  window.api = api
}
