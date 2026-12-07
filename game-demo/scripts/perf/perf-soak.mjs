/**
 * 长时压力浸泡（20~30 分钟）：反复进入/退出练习房间 + 连续对局，
 * 每 30s 采样一次堆/节点/监听器/音频源/WS/画布，输出 JSONL 趋势与结论摘要。
 * 用法：node scripts/perf/perf-soak.mjs <label> [minutes] [appUrl]
 */
import { chromium, openPage, metrics, probe, loginAs, startPractice, standAll, waitSettled, exitPractice, sleep } from './harness.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LABEL = process.argv[2] ?? 'soak-baseline'
const MINUTES = Number(process.argv[3] ?? 20)
const APP = process.argv[4] ?? 'http://localhost:4173'

async function run() {
  const browser = await chromium.launch()
  const { context, page, cdp } = await openPage(browser)
  await loginAs(page, APP, '压测玩家')

  const dir = fileURLToPath(new URL('./results/', import.meta.url))
  mkdirSync(dir, { recursive: true })
  const jsonl = `${dir}${LABEL}.jsonl`
  writeFileSync(jsonl, '')

  const endAt = Date.now() + MINUTES * 60 * 1000
  let rounds = 0
  let lastSample = 0
  const samples = []

  while (Date.now() < endAt) {
    rounds++
    // 进入 → 开局 10 手 → 等发牌 → 全停牌 → 结算 → 退出（完整生命周期路径）
    await page.goto(new URL('/practice', APP).toString(), { waitUntil: 'networkidle' })
    await startPractice(page, 10)
    await standAll(page)
    await waitSettled(page)
    await exitPractice(page)

    const now = Date.now()
    if (now - lastSample > 30000) {
      lastSample = now
      const m = await metrics(cdp)
      const p = await probe(page)
      const sample = {
        t: new Date().toISOString(),
        elapsedMin: +((MINUTES * 60000 - (endAt - now)) / 60000).toFixed(1),
        rounds,
        heapUsedKB: +m.JSHeapUsedSize.toFixed(0),
        heapTotalKB: +m.JSHeapTotalSize.toFixed(0),
        nodes: m.Nodes,
        listeners: m.JSEventListeners,
        audioCtx: p.audioCtx,
        srcCreated: p.srcCreated,
        srcStarted: p.srcStarted,
        wsCreated: p.wsCreated,
        canvases: p.canvases,
        longTasks: p.longTasks ?? 0,
      }
      samples.push(sample)
      writeFileSync(jsonl, JSON.stringify(sample) + '\n', { flag: 'append' })
      console.log(`[${sample.elapsedMin}min] round=${rounds} heap=${sample.heapUsedKB}KB nodes=${sample.nodes} listeners=${sample.listeners} src=${sample.srcCreated}/${sample.srcStarted} canvases=${sample.canvases}`)
    }
  }

  const m = await metrics(cdp)
  const p = await probe(page)
  const summary = { label: LABEL, minutes: MINUTES, rounds, samples, final: { heapUsedKB: +m.JSHeapUsedSize.toFixed(0), nodes: m.Nodes, listeners: m.JSEventListeners, probe: p } }
  writeFileSync(`${dir}${LABEL}-summary.json`, JSON.stringify(summary, null, 2))

  // 趋势结论：首尾堆对比 + 线性斜率（KB/min）
  const first = samples[0]
  const last = samples[samples.length - 1]
  const n = samples.length
  const xs = samples.map((s) => s.elapsedMin)
  const ys = samples.map((s) => s.heapUsedKB)
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  const slope = xs.reduce((acc, x, i) => acc + (x - mx) * (ys[i] - my), 0) / xs.reduce((acc, x) => acc + (x - mx) ** 2, 0)
  console.log(`\n===== ${LABEL} 摘要 =====`)
  console.log(`rounds=${rounds} samples=${n}`)
  console.log(`heap: first=${first.heapUsedKB}KB last=${last.heapUsedKB}KB slope=${slope.toFixed(1)}KB/min`)
  console.log(`nodes: first=${first.nodes} last=${last.nodes} listeners: first=${first.listeners} last=${last.listeners}`)
  console.log(`audio: ctx=${last.audioCtx} srcCreated=${last.srcCreated} srcStarted=${last.srcStarted} ws=${last.wsCreated} canvases=${last.canvases}`)
  await context.close()
  await browser.close()
}

run().catch((e) => { console.error('FAIL:', e); process.exit(1) })
