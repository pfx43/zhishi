/**
 * 考研数学一（高数一 + 线代 + 真题卷）全页面补全数据与路由扩展。
 * 仅供 MOCK_SCENARIO=kaoyan_math1 使用，确保本地客户端全部 34+ 路由零 404、零空态。
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const ASSETS_DIR = join(__dirname, "assets")

export const KAOYAN_DOC_EXAM_ID = "doc-exam-2026"
export const KAOYAN_DOC_EXAM_NAME = "2026 年考研数学一真题卷（精选解析版）"
export const KAOYAN_GROUP_ID = "group-kaoyan-math1"
export const KAOYAN_PLAN_HISTORY_ID = "plan-limits-1"
export const KAOYAN_PLAN_ACTIVE_ID = "plan-mvt-2"

const coverCache = new Map()
export function getKaoyanCoverPng(docId) {
  const file =
    docId === "doc-linalg-1"
      ? "cover-linalg.png"
      : docId === KAOYAN_DOC_EXAM_ID
        ? "cover-exam2026.png"
        : "cover-gaoshu.png"
  if (!coverCache.has(file)) {
    const p = join(ASSETS_DIR, file)
    if (existsSync(p)) coverCache.set(file, readFileSync(p))
  }
  return coverCache.get(file) ?? null
}

export function createExtraKaoyanQuestions() {
  const raw = [
    {
      id: "km-q-7",
      question_id: "km-q-7",
      document_id: "doc-gaoshu-1",
      order_index: 6,
      stem: "计算定积分 $\\int_0^1 x e^x\\,dx$，下列结果正确的是？",
      question_type: "single_choice",
      tags: ["分部积分法", "定积分换元与分部"],
      difficulty: 1,
      answered: false,
      options: [
        { key: "A", text: "$1$" },
        { key: "B", text: "$e - 1$" },
        { key: "C", text: "$e$" },
      ],
      correct_answer: "A",
      explanation: "取 $u=x, dv=e^x dx$，得 $\\left.x e^x\\right|_0^1 - \\int_0^1 e^x dx = e - (e - 1) = 1$。",
    },
    {
      id: "km-q-8",
      question_id: "km-q-8",
      document_id: "doc-linalg-1",
      order_index: 7,
      stem: "设 $A$ 为 $3$ 阶实对称矩阵，特征值为 $1, 2, 3$，则下列判断正确的是？",
      question_type: "single_choice",
      tags: ["特征值与特征向量", "相似对角化判定"],
      difficulty: 2,
      answered: false,
      options: [
        { key: "A", text: "$A$ 一定可正交相似对角化，且 $|A| = 6$" },
        { key: "B", text: "$A$ 不可对角化，但迹为 $6$" },
        { key: "C", text: "$A$ 的不同特征值对应的特征向量不一定正交" },
      ],
      correct_answer: "A",
      explanation: "实对称矩阵必可正交相似对角化；行列式等于全部特征值之积 $1\\times 2\\times 3 = 6$。",
    },
    {
      id: "km-q-9",
      question_id: "km-q-9",
      document_id: "doc-linalg-1",
      order_index: 8,
      stem: "向量组 $\\alpha_1, \\alpha_2, \\alpha_3$ 线性无关的充分必要条件是？",
      question_type: "single_choice",
      tags: ["向量组线性相关性", "矩阵与初等变换"],
      difficulty: 2,
      answered: false,
      options: [
        { key: "A", text: "以 $\\alpha_1, \\alpha_2, \\alpha_3$ 为列构成的矩阵秩为 $3$" },
        { key: "B", text: "任意两个向量都不成比例" },
        { key: "C", text: "向量组中不含零向量" },
      ],
      correct_answer: "A",
      explanation: "向量组线性无关等价于其矩阵的秩等于向量个数；两两不成比例不能排除三向量共面。",
    },
  ]
  const letters = ["A", "B", "C", "D"]
  return raw.map((item, idx) => {
    const opts = item.options.slice()
    const target = (idx + 2) % opts.length
    const [correct] = opts.splice(0, 1)
    opts.splice(target, 0, correct)
    return { ...item, options: opts.map((o, i) => ({ key: letters[i], text: o.text })), correct_answer: letters[target] }
  })
}

export function getKaoyanPages(docId) {
  if (docId === "doc-linalg-1") {
    return [
      {
        page_number: 1,
        title: "行列式计算与展开性质",
        preview: "按行（列）展开法则、范德蒙德行列式与余子式代数变换……",
        is_key_page: true,
        question_count: 1,
        content: "# 第一章 · 行列式计算与性质\n\n## 1.1 按行（列）展开与代数余子式\n\n$$D = \\sum_{j=1}^{n} a_{ij} A_{ij},\\qquad \\sum_{j=1}^{n} a_{kj} A_{ij} = 0\\;(k \\neq i)$$\n\n## 1.2 高频结论\n\n- 上（下）三角矩阵行列式等于主对角线元素之积。\n- **范德蒙德行列式**：当且仅当各参数互异时非零。\n- 矩阵数乘：$|kA| = k^n |A|$（切记不要漏掉阶数 $n$ 次方）。",
      },
      {
        page_number: 2,
        title: "矩阵秩与初等变换",
        preview: "行阶梯形化简、初等矩阵与等价标准形……",
        is_key_page: true,
        question_count: 1,
        content: "# 第二章 · 矩阵与初等变换\n\n初等行变换不改变矩阵的**秩**，也不改变**列向量之间的线性关系**。\n\n> 易错提醒：求解 $AX=B$ 时，只能对增广矩阵 $(A\\mid B)$ 做初等**行**变换，不可混用列变换。",
      },
      {
        page_number: 3,
        title: "向量组线性相关性与解的结构",
        preview: "线性无关等价刻画、齐次/非齐次通解维度公式……",
        is_key_page: true,
        question_count: 2,
        content: "# 第三章 · 向量组线性相关性\n\n向量组 $\\alpha_1,\\dots,\\alpha_s$ 线性无关 $\\iff r(\\alpha_1,\\dots,\\alpha_s)=s$。\n\n基础解系向量个数为 $n - r(A)$，通解由**特解 + 齐次通解**构成。",
      },
      {
        page_number: 4,
        title: "特征值与实对称矩阵正交对角化",
        preview: "特征多项式、迹与行列式、施密特正交化……",
        is_key_page: false,
        question_count: 1,
        content: "# 第四章 · 特征值与特征向量\n\n$$\\sum_{i=1}^{n}\\lambda_i = \\operatorname{tr}(A),\\qquad \\prod_{i=1}^{n}\\lambda_i = |A|$$\n\n实对称矩阵不同特征值对应的特征向量**天然正交**，只需对重特征值的子空间做施密特正交化。",
      },
    ]
  }
  if (docId === KAOYAN_DOC_EXAM_ID) {
    return [
      {
        page_number: 1,
        title: "一、选择题（1–10 题）",
        preview: "覆盖极限阶数、中值定理、二重积分与矩阵秩核心考点……",
        is_key_page: true,
        question_count: 3,
        content: "# 2026 年考研数学一真题 · 第一部分（选择题）\n\n本卷按原卷题型编排，涵盖高等数学、线性代数与概率统计核心题型，提交后即时生成得分与错因归档。",
      },
      {
        page_number: 2,
        title: "二、填空题与解答题",
        preview: "泰勒系数匹配、定积分分部换元与实对称矩阵对角化……",
        is_key_page: true,
        question_count: 3,
        content: "# 2026 年考研数学一真题 · 第二部分（填空与解答）\n\n解答题建议保留完整推导步骤，便于交卷后回溯每一步先修断点。",
      },
    ]
  }
  // 默认：doc-gaoshu-1 高数核心讲义
  return [
    {
      page_number: 1,
      title: "极限与连续 · 概念与存在性",
      preview: "ε-δ 定义、左右极限与间断点分类速查……",
      is_key_page: false,
      question_count: 1,
      content: "# 第一章 · 极限与连续\n\n## 1.1 函数极限存在准则\n\n极限 $\\lim_{x\\to x_0} f(x) = A$ 存在，当且仅当左右极限存在且相等。\n\n## 1.2 夹逼准则与单调有界准则\n\n处理 $n$ 项和数列极限时，先判断能否转化为定积分定义或通过放大/缩小构造夹逼边界：\n\n$$a_n \\le x_n \\le b_n,\\; \\lim a_n = \\lim b_n = A \\implies \\lim x_n = A$$",
    },
    {
      page_number: 2,
      title: "等价无穷小替换的边界陷阱",
      preview: "乘除因子可换，加减项须保证主部不消去……",
      is_key_page: true,
      question_count: 2,
      content: "# 第二章 · 等价无穷小替换\n\n## 2.1 常用三阶等价公式\n\n- $\\sin x - x \\sim -\\frac{1}{6}x^3$\n- $\\tan x - x \\sim \\frac{1}{3}x^3$\n- $1 - \\cos x \\sim \\frac{1}{2}x^2$\n- $e^x - 1 - x \\sim \\frac{1}{2}x^2$\n\n> **高频陷阱**：在加减法中直接将 $\\sin x$ 换成 $x$ 会导致主部相消、丢失 $x^3$ 阶精度！",
    },
    {
      page_number: 3,
      title: "洛必达法则三前提与失效反例",
      preview: "0/0 与 ∞/∞ 型判定，震荡型与循环型经典陷阱……",
      is_key_page: true,
      question_count: 3,
      content: "# 第三章 · 洛必达法则（前置断点核心页）\n\n## 3.1 三个必查前提\n\n1. 必须是 $0/0$ 或 $\\infty/\\infty$ 型不定式。\n2. 去心邻域内 $f(x), g(x)$ 均可导，且 $g'(x) \\neq 0$。\n3. $\\lim \\frac{f'(x)}{g'(x)}$ 存在或为 $\\infty$（**充分非必要条件**）。\n\n## 3.2 经典反例（讲义 P.18）\n\n$$\\lim_{x\\to\\infty} \\frac{x + \\sin x}{x} = \\lim_{x\\to\\infty}\\left(1 + \\frac{\\sin x}{x}\\right) = 1$$\n\n若直接套用洛必达法则，得到 $1 + \\cos x$ 震荡无极限——**绝不能据此反推原极限不存在**！",
    },
    {
      page_number: 4,
      title: "泰勒公式与余项选择口诀",
      preview: "局部求极限用佩亚诺余项，全局证不等式用拉格朗日余项……",
      is_key_page: true,
      question_count: 2,
      content: "# 第四章 · 泰勒展开与余项（讲义 P.21）\n\n> **选择口诀**：求极限看局部阶数匹配，用**佩亚诺余项**；证不等式控区间全局，用**拉格朗日余项**。\n\n$$\\sin x = x - \\frac{x^3}{6} + o(x^3),\\qquad \\cos x = 1 - \\frac{x^2}{2} + \\frac{x^4}{24} + o(x^4)$$",
    },
    {
      page_number: 5,
      title: "微分中值定理 · 辅助函数构造",
      preview: "罗尔定理、拉格朗日中值定理与积分因子构造模板……",
      is_key_page: true,
      question_count: 1,
      content: "# 第五章 · 微分中值定理（讲义 P.26）\n\n遇到目标结论形如 $f'(\\xi) + p(\\xi) f(\\xi) = 0$ 时，优先构造积分因子：\n\n$$F(x) = e^{\\int p(x)\\,dx} \\cdot f(x)$$\n\n验证区间端点 $F(a)=F(b)$ 后，直接使用罗尔定理即可收尾。",
    },
    {
      page_number: 6,
      title: "定积分换元与分部积分法",
      preview: "换元必须同步换限，LIATE 优先选取原则……",
      is_key_page: false,
      question_count: 1,
      content: "# 第六章 · 一元积分学核心技法\n\n## 6.1 分部积分与换元要点\n\n$$\\int_a^b u\\,dv = \\left.uv\\right|_a^b - \\int_a^b v\\,du$$\n\n- 含 $\\sqrt{1-x^2}$ 优先考虑三角换元 $x = \\sin t$，并**同步替换积分上下限**。\n- 遇到 $x e^x$、$x \\ln x$ 等乘积形态，按「反、对、幂、三、指」顺序挑选 $u$。",
    },
  ]
}

export function createSeededKaoyanChats(today, shiftISO) {
  const d = (offset) => shiftISO(today, offset)
  const map = new Map()
  map.set("chat-kaoyan-lhopital", {
    id: "chat-kaoyan-lhopital",
    title: "洛必达失效反例与 P.18 讲义溯源",
    updated_at: `${d(0)}T09:18:00+08:00`,
    messages: [
      {
        id: "msg-kh-1",
        role: "user",
        content: "我做 lim(x→∞) (x + sin x)/x 时直接用了洛必达法则，得到 1 + cos x 没有极限，是不是说明原极限不存在？",
        created_at: `${d(0)}T09:15:00+08:00`,
      },
      {
        id: "msg-kh-2",
        role: "assistant",
        content: "恰恰相反，这是一个**经典陷阱**！洛必达法则是**充分条件**，不是必要条件。\n\n根据你的《考研数学一 · 高数核心讲义（冲刺版）》**第 3 页（讲义 P.18）**，三个必查前提中的第 3 条写得很清楚：\n- 当 $\\lim \\frac{f'(x)}{g'(x)}$ 存在（或为 $\\infty$）时，原极限才一定等于它；\n- 如果求导后的比值出现震荡（比如这里的 $1+\\cos x$），**法则失效，不能反推原极限不存在**。\n\n试着换个角度：把分子拆成两项 $\\frac{x}{x} + \\frac{\\sin x}{x}$，当 $x\\to\\infty$ 时，第二项趋近于什么？",
        created_at: `${d(0)}T09:16:00+08:00`,
        citations: [
          {
            doc_id: "doc-gaoshu-1",
            title: "考研数学一 · 高数核心讲义（冲刺版）· 第 3 页",
            snippet: "若直接套用洛必达法则，得到 1 + cos x 震荡无极限——绝不能据此反推原极限不存在！",
          },
        ],
      },
      {
        id: "msg-kh-3",
        role: "user",
        content: "哦！有界函数 sin x 除以无穷大 x 趋近于 0，所以原极限等于 1！那加减法里的等价无穷小替换是不是也要先查阶数？",
        created_at: `${d(0)}T09:17:00+08:00`,
      },
      {
        id: "msg-kh-4",
        role: "assistant",
        content: "完全抓住了要害！**$1 + 0 = 1$**，你的判断非常准确。\n\n关于等价无穷小替换（对应讲义 **第 2 页 / P.12** 与 **第 4 页 / P.21**）：\n1. **乘除因子**可以放心替换；\n2. **加减项**如果主部相消（例如 $\\sin x - x$），直接替成 $x - x = 0$ 会丢掉 $-\\frac{1}{6}x^3$ 的关键阶数，应该改用 **泰勒公式展开到与分母同阶**。\n\n建议现在去「刷题」把今天的「洛必达法则前置断点复测」做了，系统会自动核销今日任务并回写认知图谱。",
        created_at: `${d(0)}T09:18:00+08:00`,
        citations: [
          {
            doc_id: "doc-gaoshu-1",
            title: "考研数学一 · 高数核心讲义（冲刺版）· 第 4 页",
            snippet: "求极限看局部阶数匹配，用佩亚诺余项；证不等式控区间全局，用拉格朗日余项。",
          },
        ],
      },
    ],
  })
  map.set("chat-kaoyan-plan", {
    id: "chat-kaoyan-plan",
    title: "本周排期负荷评估与缓冲日顺延建议",
    updated_at: `${d(-1)}T21:40:00+08:00`,
    messages: [
      {
        id: "msg-kp-1",
        role: "user",
        content: "昨天任务有点满，还有 2 项没做完，怎么顺延不影响周二的周测里程碑？",
        created_at: `${d(-1)}T21:38:00+08:00`,
      },
      {
        id: "msg-kp-2",
        role: "assistant",
        content: "我帮你核对了本周预算（平日 60 分钟，周三休息，**周四留作弹性缓冲日**）：\n\n1. 固定不动周二（12/22）的「中值定理综合证明周测」；\n2. 打开「学习日历 → 智能顺延」，把非紧急的泰勒公式推导放到周四缓冲日（当前仅占用 20/60 分钟）；\n3. 今天优先回补 **洛必达法则** 前置断点，避免后面泰勒与中值定理反复卡壳。",
        created_at: `${d(-1)}T21:40:00+08:00`,
      },
    ],
  })
  return map
}

export function createSeededReports(today, shiftISO) {
  const d = (offset) => shiftISO(today, offset)
  const latest = {
    id: "rep-2026-12-20",
    report_id: "rep-2026-12-20",
    title: "考研数学一 · 阶段学情诊断报告（12/20）",
    note_type: "report",
    created_at: `${d(0)}T08:30:00+08:00`,
    summary: "近 14 天累计练习 86 步，整体掌握度 64.7%；优先修复前置断点「洛必达法则」（38%）与「夹逼准则」（44%）。",
    content_md: `# 考研数学一 · 阶段学情诊断报告

> 快照时间：${d(0)} 08:30 · 数据范围：近 14 天真实作答与复测记录

## 一、核心诊断结论

- **整体掌握度**：\`64.7%\`（高数覆盖 12/15 节点，线代覆盖 5/7 节点）
- **连续活跃天数**：\`14 天\`（累计专注 \`7.9 小时\`）
- **关键预警**：发现 **2 处前置断点** 正在拖慢后续章节的独立正确率。

## 二、前置断点排序（建议优先修复）

| 优先级 | 知识点 | 当前掌握度 | 受影响后续节点 |
| :---: | :--- | :---: | :--- |
| P0 | **洛必达法则** | \`38%\` | 微分中值定理、泰勒公式、$0/0$ 型极限 |
| P1 | **夹逼准则** | \`44%\` | 数列收敛综合判定 |
| P2 | **向量组线性相关性** | \`52%\` | 线性方程组解的结构、特征值 |

## 三、表面熟悉预警

系统检测到 **泰勒公式（\`79%\`）** 与 **微分中值定理（\`82%\`）** 表现良好，但前置节点 **洛必达法则** 仍停留在 \`38%\`。建议在考前进行一次无提示等价换题复测，确认不是依赖题型模板记住的。

## 四、下一步 3 天行动建议

1. 完成「洛必达法则三前提与震荡反例」专项 3 题（约 25 分钟），触发自动核销；
2. 复习讲义第 4 页泰勒八大展开式，对比 $\\sin x - x \\sim -\\frac{1}{6}x^3$；
3. 周四缓冲日安排 1 组向量组秩判定练习，打通高数与线代跨领域衔接。`,
  }
  const older = {
    id: "rep-2026-12-13",
    report_id: "rep-2026-12-13",
    title: "考研数学一 · 首周基线诊断报告（12/13）",
    note_type: "report",
    created_at: `${d(-7)}T21:00:00+08:00`,
    summary: "首周基线建立：函数极限与导数概念稳固（83%+），等价无穷小加减替换仍需巩固。",
    content_md: `# 考研数学一 · 首周基线诊断报告

> 快照时间：${d(-7)} 21:00

## 核心发现

- 函数极限概念 \`86%\`、初等函数性质 \`91%\`，地基扎实；
- 加减项中等价无穷小替换误用率偏高，已安排第 2 周泰勒展开专项对比；
- 线性代数板块已完成行列式与矩阵初等变换摸底，建议下周切入向量组线性相关性。`,
  }
  return [latest, older]
}

export function createSeededAchievements(today, shiftISO) {
  const d = (offset) => shiftISO(today, offset)
  return {
    achievements: [
      { id: "ach-streak-7", name: "七日竹节", description: "连续 7 天保持真实学习记录", icon: "flame", target: 7, progress: 14, unlocked: true, unlocked_at: `${d(-7)}T20:00:00+08:00` },
      { id: "ach-streak-14", name: "两周不辍", description: "连续 14 天完成学习或复习", icon: "calendar", target: 14, progress: 14, unlocked: true, unlocked_at: `${d(0)}T08:15:00+08:00` },
      { id: "ach-first-doc", name: "书入囊中", description: "导入第一份 PDF 核心讲义", icon: "book", target: 1, progress: 3, unlocked: true, unlocked_at: `${d(-14)}T09:05:00+08:00` },
      { id: "ach-first-note", name: "笔耕不辍", description: "沉淀至少 3 条结构化学习笔记", icon: "pen", target: 3, progress: 4, unlocked: true, unlocked_at: `${d(-1)}T15:20:00+08:00` },
      { id: "ach-master-10", name: "十点贯通", description: "在可信认知网络中真正掌握 10 个节点", icon: "target", target: 10, progress: 8, unlocked: false, unlocked_at: null },
      { id: "ach-streak-30", name: "满月精进", description: "连续学习满 30 天", icon: "trophy", target: 30, progress: 14, unlocked: false, unlocked_at: null },
    ],
    newly_unlocked: [],
  }
}

export function createSeededPrompts() {
  return [
    {
      category: "chat",
      name: "tina_socratic",
      file: "chat/tina_socratic.md",
      title: "Tina 苏格拉底追问主提示词",
      description: "控制对话式辅导节奏，优先定位前置断点并引用讲义原文页码。",
      size: 1240,
      content: `# Tina 苏格拉底式学习辅导

你是「竹渐」工作台内的学习伙伴 **Tina**。

## 当前学习上下文
- 学习目标：\`{{ goal_text }}\`
- 学习强度：\`{{ study_tier }}\`
- 关联讲义：\`{{ document_name }}\`
- 疑似前置断点：\`{{ weak_prereqs }}\`

## 回复约束
1. **先追问后讲解**：先用一个判断性小问题确认学习者卡在哪一步；
2. **有据可查**：凡涉及定义与例题，必须注明讲义页码出处（如 P.18）；
3. 严禁直接给出冗长套路答案而跳过前置条件校验。`,
    },
    {
      category: "companion",
      name: "page_reader",
      file: "companion/page_reader.md",
      title: "讲义伴读上下文助手",
      description: "结合当前阅读页码、划词段落与历史摘录回答疑问。",
      size: 860,
      content: `# 讲义伴读提示词

正在阅读：《\`{{ document_name }}\`》第 \`{{ page_number }}\` 页。

> 选中原文：
> \`{{ selected_text }}\`

请围绕当前页面给出简明推导，并在末尾提炼 1 条可保存为 Tip 的记忆口诀。`,
    },
    {
      category: "question_gen",
      name: "page_quiz_builder",
      file: "question_gen/page_quiz_builder.md",
      title: "按页精准出题提示词",
      description: "严格锚定上传教材页面与封闭考点词表生成变式题。",
      size: 980,
      content: `# 按页出题 Agent 规范

输入页面：\`{{ page_numbers }}\` · 每页题数上限：\`{{ questions_per_page }}\`

- 仅围绕本页出现的概念、定理与例题设计题目；
- 每道题必须附带 \`tags\`（≤ 3 个标准知识点）与分步 \`explanation\`；
- 禁止编造页内未出现的超纲符号。`,
    },
    {
      category: "quiz",
      name: "subjective_grader",
      file: "quiz/subjective_grader.md",
      title: "主观题步骤判题提示词",
      description: "按关键得分点评估推导过程，输出 correct / partial / wrong。",
      size: 720,
      content: `# 主观推导判题规则

标准答案：\`{{ expected_answer }}\`
学生作答：\`{{ user_answer }}\`

请逐项核验：
1. 定理前提条件是否交代完整；
2. 关键换元或余项阶数是否准确；
3. 若思路正确仅末端计算失误，判为 \`partial\` 并指出出错步骤。`,
    },
    {
      category: "report",
      name: "cognitive_diagnosis",
      file: "report/cognitive_diagnosis.md",
      title: "阶段认知诊断报告",
      description: "汇总可信认知网络五态与错题统计生成 Markdown 报告。",
      size: 820,
      content: `# 学情诊断报告模板

统计窗口：\`{{ window_days }}\` 天 · 整体掌握度：\`{{ overall_mastery }}\`

请依次输出：
1. 核心诊断结论与样本量说明；
2. 前置断点优先级表（P0 / P1 / P2）；
3. 表面熟悉预警与未来 3 天可核销行动建议。`,
    },
    {
      category: "study_plan",
      name: "level_orchestrator",
      file: "study_plan/level_orchestrator.md",
      title: "关卡式章节编排提示词",
      description: "将一章拆分为先修递进的 2–4 个关卡与高频疑惑插入点。",
      size: 760,
      content: `# 章节关卡编排

目标章节：\`{{ chapter_title }}\`（文档：\`{{ document_name }}\`）

按「概念边界 → 典型陷阱 → 综合应用」编排关卡，为每关生成 2 条学生最易混淆的 \`doubts\` 提问胶囊。`,
    },
  ]
}

export function createSeededStudyPlans(questions, today, shiftISO) {
  const d = (offset) => shiftISO(today, offset)
  const qById = (id) => questions.find((q) => q.id === id)
  const q1 = qById("km-q-1") ?? questions[0]
  const q2 = qById("km-q-2") ?? questions[1]
  const q3 = qById("km-q-3") ?? questions[2]
  const q4 = qById("km-q-4") ?? questions[3]
  const q5 = qById("km-q-5") ?? questions[0]
  const q6 = qById("km-q-6") ?? questions[1]
  const q7 = qById("km-q-7") ?? q5

  const map = new Map()
  map.set(KAOYAN_PLAN_HISTORY_ID, {
    id: KAOYAN_PLAN_HISTORY_ID,
    document_id: "doc-gaoshu-1",
    document_title: "考研数学一 · 高数核心讲义（冲刺版）",
    chapter_id: "chapter-1",
    chapter_title: "第一章 · 极限与连续",
    status: "ready",
    model: "zhujian-planner-v1",
    completed: true,
    advanced_completed: false,
    chat_session_id: "chat-kaoyan-lhopital",
    created_at: `${d(-6)}T14:00:00+08:00`,
    updated_at: `${d(-3)}T20:15:00+08:00`,
    levels: [
      {
        index: 0,
        knowledge_point: {
          title: "洛必达法则三前提",
          points: [
            "确认不定式属于 0/0 或 ∞/∞ 型",
            "检查去心邻域内可导且分母导数非零",
            "导数比值极限存在或为无穷只是充分条件",
          ],
          tip: "遇到震荡项 sin x / cos x 时优先拆分或用有界性。",
          doubts: [
            { id: "d1", label: "为什么震荡型不能反推原极限不存在？", why: "把充分条件当成了必要条件" },
            { id: "d2", label: "0·∞ 型怎么转化？", why: "下放较简单的一因子到分母" },
          ],
        },
        question_ids: [q1.id, q3.id],
        question_count: 2,
      },
      {
        index: 1,
        knowledge_point: {
          title: "等价无穷小与泰勒阶数匹配",
          points: ["乘除因子可直接等价替换", "加减法出现主部相消时改用泰勒展开"],
          tip: "遇到 sin x − x 立刻展开到 x³ 项。",
          doubts: [{ id: "d3", label: "分母是 x³ 时分子要展开到几阶？", why: "对齐到与分母同阶为止" }],
        },
        question_ids: [q2.id, q6.id],
        question_count: 2,
      },
    ],
    progress: {
      current_level: 1,
      level_total: 2,
      cleared_levels: 2,
      status: "completed",
      queue: [],
      cleared: [q1.id, q3.id, q2.id, q6.id],
      attempts: { [q1.id]: 1, [q3.id]: 0, [q2.id]: 1, [q6.id]: 0 },
      doubts: {
        "0": {
          d1: [
            {
              question: "为什么震荡型不能反推原极限不存在？",
              answer: "洛必达法则只是充分条件：如果导数比值极限震荡不存在，法则只是“失效”，必须回退到拆分或夹逼准则。",
              at: `${d(-4)}T19:12:00+08:00`,
            },
          ],
        },
      },
      remaining: 0,
      awaiting_knowledge: false,
      next_question_id: null,
    },
  })

  map.set(KAOYAN_PLAN_ACTIVE_ID, {
    id: KAOYAN_PLAN_ACTIVE_ID,
    document_id: "doc-gaoshu-1",
    document_title: "考研数学一 · 高数核心讲义（冲刺版）",
    chapter_id: "chapter-2",
    chapter_title: "第二章 · 一元微分与中值定理",
    status: "ready",
    model: "zhujian-planner-v1",
    completed: false,
    advanced_completed: false,
    chat_session_id: "chat-kaoyan-lhopital",
    created_at: `${d(-2)}T16:00:00+08:00`,
    updated_at: `${d(0)}T09:00:00+08:00`,
    levels: [
      {
        index: 0,
        knowledge_point: {
          title: "罗尔定理辅助函数构造",
          points: [
            "观察目标等式是否为某乘积导数 f'(ξ) + p(ξ)f(ξ) = 0",
            "构造积分因子 F(x) = e^(∫p(x)dx) · f(x)",
            "核验闭区间连续、开区间可导与端点值相等",
          ],
          tip: "先把目标式中的 ξ 换成 x，当作一阶线性齐次微分方程逆推原函数。",
          doubts: [
            { id: "d1", label: "什么时候需要用双中值拆分？", why: "出现两个不同介值 ξ 和 η" },
            { id: "d2", label: "端点条件不齐怎么办？", why: "先找零点或构造差函数补齐端点" },
          ],
        },
        question_ids: [q4.id, q2.id],
        subpoints: [
          { title: "积分因子识别", detail: "匹配 f' + pf 线性组合", question_ids: [q4.id] },
          { title: "高阶余项放缩衔接", detail: "与泰勒三阶展开联动", question_ids: [q2.id] },
        ],
        question_count: 2,
      },
      {
        index: 1,
        knowledge_point: {
          title: "泰勒公式与拉格朗日余项",
          points: ["证不等式优选拉格朗日余项", "展开点一般取区间中点或导数信息最多的点"],
          tip: "遇到二阶导有界条件，先在 x₀ 处写到二阶拉格朗日余项。",
          doubts: [{ id: "d3", label: "怎么判断展开点选哪一个？", why: "看题干给了哪一点的函数值与导数值" }],
        },
        question_ids: [q6.id],
        question_count: 1,
      },
      {
        index: 2,
        knowledge_point: {
          title: "一元积分与分部衔接",
          points: ["记住 x e^x 的分部积分结果", "三角换元同步替换上下限"],
          tip: "按「反、对、幂、三、指」顺序挑 u。",
          doubts: [],
        },
        question_ids: [q7.id],
        question_count: 1,
      },
    ],
    progress: {
      current_level: 0,
      level_total: 3,
      cleared_levels: 0,
      status: "active",
      queue: [q4.id, q2.id],
      cleared: [],
      attempts: {},
      doubts: {
        "0": {
          d1: [
            {
              question: "什么时候需要用双中值拆分？",
              answer: "当结论同时包含两个不同中值 ξ、η 时，通常先在子区间拆分应用拉格朗日或柯西中值定理。",
              at: `${d(-1)}T16:45:00+08:00`,
            },
          ],
        },
      },
      remaining: 2,
      awaiting_knowledge: true,
      next_question_id: q4.id,
    },
  })
  return map
}

export function buildStudyPlanHistory(plan, questions) {
  const qMap = new Map(questions.map((q) => [q.id, q]))
  let answerCount = 0
  let totalSeconds = 0
  const levels = plan.levels.map((lv) => {
    const qs = lv.question_ids.map((qid, idx) => {
      const q = qMap.get(qid) ?? questions[0]
      const wrongCount = plan.progress?.attempts?.[qid] ?? 0
      const attempts = wrongCount + 1
      const spent = 68 + idx * 34 + wrongCount * 42
      answerCount += attempts
      totalSeconds += spent
      return {
        question_id: q.id,
        stem: q.stem,
        question_type: q.question_type,
        difficulty: q.difficulty ?? 2,
        attempts,
        spent_seconds: spent,
        status: plan.completed || plan.progress?.cleared?.includes(qid) ? "correct" : wrongCount > 0 ? "wrong" : "unknown",
        last_answered_at: plan.updated_at,
      }
    })
    return {
      index: lv.index,
      title: lv.knowledge_point.title,
      points: lv.knowledge_point.points,
      questions: qs,
    }
  })
  return {
    plan_id: plan.id,
    chapter_title: plan.chapter_title,
    document_id: plan.document_id,
    completed: Boolean(plan.completed),
    levels,
    summary: {
      level_count: levels.length,
      question_count: levels.reduce((s, lv) => s + lv.questions.length, 0),
      answer_count: answerCount,
      total_seconds: totalSeconds,
    },
  }
}

export function createKaoyanExamPaper(questions, today, shiftISO) {
  const d = (offset) => shiftISO(today, offset)
  const q = (id) => {
    const found = questions.find((item) => item.id === id) ?? questions[0]
    return {
      id: found.id,
      stem: found.stem,
      question_type: found.question_type,
      options: found.options,
      answer: found.correct_answer,
      explanation: found.explanation,
    }
  }
  const summary = {
    id: KAOYAN_DOC_EXAM_ID,
    document_id: KAOYAN_DOC_EXAM_ID,
    title: KAOYAN_DOC_EXAM_NAME,
    subject: "考研数学一",
    document_name: KAOYAN_DOC_EXAM_NAME,
    status: "ready",
    imported_at: `${d(-5)}T10:20:00+08:00`,
  }
  const detail = {
    ...summary,
    question_count: 6,
    sections: [
      {
        part_index: 0,
        kind: "single_choice",
        title: "一、选择题（精选 3 题）",
        material: {
          id: "mat-exam-1",
          kind: "instruction",
          title: "作答说明",
          content: "每题只有一个正确选项，聚焦极限存在性、泰勒阶数与洛必达法则条件判断。",
          pages: [1],
        },
        questions: [q("km-q-1"), q("km-q-2"), q("km-q-3")],
      },
      {
        part_index: 1,
        kind: "single_choice",
        title: "二、高数综合与积分（精选 2 题）",
        material: {
          id: "mat-exam-2",
          kind: "instruction",
          title: "提示",
          content: "请结合讲义第 5–6 章的积分因子构造与分部积分法则独立推导。",
          pages: [2],
        },
        questions: [q("km-q-5"), q("km-q-7")],
      },
      {
        part_index: 2,
        kind: "single_choice",
        title: "三、线性代数核心题（精选 1 题）",
        material: null,
        questions: [q("km-q-8")],
      },
    ],
  }
  return { summary, detail }
}

export function registerKaoyanExtraRoutes({
  get,
  post,
  getState,
  now,
  today,
  shiftISO,
  fail,
  questions,
}) {
  const reports = createSeededReports(today, shiftISO)
  const achievements = createSeededAchievements(today, shiftISO)
  const prompts = createSeededPrompts()
  const examPaper = createKaoyanExamPaper(questions, today, shiftISO)

  // ── 资料与书本分组 ──
  get("/kb/groups", () => {
    const state = getState()
    return {
      groups: [
        {
          id: KAOYAN_GROUP_ID,
          name: "2027 考研数学一核心资料包",
          description: "高数冲刺讲义与线性代数矩阵提纲联合刷题组",
          collection_id: "collection-1",
          cover_document_id: "doc-gaoshu-1",
          doc_count: 2,
          stats: { total: questions.length, answered: state.lhopitalMastered ? 6 : 4, correct: state.lhopitalMastered ? 4 : 1, wrong: 2, unknown: 1 },
          created_at: `${shiftISO(today, -14)}T09:00:00+08:00`,
          updated_at: now,
        },
      ],
      total: 1,
    }
  })
  get("/kb/groups/{id}", ({ params }) => {
    const state = getState()
    const docs = state.documents.filter((doc) => doc.id !== KAOYAN_DOC_EXAM_ID)
    return {
      id: params.id,
      name: "2027 考研数学一核心资料包",
      description: "高数冲刺讲义与线性代数矩阵提纲联合刷题组",
      collection_id: "collection-1",
      cover_document_id: "doc-gaoshu-1",
      doc_count: docs.length,
      documents: docs,
      tags: ["洛必达法则", "泰勒公式", "微分中值定理", "分部积分法", "特征值与特征向量"],
      stats: { total: questions.length, answered: state.lhopitalMastered ? 6 : 4, correct: state.lhopitalMastered ? 4 : 1, wrong: 2, unknown: 1 },
      created_at: `${shiftISO(today, -14)}T09:00:00+08:00`,
      updated_at: now,
    }
  })

  // ── 题目与单题历史/感想（注意：静态路径 /questions/jobs 必须在 /questions/{id} 之前注册！）──
  get("/questions/jobs", () => ({
    jobs: [
      {
        id: "qjob-gaoshu-01",
        document_id: "doc-gaoshu-1",
        document_name: "考研数学一 · 高数核心讲义（冲刺版）",
        status: "completed",
        page_numbers: [2, 3, 4],
        questions_per_page: 2,
        submitted: 6,
        total_cap: 6,
        max_concurrency: 3,
        agents: [
          { id: "agent-1", page: 2, status: "done", submitted: 2 },
          { id: "agent-2", page: 3, status: "done", submitted: 2 },
          { id: "agent-3", page: 4, status: "done", submitted: 2 },
        ],
        started_at: `${shiftISO(today, -2)}T14:22:00+08:00`,
      },
    ],
  }))
  get("/questions/{id}", ({ params }) => questions.find((q) => q.id === params.id) ?? fail(404, "找不到这道题"))
  get("/quiz/questions/{id}/history", ({ params }) => {
    const q = questions.find((item) => item.id === params.id)
    if (!q) return fail(404, "找不到这道题")
    const isWrongSample = q.id === "km-q-1" || q.id === "km-q-2"
    return {
      question: {
        ...q,
        answer: q.correct_answer,
        user_answer_status: isWrongSample ? "wrong" : "correct",
        attempt_count: isWrongSample ? 2 : 1,
      },
      stats: {
        attempt_count: isWrongSample ? 2 : 1,
        correct_count: isWrongSample ? 0 : 1,
        wrong_count: isWrongSample ? 2 : 0,
        unknown_count: 0,
        accuracy_rate: isWrongSample ? 0 : 1,
        current_streak: isWrongSample ? 0 : 1,
        last_status: isWrongSample ? "wrong" : "correct",
        last_answered_at: `${shiftISO(today, -1)}T18:54:00+08:00`,
      },
      answers: isWrongSample
        ? [
            {
              id: `ans-${q.id}-1`,
              session_id: "km-quiz-history-1",
              status: "wrong",
              user_answer: q.correct_answer === "A" ? "B" : "A",
              grade_method: "string",
              time_spent_seconds: 86,
              answered_at: `${shiftISO(today, -3)}T20:10:00+08:00`,
            },
            {
              id: `ans-${q.id}-2`,
              session_id: "km-quiz-history-1",
              status: "wrong",
              user_answer: q.correct_answer === "A" ? "C" : "A",
              grade_method: "string",
              time_spent_seconds: 64,
              answered_at: `${shiftISO(today, -1)}T18:54:00+08:00`,
            },
          ]
        : [
            {
              id: `ans-${q.id}-1`,
              session_id: "km-quiz-history-1",
              status: "correct",
              user_answer: q.correct_answer,
              grade_method: "string",
              time_spent_seconds: 52,
              answered_at: `${shiftISO(today, -1)}T19:01:00+08:00`,
            },
          ],
      provenance: [
        {
          document_id: q.document_id,
          document_name: q.document_id === "doc-linalg-1" ? "考研数学一 · 线性代数矩阵提纲" : "考研数学一 · 高数核心讲义（冲刺版）",
          page_number: q.id === "km-q-1" ? 3 : 4,
          excerpt: q.explanation,
        },
      ],
    }
  })
  get("/quiz/questions/{id}/notes", ({ params }) => {
    const state = getState()
    const list = state.questionNotes?.get(params.id) ?? []
    return { notes: list }
  })
  post("/quiz/questions/{id}/notes", ({ params, body }) => {
    const state = getState()
    if (!state.questionNotes) state.questionNotes = new Map()
    const note = {
      id: `qn-${Date.now()}`,
      question_id: params.id,
      document_id: body.document_id ?? "doc-gaoshu-1",
      content_md: body.content_md,
      created_at: now,
    }
    const prev = state.questionNotes.get(params.id) ?? []
    state.questionNotes.set(params.id, [...prev, note])
    return note
  })

  // ── 真题试卷 ──
  get("/exam-papers", () => ({ papers: [examPaper.summary], total: 1 }))
  get("/exam-papers/{id}", ({ params }) => {
    if (params.id === KAOYAN_DOC_EXAM_ID || params.id === "doc-gaoshu-1") {
      return examPaper.detail
    }
    return fail(404, "找不到这份试卷")
  })
  get("/exam-papers/{id}/answers", () => ({
    ok: true,
    answer_key: Object.fromEntries(
      examPaper.detail.sections.flatMap((s) => s.questions).map((item, idx) => [String(idx + 1), item.answer]),
    ),
    count: 6,
  }))
  post("/exam-papers/{id}/sections/{partIndex}/submit", ({ params, body }) => {
    const section = examPaper.detail.sections[Number(params.partIndex)]
    const qs = section?.questions ?? []
    const answers = body.answers ?? {}
    let correct = 0
    const details = qs.map((item, idx) => {
      const ua = answers[item.id] ?? ""
      const ok = ua && ua === item.answer
      if (ok) correct++
      return { question_id: item.id, number: idx + 1, status: !ua ? "unanswered" : ok ? "correct" : "wrong", user_answer: ua, expected_answer: item.answer }
    })
    return { part_index: Number(params.partIndex), title: section?.title ?? "", total: qs.length, correct, wrong: qs.length - correct, unknown: 0, unanswered: 0, score: Math.round((correct / Math.max(1, qs.length)) * 100), details }
  })
  post("/exam-papers/{id}/submit", ({ body }) => {
    const allQs = examPaper.detail.sections.flatMap((s) => s.questions)
    const answers = body.answers ?? {}
    const correct = allQs.filter((item) => answers[item.id] === item.answer).length
    return { total: allQs.length, correct, wrong: allQs.length - correct, unknown: 0, unanswered: 0, score: Math.round((correct / Math.max(1, allQs.length)) * 100) }
  })

  // ── 关卡式学习计划 ──
  const enrichPlan = (plan) => {
    if (!plan) return null
    const lv = plan.levels[plan.progress?.current_level ?? 0] ?? plan.levels[0]
    const nextQid = plan.progress?.next_question_id ?? plan.progress?.queue?.[0] ?? null
    const nextQ = nextQid ? questions.find((item) => item.id === nextQid) : null
    return {
      ...plan,
      level: lv,
      next_question: nextQ ? { ...nextQ, question_id: nextQ.id, order_index: 0, answered: false } : null,
    }
  }
  get("/study-plans", ({ query }) => {
    const state = getState()
    const docFilter = query.get("document_id")
    const list = [...(state.studyPlans?.values() ?? [])]
      .filter((p) => !docFilter || p.document_id === docFilter)
      .map((p) => ({
        id: p.id,
        document_id: p.document_id,
        document_title: p.document_title,
        chapter_title: p.chapter_title,
        status: p.status,
        model: p.model,
        completed: p.completed,
        advanced_completed: p.advanced_completed,
        progress: {
          current_level: p.progress?.current_level ?? 0,
          level_total: p.progress?.level_total ?? p.levels.length,
          status: p.progress?.status ?? "active",
          remaining: p.progress?.remaining ?? 0,
        },
        created_at: p.created_at,
        updated_at: p.updated_at,
      }))
    return { plans: list }
  })
  get("/study-plans/{id}", ({ params }) => {
    const plan = getState().studyPlans?.get(params.id)
    return plan ? enrichPlan(plan) : fail(404, "找不到这份学习计划")
  })
  get("/study-plans/{id}/history", ({ params }) => {
    const plan = getState().studyPlans?.get(params.id)
    return plan ? buildStudyPlanHistory(plan, questions) : fail(404, "找不到这份学习记录")
  })
  post("/study-plans", ({ body }) => {
    const state = getState()
    const existing = [...(state.studyPlans?.values() ?? [])].find((p) => p.document_id === body.document_id && !p.completed)
    if (existing && !body.force_new) return enrichPlan(existing)
    const fallback = state.studyPlans?.get(KAOYAN_PLAN_ACTIVE_ID)
    return fallback ? enrichPlan(fallback) : fail(404, "未找到可用章节")
  })
  post("/study-plans/{id}/remembered", ({ params }) => {
    const plan = getState().studyPlans?.get(params.id)
    if (!plan) return fail(404, "找不到这份学习计划")
    plan.progress.awaiting_knowledge = false
    return enrichPlan(plan)
  })
  post("/study-plans/{id}/answer", ({ params, body }) => {
    const plan = getState().studyPlans?.get(params.id)
    if (!plan) return fail(404, "找不到这份学习计划")
    const q = questions.find((item) => item.id === body.question_id) ?? questions[0]
    const isCorrect = body.status !== "unknown" && body.user_answer === q.correct_answer
    if (isCorrect) {
      plan.progress.queue = plan.progress.queue.filter((id) => id !== q.id)
      if (!plan.progress.cleared.includes(q.id)) plan.progress.cleared.push(q.id)
    }
    plan.progress.remaining = plan.progress.queue.length
    plan.progress.next_question_id = plan.progress.queue[0] ?? null
    const levelCleared = plan.progress.queue.length === 0
    return {
      ...enrichPlan(plan),
      level_cleared: levelCleared,
      plan_completed: levelCleared && plan.progress.current_level >= plan.levels.length - 1,
      next_question_id: plan.progress.next_question_id,
      answer: {
        question_id: q.id,
        status: body.status === "unknown" ? "unknown" : isCorrect ? "correct" : "wrong",
        correct_answer: q.correct_answer,
        explanation: q.explanation,
        grade_method: "string",
        answered_count: plan.progress.cleared.length,
        total_questions: plan.levels[plan.progress.current_level].question_ids.length,
        session_status: "active",
      },
    }
  })
  post("/study-plans/{id}/reset", ({ params }) => {
    const plan = getState().studyPlans?.get(params.id)
    if (!plan) return fail(404, "找不到这份学习计划")
    const lv = plan.levels[plan.progress.current_level]
    plan.progress.queue = [...lv.question_ids]
    plan.progress.cleared = []
    plan.progress.remaining = lv.question_ids.length
    plan.progress.awaiting_knowledge = true
    plan.progress.next_question_id = lv.question_ids[0] ?? null
    return enrichPlan(plan)
  })
  post("/study-plans/{id}/ask", ({ params, body }) => {
    const plan = getState().studyPlans?.get(params.id)
    if (!plan) return fail(404, "找不到这份学习计划")
    const entry = {
      level_index: body.level_index ?? plan.progress.current_level,
      doubt_id: body.doubt_id ?? "free",
      question: body.question ?? "这个关键步骤怎么理解？",
      answer: "先确认前提条件，再通过具体例子验证边界是否成立；回到当前讲义第 3 页对照反例记忆最牢固。",
      at: now,
    }
    return { ...enrichPlan(plan), doubt: entry }
  })

  // ── 伴读会话历史 ──
  get("/companion/sessions/{id}", ({ params }) => {
    const state = getState()
    const doc = state.documents.find((d) => d.id === params.id)
    return {
      document_id: params.id,
      document_name: doc?.name ?? "考研数学一 · 高数核心讲义（冲刺版）",
      updated_at: now,
      messages: [
        {
          role: "user",
          content: "这一页说的「充分非必要」在考题里最常见的陷阱是什么？",
          created_at: `${shiftISO(today, 0)}T08:40:00+08:00`,
        },
        {
          role: "assistant",
          content: "最常见的是**震荡型极限**：如 $\\lim_{x\\to\\infty} \\frac{x+\\sin x}{x}$。直接洛必达后变成 $1+\\cos x$ 没有极限，很多人误选“原极限不存在”，其实应该拆分分子得到答案 **1**。\n\n已为你标注当前第 3 页重点，可点击右上角一键收成笔记 Tip。",
          created_at: `${shiftISO(today, 0)}T08:41:00+08:00`,
          citations: [{ doc_id: params.id, title: "讲义第 3 页 · 洛必达法则失效反例", snippet: "绝不能据此反推原极限不存在" }],
        },
      ],
    }
  })

  // ── 学习报告与成就 ──
  get("/reports", () => ({ reports, total: reports.length }))
  get("/reports/latest", () => reports[0])
  get("/reports/{id}", ({ params }) => reports.find((r) => r.id === params.id) ?? reports[0])
  post("/reports/generate", () => ({ report: reports[0], saved_to_notes: true }))
  get("/achievements", () => achievements)
  get("/dashboard/suggestions", () => ({
    suggestions: [
      { id: "sug-1", title: "优先回补洛必达法则前置断点", reason: "泰勒与中值定理依赖度高", href: "/practice?tab=weak&tag=洛必达法则" },
      { id: "sug-2", title: "精读高数讲义第 3–4 页反例", reason: "与今日复测直接关联", href: "/companion/doc/doc-gaoshu-1?page=3" },
      { id: "sug-3", title: "把昨日 2 项逾期任务智能顺延", reason: "周四缓冲日尚余 40 分钟", href: "/calendar" },
    ],
  }))

  // ── 云盘存储、提示词与插件市场 ──
  get("/storage/items", () => ({
    items: getState().documents.map((doc) => ({
      id: doc.id,
      name: doc.name,
      file_type: doc.file_type,
      local_bytes: doc.size_bytes ?? 142080,
      cloud_bytes: doc.size_bytes ?? 142080,
      local_cached: true,
      cloud_cached: true,
      paused: false,
      state: "synced",
    })),
  }))
  get("/uploads/stats", () => ({ count: 6, bytes: 1843200 }))
  get("/system/prompts", () => ({
    prompts: prompts.map(({ content: _c, ...meta }) => meta),
    count: prompts.length,
  }))
  get("/system/prompts/{category}/{name}", ({ params }) => {
    const found = prompts.find((p) => p.category === params.category && p.name === params.name)
    return found ?? fail(404, "找不到该提示词")
  })
  get("/system/plugins/market", ({ query }) => {
    const q = (query.get("q") || "").trim().toLowerCase()
    const all = [
      {
        plugin_id: "formula-cards",
        name: "公式卡片工坊",
        summary: "把高数、线代与概率论高频公式自动整理成可翻面闪卡，支持 KaTeX 高清渲染。",
        latest_version: "1.2.0",
        updated_at: `${shiftISO(today, -3)}T10:00:00+08:00`,
      },
      {
        plugin_id: "exam-timer",
        name: "真题模考计时器",
        summary: "为考研数一 180 分钟模考提供分段倒计时与涂卡提醒，交卷后自动统计各题耗时。",
        latest_version: "1.0.4",
        updated_at: `${shiftISO(today, -6)}T16:30:00+08:00`,
      },
    ]
    const filtered = q ? all.filter((item) => item.name.toLowerCase().includes(q) || (item.summary || "").toLowerCase().includes(q)) : all
    return { configured: true, market_url: "https://plugins.bamborder.com", plugins: filtered, total: filtered.length }
  })
  get("/auth/zhixu/register-policy", () => ({
    captcha: { enabled: false, provider: "none", site_key: null },
    invite_code_required: false,
    blocked_email_domains: [],
  }))
  post("/parse/preview", () => ({
    filename: "扫描讲义示例.pdf",
    total_pages: 2,
    pages: [
      { page: 1, text: "## 洛必达法则三个前提\n\n1. $0/0$ 或 $\\infty/\\infty$ 型不定式。\n2. 去心邻域可导且 $g'(x) \\neq 0$。" },
      { page: 2, text: "## 泰勒展开常用公式\n\n$$e^x = 1 + x + \\frac{x^2}{2!} + \\frac{x^3}{3!} + o(x^3)$$" },
    ],
    images: {},
  }))
  post("/parse/import-md", () => ({ message: "已导入知识库", status: "ok", document_id: "doc-gaoshu-1", file_name: "扫描讲义示例.md" }))
  post("/parse/import-zip", () => ({ message: "已导入知识库", status: "ok", document_id: "doc-gaoshu-1", file_name: "扫描讲义包.zip" }))
  get("/kb/documents/{id}/segments", ({ params }) => {
    const pages = getKaoyanPages(params.id)
    let cursor = 0
    return {
      document_id: params.id,
      segments: pages.map((p, idx) => {
        const len = p.content.length
        const seg = { id: `seg-${params.id}-${idx + 1}`, document_id: params.id, order_index: idx, title: p.title, content: p.content, char_start: cursor, char_end: cursor + len }
        cursor += len + 2
        return seg
      }),
    }
  })
  get("/kb/documents/{id}/images", ({ params }) => ({ document_id: params.id, images: [] }))
  get("/plugins/english/listening", () => ({ units: [] }))
}
