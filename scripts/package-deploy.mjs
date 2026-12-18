import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
// Package only build inputs and deployment files. Never walk local databases or generated output.
const files = [
  '.dockerignore',
  'Dockerfile',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'scripts/runtime.ts',
  'scripts/run-server.sh',
  'scripts/package-deploy.mjs',
  'examples/pairs/platform.json',
  'server/tokenizer/flash.json.gz',
  'server/tokenizer/LICENSE',
  'docs/部署方案.md',
]
function collect(dir, pattern) {
  if (lstatSync(dir).isSymbolicLink()) throw Error('不能打包链接 ' + dir)
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = dir + '/' + item.name
    if (item.name.startsWith('.') || path === 'public/preview-runtime.js') continue
    if (item.isSymbolicLink()) throw Error('不能打包链接 ' + path)
    if (item.isDirectory()) collect(path, pattern)
    else if (item.isFile() && pattern.test(item.name)) files.push(path)
  }
}
for (const dir of ['examples', 'runtime', 'server', 'shared', 'src', 'tests']) {
  collect(dir, /\.(ts|tsx|css|js|md|sql)$/)
}
collect('deploy', /\.(yaml|conf|mjs|service|timer)$/)
collect('public', /\.(webp|svg)$/)
const key = process.env.DEEPSEEK_API_KEY?.trim()
for (const path of files.sort()) {
  if (!lstatSync(path).isFile()) throw Error('只允许打包常规文件 ' + path)
  const data = readFileSync(path)
  if (key && data.includes(key)) throw Error('发现本机模型密钥，终止打包 ' + path)
  if (path.endsWith('.sh') && data.includes('\r')) throw Error('请把脚本换行设为 LF ' + path)
}
const root = 'test-results/releases'
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'game-coding-'))
const name = 'game-coding-deploy.tar.gz'
const archive = join(dir, name)
execFileSync('tar', ['-czf', archive, '--', ...files])
const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
writeFileSync(archive + '.sha256', hash + '  ' + name + '\n')
console.log(archive)
console.log(files.length + ' files, SHA256 ' + hash)
