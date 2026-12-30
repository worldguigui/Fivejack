// 仅在本机测试服务执行，会创建临时游客、房间并完成结算。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const base = 'http://127.0.0.1:5174/fj-3d/'
const errors = []
const click = (page, text) => page.getByText(text, { exact: true }).first().click()
const snap = async (page, name) => {
  await page.waitForTimeout(550)
  await page.screenshot({ path: 'shots/' + name + '.png' })
}
async function enter(name) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text().slice(0, 100))
  })
  await page.goto(base)
  await page.locator('input').fill(name)
  await click(page, '进入大厅')
  await page.locator('.who strong').filter({ hasText: name }).waitFor()
  return page
}

try {
  const suffix = Date.now().toString().slice(-6)
  const [player, dealer] = await Promise.all([enter('客' + suffix), enter('庄' + suffix)])
  await snap(player, 'lobby')
  await player.locator('[type=checkbox]').check()
  await player.locator('section').filter({ hasText: '创建房间' }).getByText('4', { exact: true }).click()
  await click(player, '创建')
  const id = await player.locator('.rid').innerText()
  await dealer.getByPlaceholder('房号（6 位）').fill(id)
  await click(dealer, '作为庄家')
  await click(dealer, '加入')
  await player
    .locator('.seat-card:not(.off)')
    .getByText('庄' + suffix)
    .waitFor()
  await click(player, '开始游戏')
  await player.locator('.hand-strip button:enabled').first().waitFor()
  await player.locator('.hand-strip button').filter({ hasText: '×1' }).first().click()
  await player.locator('.moves .primary:enabled').waitFor()
  await snap(player, 'online')
  await snap(dealer, 'dealer')
  assert.equal(await dealer.locator('.own .card-inner.is-face').count(), 2)
  assert.equal(await player.locator('.at-seat:not(.own) .card-inner.is-face').count(), 0)
  const index = await player
    .locator('.hand-strip button')
    .evaluateAll((bs) => bs.findIndex((b) => b.ariaPressed === 'true'))
  await player.keyboard.press('h')
  await player.waitForTimeout(345)
  await player.screenshot({ path: 'shots/tap.png' })
  await player.locator('.own .card-inner').nth(2).waitFor()
  await snap(player, 'draw')
  await player.getByRole('button', { name: /^停牌/ }).click()
  await dealer.locator('.hand-strip button').nth(index).click()
  await dealer.getByRole('button', { name: '比点', exact: true }).click()
  await dealer
    .locator('.hand-strip button')
    .nth(index)
    .filter({ hasText: /胜|负|平/ })
    .waitFor()
  await snap(dealer, 'compare')
  while (await player.getByText('下一组', { exact: true }).isVisible()) {
    await click(player, '下一组')
    await player.getByRole('button', { name: /^停牌/ }).click()
    await player.locator('.hand-strip button:enabled').first().waitFor()
  }
  await dealer
    .locator('.moves')
    .getByText(/停牌|重新匹配/)
    .waitFor()
  if (await dealer.getByRole('button', { name: /^停牌/ }).isVisible()) {
    await dealer.getByRole('button', { name: /^停牌/ }).click()
  }
  await player.getByText('重新匹配', { exact: true }).waitFor()
  await snap(player, 'settled')
  assert.deepEqual(errors, [])
  console.log('真人庄家联机开局、暗牌、抽牌、停牌、比点与结算通过')
} catch (e) {
  for (const [i, ctx] of browser.contexts().entries()) {
    const page = ctx.pages()[0]
    console.log(i, await page.locator('body').innerText())
    await snap(page, 'error' + i)
  }
  throw e
} finally {
  await browser.close()
}
