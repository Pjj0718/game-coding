import assert from 'node:assert/strict'
import { finish, reply } from '../tests/fixture'
import { liveSession } from './live-session'

let injected = false,
  repaired = false
await liveSession(
  async (page) => {
    const prompt = page.locator('#home-prompt')
    await prompt.fill(
      '请做一个简约的双按钮计数器，显示整数 0，按钮文字为“加一”和“减一”。请用 useRecords 保存并使用第一个数值记录，初始不写入。',
    )
    await prompt.press('Enter')
    const frame = page.frameLocator('iframe[title="应用预览"]')
    await frame.getByText('加一', { exact: true }).click()
    await frame.getByText('1', { exact: true }).first().waitFor()
    assert(injected && repaired)
    await page.reload()
    await page.locator('.status.good').waitFor()
    await frame.getByText('1', { exact: true }).first().waitFor()
    await page.route('**/api/projects/*/generate', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: {"type":"error","text":"模拟模型断开"}\n\n',
      }),
    )
    await page.locator('.composer textarea').fill('请换成蓝色')
    await page.locator('.composer .send').click()
    await page.getByText('模拟模型断开').waitFor()
    await frame.getByText('1', { exact: true }).first().waitFor()
    assert.match(await page.locator('.artifact-head small').innerText(), /v1/)
    console.log('OK · 模拟无效草稿、真实编译错误、模型修复和重载保留数据，后续失败保留 v1')
  },
  (body) => {
    if (!injected && JSON.parse(body).project?.files) {
      injected = true
      return reply(
        ['write_file', { path: 'App.tsx', content: 'export default function App(){const = ;}' }],
        finish,
      )
    }
    if (JSON.parse(body).diagnostic) repaired = true
  },
)
