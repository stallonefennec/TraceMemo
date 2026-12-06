import { existsSync, readFileSync } from 'node:fs'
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
import { systemOcrService } from '../../src/main/services/system-ocr-service'
import { getCandidateDetail, searchLuckyDataset } from '../../src/shared/lucky-search'
import { APP_BRAND_NAME } from '../../src/shared/lucky-evidence'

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
      createTime: 1733300180,
      datetime: '2024-12-04 09:03:00',
      type: 'text',
      name: '业主张三',
      isSender: false,
      content: '收到，顺便检查一下轿厢门抖动和异响问题。'
    },
    {
      localId: 104,
      createTime: 1733300240,
      datetime: '2024-12-04 09:04:00',
      type: 'image',
      name: '业主李四',
      isSender: false,
      content: '',
      exportMediaUrl: 'media/image_elevator_maint_copy.png',
      exportMediaType: 'image',
      exportMediaName: '维保表转发副本.png',
      ocrText: '12栋1单元电梯定期维护保养记录单 维保单位：XX电梯公司'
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
      content:
        '【天气预报】今日晴 15-22℃。【文明倡导】楼道、电梯前不要堆放垃圾，严禁电动车停放在楼栋大厅、乘电梯进入楼道充电。'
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

describe('Lucky(知否)核心功能端到端测试（导入 / 检索 / 清洗 / OCR / 静态 HTML 导出）', () => {
  it('能够只读导入 TraceMemo 导出目录与 JSON 文件，并准确识别重复图片文件', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-import-test-'))
    try {
      const { htmlExportDir, jsonExportPath } = await createSyntheticTraceMemoArchive(tempDir)

      const fromDir = await importTraceMemoExport(htmlExportDir)
      expect(fromDir.sourceFormat).toBe('tracememo-html-dir')
      expect(fromDir.messageCount).toBe(8)
      expect(fromDir.imageCount).toBe(3)
      expect(fromDir.existingImageCount).toBe(3)
      expect(fromDir.duplicateImageCount).toBe(1)

      const dupMsg = fromDir.messages.find((m) => m.media?.fileName === '维保表转发副本.png')
      expect(dupMsg?.media?.duplicateOfMediaId).toBeTruthy()

      const fromJson = await importTraceMemoExport(jsonExportPath)
      expect(fromJson.sourceFormat).toBe('tracememo-json')
      expect(fromJson.messageCount).toBe(8)
      expect(fromJson.existingImageCount).toBe(3)
      expect(fromJson.duplicateImageCount).toBe(1)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('关键词「电梯」检索覆盖正文、OCR、附件与上下文，且不误报无关聊天与模板天气预报', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-search-test-'))
    try {
      const { htmlExportDir } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)
      const store = new LuckyWorkspaceStore(join(tempDir, 'state.json'))
      const state = await store.getState(dataset.datasetId)

      const result = searchLuckyDataset(dataset, state, {
        query: '电梯',
        enableSynonyms: false,
        includeContext: true
      })

      expect(result.directHitCount).toBe(4)
      expect(result.contextHitCount).toBe(1)

      const maintHit = result.hits.find((h) => h.message.content.includes('电梯维保通知'))
      expect(maintHit?.reasons).toContain('正文命中')
      expect(maintHit?.categories).toContain('电梯维保通知')

      const ocrHit = result.hits.find((h) => h.message.media?.fileName === '电梯维保记录表.png')
      expect(ocrHit?.reasons).toContain('OCR 命中')
      expect(ocrHit?.reasons).toContain('同一消息附件')

      const ctxHit = result.hits.find((h) => h.message.sender === '业主张三')
      expect(ctxHit?.isContextOnly).toBe(true)
      expect(ctxHit?.reasons).toEqual(['上下文关联'])

      expect(result.hits.some((h) => h.message.content.includes('苹果团购'))).toBe(false)
      expect(result.hits.some((h) => h.message.media?.fileName === '苹果团购图.png')).toBe(false)
      expect(result.hits.some((h) => h.message.content.includes('【天气预报】'))).toBe(false)

      const detail = getCandidateDetail(dataset, state, maintHit!.message.id, '电梯', false)
      expect(detail).not.toBeNull()
      expect(detail!.contextMessages.length).toBeGreaterThanOrEqual(4)
      expect(detail!.relatedMedia.length).toBeGreaterThanOrEqual(2)
      expect(detail!.relatedMedia[0].media.absolutePath).toContain('image_elevator_maint.png')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('无损清洗（隐藏、回收站、还原、相关标记、证据分类）不修改或删除磁盘源文件', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-clean-test-'))
    try {
      const { htmlExportDir, mediaPaths } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)
      const store = new LuckyWorkspaceStore(join(tempDir, 'state.json'))

      const dupMedia = dataset.messages.find((m) => m.media?.fileName === '维保表转发副本.png')!.media!
      const sunsetMedia = dataset.messages.find((m) => m.media?.fileName === '苹果团购图.png')!.media!

      await store.updateMediaStatus(dataset.datasetId, [dupMedia.mediaId], 'hidden')
      await store.updateMediaStatus(dataset.datasetId, [sunsetMedia.mediaId], 'trashed')

      expect(existsSync(mediaPaths.elevatorDupPath)).toBe(true)
      expect(existsSync(mediaPaths.irrelevantImgPath)).toBe(true)

      const stateAfterClean = await store.getState(dataset.datasetId)
      expect(stateAfterClean.mediaStatus[dupMedia.mediaId]).toBe('hidden')
      expect(stateAfterClean.mediaStatus[sunsetMedia.mediaId]).toBe('trashed')

      const filtered = searchLuckyDataset(dataset, stateAfterClean, {
        query: '电梯',
        includeContext: false
      })
      expect(filtered.hits.some((h) => h.message.media?.mediaId === dupMedia.mediaId)).toBe(false)

      await store.restoreAllByStatus(dataset.datasetId, 'hidden')
      await store.restoreAllByStatus(dataset.datasetId, 'trashed')
      const restored = await store.getState(dataset.datasetId)
      expect(restored.mediaStatus[dupMedia.mediaId]).toBeUndefined()
      expect(restored.mediaStatus[sunsetMedia.mediaId]).toBeUndefined()

      const firstId = dataset.messages[0].id
      await store.markRelevance(dataset.datasetId, [firstId], 'relevant')
      await store.addCustomCategory(dataset.datasetId, '物业履约核查')
      await store.setMessageCategories(dataset.datasetId, [firstId], ['电梯维保通知', '物业履约核查'])
      const updated = await store.getState(dataset.datasetId)
      expect(updated.relevanceMarks[firstId]).toBe('relevant')
      expect(updated.customMessageCategories[firstId]).toContain('物业履约核查')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('能够导出独立离线静态 HTML 证据网站（零 CDN、含 OCR 与证据分类、脚本语法有效）', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-html-export-test-'))
    try {
      const { htmlExportDir } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)
      const store = new LuckyWorkspaceStore(join(tempDir, 'state.json'))
      const state = await store.getState(dataset.datasetId)

      const exportRes = await exportLuckyStaticHtml(dataset, state, {
        outputRoot: join(tempDir, 'exported'),
        folderName: 'lucky-evidence-site',
        title: '12栋电梯证据档案'
      })

      expect(exportRes.success).toBe(true)
      expect(exportRes.indexPath && existsSync(exportRes.indexPath)).toBe(true)
      expect(exportRes.messageCount).toBe(8)
      expect(exportRes.exportedMediaCount).toBe(3)

      const html = await readFile(exportRes.indexPath!, 'utf8')
      expect(html).toContain(APP_BRAND_NAME)
      expect(html).toContain('证据分类')
      expect(html).toContain('查看全部聊天')
      expect(html).toContain('查看上下文')
      expect(html).toContain('回收站')
      expect(html).not.toMatch(/<(?:script|link)[^>]+https?:\/\//i)

      const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
      expect(scriptMatches.length).toBeGreaterThan(0)
      for (const m of scriptMatches) {
        expect(() => new Function(m[1])).not.toThrow()
      }

      const dataJs = await readFile(join(exportRes.outputDir!, 'data', 'export-data.js'), 'utf8')
      const indexJs = await readFile(join(exportRes.outputDir!, 'data', 'evidence-index.js'), 'utf8')
      expect(dataJs).toContain('window.__WECHAT_EXPORT__')
      expect(indexJs).toContain('window.__LUCKY_EVIDENCE_INDEX__')
      expect(indexJs).toContain('电梯维保通知')
      expect(indexJs).toContain('12栋1单元电梯定期维护保养记录单')

      const info = await stat(exportRes.indexPath!)
      expect(info.size).toBeGreaterThan(5000)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('工作区状态支持持久化屏蔽发送人与恢复海报，且静态 HTML 保留三层清洗交互与正确元数据', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'lucky-poster-export-test-'))
    try {
      const { htmlExportDir } = await createSyntheticTraceMemoArchive(tempDir)
      const dataset = await importTraceMemoExport(htmlExportDir)

      const posterMsg = dataset.messages.find((m) => m.media?.fileName === '苹果团购图.png')!
      posterMsg.media!.isLikelyPoster = true
      posterMsg.media!.posterReason = '疑似纯色平面宣传海报（纯色占比 76%）'

      const dupPosterMsg = dataset.messages.find((m) => m.media?.fileName === '维保表转发副本.png')!
      dupPosterMsg.media!.isLikelyPoster = true
      dupPosterMsg.media!.posterReason = '疑似同模板宣传海报'

      const statePath = join(tempDir, 'state.json')
      const store = new LuckyWorkspaceStore(statePath)
      await store.toggleBlockedSender(dataset.datasetId, '邻居团购')
      await store.restorePosterMedia(dataset.datasetId, [dupPosterMsg.media!.mediaId])

      const reloadedStore = new LuckyWorkspaceStore(statePath)
      const state = await reloadedStore.getState(dataset.datasetId)
      expect(state.blockedSenders).toEqual(['邻居团购'])
      expect(state.unfilteredPosterMediaIds).toEqual([dupPosterMsg.media!.mediaId])

      const exportRes = await exportLuckyStaticHtml(dataset, state, {
        outputRoot: join(tempDir, 'exported'),
        folderName: 'lucky-poster-site',
        title: '三层清洗导出验证'
      })

      expect(exportRes.success).toBe(true)
      expect(exportRes.suspectedPosterCount).toBe(1)

      const html = await readFile(exportRes.indexPath!, 'utf8')
      expect(html).toContain('已过滤疑似海报核对区')
      expect(html).toContain('隐藏此图')
      expect(html).toContain('屏蔽该发送人的图片')
      expect(html).toContain('移回正常证据')

      const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
      expect(scriptMatches.length).toBeGreaterThan(0)
      for (const m of scriptMatches) {
        expect(() => new Function(m[1])).not.toThrow()
      }

      const indexJs = await readFile(join(exportRes.outputDir!, 'data', 'evidence-index.js'), 'utf8')
      expect(indexJs).toContain('"isLikelyPoster":true')
      expect(indexJs).toContain('疑似纯色平面宣传海报（纯色占比 76%）')
      expect(indexJs).toContain('"initialBlockedSenders":["邻居团购"]')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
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

describe('Lucky(知否)品牌更名与无关 AI 功能裁剪校验', () => {
  it('所有产品配置与入口文件统一更名为 Lucky(知否)且不包含外部 AI/API 依赖', () => {
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      name: string
      description: string
      dependencies: Record<string, string>
    }
    expect(pkg.name).toBe('lucky-zhifou')
    expect(pkg.description).toContain(APP_BRAND_NAME)
    expect(pkg.dependencies['@napi-rs/system-ocr']).toBeTruthy()
    expect(pkg.dependencies['@napi-rs/system-ocr-win32-x64-msvc']).toBeTruthy()
    expect(pkg.dependencies['openai']).toBeUndefined()
    expect(pkg.dependencies['sherpa-onnx-node']).toBeUndefined()
    expect(pkg.dependencies['electron-updater']).toBeUndefined()

    const builderYml = readFileSync(join(PROJECT_ROOT, 'electron-builder.win.yml'), 'utf8')
    expect(builderYml).toContain('productName: Lucky(知否)')
    expect(builderYml).toContain('appId: com.lucky.zhifou')
    expect(builderYml).toContain('executableName: Lucky-Zhifou')
    expect(builderYml).toContain('node_modules/@napi-rs/system-ocr/**')

    const mainTs = readFileSync(join(PROJECT_ROOT, 'src', 'main', 'index.ts'), 'utf8')
    expect(mainTs).toContain('Lucky(知否)')
    expect(mainTs).toContain('db:init')
    expect(mainTs).toContain('key:autoGetImageKey')
    expect(mainTs).toContain('lucky:checkUpdate')
    expect(mainTs).not.toContain('ai-provider')
    expect(mainTs).not.toContain('agent-hub')

    const appTsx = readFileSync(join(PROJECT_ROOT, 'src', 'renderer', 'src', 'App.tsx'), 'utf8')
    expect(appTsx).toContain('Lucky(知否)')
    expect(appTsx).toContain('autoGetDbKey')
    expect(appTsx).toContain('autoGetImageKey')
    expect(appTsx).toContain('checkUpdate')
    expect(appTsx).not.toContain('AgentHub')
    expect(appTsx).not.toContain('AIProvider')

    const rendererHtml = readFileSync(join(PROJECT_ROOT, 'src', 'renderer', 'index.html'), 'utf8')
    expect(rendererHtml).toContain(`<title>${APP_BRAND_NAME}</title>`)

    const readme = readFileSync(join(PROJECT_ROOT, 'README.md'), 'utf8')
    expect(readme).toContain(APP_BRAND_NAME)
    expect(readme).toContain('Wxw-Gu/TraceMemo')

    const notice = readFileSync(join(PROJECT_ROOT, 'NOTICE.md'), 'utf8')
    expect(notice).toContain('Wxw-Gu/TraceMemo')
  })
})
