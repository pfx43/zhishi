/**
 * 考研数学一（高数一）全周期高拟真演示场景。
 * 仅在 MOCK_SCENARIO=kaoyan_math1 时由 mock-preview-server.mjs 启用；
 * 默认模式不受任何影响，确保 Playwright E2E 零回归。
 */

import {
  KAOYAN_DOC_EXAM_ID,
  KAOYAN_DOC_EXAM_NAME,
  createExtraKaoyanQuestions,
  createSeededKaoyanChats,
  createSeededStudyPlans,
} from "./kaoyan-pages-data.mjs"

export const KAOYAN_DEFAULT_TODAY = "2026-12-20"
export const KAOYAN_ACCOUNT = "kaoyan.demo@bamborder.test"
export const KAOYAN_GOAL_TARGET_DATE = "2027-01-10"
export const KAOYAN_DOC_ID = "doc-gaoshu-1"
export const KAOYAN_DOC_NAME = "考研数学一 · 高数核心讲义（冲刺版）"
export const KAOYAN_DOC_LINALG_ID = "doc-linalg-1"
export const KAOYAN_DOC_LINALG_NAME = "考研数学一 · 线性代数矩阵提纲"

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

export function shiftISO(base, days) {
  return new Date(Date.parse(base) + days * 86_400_000).toISOString().slice(0, 10)
}

export function shortDateCN(iso) {
  const [, m, d] = iso.split("-").map(Number)
  return `${m}/${d}`
}

export function weekdayCN(iso) {
  return WEEKDAY_CN[new Date(Date.parse(iso)).getUTCDay()]
}

export function makeKaoyanPdfBuffer() {
  const lines = [
    "BT /F1 16 Tf 52 780 Td (Kaoyan Math I - Higher Mathematics Core Notes) Tj ET",
    "BT /F1 12 Tf 52 745 Td (1. L'Hopital Rule: 3 Prerequisites) Tj ET",
    "BT /F1 11 Tf 52 722 Td (- Indeterminate form: 0/0 or inf/inf) Tj ET",
    "BT /F1 11 Tf 52 702 Td (- Both f and g differentiable in punctured neighborhood) Tj ET",
    "BT /F1 11 Tf 52 682 Td (- Limit of f'(x)/g'(x) exists or is infinity (otherwise rule fails!)) Tj ET",
    "BT /F1 12 Tf 52 646 Td (2. Classic Counterexample: lim (x + sin x) / x as x -> inf) Tj ET",
    "BT /F1 12 Tf 52 612 Td (3. Taylor Expansion vs Equivalent Infinitesimal Substitution) Tj ET",
  ]
  const text = lines.join("\n")
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, "0") + " 00000 n \n"
  })
  const xref = Buffer.byteLength(pdf)
  return Buffer.from(
    `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  )
}

export function makeKaoyanCaptchaSvg(code = "K7mX9") {
  const colors = ["#1f4e5f", "#2c6e49", "#4a3f55", "#7f3f2d", "#24527a"]
  const chars = code.split("").map((ch, idx) => {
    const x = 18 + idx * 21
    const y = 26 + ((idx % 2 === 0 ? -1 : 1) * 3)
    const rot = (idx % 2 === 0 ? -1 : 1) * (8 + idx * 2)
    return `<text x="${x}" y="${y}" fill="${colors[idx % colors.length]}" font-family="Consolas, monospace" font-size="22" font-weight="700" transform="rotate(${rot} ${x} ${y})">${ch}</text>`
  }).join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="132" height="44" viewBox="0 0 132 44">` +
    `<rect width="132" height="44" rx="6" fill="#f3f5f4"/>` +
    `<path d="M6 12 Q42 30 78 14 T126 24" stroke="#9db2b8" stroke-width="1.3" fill="none" opacity="0.8"/>` +
    `<path d="M10 34 Q48 10 88 32 T124 12" stroke="#b5a397" stroke-width="1.1" fill="none" opacity="0.75"/>` +
    `<circle cx="24" cy="9" r="1.4" fill="#899ea4"/><circle cx="62" cy="36" r="1.2" fill="#9a8c82"/>` +
    `<circle cx="101" cy="8" r="1.5" fill="#7c9885"/><circle cx="118" cy="35" r="1.2" fill="#8d9ca1"/>` +
    `${chars}</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
}

export function createKaoyanQuestions() {
  const raw = [
    {
      id: "km-q-1",
      question_id: "km-q-1",
      document_id: KAOYAN_DOC_ID,
      order_index: 0,
      stem: "当 x → ∞ 时，求 lim (x + sin x) / x 时若直接使用洛必达法则得到 (1 + cos x)/1 极限不存在，以下判断正确的是？",
      question_type: "single_choice",
      tags: ["洛必达法则", "极限概念"],
      answered: false,
      options: [
        { key: "A", text: "不能断言原极限不存在，应拆分分子为 1 + sin x / x 得极限 1" },
        { key: "B", text: "原极限一定不存在，因为导数比值的极限不存在" },
        { key: "C", text: "应连续使用第二次洛必达法则直至 cos x 消失" },
      ],
      correct_answer: "A",
      explanation: "洛必达法则是充分条件而非必要条件：当 lim f'(x)/g'(x) 不存在（且非 ∞）时，法则失效，不能反推原极限不存在。",
    },
    {
      id: "km-q-2",
      question_id: "km-q-2",
      document_id: KAOYAN_DOC_ID,
      order_index: 1,
      stem: "计算 lim(x→0) (sin x − x) / x³ 时，下列哪种做法最不易出错？",
      question_type: "single_choice",
      tags: ["洛必达法则", "等价无穷小替换", "泰勒公式"],
      answered: false,
      options: [
        { key: "A", text: "将 sin x 泰勒展开至 x³ 项：x − x³/6 + o(x³)，得 −1/6" },
        { key: "B", text: "直接在分子中把 sin x 等价替换为 x，得 0" },
        { key: "C", text: "忽略高阶无穷小余项直接拆分成两个分式相减" },
      ],
      correct_answer: "A",
      explanation: "加减法中使用等价无穷小替换若导致主部相消会丢精度；泰勒展开到与分母同阶（三阶）或连续验证洛必达条件才严谨。",
    },
    {
      id: "km-q-3",
      question_id: "km-q-3",
      document_id: KAOYAN_DOC_ID,
      order_index: 2,
      stem: "关于函数在 x=0 处的 0/0 型极限 lim(x→0) (x² sin(1/x)) / sin x，使用洛必达法则时哪个前提被破坏了？",
      question_type: "single_choice",
      tags: ["洛必达法则", "导数概念"],
      answered: false,
      options: [
        { key: "A", text: "分子导数含 cos(1/x) 震荡，导致导数比值极限不存在" },
        { key: "B", text: "该极限不是 0/0 型不定式" },
        { key: "C", text: "sin x 在 0 的去心邻域内不可导" },
      ],
      correct_answer: "A",
      explanation: "原式确实是 0/0 型，但分子求导后出现 2x sin(1/x) − cos(1/x)，在 x→0 时振荡无极限，因此洛必达法则失效，需改用 sin x ~ x 与有界量乘无穷小得 0。",
    },
    {
      id: "km-q-4",
      question_id: "km-q-4",
      document_id: KAOYAN_DOC_ID,
      order_index: 3,
      stem: "在应用拉格朗日中值定理证明不等式 f(b) − f(a) > m(b − a) 时，首先必须核验的核心条件是？",
      question_type: "single_choice",
      tags: ["微分中值定理"],
      answered: false,
      options: [
        { key: "A", text: "f 在闭区间 [a, b] 连续且在开区间 (a, b) 可导" },
        { key: "B", text: "f 在闭区间 [a, b] 上必须二阶可导" },
        { key: "C", text: "端点值 f(a) 与 f(b) 必须相等" },
      ],
      correct_answer: "A",
      explanation: "拉格朗日中值定理只要求闭连续、开可导；f(a)=f(b) 是罗尔定理的额外条件。",
    },
    {
      id: "km-q-5",
      question_id: "km-q-5",
      document_id: KAOYAN_DOC_ID,
      order_index: 4,
      stem: "用泰勒公式证明与区间中点或某点二阶导数相关的不等式时，通常应优先选用哪种余项？",
      question_type: "single_choice",
      tags: ["泰勒公式", "泰勒展开的余项估计"],
      answered: false,
      options: [
        { key: "A", text: "拉格朗日型余项（便于对二阶/高阶导数做放缩）" },
        { key: "B", text: "佩亚诺型余项（仅适合局部极限阶数匹配）" },
        { key: "C", text: "无需余项直接截断" },
      ],
      correct_answer: "A",
      explanation: "口诀：求极限看局部用佩亚诺余项，证不等式看区间全局用拉格朗日余项。",
    },
    {
      id: "km-q-6",
      question_id: "km-q-6",
      document_id: KAOYAN_DOC_ID,
      order_index: 5,
      stem: "证明方程存在 ξ∈(a, b) 使得 f'(ξ) + f(ξ) = 0，最合适的辅助函数构造思路是？",
      question_type: "single_choice",
      tags: ["微分中值定理", "辅助函数构造"],
      answered: false,
      options: [
        { key: "A", text: "通过积分因子构造 F(x) = eˣ f(x)，再验证罗尔定理" },
        { key: "B", text: "直接对原函数使用夹逼准则" },
        { key: "C", text: "将 f(x) 替换成 sin x 代入检验" },
      ],
      correct_answer: "A",
      explanation: "F'(x) = eˣ (f'(x) + f(x))，若端点 F(a)=F(b) 即可用罗尔定理直接得出结论。",
    },
  ]
  // 轮换正确选项位置，避免全部答案都是 A，更贴近真实试卷
  const base = raw.map((item, index) => {
    const n = item.options.length
    const target = (index + 1) % n
    const options = item.options.slice()
    const [correct] = options.splice(0, 1)
    options.splice(target, 0, correct)
    const letters = ["A", "B", "C", "D"]
    return { ...item, options: options.map((opt, i) => ({ key: letters[i], text: opt.text })), correct_answer: letters[target] }
  })
  return [...base, ...createExtraKaoyanQuestions()]
}

export function createKaoyanState({ today, now, defaultTcnMode }) {
  const d = (offset) => shiftISO(today, offset)
  const makeTask = (id, offset, title, kind, minutes, status = "pending", extra = {}) => ({
    id,
    goal_id: "goal-kaoyan-math1",
    title,
    kind,
    status,
    task_date: d(offset),
    for_date: d(offset),
    description: extra.description ?? "聚焦考研数一高频考点，完成真实练习或讲义精读后自动核销。",
    checker: kind,
    estimated_minutes: minutes,
    href: extra.href ?? (kind === "quiz" ? "/practice" : "/library"),
    completed_at: status === "completed" ? `${d(offset)}T20:15:00+08:00` : null,
    ...extra,
  })

  const questions = createKaoyanQuestions()
  const primaryDoc = {
    id: KAOYAN_DOC_ID,
    name: KAOYAN_DOC_NAME,
    type: "pdf",
    file_type: "pdf",
    mime_type: "application/pdf",
    status: "completed",
    ocr_status: "done",
    collection_id: "collection-kaoyan",
    question_count: questions.length,
    page_count: 42,
    word_count: 14600,
    created_at: `${d(-14)}T09:00:00+08:00`,
    updated_at: now,
    zone: "study",
    size_bytes: 284160,
  }
  const linalgDoc = {
    ...primaryDoc,
    id: KAOYAN_DOC_LINALG_ID,
    name: KAOYAN_DOC_LINALG_NAME,
    question_count: 2,
    page_count: 18,
    word_count: 6400,
    size_bytes: 142080,
  }
  const examDoc = {
    ...primaryDoc,
    id: KAOYAN_DOC_EXAM_ID,
    name: KAOYAN_DOC_EXAM_NAME,
    material_kind: "exam_paper",
    material_kind_title: "真题试卷",
    question_count: 6,
    page_count: 8,
    word_count: 4200,
    size_bytes: 196608,
  }

  const tasks = [
    // ── 过去 14 天：已连续备考 2 周，12/18 预埋 1 条已顺延留痕，12/19 预埋 2 项逾期 ──
    makeTask("km-p14", -14, "重温函数极限 ε-δ 定义与基本性质", "learn", 30, "completed"),
    makeTask("km-p13", -13, "数列极限收敛准则与夹逼初步练习", "quiz", 35, "completed"),
    makeTask("km-p12", -12, "无穷小量阶的比较专题精读", "learn", 25, "completed"),
    makeTask("km-p11", -10, "间断点分类辨析 8 题速练", "quiz", 30, "completed"),
    makeTask("km-p09", -9, "导数定义与左右导数存在性判定", "learn", 30, "completed"),
    makeTask("km-p08", -8, "复合函数与隐函数求导专项", "quiz", 40, "completed"),
    makeTask("km-p07", -7, "反函数与参数方程高阶导数梳理", "learn", 35, "completed"),
    makeTask("km-p06", -6, "第一周错题集中回看与方法归档", "quiz", 45, "completed"),
    makeTask("km-p05", -5, "微分概念与线性近似几何意义", "learn", 25, "completed"),
    makeTask("km-p04", -3, "0/0 与 ∞/∞ 型基础极限计算 4 题", "quiz", 25, "completed"),
    makeTask("km-p03", -3, "罗尔与拉格朗日中值定理精读", "learn", 30, "completed"),
    // -2 (12/18) 完成 1 项主线任务；同时另一项任务 km-f01 会留有 original_date = 12/18 的顺延留痕！
    makeTask("km-p02", -2, "柯西中值定理典型例题拆解", "learn", 30, "completed"),
    // -1 (12/19) 昨晚未完成的 2 项逾期任务 → 触发晨间顺延弹窗与局部勾选
    makeTask("km-overdue-1", -1, "洛必达法则失效反例精练（5题）", "quiz", 25, "expired", {
      href: "/practice?tab=weak&tag=洛必达法则",
      payload: { source: "tcn_gap", node_id: "higher_math:洛必达法则" },
      description: "覆盖震荡型、导数比值无极限型、无限循环型三类高频陷阱。",
    }),
    makeTask("km-overdue-2", -1, "泰勒八大展开式推导与阶数复盘", "learn", 20, "expired", {
      href: "/library",
      description: "默写 sin/cos/tan/eˣ/ln(1+x)/(1+x)ᵅ 展开式并核对皮亚诺余项阶数。",
    }),

    // ── 今天（2026-12-20 周日，预算 90 分钟）──
    makeTask("km-today-read", 0, "精读高数讲义：中值定理辅助函数", "learn", 25, "completed", {
      href: `/knowledge/doc/${KAOYAN_DOC_ID}`,
      description: "已完成核心讲义 P18-P26 划词标记与积分因子构造法总结。",
    }),
    makeTask("task-limits", 0, "回补洛必达法则前置断点并复测", "quiz", 30, "pending", {
      href: "/practice?tab=weak&tag=洛必达法则",
      payload: { source: "tcn_gap", node_id: "higher_math:洛必达法则" },
      description: "系统溯源发现「泰勒公式」「微分中值定理」呈表面熟悉，根因落在洛必达法则；完成本次复测即自动核销。",
    }),
    makeTask("km-today-taylor", 0, "梳理微分中值定理 3 类构造模板", "learn", 25, "pending", {
      href: "/notes",
      description: "整理罗尔定理构造、双中值拆分与泰勒放缩三类高频模板到笔记。",
    }),

    // ── 未来 14 天（2026-12-21 ~ 2027-01-03）：完整排期 + 缓冲日(周四) + 休息日(周三) + 固定里程碑 ──
    // +1 (12/21 周一, 60m) — 含 1 条从 12/18 预埋顺延过来的真实留痕任务
    makeTask("km-f01", 1, "等价无穷小高阶替换边界辨析", "quiz", 25, "pending", {
      original_date: d(-2),
      adjustment_source: "ai_reschedule",
      defer_reason_tags: ["保留主线", "留出缓冲"],
      defer_reason: "周五（12/18）已完成柯西中值定理精读负荷偏满，顺延至周一（12/21）上午配合泰勒展开对比复习更连贯。",
    }),
    makeTask("km-f02", 1, "0/0 型不定式综合 6 题实战", "quiz", 25, "pending"),
    // +2 (12/22 周二, 60m) — 已固定节点
    makeTask("km-f03", 2, "中值定理综合证明周测（已锁定）", "quiz", 45, "pending", {
      locked: true,
      description: "阶段自测固定日，确保按节奏检验中值定理综合证明能力。",
    }),
    // +3 (12/23 周三) — 休息日（0m，不排任务）
    // +4 (12/24 周四, 缓冲日 60m) — 仅排 20m，留足 40m 弹性空间给现场「智能顺延」演示！
    makeTask("km-f04", 4, "周测错因回看与前置断点核查", "learn", 20, "pending"),
    // +5 (12/25 周五, 60m)
    makeTask("km-f05", 5, "泰勒公式拉格朗日余项放缩专题", "learn", 30, "pending"),
    makeTask("km-f06", 5, "极值点与拐点充分条件辨析 5 题", "quiz", 25, "pending"),
    // +6 (12/26 周六, 周末 90m)
    makeTask("km-f07", 6, "函数单调性、凹凸性与渐近线综述", "learn", 40, "pending"),
    makeTask("km-f08", 6, "导数应用真题精选（2018-2022）", "quiz", 40, "pending"),
    // +7 (12/27 周日, 周末 90m)
    makeTask("km-f09", 7, "一元微分学专题复盘与笔记归档", "learn", 30, "pending"),
    makeTask("km-f10", 7, "高数一前导模考小卷（限时 50 分钟）", "quiz", 50, "pending", {
      locked: true,
      description: "阶段里程碑：独立限时完成，用于更新可信认知网络掌握度。",
    }),
    // +8 (12/28 周一, 60m)
    makeTask("km-f11", 8, "不定积分第一与第二换元法梳理", "learn", 30, "pending"),
    makeTask("km-f12", 8, "分部积分与有理函数积分基础练", "quiz", 25, "pending"),
    // +9 (12/29 周二, 60m)
    makeTask("km-f13", 9, "定积分概念与变上限积分求导", "learn", 35, "pending"),
    // +10 (12/30 周三) — 休息日（0m）
    // +11 (12/31 周四, 缓冲日 60m)
    makeTask("km-f14", 11, "积分换元错题清零与弹性补漏", "quiz", 25, "pending"),
    // +12 (01/01 周五, 60m)
    makeTask("km-f15", 12, "反常积分敛散性判定方法对比", "learn", 30, "pending"),
    makeTask("km-f16", 12, "变限积分综合真题 4 题精练", "quiz", 25, "pending"),
    // +13 (01/02 周六, 周末 90m)
    makeTask("km-f17", 13, "定积分几何与物理应用专题突破", "learn", 40, "pending"),
    makeTask("km-f18", 13, "考研数一真题套卷 A 卷实战演练", "quiz", 45, "pending"),
    // +14 (01/03 周日, 周末 90m)
    makeTask("km-f19", 14, "套卷复盘与二轮薄弱断点重排", "learn", 35, "pending"),
  ]

  const oldQuizId = "km-quiz-history-1"
  const oldQuizQuestions = questions.slice(0, 4)
  const oldAnswers = new Map([
    ["km-q-1", { question_id: "km-q-1", status: "wrong", correct_answer: questions[0].correct_answer, user_answer: questions[0].correct_answer === "A" ? "B" : "A", explanation: questions[0].explanation, grade_method: "string" }],
    ["km-q-2", { question_id: "km-q-2", status: "wrong", correct_answer: questions[1].correct_answer, user_answer: questions[1].correct_answer === "A" ? "B" : "A", explanation: questions[1].explanation, grade_method: "string" }],
    ["km-q-3", { question_id: "km-q-3", status: "unknown", correct_answer: questions[2].correct_answer, user_answer: "", explanation: questions[2].explanation, grade_method: "string" }],
    ["km-q-4", { question_id: "km-q-4", status: "correct", correct_answer: questions[3].correct_answer, user_answer: questions[3].correct_answer, explanation: questions[3].explanation, grade_method: "string" }],
  ])

  const notes = new Map([
    [
      "km-note-1",
      {
        id: "km-note-1",
        title: "洛必达法则三个前提与经典反例",
        content_md: "## 三个必查前提\n1. 必须是 0/0 或 ∞/∞ 型不定式。\n2. 去心邻域内分子分母均可导，且 g'(x) ≠ 0。\n3. lim f'(x)/g'(x) 存在或为 ∞（**充分非必要**）。\n\n## 高频反例\n\n$$\\lim_{x\\to\\infty} \\frac{x+\\sin x}{x} = \\lim_{x\\to\\infty}\\left(1 + \\frac{\\sin x}{x}\\right) = 1$$\n\n直接上下求导会出现 $1 + \\cos x$ 震荡无极限，但原极限存在且等于 $1$。",
        note_type: "manual",
        folder: "考研数一·高数",
        tags: ["洛必达法则", "极限概念"],
        created_at: `${d(-4)}T21:10:00+08:00`,
        updated_at: `${d(-2)}T19:40:00+08:00`,
      },
    ],
    [
      "km-note-2",
      {
        id: "km-note-2",
        title: "泰勒公式余项选择口诀（划词摘录）",
        content_md: "> 求极限看局部用佩亚诺余项，证不等式看区间全局用拉格朗日余项。\n\n关联讲义：《考研数学一 · 高数核心讲义（冲刺版）》P21。",
        note_type: "tip",
        document_id: KAOYAN_DOC_ID,
        folder: "考研数一·高数",
        tags: ["泰勒公式", "解题口诀"],
        created_at: `${d(-1)}T15:20:00+08:00`,
        updated_at: `${d(-1)}T15:20:00+08:00`,
      },
    ],
    [
      "km-note-3",
      {
        id: "km-note-3",
        title: "中值定理辅助函数构造速查",
        content_md: "遇到 f'(ξ) + p(ξ)·f(ξ) = 0 时，优先构造积分因子 F(x) = e^(∫p(x)dx)·f(x)，再用罗尔定理收尾。\n\n$$F(x) = e^{\\int p(x)\\,dx}\\cdot f(x)$$",
        note_type: "manual",
        folder: "考研数一·高数",
        tags: ["微分中值定理"],
        created_at: `${d(0)}T10:30:00+08:00`,
        updated_at: `${d(0)}T10:30:00+08:00`,
      },
    ],
    [
      "km-note-4",
      {
        id: "km-note-4",
        title: "洛必达震荡反例错题复盘",
        content_md: "### 错因\n看到 0/0 或 ∞/∞ 就条件反射上下求导，忽略了「导数比值极限需存在或为 ∞」的前提。\n\n### 修正策略\n1. 先观察是否含 sin x / cos x 等有界震荡项；\n2. 优先拆项或等价替换，再判断是否套用洛必达。",
        note_type: "manual",
        folder: "错题复盘",
        tags: ["洛必达法则", "错题复盘"],
        created_at: `${d(-1)}T19:20:00+08:00`,
        updated_at: `${d(-1)}T19:25:00+08:00`,
      },
    ],
  ])

  return {
    scenario: "kaoyan_math1",
    tcnMode: defaultTcnMode,
    tcnEnabled: defaultTcnMode !== "paused",
    authenticated: true,
    planningMode: "enabled",
    triggerConflictOnce: false,
    expirePreviewOnce: false,
    lhopitalMastered: false,
    lhopitalScore: 0.38,
    lastSyncedNodes: ["洛必达法则", "等价无穷小替换"],
    profile: {
      user_id: 1,
      nickname: "林远（数一冲刺）",
      role: "考研学生",
      onboarding_status: "completed",
      study_tier: "normal",
      tina_style: "default",
    },
    goal: {
      id: "goal-kaoyan-math1",
      text: "考研数学一 · 一元微积分与中值定理专题冲刺",
      status: "active",
      valid_until: KAOYAN_GOAL_TARGET_DATE,
      attributes: { exam: "kaoyan_math1" },
    },
    pendingSync: 1,
    documents: [primaryDoc, linalgDoc, examDoc],
    jobs: new Map(),
    uploads: new Map(),
    tasks,
    version: 1,
    preferences: {
      daily_minutes: 60,
      weekend_enabled: true,
      weekend_daily_minutes: 90,
      catchup_weekdays: [4], // 周四缓冲日
      rest_weekdays: [3],    // 周三休息日
      blocked_dates: [],
      timezone: "Asia/Shanghai",
    },
    previews: new Map(),
    receipts: new Map(),
    reminderDismissed: false,
    pluginEnabled: false,
    englishWordbookEnabled: true,
    chats: createSeededKaoyanChats(today, shiftISO),
    studyPlans: createSeededStudyPlans(questions, today, shiftISO),
    questionNotes: new Map([
      ["km-q-1", [{ id: "qn-1", question_id: "km-q-1", document_id: KAOYAN_DOC_ID, content_md: "考场看到 x→∞ 且带 sin x 立即先想有界量除以无穷大！", created_at: `${d(-1)}T19:08:00+08:00` }]],
    ]),
    targeted: new Map(),
    c6Entries: new Map(),
    quiz: new Map([
      [
        oldQuizId,
        {
          id: oldQuizId,
          title: "高数一 · 洛必达与中值定理摸底测",
          status: "completed",
          document_id: KAOYAN_DOC_ID,
          document_name: KAOYAN_DOC_NAME,
          total_questions: oldQuizQuestions.length,
          answered_count: oldQuizQuestions.length,
          progress_index: 3,
          mode: "instant",
          started_at: `${d(-1)}T18:30:00+08:00`,
          finished_at: `${d(-1)}T19:02:00+08:00`,
          questions: oldQuizQuestions.map((q, index) => ({ ...q, order_index: index, answered: true })),
          answers: oldAnswers,
        },
      ],
    ]),
    notes,
    noteFolders: new Set(["考研数一·高数", "错题复盘"]),
    points: {
      balance: 420,
      available: 420,
      frozen_amount: 0,
      checked_in_today: false,
      rewards_claimed: new Set(["set_goal", "create_note"]),
      ledger: [
        { ledger_id: 103, txn_id: "txn-103", change_type: "task_reward", amount: 30, balance_after: 420, note: "完成每日学习任务", created_at: `${d(-1)}T21:30:00+08:00` },
        { ledger_id: 102, txn_id: "txn-102", change_type: "checkin", amount: 20, balance_after: 390, note: "连续签到第 13 天", created_at: `${d(-1)}T08:15:00+08:00` },
        { ledger_id: 101, txn_id: "txn-101", change_type: "task_reward", amount: 50, balance_after: 370, note: "上传考研数一高数讲义", created_at: `${d(-14)}T09:05:00+08:00` },
      ],
    },
    sequence: 0,
  }
}

export function kaoyanGraphs(state, now) {
  const empty = state.tcnMode === "empty"
  const lScore = state.lhopitalMastered ? 0.78 : state.lhopitalScore
  const lCorrect = state.lhopitalMastered ? 4 : 1
  const lWrong = state.lhopitalMastered ? 1 : 3
  const domain = "higher_math"
  const rows = [
    ["初等函数与性质", 0.91, [], 7, 0, 0, false],
    ["极限概念", 0.86, ["初等函数与性质"], 6, 1, 0, false],
    ["导数概念", 0.83, ["极限概念"], 5, 1, 0, false],
    ["无穷小量", 0.68, ["极限概念"], 3, 1, 0, false],
    ["数列收敛", 0.49, ["极限概念"], 1, 2, 1, false],
    ["函数的连续性", 0.76, ["极限概念"], 4, 1, 0, false],
    ["洛必达法则", lScore, ["极限概念", "导数概念"], lCorrect, lWrong, 0, false],
    ["夹逼准则", 0.44, ["极限概念", "数列收敛"], 2, 4, 0, false],
    ["等价无穷小替换", 0.54, ["无穷小量"], 2, 2, 1, false],
    ["微分中值定理", 0.82, ["洛必达法则", "导数概念"], 5, 1, 0, !state.lhopitalMastered],
    ["泰勒公式", 0.79, ["洛必达法则"], 4, 1, 0, !state.lhopitalMastered],
    ["0/0型不定式极限", 0.63, ["洛必达法则", "等价无穷小替换"], 2, 1, 0, false],
    ["泰勒展开的余项估计", null, ["泰勒公式"], 0, 0, 0, false],
    ["极值与凹凸性判断", null, ["微分中值定理"], 0, 0, 0, false],
    ["定积分换元与分部", null, ["导数概念"], 0, 0, 0, false],
  ]
  const id = (name) => `${domain}:${name}`
  const nodes = rows.map(([name, score, , correct, wrong, unknown, familiar]) => {
    const mastery = empty ? null : score
    const visited = mastery !== null
    const status = !visited ? "unseen" : familiar ? "familiar" : mastery >= 0.7 ? "mastered" : mastery < 0.6 ? "risk" : "verify"
    return {
      id: id(name), name, mastery, visited, status,
      confidence: visited ? (state.lhopitalMastered && name === "洛必达法则" ? 0.85 : 0.78) : 0,
      attempts: visited ? correct + wrong + unknown : 0,
      correct: visited ? correct : 0,
      wrong: visited ? wrong : 0,
      unknown: visited ? unknown : 0,
    }
  })
  const edges = rows.flatMap(([name, , before]) => before.map((pre) => ({ source: id(pre), target: id(name) })))
  const focusNode = nodes.find((n) => n.name === (state.lhopitalMastered ? "等价无穷小替换" : "洛必达法则"))

  const laDomain = "linear_algebra"
  const laRows = [
    ["行列式计算与性质", 0.88, [], 5, 0, 0, false],
    ["矩阵与初等变换", 0.81, ["行列式计算与性质"], 4, 1, 0, false],
    ["向量组线性相关性", 0.52, ["矩阵与初等变换"], 2, 3, 0, false],
    ["线性方程组解的结构", 0.66, ["矩阵与初等变换", "向量组线性相关性"], 2, 1, 0, false],
    ["特征值与特征向量", 0.78, ["行列式计算与性质", "线性方程组解的结构"], 4, 1, 0, true],
    ["相似对角化判定", null, ["特征值与特征向量"], 0, 0, 0, false],
    ["二次型标准形与正定性", null, ["相似对角化判定"], 0, 0, 0, false],
  ]
  const laId = (name) => `${laDomain}:${name}`
  const laNodes = laRows.map(([name, score, , correct, wrong, unknown, familiar]) => {
    const mastery = empty ? null : score
    const visited = mastery !== null
    const status = !visited ? "unseen" : familiar ? "familiar" : mastery >= 0.7 ? "mastered" : mastery < 0.6 ? "risk" : "verify"
    return {
      id: laId(name), name, mastery, visited, status,
      confidence: visited ? 0.74 : 0,
      attempts: visited ? correct + wrong + unknown : 0,
      correct: visited ? correct : 0,
      wrong: visited ? wrong : 0,
      unknown: visited ? unknown : 0,
    }
  })
  const laEdges = laRows.flatMap(([name, , before]) => before.map((pre) => ({ source: laId(pre), target: laId(name) })))
  const laFocus = laNodes.find((n) => n.name === "向量组线性相关性")

  return [
    {
      domain,
      domain_label: "高等数学（数一）",
      updated_at: now,
      nodes,
      edges,
      next_nodes: focusNode?.visited
        ? [{ id: focusNode.id, name: focusNode.name, mastery: focusNode.mastery, reason: state.lhopitalMastered ? "洛必达断点已回补，建议乘胜巩固替换边界" : "前置断点：泰勒与中值定理依赖洛必达条件判断", kind: "prereq" }]
        : [],
    },
    {
      domain: laDomain,
      domain_label: "线性代数（数一）",
      updated_at: now,
      nodes: laNodes,
      edges: laEdges,
      next_nodes: laFocus?.visited
        ? [{ id: laFocus.id, name: laFocus.name, mastery: laFocus.mastery, reason: "前置断点：线性方程组与特征值依赖向量组线性相关性", kind: "prereq" }]
        : [],
    },
  ]
}

export function kaoyanStages(today) {
  return [
    { id: "stage-1", title: "极限与导数地基", start_date: shiftISO(today, -14), end_date: shiftISO(today, -3), status: "completed" },
    { id: "stage-2", title: "中值定理与泰勒突破", start_date: shiftISO(today, -2), end_date: shiftISO(today, 7), status: "active" },
    { id: "stage-3", title: "一元积分与真题套卷", start_date: shiftISO(today, 8), end_date: shiftISO(today, 21), status: "upcoming" },
  ]
}

export function computeKaoyanPace(state, today) {
  const daysRemaining = Math.max(1, Math.round((Date.parse(KAOYAN_GOAL_TARGET_DATE) - Date.parse(today)) / 86_400_000))
  const pendingMinutes = state.tasks
    .filter((t) => t.status !== "completed" && t.task_date >= shiftISO(today, -7))
    .reduce((sum, t) => sum + (t.estimated_minutes || 25), 0)
  const effectiveStudyDays = Math.max(
    1,
    Array.from({ length: Math.min(daysRemaining, 21) }, (_, idx) => {
      const wd = new Date(Date.parse(shiftISO(today, idx))).getUTCDay()
      if (state.preferences.rest_weekdays.includes(wd)) return 0
      if ((wd === 0 || wd === 6) && !state.preferences.weekend_enabled) return 0
      return 1
    }).reduce((a, b) => a + b, 0),
  )
  // 留出二轮刷题余量：在现有任务基础上加 600 分钟后续真题套卷缓冲，体现真实冲刺紧迫感
  const requiredDaily = Math.max(30, Math.round((pendingMinutes + 600) / effectiveStudyDays / 5) * 5)
  const hasWarning = state.preferences.daily_minutes < requiredDaily
  const summary = hasWarning
    ? `距目标还有 ${daysRemaining} 天（含冲刺套卷预估），建议平日投入约 ${requiredDaily} 分钟；当前已留出周三休息、周四缓冲，可先优先保住高频前置断点。`
    : `当前平日 ${state.preferences.daily_minutes} 分钟（周末 ${state.preferences.weekend_enabled ? state.preferences.weekend_daily_minutes : 0} 分钟）足以覆盖冲刺专题与套卷复盘，节奏健康。`
  return {
    has_warning: hasWarning,
    days_remaining: daysRemaining,
    required_daily_minutes: requiredDaily,
    summary,
  }
}

export function dayBudget(state, iso) {
  const wd = new Date(Date.parse(iso)).getUTCDay()
  if (state.preferences.blocked_dates.includes(iso)) return { role: "blocked", budget: 0 }
  if (state.preferences.rest_weekdays.includes(wd)) return { role: "rest", budget: 0 }
  const role = state.preferences.catchup_weekdays.includes(wd) ? "catchup" : "study"
  const isWeekend = wd === 0 || wd === 6
  if (isWeekend && !state.preferences.weekend_enabled) return { role: "rest", budget: 0 }
  const budget = isWeekend ? state.preferences.weekend_daily_minutes : state.preferences.daily_minutes
  return { role, budget }
}

export function buildKaoyanPreview({ state, today, body, id, now, planningNow, eligible }) {
  const virtualLoad = new Map()
  const dayPlanned = (iso) => {
    const base = state.tasks
      .filter((t) => t.task_date === iso && t.status !== "expired")
      .reduce((sum, t) => sum + (t.estimated_minutes || 0), 0)
    return base + (virtualLoad.get(iso) || 0)
  }

  const candidateDays = []
  const startOffset = body.mode === "move_to_today" ? 0 : 1
  for (let offset = startOffset; offset <= 14; offset++) {
    const iso = shiftISO(today, offset)
    const { role, budget } = dayBudget(state, iso)
    if (role === "rest" || role === "blocked" || budget <= 0) continue
    candidateDays.push({ iso, role, budget, offset })
  }

  const changes = []
  const unresolved = []
  for (let index = 0; index < eligible.length; index++) {
    const item = eligible[index]
    const mins = item.estimated_minutes || 25
    let chosen = null
    if (body.mode === "move_to_today") {
      const { role, budget } = dayBudget(state, today)
      chosen = { iso: today, role, budget, offset: 0 }
    } else if (body.mode === "push_one_day") {
      chosen = candidateDays[0] ?? null
    } else {
      // 智能容量感知：优先放入有余量的弹性缓冲日（catchup），其次选择余量最充裕且不超载的学习日
      const withRoom = candidateDays.filter((c) => dayPlanned(c.iso) + mins <= c.budget)
      const catchupRoom = withRoom.filter((c) => c.role === "catchup")
      if (catchupRoom.length > 0) {
        chosen = catchupRoom[0]
      } else if (withRoom.length > 0) {
        chosen = [...withRoom].sort((a, b) => (b.budget - dayPlanned(b.iso)) - (a.budget - dayPlanned(a.iso)) || a.offset - b.offset)[0]
      } else {
        chosen = candidateDays[0] ?? null
      }
    }

    if (!chosen) {
      unresolved.push({ task_id: item.id, title: item.title, reason: "未来 14 天均为休息或不可排日期，请先在排期偏好中开放可用时段。" })
      continue
    }

    const loadBefore = dayPlanned(chosen.iso)
    const loadAfter = loadBefore + mins
    virtualLoad.set(chosen.iso, (virtualLoad.get(chosen.iso) || 0) + mins)

    const label = `${weekdayCN(chosen.iso)}（${shortDateCN(chosen.iso)}）`
    const isOver = loadAfter > chosen.budget
    const reasonTags = body.mode === "move_to_today"
      ? ["并入今日", isOver ? "略微超载" : "容量充足"]
      : chosen.role === "catchup"
        ? ["弹性缓冲日", "避免挤占主线", "容量充足"]
        : isOver
          ? ["近期待补", "建议微调预算"]
          : ["均衡负荷", "避开休息日"]

    const reason = body.mode === "move_to_today"
      ? `按你的选择并入今天（${shortDateCN(today)}），当日负荷将从 ${loadBefore} 分钟升至 ${loadAfter} 分钟（预算 ${chosen.budget} 分钟）${isOver ? "，建议今天优先完成洛必达复测。" : "。"}`
      : chosen.role === "catchup"
        ? `${label}已设为弹性缓冲日，排前仅占用 ${loadBefore}/${chosen.budget} 分钟；将这项 ${mins} 分钟任务放入缓冲日，不挤占周一二主线节奏，且已避开休息日。`
        : `${label}负荷相对宽裕（${loadBefore}/${chosen.budget} 分钟），已自动避开休息日与已固定任务${isOver ? "；若觉得偏满，可先勾选最关键的一项或去排期偏好微调时长。" : "。"}`

    changes.push({
      change_id: `${id}-${index}`,
      task_id: item.id,
      title: item.title,
      from_date: item.task_date,
      to_date: chosen.iso,
      estimated_minutes: mins,
      reason_code: chosen.role === "catchup" ? "catchup_buffer" : isOver ? "fallback_near" : "load_balance",
      reason_tags: reasonTags,
      reason,
      load_before: loadBefore,
      load_after: loadAfter,
      budget_minutes: chosen.budget,
    })
  }

  const expires_at = new Date(planningNow() + (state.expirePreviewOnce ? -1000 : 15 * 60_000)).toISOString()
  state.expirePreviewOnce = false
  const targetSummary = [...new Set(changes.map((c) => `${weekdayCN(c.to_date)} ${shortDateCN(c.to_date)}`))].join("、")
  const lockedCount = state.tasks.filter((t) => t.locked && t.task_date >= today).length
  return {
    id,
    status: "pending",
    base_version: state.version,
    created_at: now,
    expires_at,
    affected_dates: [...new Set(changes.flatMap((c) => [c.from_date, c.to_date]))],
    summary: changes.length > 0
      ? `已为 ${changes.length} 项逾期任务匹配新落点（${targetSummary}），可自由勾选只应用其中一部分。`
      : "当前没有可自动顺延的逾期任务。",
    strategy_rationale: `优先保护 ${lockedCount} 项已固定里程碑与每周休息日，结合当前平日 ${state.preferences.daily_minutes} 分钟 / 周末 ${state.preferences.weekend_enabled ? state.preferences.weekend_daily_minutes : 0} 分钟预算，优先落入有余量的弹性缓冲日。`,
    changes,
    unresolved,
  }
}

export function buildKaoyanTinaSegments(content = "", state, today) {
  const text = String(content)
  const overdueTasks = state.tasks.filter((t) => t.task_date < today && t.status === "expired")
  const todayTasks = state.tasks.filter((t) => t.task_date === today)
  const todayMins = todayTasks.reduce((s, t) => s + (t.estimated_minutes || 0), 0)
  const restNames = state.preferences.rest_weekdays.map((w) => WEEKDAY_CN[w]).join("、") || "无"
  const catchupNames = state.preferences.catchup_weekdays.map((w) => WEEKDAY_CN[w]).join("、") || "无"

  if (/排期|调整|顺延|减负|负荷|太满|来不及|节奏/.test(text)) {
    return [
      `我先帮你核对了当前数一冲刺日程：目前有 **${overdueTasks.length} 项逾期任务**，今天已排 **${todayMins} 分钟**（平日预算 ${state.preferences.daily_minutes} 分钟，缓冲日：${catchupNames}，休息日：${restNames}）。\n\n`,
      `建议分两步稳住节奏：\n1. **保核心断点**：${state.lhopitalMastered ? "洛必达法则已回补完成，可以把精力转向等价无穷小替换边界" : "今天优先完成「回补洛必达法则前置断点并复测」，它卡住了后面的泰勒公式与微分中值定理"}；\n2. **局部顺延不堆爆**：打开日历点「智能顺延」，优先把非紧急精读挪到 **${catchupNames === "无" ? "近期宽裕学习日" : catchupNames}**，同时不动已固定的周测里程碑。\n\n你想先保哪一项，或者把平日预算微调到 75 分钟看看？`,
    ]
  }
  if (/洛必达|0\/0|无穷|反例|震荡/.test(text)) {
    return [
      "我们先不急着求导，一起查洛必达法则的**三个前提**：① 是否为 0/0 或 ∞/∞ 型；② 去心邻域内分子分母是否可导且分母导数非零；③ 导数比值的极限是否存在（或为 ∞）。\n\n",
      "提示一个经典陷阱：$\\lim_{x\\to\\infty} \\frac{x+\\sin x}{x}$ 用洛必达后会得到 $1+\\cos x$ 震荡无极限，但原极限其实等于多少？你先试着把分子拆成两项告诉我。",
    ]
  }
  if (/泰勒|余项|展开/.test(text)) {
    return [
      "先定策略：这道题是在**求局部极限**还是在**证明区间不等式**？\n\n",
      "记住这条分界线：求极限看阶数匹配优先用**佩亚诺型余项**；证不等式需要控制全局区间，通常要用**拉格朗日型余项**。你现在卡在哪一步展开阶数上？",
    ]
  }
  if (/中值定理|罗尔|拉格朗日|柯西|辅助函数/.test(text)) {
    return [
      "构造辅助函数先看目标等式里有没有出现 $f'(\\xi) + p(\\xi) f(\\xi) = 0$ 这类结构。\n\n",
      "如果有，试试把它想成“某个乘积的导数等于 0”，也就是积分因子 $F(x)=e^{\\int p(x)dx}f(x)$。你把题目里的目标式贴出来，我们一起逆推一遍？",
    ]
  }
  return [
    "结合你的考研数一进度，我们先抓**最影响后续章节的那个点**，用一道小例题验证你是不是真理解了。\n\n",
    state.lhopitalMastered
      ? "洛必达断点已经回补成功啦！接下来你可以说说：加减法里什么时候**不能**直接做等价无穷小替换？"
      : "先问一个小问题：如果使用洛必达法则后发现导数比值的极限震荡不存在，能说明原极限不存在吗？",
  ]
}

export function registerKaoyanPointsRoutes({ get, post, getState, state: initialState, now, fail }) {
  const currentState = () => (typeof getState === "function" ? getState() : initialState)
  const makeWallet = () => {
    const state = currentState()
    return {
      display_balance: state.points.balance,
      balance: state.points.balance,
      frozen_amount: state.points.frozen_amount,
      available: state.points.available,
      version: state.version,
      as_of: now,
      currency: "credits",
      exists: true,
    }
  }
  const rewardsList = () => {
    const state = currentState()
    const claimed = state.points.rewards_claimed
    const lhopitalDone = state.tasks.some((t) => t.id === "task-limits" && t.status === "completed")
    const tasks = [
      { task_code: "ai_chat", period: "daily", amount: 15, status: claimed.has("ai_chat") ? "claimed" : state.chats.size > 0 ? "claimable" : "pending", reward_id: "rw-ai-chat", claim_deadline: null },
      { task_code: "submit_practice", period: "daily", amount: 25, status: claimed.has("submit_practice") ? "claimed" : lhopitalDone ? "claimable" : "pending", reward_id: "rw-practice", claim_deadline: null },
      { task_code: "complete_daily_plan", period: "daily", amount: 40, status: claimed.has("complete_daily_plan") ? "claimed" : "claimable", reward_id: "rw-daily-plan", claim_deadline: null },
      { task_code: "set_goal", period: "once", amount: 30, status: "claimed", reward_id: "rw-set-goal", claim_deadline: null },
      { task_code: "create_note", period: "once", amount: 20, status: "claimed", reward_id: "rw-note", claim_deadline: null },
    ]
    return {
      business_date: now.slice(0, 10),
      server_time: now,
      next_reset_at: `${shiftISO(now.slice(0, 10), 1)}T04:00:00+08:00`,
      active_seconds: 1380,
      tasks,
      invitations: [],
      next_invite_cursor: null,
      invite_url: "https://bamborder.com/?ref=kaoyan-demo",
    }
  }
  const credit = (amount, txnType, note) => {
    const state = currentState()
    state.points.balance += amount
    state.points.available += amount
    state.points.ledger.unshift({
      ledger_id: 200 + state.points.ledger.length,
      txn_id: `txn-${Date.now()}-${state.points.ledger.length}`,
      change_type: txnType,
      amount,
      balance_after: state.points.balance,
      note,
      created_at: now,
    })
  }

  get("/points/me", () => ({ ...makeWallet(), user_id: 1, ledger_cursor: 0, recent_7d_daily_avg_spend: 32 }))
  get("/points/sources", () => {
    const state = currentState()
    return {
      exists: true,
      wallet_enabled: true,
      currency: "credits",
      totals: { balance: state.points.balance, frozen_amount: state.points.frozen_amount, available: state.points.available },
      sources: [{ source_type: "gift", available: state.points.available, frozen: 0, total: state.points.balance }],
      expiring: { within_days: 30, earliest_expire_at: null, same_day_total: 0 },
    }
  })
  get("/points/ledger", () => ({ items: currentState().points.ledger, next_cursor: null, has_more: false }))
  get("/points/checkin", () => {
    const state = currentState()
    return {
      status: state.points.checked_in_today ? "checked_in" : "available",
      business_date: now.slice(0, 10),
      checked_in_today: state.points.checked_in_today,
      checkin_id: state.points.checked_in_today ? 14 : null,
      granted_amount: state.points.checked_in_today ? 20 : 0,
      planned_amount: 20,
      next_grant_amount: 25,
      capped: false,
      wallet: makeWallet(),
      expiring: [],
      server_time: now,
      replayed: false,
    }
  })
  post("/points/checkin", () => {
    const state = currentState()
    const already = state.points.checked_in_today
    if (!already) {
      state.points.checked_in_today = true
      credit(20, "checkin", "连续签到第 14 天")
    }
    return {
      status: "checked_in",
      business_date: now.slice(0, 10),
      checked_in_today: true,
      checkin_id: 14,
      granted_amount: 20,
      planned_amount: 20,
      next_grant_amount: 25,
      capped: false,
      wallet: makeWallet(),
      expiring: [],
      server_time: now,
      replayed: already,
    }
  })
  get("/points/rewards", rewardsList)
  post("/points/rewards/claim-all", () => {
    const state = currentState()
    const claimable = rewardsList().tasks.filter((t) => t.status === "claimable")
    const receipts = claimable.map((t) => {
      state.points.rewards_claimed.add(t.task_code)
      credit(t.amount, "task_reward", `领取任务奖励：${t.task_code}`)
      return { reward_id: t.reward_id, granted_amount: t.amount, ledger_txn_id: `rw-${t.task_code}`, credited_at: now, expire_at: shiftISO(now.slice(0, 10), 90) }
    })
    return { claimed_count: receipts.length, total_granted: receipts.reduce((s, r) => s + r.granted_amount, 0), receipts }
  })
  post("/points/rewards/{id}/claim", ({ params }) => {
    const state = currentState()
    const target = rewardsList().tasks.find((t) => t.reward_id === params.id)
    if (!target) return fail(404, "找不到该奖励")
    const already = state.points.rewards_claimed.has(target.task_code)
    if (!already) {
      state.points.rewards_claimed.add(target.task_code)
      credit(target.amount, "task_reward", `领取任务奖励：${target.task_code}`)
    }
    return { reward_id: target.reward_id, granted_amount: target.amount, ledger_txn_id: `rw-${target.task_code}`, credited_at: now, expire_at: shiftISO(now.slice(0, 10), 90), replayed: already }
  })
  post("/points/rewards/invite-link", () => ({ invite_url: "https://bamborder.com/?ref=kaoyan-demo" }))
  get("/points/mall/capabilities", () => ({
    purchase_enabled: false,
    payment_enabled: false,
    channel: "alipay",
    sandbox: true,
    disabled_reason: "本地演示环境已关闭真实支付，仅展示余额、签到与任务奖励闭环。",
    single_purchase: { min_amount_cny: 10, max_amount_cny: 500, step_cny: 10, rate_points_per_yuan: 100 },
  }))
  get("/points/mall/products", () => [])
  get("/points/mall/orders", () => ({ total: 0, items: [] }))
}
