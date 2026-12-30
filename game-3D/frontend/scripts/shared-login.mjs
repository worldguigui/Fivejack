// 在同一来源挂载已构建的 2D 静态资源。真实 API 与 WebSocket 均走 Vite 的 /fj/ 代理。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { startDualServer } from './dual-server.mjs'
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const server = await startDualServer()
const { base } = server
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const nick = '两版' + Date.now().toString().slice(-6)
  await page.goto(base + '/fj/')
  await page.getByPlaceholder(/昵称/).fill(nick)
  await page.getByText('进入大厅', { exact: true }).click()
  const verify = async () => {
    await page.locator('.who strong').filter({ hasText: nick }).waitFor()
    await page.locator('.badge-off').waitFor({ state: 'hidden' })
    return page.evaluate(() => localStorage.getItem('fd-token'))
  }
  const token = await verify()
  assert.ok(token)
  for (const prefix of ['/fj-3d/', '/fj/', '/fj-3d/']) {
    await page.goto(base + prefix)
    assert.ok(token === (await verify()), '切换后凭证不一致')
  }
  await page.getByText('单人练习', { exact: true }).click()
  await page.getByText('开始游戏', { exact: true }).click()
  await page.locator('.hand-strip button:enabled').first().waitFor()
  await page.locator('.hand-strip button').filter({ hasText: '×1' }).first().click()
  await page.evaluate(() => {
    const audio = window.__fdAudio
    const play = audio.play.bind(audio)
    window.beats = []
    audio.play = (name, opts) => {
      window.beats.push([name, performance.now()])
      play(name, opts)
    }
  })
  await page.keyboard.press('h')
  await page.locator('.own .card-inner').nth(2).waitFor()
  await page.getByRole('button', { name: /^停牌/ }).click()
  await page.locator('.hand-strip button:enabled').first().waitFor()
  const sounds = await page.evaluate(() => window.beats)
  const beats = sounds.filter(([name]) => ['knock', 'draw', 'sweep', 'stamp'].includes(name))
  assert.deepEqual(
    beats.map((b) => b[0]),
    ['knock', 'knock', 'draw', 'sweep', 'stamp'],
  )
  const gap = beats[2][1] - beats[1][1]
  assert.ok(gap > 770 && gap < 1100)
  console.log(
    '跨版凭证一致，敲击间隔 %d ms，第二次敲击到抽牌 %d ms',
    Math.round(beats[1][1] - beats[0][1]),
    Math.round(gap),
  )
  await page.getByRole('button', { name: '返回大厅' }).click()
  await verify()
  const other = await page.context().newPage()
  await other.goto(base + '/fj/')
  await other.locator('.who strong').filter({ hasText: nick }).waitFor()
  await page.locator('.login-tabs').waitFor()
  assert.ok(token === (await other.evaluate(() => localStorage.getItem('fd-token'))))
  await page.goto(base + '/fj-3d/')
  await page.locator('.who strong').filter({ hasText: nick }).waitFor()
  await other.locator('.login-tabs').waitFor()
  await page.getByText('单人练习', { exact: true }).click()
  await page.getByText('开始游戏', { exact: true }).waitFor()
  console.log('两版切换窗口后，新窗口继续使用已登录身份')
} finally {
  await browser.close()
  await server.close()
}
