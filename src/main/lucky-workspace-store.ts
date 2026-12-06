import { app } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  createEmptyWorkspaceState,
  type LuckyWorkspaceState,
  type MediaReviewStatus,
  type RelevanceMark
} from '../shared/lucky-evidence'

export class LuckyWorkspaceStore {
  private states = new Map<string, LuckyWorkspaceState>()
  private loaded = false
  private customFilePath?: string

  constructor(filePath?: string) {
    this.customFilePath = filePath
  }

  private getFilePath(): string {
    if (this.customFilePath) return this.customFilePath
    return join(app.getPath('userData'), 'lucky-workspace-state.json')
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    this.loaded = true
    const filePath = this.getFilePath()
    if (!existsSync(filePath)) return
    try {
      const parsed = JSON.parse(await readFile(filePath, 'utf8')) as Record<
        string,
        LuckyWorkspaceState
      >
      for (const [id, state] of Object.entries(parsed || {})) {
        if (state && typeof state === 'object') {
          this.states.set(id, {
            ...createEmptyWorkspaceState(id),
            ...state,
            blockedSenders: Array.isArray(state.blockedSenders) ? state.blockedSenders : [],
            unfilteredPosterMediaIds: Array.isArray(state.unfilteredPosterMediaIds)
              ? state.unfilteredPosterMediaIds
              : [],
            datasetId: id
          })
        }
      }
    } catch {
      // Ignore corrupt workspace state file
    }
  }

  private async persist(): Promise<void> {
    const filePath = this.getFilePath()
    await mkdir(dirname(filePath), { recursive: true })
    const obj: Record<string, LuckyWorkspaceState> = {}
    for (const [id, state] of this.states.entries()) {
      obj[id] = state
    }
    await writeFile(filePath, JSON.stringify(obj, null, 2), 'utf8')
  }

  async getState(datasetId: string): Promise<LuckyWorkspaceState> {
    await this.ensureLoaded()
    let state = this.states.get(datasetId)
    if (!state) {
      state = createEmptyWorkspaceState(datasetId)
      this.states.set(datasetId, state)
    }
    return state
  }

  async updateMediaStatus(
    datasetId: string,
    mediaIds: string[],
    status: MediaReviewStatus
  ): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    const now = new Date().toISOString()
    for (const mediaId of mediaIds) {
      if (!mediaId) continue
      if (status === 'visible') {
        delete state.mediaStatus[mediaId]
        delete state.mediaTrashedAt[mediaId]
      } else {
        state.mediaStatus[mediaId] = status
        if (status === 'trashed') {
          state.mediaTrashedAt[mediaId] = state.mediaTrashedAt[mediaId] || now
        } else {
          delete state.mediaTrashedAt[mediaId]
        }
      }
    }
    state.updatedAt = now
    await this.persist()
    return state
  }

  async restoreAllByStatus(
    datasetId: string,
    targetStatus: 'hidden' | 'trashed'
  ): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    for (const [mediaId, status] of Object.entries(state.mediaStatus)) {
      if (status === targetStatus) {
        delete state.mediaStatus[mediaId]
        delete state.mediaTrashedAt[mediaId]
      }
    }
    state.updatedAt = new Date().toISOString()
    await this.persist()
    return state
  }

  async toggleBlockedSender(datasetId: string, sender: string): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    const trimmed = sender.trim()
    if (!trimmed) return state
    const current = state.blockedSenders || []
    if (current.includes(trimmed)) {
      state.blockedSenders = current.filter((s) => s !== trimmed)
    } else {
      state.blockedSenders = [...current, trimmed]
    }
    state.updatedAt = new Date().toISOString()
    await this.persist()
    return state
  }

  async restorePosterMedia(datasetId: string, mediaIds: string[]): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    const set = new Set(state.unfilteredPosterMediaIds || [])
    for (const id of mediaIds) {
      if (id) set.add(id)
    }
    state.unfilteredPosterMediaIds = Array.from(set)
    state.updatedAt = new Date().toISOString()
    await this.persist()
    return state
  }

  async markRelevance(
    datasetId: string,
    messageIds: string[],
    mark: RelevanceMark
  ): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    for (const id of messageIds) {
      if (!id) continue
      if (mark === 'unreviewed') {
        delete state.relevanceMarks[id]
      } else {
        state.relevanceMarks[id] = mark
      }
    }
    state.updatedAt = new Date().toISOString()
    await this.persist()
    return state
  }

  async setMessageCategories(
    datasetId: string,
    messageIds: string[],
    categories: string[]
  ): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    const clean = Array.from(new Set(categories.map((c) => c.trim()).filter(Boolean)))
    for (const id of messageIds) {
      if (!id) continue
      state.customMessageCategories[id] = clean
    }
    state.updatedAt = new Date().toISOString()
    await this.persist()
    return state
  }

  async addCustomCategory(datasetId: string, name: string): Promise<LuckyWorkspaceState> {
    const state = await this.getState(datasetId)
    const trimmed = name.trim()
    if (trimmed && !state.customCategories.includes(trimmed)) {
      state.customCategories.push(trimmed)
      state.updatedAt = new Date().toISOString()
      await this.persist()
    }
    return state
  }
}

export const luckyWorkspaceStore = new LuckyWorkspaceStore()
