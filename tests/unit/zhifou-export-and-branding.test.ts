import { readFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => join(tmpdir(), `lucky-zhifou-test-${name}`),
    getVersion: () => '2.8.0',
    getLocale: () => 'zh-CN',
    setName: vi.fn()
  },
  BrowserWindow: vi.fn(),
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() }
}))

import { importTraceMemoExport } from '../../src/main/lucky-importer'
import { LuckyWorkspaceStore } from '../../src/main/lucky-workspace-store'
import { exportLuckyStaticHtml } from '../../src/main/lucky-html-export'
import {
  computeDHashFromBitmap,
  computeSolidColorRatioFromBitmap,
  detectSuspectedPosters,
  hammingDistanceHex64
} from '../../src/main/lucky-image-filter'
import {
  isNewerVersion,
  parseSemver,
  parseSha256Sums,
  selectReleaseAsset
} from '../../src/main/lucky-updater'
import { systemOcrService } from '../../src/main/services/system-ocr-service'
import { getCandidateDetail, searchLuckyDataset } from '../../src/shared/lucky-search'
import {
  APP_BRAND_NAME,
  DEFAULT_EXCLUDE_KEYWORDS,
  DEFAULT_TOPIC_KEYWORDS,
  type LuckyMediaItem
} from '../../src/shared/lucky-evidence'

const PROJECT_ROOT = resolve(__dirname, '../..')
const OCR_FIXTURE_ZH = join(PROJECT_ROOT, 'tests', 'fixtures', 'ocr', 'system-ocr-zh.png')
const OCR_FIXTURE_EN = join(PROJECT_ROOT, 'tests', 'fixtures', 'ocr', 'system-ocr-en.png')

async function createSyntheticTraceMemoArchive(rootDir: string): Promise<{
  htmlExportDir: string
  jsonExportPath: string
  mediaPaths: Record<string, string>
}> {
  const htmlExportDir = join(rootDir, '合成业主群_聊天档案')
  const dataDir = join(htmlExportDir, 'data')
  const mediaDir = join(htmlExportDir, 'media')
  await mkdir(dataDir, { recursive: true })
  await mkdir(mediaDir, { recursive: true })

  const elevatorImgPath = join(mediaDir, 'image_elevator_maint.png')
  const elevatorDupPath = join(mediaDir, 'image_elevator_maint_copy.png')
  const irrelevantImgPath = join(mediaDir, 'image_sunset.png')

  await copyFile(OCR_FIXTURE_ZH, elevatorImgPath)
  await copyFile(OCR_FIXTURE_ZH, elevatorDupPath)
  await copyFile(OCR_FIXTURE_EN, irrelevantImgPath)

  const messages = [
    {
      localId: 101,
      createTime: 1733300000,
      datetime: '2024-12-04 09:00:00',
      type: 'text',
      name: '12栋物业管家',
      isSender: false,
      content: '【电梯维保通知】今日14:00-16:00对12栋1单元客梯进行例行维保，请业主合理安排出行。'
    },
    {
      localId: 102,
      createTime: 1733300060,
      datetime: '2024-12-04 09:01:00',
      type: 'image',
      name: '12栋物业管家',
      isSender: false,
      content: '',
      exportMediaUrl: 'media/image_elevator_maint.png',
      exportMediaType: 'image',
      exportMediaName: '电梯维保记录表.png',
      ocrText: '12栋1单元电梯定期维护保养记录单 维保单位：XX电梯公司'
    },
    {
      localId: 103,
      createTime: 1733300090,
      datetime: '2024-12-04 09:01:30',
      type: 'text',
      name: '业主张三',
      isSender: false,
      content: '收到，顺便检查一下轿厢门抖动和异响问题。'
    },
    {
      localId: 104,
      createTime: 1733300100,
      datetime: '2024-12-04 09:01:40',
      type: 'image',
      name: '12栋物业管家',
      isSender: false,
      content: '',
      exportMediaUrl: 'media/image_elevator_maint_copy.png',
      exportMediaType: 'image',
      exportMediaName: '维保表补充图.png',
      ocrText: ''
    },
    {
      localId: 105,
      createTime: 1733350000,
      datetime: '2024-12-04 22:53:20',
      type: 'text',
      name: '业主王五',
      isSender: false,
      content: '二单元电梯今天晚上又坏了，直接停运困人，太危险了！'
    },
    {
      localId: 106,
      createTime: 1733400000,
      datetime: '2024-12-05 12:46:40',
      type: 'text',
      name: '12栋物业管家',
      isSender: false,
      content: '【温馨提示】文明养犬、文明停车，楼道电梯前不要堆放杂物，祝大家节日快乐！'
    },
    {
      localId: 107,
      createTime: 1733450000,
      datetime: '2024-12-06 02:40:00',
      type: 'text',
      name: '邻居团购',
      isSender: false,
      content: '新鲜红富士苹果团购接龙，明天下午送到小区门口。'
    },
    {
      localId: 108,
      createTime: 1733450060,
      datetime: '2024-12-06 02:41:00',
      type: 'image',
      name: '邻居团购',
      isSender: false,
      content: '',
      exportMediaUrl: 'media/image_sunset.png',
      exportMediaType: 'image',
      exportMediaName: '苹果团购图.png',
      ocrText: '新鲜水果团购价 29元一箱'
    }
  ]

  const archiveV2 = {
    version: 2,
    name: '合成测试12栋业主群',
    exportedAt: '2026-12-05T00:00:00.000Z',
    conversations: [
      { id: 'room-12@chatroom', name: '合成测试12栋业主群', type: 'group', messageCount: messages.length }
    ],
    messages
  }

  await writeFile(
    join(dataDir, 'export-data.js'),
    `window.__WECHAT_EXPORT__ = ${JSON.stringify(archiveV2)};\n`,
    'utf8'
  )

  const jsonExportPath = join(htmlExportDir, '合成测试12栋业主群.json')
  await writeFile(
    jsonExportPath,
    JSON.stringify({ name: archiveV2.name, exportedAt: archiveV2.exportedAt, messages }, null, 2),
    'utf8'
  )

  return {
    htmlExportDir,
    jsonExportPath,
    mediaPaths: { elevatorImgPath, elevatorDupPath, irrelevantImgPath }
  }
}

describe('Lucky(知否) 核心功能端到端测试（导入 / 三层清洗 / 检索 / 更新 / 静态 HTML 导出）', () => {
  it('能够只读导入 TraceMemo 导出目录与 JSON 文件并识别重复图片', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-import-test-'))
    try {
      const { htmlExportDir, jsonExportPath } = await createSyntheticTraceMemoArchive(tempDir)
      const fromDir = await importTraceMemoExport(htmlExportDir)
      expect(fromDir.sourceFormat).toBe('tracememo-html-dir')
      expect(fromDir.messageCount).toBe(8)
      expect(fromDir.duplicateImageCount).toBe(1)

      const fromJson = await importTraceMemoExport(jsonExportPath)
      expect(fromJson.sourceFormat).toBe('tracememo-json')
      expect(fromJson.messageCount).toBe(8)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('第一层清洗：排除词生效，默认同发送人 ±2 分钟强关联，开启跨人开关后纳入跨人上下文', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-search-test-'))
    try {
      const { htmlExportDir } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)
      const store = new LuckyWorkspaceStore(join(tempDir, 'state.json'))
      const state = await store.getState(dataset.datasetId)

      const strictRes = searchLuckyDataset(dataset, state, {
        query: '电梯',
        enableSynonyms: false,
        excludeKeywords: [...DEFAULT_EXCLUDE_KEYWORDS],
        includeContext: true,
        allowCrossSenderContext: false,
        contextWindowMinutes: 2
      })

      expect(strictRes.hits.some((h) => h.message.content.includes('文明养犬'))).toBe(false)
      expect(strictRes.hits.some((h) => h.message.media?.fileName === '维保表补充图.png')).toBe(true)
      expect(strictRes.hits.some((h) => h.message.sender === '业主张三')).toBe(false)

      const crossRes = searchLuckyDataset(dataset, state, {
        query: '电梯',
        enableSynonyms: false,
        excludeKeywords: [...DEFAULT_EXCLUDE_KEYWORDS],
        includeContext: true,
        allowCrossSenderContext: true,
        contextWindowMinutes: 2
      })
      expect(crossRes.hits.some((h) => h.message.sender === '业主张三')).toBe(true)

      const maintHit = strictRes.hits.find((h) => h.message.content.includes('电梯维保通知'))
      const detail = getCandidateDetail(dataset, state, maintHit!.message.id, '电梯', false)
      expect(detail).not.toBeNull()
      expect(detail!.relatedMedia.length).toBeGreaterThanOrEqual(2)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('第二层清洗：dHash 同模板宣传图聚类与高纯色平面海报检测准确归入核对区', () => {
    const solidWhite = Buffer.alloc(32 * 32 * 4, 255)
    expect(computeSolidColorRatioFromBitmap(solidWhite, 32 * 32, true)).toBe(1)

    const grad = Buffer.alloc(9 * 8 * 4)
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 9; x += 1) {
        const idx = (y * 9 + x) * 4
        const val = 250 - x * 25
        grad[idx] = val
        grad[idx + 1] = val
        grad[idx + 2] = val
        grad[idx + 3] = 255
      }
    }
    const h1 = computeDHashFromBitmap(grad, 9, 8, true)
    expect(h1).toHaveLength(16)
    expect(hammingDistanceHex64(h1, h1)).toBe(0)

    const makeImg = (id: string, dHash: string, solidColorRatio: number): LuckyMediaItem => ({
      mediaId: id,
      messageId: id,
      archiveIndex: 0,
      kind: 'image',
      fileName: `${id}.png`,
      relativePath: `media/${id}.png`,
      absolutePath: `/tmp/${id}.png`,
      exists: true,
      sizeBytes: 100,
      sha256: `sha-${id}`,
      dHash,
      solidColorRatio,
      ocrText: '',
      ocrStatus: 'pending'
    })

    const items: LuckyMediaItem[] = [
      makeImg('poster-1', 'ffffffffffffffff', 0.3),
      makeImg('poster-2', 'fffffffffffffffe', 0.3),
      makeImg('poster-3', 'fffffffffffffffc', 0.3),
      makeImg('solid-notice', '0123456789abcdef', 0.82),
      makeImg('real-photo', 'a5a5a5a55a5a5a5a', 0.18)
    ]

    const count = detectSuspectedPosters(items)
    expect(count).toBe(4)
    expect(items[0].suspectedPoster).toBe(true)
    expect(items[0].suspectedPosterReasons).toContain('高频同模板宣传图')
    expect(items[3].suspectedPoster).toBe(true)
    expect(items[3].suspectedPosterReasons?.[0]).toContain('高纯色平面海报')
    expect(items[4].suspectedPoster).toBe(false)
  })

  it('第三层清洗与离线静态 HTML 导出包含疑似海报核对区、隐藏此图与屏蔽发送人交互', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-html-export-test-'))
    try {
      const { htmlExportDir } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)
      const store = new LuckyWorkspaceStore(join(tempDir, 'state.json'))
      await store.toggleBlockedSender(dataset.datasetId, '邻居团购')
      const state = await store.getState(dataset.datasetId)
      expect(state.blockedSenders).toContain('邻居团购')

      const exportRes = await exportLuckyStaticHtml(dataset, state, {
        outputRoot: join(tempDir, 'exported'),
        folderName: 'lucky-evidence-site',
        title: '12栋电梯证据档案'
      })

      expect(exportRes.success).toBe(true)
      const html = await readFile(exportRes.indexPath!, 'utf8')
      expect(html).toContain(APP_BRAND_NAME)
      expect(html).toContain('已过滤疑似海报核对区')
      expect(html).toContain('隐藏此图')
      expect(html).toContain('屏蔽该发送人的图片')
      expect(html).not.toMatch(/<(?:script|link)[^>]+https?:\/\//i)

      const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
      expect(scriptMatches.length).toBeGreaterThan(0)
      for (const m of scriptMatches) {
        expect(() => new Function(m[1])).not.toThrow()
      }

      const info = await stat(exportRes.indexPath!)
      expect(info.size).toBeGreaterThan(5000)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('关于页自动更新器：SemVer 比较、SHA256 解析与安装包/便携版匹配准确无误', () => {
    expect(parseSemver('v2.8.1')).toEqual([2, 8, 1])
    expect(isNewerVersion('v2.8.1', '2.8.0')).toBe(true)
    expect(isNewerVersion('v2.8.0', '2.8.0')).toBe(false)
    expect(isNewerVersion('v2.7.9', '2.8.0')).toBe(false)

    const sums = parseSha256Sums(
      '75fa05f70d3596df65d4c29b8009fb9c94d8e8aafb841362994357c3f8facc87  Lucky-2.8.1-win-x64-setup.exe\n'
    )
    expect(sums['Lucky-2.8.1-win-x64-setup.exe']).toBe(
      '75fa05f70d3596df65d4c29b8009fb9c94d8e8aafb841362994357c3f8facc87'
    )

    const assets = [
      { name: 'Lucky-2.8.1-win-x64-setup.exe', browser_download_url: 'https://example/setup.exe', size: 100 },
      { name: 'Lucky-2.8.1-win-x64-portable.exe', browser_download_url: 'https://example/portable.exe', size: 100 },
      { name: 'SHA256SUMS.txt', browser_download_url: 'https://example/SHA256SUMS.txt', size: 10 }
    ]
    expect(selectReleaseAsset(assets, 'setup').exeAsset?.name).toBe('Lucky-2.8.1-win-x64-setup.exe')
    expect(selectReleaseAsset(assets, 'portable').exeAsset?.name).toBe('Lucky-2.8.1-win-x64-portable.exe')
  })

  it('在 Windows Runner 上真实探测并验证本地 System OCR 引擎', async () => {
    const cap = await systemOcrService.getCapability(true)
    if (process.platform !== 'win32') {
      expect(cap.platform).toBe(process.platform)
      return
    }
    expect(cap.engine).toBe('windows-system-ocr')
    if (cap.available) {
      const enBase64 = readFileSync(OCR_FIXTURE_EN).toString('base64')
      const res = await systemOcrService.recognize({
        imageDataUrl: `data:image/png;base64,${enBase64}`
      })
      expect(res.success).toBe(true)
      expect(res.text.toLowerCase()).toContain('ocr')
    }
  })
})

describe('Lucky(知否) 品牌更名与构建配置校验', () => {
  it('统一使用半角括号 Lucky(知否)，产物名为 Lucky-{version}-win-x64，默认事件词不含物业', () => {
    expect(APP_BRAND_NAME).toBe('Lucky(知否)')
    expect(DEFAULT_TOPIC_KEYWORDS).not.toContain('物业')
    expect(DEFAULT_TOPIC_KEYWORDS).toContain('电梯')

    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      name: string
      description: string
      dependencies: Record<string, string>
    }
    expect(pkg.name).toBe('lucky-zhifou')
    expect(pkg.description).toContain('Lucky(知否)')
    expect(pkg.dependencies['openai']).toBeUndefined()

    const builderYml = readFileSync(join(PROJECT_ROOT, 'electron-builder.win.yml'), 'utf8')
    expect(builderYml).toContain('productName: Lucky(知否)')
    expect(builderYml).toContain('appId: com.lucky.zhifou')
    expect(builderYml).toContain('perMachine: false')
    expect(builderYml).toContain('artifactName: Lucky-${version}-win-x64-setup.${ext}')
    expect(builderYml).toContain('artifactName: Lucky-${version}-win-x64-portable.${ext}')

    const rendererHtml = readFileSync(join(PROJECT_ROOT, 'src', 'renderer', 'index.html'), 'utf8')
    expect(rendererHtml).toContain('<title>Lucky(知否)</title>')
  })
})
