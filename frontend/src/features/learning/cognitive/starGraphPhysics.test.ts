import { describe, expect, it } from "vitest"
import {
  buildFallbackFootprintGraph,
  buildStarGraphNodes,
  computeFitTransform,
  computeVisibleLabelIds,
  convergeStarSimulation,
  stepStarSimulation,
} from "./starGraphPhysics"
import type { FootprintEdge, FootprintNode, Graph } from "./types"

const SAMPLE_NODES: FootprintNode[] = [
  { id: "higher_math:极限概念", name: "极限概念", domain: "higher_math", domain_label: "高等数学", mastery: 0.86, visited: true, status: "mastered" },
  { id: "higher_math:导数概念", name: "导数概念", domain: "higher_math", domain_label: "高等数学", mastery: 0.82, visited: true, status: "mastered" },
  { id: "higher_math:洛必达法则", name: "洛必达法则", domain: "higher_math", domain_label: "高等数学", mastery: 0.38, visited: true, status: "risk" },
  { id: "higher_math:泰勒公式", name: "泰勒公式", domain: "higher_math", domain_label: "高等数学", mastery: 0.78, visited: true, status: "familiar" },
  { id: "higher_math:微分中值定理", name: "微分中值定理", domain: "higher_math", domain_label: "高等数学", mastery: 0.79, visited: true, status: "familiar" },
  { id: "higher_math:泰勒余项", name: "泰勒余项", domain: "higher_math", domain_label: "高等数学", mastery: null, visited: false, status: "unseen" },
  { id: "discrete_math:集合运算", name: "集合运算", domain: "discrete_math", domain_label: "离散数学", mastery: 0.85, visited: true, status: "mastered" },
]

const SAMPLE_EDGES: FootprintEdge[] = [
  { source: "higher_math:极限概念", target: "higher_math:导数概念", kind: "inner" },
  { source: "higher_math:极限概念", target: "higher_math:洛必达法则", kind: "inner" },
  { source: "higher_math:导数概念", target: "higher_math:洛必达法则", kind: "inner" },
  { source: "higher_math:洛必达法则", target: "higher_math:泰勒公式", kind: "inner" },
  { source: "higher_math:洛必达法则", target: "higher_math:微分中值定理", kind: "inner" },
  { source: "higher_math:泰勒公式", target: "higher_math:泰勒余项", kind: "inner" },
  { source: "higher_math:极限概念", target: "discrete_math:集合运算", kind: "cross" },
]

describe("starGraphPhysics · 关系图谱力导向物理与缩放语义标签", () => {
  it("按连接度缩放节点半径（枢纽节点更大、未学边界节点更克制），且生成稳定有限坐标", () => {
    const simNodes = buildStarGraphNodes(SAMPLE_NODES, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: true,
    })
    const hub = simNodes.find((n) => n.id === "higher_math:洛必达法则")!
    const leaf = simNodes.find((n) => n.id === "higher_math:微分中值定理")!
    const frontier = simNodes.find((n) => n.id === "higher_math:泰勒余项")!

    expect(hub.degree).toBe(4)
    expect(hub.radius).toBeGreaterThan(leaf.radius)
    expect(leaf.radius).toBeGreaterThan(frontier.radius)
    for (const node of simNodes) {
      expect(Number.isFinite(node.x)).toBe(true)
      expect(Number.isFinite(node.y)).toBe(true)
    }
  })

  it("收敛后节点不重叠，且拖拽固定节点（fx/fy）时保持钉住位置", () => {
    const simNodes = buildStarGraphNodes(SAMPLE_NODES, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: false,
    })
    convergeStarSimulation(simNodes, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: false,
      ticks: 140,
    })

    for (let i = 0; i < simNodes.length; i++) {
      for (let j = i + 1; j < simNodes.length; j++) {
        const a = simNodes[i]
        const b = simNodes[j]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        expect(dist).toBeGreaterThanOrEqual(a.radius + b.radius + 8)
      }
    }

    const dragged = simNodes[0]
    dragged.fx = 220
    dragged.fy = 180
    stepStarSimulation(simNodes, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: false,
      alpha: 0.4,
    })
    expect(dragged.x).toBe(220)
    expect(dragged.y).toBe(180)
  })

  it("computeFitTransform 将全部节点居中纳入视口且限制合法缩放区间", () => {
    const simNodes = buildStarGraphNodes(SAMPLE_NODES, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: true,
    })
    convergeStarSimulation(simNodes, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: true,
      ticks: 100,
    })
    const fit = computeFitTransform(simNodes, 800, 520)
    expect(fit.k).toBeGreaterThanOrEqual(0.4)
    expect(fit.k).toBeLessThanOrEqual(1.35)
    for (const n of simNodes) {
      const sx = n.x * fit.k + fit.x
      const sy = n.y * fit.k + fit.y
      expect(sx).toBeGreaterThan(0)
      expect(sx).toBeLessThan(800)
      expect(sy).toBeGreaterThan(0)
      expect(sy).toBeLessThan(520)
    }
  })

  it("缩放语义标签：焦点及 1 跳邻居必显；低缩放时避让重叠，高缩放或全显模式释放更多标签", () => {
    const simNodes = buildStarGraphNodes(SAMPLE_NODES, SAMPLE_EDGES, {
      width: 900,
      height: 600,
      clusterByDomain: false,
    })
    // 故意把两个非焦点节点靠得很近，验证低缩放避让
    simNodes[4].x = simNodes[5].x + 8
    simNodes[4].y = simNodes[5].y + 4

    const lowZoom = computeVisibleLabelIds(simNodes, SAMPLE_EDGES, {
      zoom: 0.55,
      selectedId: "higher_math:洛必达法则",
      hoveredId: null,
      showAllLabels: false,
    })
    expect(lowZoom.has("higher_math:洛必达法则")).toBe(true)
    expect(lowZoom.has("higher_math:极限概念")).toBe(true)

    const allOn = computeVisibleLabelIds(simNodes, SAMPLE_EDGES, {
      zoom: 0.55,
      selectedId: null,
      hoveredId: null,
      showAllLabels: true,
    })
    expect(allOn.size).toBe(simNodes.length)
  })

  it("buildFallbackFootprintGraph 在旧后端无 footprint-graph 接口时可从单科图谱优雅回退并支持 1 跳相邻未学", () => {
    const graph: Graph = {
      domain: "higher_math",
      domain_label: "高等数学",
      nodes: [
        { id: "higher_math:极限概念", name: "极限概念", mastery: 0.85, visited: true, status: "mastered" },
        { id: "higher_math:洛必达法则", name: "洛必达法则", mastery: 0.38, visited: true, status: "risk" },
        { id: "higher_math:泰勒公式", name: "泰勒公式", mastery: null, visited: false, status: "unseen" },
        { id: "higher_math:曲率", name: "曲率", mastery: null, visited: false, status: "unseen" },
      ],
      edges: [
        { source: "higher_math:极限概念", target: "higher_math:洛必达法则" },
        { source: "higher_math:洛必达法则", target: "higher_math:泰勒公式" },
        { source: "higher_math:泰勒公式", target: "higher_math:曲率" },
      ],
      next_nodes: [],
    }

    const visitedOnly = buildFallbackFootprintGraph(graph, false)
    expect(visitedOnly.nodes.map((n) => n.id)).toEqual(["higher_math:极限概念", "higher_math:洛必达法则"])
    expect(visitedOnly.edges).toHaveLength(1)

    const withFrontier = buildFallbackFootprintGraph(graph, true)
    expect(withFrontier.nodes.map((n) => n.id)).toEqual([
      "higher_math:极限概念",
      "higher_math:洛必达法则",
      "higher_math:泰勒公式",
    ])
    expect(withFrontier.nodes.find((n) => n.id === "higher_math:曲率")).toBeUndefined()
    expect(withFrontier.edges).toHaveLength(2)
  })
})
