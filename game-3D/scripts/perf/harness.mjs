/**
 * 性能测量共享工具（perf-harness）：
 * - CDP Performance.getMetrics（JSHeap / Nodes / JSEventListeners / Layout / RecalcStyle / Script 时长）
 * - 注入式 FPS 计数（rAF 帧率）、longtask 观察器
 * - AudioContext / AudioBufferSourceNode / WebSocket 创建计数（泄漏探测）
 * 全部指标只做同环境前后对照，不做跨浏览器横向比较。
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('../../frontend/node_modules/playwright')

export { chromium }

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 注入到页面加载前的探针：longtask / FPS / 音频与 WS 创建计数 / React commit 计数。 */
export const INIT_PROBE = `
(() => {
  window.__probe = { audioCtx: 0, srcCreated: 0, srcStarted: 0, wsCreated: 0, frames: 0, reactCommits: 0 }
  // React DevTools 协议钩子：生产构建下 React 也会调用 onCommitFiberRoot（每次根提交一次）
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberRoot: () => { window.__probe.reactCommits++ },
    onCommitFiberUnmount: () => {},
  }
  const OrigAC = window.AudioContext
  if (OrigAC) {
    window.AudioContext = class extends OrigAC {
      constructor(...a) { super(...a); window.__probe.audioCtx++ }
    }
    const proto = OrigAC.prototype
    const origCBS = proto.createBufferSource
    if (origCBS) {
      proto.createBufferSource = function (...a) {
        const node = origCBS.apply(this, a)
        window.__probe.srcCreated++
        const origStart = node.start.bind(node)
        node.start = (...s) => { window.__probe.srcStarted++; return origStart(...s) }
        return node
      }
    }
  }
  const OWS = window.WebSocket
  if (OWS) {
    window.WebSocket = class extends OWS {
      constructor(...a) { super(...a); window.__probe.wsCreated++ }
    }
  }
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__probe.longTasks = (window.__probe.longTasks ?? 0) + 1
    window.__probe.longTaskMs = (window.__probe.longTaskMs ?? 0) + list.getEntries().reduce((s, e) => s + e.duration, 0)
  }).observe({ entryTypes: ['longtask'] })
  const loop = () => { window.__probe.frames++; requestAnimationFrame(loop) }
  requestAnimationFrame(loop)
})()
`

/** 打开带探针的页面 + CDP 会话。 */
export async function openPage(browser, { url, viewport = { width: 1440, height: 860 } } = {}) {
  const context = await browser.newContext({ viewport })
  await context.addInitScript(INIT_PROBE)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  if (url) await page.goto(url, { waitUntil: 'networkidle' })
  return { context, page, cdp }
}

/** 读取 CDP 性能指标快照（只保留关心的键）。 */
export async function metrics(cdp) {
  const { metrics: all } = await cdp.send('Performance.getMetrics')
  const keep = [
    'JSHeapUsedSize', 'JSHeapTotalSize', 'Nodes', 'JSEventListeners',
    'LayoutCount', 'RecalcStyleCount', 'LayoutDuration', 'RecalcStyleDuration',
    'ScriptDuration', 'TaskDuration',
  ]
  const out = {}
  for (const m of all) if (keep.includes(m.name)) out[m.name] = m.value
  return out
}

/** 计算两个快照的差值。 */
export function metricDelta(a, b) {
  const out = {}
  for (const k of Object.keys(a)) out[k] = +(b[k] - a[k]).toFixed(2)
  return out
}

/** 页面内探针状态。 */
export async function probe(page) {
  return page.evaluate(() => ({ ...window.__probe, canvases: document.querySelectorAll('canvas').length }))
}

/** 游客登录（真实后端或 mock 登录接口均可）。 */
export async function loginAs(page, app, nickname) {
  await page.goto(new URL('/', app).toString(), { waitUntil: 'networkidle' })
  // 已带 token 时路由直接跳大厅
  if (!page.url().includes('/lobby')) {
    const hasInput = await page.locator('.online-input').count()
    if (hasInput > 0) {
      await page.locator('.online-input').first().fill(nickname)
      await page.locator('.btn-gold').first().click()
      await page.waitForURL('**/lobby', { timeout: 10000 })
    }
  }
}

/** 练习模式开局（UI 路径）并等待发牌回放完成。 */
export async function startPractice(page, handCount) {
  await page.goto(new URL('/practice', page.url()).toString(), { waitUntil: 'networkidle' })
  await page.waitForTimeout(600)
  const overlay = await page.locator('.start-panel').count()
  if (overlay > 0) {
    await page.locator('.hand-count-picker .count-chip', { hasText: String(handCount) }).first().click()
    await page.locator('.btn-start').click()
  }
  await page.waitForFunction(
    (n) => {
      const s = window.__fd.getState()
      return s.view && s.display && s.display.hands.length === n && !s.busy
    },
    handCount,
    // headless SwiftShader 下基线版（pixi 恒定渲染）回放显著变慢，放宽到 3 分钟
    { timeout: 180000 },
  )
}

/** 全部手牌停牌（循环等待回放间隙）。 */
export async function standAll(page, timeout = 120000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const st = await page.evaluate(() => {
      const s = window.__fd.getState()
      return { phase: s.view?.phase, playing: s.display?.hands.filter((h) => h.status === 'PLAYING').length ?? 0, busy: s.busy }
    })
    if (st.phase === 'SETTLED') return
    if (st.playing > 0 && !st.busy) {
      const btn = page.getByRole('button', { name: /停\s*牌/ })
      if (await btn.isEnabled().catch(() => false)) await btn.click()
    }
    await sleep(350)
  }
  throw new Error('standAll 超时')
}

/** 等待对局结算完成（权威快照 + 回放排空）。 */
export async function waitSettled(page, timeout = 180000) {
  await page.waitForFunction(
    () => {
      const s = window.__fd.getState()
      return s.view?.phase === 'SETTLED' && !s.busy
    },
    null,
    { timeout },
  )
}

/** 退出练习（UI 路径）。 */
export async function exitPractice(page) {
  const btn = page.locator('.practice-back')
  if (await btn.count()) {
    await btn.click()
    await page.waitForURL('**/lobby', { timeout: 10000 })
  }
}

export function resultFile(label) {
  return new URL(`./results/${label}.json`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
}

export function writeJson(file, data) {
  const { writeFileSync, mkdirSync } = require('node:fs')
  mkdirSync(new URL('./results/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), { recursive: true })
  writeFileSync(file, JSON.stringify(data, null, 2))
}
