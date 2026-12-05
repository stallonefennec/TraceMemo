import type { Message } from './types'

export const APP_BRAND_NAME = 'Lucky(知否)'
export const APP_SHORT_NAME = 'Lucky-Zhifou'
export const APP_TAGLINE = '极简纯离线 Windows 微信证据整理与静态网页导出工具'
export const GITHUB_REPO_OWNER = 'stallonefennec'
export const GITHUB_REPO_NAME = 'TraceMemo'

export const DEFAULT_EVIDENCE_CATEGORIES = [
  '电梯维保通知',
  '电梯故障记录',
  '电梯候选记录',
  '天台/楼顶候选记录',
  '其他候选记录'
] as const

export const DEFAULT_TOPIC_KEYWORDS = [
  '电梯',
  '维保',
  '漏水',
  '天台',
  '停运',
  '故障',
  '维修'
] as const

export const DEFAULT_EXCLUDE_KEYWORDS = [
  '文明养犬',
  '文明停车',
  '温馨提示',
  '节日快乐',
  '社区活动',
  '便民服务',
  '缴费通知',
  '广告'
] as const

export const ELEVATOR_SYNONYMS = [
  '电梯',
  '维保',
  '保养',
  '困人',
  '关人',
  '故障',
  '停运',
  '异响',
  '滑梯',
  '下坠',
  '轿厢',
  '年检',
  '检修',
  '维修',
  '漏水',
  '天台'
] as const

export type HitReason =
  | '正文命中'
  | 'OCR 命中'
  | '文件名命中'
  | '同一消息附件'
  | '上下文关联'

export type MediaKind = 'image' | 'video' | 'voice' | 'file' | 'other'
export type MediaReviewStatus = 'visible' | 'hidden' | 'trashed'
export type RelevanceMark = 'unreviewed' | 'relevant' | 'irrelevant'
export type OcrStatus = 'pending' | 'done' | 'empty' | 'error' | 'unsupported'

export interface LuckyMediaItem {
  mediaId: string
  messageId: string
  archiveIndex: number
  kind: MediaKind
  fileName: string
  relativePath: string
  absolutePath: string
  exists: boolean
  sizeBytes: number
  sha256: string
  duplicateOfMediaId?: string
  dHash?: string
  solidColorRatio?: number
  suspectedPoster?: boolean
  suspectedPosterReasons?: string[]
  ocrText: string
  ocrStatus: OcrStatus
  ocrEngine?: string
  ocrLanguage?: string | null
  ocrError?: string
}

export interface LuckyConversation {
  id: string
  name: string
  type: 'group' | 'user'
  messageCount: number
  avatarUrl?: string
}

export interface LuckyMessage {
  id: string
  archiveIndex: number
  conversationId: string
  conversationName: string
  sender: string
  senderId: string
  isSender: boolean
  createTime: number
  datetime: string
  type: string
  content: string
  quoteText?: string
  media?: LuckyMediaItem
  autoCategories: string[]
  rawMessage: Message
}

export interface LuckyDatasetSummary {
  datasetId: string
  name: string
  sourcePath: string
  sourceFormat: 'tracememo-html-dir' | 'tracememo-json' | 'generic-json'
  importedAt: string
  messageCount: number
  conversationCount: number
  imageCount: number
  existingImageCount: number
  duplicateImageCount: number
  suspectedPosterCount: number
  ocrCompletedCount: number
  dateRange: { start: string; end: string }
  conversations: LuckyConversation[]
  senders: string[]
}

export interface LuckyDataset extends LuckyDatasetSummary {
  messages: LuckyMessage[]
}

export interface LuckyWorkspaceState {
  datasetId: string
  mediaStatus: Record<string, MediaReviewStatus>
  mediaTrashedAt: Record<string, string>
  relevanceMarks: Record<string, RelevanceMark>
  customMessageCategories: Record<string, string[]>
  customCategories: string[]
  blockedSenders: string[]
  unfilteredPosterMediaIds: string[]
  updatedAt: string
}

export interface LuckySearchFilter {
  query: string
  enableSynonyms?: boolean
  customKeywords?: string[]
  excludeKeywords?: string[]
  conversationId?: string
  sender?: string
  category?: string
  mediaKind?: 'all' | 'text' | 'image' | 'video' | 'voice' | 'file'
  relevance?: 'all' | RelevanceMark
  startDate?: string
  endDate?: string
  includeContext?: boolean
  allowCrossSenderContext?: boolean
  contextWindowMessages?: number
  contextWindowMinutes?: number
  includeHidden?: boolean
  includeTrashed?: boolean
  includeSuspectedPosters?: boolean
}

export interface LuckySearchHit {
  message: LuckyMessage
  reasons: HitReason[]
  matchedTerms: string[]
  isDirectHit: boolean
  isContextOnly: boolean
  anchorMessageId?: string
  categories: string[]
  relevance: RelevanceMark
  mediaStatus?: MediaReviewStatus
}

export interface LuckySearchResult {
  query: string
  effectiveTerms: string[]
  totalMessages: number
  directHitCount: number
  contextHitCount: number
  imageHitCount: number
  hits: LuckySearchHit[]
  categoryCounts: Record<string, number>
}

export interface LuckyContextEntry {
  message: LuckyMessage
  relation: 'target' | 'before' | 'after'
  reasons: HitReason[]
  categories: string[]
  relevance: RelevanceMark
  mediaStatus?: MediaReviewStatus
}

export interface LuckyCandidateDetail {
  target: LuckyMessage
  targetReasons: HitReason[]
  categories: string[]
  relevance: RelevanceMark
  contextMessages: LuckyContextEntry[]
  relatedMedia: Array<{
    media: LuckyMediaItem
    messageId: string
    archiveIndex: number
    sender: string
    datetime: string
    relation: '同一消息附件' | '上下文关联'
    status: MediaReviewStatus
  }>
}

export interface LuckyOcrProgress {
  running: boolean
  processed: number
  total: number
  succeeded: number
  empty: number
  failed: number
  cached: number
  currentFile?: string
}

export interface LuckyOcrCapability {
  available: boolean
  engine: string
  platform: string
  arch: string
  language: string | null
  chineseReady: boolean
  message: string
}

export interface LuckyUpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'error'
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  releaseUrl?: string
  downloadUrl?: string
  sha256Url?: string
  assetName?: string
  installMode: 'setup' | 'portable'
  error?: string
}

export interface LuckyUpdateProgress {
  phase: 'downloading' | 'verifying' | 'installing' | 'error'
  percent: number
  message: string
}

export interface LuckyHtmlExportOptions {
  outputRoot?: string
  folderName?: string
  title?: string
  activeQuery?: string
  enableSynonyms?: boolean
  excludeKeywords?: string[]
  allowCrossSenderContext?: boolean
  excludeHidden?: boolean
  excludeTrashed?: boolean
}

export interface LuckyHtmlExportResult {
  success: boolean
  outputDir?: string
  indexPath?: string
  messageCount?: number
  exportedMediaCount?: number
  candidateCount?: number
  suspectedPosterCount?: number
  error?: string
}

export function createEmptyWorkspaceState(datasetId: string): LuckyWorkspaceState {
  return {
    datasetId,
    mediaStatus: {},
    mediaTrashedAt: {},
    relevanceMarks: {},
    customMessageCategories: {},
    customCategories: [],
    blockedSenders: [],
    unfilteredPosterMediaIds: [],
    updatedAt: new Date().toISOString()
  }
}
