import { contextBridge, ipcRenderer } from 'electron'
import type {
  LuckyHtmlExportOptions,
  LuckyOcrProgress,
  LuckySearchFilter,
  LuckyUpdateInfo,
  LuckyUpdateProgress,
  MediaReviewStatus,
  RelevanceMark
} from '../shared/lucky-evidence'

const api = {
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  selectImportDirectory: () => ipcRenderer.invoke('lucky:selectImportDirectory'),
  selectImportJson: () => ipcRenderer.invoke('lucky:selectImportJson'),
  importPath: (inputPath: string) => ipcRenderer.invoke('lucky:importPath', inputPath),
  getDataset: () => ipcRenderer.invoke('lucky:getDataset'),
  getOcrCapability: (force?: boolean) => ipcRenderer.invoke('lucky:getOcrCapability', force),
  runOcr: () => ipcRenderer.invoke('lucky:runOcr'),
  cancelOcr: () => ipcRenderer.invoke('lucky:cancelOcr'),
  onOcrProgress: (callback: (progress: LuckyOcrProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: LuckyOcrProgress): void => {
      callback(progress)
    }
    ipcRenderer.on('lucky:ocr-progress', listener)
    return () => ipcRenderer.removeListener('lucky:ocr-progress', listener)
  },
  search: (filter: LuckySearchFilter) => ipcRenderer.invoke('lucky:search', filter),
  getCandidateDetail: (payload: {
    messageId: string
    activeQuery?: string
    enableSynonyms?: boolean
  }) => ipcRenderer.invoke('lucky:getCandidateDetail', payload),
  getAllMedia: () => ipcRenderer.invoke('lucky:getAllMedia'),
  updateMediaStatus: (payload: { mediaIds: string[]; status: MediaReviewStatus }) =>
    ipcRenderer.invoke('lucky:updateMediaStatus', payload),
  restoreAllMedia: (payload: { targetStatus: 'hidden' | 'trashed' }) =>
    ipcRenderer.invoke('lucky:restoreAllMedia', payload),
  markRelevance: (payload: { messageIds: string[]; mark: RelevanceMark }) =>
    ipcRenderer.invoke('lucky:markRelevance', payload),
  setCategories: (payload: { messageIds: string[]; categories: string[] }) =>
    ipcRenderer.invoke('lucky:setCategories', payload),
  addCustomCategory: (name: string) => ipcRenderer.invoke('lucky:addCustomCategory', name),
  readImageDataUrl: (filePath: string) => ipcRenderer.invoke('lucky:readImageDataUrl', filePath),
  revealFile: (targetPath: string) => ipcRenderer.invoke('lucky:revealFile', targetPath),
  openPath: (targetPath: string) => ipcRenderer.invoke('lucky:openPath', targetPath),
  selectExportDirectory: () => ipcRenderer.invoke('lucky:selectExportDirectory'),
  exportHtml: (options?: LuckyHtmlExportOptions) => ipcRenderer.invoke('lucky:exportHtml', options),
  checkUpdate: (): Promise<LuckyUpdateInfo> => ipcRenderer.invoke('lucky:checkUpdate'),
  installUpdate: (updateInfo: LuckyUpdateInfo) => ipcRenderer.invoke('lucky:installUpdate', updateInfo),
  onUpdateProgress: (callback: (progress: LuckyUpdateProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: LuckyUpdateProgress): void => {
      callback(progress)
    }
    ipcRenderer.on('lucky:update-progress', listener)
    return () => ipcRenderer.removeListener('lucky:update-progress', listener)
  }
}

export type LuckyApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[Preload] Failed to expose Lucky API:', error)
  }
} else {
  ;(window as unknown as { api: LuckyApi }).api = api
}
