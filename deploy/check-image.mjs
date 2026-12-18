// Piped to node in a disposable container, without network, secrets or live mounts.
import assert from 'node:assert/strict'
import { access, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStorage } from './server/storage.ts'
import { api } from './server/api.ts'

await access('dist/index.html')
await access('dist/preview-runtime.js')
await access('dist/preview-check.js')
await access('dist/skill-sky.svg')
await access('server/prompts/skill-matcher.md')
await access('server/prompts/platform.md')
await access('server/community.sql')
await access('examples/pairs/platform.json')
const directory = join(await mkdtemp(join(tmpdir(), 'game-coding-check-')), 'pg')
const db = await openStorage('', directory)
let player
try {
  const boot = await api(db).request('http://127.0.0.1/api/boot', {
    headers: { host: '127.0.0.1', 'x-forma': '1' },
  })
  assert.equal(boot.status, 200)
  assert.equal((await boot.json()).store, 'PGlite')
  assert.ok((await db.games.play('jump')).build?.code)
  assert.ok((await db.games.play('pairs')).build?.community?.boards.level)
  player = await db.games.player('check-reopen')
  const skill = await db.skills.get(player.id, 'pixel-art')
  await db.skills.change(player.id, skill.id, { action: 'add', revision: skill.revision })
  await db.skills.change(player.id, skill.id, {
    action: 'configure',
    revision: skill.revision,
    mode: 'manual',
    condition: skill.condition,
  })
} finally {
  await db.close()
}
const reopened = await openStorage('', directory)
try {
  assert.equal((await reopened.games.player('check-reopen')).id, player.id)
  const saved = await reopened.skills.list(player.id, true)
  assert.deepEqual(
    saved.map(({ id, mode }) => [id, mode]),
    [['pixel-art', 'manual']],
  )
  const visitor = await reopened.games.player('other-visitor')
  assert.deepEqual(await reopened.skills.list(visitor.id, true), [])
} finally {
  await reopened.close()
}
console.log('前端文件、API、游戏编译、PGlite 重开、Skill 配置持久化和访客隔离检查通过')
