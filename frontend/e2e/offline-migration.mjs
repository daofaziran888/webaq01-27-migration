/**
 * 现场水质工作台离线迁移验收（真实 Chromium + 生产构建）。
 *
 * 场景：
 *  1. 在线打开水质页面，提交低氧读数 → 离线台账登记可办通知 / 记为待发；
 *  2. 断开连接：已打开标签与断网重开标签分别提交，各采样入口重开可用数检查；
 *  3. 恢复联网：待发通知首次正式发出，已接手不被恢复操作改动，接班人办理真实待办；
 *  4. 全程检查浏览器不请求未访问页面的资源。
 *
 * 关键指标：断网后实际浏览器不可用的采样入口数应为 0。
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PREVIEW_PORT = 4173
const PROXY_PORT = 4180
const BASE = `http://127.0.0.1:${PROXY_PORT}`
const CHROMIUM = process.env.CHROMIUM_PATH || '/usr/bin/chromium'
const STORAGE_KEY = 'enviro-monitor-desk:entries'
const SAMPLING_ENTRIES = ['/', '/water', '/alert', '/handover', '/notice']
// 未访问页面的脚本：本次场景只进入 概览/水质/报警/交班/通知
const DISALLOWED_CHUNK =
  /\/assets\/(noise|soil|air|patrol|device|lab|photo|flow|plankton|sediment|transfer|calibration|monthly|audit|station|desk|profile)-[\w-]+\.js/

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) process.exitCode = 1
}

// ---------------- 可控代理：模拟断网/恢复 ----------------
const requestLog = []
let proxyOnline = true
const proxySockets = new Set()
const proxy = http.createServer((req, res) => {
  if (!proxyOnline) {
    req.socket.destroy()
    return
  }
  let pathOnly = req.url
  try {
    if (req.url.startsWith('http')) {
      const u = new URL(req.url)
      pathOnly = u.pathname + u.search
    }
  } catch {
    /* keep original */
  }
  requestLog.push(pathOnly)
  const proxyReq = http.request(
    {
      host: '127.0.0.1',
      port: PREVIEW_PORT,
      method: req.method,
      path: pathOnly,
      headers: { ...req.headers, host: `127.0.0.1:${PREVIEW_PORT}` },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
      proxyRes.pipe(res)
    },
  )
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  })
  req.pipe(proxyReq)
})
proxy.on('connection', (socket) => {
  proxySockets.add(socket)
  socket.on('close', () => proxySockets.delete(socket))
})
function goOffline() {
  proxyOnline = false
  for (const socket of proxySockets) socket.destroy()
}
function goOnline() {
  proxyOnline = true
}

// ---------------- 小工具 ----------------
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: FRONTEND, stdio: 'inherit' })
    child.on('exit', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`${cmd} 退出码 ${code}`))))
  })
}

async function waitForServer(url, timeout = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
          res.resume()
          resolve(undefined)
        })
        req.on('error', reject)
        req.setTimeout(2000, () => req.destroy(new Error('timeout')))
      })
      return
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  throw new Error(`服务未就绪: ${url}`)
}

const readStorage = (page) =>
  page.evaluate((key) => JSON.parse(globalThis.localStorage.getItem(key)), STORAGE_KEY)

/** 等待 localStorage 中的数据满足表达式（表达式以 data 为变量） */
function waitForStorage(page, expression, timeout = 15000) {
  return page.waitForFunction(
    (key, expr) => {
      const data = JSON.parse(globalThis.localStorage.getItem(key))
      // eslint-disable-next-line no-new-func
      return new Function('data', `return (${expr})`)(data)
    },
    { polling: 400, timeout },
    STORAGE_KEY,
    expression,
  )
}

async function createWaterRecord(page, { point, oxygen, turbidity, code, owner }) {
  await page.waitForSelector('[data-testid="open-create"]', { timeout: 10000 })
  await page.click('[data-testid="open-create"]')
  await page.waitForSelector('[data-testid="create-modal"]')
  await page.type('[data-testid="create-采样点位"]', point)
  await page.type('[data-testid="create-溶解氧值"]', oxygen)
  await page.type('[data-testid="create-浊度读数"]', turbidity)
  await page.type('[data-testid="create-登记编号"]', code)
  await page.type('[data-testid="create-负责人"]', owner)
  const before = (await readStorage(page)).water.length
  await page.click('[data-testid="submit-create"]')
  await waitForStorage(page, `data.water.length === ${before + 1}`)
}

async function lastRowId(page, key) {
  const data = await readStorage(page)
  return Math.max(...data[key].map((row) => Number(row.id)))
}

async function clickRowAction(page, id, action) {
  const selector = `[data-testid="action-${id}-${action}"]`
  await page.waitForSelector(selector, { timeout: 10000 })
  await page.click(selector)
}

/** 等待页面错误提示包含指定文字并返回全文 */
async function waitError(page, needle) {
  await page.waitForFunction(
    (text) => (document.querySelector('.error-text')?.textContent ?? '').includes(text),
    { timeout: 8000, polling: 200 },
    needle,
  )
  return page.evaluate(() => document.querySelector('.error-text')?.textContent ?? '')
}

// ---------------- 主流程 ----------------
async function main() {
  console.log('== 构建生产包（同一构建部署到现场工位） ==')
  await run('npm', ['run', 'build'])

  console.log('== 启动预览服务与可控代理 ==')
  const preview = spawn(
    'npx',
    ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: FRONTEND, stdio: 'ignore' },
  )
  await new Promise((resolve) => proxy.listen(PROXY_PORT, '127.0.0.1', resolve))
  await waitForServer(`http://127.0.0.1:${PREVIEW_PORT}/index.html`)
  if (preview.exitCode !== null) {
    throw new Error(`预览服务未能启动（退出码 ${preview.exitCode}），端口 ${PREVIEW_PORT} 可能被占用`)
  }

  const browser = await puppeteer.launch({
    executablePath: CHROMIUM,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--proxy-server=http://127.0.0.1:${PROXY_PORT}`,
      '--proxy-bypass-list=<-loopback>',
    ],
  })

  try {
    const page = await browser.newPage()
    const cdp = await page.createCDPSession()

    console.log('— 阶段 1：在线登记与历史数据兼容 —')
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page', { timeout: 15000 })

    // 模拟历史版本数据：没有 notice 键，含一条历史水质登记
    await page.evaluate((key) => {
      const data = JSON.parse(globalThis.localStorage.getItem(key))
      delete data.notice
      data.water.push({
        id: 9001,
        status: '已确认',
        pending: false,
        abnormal: false,
        采样点位: '历史断面',
        溶解氧值: '6.1',
        浊度读数: '2.0',
        登记编号: 'W-9001',
        负责人: '老采样员',
        生效版本: 'v1',
        附注: '历史登记',
      })
      globalThis.localStorage.setItem(key, JSON.stringify(data))
    }, STORAGE_KEY)

    await page.goto(`${BASE}/water`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page', { timeout: 15000 })
    const historicalKept = await page.evaluate(() => document.body.innerText.includes('历史断面'))
    check('兼容历史水质登记（旧数据无 notice 键仍可打开）', historicalKept)

    await page.waitForFunction(
      async () => {
        const reg = await navigator.serviceWorker?.getRegistration()
        return reg?.active?.state === 'activated'
      },
      { timeout: 20000, polling: 300 },
    )
    check('Service Worker 已激活并预缓存应用外壳', true)

    // 等当前水质页面脚本进入运行缓存（SW 接管前的资源由页面补登）
    await page.waitForFunction(
      async () => {
        for (const key of await caches.keys()) {
          if (!key.includes('pages')) continue
          const cache = await caches.open(key)
          const keys = await cache.keys()
          if (keys.some((req) => /\/assets\/water-[\w-]+\.js/.test(req.url))) return true
        }
        return false
      },
      { timeout: 20000, polling: 500 },
    )
    check('实际进入页面的脚本已进入运行缓存', true)

    // 提交低氧读数 A → 确认 → 离线台账登记可办通知
    await createWaterRecord(page, { point: '断面A', oxygen: '3.2', turbidity: '4.0', code: 'W-A01', owner: '采样员甲' })
    const idA = await lastRowId(page, 'water')
    await clickRowAction(page, idA, '提交确认')
    await page.waitForSelector('[data-testid="followup-notice-local"]', { timeout: 10000 })
    await page.click('[data-testid="followup-notice-local"]')
    await waitForStorage(page, 'Array.isArray(data.notice) && data.notice.length === 1 && data.notice[0].status === "当地可办"')
    check('水质确认后离线台账产生当地可办通知', true)
    const noticeAId = (await readStorage(page)).notice[0].id

    // 同一原记录重复提交（再次确认 + 两种通知方式都点）→ 只生效一次
    await clickRowAction(page, idA, '提交确认')
    await page.waitForSelector('[data-testid="followup-notice-local"]', { timeout: 10000 })
    await page.click('[data-testid="followup-notice-local"]')
    await page.click('[data-testid="followup-notice-defer"]')
    await new Promise((r) => setTimeout(r, 600))
    {
      const data = await readStorage(page)
      const noticesA = data.notice.filter((n) => n['来源标识'] === `water:${idA}`)
      const alertsA = data.alert.filter((n) => String(n['附注']).includes(`水质记录#${idA}自动触发`))
      const todosA = data.handover.filter((n) => String(n['附注']).includes(`关联通知#${noticesA[0]['登记编号']}`))
      check(
        '同一原记录重复提交只生效一次',
        noticesA.length === 1 && alertsA.length === 1 && todosA.length === 1,
        `通知${noticesA.length}/报警${alertsA.length}/待办${todosA.length}`,
      )
    }

    // 记录 B → 记为待发
    await createWaterRecord(page, { point: '断面B', oxygen: '2.8', turbidity: '3.5', code: 'W-B01', owner: '采样员甲' })
    const idB = await lastRowId(page, 'water')
    await clickRowAction(page, idB, '提交确认')
    await page.waitForSelector('[data-testid="followup-notice-defer"]', { timeout: 10000 })
    await page.click('[data-testid="followup-notice-defer"]')
    await waitForStorage(page, 'data.notice.length === 2 && data.notice[1].status === "待发"')
    check('低氧读数可先记为待发通知', true)
    const noticeBId = (await readStorage(page)).notice[1].id

    // 走访报警 / 交班 / 通知入口（让运行缓存记录这些实际进入的页面）
    await page.goto(`${BASE}/alert`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    await page.waitForFunction(() => document.body.innerText.includes('水质-断面A'), { timeout: 10000 })
    check('已打开页面可转到超标报警查原记录', true)

    await page.goto(`${BASE}/handover`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    await page.waitForFunction(() => document.body.innerText.includes('关联通知#'), { timeout: 10000 })
    check('确认结果落到班次交班待办', true)

    await page.goto(`${BASE}/notice`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')

    // 断网前确认：所有实际进入过的页面脚本都已在运行缓存中
    await page.waitForFunction(
      async () => {
        const wanted = [/\/assets\/water-[\w-]+\.js/, /\/assets\/alert-[\w-]+\.js/, /\/assets\/handover-[\w-]+\.js/, /\/assets\/notice-[\w-]+\.js/]
        const urls = []
        for (const key of await caches.keys()) {
          if (!key.includes('pages')) continue
          const cache = await caches.open(key)
          for (const req of await cache.keys()) urls.push(req.url)
        }
        return wanted.every((pattern) => urls.some((url) => pattern.test(url)))
      },
      { timeout: 20000, polling: 500 },
    )
    check('已访问页面的脚本全部进入运行缓存', true)

    {
      const bad = requestLog.filter((url) => DISALLOWED_CHUNK.test(url))
      check('在线阶段未请求未访问页面的资源', bad.length === 0, bad.join(','))
    }

    console.log('— 阶段 2：断开连接（代理断开 + 浏览器离线） —')
    goOffline()
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    })
    await page.waitForFunction(() => navigator.onLine === false, { timeout: 10000, polling: 200 })

    // 关键指标：断网后重开各采样入口，不可用数应为 0
    let unavailable = 0
    const unavailableList = []
    for (const entry of SAMPLING_ENTRIES) {
      try {
        await page.goto(`${BASE}${entry}`, { waitUntil: 'domcontentloaded', timeout: 12000 })
        await page.waitForSelector('#app .page', { timeout: 8000 })
      } catch {
        unavailable += 1
        unavailableList.push(entry)
      }
    }
    check(
      '断网后实际浏览器不可用的采样入口数 = 0',
      unavailable === 0,
      `不可用 ${unavailable} 个${unavailableList.length ? `：${unavailableList.join('、')}` : ''}`,
    )

    // 已打开标签上离线办理：登记低氧读数 C → 确认 → 记为待发
    await page.goto(`${BASE}/water`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    await createWaterRecord(page, { point: '断面C', oxygen: '4.1', turbidity: '3.0', code: 'W-C01', owner: '采样员甲' })
    const idC = await lastRowId(page, 'water')
    await clickRowAction(page, idC, '提交确认')
    await page.waitForSelector('[data-testid="followup-notice-defer"]', { timeout: 10000 })
    await page.click('[data-testid="followup-notice-defer"]')
    await waitForStorage(page, 'data.notice.length === 3 && data.notice[2].status === "待发"')
    check('断网下已打开标签仍能登记、确认并记为待发', true)
    {
      const data = await readStorage(page)
      check(
        '断网下超标报警仍按原记录生成',
        data.alert.some((n) => String(n['附注']).includes(`水质记录#${idC}自动触发`)),
      )
    }

    // 离线接手当地可办通知 A
    await page.goto(`${BASE}/notice`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    await clickRowAction(page, noticeAId, '接手办理')
    await waitForStorage(page, `data.notice.find((n) => n.id === ${noticeAId}).status === "已接手"`)
    check('当地可办通知离线可接手办理', true)
    {
      const data = await readStorage(page)
      const noticeA = data.notice.find((n) => n.id === noticeAId)
      const todoA = data.handover.find((n) => String(n['附注']).includes(`关联通知#${noticeA['登记编号']}`))
      check('接手后关联交班待办同步办结', Boolean(todoA) && todoA.status === '已确认' && todoA.pending === false)
    }

    // 待发 B 不能冒充已交班；离线不能正式发出
    await clickRowAction(page, noticeBId, '接手办理')
    const claimBlocked = await waitError(page, '不能冒充')
    check('没有正式发出的不能冒充已经交班', claimBlocked.includes('尚未正式发出'), claimBlocked.trim())
    await clickRowAction(page, noticeBId, '正式发出')
    const sendBlocked = await waitError(page, '离线')
    check('离线时不能正式发出', sendBlocked.includes('网络恢复'), sendBlocked.trim())
    {
      const data = await readStorage(page)
      check('被拦截后待发通知状态未变', data.notice.find((n) => n.id === noticeBId).status === '待发')
    }

    // 断网重开的标签：重新打开采样入口并提交低氧读数 D
    const page2 = await browser.newPage()
    await page2.goto(`${BASE}/water`, { waitUntil: 'domcontentloaded', timeout: 15000 })
    await page2.waitForSelector('#app .page', { timeout: 10000 })
    check('断网重开的标签能打开水质工作台（非浏览器离线错误页）', true)
    await createWaterRecord(page2, { point: '断面D', oxygen: '3.9', turbidity: '2.5', code: 'W-D01', owner: '采样员乙' })
    const idD = await lastRowId(page2, 'water')
    await clickRowAction(page2, idD, '提交确认')
    await page2.waitForSelector('[data-testid="followup-notice-defer"]', { timeout: 10000 })
    await page2.click('[data-testid="followup-notice-defer"]')
    await waitForStorage(page2, 'data.notice.length === 4 && data.notice[3].status === "待发"')
    check('断网重开标签提交的低氧读数与待发通知保留', true)
    {
      // 断网重开的标签 navigator.onLine 仍可能显示在线，不能把待发误发出去
      const data = await readStorage(page)
      const pendings = data.notice.filter((n) => n.status === '待发').length
      check('断网期间没有通知被冒充正式发出', pendings === 3, `待发 ${pendings} 条`)
    }
    await page2.close()

    console.log('— 阶段 3：恢复联网 —')
    goOnline()
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
    await page.waitForFunction(() => navigator.onLine === true, { timeout: 10000, polling: 200 })
    await waitForStorage(page, 'data.notice.filter((n) => n.status === "已发出").length === 3', 20000)
    check('网络恢复后待发通知首次正式发出（B/C/D）', true)
    {
      const data = await readStorage(page)
      const noticeA = data.notice.find((n) => n.id === noticeAId)
      check('正式发出不影响已接手通知', noticeA.status === '已接手')
    }

    // 恢复核对：已接手的一次有效通知不能被恢复操作改成未办
    await page.goto(`${BASE}/notice`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    await page.waitForSelector('[data-testid="page-action-recover-ledger"]', { timeout: 10000 })
    await page.click('[data-testid="page-action-recover-ledger"]')
    await page.waitForFunction(
      () => (document.querySelector('.side-effect-note')?.textContent ?? '').includes('恢复核对完成'),
      { timeout: 10000 },
    )
    {
      const data = await readStorage(page)
      const noticeA = data.notice.find((n) => n.id === noticeAId)
      check('恢复操作不能把已接手改成未办', noticeA.status === '已接手' && noticeA.pending === false)
    }

    // 接班人办理真实待办：接手已正式发出的 B
    await clickRowAction(page, noticeBId, '接手办理')
    await waitForStorage(page, `data.notice.find((n) => n.id === ${noticeBId}).status === "已接手"`)
    check('接班人能办理已正式发出的真实待办', true)

    // 重连后重开原编号：自己的实际采样保留、原报警编号可查
    await page.goto(`${BASE}/water`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    {
      const data = await readStorage(page)
      const points = data.water.map((n) => String(n['采样点位']))
      const kept = ['历史断面', '断面A', '断面B', '断面C', '断面D'].every((p) => points.includes(p))
      check('重连后自己的实际采样全部保留（含历史登记）', kept)
    }
    await page.goto(`${BASE}/alert`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    {
      const data = await readStorage(page)
      const generated = data.alert.filter((n) => String(n['附注']).includes('水质记录#'))
      const originals = [idA, idB, idC, idD].every((id) =>
        generated.some((n) => String(n['附注']).includes(`水质记录#${id}自动触发`)),
      )
      const codesOk = generated.every((n) => String(n['登记编号']).startsWith('ALRT-'))
      check('原报警编号可继续查回', originals && codesOk, generated.map((n) => n['登记编号']).join('、'))
    }
    await page.goto(`${BASE}/handover`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#app .page')
    {
      const data = await readStorage(page)
      const done = data.handover.filter((n) => n.status === '已确认').length
      const open = data.handover.filter((n) => n.pending).length
      check('班次交班待办体现实际办理结果', done >= 2 && open >= 2, `已办 ${done} / 待办 ${open}`)
    }

    {
      const bad = requestLog.filter((url) => DISALLOWED_CHUNK.test(url))
      check('全程浏览器未请求未访问页面的资源', bad.length === 0, bad.join(','))
      const desk = requestLog.filter((url) => url.includes('desk'))
      check('未进入的查阅图册页面资源未被请求', desk.length === 0, desk.join(','))
    }
  } finally {
    await browser.close()
    preview.kill()
    proxy.close()
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n== 验收结果：${results.length - failed.length}/${results.length} 通过 ==`)
  if (failed.length) {
    console.log(`失败项：${failed.map((r) => r.name).join('；')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('验收执行失败：', error)
  process.exit(1)
})
