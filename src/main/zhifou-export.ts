import { app, type BrowserWindow } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renderExportPage } from './export-html-template'
import {
  cancelExport,
  readHtmlArchive,
  revealExport,
  runExport,
  writeHtmlArchive,
  type HtmlExportArchive
} from './export-service'
import type { ExportRequest, ExportResult } from '../shared/export'

export const ZHIFOU_BRAND_NAME = 'TraceMemo(知否)'

const FOOTER_STYLE = `
.archive-footer {
  margin-top: 10px;
  padding: 8px 4px 2px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  border-top: 1px solid var(--border);
}
`

export function applyZhifouBrandingToHtml(html: string): string {
  let branded = html.replace(
    /<title>([^<]*) - 聊天记录<\/title>/,
    `<title>$1 - ${ZHIFOU_BRAND_NAME}</title>`
  )
  if (!branded.includes('.archive-footer')) {
    branded = branded.replace('</style>', `${FOOTER_STYLE}</style>`)
  }
  if (!branded.includes(`由 ${ZHIFOU_BRAND_NAME} 纯离线导出`)) {
    branded = branded.replace(
      '    </section>\n  </main>',
      `    </section>\n    <footer class="archive-footer">由 ${ZHIFOU_BRAND_NAME} 纯离线导出</footer>\n  </main>`
    )
  }
  return branded
}

export function renderZhifouExportPage(name: string): string {
  return applyZhifouBrandingToHtml(renderExportPage(name))
}

export function getZhifouDefaultExportRoot(): string {
  return join(app.getPath('documents'), ZHIFOU_BRAND_NAME, '导出')
}

export async function runZhifouHtmlExport(
  request: ExportRequest,
  win: BrowserWindow
): Promise<ExportResult> {
  const htmlOnlyRequest: ExportRequest = {
    ...request,
    format: 'html',
    outputDirectory: request.outputDirectory?.trim() || getZhifouDefaultExportRoot(),
    downloadOriginalMedia: false,
    includeVoiceTranscripts: false
  }
  const result = await runExport(htmlOnlyRequest, win)
  if (result.success && result.outputPath) {
    const htmlCandidate = result.outputPath.endsWith('.html')
      ? result.outputPath
      : join(result.outputPath, 'index.html')
    const fallbackCandidate = join(dirname(result.outputPath), 'index.html')
    const targetHtml = existsSync(htmlCandidate)
      ? htmlCandidate
      : existsSync(fallbackCandidate)
        ? fallbackCandidate
        : ''
    if (targetHtml) {
      const raw = await readFile(targetHtml, 'utf8')
      await writeFile(targetHtml, applyZhifouBrandingToHtml(raw), 'utf8')
    }
  }
  return result
}

export { cancelExport, readHtmlArchive, revealExport, writeHtmlArchive }
export type { HtmlExportArchive }
