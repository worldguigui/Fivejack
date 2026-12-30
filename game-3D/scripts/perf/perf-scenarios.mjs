/**
 * 性能场景测量（基线 / 优化后同一脚本对照）：
 *   S1 steady-operation  14 组手牌操作阶段空闲 15s：900ms 轮询驱动的重渲染/布局/脚本开销
 *   S2 deal-burst        从点击开始到发牌回放排空：突发渲染开销（长任务、脚本时长、FPS）
 *   S3 enter-exit ×10    反复进入/退出练习模式：堆、节点、事件监听、音频源、WS 的累积趋势
 *   S4 settle-idle       结算后空闲 12s：结算态持续渲染开销
 * 用法：node scripts/perf/perf-scenarios.mjs <label> [appUrl]
 * 输出：scripts/perf/results/<label>.json
 */
import { chromium, openPage, metrics, metricDelta, probe, loginAs, startPractice, standAll, waitSettled, exitPractice, sleep, writeJson, resultFile } from './harness.mjs'

const LABEL = process.argv[2] ?? 'baseline'
const APP = process.argv[3] ?? 'http://localhost:4173'
const HANDS = 14

async function sampleWindow(page, cdp, ms) {
  await page.evaluate(() => { window.__probe.longTasks = 0; window.__probe.longTaskMs = 0; window.__probe.reactCommits = 0 })
  const p1 = await probe(page)
  const m1 = await metrics(cdp)
  const f1 = await page.evaluate(() => window.__probe.frames)
  await sleep(ms)
  const p2 = await probe(page)
  const m2 = await metrics(cdp)
  const f2 = await page.evaluate(() => window.__probe.frames)
  const lt = await page.evaluate(() => ({ count: window.__probe.longTasks ?? 0, ms: +(window.__probe.longTaskMs ?? 0).toFixed(1) }))
  const commits = await page.evaluate(() => window.__probe.reactCommits)
  return {
    windowMs: ms,
    metrics: metricDelta(m1, m2),
    endAbsolute: m2,
    fps: +(((f2 - f1) / ms) * 1000).toFixed(1),
    reactCommits: commits,
    probeStart: p1,
    probeEnd: p2,
    longTasks: lt,
  }
}

async function run() {
  const browser = await chromium.launch()
  const results = { label: LABEL, app: APP, handCount: HANDS, startedAt: new Date().toISOString(), scenarios: {} }

  // ---------------- S1 + S2: 同一会话 ----------------
  {
    const { context, page, cdp } = await openPage(browser)
    await loginAs(page, APP, '压测玩家')
    await page.goto(new URL('/practice', APP).toString(), { waitUntil: 'networkidle' })
    await page.waitForTimeout(800)

    // S2 发牌突发：覆盖点击开始 → 回放排空
    await page.evaluate(() => { window.__probe.longTasks = 0; window.__probe.longTaskMs = 0; window.__probe.reactCommits = 0 })
    const p1 = await probe(page)
    const m1 = await metrics(cdp)
    const f1 = await page.evaluate(() => window.__probe.frames)
    const t1 = Date.now()
    await startPractice(page, HANDS)
    const t2 = Date.now()
    const p2 = await probe(page)
    const m2 = await metrics(cdp)
    const f2 = await page.evaluate(() => window.__probe.frames)
    results.scenarios['S2-deal-burst'] = {
      wallMs: t2 - t1,
      metrics: metricDelta(m1, m2),
      fps: +(((f2 - f1) / (t2 - t1)) * 1000).toFixed(1),
      reactCommits: await page.evaluate(() => window.__probe.reactCommits),
      longTasks: await page.evaluate(() => ({ count: window.__probe.longTasks ?? 0, ms: +(window.__probe.longTaskMs ?? 0).toFixed(1) })),
      probeEnd: p2,
      probeStart: p1,
    }

    // S1 操作阶段空闲（900ms 轮询节奏）
    await sleep(1000)
    results.scenarios['S1-steady-operation'] = await sampleWindow(page, cdp, 15000)

    // S4 结算后空闲（2.5s 轮询节奏）
    await standAll(page)
    await waitSettled(page)
    await sleep(1500)
    await page.evaluate(() => { window.__probe.longTasks = 0; window.__probe.longTaskMs = 0 })
    results.scenarios['S4-settle-idle'] = await sampleWindow(page, cdp, 12000)

    // S3 进入/退出循环
    const cycles = []
    for (let i = 0; i < 10; i++) {
      await exitPractice(page)
      await sleep(1200)
      await startPractice(page, 4)
      await sleep(800)
      await exitPractice(page)
      await sleep(1200)
      const m = await metrics(cdp)
      const p = await probe(page)
      cycles.push({
        cycle: i + 1,
        heapUsed: +m.JSHeapUsedSize.toFixed(0),
        nodes: m.Nodes,
        listeners: m.JSEventListeners,
        probe: p,
      })
    }
    results.scenarios['S3-enter-exit'] = { cycles }
    await context.close()
  }

  writeJson(resultFile(LABEL), results)
  console.log(`\n===== ${LABEL} 结果摘要 =====`)
  for (const [k, v] of Object.entries(results.scenarios)) {
    if (k === 'S3-enter-exit') {
      const c = v.cycles
      console.log(`${k}: cycle1 heap=${c[0].heapUsed}KB nodes=${c[0].nodes} listeners=${c[0].listeners} → cycle${c.length} heap=${c[c.length - 1].heapUsed}KB nodes=${c[c.length - 1].nodes} listeners=${c[c.length - 1].listeners}`)
      console.log(`  srcCreated 总计=${c[c.length - 1].probe.srcCreated} srcStarted=${c[c.length - 1].probe.srcStarted} audioCtx=${c[c.length - 1].probe.audioCtx} ws=${c[c.length - 1].probe.wsCreated} canvases=${c[c.length - 1].probe.canvases}`)
    } else {
      console.log(`${k}: ${JSON.stringify(v.metrics)} fps=${v.fps} longTasks=${JSON.stringify(v.longTasks)}`)
    }
  }
  await browser.close()
}

run().catch((e) => { console.error('FAIL:', e); process.exit(1) })
