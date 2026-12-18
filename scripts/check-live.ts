import { mkdirSync, writeFileSync } from 'node:fs'
import { liveSession } from './live-session'

await liveSession(async (page) => {
  mkdirSync('test-results', { recursive: true })
  const prompts = [
    '做一个简洁的图书清单，能添加书名、删除图书、显示总数，使用淡蓝风格。',
    '在标题旁加一个已读数量，允许标记单本书为已读。',
  ]
  for (const [i, prompt] of prompts.entries()) {
    const start = Date.now()
    const box = page.locator(i === 0 ? '#home-prompt' : '.composer textarea')
    const save = page.waitForResponse((r) => r.url().endsWith('/save') && r.ok())
    await box.fill(prompt)
    await box.press('Enter')
    const { files, summary, title, mode } = (await save).request().postDataJSON()
    await page.locator('.status.good').waitFor()
    writeFileSync(
      'test-results/book-' + (i + 1) + '.json',
      JSON.stringify({ files, summary, title, mode }, null, 2),
    )
    console.log(title, summary, Date.now() - start)
  }
})
