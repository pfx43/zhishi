/**
 * 竹渐本地客户端 · 全页面三端（桌面 / 平板 / 手机）高清截图管线
 *
 * 自动拉起（或复用）：
 *   1. kaoyan_math1 高拟真模拟后端（127.0.0.1:17798）
 *   2. Vite 生产模式前端服务（127.0.0.1:5178，/api 代理到模拟后端）
 *
 * 输出至 zhishi/deliverables/client-demo/screenshots/png/{desktop,tablet,mobile}/
 * 并写入 manifest.json 记录每张图尺寸、路由、标题、报错审计。
 *
 * 桌面端注入与 Electron preload.js 等价的 window.zhishi 桥，完整还原真实 Windows 40px 极简窗栏。
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const __dirname = dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = resolve(__dirname, "..", "..")
const REPO_ROOT = resolve(FRONTEND_DIR, "..")
const DELIVER_DIR = join(REPO_ROOT, "deliverables", "client-demo", "screenshots")
const PNG_DIR = join(DELIVER_DIR, "png")

const MOCK_PORT = Number(process.env.DEMO_MOCK_PORT || 17798)
const WEB_PORT = Number(process.env.DEMO_WEB_PORT || 5178)
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`
const TODAY = "2026-12-20"

const DEVICES = [
  {
    id: "desktop",
    label: "桌面端（Windows 客户端）",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    isMobile: false,
    hasTouch: false,
    injectElectron: true,
  },
  {
    id: "tablet",
    label: "平板端（横屏）",
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    isMobile: false,
    hasTouch: true,
    injectElectron: false,
  },
  {
    id: "mobile",
    label: "手机端（竖屏）",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    injectElectron: false,
  },
]

const ELECTRON_SHIM_SCRIPT = () => {
  window.zhishi = {
    isElectron: true,
    platform: "win32",
    backendUrl: window.location.origin,
    versions: { electron: "33.0.0", chrome: "130.0.0" },
    minimizeWindow: async () => undefined,
    toggleMaximizeWindow: async () => false,
    closeWindow: async () => undefined,
    isWindowMaximized: async () => false,
    onWindowMaximizedChange: () => () => undefined,
    getBackendLogs: async () => ({ lines: [], logFile: "", managed: true, running: true }),
    clearBackendLogs: async () => ({ ok: true }),
    openBackendLogFile: async () => ({ ok: true, message: "" }),
    openExternal: async () => true,
    onBackendLog: () => () => undefined,
  }
}

async function waitUp(url, label, timeoutMs = 60_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350))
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
  mockProc.stderr.on("data", (d) => process.stderr.write(`[mock] ${d}`))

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
  webProc.stderr.on("data", (d) => process.stderr.write(`[vite] ${d}`))

  await waitUp(`${WEB_URL}/`, "前端服务", 90_000)
  // Warm up index
  await fetch(`${WEB_URL}/`).catch(() => undefined)
  return { mockProc, webProc }
}

async function settlePage(page, extraMs = 700) {
  await page.waitForLoadState("domcontentloaded")
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined)
  await page.evaluate(() => document.fonts?.ready?.catch(() => undefined))
  // Wait briefly for KaTeX / Recharts / animations to finish settling
  await page.waitForTimeout(extraMs)
  // Dismiss any auto-popped morning rollover modal unless scene explicitly wants it
}

async function dismissMorningModal(page) {
  const skipBtn = page.locator("button:has-text('今天先不用提醒')").first()
  if (await skipBtn.isVisible({ timeout: 800 }).catch(() => false)) {
    await skipBtn.click().catch(() => undefined)
    await page.waitForTimeout(350)
    return
  }
  const btn = page.locator("button:has-text('稍后'), button:has-text('我知道了'), button:has-text('暂时跳过'), button[aria-label='Close']").first()
  if (await btn.isVisible({ timeout: 300 }).catch(() => false)) {
    const dialog = page.locator("[role='dialog']").filter({ hasText: /昨天|顺延|未完成|重新安排/ })
    if (await dialog.isVisible().catch(() => false)) {
      await btn.click().catch(() => undefined)
      await page.waitForTimeout(300)
    }
  }
}

function buildScenes(quizSessionId, targetedSessionId) {
  return [
    // 一级主导航（6）
    { id: "01-home-today", group: "一级导航", title: "今日工作台", route: "/" },
    { id: "02-library", group: "一级导航", title: "资料库", route: "/library" },
    { id: "03-practice", group: "一级导航", title: "刷题大厅", route: "/practice" },
    { id: "04-notes", group: "一级导航", title: "学习笔记", route: "/notes" },
    { id: "05-analytics", group: "一级导航", title: "学情概览", route: "/analytics", extraMs: 1100 },
    { id: "06-plugins", group: "一级导航", title: "插件中心", route: "/plugins" },

    // 核心二级业务页（24）
    { id: "07-calendar", group: "计划与对话", title: "动态学习日历", route: "/calendar", dismissModal: true },
    { id: "08-tina-chat", group: "计划与对话", title: "Tina 全屏对话与讲义溯源", route: "/tina?session=chat-kaoyan-lhopital", extraMs: 900 },
    { id: "09-doc-detail", group: "资料与伴读", title: "讲义详情", route: "/knowledge/doc/doc-gaoshu-1" },
    { id: "10-doc-upload", group: "资料与伴读", title: "导入资料", route: "/knowledge/upload" },
    { id: "11-companion-read", group: "资料与伴读", title: "讲义伴读（第 3 页）", route: "/companion/doc/doc-gaoshu-1?page=3", extraMs: 900 },
    { id: "12-study-graph", group: "学习与关卡", title: "章节导图", route: "/study/graph?doc=doc-gaoshu-1", extraMs: 1000 },
    { id: "13-study-workspace", group: "学习与关卡", title: "学习工作台（封面与目录）", route: "/study/workspace/doc-gaoshu-1", extraMs: 900 },
    { id: "14-study-chapter", group: "学习与关卡", title: "章节关卡学习", route: "/study/chapter/plan-mvt-2", extraMs: 800 },
    { id: "15-study-history", group: "学习与关卡", title: "章节学习记录", route: "/study/history/plan-limits-1" },
    { id: "16-quiz-doc", group: "刷题与真题", title: "讲义题库详情", route: "/quiz/doc/doc-gaoshu-1" },
    { id: "17-quiz-questions", group: "刷题与真题", title: "讲义题目列表", route: "/quiz/doc/doc-gaoshu-1/questions" },
    { id: "18-quiz-group", group: "刷题与真题", title: "资料包联合刷题", route: "/quiz/group/group-kaoyan-math1" },
    { id: "19-quiz-question-detail", group: "刷题与真题", title: "单题详情与作答历史", route: "/quiz/question/km-q-1" },
    { id: "20-quiz-session", group: "刷题与真题", title: "刷题会话进行中", route: `/quiz/session?session_id=${quizSessionId}` },
    { id: "21-exam-paper-overview", group: "刷题与真题", title: "真题试卷概览", route: "/exam-papers/doc-exam-2026" },
    { id: "22-exam-paper-detail", group: "刷题与真题", title: "真题试卷作答页", route: "/exam-papers/doc-exam-2026/paper" },
    { id: "23-question-gen", group: "资料与伴读", title: "按页智能出题", route: "/question-gen/doc/doc-gaoshu-1" },
    { id: "24-targeted-training", group: "刷题与真题", title: "洛必达薄弱专项训练", route: `/training/targeted/session/${targetedSessionId}` },
    { id: "25-analytics-report", group: "学情与报告", title: "阶段学情诊断报告", route: "/analytics/report" },
    { id: "26-note-detail", group: "笔记与解析", title: "笔记详情（公式渲染）", route: "/notes/km-note-1" },
    { id: "27-note-editor", group: "笔记与解析", title: "笔记编辑器", route: "/notes/km-note-1/edit" },
    { id: "28-doc-parse", group: "笔记与解析", title: "扫描件解析", route: "/doc-parse" },
    { id: "29-plugins-market", group: "插件生态", title: "插件市场", route: "/plugins/market" },

    // 账号与系统页（7）
    { id: "31-login", group: "账号与系统", title: "登录页", route: "/login", unauth: true },
    { id: "32-register", group: "账号与系统", title: "注册页", route: "/register", unauth: true },
    { id: "33-onboarding", group: "账号与系统", title: "极速冷启动引导", route: "/onboarding?replay=1" },
    { id: "34-profile", group: "账号与系统", title: "个人资料", route: "/profile" },
    { id: "35-points", group: "账号与系统", title: "积分中心", route: "/points" },
    { id: "36-settings", group: "账号与系统", title: "系统设置", route: "/settings" },
    { id: "37-settings-prompts", group: "账号与系统", title: "提示词模板浏览", route: "/settings/prompts/chat/tina_socratic" },

    // 关键交互态（4）
    {
      id: "38-state-calendar-rollover",
      group: "关键交互态",
      title: "日历 · 智能顺延预览弹窗",
      route: "/calendar",
      extraMs: 800,
      action: async (page) => {
        // Click smart reschedule / rollover button if dialog not already open
        const previewBtn = page.locator("button:has-text('智能顺延'), button:has-text('重新安排'), button:has-text('一键顺延')").first()
        if (await previewBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await previewBtn.click()
          await page.waitForTimeout(1000)
        }
      },
    },
    {
      id: "39-state-quiz-feedback",
      group: "关键交互态",
      title: "刷题 · 答错反馈与解析展开",
      route: `/quiz/session?session_id=${quizSessionId}`,
      extraMs: 700,
      action: async (page) => {
        // Click option A (for km-q-1 correct is B, so A triggers wrong + explanation!)
        const opt = page.locator("button").filter({ hasText: /^A\s|原极限一定不存在/ }).first()
        if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
          await opt.click()
          await page.waitForTimeout(400)
          const submitBtn = page.locator("button:has-text('提交'), button:has-text('确认'), button:has-text('检查')").first()
          if (await submitBtn.isVisible({ timeout: 800 }).catch(() => false)) {
            await submitBtn.click()
          }
          await page.waitForTimeout(800)
        }
      },
    },
    {
      id: "40-state-analytics-prereq-map",
      group: "关键交互态",
      title: "学情 · 可信认知网络先修图",
      route: "/analytics",
      dismissModal: true,
      extraMs: 1000,
      action: async (page) => {
        const mapTab = page.locator("button[role='tab']:has-text('知识地图'), button:has-text('知识地图')").first()
        if (await mapTab.isVisible({ timeout: 2000 }).catch(() => false)) {
          await mapTab.click()
          await page.waitForTimeout(1400)
        }
      },
    },
    {
      id: "42-state-analytics-relation-graph",
      group: "关键交互态",
      title: "学情 · 跨领域关系图谱星图",
      route: "/analytics",
      dismissModal: true,
      extraMs: 1000,
      action: async (page) => {
        const mapTab = page.locator("button[role='tab']:has-text('知识地图'), button:has-text('知识地图')").first()
        if (await mapTab.isVisible({ timeout: 2000 }).catch(() => false)) {
          await mapTab.click()
          await page.waitForTimeout(900)
        }
        const relBtn = page.locator("button:has-text('关系图谱')").first()
        if (await relBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await relBtn.click()
          await page.waitForTimeout(1800)
        }
      },
    },
    {
      id: "41-state-tina-rail-open",
      group: "关键交互态",
      title: "今日 · Tina 伴读侧栏展开",
      route: "/",
      extraMs: 700,
      action: async (page, device) => {
        if (device.id === "mobile") {
          const mobileBtn = page.locator("button[aria-label*='Tina'], a[aria-label*='Tina'], button:has-text('Tina')").first()
          if (await mobileBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
            await mobileBtn.click()
            await page.waitForTimeout(800)
          }
        } else {
          const tinaBtn = page.locator("button[aria-label='Tina 伴读']").first()
          if (await tinaBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
            await tinaBtn.click()
            await page.waitForTimeout(800)
          }
        }
      },
    },
  ]
}

async function main() {
  const onlyDevice = process.env.ONLY_DEVICE || ""
  const activeDevices = onlyDevice ? DEVICES.filter((d) => d.id === onlyDevice) : DEVICES
  const onlyScene = process.env.ONLY_SCENE || ""

  if (!onlyDevice && !onlyScene) {
    rmSync(PNG_DIR, { recursive: true, force: true })
  }
  for (const d of activeDevices) {
    mkdirSync(join(PNG_DIR, d.id), { recursive: true })
  }

  console.log("[1/4] Starting mock backend and Vite dev server (production mode)...")
  const { mockProc, webProc } = await startServers()
  let browser

  try {
    // Seed a dedicated active quiz session and targeted training session for deterministic URLs
    const quizRes = await jsonPost(`${MOCK_URL}/api/v1/quiz/sessions`, {
      title: "洛必达法则与泰勒公式专项练习",
      question_ids: ["km-q-1", "km-q-2", "km-q-3", "km-q-4"],
    })
    const targetedRes = await jsonPost(`${MOCK_URL}/api/v1/training/targeted/start`, {
      force_new: true,
    })
    const quizSessionId = quizRes.id
    const targetedSessionId = targetedRes.session.id
    const allScenes = buildScenes(quizSessionId, targetedSessionId)
    const scenes = onlyScene ? allScenes.filter((s) => s.id.includes(onlyScene)) : allScenes

    console.log(`[2/4] Launching Chromium to capture ${scenes.length} scenes × ${activeDevices.length} devices...`)
    browser = await chromium.launch({
      headless: true,
      channel: process.env.PW_CHANNEL || "chrome",
    })

    const manifest = {
      generated_at: new Date().toISOString(),
      scenario: "kaoyan_math1",
      today: TODAY,
      theme: "light (foggy academic)",
      devices: activeDevices.map(({ id, label, viewport, deviceScaleFactor, injectElectron }) => ({
        id,
        label,
        width: viewport.width,
        height: viewport.height,
        pixel_width: viewport.width * deviceScaleFactor,
        pixel_height: viewport.height * deviceScaleFactor,
        device_scale_factor: deviceScaleFactor,
        electron_shell: injectElectron,
      })),
      scenes: [],
    }

    const sceneRecordMap = new Map()
    for (const s of scenes) {
      sceneRecordMap.set(s.id, {
        id: s.id,
        group: s.group,
        title: s.title,
        route: s.route,
        files: {},
        errors: {},
      })
    }

    for (const device of activeDevices) {
      console.log(`\n── Device: ${device.id} (${device.viewport.width}x${device.viewport.height} @${device.deviceScaleFactor}x) ──`)
      const ctx = await browser.newContext({
        viewport: device.viewport,
        deviceScaleFactor: device.deviceScaleFactor,
        isMobile: device.isMobile,
        hasTouch: device.hasTouch,
        timezoneId: "Asia/Shanghai",
        reducedMotion: "reduce",
      })
      if (device.injectElectron) {
        await ctx.addInitScript(ELECTRON_SHIM_SCRIPT)
      }
      // Pre-suppress morning rollover modal on unrelated pages via localStorage if needed; we also dismiss actively
      await ctx.addInitScript(() => {
        try {
          window.localStorage.setItem("zhishi_theme_mode", "light")
        } catch {}
      })

      const page = await ctx.newPage()
      let currentErrors = []
      page.on("pageerror", (err) => currentErrors.push(`pageerror: ${err.message}`))
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          const text = msg.text()
          if (!text.includes("favicon") && !text.includes("Failed to load resource: the server responded with a status of 404")) {
            currentErrors.push(`console.error: ${text}`)
          }
        }
      })
      page.on("response", (res) => {
        const status = res.status()
        const url = res.url()
        if (status >= 400 && !url.includes("/favicon") && !url.includes("/auth/me") && !url.includes("/__mock/")) {
          // Only record non-auth 4xx/5xx API failures
          currentErrors.push(`http ${status}: ${new URL(url).pathname}`)
        }
      })

      let authIsOn = true
      await jsonPost(`${MOCK_URL}/__mock/config`, { authenticated: true })

      for (const scene of scenes) {
        // Flip auth state only when needed
        const wantAuth = !scene.unauth
        if (wantAuth !== authIsOn) {
          await jsonPost(`${MOCK_URL}/__mock/config`, { authenticated: wantAuth })
          authIsOn = wantAuth
        }
        // Reset quiz feedback scene answer before visiting 39-state-quiz-feedback
        if (scene.id === "39-state-quiz-feedback") {
          // Create fresh quiz session specifically for wrong-answer screenshot
          const fresh = await jsonPost(`${MOCK_URL}/api/v1/quiz/sessions`, {
            title: "洛必达法则与泰勒公式专项练习",
            question_ids: ["km-q-1", "km-q-2", "km-q-3", "km-q-4"],
          })
          scene.route = `/quiz/session?session_id=${fresh.id}`
        }

        currentErrors = []
        await page.goto(`${WEB_URL}${scene.route}`, { waitUntil: "domcontentloaded", timeout: 30_000 })
        await settlePage(page, scene.extraMs ?? 650)
        if (scene.dismissModal || scene.group === "一级导航" || scene.id === "07-calendar") {
          await dismissMorningModal(page)
        }
        if (scene.action) {
          await scene.action(page, device)
        }
        // Force hide any transient toast for clean archival screenshots
        await page.evaluate(() => {
          document.querySelectorAll("[data-sonner-toaster]").forEach((el) => {
            el.style.opacity = "0"
          })
        })
        await page.waitForTimeout(120)

        const fileName = `${scene.id}.png`
        const outPath = join(PNG_DIR, device.id, fileName)
        await page.screenshot({ path: outPath, fullPage: false })

        const rec = sceneRecordMap.get(scene.id)
        rec.files[device.id] = `png/${device.id}/${fileName}`
        if (currentErrors.length > 0) {
          rec.errors[device.id] = currentErrors
          console.log(`  [WARN] ${scene.id} (${currentErrors.length} issues): ${currentErrors[0]}`)
        } else {
          console.log(`  [OK]   ${scene.id}`)
        }
      }

      // Restore auth
      await jsonPost(`${MOCK_URL}/__mock/config`, { authenticated: true })
      await ctx.close()
    }

    const manifestPath = join(DELIVER_DIR, "manifest.json")
    if ((onlyScene || onlyDevice) && existsSync(manifestPath)) {
      const existing = JSON.parse(readFileSync(manifestPath, "utf8"))
      existing.generated_at = manifest.generated_at
      const byId = new Map((existing.scenes || []).map((s) => [s.id, s]))
      for (const updated of sceneRecordMap.values()) {
        const prev = byId.get(updated.id)
        if (prev) {
          prev.files = { ...(prev.files || {}), ...updated.files }
          prev.errors = { ...(prev.errors || {}) }
          for (const d of activeDevices) {
            if (updated.errors[d.id]) prev.errors[d.id] = updated.errors[d.id]
            else delete prev.errors[d.id]
          }
        } else {
          existing.scenes.push(updated)
        }
      }
      writeFileSync(manifestPath, JSON.stringify(existing, null, 2), "utf8")
      manifest.scenes = [...sceneRecordMap.values()]
    } else {
      manifest.scenes = [...sceneRecordMap.values()]
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8")
    }
    console.log(`\n[4/4] Done! Saved ${manifest.scenes.length} scenes × ${activeDevices.length} devices -> ${PNG_DIR}`)
    console.log(`Manifest -> ${manifestPath}`)

    const totalWarnings = manifest.scenes.reduce((n, s) => n + Object.keys(s.errors).length, 0)
    console.log(`Total scenes with warnings/errors: ${totalWarnings}`)
  } finally {
    await browser?.close().catch(() => undefined)
    mockProc?.kill("SIGKILL")
    webProc?.kill("SIGKILL")
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
