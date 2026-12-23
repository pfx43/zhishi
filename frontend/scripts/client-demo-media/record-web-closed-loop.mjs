/**
 * 竹渐 · 35 秒完整学习闭环 Web 端 Retina 2x 超清录制脚本
 * ----------------------------------------------------------------------------
 * 1. 对齐负责人第一性原理标准：规划 → 执行 → 修复 → 验证（状态真实跃迁与再规划）
 * 2. Web Chromium 1440×810 @ deviceScaleFactor=2（原生 2880×1620 视网膜无损 PNG 帧序列）
 * 3. 零 OS 标题栏干扰、零侧边栏“功能巡展”，仅在 3 个核心工作界面间按真实因果流转：
 *    - 01 规划：今日工作台 → 先修图谱（诊断前：38% 存在风险 + 下游表面熟悉）→ 点击「完成今日任务」
 *    - 02 执行：专项练习第 1 题踩坑答错 → 即时暴露公式错因
 *    - 03 修复：Tina 讲义 P.18 溯源苏格拉底追问（不直接吐答案）
 *    - 04 验证：回到第 2 题等价复测独立答对并交卷 → 真实同步回执 → 先修图谱（诊断后：78% 已掌握 + 解除表面熟悉 + 下一步）
 * 4. 实时采集 DOM 焦点区域包围盒写入 timeline.json，供 60fps 后期合成脚本做亚像素级平滑推近聚焦。
 */
import { spawn } from "node:child_process"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const __dirname = dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = resolve(__dirname, "..", "..")
const REPO_ROOT = resolve(FRONTEND_DIR, "..")
const OUT_DIR = join(REPO_ROOT, "deliverables", "client-demo", "video")
const WORK_DIR = join(OUT_DIR, ".work-closed-loop")
const FRAMES_DIR = join(WORK_DIR, "frames")

const MOCK_PORT = Number(process.env.DEMO_MOCK_PORT || 17801)
const WEB_PORT = Number(process.env.DEMO_WEB_PORT || 5181)
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`
const TODAY = "2026-12-20"
const VIEW_W = 1440
const VIEW_H = 810
const DPR = 2

const CURSOR_INIT_JS = `
(() => {
  if (window.__zhDemoCursorInstalled) return;
  window.__zhDemoCursorInstalled = true;

  const style = document.createElement('style');
  style.textContent = \`
    *, *::before, *::after { cursor: none !important; }
    #__demo-cursor {
      position: fixed; left: 0; top: 0;
      width: 28px; height: 28px;
      pointer-events: none; z-index: 2147483647;
      transform: translate3d(-100px, -100px, 0);
      filter: drop-shadow(0 2px 6px rgba(16, 40, 29, 0.30));
      will-change: transform;
    }
    .__demo-ripple {
      position: fixed; width: 16px; height: 16px;
      margin-left: -8px; margin-top: -8px;
      border-radius: 9999px;
      border: 2.5px solid rgba(23, 59, 42, 0.85);
      background: rgba(79, 116, 102, 0.24);
      pointer-events: none; z-index: 2147483646;
      animation: __demoRippleAnim 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes __demoRippleAnim {
      0% { transform: scale(0.7); opacity: 0.95; }
      100% { transform: scale(3.2); opacity: 0; }
    }
    [data-sonner-toaster] { opacity: 0 !important; pointer-events: none !important; }
  \`;

  function mount() {
    if (!document.head || !document.documentElement) return;
    if (!style.parentNode) document.head.appendChild(style);
    if (!document.getElementById('__demo-cursor')) {
      const el = document.createElement('div');
      el.id = '__demo-cursor';
      el.innerHTML = \`
        <svg viewBox="0 0 28 28" width="28" height="28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M5.5 3.2L22.4 13.6L14.5 15.6L11.2 23.2L5.5 3.2Z"
                fill="#173B2A" stroke="#FFFFFF" stroke-width="2.1" stroke-linejoin="round"/>
        </svg>
      \`;
      document.documentElement.appendChild(el);
    }
  }

  function startObserver() {
    mount();
    if (document.documentElement) {
      new MutationObserver(() => mount()).observe(document.documentElement, { childList: true });
    }
  }

  window.__demoSetCursor = (x, y) => {
    mount();
    const el = document.getElementById('__demo-cursor');
    if (el) el.style.transform = \`translate3d(\${x - 4}px, \${y - 2}px, 0)\`;
  };

  window.__demoRipple = (x, y) => {
    mount();
    const r = document.createElement('div');
    r.className = '__demo-ripple';
    r.style.left = \`\${x}px\`;
    r.style.top = \`\${y}px\`;
    document.documentElement.appendChild(r);
    setTimeout(() => r.remove(), 460);
  };

  window.__demoSpaNav = (path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  window.__demoSmoothScroll = (targetY, durationMs = 480) => {
    return new Promise((resolve) => {
      let container = null;
      let bestArea = 0;
      for (const c of document.querySelectorAll('*')) {
        if (c.scrollHeight <= c.clientHeight + 40) continue;
        const st = getComputedStyle(c);
        if (st.overflowY === 'auto' || st.overflowY === 'scroll') {
          const area = c.clientWidth * c.clientHeight;
          if (area > bestArea) { bestArea = area; container = c; }
        }
      }
      if (!container) container = document.scrollingElement || document.documentElement;
      const startY = container.scrollTop;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const clamped = Math.min(targetY, maxScroll);
      const delta = clamped - startY;
      const t0 = performance.now();
      const dur = Math.max(100, durationMs);
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      function step(now) {
        const p = Math.min(1, (now - t0) / dur);
        container.scrollTop = startY + delta * ease(p);
        if (p < 1) requestAnimationFrame(step);
        else resolve({ scrollTop: Math.round(container.scrollTop), maxScroll: Math.round(maxScroll) });
      }
      requestAnimationFrame(step);
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const nowSec = () => Number(process.hrtime.bigint()) / 1e9

async function waitUp(url, label, timeoutMs = 60_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
    } catch { /* retry */ }
    await sleep(250)
  }
  throw new Error(`${label} 启动超时: ${url}`)
}

async function jsonPost(url, body = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`POST ${url} -> ${res.status}`)
  return res.json()
}

class SmoothCursor {
  constructor(page) {
    this.page = page
    this.x = 720
    this.y = 405
  }
  async place(x, y) {
    this.x = x
    this.y = y
    await this.page.mouse.move(x, y).catch(() => undefined)
    await this.page.evaluate(([px, py]) => window.__demoSetCursor?.(px, py), [x, y])
  }
  async moveTo(tx, ty, durationMs = 340) {
    const sx = this.x
    const sy = this.y
    const dist = Math.hypot(tx - sx, ty - sy)
    const arc = Math.min(20, dist * 0.07) * (ty >= sy ? 1 : -1)
    const mx = (sx + tx) / 2
    const my = (sy + ty) / 2 + arc
    const steps = Math.max(12, Math.round(durationMs / 18))
    const t0 = nowSec()
    const durS = Math.max(0.08, durationMs / 1000)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const cx = (1 - e) * (1 - e) * sx + 2 * (1 - e) * e * mx + e * e * tx
      const cy = (1 - e) * (1 - e) * sy + 2 * (1 - e) * e * my + e * e * ty
      await this.place(cx, cy)
      const targetElapsed = t * durS
      const remainMs = (targetElapsed - (nowSec() - t0)) * 1000
      if (remainMs > 2) await sleep(remainMs)
    }
    await this.place(tx, ty)
  }
  async firstVisibleBox(locator) {
    const cnt = await locator.count().catch(() => 0)
    for (let i = 0; i < Math.min(cnt, 8); i++) {
      const el = locator.nth(i)
      try {
        if (!(await el.isVisible())) continue
        const box = await el.boundingBox()
        if (box && box.width > 0 && box.height > 0) return box
      } catch { continue }
    }
    return null
  }
  async moveToLocator(locator, durationMs = 320, ox = 0.5, oy = 0.5) {
    const box = await this.firstVisibleBox(locator)
    if (!box) return null
    const tx = box.x + box.width * ox
    const ty = box.y + box.height * oy
    await this.moveTo(tx, ty, durationMs)
    return { tx, ty, box }
  }
  async clickLocator(locator, { moveMs = 300, ox = 0.5, oy = 0.5, visualOnly = false } = {}) {
    const pos = await this.moveToLocator(locator, moveMs, ox, oy)
    if (!pos) return null
    await sleep(55)
    await this.page.evaluate(([x, y]) => window.__demoRipple?.(x, y), [pos.tx, pos.ty])
    if (!visualOnly) {
      await this.page.mouse.click(pos.tx, pos.ty)
    }
    return pos
  }
}

async function dismissMorningModal(page) {
  for (let i = 0; i < 6; i++) {
    const skipBtn = page.locator("button:has-text('今天先不用提醒')").first()
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click().catch(() => undefined)
      await sleep(350)
      return true
    }
    await sleep(200)
  }
  return false
}

async function waitVisible(locator, timeout = 10_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const cnt = await locator.count().catch(() => 0)
    for (let i = 0; i < Math.min(cnt, 10); i++) {
      const el = locator.nth(i)
      if (await el.isVisible().catch(() => false)) return el
    }
    await sleep(120)
  }
  throw new Error(`waitVisible timeout (${timeout}ms) for ${locator}`)
}

async function spaNav(page, path) {
  await page.evaluate((p) => window.__demoSpaNav?.(p), path)
  await sleep(220)
}

async function boxCenterNormalized(cursor, locator, fallback = { cx: 0.5, cy: 0.5 }) {
  const box = await cursor.firstVisibleBox(locator)
  if (!box) return fallback
  return {
    cx: Number(((box.x + box.width / 2) / VIEW_W).toFixed(4)),
    cy: Number(((box.y + box.height / 2) / VIEW_H).toFixed(4)),
    box: {
      x: Math.round(box.x),
      y: Math.round(box.y),
      w: Math.round(box.width),
      h: Math.round(box.height),
    },
  }
}

async function startServers() {
  const mockProc = spawn("node", ["scripts/mock-preview-server.mjs"], {
    cwd: FRONTEND_DIR,
    env: {
      ...process.env,
      PORT: String(MOCK_PORT),
      MOCK_SCENARIO: "kaoyan_math1",
      MOCK_TODAY: TODAY,
      MOCK_PLANNING_MODE: "enabled",
      MOCK_FRESH_START: "1",
    },
    stdio: "pipe",
  })
  await waitUp(`${MOCK_URL}/health`, "模拟后端", 20_000)

  const webProc = spawn(
    "node",
    ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
    {
      cwd: FRONTEND_DIR,
      env: {
        ...process.env,
        NODE_ENV: "production",
        ZHISHI_DEV_BACKEND: MOCK_URL,
        VITE_API_BASE: "",
      },
      stdio: "pipe",
    },
  )
  await waitUp(`${WEB_URL}/`, "前端服务", 90_000)
  await fetch(`${WEB_URL}/`).catch(() => undefined)
  return { mockProc, webProc }
}

async function run() {
  rmSync(WORK_DIR, { recursive: true, force: true })
  mkdirSync(FRAMES_DIR, { recursive: true })

  console.log("[1/4] Starting mock backend and Vite frontend server...")
  const { mockProc, webProc } = await startServers()

  // 创建 2 题精准闭环复测会话：
  // 第 1 题 (km-q-1) 暴露洛必达震荡反例陷阱 → 跳转 Tina 讲义 P.18 追问修复 →
  // 第 2 题 (km-q-3) 等价复测独立答对并交卷 → 自动核销任务 + 认知图谱 38%→78% 真实翻绿
  const quizRes = await jsonPost(`${MOCK_URL}/api/v1/quiz/sessions`, {
    title: "洛必达法则前置断点复测",
    question_ids: ["km-q-1", "km-q-3"],
  })
  const quizSessionId = quizRes.id

  // 预消除晨间弹窗，确保录制开场即纯净首页
  await jsonPost(`${MOCK_URL}/api/v1/planning/reminders/morning-1/ack`, { action: "dismissed" }).catch(() => undefined)

  let browser
  try {
    console.log(`[2/4] Launching Chromium Web (${VIEW_W}x${VIEW_H} @ ${DPR}x = ${VIEW_W * DPR}x${VIEW_H * DPR} Retina)...`)
    browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: [
        "--disable-gpu-sandbox",
        "--font-render-hinting=none",
        "--force-color-profile=srgb",
      ],
    })
    const context = await browser.newContext({
      viewport: { width: VIEW_W, height: VIEW_H },
      deviceScaleFactor: DPR,
      locale: "zh-CN",
    })
    await context.addInitScript(CURSOR_INIT_JS)
    const page = await context.newPage()

    // 预加载首页并等待字体/数据彻底就绪
    await page.goto(`${WEB_URL}/`, { waitUntil: "networkidle", timeout: 30_000 })
    await page.locator("text=今天想攻克哪一道题").first().waitFor({ state: "visible", timeout: 25_000 })
    await dismissMorningModal(page)
    await page.evaluate(() => document.fonts?.ready?.catch(() => undefined))
    await sleep(450)

    const cursor = new SmoothCursor(page)
    await cursor.place(-100, -100)
    await sleep(160)

    // 先保存一张超清 Retina 首页封面（零光标）
    await page.screenshot({ path: join(WORK_DIR, "poster_raw.png") })

    // 预热先修图谱路由后退回首页，确保切换瞬时零加载白屏
    await spaNav(page, "/analytics?tab=map")
    await waitVisible(page.locator("text=洛必达法则"), 10_000)
    await sleep(300)
    await spaNav(page, "/")
    await waitVisible(page.locator("text=回补洛必达法则前置断点并复测"), 10_000)
    await sleep(350)

    // 开启 CDP 无损 Retina PNG 帧采集
    const cdp = await context.newCDPSession(page)
    const frameRecords = []
    const pendingWrites = []
    let frameSeq = 0
    let recording = false
    let tStart = 0

    cdp.on("Page.screencastFrame", (event) => {
      const ackPromise = cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => undefined)
      if (!recording) return
      const relT = Math.max(0, nowSec() - tStart)
      const idx = ++frameSeq
      const filename = `f_${String(idx).padStart(5, "0")}.png`
      const outPath = join(FRAMES_DIR, filename)
      frameRecords.push({ file: filename, t: Number(relT.toFixed(4)) })
      const buf = Buffer.from(event.data, "base64")
      pendingWrites.push(Promise.all([ackPromise, writeFile(outPath, buf)]))
    })

    await cdp.send("Page.startScreencast", {
      format: "png",
      maxWidth: VIEW_W * DPR,
      maxHeight: VIEW_H * DPR,
      everyNthFrame: 1,
    })

    // 放置光标到自然起手位并开始计时录制
    await cursor.place(960, 290)
    await sleep(120)
    tStart = nowSec()
    recording = true

    // 手动补一帧 t=0 确保 0.000s 画面绝对完整
    const initPng = await page.screenshot()
    frameRecords.push({ file: "f_00000.png", t: 0.0 })
    pendingWrites.push(writeFile(join(FRAMES_DIR, "f_00000.png"), initPng))

    const relNow = () => Number((nowSec() - tStart).toFixed(3))
    const beats = []
    const subtitles = []
    const focusCues = []

    // =========================================================================
    // BEAT 01 · 规划（~0.0s – 7.2s）
    // 今日工作台（系统基于认知状态自动派发行动）→ 先修图谱（诊断前：38% 断点 + 下游表面熟悉）→ 点「完成今日任务」
    // =========================================================================
    const b1Start = relNow()
    console.log("[01 规划] 今日工作台 -> 先修图谱定位前置断点")
    await sleep(950)
    await cursor.moveToLocator(page.locator("text=回补洛必达法则前置断点并复测"), 460, 0.32, 0.5)
    await sleep(1350)
    const preMapSubStart = relNow()
    subtitles.push({
      start: b1Start,
      end: preMapSubStart,
      text: "打开即承接上次学习状态，系统已自动派发今日核心行动",
    })

    // 切入先修图谱查看为什么今天优先攻克洛必达
    await spaNav(page, "/analytics?tab=map")
    await waitVisible(page.locator("a:has-text('完成今日任务'), button:has-text('完成今日任务')"), 8_000)
    await sleep(550)

    // 采集诊断前先修图谱焦点坐标（完整包住洛必达 38% 风险节点 + 下游表面熟悉 + 右侧「完成今日任务」按钮）
    const preZoomStart = relNow()
    await cursor.moveToLocator(page.locator("button:has-text('洛必达法则')"), 420, 0.5, 0.5)
    await sleep(1750)

    // 移至右侧「完成今日任务」按钮点击进入执行
    const startTaskBtn = page.locator("a:has-text('完成今日任务'), button:has-text('完成今日任务')")
    await cursor.clickLocator(startTaskBtn, { moveMs: 460, visualOnly: true })
    await sleep(360)
    const preZoomEnd = relNow()

    focusCues.push({
      id: "zoom_prereq_before",
      start: preZoomStart,
      end: preZoomEnd,
      cx: 0.62,
      cy: 0.57,
      zoom: 1.20,
    })

    const b1End = relNow()
    subtitles.push({
      start: preMapSubStart,
      end: b1End,
      text: "识破「泰勒公式」表面熟悉，逆向定位前置断点「洛必达法则（38% 存在风险）」",
    })
    beats.push({
      index: "01",
      stage: "规划",
      label: "01 规划",
      caption: "识破「表面熟悉」，逆向定位前置断点并派发今日行动",
      start: b1Start,
      end: b1End,
    })
    console.log(`  done 01 规划 (${(b1End - b1Start).toFixed(2)}s)`)

    // =========================================================================
    // BEAT 02 · 执行（~7.2s – 13.8s）
    // 专项练习第 1 题（洛必达震荡反例）→ 作答踩坑 → 即时呈现公式错因诊断
    // =========================================================================
    const b2Start = b1End
    console.log("[02 执行] 专项练习踩坑 -> 暴露洛必达前提盲区")
    await spaNav(page, `/quiz/session?session_id=${quizSessionId}`)
    const wrongOpt = page.locator("button").filter({ hasText: /原极限一定不存在/ }).first()
    await wrongOpt.waitFor({ state: "visible", timeout: 8_000 })
    await sleep(1100)

    await cursor.clickLocator(wrongOpt, { moveMs: 400, ox: 0.35, oy: 0.5 })
    await sleep(380)
    const submitBtn1 = page.locator("button:has-text('提交答案')").first()
    await cursor.clickLocator(submitBtn1, { moveMs: 340 })
    await page.locator("text=回答错误").first().waitFor({ state: "visible", timeout: 6_000 })
    await sleep(220)

    // 把左侧题干与解析滚入舒适阅读位置，避免解析底部被截断
    const errZoomStart = relNow()
    await page.evaluate(() => {
      const target = [...document.querySelectorAll("p, div")].find((el) => el.textContent?.trim() === "解析")
      target?.scrollIntoView({ behavior: "smooth", block: "center" })
    })
    await sleep(2650)
    const errZoomEnd = relNow()

    focusCues.push({
      id: "zoom_wrong_diagnosis",
      start: errZoomStart,
      end: errZoomEnd,
      cx: 0.45,
      cy: 0.54,
      zoom: 1.22,
    })

    const b2End = relNow()
    subtitles.push({
      start: b2Start,
      end: b2End,
      text: "真实作答踩中震荡反例陷阱，即时诊断公式错因与前提盲区",
    })
    beats.push({
      index: "02",
      stage: "执行",
      label: "02 执行",
      caption: "真实作答暴露隐性错因，不止判对错",
      start: b2Start,
      end: b2End,
    })
    console.log(`  done 02 执行 (${(b2End - b2Start).toFixed(2)}s)`)

    // =========================================================================
    // BEAT 03 · 修复（~13.8s – 20.6s）
    // Tina 讲义 P.18 溯源 + 苏格拉底追问（不直接喂答案，引导看清三个前提）
    // =========================================================================
    const b3Start = b2End
    console.log("[03 修复] Tina 讲义 P.18 溯源追问拆透前提")
    await spaNav(page, "/tina?session=chat-kaoyan-lhopital")
    await page.locator("text=经典陷阱").first().waitFor({ state: "visible", timeout: 8_000 })
    await sleep(650)

    const citeLoc = page.locator("text=讲义 P.18").first()
    const tinaZoomStart = relNow()
    await cursor.moveToLocator(citeLoc, 450, 0.5, 0.5)
    await sleep(2150)

    // 光标柔和滑至学生顿悟与复测引导，视点丝滑自然
    await cursor.moveToLocator(page.locator("text=自动核销今日任务").first(), 620, 0.5, 0.5)
    await sleep(2250)
    const tinaZoomEnd = relNow()

    focusCues.push({
      id: "zoom_tina_socratic",
      start: tinaZoomStart,
      end: tinaZoomEnd,
      cx: 0.57,
      cy: 0.47,
      zoom: 1.24,
    })

    const b3End = relNow()
    subtitles.push({
      start: b3Start,
      end: b3End,
      text: "Tina 溯源讲义 P.18 苏格拉底追问，引导自己想通前提而非直接给答案",
    })
    beats.push({
      index: "03",
      stage: "修复",
      label: "03 修复",
      caption: "Tina 溯源讲义 P.18 苏格拉底追问，引导自己想通前提",
      start: b3Start,
      end: b3End,
    })
    console.log(`  done 03 修复 (${(b3End - b3Start).toFixed(2)}s)`)

    // =========================================================================
    // BEAT 04 · 验证与下一轮决策（~20.6s – 33.6s）
    // 等价复测独立答对 → 交卷实时同步回执 → 先修图谱 38% 存在风险 → 78% 已掌握 + 下游解除表面熟悉 + 下一步
    // =========================================================================
    const b4Start = b3End
    console.log("[04 验证] 等价复测答对交卷 -> 同步回执 -> 先修图谱翻绿与下一步")
    // 回到同一练习会话，自动定位到第 2 题等价复测 (km-q-3)
    await spaNav(page, `/quiz/session?session_id=${quizSessionId}`)
    const rightOpt = page.locator("button").filter({ hasText: /分子导数含 cos/ }).first()
    await rightOpt.waitFor({ state: "visible", timeout: 8_000 })
    await sleep(950)

    await cursor.clickLocator(rightOpt, { moveMs: 380, ox: 0.35, oy: 0.5 })
    await sleep(340)
    const submitBtn2 = page.locator("button:has-text('提交答案')").first()
    await cursor.clickLocator(submitBtn2, { moveMs: 320 })
    await page.locator("text=回答正确").first().waitFor({ state: "visible", timeout: 6_000 })
    await sleep(1050)

    // 点击「下一题」交卷并触发后端任务自动核销 + 认知状态更新
    const finishBtn = page.locator("button:has-text('下一题')").first()
    await cursor.clickLocator(finishBtn, { moveMs: 340 })
    await page.locator("text=本轮练习完成").first().waitFor({ state: "visible", timeout: 8_000 })
    await page.locator("text=已更新").first().waitFor({ state: "visible", timeout: 8_000 })
    await sleep(320)

    const syncLoc = page.locator("text=查看学情").first()
    const syncZoomStart = relNow()
    await cursor.moveToLocator(syncLoc, 420, 0.5, 0.5)
    await sleep(1750)
    await cursor.clickLocator(syncLoc, { moveMs: 120, visualOnly: true })
    await sleep(240)
    const syncZoomEnd = relNow()

    focusCues.push({
      id: "zoom_sync_receipt",
      start: syncZoomStart,
      end: syncZoomEnd,
      cx: 0.56,
      cy: 0.36,
      zoom: 1.24,
    })

    // 切入诊断后先修图谱：亲眼见证洛必达 38% → 78% 已掌握、泰勒/中值定理翻绿、下一步推进至「等价无穷小替换」
    const afterMapSubStart = relNow()
    subtitles.push({
      start: b4Start,
      end: afterMapSubStart,
      text: "换题独立复测通过，交卷自动核销今日任务并回写认知状态",
    })
    await spaNav(page, "/analytics?tab=map")
    await waitVisible(page.locator("button:has-text('等价无穷小替换')"), 8_000)
    await sleep(480)

    const afterNodeLoc = page.locator("button:has-text('洛必达法则')")
    const climaxStart = relNow()
    // 光标轻扫翻绿的「洛必达法则 (78%)」再落到新下一步「等价无穷小替换」
    await cursor.moveToLocator(afterNodeLoc, 440, 0.5, 0.5)
    await sleep(1650)
    await cursor.moveToLocator(page.locator("button:has-text('等价无穷小替换')"), 440, 0.5, 0.5)
    await sleep(2950)
    const climaxEnd = relNow()

    focusCues.push({
      id: "zoom_prereq_after",
      start: climaxStart,
      end: climaxEnd,
      cx: 0.61,
      cy: 0.54,
      zoom: 1.24,
      climax_badge: true,
    })

    const b4End = relNow()
    subtitles.push({
      start: afterMapSubStart,
      end: b4End,
      text: "「洛必达法则」升至 78% 已掌握，下游解除表面熟悉，自动推演下一步",
    })
    beats.push({
      index: "04",
      stage: "验证",
      label: "04 验证",
      caption: "独立复测过关，自动核销任务 · 状态跃迁并推演下一步",
      start: b4Start,
      end: b4End,
    })
    console.log(`  done 04 验证 (${(b4End - b4Start).toFixed(2)}s)`)

    // 补一帧定格尾帧
    const tailPng = await page.screenshot()
    const tailName = `f_${String(++frameSeq).padStart(5, "0")}.png`
    frameRecords.push({ file: tailName, t: b4End })
    pendingWrites.push(writeFile(join(FRAMES_DIR, tailName), tailPng))

    recording = false
    await cdp.send("Page.stopScreencast").catch(() => undefined)
    await Promise.all(pendingWrites)

    const timeline = {
      recorder_mode: "web_chromium_retina_2x",
      viewport: { width: VIEW_W, height: VIEW_H, dpr: DPR, pixel_width: VIEW_W * DPR, pixel_height: VIEW_H * DPR },
      total_duration: b4End,
      frame_count: frameRecords.length,
      beats,
      subtitles,
      focus_cues: focusCues,
      climax_window: {
        start: Number((climaxStart + 0.35).toFixed(3)),
        end: climaxEnd,
      },
    }

    writeFileSync(join(WORK_DIR, "frames.json"), JSON.stringify(frameRecords, null, 2), "utf8")
    writeFileSync(join(WORK_DIR, "timeline.json"), JSON.stringify(timeline, null, 2), "utf8")
    console.log(`[3/4] Captured ${frameRecords.length} Retina PNG frames, total=${b4End.toFixed(2)}s`)
    console.log(JSON.stringify(timeline, null, 2))
  } finally {
    await browser?.close().catch(() => undefined)
    mockProc?.kill("SIGKILL")
    webProc?.kill("SIGKILL")
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
