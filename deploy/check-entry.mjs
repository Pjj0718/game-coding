import assert from 'node:assert/strict'
import { isIPv4 } from 'node:net'

const ip = process.argv[2]
assert.ok(isIPv4(ip), '用法：node deploy/check-entry.mjs 公网IPv4')
const http = 'http://' + ip
const https = 'https://' + ip
const get = (url) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) })

for (const path of ['/', '/?game=pairs', '/?page=my-skills', '/game.svg']) {
  const response = await get(http + path)
  assert.equal(response.status, 308, http + path + ' 返回 ' + response.status)
  assert.equal(response.headers.get('location'), https + path)
  await response.body?.cancel()
}

const home = await get(https + '/')
assert.equal(home.status, 200)
assert.match(await home.text(), /<title>game coding/)
const missing = await get(http + '/.well-known/acme-challenge/missing-game-coding-probe')
assert.equal(missing.status, 404)
assert.equal(missing.headers.get('location'), null)
await missing.body?.cancel()
console.log('HTTP 跳转、分享参数、HTTPS 首页和证书验证路径通过')
