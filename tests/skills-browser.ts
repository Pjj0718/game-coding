import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { api } from '../server/api'
import { openStorage } from '../server/storage'
import { reply, finish, write, isDecision, startExecution } from './fixture'
import type { SkillInstruction } from '../shared/skills'

const db = await openStorage('', 'memory://')
const contexts: {
  request: string
  availableSkills?: { id: number; condition: string }[]
  skills?: SkillInstruction[]
}[] = []
const app = api(db, async (_url, init) => {
  if (isDecision(init)) return reply(startExecution)
  const context = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
  const toolNames = JSON.parse(String(init?.body)).tools.map(
    (entry: { function: { name: string } }) => entry.function.name,
  )
  assert.equal(toolNames.includes('select_skills'), !!context.availableSkills?.length)
  contexts.push(context)
  if (context.availableSkills) return reply(['select_skills', { ids: contexts.length === 1 ? [1] : [] }])
  if (context.request === '修改标题')
    return reply(['edit_file', { path: 'App.tsx', before: '测试', after: '新标题' }], finish)
  return reply(write, finish)
})
app.use('/*', serveStatic({ root: process.env.TEST_BUILD || './dist' }))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
await new Promise((r) => server.once('listening', r))
const addr = server.address()
if (!addr || typeof addr === 'string') throw Error('test server not listening')
const origin = 'http://127.0.0.1:' + addr.port
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(12000)
const root = 'test-results/game/'
mkdirSync(root, { recursive: true })
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
const shot = (name: string) => page.screenshot({ path: root + 'skill-' + name + '.png' })
const button = (name: string) => page.getByRole('button', { name, exact: true })
const item = (name: string) => page.getByRole('article', { name, exact: true })
const pixel = item('像素美术指南')
const jump = item('跳跃手感调校')
const dialog = page.getByRole('dialog')
const cond = '制作复古像素角色时，保持 8 位风格。'
const setSize = (width: number, height = 820) => page.setViewportSize({ width, height })
async function checkTools(selector: string) {
  await page.locator(selector).waitFor()
  const sizes = await page.locator(selector).evaluate((el) => [el.clientWidth, el.scrollWidth])
  assert(sizes[0] + 1 >= sizes[1], page.viewportSize()?.width + 'px tools overflow ' + sizes.join('/'))
}
try {
  await page.goto(origin)
  await button('Skill 广场').click()
  await pixel.waitFor()
  assert.equal(await page.locator('.skill-card').count(), 6)
  await shot('plaza')
  await button('数据存档').click()
  assert.equal(await page.locator('.skill-card').count(), 1)
  await button('全部').click()
  await page.getByPlaceholder('搜索 Skill').fill('像素')
  assert.equal(await page.locator('.skill-card').count(), 1)
  await button('清空搜索').click()
  await pixel.getByText('查看指令').click()
  await dialog.getByText(/平滑插值/).waitFor()
  await button('添加到我的 Skill').click()
  await pixel.getByText('已添加').waitFor()
  await jump.getByText('添加', { exact: true }).click()
  await jump.getByText('已添加').waitFor()
  await button('我的 Skill').click()
  await jump.getByText('手动').click()
  await jump.locator('button[aria-pressed=true]').filter({ hasText: '手动' }).waitFor()
  await pixel.getByText('设置').click()
  await dialog.locator('textarea').fill('测试')
  await button('恢复默认').click()
  assert.match(await dialog.locator('textarea').inputValue(), /像素/)
  await dialog.locator('textarea').fill(cond)
  await shot('settings')
  await button('保存设置').click()
  await pixel.getByText(cond).waitFor()
  await page.reload()
  await pixel.getByText(cond).waitFor()
  await jump.getByText(/仅本次需求/).waitFor()
  await shot('library')
  assert.equal(await page.locator('.skill-card').count(), 2)
  await page.keyboard.press('ArrowDown')
  assert.equal(page.url(), origin + '/?page=my-skills')
  const guest = await browser.newPage({ viewport: { width: 375, height: 760 } })
  guest.setDefaultTimeout(9000)
  await guest.goto(origin + '/?page=my-skills')
  await guest.getByText('还没有添加 Skill').waitFor()
  await guest.getByText('去 Skill 广场').click()
  await guest.locator('.skill-card').first().waitFor()
  await guest.screenshot({ path: root + 'skill-mobile.png' })
  await guest.getByRole('button', { name: '打开搜索' }).click()
  await guest.getByPlaceholder('搜索 Skill').fill('连击')
  assert.equal(await guest.locator('.skill-card').count(), 1)
  await guest.close()
  console.log('OK · 广场详情、搜索分类、加入、触发方式、条件、重载、移动端、访客隔离')
  await button('创作游戏').click()
  await button('选择 Skill').click()
  await dialog.getByText(cond, { exact: false }).waitFor()
  const projectID = new URL(page.url()).searchParams.get('project')
  const denied = await page.request.post(origin + '/api/projects/' + projectID + '/generate', {
    headers: { 'x-forma': '1' },
    data: { prompt: '不应进入模型', revision: 0, skills: [{ id: 'combo', revision: 1 }] },
  })
  assert.equal(denied.status(), 409)
  assert.equal(contexts.length, 0)
  const opened = page.waitForEvent('popup')
  await dialog.getByText('管理我的 Skill').click()
  const management = await opened
  management.setDefaultTimeout(9000)
  const changed = '制作 8 位风格的像素角色时。'
  const managedPixel = management.getByRole('article', { name: '像素美术指南' })
  await managedPixel.getByText('设置').click()
  await management.getByLabel('自动触发条件').fill(changed)
  await management.getByText('保存设置').click()
  await managedPixel.getByText(changed).waitFor()
  await management.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await dialog.getByText(changed, { exact: false }).waitFor()
  await dialog.getByLabel('跳跃手感调校').check()
  await shot('picker')
  await button('完成').click()
  await page.locator('.skill-chips').getByText('跳跃手感调校').waitFor()
  for (const width of [320, 340, 360, 375, 390, 410, 430, 440, 455, 484, 760, 870, 1051, 1280, 1440]) {
    await setSize(width)
    await checkTools('.composer .compose-tools')
    if (width === 360 || width === 1440) await shot('coding-' + width)
  }
  await page.getByLabel('输入需求').fill('给我一个像素风角色的平台跳跃游戏')
  await page.locator('.composer .send').click()
  const frame = page.frameLocator('iframe[title="应用预览"]')
  await frame.getByText('测试').waitFor()
  assert.equal(contexts.length, 2)
  assert.deepEqual(
    contexts[0].availableSkills?.map((s) => s.condition),
    [changed],
  )
  assert(!contexts[0].skills)
  assert(!contexts[1].availableSkills)
  assert.deepEqual(
    contexts[1].skills?.map((s) => s.mode),
    ['manual', 'auto'],
  )
  assert.equal(await page.locator('.skill-chips').count(), 0)
  await page.locator('.activity').first().click()
  await page.getByText('自动触发 Skill · 像素美术指南', { exact: true }).waitFor()
  await page.getByText('手动选用 Skill · 跳跃手感调校', { exact: true }).waitFor()
  await page.getByLabel('输入需求').fill('修改标题')
  await page.locator('.composer .send').click()
  await frame.getByText('新标题').waitFor()
  assert.equal(contexts.length, 4)
  assert(!contexts[2].skills && !contexts[3].skills && !contexts[3].availableSkills)
  assert.equal(contexts[2].availableSkills?.length, 1)
  console.log('OK · Coding 手动选择、按需触发、预览、步骤记录、下一次需求不沿用手动选择')
  await page.locator('.project-name').click()
  await button('新建').click()
  await page.locator('.new-composer .skill-picker').click()
  await dialog.getByLabel('跳跃手感调校').check()
  await button('完成').click()
  await page.locator('.new-composer .skill-chips').waitFor()
  for (const width of [320, 340, 360, 375, 390, 410, 430, 440, 455, 484, 760, 1440]) {
    await setSize(width)
    await checkTools('.new-composer .compose-tools')
    if (width === 390) await shot('new-390')
  }
  await page.locator('.new-composer textarea').fill('做一款新的跳跃游戏')
  await button('开始生成').click()
  await frame.getByText('测试').waitFor()
  assert.equal(contexts.length, 6)
  assert.deepEqual(
    contexts[5].skills?.map((s) => s.mode),
    ['manual'],
  )
  await button('返回首页').click()
  await button('我的').click()
  await page.locator('.gc-user').getByText('我的 Skill').click()
  await pixel.getByText('设置').click()
  await button('移除').click()
  await button('取消').click()
  await button('移除').click()
  await button('确认移除').click()
  await pixel.waitFor({ state: 'detached' })
  await page.reload()
  await jump.waitFor()
  assert.equal(await pixel.count(), 0)
  assert.deepEqual(errors, [])
  console.log('OK · 从我的作品进入管理、移除确认、刷新生效')
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-600))
  await shot('error')
  throw e
} finally {
  await browser.close()
  server.close()
  await db.close()
}
