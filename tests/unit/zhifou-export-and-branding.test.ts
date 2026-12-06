import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => join('/tmp', `miya-zhifou-test-${name}`),
    getVersion: () => '2.8.2',
    getLocale: () => 'zh-CN',
    setName: vi.fn()
  },
  BrowserWindow: vi.fn(),
  clipboard: { readText: vi.fn(() => '') },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  nativeImage: { createFromPath: vi.fn(), createFromBuffer: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() }
}))

import {
  DEFAULT_CLEANING_TOPICS,
  DEFAULT_EXCLUDE_KEYWORDS,
  ZHIFOU_BRAND_NAME,
  applyZhifouBrandingToHtml,
  renderZhifouExportPage
} from '../../src/main/zhifou-export'
import { APP_BRAND_NAME, APP_SHORT_NAME } from '../../src/shared/lucky-evidence'

const PROJECT_ROOT = resolve(__dirname, '../..')

describe('Miya(知否) 品牌更名、Windows 双应用隔离与原生微信直连校验', () => {
  it('所有产品配置、打包清单、CI 与文档统一更名为 Miya(知否) 且彻底隔离 Lucky(知否)', () => {
    expect(APP_BRAND_NAME).toBe('Miya(知否)')
    expect(APP_SHORT_NAME).toBe('Miya-Zhifou')
    expect(ZHIFOU_BRAND_NAME).toBe('Miya(知否)')

    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      name: string
      version: string
      productName: string
      description: string
    }
    // wcdb_api.dll InitProtection 校验 package.json name 含 tracememo，对外品牌保持 Miya(知否)
    expect(pkg.name).toBe('tracememo-zhifou')
    expect(pkg.version).toBe('2.8.3')
    expect(pkg.productName).toBe('Miya(知否)')
    expect(pkg.description).toContain('Miya(知否)')
    expect(pkg.description).not.toContain('Lucky')

    const builderYml = readFileSync(join(PROJECT_ROOT, 'electron-builder.win.yml'), 'utf8')
    expect(builderYml).toContain('appId: com.miya.zhifou')
    expect(builderYml).toContain('productName: Miya(知否)')
    expect(builderYml).toContain('perMachine: false')
    // wcdb_api.dll InitProtection 校验宿主进程名为 TraceMemo.exe，安装与快捷方式保持 Miya(知否)
    expect(builderYml).toContain('executableName: TraceMemo')
    expect(builderYml).toContain('artifactName: Miya-${version}-win-x64-setup.${ext}')
    expect(builderYml).toContain('artifactName: Miya-${version}-win-x64-portable.${ext}')
    expect(builderYml).toContain('key/win32/x64/**')
    expect(builderYml).toContain('wcdb/win32/x64/**')
    expect(builderYml).not.toContain('Lucky')
    expect(builderYml).not.toContain('com.lucky.zhifou')

    const afterPack = readFileSync(join(PROJECT_ROOT, 'scripts', 'after-pack.cjs'), 'utf8')
    expect(afterPack).toContain('wx_key.dll')
    expect(afterPack).toContain('WCDB.dll')
    expect(afterPack).toContain('TraceMemo.exe')
    expect(afterPack).toContain('--miya-smoke-test')
    expect(afterPack).toContain("report.brand !== 'Miya(知否)'")

    const releasePs1 = readFileSync(
      join(PROJECT_ROOT, 'scripts', 'ci', 'verify-and-release.ps1'),
      'utf8'
    )
    expect(releasePs1).toContain('Miya-$version-win-x64-setup.exe')
    expect(releasePs1).toContain('Miya-$version-win-x64-portable.exe')
    expect(releasePs1).toContain('Miya(知否)')
    expect(releasePs1).not.toContain('Lucky')

    const workflowYml = readFileSync(
      join(PROJECT_ROOT, '.github', 'workflows', 'build-win-zhifou.yml'),
      'utf8'
    )
    expect(workflowYml).toContain('Miya(知否)')
    expect(workflowYml).toContain('dist/Miya-*-win-x64-setup.exe')
    expect(workflowYml).toContain('dist/Miya-*-win-x64-portable.exe')
    expect(workflowYml).not.toContain('Lucky')

    const mainTs = readFileSync(join(PROJECT_ROOT, 'src', 'main', 'index.ts'), 'utf8')
    expect(mainTs).toContain('com.miya.zhifou')
    expect(mainTs).toContain('./key-service-win')
    expect(mainTs).toContain('./wechat-db')
    expect(mainTs).toContain('./zhifou-export')
    expect(mainTs).toContain('./lucky-updater')
    expect(mainTs).not.toContain('lucky-importer')

    const preloadTs = readFileSync(join(PROJECT_ROOT, 'src', 'preload', 'index.ts'), 'utf8')
    expect(preloadTs).toContain('key:autoGetDbKey')
    expect(preloadTs).toContain('key:autoGetImageKey')
    expect(preloadTs).toContain('db:getGroupChats')
    expect(preloadTs).toContain('export:start')
    expect(preloadTs).toContain('updater:check')

    const appTsx = readFileSync(join(PROJECT_ROOT, 'src', 'renderer', 'src', 'App.tsx'), 'utf8')
    expect(appTsx).toContain('APP_BRAND_NAME')
    expect(appTsx).toContain('一键获取数据库密钥')
    expect(appTsx).toContain('一键获取图片密钥')
    expect(appTsx).toContain('仅同发送人 2 分钟强关联')
    expect(appTsx).toContain('允许跨发送人时间窗关联')
    expect(appTsx).toContain('导出离线 HTML')
    expect(appTsx).toContain('立即更新')
    expect(appTsx).not.toContain('Lucky(知否)')

    const rootHtml = readFileSync(join(PROJECT_ROOT, 'index.html'), 'utf8')
    const rendererHtml = readFileSync(join(PROJECT_ROOT, 'src', 'renderer', 'index.html'), 'utf8')
    expect(rootHtml).toContain('<title>Miya(知否)</title>')
    expect(rendererHtml).toContain('<title>Miya(知否)</title>')

    const readme = readFileSync(join(PROJECT_ROOT, 'README.md'), 'utf8')
    expect(readme).toContain('Miya(知否)')
    expect(readme).toContain('Wxw-Gu/TraceMemo')
    expect(readme).not.toContain('Lucky(知否)')
    expect(readme).not.toContain('TraceMemo(知否)')

    const notice = readFileSync(join(PROJECT_ROOT, 'NOTICE.md'), 'utf8')
    expect(notice).toContain('Miya(知否)')
    expect(notice).toContain('Wxw-Gu/TraceMemo')
    expect(notice).not.toContain('Lucky(知否)')

    // 保留原生微信 DLL 与知否自定义图标
    expect(existsSync(join(PROJECT_ROOT, 'resources', 'key', 'win32', 'x64', 'wx_key.dll'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'resources', 'wcdb', 'win32', 'x64', 'WCDB.dll'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'resources', 'wcdb', 'win32', 'x64', 'wcdb_api.dll'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'resources', 'wcdb', 'win32', 'x64', 'SDL2.dll'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'build', 'icon.ico'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'build', 'icon.png'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'resources', 'icon.png'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'build', 'zhifou-icon.b64'))).toBe(true)
  })
})

describe('Miya(知否) 离线静态 HTML 导出页面与内嵌脚本语法校验', () => {
  it('导出页面包含 Miya(知否) 品牌、零外部 CDN、可折叠海报核对区与单图隐藏/屏蔽脚本且语法有效', () => {
    const html = renderZhifouExportPage('山语城12栋业主群', {
      enabled: true,
      topics: DEFAULT_CLEANING_TOPICS,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      contextWindowSec: 120,
      sameSenderContextOnly: true
    })

    expect(html).toContain('<title>山语城12栋业主群 - Miya(知否)</title>')
    expect(html).toContain('由 Miya(知否) 纯离线导出')
    expect(html).toContain('已过滤疑似海报核对区')
    expect(html).toContain('隐藏此图')
    expect(html).toContain('屏蔽此人图片')
    expect(html).toContain('移回主视图')
    expect(html).toContain('一键恢复全部隐藏与屏蔽')
    expect(html).toContain('仅同发送人 ±2 分钟：开')
    expect(html).toContain('miya_zhifou_filter_v1::')
    expect(html).toContain('localStorage')
    expect(html).not.toMatch(/<(?:script|link)[^>]+https?:\/\//i)
    expect(html).not.toContain('Lucky(知否)')

    const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    expect(scriptMatches.length).toBeGreaterThan(0)
    for (const m of scriptMatches) {
      expect(() => new Function(m[1])).not.toThrow()
    }

    // applyZhifouBrandingToHtml 幂等性校验
    const reapplied = applyZhifouBrandingToHtml(html, {
      enabled: true,
      topics: DEFAULT_CLEANING_TOPICS
    })
    expect(reapplied).toBe(html)
  })
})
