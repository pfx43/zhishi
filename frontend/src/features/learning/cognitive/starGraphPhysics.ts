import {
  classify,
  domainName,
  domainOfId,
  nodeName,
  type FootprintEdge,
  type FootprintGraph,
  type FootprintNode,
  type Graph,
  type Status,
} from "./types"

export interface StarSimNode {
  id: string
  point: FootprintNode
  name: string
  domain: string
  domainLabel: string
  status: Status
  visited: boolean
  degree: number
  radius: number
  x: number
  y: number
  vx: number
  vy: number
  fx: number | null
  fy: number | null
  anchorX: number
  anchorY: number
}

export interface StarViewTransform {
  x: number
  y: number
  k: number
}

export interface DomainClusterAnchor {
  domain: string
  label: string
  x: number
  y: number
  count: number
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

function hashString(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) / 4294967295
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function computeDomainAnchors(
  nodes: readonly FootprintNode[],
  width: number,
  height: number,
): Map<string, DomainClusterAnchor> {
  const counts = new Map<string, { label: string; count: number }>()
  for (const node of nodes) {
    const dom = node.domain || domainOfId(node.id, "default")
    const prev = counts.get(dom)
    counts.set(dom, {
      label: domainName(dom, node.domain_label),
      count: (prev?.count ?? 0) + 1,
    })
  }
  const domains = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
  const cx = width / 2
  const cy = height / 2
  const result = new Map<string, DomainClusterAnchor>()

  if (domains.length <= 1) {
    for (const [domain, info] of domains) {
      result.set(domain, { domain, label: info.label, x: cx, y: cy, count: info.count })
    }
    return result
  }

  if (domains.length === 2) {
    const isLandscape = width >= 520
    const rx = isLandscape ? Math.max(185, Math.min(300, width * 0.3)) : Math.max(84, width * 0.22)
    const ry = isLandscape ? Math.max(32, Math.min(72, height * 0.08)) : Math.max(120, height * 0.24)
    const [first, second] = domains
    result.set(first[0], {
      domain: first[0],
      label: first[1].label,
      x: isLandscape ? cx - rx * 0.88 : cx - rx * 0.28,
      y: isLandscape ? cy - ry * 0.28 : cy - ry * 0.85,
      count: first[1].count,
    })
    result.set(second[0], {
      domain: second[0],
      label: second[1].label,
      x: isLandscape ? cx + rx * 0.92 : cx + rx * 0.28,
      y: isLandscape ? cy + ry * 0.28 : cy + ry * 0.85,
      count: second[1].count,
    })
    return result
  }

  const rx = Math.max(175, Math.min(320, width * 0.32))
  const ry = Math.max(120, Math.min(220, height * 0.27))
  domains.forEach(([domain, info], index) => {
    const angle = -Math.PI * 0.82 + (index / domains.length) * Math.PI * 2
    result.set(domain, {
      domain,
      label: info.label,
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
      count: info.count,
    })
  })
  return result
}

export function buildStarGraphNodes(
  nodes: readonly FootprintNode[],
  edges: readonly FootprintEdge[],
  options: { width: number; height: number; clusterByDomain: boolean; spacing?: number },
): StarSimNode[] {
  const width = Math.max(options.width, 320)
  const height = Math.max(options.height, 280)
  const cx = width / 2
  const cy = height / 2
  const sp = clamp(options.spacing ?? 1, 0.72, 1.5)

  const degreeById = new Map<string, number>()
  const nodeIds = new Set(nodes.map((n) => n.id))
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target) || edge.source === edge.target) continue
    degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1)
    degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1)
  }

  const domainAnchors = computeDomainAnchors(nodes, width, height)
  const sorted = [...nodes].sort((a, b) => {
    const degDiff = (degreeById.get(b.id) ?? 0) - (degreeById.get(a.id) ?? 0)
    return degDiff !== 0 ? degDiff : a.id.localeCompare(b.id)
  })
  const domainCounters = new Map<string, number>()

  return sorted.map((point, index) => {
    const degree = degreeById.get(point.id) ?? 0
    const status = classify(point)
    const visited = status !== "unseen"
    // Obsidian 精巧微星点尺寸：普通点 6~7px，高连接度枢纽克制在 8.5~9px 以内，绝不笨重
    const radius = visited
      ? round1(4.6 + Math.min(4.4, Math.sqrt(degree) * 1.65))
      : 3.6
    const domain = point.domain || domainOfId(point.id, "default")
    const anchor = domainAnchors.get(domain) ?? { domain, label: domainName(domain, point.domain_label), x: cx, y: cy, count: 1 }
    const localIdx = domainCounters.get(domain) ?? 0
    domainCounters.set(domain, localIdx + 1)

    const useCluster = options.clusterByDomain && domainAnchors.size > 1
    const baseX = useCluster ? anchor.x : cx
    const baseY = useCluster ? anchor.y : cy
    const spreadIdx = useCluster ? localIdx : index
    const ringRadius = spreadIdx === 0 ? 0 : (54 + Math.sqrt(spreadIdx) * (useCluster ? 52 : 62)) * sp
    const angle = spreadIdx * GOLDEN_ANGLE + hashString(point.id) * 0.45

    return {
      id: point.id,
      point,
      name: nodeName(point.name),
      domain,
      domainLabel: anchor.label,
      status,
      visited,
      degree,
      radius,
      x: baseX + Math.cos(angle) * ringRadius,
      y: baseY + Math.sin(angle) * ringRadius,
      vx: 0,
      vy: 0,
      fx: null,
      fy: null,
      anchorX: baseX,
      anchorY: baseY,
    }
  })
}

export function stepStarSimulation(
  simNodes: StarSimNode[],
  edges: readonly FootprintEdge[],
  options: {
    width: number
    height: number
    clusterByDomain: boolean
    alpha: number
    velocityDecay?: number
    spacing?: number
  },
): void {
  const n = simNodes.length
  if (n === 0) return

  const cx = Math.max(options.width, 320) / 2
  const cy = Math.max(options.height, 280) / 2
  const alpha = options.alpha
  const decay = options.velocityDecay ?? 0.66
  const sp = clamp(options.spacing ?? 1, 0.72, 1.5)
  const byId = new Map<string, StarSimNode>(simNodes.map((node) => [node.id, node]))

  const domainCount = new Set(simNodes.map((node) => node.domain)).size
  const clusterActive = options.clusterByDomain && domainCount > 1

  // 1) Pairwise Coulomb repulsion (spacious Obsidian constellation breathing room)
  const baseCharge = n <= 14 ? 5400 : n <= 36 ? 6400 : 7200
  const charge = baseCharge * sp * sp
  for (let i = 0; i < n; i += 1) {
    const a = simNodes[i]
    for (let j = i + 1; j < n; j += 1) {
      const b = simNodes[j]
      let dx = b.x - a.x
      let dy = b.y - a.y
      let distSq = dx * dx + dy * dy
      if (distSq < 1) {
        const jitter = (i + j + 1) * 0.37
        dx = Math.cos(jitter)
        dy = Math.sin(jitter)
        distSq = 1
      }
      if (distSq > 760 * 760) continue
      const dist = Math.sqrt(distSq)
      const force = (charge * alpha) / (distSq + 260)
      const fx = (dx / dist) * force
      const fy = (dy / dist) * force
      a.vx -= fx
      a.vy -= fy
      b.vx += fx
      b.vy += fy
    }
  }

  // 2) Spring attraction along edges (inner tightly bound, cross-domain softly bridged)
  for (const edge of edges) {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (!source || !target || source === target) continue
    let dx = target.x - source.x
    let dy = target.y - source.y
    let dist = Math.hypot(dx, dy)
    if (dist < 0.01) {
      dx = 1
      dy = 0
      dist = 1
    }
    const idealDist =
      (edge.kind === "cross" ? 225 : 132) * sp + (source.radius + target.radius) * 1.15
    const strength = edge.kind === "cross" ? 0.02 : 0.068
    const delta = ((dist - idealDist) / dist) * strength * alpha
    const sx = dx * delta
    const sy = dy * delta
    source.vx += sx
    source.vy += sy
    target.vx -= sx
    target.vy -= sy
  }

  // 3) Gentle center / domain-cluster gravity
  const pullStrength = (clusterActive ? 0.028 : 0.022) * alpha
  for (const node of simNodes) {
    const tx = clusterActive ? node.anchorX : cx
    const ty = clusterActive ? node.anchorY : cy
    node.vx += (tx - node.x) * pullStrength
    node.vy += (ty - node.y) * pullStrength
  }

  // 4) Integrate velocity with damping & pin constraints
  const maxStep = 28
  for (const node of simNodes) {
    if (node.fx != null && node.fy != null) {
      node.x = node.fx
      node.y = node.fy
      node.vx = 0
      node.vy = 0
      continue
    }
    node.vx = clamp(node.vx * decay, -maxStep, maxStep)
    node.vy = clamp(node.vy * decay, -maxStep, maxStep)
    node.x += node.vx
    node.y += node.vy
  }

  // 5) Hard collision separation so labels & solid orbs stay crisp and never collide
  const minPadding = Math.round(56 * sp)
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = simNodes[i]
      for (let j = i + 1; j < n; j += 1) {
        const b = simNodes[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let dist = Math.hypot(dx, dy)
        const minDist = a.radius + b.radius + minPadding
        if (dist >= minDist) continue
        if (dist < 0.01) {
          dx = 1
          dy = 0
          dist = 1
        }
        const overlap = (minDist - dist) * 0.52
        const ox = (dx / dist) * overlap
        const oy = (dy / dist) * overlap
        const aPinned = a.fx != null && a.fy != null
        const bPinned = b.fx != null && b.fy != null
        if (!aPinned && !bPinned) {
          a.x -= ox
          a.y -= oy
          b.x += ox
          b.y += oy
        } else if (!aPinned) {
          a.x -= ox * 2
          a.y -= oy * 2
        } else if (!bPinned) {
          b.x += ox * 2
          b.y += oy * 2
        }
      }
    }
  }
}

export function convergeStarSimulation(
  simNodes: StarSimNode[],
  edges: readonly FootprintEdge[],
  options: { width: number; height: number; clusterByDomain: boolean; ticks?: number; spacing?: number },
): void {
  const ticks = options.ticks ?? 120
  let alpha = 0.9
  for (let i = 0; i < ticks; i += 1) {
    stepStarSimulation(simNodes, edges, { ...options, alpha })
    alpha = Math.max(0.02, alpha * 0.965)
  }
}

export function computeFitTransform(
  simNodes: readonly StarSimNode[],
  width: number,
  height: number,
  padding = 60,
): StarViewTransform {
  if (simNodes.length === 0 || width <= 1 || height <= 1) {
    return { x: 0, y: 0, k: 1 }
  }
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const node of simNodes) {
    const labelExtraX = Math.max(node.radius + 44, 56)
    const labelExtraTop = node.radius + 34
    const labelExtraBottom = node.radius + 34
    minX = Math.min(minX, node.x - labelExtraX)
    maxX = Math.max(maxX, node.x + labelExtraX)
    minY = Math.min(minY, node.y - labelExtraTop)
    maxY = Math.max(maxY, node.y + labelExtraBottom)
  }
  const graphW = Math.max(120, maxX - minX)
  const graphH = Math.max(100, maxY - minY)
  const usableW = Math.max(120, width - padding * 2)
  const usableH = Math.max(100, height - padding * 2)
  const k = clamp(Math.min(usableW / graphW, usableH / graphH), 0.4, 1.35)
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  return {
    x: width / 2 - centerX * k,
    y: height / 2 - centerY * k,
    k,
  }
}

/**
 * 缩放语义标签避让：
 * - 始终显示模式：全部释放；
 * - 智能模式：优先保证焦点（选中/悬停）及 1 跳邻居必显，其余按连接度排序并做屏幕空间矩形碰撞剔除。
 */
export function computeVisibleLabelIds(
  simNodes: readonly StarSimNode[],
  edges: readonly FootprintEdge[],
  options: {
    zoom: number
    selectedId: string | null
    hoveredId: string | null
    showAllLabels: boolean
  },
): Set<string> {
  if (options.showAllLabels) {
    return new Set(simNodes.map((n) => n.id))
  }

  const focusId = options.hoveredId ?? options.selectedId
  const priorityNeighbors = new Set<string>()
  if (focusId) {
    for (const edge of edges) {
      if (edge.source === focusId) priorityNeighbors.add(edge.target)
      if (edge.target === focusId) priorityNeighbors.add(edge.source)
    }
  }

  const visible = new Set<string>()
  const occupied: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
  const zoom = Math.max(0.35, options.zoom)

  const boxFor = (node: StarSimNode) => {
    const sx = node.x * zoom
    const sy = (node.y + node.radius + 14) * zoom
    const halfW = Math.min(64, Math.max(26, node.name.length * 5.8))
    const halfH = 9.5
    return { x1: sx - halfW, y1: sy - halfH, x2: sx + halfW, y2: sy + halfH }
  }

  const collides = (box: { x1: number; y1: number; x2: number; y2: number }) =>
    occupied.some((o) => box.x1 < o.x2 && box.x2 > o.x1 && box.y1 < o.y2 && box.y2 > o.y1)

  const ranked = [...simNodes].sort((a, b) => {
    const rankOf = (node: StarSimNode) => {
      if (node.id === options.hoveredId) return 0
      if (node.id === options.selectedId) return 1
      if (priorityNeighbors.has(node.id)) return 2
      return 3
    }
    const rDiff = rankOf(a) - rankOf(b)
    if (rDiff !== 0) return rDiff
    if (a.visited !== b.visited) return a.visited ? -1 : 1
    return b.degree - a.degree || a.id.localeCompare(b.id)
  })

  // 低缩放时限制普通标签可见度门槛，放大后自然放开
  const minDegreeForZoom = zoom >= 1.0 ? 0 : zoom >= 0.72 ? 1 : 2

  for (const node of ranked) {
    const isFocusOrNeighbor =
      node.id === options.hoveredId ||
      node.id === options.selectedId ||
      priorityNeighbors.has(node.id)
    const box = boxFor(node)
    if (isFocusOrNeighbor) {
      visible.add(node.id)
      occupied.push(box)
      continue
    }
    if (node.degree < minDegreeForZoom && simNodes.length > 14) continue
    if (!collides(box)) {
      visible.add(node.id)
      occupied.push(box)
    }
  }
  return visible
}

export function starEdgePath(
  source: { x: number; y: number; r: number },
  target: { x: number; y: number; r: number },
  options?: { curved?: boolean; sourcePad?: number; targetPad?: number },
): string | null {
  const dx = target.x - source.x
  const dy = target.y - source.y
  const dist = Math.hypot(dx, dy)
  const sPad = source.r + (options?.sourcePad ?? 3)
  const tPad = target.r + (options?.targetPad ?? 4)
  if (dist <= sPad + tPad + 2) return null

  const ux = dx / dist
  const uy = dy / dist
  const x1 = source.x + ux * sPad
  const y1 = source.y + uy * sPad
  const x2 = target.x - ux * tPad
  const y2 = target.y - uy * tPad

  if (!options?.curved) {
    return `M ${round1(x1)} ${round1(y1)} L ${round1(x2)} ${round1(y2)}`
  }
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  const bend = Math.min(34, dist * 0.14)
  const cx = mx - uy * bend
  const cy = my + ux * bend
  return `M ${round1(x1)} ${round1(y1)} Q ${round1(cx)} ${round1(cy)} ${round1(x2)} ${round1(y2)}`
}

export function buildFallbackFootprintGraph(graph: Graph, includeFrontier: boolean): FootprintGraph {
  const visitedIds = new Set(
    graph.nodes.filter((n) => classify(n) !== "unseen").map((n) => n.id),
  )
  if (visitedIds.size === 0) return { nodes: [], edges: [] }

  const included = new Set(visitedIds)
  if (includeFrontier) {
    for (const edge of graph.edges) {
      if (visitedIds.has(edge.source)) included.add(edge.target)
      if (visitedIds.has(edge.target)) included.add(edge.source)
    }
  }

  const nodes: FootprintNode[] = graph.nodes
    .filter((n) => included.has(n.id))
    .map((n) => ({
      ...n,
      domain: graph.domain,
      domain_label: graph.domain_label,
    }))
  const edges: FootprintEdge[] = graph.edges
    .filter(
      (e) =>
        included.has(e.source) &&
        included.has(e.target) &&
        (visitedIds.has(e.source) || visitedIds.has(e.target)),
    )
    .map((e) => ({ ...e, kind: "inner" }))

  return { nodes, edges }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}
