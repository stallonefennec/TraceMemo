import { describe, expect, it } from 'vitest'
import {
  APP_BRAND_NAME,
  DEFAULT_EXCLUDE_KEYWORDS,
  createEmptyWorkspaceState,
  type LuckyDataset
} from '../../src/shared/lucky-evidence'
import { searchLuckyDataset } from '../../src/shared/lucky-search'
import {
  compareSemver,
  evaluateReleasesForUpdate,
  parseExpectedSha256,
  parseSemver,
  type GitHubReleaseRecord
} from '../../src/main/lucky-updater'
import {
  analyzeRgbaBitmapForPoster,
  hammingDistanceHex64
} from '../../src/main/lucky-image-noise'

describe('Lucky(知否) 品牌、自动更新检测与无关图片清洗测试', () => {
  it('uses Lucky(知否) brand name and includes property poster exclude defaults', () => {
    expect(APP_BRAND_NAME).toBe('Lucky(知否)')
    expect(DEFAULT_EXCLUDE_KEYWORDS).toContain('文明养犬')
    expect(DEFAULT_EXCLUDE_KEYWORDS).toContain('文明停车')
    expect(DEFAULT_EXCLUDE_KEYWORDS).toContain('温馨提示')
  })

  it('detects newer GitHub release for setup/portable and hides button when already latest', () => {
    expect(parseSemver('lucky-v2.8.2-abc1234-r10')).toEqual([2, 8, 2])
    expect(compareSemver('2.8.2', '2.8.1')).toBe(1)
    expect(compareSemver('2.8.1', '2.8.1')).toBe(0)
    expect(compareSemver('2.8.0', '2.8.1')).toBe(-1)

    const releases: GitHubReleaseRecord[] = [
      {
        tag_name: 'lucky-v2.8.2-abc1234-r10',
        name: 'Lucky(知否) v2.8.2',
        html_url: 'https://github.com/stallonefennec/TraceMemo/releases/tag/lucky-v2.8.2-abc1234-r10',
        assets: [
          {
            name: 'Lucky-Zhifou-2.8.2-win-x64-setup.exe',
            size: 120000000,
            browser_download_url: 'https://example.com/Lucky-Zhifou-2.8.2-win-x64-setup.exe'
          },
          {
            name: 'Lucky-Zhifou-2.8.2-win-x64-portable.exe',
            size: 119000000,
            browser_download_url: 'https://example.com/Lucky-Zhifou-2.8.2-win-x64-portable.exe'
          },
          {
            name: 'SHA256SUMS.txt',
            size: 210,
            browser_download_url: 'https://example.com/SHA256SUMS.txt'
          }
        ]
      }
    ]

    // Newer version available -> setup mode
    const setupUpdate = evaluateReleasesForUpdate(releases, '2.8.1', false)
    expect(setupUpdate.hasUpdate).toBe(true)
    expect(setupUpdate.latestVersion).toBe('2.8.2')
    expect(setupUpdate.assetName).toBe('Lucky-Zhifou-2.8.2-win-x64-setup.exe')
    expect(setupUpdate.sha256Url).toBe('https://example.com/SHA256SUMS.txt')

    // Newer version available -> portable mode
    const portableUpdate = evaluateReleasesForUpdate(releases, '2.8.1', true)
    expect(portableUpdate.hasUpdate).toBe(true)
    expect(portableUpdate.assetName).toBe('Lucky-Zhifou-2.8.2-win-x64-portable.exe')

    // Already on latest version -> hasUpdate MUST be false so button does not appear
    const upToDate = evaluateReleasesForUpdate(releases, '2.8.2', false)
    expect(upToDate.hasUpdate).toBe(false)

    // SHA256SUMS parsing
    const sums =
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  Lucky-Zhifou-2.8.2-win-x64-setup.exe\n' +
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  Lucky-Zhifou-2.8.2-win-x64-portable.exe\n'
    expect(parseExpectedSha256(sums, 'Lucky-Zhifou-2.8.2-win-x64-setup.exe')).toBe(
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    )
  })

  it('distinguishes flat solid-color promotional posters from rich real-world photos', () => {
    const width = 32
    const height = 32
    const posterBuf = Buffer.alloc(width * height * 4)
    for (let i = 0; i < width * height; i += 1) {
      // 85% beige background (similar to property posters), 15% red text
      const isText = i % 7 === 0
      posterBuf[i * 4] = isText ? 215 : 248
      posterBuf[i * 4 + 1] = isText ? 82 : 226
      posterBuf[i * 4 + 2] = isText ? 76 : 216
      posterBuf[i * 4 + 3] = 255
    }
    const posterMetrics = analyzeRgbaBitmapForPoster({ width, height, data: posterBuf })
    expect(posterMetrics.solidBgRatio).toBeGreaterThanOrEqual(0.45)
    expect(posterMetrics.dHash).toHaveLength(16)

    const photoBuf = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4
        photoBuf[idx] = (x * 17 + y * 9) % 256
        photoBuf[idx + 1] = (x * 5 + y * 23) % 256
        photoBuf[idx + 2] = (x * 13 + y * 11 + 40) % 256
        photoBuf[idx + 3] = 255
      }
    }
    const photoMetrics = analyzeRgbaBitmapForPoster({ width, height, data: photoBuf })
    expect(photoMetrics.solidBgRatio).toBeLessThan(0.25)
    expect(hammingDistanceHex64(posterMetrics.dHash, posterMetrics.dHash)).toBe(0)
  })

  it('filters out irrelevant property posters while keeping same-sender elevator evidence photos', () => {
    const dataset: LuckyDataset = {
      datasetId: 'ds-cleaning-test',
      name: '业主群测试',
      sourcePath: '/tmp/mock',
      sourceFormat: 'tracememo-json',
      importedAt: '2026-12-05T00:00:00Z',
      messageCount: 4,
      conversationCount: 1,
      imageCount: 3,
      existingImageCount: 3,
      duplicateImageCount: 0,
      likelyPosterImageCount: 2,
      ocrCompletedCount: 3,
      dateRange: { start: '2026-12-01', end: '2026-12-01' },
      conversations: [{ id: 'g1', name: '业主群', type: 'group', messageCount: 4 }],
      senders: ['业主王先生', '中铁建物业管家'],
      messages: [
        {
          id: 'm1',
          archiveIndex: 0,
          conversationId: 'g1',
          conversationName: '业主群',
          sender: '业主王先生',
          senderId: 'u1',
          isSender: false,
          createTime: 1733000000,
          datetime: '2026-12-01 09:00:00',
          type: 'text',
          content: '12栋1单元电梯又故障停运了！',
          autoCategories: ['电梯故障记录', '电梯候选记录'],
          rawMessage: {} as never
        },
        {
          id: 'm2',
          archiveIndex: 1,
          conversationId: 'g1',
          conversationName: '业主群',
          sender: '业主王先生',
          senderId: 'u1',
          isSender: false,
          createTime: 1733000040,
          datetime: '2026-12-01 09:00:40',
          type: 'image',
          content: '',
          autoCategories: [],
          media: {
            mediaId: 'img-site',
            messageId: 'm2',
            archiveIndex: 1,
            kind: 'image',
            fileName: 'site-elevator.jpg',
            relativePath: 'media/site-elevator.jpg',
            absolutePath: '/tmp/site-elevator.jpg',
            exists: true,
            sizeBytes: 120000,
            sha256: 'hash-site',
            isLikelyPoster: false,
            ocrText: '',
            ocrStatus: 'empty'
          },
          rawMessage: {} as never
        },
        {
          id: 'm3',
          archiveIndex: 2,
          conversationId: 'g1',
          conversationName: '业主群',
          sender: '中铁建物业管家',
          senderId: 'u2',
          isSender: false,
          createTime: 1733000050,
          datetime: '2026-12-01 09:00:50',
          type: 'image',
          content: '中铁建物业温馨提示',
          autoCategories: [],
          media: {
            mediaId: 'img-dog-poster',
            messageId: 'm3',
            archiveIndex: 2,
            kind: 'image',
            fileName: 'dog-poster.png',
            relativePath: 'media/dog-poster.png',
            absolutePath: '/tmp/dog-poster.png',
            exists: true,
            sizeBytes: 80000,
            sha256: 'hash-dog',
            isLikelyPoster: true,
            posterReason: '疑似宣传海报（文案/OCR命中）',
            ocrText: '中铁建物业 文明养犬',
            ocrStatus: 'done'
          },
          rawMessage: {} as never
        },
        {
          id: 'm4',
          archiveIndex: 3,
          conversationId: 'g1',
          conversationName: '业主群',
          sender: '中铁建物业管家',
          senderId: 'u2',
          isSender: false,
          createTime: 1733000060,
          datetime: '2026-12-01 09:01:00',
          type: 'image',
          content: '',
          autoCategories: [],
          media: {
            mediaId: 'img-parking-poster',
            messageId: 'm4',
            archiveIndex: 3,
            kind: 'image',
            fileName: 'parking-poster.png',
            relativePath: 'media/parking-poster.png',
            absolutePath: '/tmp/parking-poster.png',
            exists: true,
            sizeBytes: 82000,
            sha256: 'hash-parking',
            isLikelyPoster: true,
            posterReason: '疑似纯色平面宣传海报（纯色占比 76%）',
            ocrText: '中铁建物业 文明停车',
            ocrStatus: 'done'
          },
          rawMessage: {} as never
        }
      ]
    }

    const state = createEmptyWorkspaceState(dataset.datasetId)
    const res = searchLuckyDataset(dataset, state, {
      query: '电梯',
      enableSynonyms: true,
      excludeKeywords: [...DEFAULT_EXCLUDE_KEYWORDS],
      includeContext: true,
      sameSenderContextOnly: true,
      hidePosterImages: true
    })

    const hitIds = res.hits.map((h) => h.message.id)
    expect(hitIds).toEqual(['m1', 'm2'])
    expect(hitIds).not.toContain('m3')
    expect(hitIds).not.toContain('m4')
  })
})
