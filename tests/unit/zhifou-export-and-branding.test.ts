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

import { renderZhifouExportPage as renderExportPage } from '../../src/main/zhifou-export'
import {
  readHtmlArchive,
  writeHtmlArchive,
  type HtmlExportArchive
} from '../../src/main/export-service'
import { isReadOnlyMode } from '../../src/main/services/read-only-mode'
import type { Message } from '../../src/shared/types'

const PROJECT_ROOT = resolve(__dirname, '../..')

describe('TraceMemo(知否) Mock 群聊 HTML 导出端到端校验', () => {
  it('能够读取模拟群聊数据并生成结构完整、含品牌标识的离线 HTML 档案', async () => {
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
      await writeFile(htmlPath, renderExportPage(fixture.conversation.name), 'utf8')

      const htmlStat = await stat(htmlPath)
      expect(htmlStat.size).toBeGreaterThan(2000)

      const htmlContent = await readFile(htmlPath, 'utf8')
      expect(htmlContent).toContain('<!doctype html>')
      expect(htmlContent).toContain(`<title>${fixture.conversation.name} - TraceMemo(知否)</title>`)
      expect(htmlContent).toContain('由 TraceMemo(知否) 纯离线导出')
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
      expect(roundTrip.conversations[0].name).toBe('产品研发交流群（模拟）')
      expect(roundTrip.messages).toHaveLength(4)
      expect(roundTrip.messages[0].name).toBe('林知微')
      expect(roundTrip.messages[0].content).toContain('离线 HTML 导出功能')
      expect(roundTrip.messages[1].exportMediaUrl).toBe('./media/architecture-diagram.png')
      expect(roundTrip.messages[2].exportMediaUrl).toBe('./media/spec.pdf')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('renderExportPage 渲染的 HTML 标题与页脚均包含 TraceMemo(知否)', () => {
    const html = renderExportPage('测试群聊')
    expect(html).toContain('<title>测试群聊 - TraceMemo(知否)</title>')
    expect(html).toContain('由 TraceMemo(知否) 纯离线导出')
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

  it('已彻底移除 AI / 云更新 / OCR / 语音识别等非核心依赖，并保留 Windows 原生微信 DLL', () => {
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

    for (const requiredDll of [
      'resources/key/win32/x64/wx_key.dll',
      'resources/wcdb/win32/x64/WCDB.dll',
      'resources/wcdb/win32/x64/wcdb_api.dll',
      'resources/wcdb/win32/x64/SDL2.dll',
      'resources/runtime/win32/vcruntime140.dll',
      'resources/runtime/win32/msvcp140.dll'
    ]) {
      expect(existsSync(join(PROJECT_ROOT, requiredDll))).toBe(true)
    }
  })
})
