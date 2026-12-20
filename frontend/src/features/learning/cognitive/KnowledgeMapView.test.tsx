import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { KnowledgeMapView } from "./KnowledgeMapView"
import { buildStageWindow, computeVisibleStageCount } from "./mapMotion"
import type { Diagnosis } from "./useCognitiveDiagnosis"

vi.mock("@/context/UIContext", () => ({
  useUI: () => ({
    tinaOpen: false,
    setTinaContextLabel: vi.fn(),
    openTinaWithPrompt: vi.fn(),
  }),
}))

vi.mock("./api", () => ({
  cognitiveApi: {
    node: vi.fn().mockResolvedValue(null),
  },
}))

const GRAPH = {
  domain: "higher_math",
  domain_label: "高等数学",
  nodes: [
    { id: "higher_math:极限概念", name: "极限概念", mastery: 0.85, visited: true, status: "mastered" as const },
    { id: "higher_math:导数概念", name: "导数概念", mastery: 0.82, visited: true, status: "mastered" as const },
    { id: "higher_math:洛必达法则", name: "洛必达法则", mastery: 0.38, visited: true, status: "risk" as const },
    { id: "higher_math:泰勒公式", name: "泰勒公式", mastery: 0.77, visited: true, status: "familiar" as const },
    { id: "higher_math:多元线性近似", name: "多元线性近似", mastery: null, visited: false, status: "unseen" as const },
  ],
  edges: [
    { source: "higher_math:极限概念", target: "higher_math:洛必达法则" },
    { source: "higher_math:导数概念", target: "higher_math:洛必达法则" },
    { source: "higher_math:洛必达法则", target: "higher_math:泰勒公式" },
    { source: "higher_math:泰勒公式", target: "higher_math:多元线性近似" },
  ],
  next_nodes: [
    { id: "higher_math:洛必达法则", name: "洛必达法则", mastery: 0.38, reason: "前置已掌握", kind: "gap" },
  ],
}

function makeDiagnosis(
  params = new URLSearchParams("tab=map"),
  overrides: Partial<Diagnosis> = {},
): Diagnosis {
  const graphView = params.get("view") === "star" ? "star" : "stages"
  return {
    params,
    change: vi.fn(),
    map: true,
    graphView,
    onlyVisited: params.get("onlyVisited") === "1",
    showFrontier: params.get("frontier") === "1",
    includeCross: params.get("cross") !== "0",
    starDomain: params.get("domain") || "",
    domain: "higher_math",
    selected: { domain: "higher_math", domain_label: "高等数学", mastery_avg: 0.7, node_count: 5, visited_count: 4 },
    related: [{ domain: "higher_math", domain_label: "高等数学", mastery_avg: 0.7, node_count: 5, visited_count: 4 }],
    diagnosed: true,
    items: [],
    refresh: vi.fn(),
    busy: false,
    expire: vi.fn(),
    graph: GRAPH,
    graphLoading: false,
    footprint: {
      nodes: [
        { id: "higher_math:极限概念", name: "极限概念", domain: "higher_math", domain_label: "高等数学", mastery: 0.85, visited: true, status: "mastered" as const },
        { id: "higher_math:洛必达法则", name: "洛必达法则", domain: "higher_math", domain_label: "高等数学", mastery: 0.38, visited: true, status: "risk" as const },
        { id: "discrete_math:集合运算", name: "集合运算", domain: "discrete_math", domain_label: "离散数学", mastery: 0.86, visited: true, status: "mastered" as const },
      ],
      edges: [
        { source: "higher_math:极限概念", target: "higher_math:洛必达法则", kind: "inner" as const },
        { source: "higher_math:极限概念", target: "discrete_math:集合运算", kind: "cross" as const },
      ],
    },
    footprintLoading: false,
    missing: false,
    graphError: false,
    fallback: false,
    mode: "ok",
    summary: {
      overall_mastery: 0.7,
      global_lvr: 0.1,
      lvr_level: "normal",
      total_steps: 10,
      domain_summary: [],
    },
    tasks: [],
    ...overrides,
  } as unknown as Diagnosis
}

const originalWidth = window.innerWidth

describe("KnowledgeMapView · 无框 L1 知识地图重构", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth })
  })

  it("桌面宽屏默认聚焦「下一步」节点并常驻右侧 1px 细线详情栏，且不渲染列表视图切换", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 })
    const d = makeDiagnosis()
    render(
      <MemoryRouter>
        <KnowledgeMapView d={d} tags={[]} />
      </MemoryRouter>,
    )

    expect(screen.getByRole("navigation", { name: "先修阶段" })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "知识点先修关系" })).toBeInTheDocument()
    const rail = screen.getByRole("complementary", { name: "知识点详情" })
    expect(rail).toHaveTextContent("洛必达法则")
    expect(screen.queryByRole("button", { name: /列表/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "泰勒公式" }))
    expect(d.change).toHaveBeenCalledWith({ node: "higher_math:泰勒公式" })
    expect(rail).toHaveTextContent("泰勒公式")
  })

  it("手机端保留阶段进度轴、紧凑画布与底部焦点条，点击「查看详情」拉起详情抽屉", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 })
    const d = makeDiagnosis()
    render(
      <MemoryRouter>
        <KnowledgeMapView d={d} tags={[]} />
      </MemoryRouter>,
    )

    expect(screen.getByRole("navigation", { name: "先修阶段" })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "知识点先修关系" })).toBeInTheDocument()
    expect(screen.queryByRole("complementary", { name: "知识点详情" })).not.toBeInTheDocument()

    const detailBtn = screen.getByRole("button", { name: "查看详情" })
    fireEvent.click(detailBtn)
    expect(d.change).toHaveBeenCalledWith({ node: "higher_math:洛必达法则" })
  })

  it("先修图切换「仅看已学」时写入 onlyVisited=1 参数并可正确隐藏未开始节点", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 })
    const d = makeDiagnosis()
    const { rerender } = render(
      <MemoryRouter>
        <KnowledgeMapView d={d} tags={[]} />
      </MemoryRouter>,
    )

    expect(screen.getByRole("button", { name: "多元线性近似" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("switch", { name: "仅看已学" }))
    expect(d.change).toHaveBeenCalledWith({ onlyVisited: "1" })

    const filtered = makeDiagnosis(new URLSearchParams("tab=map&onlyVisited=1"))
    rerender(
      <MemoryRouter>
        <KnowledgeMapView d={filtered} tags={[]} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole("button", { name: "多元线性近似" })).not.toBeInTheDocument()
  })

  it("工具条支持「先修图 ↔ 关系图谱」切换；星图隐藏阶段轴、将开关位切换为「显示相邻未学」并联动右侧详情栏", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 })
    const dStages = makeDiagnosis()
    const { rerender } = render(
      <MemoryRouter>
        <KnowledgeMapView d={dStages} tags={[]} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole("tab", { name: "关系图谱" }))
    expect(dStages.change).toHaveBeenCalledWith(expect.objectContaining({ view: "star" }))

    const dStar = makeDiagnosis(new URLSearchParams("tab=map&view=star"))
    rerender(
      <MemoryRouter>
        <KnowledgeMapView d={dStar} tags={[]} />
      </MemoryRouter>,
    )

    expect(screen.queryByRole("navigation", { name: "先修阶段" })).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "知识点关系图谱" })).toBeInTheDocument()
    expect(screen.queryByRole("switch", { name: "仅看已学" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: "显示相邻未学" }))
    expect(dStar.change).toHaveBeenCalledWith({ frontier: "1" })

    const crossNode = screen.getByRole("button", { name: "集合运算" })
    // 拖拽节点不应误触发选中/抽屉
    fireEvent.pointerDown(crossNode, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    const svg = crossNode.closest("svg")!
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 160, clientY: 140 })
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 160, clientY: 140 })
    expect(dStar.change).not.toHaveBeenCalledWith({ node: "discrete_math:集合运算" })

    // 轻点不拖拽时才选中节点并联动右侧详情栏
    fireEvent.pointerDown(crossNode, { button: 0, pointerId: 2, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(svg, { pointerId: 2, clientX: 100, clientY: 100 })
    expect(dStar.change).toHaveBeenCalledWith({ node: "discrete_math:集合运算" })
    expect(screen.getByRole("complementary", { name: "知识点详情" })).toHaveTextContent("集合运算")

    // 从关系图谱带跨学科节点切回先修图时，自动切到该节点所属学科
    fireEvent.click(screen.getByRole("tab", { name: "先修图" }))
    expect(dStar.change).toHaveBeenCalledWith(expect.objectContaining({ view: undefined, domain: "discrete_math" }))
  })

  it("关系图谱在 0 已学节点时展示诚实冷启动引导空态", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 })
    const dEmpty = makeDiagnosis(new URLSearchParams("tab=map&view=star"), {
      footprint: { nodes: [], edges: [] },
    })
    render(
      <MemoryRouter>
        <KnowledgeMapView d={dEmpty} tags={[]} />
      </MemoryRouter>,
    )

    expect(screen.getByText("还没有点亮任何知识节点")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "去刷题" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "切到先修图" }))
    expect(dEmpty.change).toHaveBeenCalledWith(expect.objectContaining({ view: undefined }))
  })

  it("阶段窗口按画布宽度计算可见列数并居中激活阶段", () => {
    expect(computeVisibleStageCount(960, false)).toBe(5)
    expect(computeVisibleStageCount(680, false)).toBe(4)
    expect(computeVisibleStageCount(390, true)).toBe(3)
    expect(buildStageWindow(6, 2, 4)).toEqual({ start: 0, end: 3, visibleCount: 4 })
    expect(buildStageWindow(6, 5, 4)).toEqual({ start: 2, end: 5, visibleCount: 4 })
  })
})
