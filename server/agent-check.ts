import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { build, type BuildFailure } from 'esbuild'
import type { Browser } from 'playwright-core'
import { buildGame } from '../shared/game-build'
import { ManifestError } from '../shared/community'
import type { GameBuild, ProjectRef } from '../shared/model'
import type { CheckInput, check } from '../runtime/preflight'
import type { Check } from './agent-tools'
import type { Storage } from './storage'
import { config } from './model-config'

export class PreviewUnavailable extends Error {}

async function launch() {
  const { chromium } = await import('playwright-core')
  const binary = ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync)
  // 仅继承启动系统浏览器所需的环境，不传递数据库连接或模型密钥。
  const env: Record<string, string> = {}
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'LANG',
  ]) {
    if (process.env[key]) env[key] = process.env[key]!
  }
  return chromium.launch({
    headless: true,
    chromiumSandbox: true,
    env,
    timeout: config.checkMs,
    ...(binary ? { executablePath: binary } : { channel: 'chrome' }),
  })
}

async function preview(db: Storage, project: ProjectRef, output: GameBuild, signal: AbortSignal) {
  const root = existsSync('public/preview-check.js') ? 'public' : 'dist'
  const deadline = AbortSignal.timeout(config.checkMs)
  const active = AbortSignal.any([signal, deadline])
  let browser: Browser | undefined
  const close = () => browser?.close().catch(() => {})
  const stop = () => void close()
  active.addEventListener('abort', stop, { once: true })
  try {
    const [script, runtime, rows] = await Promise.all([
      readFile(root + '/preview-check.js', 'utf8'),
      readFile(root + '/preview-runtime.js', 'utf8'),
      db.records(project),
    ])
    active.throwIfAborted()
    browser = await launch()
    active.throwIfAborted()
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    await context.route('**/*', (route) => route.abort())
    const page = await context.newPage()
    // 用内存页面给父文档分配独立站点，避免在空白页直接创建跨源沙箱。
    const origin = 'https://preview.invalid/'
    await page.route(
      origin,
      (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
      { times: 1 },
    )
    await page.goto(origin)
    await page.addScriptTag({ content: script })
    active.throwIfAborted()
    // 生成物只作为数据传入可信的预检脚本，由原有 sandbox iframe 加载。
    const input: CheckInput = {
      bundle: { ...output, runtime },
      ratio: project.aspectRatio,
      records: rows.map(({ collection, id, body }) => ({ collection, id, body })),
    }
    return await page.evaluate(
      (value) => (window as typeof window & { gameCheck: { check: typeof check } }).gameCheck.check(value),
      input,
    )
  } catch (cause) {
    signal.throwIfAborted()
    if (deadline.aborted && browser) return '启动超时，请检查页面渲染或数据加载。'
    throw new PreviewUnavailable('后台预检不可用，请检查服务端的 Chrome 或 Chromium 及预览运行时。', {
      cause,
    })
  } finally {
    active.removeEventListener('abort', stop)
    await close()
  }
}

export function projectCheck(db: Storage, project: ProjectRef): Check {
  return async (kind, files, signal) => {
    signal.throwIfAborted()
    let output: GameBuild
    try {
      output = await buildGame(files, build)
    } catch (error) {
      if (error instanceof ManifestError) return error.message
      const errors = (error as BuildFailure).errors
      if (!errors?.length) throw new PreviewUnavailable('后台编译器不可用，请检查 esbuild 安装。')
      return errors
        .map(({ text, location }) =>
          location ? `${location.file}:${location.line}:${location.column} ${text}` : text,
        )
        .join('\n')
        .slice(0, 2000)
    }
    signal.throwIfAborted()
    if (kind === 'preview') return preview(db, project, output, signal)
  }
}
