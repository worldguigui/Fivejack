import { chromium } from 'playwright'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 200)))
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)))

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
await page.getByRole('button', { name: '2', exact: true }).click()
await page.getByRole('button', { name: /入\s*局/ }).click()
await page.waitForTimeout(5000)

const dump = (label) =>
  page.evaluate((l) => {
    const s = window.__fd.getState()
    return {
      label: l,
      busy: s.busy,
      selectedId: s.selectedId,
      phase: s.view?.phase,
      handStatus: s.display?.hands.map((h) => `${h.id}:${h.status}`),
      tickerTail: s.ticker.slice(-3).map((t) => t.text),
    }
  }, label)

console.log(JSON.stringify(await dump('before-stand'), null, 1))

const btn = page.getByRole('button', { name: /停\s*牌/ })
console.log('stand button count:', await btn.count(), 'enabled:', await btn.isEnabled())
const box = await btn.boundingBox()
console.log('button box:', box)

// 检查按钮中心点命中的元素
const hitEl = await page.evaluate(([x, y]) => {
  const el = document.elementFromPoint(x, y)
  return el ? `${el.tagName}.${el.className}`.slice(0, 100) : 'null'
}, [box.x + box.width / 2, box.y + box.height / 2])
console.log('element at button center:', hitEl)

await btn.click()
await page.waitForTimeout(900)
console.log(JSON.stringify(await dump('after-stand-1'), null, 1))
await browser.close()
