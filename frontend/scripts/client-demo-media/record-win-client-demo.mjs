/**
 * 竹渐 Windows 本地客户端 · 5 幕实景演示视频自动化录制脚本（SPA 零闪屏精修版）
 * ----------------------------------------------------------------------------
 * 1. 拉起真实 Windows Electron 客户端（zhishi/desktop/app/electron/main.js）
 * 2. 全程 SPA 无刷新导航（零「正在检测服务器连接…」/ 零「离线模式」闪烁）
 * 3. 等首页真实渲染完毕 + 晨间弹窗关闭后才抓高清封面并启动计时
 * 4. 紧凑黄金节奏：约 36–42 秒走完 5 幕完整闭环
 */
import { spawn, execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, _electron as electron } from "@playwright/test"

const __dirname = dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = resolve(__dirname, "..", "..")
const REPO_ROOT = resolve(FRONTEND_DIR, "..")
const OUT_DIR = join(REPO_ROOT, "deliverables", "client-demo", "video")
const WORK_DIR = join(OUT_DIR, ".work")
const ELECTRON_EXE = join(REPO_ROOT, "desktop", "app", "node_modules", "electron", "dist", "electron.exe")
const ELECTRON_MAIN = join(REPO_ROOT, "desktop", "app", "electron", "main.js")

const MOCK_PORT = Number(process.env.DEMO_MOCK_PORT || 17799)
const WEB_PORT = Number(process.env.DEMO_WEB_PORT || 5179)
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`
const TODAY = "2026-12-20"
const VIEW_W = 1600
const VIEW_H = 900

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
      filter: drop-shadow(0 2px 5px rgba(20, 35, 29, 0.28));
      will-change: transform;
    }
    .__demo-ripple {
      position: fixed; width: 14px; height: 14px;
      margin-left: -7px; margin-top: -7px;
      border-radius: 9999px;
      border: 2.5px solid rgba(79, 116, 102, 0.85);
      background: rgba(79, 116, 102, 0.22);
      pointer-events: none; z-index: 2147483646;
      animation: __demoRippleAnim 440ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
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
                fill="#1D2B25" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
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
    setTimeout(() => r.remove(), 480);
  };

  window.__demoSpaNav = (path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  window.__demoSmoothScroll = (targetY, durationMs = 550) => {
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
    await sleep(300)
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

function probeDuration(videoPath) {
  return Number(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", videoPath,
  ], { encoding: "utf8" }).trim())
}

class SmoothCursor {
  constructor(page) {
    this.page = page
    this.x = 800
    this.y = 450
  }
  async place(x, y) {
    this.x = x
    this.y = y
    await this.page.mouse.move(x, y).catch(() => undefined)
    await this.page.evaluate(([px, py]) => window.__demoSetCursor?.(px, py), [x, y])
  }
  async moveTo(tx, ty, durationMs = 380) {
    const sx = this.x
    const sy = this.y
    const dist = Math.hypot(tx - sx, ty - sy)
    const arc = Math.min(24, dist * 0.08) * (ty >= sy ? 1 : -1)
    const mx = (sx + tx) / 2
    const my = (sy + ty) / 2 + arc
    const steps = Math.max(10, Math.round(durationMs / 26))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const cx = (1 - e) * (1 - e) * sx + 2 * (1 - e) * e * mx + e * e * tx
      const cy = (1 - e) * (1 - e) * sy + 2 * (1 - e) * e * my + e * e * ty
      await this.place(cx, cy)
      await sleep(14)
    }
  }
  async firstVisibleBox(locator) {
    const cnt = await locator.count().catch(() => 0)
    for (let i = 0; i < Math.min(cnt, 6); i++) {
      const el = locator.nth(i)
      try {
        if (!(await el.isVisible())) continue
        const box = await el.boundingBox()
        if (box && box.width > 0 && box.height > 0) return box
      } catch { continue }
    }
    return null
  }
  async moveToLocator(locator, durationMs = 360, ox = 0.5, oy = 0.5) {
    const box = await this.firstVisibleBox(locator)
    if (!box) return null
    const tx = box.x + box.width * ox
    const ty = box.y + box.height * oy
    await this.moveTo(tx, ty, durationMs)
    return { tx, ty }
  }
  async clickLocator(locator, { moveMs = 340, ox = 0.5, oy = 0.5 } = {}) {
    const pos = await this.moveToLocator(locator, moveMs, ox, oy)
    if (!pos) return false
    await sleep(60)
    await this.page.evaluate(([x, y]) => window.__demoRipple?.(x, y), [pos.tx, pos.ty])
    await this.page.mouse.click(pos.tx, pos.ty)
    return true
  }
}

async function dismissMorningModal(page) {
  for (let i = 0; i < 6; i++) {
    const skipBtn = page.locator("button:has-text('今天先不用提醒')").first()
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click().catch(() => undefined)
      await sleep(450)
      return true
    }
    await sleep(250)
  }
  return false
}

async function spaNav(page, path) {
  await page.evaluate((p) => window.__demoSpaNav?.(p), path)
  await sleep(300)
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

async function launchElectronRecorder(videoDir) {
  console.log("[2/4] Launching REAL Windows Electron client with recordVideo...")
  const electronApp = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: [ELECTRON_MAIN, "--dev"],
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: WEB_URL,
      ZHISHI_BACKEND_URL: MOCK_URL,
    },
    recordVideo: { dir: videoDir, size: { width: VIEW_W, height: VIEW_H } },
  })
  const ctx = electronApp.context()
  await ctx.addInitScript(CURSOR_INIT_JS)

  let page = null
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    for (const w of electronApp.windows()) {
      if (w.url().startsWith(WEB_URL)) { page = w; break }
    }
    if (page) break
    await sleep(250)
  }
  if (!page) page = await electronApp.firstWindow()
  await electronApp.evaluate(({ BrowserWindow }, { w, h }) => {
    const all = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
    const main = all.find((win) => win.webContents.getURL().startsWith("http")) ?? all[0]
    if (main) {
      main.setContentSize(w, h)
      main.center()
    }
  }, { w: VIEW_W, h: VIEW_H })
  await page.evaluate(CURSOR_INIT_JS)
  return {
    mode: "electron",
    page,
    close: async () => {
      const video = page.video()
      await electronApp.close()
      return video ? await video.path() : null
    },
  }
}

async function run() {
  mkdirSync(WORK_DIR, { recursive: true })
  const videoDir = join(WORK_DIR, "raw_video")
  rmSync(videoDir, { recursive: true, force: true })
  mkdirSync(videoDir, { recursive: true })

  console.log("[1/4] Starting mock backend and Vite frontend server...")
  const { mockProc, webProc } = await startServers()

  // Seed fresh quiz session before recording
  const quizRes = await jsonPost(`${MOCK_URL}/api/v1/quiz/sessions`, {
    title: "洛必达法则前置断点复测",
    question_ids: ["km-q-1", "km-q-2", "km-q-3"],
  })
  const quizSessionId = quizRes.id

  let recorder
  try {
    recorder = await launchElectronRecorder(videoDir)
    const { page } = recorder

    // Wait thoroughly for REAL Home UI to render and morning modal to dismiss
    await page.locator("text=今天想攻克哪一道题").first().waitFor({ state: "visible", timeout: 25_000 })
    await sleep(500)
    await dismissMorningModal(page)
    await sleep(600)
    await page.evaluate(() => document.fonts?.ready?.catch(() => undefined))

    // Also pre-ack reminder in case modal raced slightly
    await jsonPost(`${MOCK_URL}/api/v1/planning/reminders/morning-1/ack`, { action: "dismissed" }).catch(() => undefined)
    await page.waitForTimeout(300)

    // Save crystal-clear poster of clean Home screen (ZERO modal, ZERO cursor)
    const cursor = new SmoothCursor(page)
    await cursor.place(-100, -100)
    await sleep(180)
    await page.screenshot({ path: join(WORK_DIR, "poster_raw.png") })

    // Place cursor inside viewport before recording Act 01 anchor
    await cursor.place(1120, 320)
    await sleep(180)

    const marks = []
    const logAct = (label, t0) => console.log(`  done ${label} (${(nowSec() - t0).toFixed(2)}s)`)

    // =========================================================================
    // ACT 01 · 今日与动态日历 (~7.5s)
    // =========================================================================
    const t1 = nowSec()
    console.log("[Act 01] 今日工作台 -> 动态日历智能顺延")
    await sleep(1200)
    await cursor.moveToLocator(page.locator("text=回补洛必达法则前置断点并复测").first(), 400, 0.35, 0.5)
    await sleep(600)
    // Click the segmented "日历" button cleanly via SPA
    const calBtn = page.locator("button:has-text('日历'), a[href='/calendar']").first()
    if (!(await cursor.clickLocator(calBtn, { moveMs: 360 }))) {
      await spaNav(page, "/calendar")
    }
    await page.locator("button:has-text('智能顺延')").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(850)
    // Click "智能顺延" to reveal AI catch-up buffer day preview modal
    await cursor.clickLocator(page.locator("button:has-text('智能顺延')").first(), { moveMs: 380 })
    await page.locator("text=弹性缓冲日").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined)
    await sleep(2200)
    await page.keyboard.press("Escape")
    await sleep(250)
    const t1End = nowSec()
    logAct("Act 01", t1)
    marks.push(["01", "今日与日历", "Windows 客户端一屏聚焦今日行动，逾期任务自动匹配缓冲日顺延", t1, t1End])

    // =========================================================================
    // ACT 02 · 资料库与讲义伴读 (~7.5s)
    // =========================================================================
    const t2 = t1End
    console.log("[Act 02] 资料库 -> 讲义伴读")
    await cursor.clickLocator(page.locator("aside a[href='/library']").first(), { moveMs: 360 })
    await page.locator("text=高数核心讲义").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(1300)
    await cursor.moveToLocator(page.locator("text=2026 年考研数学一真题卷").first(), 360, 0.35, 0.5)
    await sleep(550)
    // SPA jump directly into Companion Reading Page 3 (L'Hopital counterexample)
    await spaNav(page, "/companion/doc/doc-gaoshu-1?page=3")
    await page.locator("text=第三章 · 洛必达法则").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(1500)
    await page.evaluate(() => window.__demoSmoothScroll?.(190, 620))
    await sleep(1100)
    const t2End = nowSec()
    logAct("Act 02", t2)
    marks.push(["02", "资料与伴读", "本地讲义真题统一管理，双栏精读公式原页并随时联动伴学摘录", t2, t2End])

    // =========================================================================
    // ACT 03 · 精准刷题与即时解析 (~8.0s)
    // =========================================================================
    const t3 = t2End
    console.log("[Act 03] 刷题大厅 -> 洛必达断点即时判题")
    await cursor.clickLocator(page.locator("aside a[href='/practice']").first(), { moveMs: 360 })
    await page.locator("text=按资料开始刷题").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(1100)
    await spaNav(page, `/quiz/session?session_id=${quizSessionId}`)
    const optA = page.locator("button").filter({ hasText: /原极限一定不存在/ }).first()
    await optA.waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(900)
    await cursor.clickLocator(optA, { moveMs: 380 })
    await sleep(400)
    const submitBtn = page.locator("button:has-text('提交答案')").first()
    if (await submitBtn.isVisible().catch(() => false)) {
      await cursor.clickLocator(submitBtn, { moveMs: 360 })
    }
    await page.locator("text=回答错误").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined)
    await sleep(1900)
    await page.evaluate(() => window.__demoSmoothScroll?.(180, 500))
    await sleep(900)
    const t3End = nowSec()
    logAct("Act 03", t3)
    marks.push(["03", "刷题与核销", "直击洛必达法则前置断点，即时呈现公式解析与错因诊断", t3, t3End])

    // =========================================================================
    // ACT 04 · Tina 辅导与笔记沉淀 (~7.5s)
    // =========================================================================
    const t4 = t3End
    console.log("[Act 04] Tina 讲义溯源对话 -> 公式笔记沉淀")
    await spaNav(page, "/tina?session=chat-kaoyan-lhopital")
    await page.locator("text=经典陷阱").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(1600)
    await cursor.moveToLocator(page.locator("text=讲义 P.18").first(), 380, 0.5, 0.5)
    await sleep(750)
    await cursor.clickLocator(page.locator("aside a[href='/notes']").first(), { moveMs: 360 })
    await page.locator("text=洛必达法则三个前提与经典反例").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(950)
    await cursor.clickLocator(page.locator("text=洛必达法则三个前提与经典反例").first(), { moveMs: 360 })
    await page.locator("text=三个必查前提").first().waitFor({ state: "visible", timeout: 6000 }).catch(() => undefined)
    await sleep(1600)
    const t4End = nowSec()
    logAct("Act 04", t4)
    marks.push(["04", "Tina 与笔记", "苏格拉底追问逐句标注讲义页码，推导与公式一键沉淀为笔记", t4, t4End])

    // =========================================================================
    // ACT 05 · 认知星图与插件生态 (~9.5s)
    // =========================================================================
    const t5 = t4End
    console.log("[Act 05] 学情(先修图+关系图谱) -> 插件中心")
    await cursor.clickLocator(page.locator("aside a[href='/analytics']").first(), { moveMs: 360 })
    await page.locator("text=当前诊断焦点").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined)
    await sleep(1050)
    const mapTab = page.locator("button:has-text('知识地图')").first()
    await mapTab.waitFor({ state: "visible", timeout: 6000 }).catch(() => undefined)
    await cursor.clickLocator(mapTab, { moveMs: 360 })
    await sleep(1800)
    const relBtn = page.locator("button:has-text('关系图谱')").first()
    if (await relBtn.isVisible().catch(() => false)) {
      await cursor.clickLocator(relBtn, { moveMs: 360 })
      await sleep(1900)
    }
    await cursor.clickLocator(page.locator("aside a[href='/plugins']").first(), { moveMs: 380 })
    await page.locator("text=可信认知网络").first().waitFor({ state: "visible", timeout: 6000 }).catch(() => undefined)
    await sleep(1250)
    await cursor.moveToLocator(page.locator("text=英语生词本").first(), 360, 0.5, 0.5)
    await sleep(1050)
    const t5End = nowSec()
    logAct("Act 05", t5)
    marks.push(["05", "星图与插件", "跨领域认知星图实时追踪掌握五态，本地插件中心自由扩展工具", t5, t5End])

    const tRecEnd = nowSec()
    const rawWebm = await recorder.close()
    recorder = null

    if (!rawWebm || !existsSync(rawWebm)) throw new Error("未生成原始录制视频文件")
    const targetWebm = join(WORK_DIR, "raw_1080p.webm")
    if (existsSync(targetWebm)) rmSync(targetWebm)
    copyFileSync(rawWebm, targetWebm)

    const rawDur = probeDuration(targetWebm)
    const totalDur = Number((t5End - t1).toFixed(3))
    const trimStart = Math.max(0, Number((rawDur - (tRecEnd - t1)).toFixed(3)))
    const chapters = marks.map(([index, label, caption, st, en]) => ({
      index,
      label,
      caption,
      start: Number((st - t1).toFixed(3)),
      end: Number((en - t1).toFixed(3)),
    }))
    const timeline = {
      recorder_mode: "electron",
      raw_webm_duration: Number(rawDur.toFixed(3)),
      trim_start: trimStart,
      total_duration: totalDur,
      chapters,
    }
    writeFileSync(join(WORK_DIR, "timeline.json"), JSON.stringify(timeline, null, 2), "utf8")
    console.log(`[4/4] Saved ${targetWebm} (mode=electron, raw=${rawDur.toFixed(2)}s, trim=${trimStart.toFixed(2)}s, total=${totalDur.toFixed(2)}s)`)
    console.log(JSON.stringify(timeline, null, 2))
  } finally {
    if (recorder) await recorder.close().catch(() => undefined)
    mockProc?.kill("SIGKILL")
    webProc?.kill("SIGKILL")
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
