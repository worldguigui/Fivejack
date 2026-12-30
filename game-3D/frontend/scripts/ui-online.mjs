/**
 * 联机 UI 冒烟：Playwright 三浏览器上下文（房主/玩家/庄家）验证——
 * ① 开局后玩家页面免刷新自动进入发牌界面（/game）；
 * ② 第三轮（玩家操作阶段）庄家即可对已停牌手牌提前比点（无需揭自己的暗牌）。
 * 需后端 8080 与前端 5173 已启动。用法：node scripts/ui-online.mjs
 */
import { chromium } from 'playwright'

async function login(page, nickname) {
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  if ((await page.locator('.online-input').count()) > 0) {
    await page.locator('.online-input').first().fill(nickname)
    await page.getByRole('button', { name: /进入大厅/ }).click()
    await page.waitForURL(/lobby/, { timeout: 15000 })
  }
}

async function main() {
  const browser = await chromium.launch()
  const errors = []
  const ctxA = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const ctxB = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const ctxC = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const A = await ctxA.newPage()
  const B = await ctxB.newPage()
  const C = await ctxC.newPage()
  for (const p of [A, B, C]) {
    p.on('pageerror', (e) => errors.push(String(e)))
  }

  const fail = (msg) => {
    console.error(`✗ ${msg}`)
    process.exitCode = 1
  }
  const ok = (msg) => console.log(`✓ ${msg}`)

  // 1. 三人登录
  await login(A, '联机UI甲')
  await login(B, '联机UI乙')
  await login(C, '联机UI庄')
  ok('三人游客登录进入大厅')

  // 2. 甲建房（开庄家位）、乙加入玩家、丙加入庄家位
  await A.locator('input[type="checkbox"]').first().check()
  await A.getByRole('button', { name: /^创建$/ }).click()
  await A.waitForURL(/room/, { timeout: 15000 })
  await A.waitForTimeout(600)
  const roomId = (await A.locator('.rid').textContent()).trim()
  ok(`甲建房 ${roomId}（庄家位已开启）`)

  await B.locator('.online-input').first().fill(roomId)
  await B.getByRole('button', { name: '作为玩家' }).click()
  await B.getByRole('button', { name: /^加入$/ }).click()
  await B.waitForURL(/room/, { timeout: 15000 })
  ok('乙凭房号加入')

  await C.locator('.online-input').first().fill(roomId)
  await C.getByRole('button', { name: '作为庄家' }).click()
  await C.getByRole('button', { name: /^加入$/ }).click()
  await C.waitForURL(/room/, { timeout: 15000 })
  ok('丙以庄家身份加入')

  // 3. 甲开局 → 乙页面必须免刷新自动进入 /game 发牌界面
  await A.getByRole('button', { name: /开始游戏|再来一局/ }).click()
  await B.waitForURL(/game/, { timeout: 20000 })
  await B.waitForSelector('.own-hand', { timeout: 20000 })
  const handCount = await B.locator('.own-hand').count()
  if (B.url().includes('/game') && handCount >= 2) {
    ok(`开局后乙免刷新进入发牌界面（/game，${handCount} 组手牌）`)
  } else {
    fail(`乙未自动进入对局界面（url=${B.url()}，手牌 ${handCount} 组）`)
  }
  await A.waitForURL(/game/, { timeout: 20000 })
  await C.waitForURL(/game/, { timeout: 20000 })
  ok('甲、丙同样自动进入对局界面')

  // 4. 甲停牌一组 → 丙（庄家）页面出现"比点"按钮 → 点击完成提前比点
  await A.getByRole('button', { name: /停\s*牌/ }).first().click()
  await C.waitForSelector('button:has-text("比点")', { timeout: 20000 })
  ok('第三轮（玩家操作阶段）庄家页面即出现提前比点按钮')

  // 庄家自己的暗牌尚未揭开
  const dealerZoneText = await C.locator('.dealer-zone').textContent()
  if (dealerZoneText.includes('暗牌')) {
    ok('庄家未揭自己的暗牌即可比点')
  } else {
    fail(`庄家暗牌状态异常：${dealerZoneText.slice(0, 80)}`)
  }

  await C.locator('button:has-text("比点")').first().click()
  await C.waitForSelector('.outcome-tag', { timeout: 20000 })
  const tag = (await C.locator('.outcome-tag').first().textContent()).trim()
  ok(`提前比点完成，对手手牌出现结算标记：${tag}`)

  // 5. 玩家页面同步出现该组结算结果
  await B.waitForSelector('.outcome-tag', { timeout: 20000 })
  ok('玩家页面同步收到比点结果')

  // 6. 打完整局：甲、乙停掉各自剩余手牌 → 庄家揭暗牌并停牌 → 终局结算
  for (const p of [A, B]) {
    let guard = 0
    while ((await p.locator('.own-hand .hand-actions button:has-text("停牌")').count()) > 0
      && guard++ < 10) {
      await p.locator('.own-hand .hand-actions button:has-text("停牌")').first().click()
      await p.waitForTimeout(400)
    }
  }
  // 庄家暗牌已在全员结束操作时自动揭开；点击停牌即终局结算
  await C.getByRole('button', { name: '停牌 STAND' }).first().click()

  // 7. 统一结束页：庄家与玩家看到同一组按钮
  const settleButtons = 'button:has-text("再来一局（重新匹配）")'
  for (const [name, p] of [['甲', A], ['乙', B], ['庄丙', C]]) {
    await p.waitForSelector(settleButtons, { timeout: 60000 })
    if ((await p.getByRole('button', { name: '回到大厅' }).count()) > 0) {
      ok(`${name} 看到统一结束页（再来一局 + 回到大厅）`)
    } else {
      fail(`${name} 结束页缺少「回到大厅」`)
    }
  }

  // 8. 余额免刷新：玩家页面显示的筹码 == 服务端账号余额（balance.sync）
  const bToken = await B.evaluate(() => localStorage.getItem('fd-token'))
  const rec = await fetch(`http://localhost:8080/api/records?token=${bToken}`).then((r) => r.json())
  await B.waitForFunction(
    (bal) => document.body.textContent.includes(`筹码 ${bal}`),
    rec.balance,
    { timeout: 10000 },
  )
  ok(`玩家页面免刷新显示结算后余额 ${rec.balance}`)

  // 庄家页面免刷新显示本局盈亏（roundDelta，来自服务端结算）
  await C.waitForSelector('.game-header .chip', { timeout: 10000 })
  const dealerChip = await C.locator('.game-header .chip').allTextContents()
  if (dealerChip.some((t) => t.includes('庄家本局'))) {
    ok('庄家页面同步显示本局盈亏（庄家路径余额更新）')
  } else {
    fail(`庄家页面缺少盈亏同步：${dealerChip.join(' / ')}`)
  }

  // 9. 乙「回到大厅」：不进匹配队列，余额仍正确
  await B.getByRole('button', { name: '回到大厅' }).click()
  await B.waitForURL(/lobby/, { timeout: 15000 })
  await B.waitForFunction(
    (bal) => document.body.textContent.includes(`筹码 ${bal}`),
    rec.balance,
    { timeout: 10000 },
  )
  ok('乙返回大厅后余额仍正确（免刷新）')

  // 10. 丙（庄家）「再来一局」= 重新进入快速匹配（不在原房间重开）
  await C.getByRole('button', { name: '再来一局（重新匹配）' }).click()
  await C.waitForURL(/lobby/, { timeout: 15000 })
  await C.waitForSelector('button:has-text("取消")', { timeout: 15000 })
  const queuedText = await C.locator('.online-row').first().textContent()
  if (queuedText.includes('庄家')) {
    ok('庄家点击「再来一局」按庄家身份重新进入快速匹配')
  } else {
    fail(`重新匹配身份异常：${queuedText.slice(0, 60)}`)
  }
  await C.getByRole('button', { name: '取消' }).click()

  console.log(`页面错误: ${errors.length ? errors.join(' | ') : '无'}`)
  await browser.close()
  if (errors.length) process.exitCode = 2
}

main().catch((e) => {
  console.error('FAIL:', e)
  process.exit(1)
})
