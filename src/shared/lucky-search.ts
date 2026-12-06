import {
  DEFAULT_EVIDENCE_CATEGORIES,
  ELEVATOR_SYNONYMS,
  type HitReason,
  type LuckyCandidateDetail,
  type LuckyContextEntry,
  type LuckyDataset,
  type LuckyMessage,
  type LuckySearchFilter,
  type LuckySearchHit,
  type LuckySearchResult,
  type LuckyWorkspaceState,
  type MediaReviewStatus
} from './lucky-evidence'

const BOILERPLATE_PATTERNS = [
  /【天气预报】/,
  /【文明倡导】/,
  /文明养犬/,
  /文明停车/,
  /温馨提示/,
  /节日快乐/,
  /社区活动/,
  /便民服务/,
  /楼道、电梯前不要堆放垃圾/,
  /严禁电动车停放在楼栋大厅、乘电梯/
]

const ELEVATOR_MAINTENANCE_PATTERN =
  /(?:电梯|客梯|货梯|轿厢).{0,24}(?:维保|保养|检修|年检|特检|维护保养|例行保养)|(?:维保|保养|检修|年检).{0,16}(?:电梯|客梯|货梯|通知|计划|完成)/
const ELEVATOR_FAULT_PATTERN =
  /(?:电梯|客梯|货梯|轿厢).{0,24}(?:故障|坏了|停运|困人|关人|卡顿|异响|滑梯|下坠|抖动|黑屏|灯坏|不开门|关不上|维修|报修|积水|漏水|发臭|停梯)|(?:困在电梯|电梯里.{0,12}(?:坏|停|困|臭|水|灯))/
const ELEVATOR_GENERAL_PATTERN = /(?:电梯|轿厢|梯控|客梯|货梯)/
const ROOFTOP_PATTERN = /(?:天台|楼顶|顶楼|屋面|隔热层|防水层|楼面漏水)/
// Removed broad "物业|管家" so property promotional posters don't flood candidate results
const OTHER_PROPERTY_PATTERN = /(?:过道灯|消防通道|门禁|车库|漏水|报修|维修|停水|停电|大风|消杀)/

export function isBoilerplateNotice(text: string): boolean {
  const normalized = String(text || '')
  return BOILERPLATE_PATTERNS.some((pattern) => pattern.test(normalized))
}

export function classifyMessageEvidence(
  message: Pick<LuckyMessage, 'content' | 'quoteText' | 'media'>,
  overrideOcrText?: string
): string[] {
  const body = `${message.content || ''} ${message.quoteText || ''}`.trim()
  const ocr = (overrideOcrText ?? message.media?.ocrText ?? '').trim()
  const fileName = (message.media?.fileName || '').trim()

  const bodyIsBoilerplate = isBoilerplateNotice(body)
  const ocrIsBoilerplate = isBoilerplateNotice(ocr)
  const effectiveText = [
    bodyIsBoilerplate ? '' : body,
    ocrIsBoilerplate ? '' : ocr,
    fileName
  ]
    .filter(Boolean)
    .join(' ')
    .trim()
  if (!effectiveText) return []

  const categories = new Set<string>()

  if (ELEVATOR_MAINTENANCE_PATTERN.test(effectiveText)) {
    categories.add('电梯维保通知')
    categories.add('电梯候选记录')
  }
  if (ELEVATOR_FAULT_PATTERN.test(effectiveText)) {
    categories.add('电梯故障记录')
    categories.add('电梯候选记录')
  }
  if (ELEVATOR_GENERAL_PATTERN.test(effectiveText)) {
    categories.add('电梯候选记录')
  }
  if (ROOFTOP_PATTERN.test(effectiveText)) {
    categories.add('天台/楼顶候选记录')
  }
  if (categories.size === 0 && !bodyIsBoilerplate && OTHER_PROPERTY_PATTERN.test(effectiveText)) {
    categories.add('其他候选记录')
  }

  return Array.from(categories)
}

export function parseKeywordInput(raw: string): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,，、;|/]+/)
        .map((token) => token.trim().toLowerCase())
        .filter((token) => token.length > 0)
    )
  )
}

export function expandKeywords(
  rawQuery: string,
  enableSynonyms = false,
  customKeywords: string[] = []
): string[] {
  const base = parseKeywordInput(rawQuery)
  const extra = customKeywords.flatMap((item) => parseKeywordInput(item))
  const combined = new Set<string>([...base, ...extra])

  if (enableSynonyms) {
    const hasElevatorIntent =
      base.some((term) => term.includes('电梯') || term.includes('维保') || term.includes('轿厢')) ||
      extra.some((term) => term.includes('电梯'))
    if (hasElevatorIntent) {
      for (const synonym of ELEVATOR_SYNONYMS) {
        combined.add(synonym.toLowerCase())
      }
    }
  }

  return Array.from(combined)
}

export function getEffectiveCategories(
  message: LuckyMessage,
  state: LuckyWorkspaceState
): string[] {
  const custom = state.customMessageCategories[message.id]
  if (Array.isArray(custom)) {
    return Array.from(new Set(custom.filter(Boolean)))
  }
  return message.autoCategories
}

export function getMediaStatus(
  mediaId: string | undefined,
  state: LuckyWorkspaceState
): MediaReviewStatus {
  if (!mediaId) return 'visible'
  return state.mediaStatus[mediaId] || 'visible'
}

export function isEffectiveLikelyPoster(
  message: LuckyMessage,
  state: LuckyWorkspaceState
): boolean {
  if (!message.media?.isLikelyPoster) return false
  return !(state.unfilteredPosterMediaIds || []).includes(message.media.mediaId)
}

function matchTermsInText(text: string, terms: string[]): string[] {
  if (!text || terms.length === 0) return []
  const lowered = text.toLowerCase()
  return terms.filter((term) => lowered.includes(term))
}

function hitsExcludeTerms(message: LuckyMessage, excludeTerms: string[]): boolean {
  if (excludeTerms.length === 0) return false
  const combined = `${message.content || ''} ${message.quoteText || ''} ${message.media?.ocrText || ''}`.toLowerCase()
  if (!combined.trim()) return false
  return excludeTerms.some((term) => combined.includes(term))
}

function dateFromTimestamp(createTime: number, datetime: string): string {
  if (datetime && /^\d{4}-\d{2}-\d{2}/.test(datetime)) {
    return datetime.slice(0, 10)
  }
  if (!createTime) return ''
  const date = new Date(createTime * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function matchesMediaKind(message: LuckyMessage, mediaKind: LuckySearchFilter['mediaKind']): boolean {
  if (!mediaKind || mediaKind === 'all') return true
  if (mediaKind === 'text') return !message.media && (message.type === 'text' || message.type === 'quote' || Boolean(message.content))
  return message.media?.kind === mediaKind || message.type === mediaKind
}

export function searchLuckyDataset(
  dataset: LuckyDataset,
  state: LuckyWorkspaceState,
  filter: LuckySearchFilter
): LuckySearchResult {
  const effectiveTerms = expandKeywords(
    filter.query || '',
    Boolean(filter.enableSynonyms),
    filter.customKeywords || []
  )
  const excludeTerms = (filter.excludeKeywords || []).flatMap((item) => parseKeywordInput(item))
  const hasTerms = effectiveTerms.length > 0
  const includeContext = filter.includeContext !== false
  const sameSenderContextOnly = Boolean(filter.sameSenderContextOnly)
  const hidePosterImages = filter.hidePosterImages !== false
  const contextWindowMessages = Math.max(0, Math.min(20, filter.contextWindowMessages ?? 4))
  const defaultMinutes = sameSenderContextOnly ? 2 : 15
  const contextWindowSeconds = Math.max(60, (filter.contextWindowMinutes ?? defaultMinutes) * 60)

  const categoryCounts: Record<string, number> = {}
  for (const cat of [...DEFAULT_EVIDENCE_CATEGORIES, ...state.customCategories]) {
    categoryCounts[cat] = 0
  }

  for (const message of dataset.messages) {
    const cats = getEffectiveCategories(message, state)
    for (const cat of cats) {
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1
    }
  }

  const directHitsByIndex = new Map<
    number,
    { reasons: Set<HitReason>; matchedTerms: Set<string> }
  >()
  const filteredPosterIds = new Set<string>()

  for (let i = 0; i < dataset.messages.length; i += 1) {
    const message = dataset.messages[i]
    if (filter.conversationId && filter.conversationId !== 'all' && message.conversationId !== filter.conversationId) {
      continue
    }
    if (filter.sender && filter.sender !== 'all' && message.sender !== filter.sender) {
      continue
    }

    const msgDate = dateFromTimestamp(message.createTime, message.datetime)
    if (filter.startDate && msgDate && msgDate < filter.startDate) continue
    if (filter.endDate && msgDate && msgDate > filter.endDate) continue

    const cats = getEffectiveCategories(message, state)
    if (filter.category && filter.category !== 'all' && !cats.includes(filter.category)) {
      continue
    }

    const relevance = state.relevanceMarks[message.id] || 'unreviewed'
    if (filter.relevance && filter.relevance !== 'all' && relevance !== filter.relevance) {
      continue
    }

    const mediaStatus = message.media ? getMediaStatus(message.media.mediaId, state) : undefined
    if (mediaStatus === 'hidden' && !filter.includeHidden) continue
    if (mediaStatus === 'trashed' && !filter.includeTrashed) continue
    if (
      !filter.includeHidden &&
      message.media?.kind === 'image' &&
      (state.blockedSenders || []).includes(message.sender)
    ) {
      continue
    }

    if (hitsExcludeTerms(message, excludeTerms)) {
      if (message.media) filteredPosterIds.add(message.media.mediaId)
      continue
    }

    if (!matchesMediaKind(message, filter.mediaKind)) continue

    if (!hasTerms) {
      if (hidePosterImages && message.media && isEffectiveLikelyPoster(message, state)) {
        filteredPosterIds.add(message.media.mediaId)
        continue
      }
      directHitsByIndex.set(i, {
        reasons: new Set<HitReason>(message.media ? ['同一消息附件'] : ['正文命中']),
        matchedTerms: new Set<string>()
      })
      continue
    }

    const bodyText = isBoilerplateNotice(message.content)
      ? ''
      : `${message.content || ''} ${message.quoteText || ''}`.trim()
    const bodyMatches = matchTermsInText(bodyText, effectiveTerms)
    const ocrMatches = isBoilerplateNotice(message.media?.ocrText || '')
      ? []
      : matchTermsInText(message.media?.ocrText || '', effectiveTerms)
    const fileMatches = matchTermsInText(
      `${message.media?.fileName || ''} ${message.media?.relativePath || ''}`,
      effectiveTerms
    )

    if (bodyMatches.length > 0 || ocrMatches.length > 0 || fileMatches.length > 0) {
      const reasons = new Set<HitReason>()
      const matched = new Set<string>()
      if (bodyMatches.length > 0) {
        reasons.add('正文命中')
        bodyMatches.forEach((t) => matched.add(t))
      }
      if (ocrMatches.length > 0) {
        reasons.add('OCR 命中')
        ocrMatches.forEach((t) => matched.add(t))
      }
      if (fileMatches.length > 0) {
        reasons.add('文件名命中')
        fileMatches.forEach((t) => matched.add(t))
      }
      if (message.media && (bodyMatches.length > 0 || ocrMatches.length > 0 || fileMatches.length > 0)) {
        reasons.add('同一消息附件')
      }
      directHitsByIndex.set(i, { reasons, matchedTerms: matched })
    }
  }

  const contextByIndex = new Map<number, { anchorMessageId: string }>()
  const shouldExpandContext =
    includeContext && (hasTerms || (filter.category && filter.category !== 'all'))

  if (shouldExpandContext && contextWindowMessages > 0) {
    for (const directIndex of directHitsByIndex.keys()) {
      const anchor = dataset.messages[directIndex]
      const start = Math.max(0, directIndex - contextWindowMessages)
      const end = Math.min(dataset.messages.length - 1, directIndex + contextWindowMessages)
      for (let j = start; j <= end; j += 1) {
        if (directHitsByIndex.has(j) || contextByIndex.has(j)) continue
        const candidate = dataset.messages[j]
        if (candidate.conversationId !== anchor.conversationId) continue
        // Layer 1: Same-sender strong association prevents property promo posters from being pulled into owner complaints
        if (sameSenderContextOnly && candidate.sender !== anchor.sender) continue
        if (
          anchor.createTime > 0 &&
          candidate.createTime > 0 &&
          Math.abs(candidate.createTime - anchor.createTime) > contextWindowSeconds
        ) {
          continue
        }
        const mediaStatus = candidate.media
          ? getMediaStatus(candidate.media.mediaId, state)
          : undefined
        if (mediaStatus === 'hidden' && !filter.includeHidden) continue
        if (mediaStatus === 'trashed' && !filter.includeTrashed) continue
        if (
          !filter.includeHidden &&
          candidate.media?.kind === 'image' &&
          (state.blockedSenders || []).includes(candidate.sender)
        ) {
          continue
        }
        if (hitsExcludeTerms(candidate, excludeTerms)) {
          if (candidate.media) filteredPosterIds.add(candidate.media.mediaId)
          continue
        }
        if (hidePosterImages && candidate.media && isEffectiveLikelyPoster(candidate, state)) {
          filteredPosterIds.add(candidate.media.mediaId)
          continue
        }
        if (isBoilerplateNotice(candidate.content) || isBoilerplateNotice(candidate.media?.ocrText || '')) {
          if (candidate.media) filteredPosterIds.add(candidate.media.mediaId)
          continue
        }

        contextByIndex.set(j, { anchorMessageId: anchor.id })
      }
    }
  }

  const hits: LuckySearchHit[] = []
  let directHitCount = 0
  let contextHitCount = 0
  let imageHitCount = 0

  for (let i = 0; i < dataset.messages.length; i += 1) {
    const direct = directHitsByIndex.get(i)
    const ctx = contextByIndex.get(i)
    if (!direct && !ctx) continue

    const message = dataset.messages[i]
    const categories = getEffectiveCategories(message, state)
    const relevance = state.relevanceMarks[message.id] || 'unreviewed'
    const mediaStatus = message.media ? getMediaStatus(message.media.mediaId, state) : undefined

    if (direct) {
      directHitCount += 1
      if (message.media?.kind === 'image') imageHitCount += 1
      hits.push({
        message,
        reasons: Array.from(direct.reasons),
        matchedTerms: Array.from(direct.matchedTerms),
        isDirectHit: true,
        isContextOnly: false,
        categories,
        relevance,
        mediaStatus
      })
    } else if (ctx) {
      contextHitCount += 1
      if (message.media?.kind === 'image') imageHitCount += 1
      hits.push({
        message,
        reasons: ['上下文关联'],
        matchedTerms: [],
        isDirectHit: false,
        isContextOnly: true,
        anchorMessageId: ctx.anchorMessageId,
        categories,
        relevance,
        mediaStatus
      })
    }
  }

  return {
    query: filter.query || '',
    effectiveTerms,
    totalMessages: dataset.messages.length,
    directHitCount,
    contextHitCount,
    imageHitCount,
    filteredPosterCount: filteredPosterIds.size,
    hits,
    categoryCounts
  }
}

export function getCandidateDetail(
  dataset: LuckyDataset,
  state: LuckyWorkspaceState,
  messageId: string,
  activeQuery = '',
  enableSynonyms = false,
  contextRadius = 6
): LuckyCandidateDetail | null {
  const index = dataset.messages.findIndex((msg) => msg.id === messageId)
  if (index < 0) return null

  const target = dataset.messages[index]
  const effectiveTerms = expandKeywords(activeQuery, enableSynonyms)
  const targetReasons: HitReason[] = []

  if (effectiveTerms.length > 0) {
    if (matchTermsInText(`${target.content} ${target.quoteText || ''}`, effectiveTerms).length > 0) {
      targetReasons.push('正文命中')
    }
    if (matchTermsInText(target.media?.ocrText || '', effectiveTerms).length > 0) {
      targetReasons.push('OCR 命中')
    }
    if (matchTermsInText(target.media?.fileName || '', effectiveTerms).length > 0) {
      targetReasons.push('文件名命中')
    }
  }
  if (target.media) {
    targetReasons.push('同一消息附件')
  }
  if (targetReasons.length === 0) {
    targetReasons.push('正文命中')
  }

  const start = Math.max(0, index - contextRadius)
  const end = Math.min(dataset.messages.length - 1, index + contextRadius)
  const contextMessages: LuckyContextEntry[] = []
  const relatedMedia: LuckyCandidateDetail['relatedMedia'] = []

  for (let i = start; i <= end; i += 1) {
    const msg = dataset.messages[i]
    if (msg.conversationId !== target.conversationId) continue
    const relation: LuckyContextEntry['relation'] =
      i === index ? 'target' : i < index ? 'before' : 'after'
    const reasons: HitReason[] = i === index ? targetReasons : ['上下文关联']
    const status = msg.media ? getMediaStatus(msg.media.mediaId, state) : undefined

    contextMessages.push({
      message: msg,
      relation,
      reasons,
      categories: getEffectiveCategories(msg, state),
      relevance: state.relevanceMarks[msg.id] || 'unreviewed',
      mediaStatus: status
    })

    if (msg.media) {
      relatedMedia.push({
        media: msg.media,
        messageId: msg.id,
        archiveIndex: msg.archiveIndex,
        sender: msg.sender,
        datetime: msg.datetime,
        relation: i === index ? '同一消息附件' : '上下文关联',
        status: status || 'visible'
      })
    }
  }

  return {
    target,
    targetReasons,
    categories: getEffectiveCategories(target, state),
    relevance: state.relevanceMarks[target.id] || 'unreviewed',
    contextMessages,
    relatedMedia
  }
}
