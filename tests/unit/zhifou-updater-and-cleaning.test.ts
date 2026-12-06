import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => `/tmp/miya-test-${name}`,
    getVersion: () => '2.8.2',
    setName: vi.fn()
  },
  BrowserWindow: vi.fn(),
  nativeImage: { createFromPath: vi.fn(), createFromBuffer: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() }
}))

import {
  DEFAULT_CLEANING_TOPICS,
  DEFAULT_EXCLUDE_KEYWORDS,
  annotateArchivePosterNoise,
  computeTopicMatches,
  filterMessagesByCleaningTopics
} from '../../src/main/zhifou-export'
import {
  DHASH_TEMPLATE_MAX_DISTANCE,
  POSTER_SOLID_BG_THRESHOLD,
  analyzeRgbaBitmapForPoster,
  hammingDistanceHex64
} from '../../src/main/lucky-image-noise'
import {
  compareSemver,
  evaluateReleasesForUpdate,
  parseExpectedSha256,
  parseSemver,
  type GitHubReleaseRecord
} from '../../src/main/lucky-updater'
import type { Message } from '../../src/shared/types'

describe('TraceMemo(知否) 自动更新匹配（TraceMemo-Zhifou-*）与 SHA256 校验测试', () => {
  it('正确匹配 TraceMemo-Zhifou-*-win-x64-setup/portable.exe，忽略 Lucky/Miya 资产并在最新版时隐藏按钮', () => {
    expect(parseSemver('v2.8.4')).toEqual([2, 8, 4])
    expect(compareSemver('2.8.4', '2.8.3')).toBe(1)
    expect(compareSemver('2.8.3', '2.8.3')).toBe(0)
    expect(compareSemver('2.8.2', '2.8.3')).toBe(-1)

    const releases: GitHubReleaseRecord[] = [
      {
        tag_name: 'v2.9.0',
        name: 'Miya(知否) v2.9.0',
        assets: [
          {
            name: 'Miya-2.9.0-win-x64-setup.exe',
            size: 120000000,
            browser_download_url: 'https://example.com/Miya-2.9.0-win-x64-setup.exe'
          },
          {
            name: 'Lucky-2.9.0-win-x64-setup.exe',
            size: 120000000,
            browser_download_url: 'https://example.com/Lucky-2.9.0-win-x64-setup.exe'
          }
        ]
      },
      {
        tag_name: 'v2.8.4',
        name: 'TraceMemo(知否) v2.8.4',
        body: '## TraceMemo(知否) v2.8.4\n- 优化直连 PC 微信导出速度\n- 增强三层海报识别准确率',
        html_url: 'https://github.com/stallonefennec/TraceMemo/releases/tag/v2.8.4',
        assets: [
          {
            name: 'TraceMemo-Zhifou-2.8.4-win-x64-setup.exe',
            size: 125000000,
            browser_download_url:
              'https://example.com/TraceMemo-Zhifou-2.8.4-win-x64-setup.exe'
          },
          {
            name: 'TraceMemo-Zhifou-2.8.4-win-x64-portable.exe',
            size: 124000000,
            browser_download_url:
              'https://example.com/TraceMemo-Zhifou-2.8.4-win-x64-portable.exe'
          },
          {
            name: 'SHA256SUMS.txt',
            size: 210,
            browser_download_url: 'https://example.com/SHA256SUMS.txt'
          }
        ]
      }
    ]

    // 安装版应匹配 TraceMemo-Zhifou-2.8.4-win-x64-setup.exe 并完全忽略 Lucky/Miya-2.9.0
    const setupUpdate = evaluateReleasesForUpdate(releases, '2.8.3', false)
    expect(setupUpdate.hasUpdate).toBe(true)
    expect(setupUpdate.latestVersion).toBe('2.8.4')
    expect(setupUpdate.assetName).toBe('TraceMemo-Zhifou-2.8.4-win-x64-setup.exe')
    expect(setupUpdate.sha256Url).toBe('https://example.com/SHA256SUMS.txt')
    expect(setupUpdate.releaseNotes).toContain('优化直连 PC 微信导出速度')

    // 便携版应匹配 TraceMemo-Zhifou-2.8.4-win-x64-portable.exe
    const portableUpdate = evaluateReleasesForUpdate(releases, '2.8.3', true)
    expect(portableUpdate.hasUpdate).toBe(true)
    expect(portableUpdate.assetName).toBe('TraceMemo-Zhifou-2.8.4-win-x64-portable.exe')

    // 已在最新版本号时 hasUpdate 必须为 false（不渲染立即更新按钮）
    const upToDate = evaluateReleasesForUpdate(releases, '2.8.4', false)
    expect(upToDate.hasUpdate).toBe(false)

    // SHA256SUMS.txt 解析
    const sums =
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  TraceMemo-Zhifou-2.8.4-win-x64-setup.exe\n' +
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  TraceMemo-Zhifou-2.8.4-win-x64-portable.exe\n'
    expect(parseExpectedSha256(sums, 'TraceMemo-Zhifou-2.8.4-win-x64-setup.exe')).toBe(
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    )
    expect(parseExpectedSha256(sums, 'TraceMemo-Zhifou-2.8.4-win-x64-portable.exe')).toBe(
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    )
  })
})

describe('Miya(知否) 三层海报清洗、默认词表与同发送人时间窗关联测试', () => {
  it('默认专题词不包含泛词「物业」，且排除词黑名单包含默认宣传词', () => {
    expect(DEFAULT_CLEANING_TOPICS).toEqual([
      '电梯',
      '维保',
      '漏水',
      '天台',
      '停运',
      '故障',
      '维修'
    ])
    expect(DEFAULT_CLEANING_TOPICS).not.toContain('物业')
    expect(DEFAULT_EXCLUDE_KEYWORDS).toEqual([
      '文明养犬',
      '文明停车',
      '温馨提示',
      '节日快乐',
      '社区活动',
      '便民服务',
      '缴费通知',
      '广告'
    ])
  })

  it('纯色占比（≥ 65%）与 64 位 dHash 能够区分平面宣传海报与真实实拍照片', () => {
    const width = 32
    const height = 32
    const posterBuf = Buffer.alloc(width * height * 4)
    for (let i = 0; i < width * height; i += 1) {
      const isText = i % 7 === 0
      posterBuf[i * 4] = isText ? 215 : 248
      posterBuf[i * 4 + 1] = isText ? 82 : 226
      posterBuf[i * 4 + 2] = isText ? 76 : 216
      posterBuf[i * 4 + 3] = 255
    }
    const posterMetrics = analyzeRgbaBitmapForPoster({ width, height, data: posterBuf })
    expect(posterMetrics.solidBgRatio).toBeGreaterThanOrEqual(POSTER_SOLID_BG_THRESHOLD)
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
    expect(hammingDistanceHex64('0000000000000000', '0000000000000003')).toBeLessThanOrEqual(
      DHASH_TEMPLATE_MAX_DISTANCE
    )
  })

  it('三层清洗自动标出排除词/重复模板图/高纯色海报，且保留同发送人 ±2 分钟实拍图（跨发送人可切换）', async () => {
    const messages: Message[] = [
      {
        id: 'm1',
        from: '业主王先生',
        name: '业主王先生',
        senderId: 'owner-wang',
        type: '文本',
        datetime: '2026-12-01 09:00:00',
        createTime: 1764550800,
        content: '12栋1单元电梯又故障停运了，大家走楼梯注意安全。',
        isSender: false,
        exportConversationId: 'room-12'
      },
      {
        id: 'm2',
        from: '业主王先生',
        name: '业主王先生',
        senderId: 'owner-wang',
        type: '图片',
        datetime: '2026-12-01 09:00:45',
        createTime: 1764550845,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_real_fault.jpg',
        exportMediaSha256: 'sha-real-1',
        exportMediaDHash: '123456789abcdef0',
        exportMediaSolidBgRatio: 0.18
      },
      {
        id: 'm3',
        from: '邻居李女士',
        name: '邻居李女士',
        senderId: 'owner-li',
        type: '图片',
        datetime: '2026-12-01 09:01:10',
        createTime: 1764550870,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_cross_sender.jpg',
        exportMediaSha256: 'sha-real-2',
        exportMediaDHash: 'fedcba9876543210',
        exportMediaSolidBgRatio: 0.21
      },
      {
        id: 'm4',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '文本',
        datetime: '2026-12-01 09:01:20',
        createTime: 1764550880,
        content: '文明养犬温馨提示，请牵好牵引绳。',
        isSender: false,
        exportConversationId: 'room-12'
      },
      {
        id: 'm5',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '图片',
        datetime: '2026-12-01 09:01:30',
        createTime: 1764550890,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_dog_poster.png',
        exportMediaSha256: 'sha-poster-dog',
        exportMediaDHash: '00ff00ff00ff00ff',
        exportMediaSolidBgRatio: 0.35
      },
      {
        id: 'm6',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '图片',
        datetime: '2026-12-01 09:10:00',
        createTime: 1764551400,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_template_dup.png',
        exportMediaSha256: 'sha-template-a',
        exportMediaDHash: 'aaaa5555aaaa5555',
        exportMediaSolidBgRatio: 0.30
      },
      {
        id: 'm7',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '图片',
        datetime: '2026-12-01 09:15:00',
        createTime: 1764551700,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_template_dup_copy.png',
        exportMediaSha256: 'sha-template-b',
        exportMediaDHash: 'aaaa5555aaaa5554',
        exportMediaSolidBgRatio: 0.31
      },
      {
        id: 'm8',
        from: '物业管家',
        name: '物业管家',
        senderId: 'prop-1',
        type: '图片',
        datetime: '2026-12-01 09:20:00',
        createTime: 1764552000,
        content: '',
        isSender: false,
        exportConversationId: 'room-12',
        exportMediaType: 'image',
        exportMediaUrl: 'media/image_solid_poster.png',
        exportMediaSha256: 'sha-solid-bg',
        exportMediaDHash: '0123456789abcdef',
        exportMediaSolidBgRatio: 0.78
      }
    ]

    const stats = await annotateArchivePosterNoise(messages, undefined, {
      enabled: true,
      topics: DEFAULT_CLEANING_TOPICS,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      contextWindowSec: 120,
      sameSenderContextOnly: true
    })

    expect(stats.analyzedImages).toBe(6)
    expect(stats.suspectedPosterCount).toBe(3)
    expect(messages[1].exportMediaIsLikelyPoster).toBe(false)
    expect(messages[2].exportMediaIsLikelyPoster).toBe(false)
    expect(messages[4].exportMediaIsLikelyPoster).toBe(true)
    expect(messages[4].exportMediaPosterReason).toContain('排除词黑名单')
    expect(messages[6].exportMediaIsLikelyPoster).toBe(true)
    expect(messages[6].exportMediaPosterReason).toContain('dHash')
    expect(messages[7].exportMediaIsLikelyPoster).toBe(true)
    expect(messages[7].exportMediaPosterReason).toContain('78%')

    // 默认开启「仅同发送人 2 分钟强关联」：仅命中 m1 与同发送人实拍图 m2
    const sameSenderMatch = computeTopicMatches(messages, '电梯', {
      contextWindowSec: 120,
      sameSenderOnly: true,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      excludeLikelyPosters: true
    })
    expect(sameSenderMatch.matchedIndices).toEqual([0, 1])

    // 切换「允许跨发送人时间窗关联」：包含跨发送人实拍图 m3，但依然排除海报 m5/m7/m8
    const crossSenderMatch = computeTopicMatches(messages, '电梯', {
      contextWindowSec: 120,
      sameSenderOnly: false,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      excludeLikelyPosters: true
    })
    expect(crossSenderMatch.matchedIndices).toEqual([0, 1, 2])

    // 精简过滤仅保留强关联消息与实拍图，原数组 m5/m7/m8 保持无损不删
    const filtered = filterMessagesByCleaningTopics(messages, {
      enabled: true,
      topics: ['电梯'],
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      contextWindowSec: 120,
      sameSenderContextOnly: true,
      onlyMatched: true
    })
    expect(filtered.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(messages).toHaveLength(8)
  })
})
