import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => join(tmpdir(), `tracememo-zhifou-${name}`),
    getVersion: () => '2.7.1',
    setName: vi.fn()
  },
  BrowserWindow: vi.fn(),
  nativeImage: { createFromPath: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false }
}))

import {
  computeTopicMatches,
  filterMessagesByCleaningTopics,
  renderZhifouExportPage as renderExportPage
} from '../../src/main/zhifou-export'
import {
  readHtmlArchive,
  writeHtmlArchive,
  type HtmlExportArchive
} from '../../src/main/export-service'
import { isReadOnlyMode } from '../../src/main/services/read-only-mode'
import type { Message } from '../../src/shared/types'

const PROJECT_ROOT = resolve(__dirname, '../..')

describe('TraceMemo(知否) Mock 群聊 HTML 导出与数据清洗端到端校验', () => {
  it('能够读取模拟群聊数据并生成结构完整、含品牌标识与清洗面板的离线 HTML 档案', async () => {
    const fixturePath = join(PROJECT_ROOT, 'tests', 'fixtures', 'mock-group-chat.json')
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
      conversation: { id: string; name: string; type: 'group' }
      messages: Message[]
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'zhifou-export-test-'))
    try {
      const archive: HtmlExportArchive = {
        version: 2,
        name: fixture.conversation.name,
        exportedAt: '2025-12-05T08:30:00.000Z',
        conversations: [
          {
            id: fixture.conversation.id,
            name: fixture.conversation.name,
            type: 'group',
            messageCount: fixture.messages.length
          }
        ],
        messages: fixture.messages
      }

      await writeHtmlArchive(tempDir, archive)
      const htmlPath = join(tempDir, 'index.html')
      await writeFile(
        htmlPath,
        renderExportPage(fixture.conversation.name, {
          enabled: true,
          topics: ['电梯', '维保']
        }),
        'utf8'
      )

      const htmlStat = await stat(htmlPath)
      expect(htmlStat.size).toBeGreaterThan(2000)

      const htmlContent = await readFile(htmlPath, 'utf8')
      expect(htmlContent).toContain('<!doctype html>')
      expect(htmlContent).toContain(`<title>${fixture.conversation.name} - TraceMemo(知否)</title>`)
      expect(htmlContent).toContain('由 TraceMemo(知否) 纯离线导出')
      expect(htmlContent).toContain('zhifou-cleaning-panel')
      expect(htmlContent).toContain('电梯')
      expect(htmlContent).toContain('id="timeline"')
      expect(htmlContent).toContain('id="messages"')

      const dataJsPath = join(tempDir, 'data', 'messages.js')
      expect(existsSync(dataJsPath)).toBe(true)

      const roundTrip = await readHtmlArchive(
        tempDir,
        [
          {
            userMd5: fixture.conversation.id,
            name: fixture.conversation.name,
            type: 'group'
          }
        ],
        fixture.conversation.name
      )
      expect(roundTrip.conversations).toHaveLength(1)
      expect(roundTrip.messages).toHaveLength(4)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('数据清洗引擎在搜索/选择“电梯”时自动关联前后时间窗内的电梯现场图片', () => {
    const mockMessages: Message[] = [
      {
        id: 'm1',
        localId: 1,
        isSender: false,
        type: '文字',
        content: '早上好，今天天气不错',
        createTime: 1700000000,
        datetime: '2025-01-01 08:00:00',
        from: 'u1',
        name: '业主A'
      },
      {
        id: 'm2',
        localId: 2,
        isSender: false,
        type: '文字',
        content: '12栋电梯又故障停运了！',
        createTime: 1700003600,
        datetime: '2025-01-01 09:00:00',
        from: 'u2',
        name: '业主B'
      },
      {
        id: 'm3',
        localId: 3,
        isSender: false,
        type: '图片',
        content: '[图片]',
        createTime: 1700003645,
        datetime: '2025-01-01 09:00:45',
        from: 'u2',
        name: '业主B',
        exportMediaUrl: './media/elevator-broken.jpg'
      },
      {
        id: 'm4',
        localId: 4,
        isSender: false,
        type: '图片',
        content: '[图片]',
        createTime: 1700010000,
        datetime: '2025-01-01 10:46:40',
        from: 'u3',
        name: '业主C',
        exportMediaUrl: './media/lunch.jpg'
      }
    ]

    const match = computeTopicMatches(mockMessages, '电梯', 300)
    expect(match.textCount).toBe(1)
    expect(match.mediaCount).toBe(1)
    expect(match.totalCount).toBe(2)
    expect(match.matchedIndices).toEqual([1, 2])

    const cleaned = filterMessagesByCleaningTopics(mockMessages, {
      enabled: true,
      topics: ['电梯'],
      onlyMatched: true,
      contextWindowSec: 300
    })
    expect(cleaned.map((m) => m.id)).toEqual(['m2', 'm3'])
  })
})

describe('TraceMemo(知否) 品牌定制、纯离线与只读安全校验', () => {
  it('始终处于严格只读模式', () => {
    expect(isReadOnlyMode()).toBe(true)
  })

  it('所有用户可见入口与打包配置均已更名为 TraceMemo(知否) 且保持 ASCII 工程安全名', () => {
    const rendererHtml = readFileSync(join(PROJECT_ROOT, 'src/renderer/index.html'), 'utf8')
    const rootHtml = readFileSync(join(PROJECT_ROOT, 'index.html'), 'utf8')
    const mainIndex = readFileSync(join(PROJECT_ROOT, 'src/main/index.ts'), 'utf8')
    const appTsx = readFileSync(join(PROJECT_ROOT, 'src/renderer/src/App.tsx'), 'utf8')
    const winBuilder = readFileSync(join(PROJECT_ROOT, 'electron-builder.win.yml'), 'utf8')

    expect(rendererHtml).toContain('<title>TraceMemo(知否)</title>')
    expect(rootHtml).toContain('<title>TraceMemo(知否)</title>')
    expect(mainIndex).toContain("APP_DISPLAY_NAME = 'TraceMemo(知否)'")
    expect(appTsx).toContain("APP_BRAND_NAME = 'TraceMemo(知否)'")

    expect(winBuilder).toContain('productName: TraceMemo(知否)')
    expect(winBuilder).toContain('shortcutName: TraceMemo(知否)')
    expect(winBuilder).toContain('uninstallDisplayName: TraceMemo(知否)')
    expect(winBuilder).toContain('appId: com.zhifou.tracememo')
    expect(winBuilder).toContain('executableName: TraceMemo')
  })

  it('已彻底移除 AI / 云更新 / OCR / 语音识别等非核心依赖，并保留 Windows 原生微信 DLL 与自定义知否图标', () => {
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }

    for (const forbidden of [
      'openai',
      'electron-updater',
      'sherpa-onnx-node',
      'sherpa-onnx-win-x64',
      '@napi-rs/system-ocr',
      'wrangler'
    ]) {
      expect(allDeps[forbidden]).toBeUndefined()
    }

    for (const requiredFile of [
      'build/zhifou-icon.b64',
      'resources/key/win32/x64/wx_key.dll',
      'resources/wcdb/win32/x64/WCDB.dll',
      'resources/wcdb/win32/x64/wcdb_api.dll',
      'resources/wcdb/win32/x64/SDL2.dll',
      'resources/runtime/win32/vcruntime140.dll',
      'resources/runtime/win32/msvcp140.dll'
    ]) {
      expect(existsSync(join(PROJECT_ROOT, requiredFile))).toBe(true)
    }
  })
})
