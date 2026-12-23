import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { Minus, Plus, RefreshCw, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react"
import { Link } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { SLEEK_ARROW_PATH, StatusDot } from "./KnowledgePaths"
import {
  buildStarGraphNodes,
  clamp,
  computeFitTransform,
  computeVisibleLabelIds,
  convergeStarSimulation,
  starEdgePath,
  stepStarSimulation,
  type StarSimNode,
  type StarViewTransform,
} from "./starGraphPhysics"
import { labels, percent, type FootprintEdge, type FootprintNode, type Status } from "./types"

const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.4

type SpacingPreset = "compact" | "normal" | "spacious"
const SPACING_VALUE: Record<SpacingPreset, number> = {
  compact: 0.82,
  normal: 1,
  spacious: 1.28,
}
const SPACING_LABELS: Array<{ id: SpacingPreset; label: string }> = [
  { id: "compact", label: "紧凑" },
  { id: "normal", label: "标准" },
  { id: "spacious", label: "舒展" },
]

function zoomAtAnchor(cur: StarViewTransform, px: number, py: number, factor: number): StarViewTransform {
  const nextK = clamp(cur.k * factor, MIN_ZOOM, MAX_ZOOM)
  const gx = (px - cur.x) / cur.k
  const gy = (py - cur.y) / cur.k
  return { x: px - gx * nextK, y: py - gy * nextK, k: nextK }
}

type DragState =
  | {
      type: "pan"
      pointerId: number
      startX: number
      startY: number
      originX: number
      originY: number
    }
  | {
      type: "node"
      pointerId: number
      nodeId: string
      startX: number
      startY: number
      grabDx: number
      grabDy: number
      moved: boolean
    }

type StarEdgeKind = "in" | "weak" | "out" | "cross_active" | "cross" | "plain" | "dim"

const EDGE_ORDER: Record<StarEdgeKind, number> = {
  dim: 0,
  plain: 1,
  cross: 2,
  out: 3,
  cross_active: 4,
  in: 5,
  weak: 6,
}

function statusFillClass(status: Status): string {
  switch (status) {
    case "mastered":
      return "fill-sea"
    case "risk":
      return "fill-ember"
    case "familiar":
      return "fill-warning"
    case "verify":
      return "fill-info"
    case "unseen":
      return "fill-surface-subtle"
  }
}

function statusHaloFillClass(status: Status): string {
  switch (status) {
    case "mastered":
      return "fill-sea/15"
    case "risk":
      return "fill-ember/15"
    case "familiar":
      return "fill-warning/15"
    case "verify":
      return "fill-info/15"
    case "unseen":
      return "fill-sea/10"
  }
}

function statusRingStrokeClass(status: Status): string {
  switch (status) {
    case "mastered":
      return "stroke-sea"
    case "risk":
      return "stroke-ember"
    case "familiar":
      return "stroke-warning"
    case "verify":
      return "stroke-info"
    case "unseen":
      return "stroke-sea"
  }
}

function statusTextAccentClass(status: Status): string {
  switch (status) {
    case "mastered":
      return "fill-sea"
    case "risk":
      return "fill-ember"
    case "familiar":
      return "fill-warning"
    case "verify":
      return "fill-info"
    case "unseen":
      return "fill-ink-disabled"
  }
}

/** 估算中英文混排视觉宽度（px），用于焦点标签胶囊宽度自适应。 */
function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1 : 0.56
  }
  return units * fontSize
}

export interface RelationStarCanvasProps {
  nodes: FootprintNode[]
  edges: FootprintEdge[]
  loading?: boolean
  hasFilter?: boolean
  selectedId?: string
  heroId?: string
  compact: boolean
  isCrossDomainScope: boolean
  showFrontier: boolean
  includeCross: boolean
  onIncludeCrossChange: (next: boolean) => void
  onToggleFrontier: (next: boolean) => void
  onSelect: (id: string) => void
  onSwitchToStages: () => void
  onClearFilter: () => void
}

/**
 * Obsidian Minimal Light × 雾感学术关系图谱（星图画布）：
 * - 纯实心哑光微星点（按度数平滑分级 + Bostock 分离描边），彻底告别大空心圆与内置图标；
 * - 两级聚光层级：静置选中时全图保持 80% 通透可读，悬停/拖拽时启用 1-hop 深度聚光；
 * - 左右横向多学科轻底晕聚类 + 弹性力导向拖拽 + 节点间距调节与一键重新排布。
 */
export function RelationStarCanvas({
  nodes,
  edges,
  loading = false,
  hasFilter = false,
  selectedId,
  heroId: _heroId,
  compact,
  isCrossDomainScope,
  showFrontier,
  includeCross,
  onIncludeCrossChange,
  onToggleFrontier,
  onSelect,
  onSwitchToStages,
  onClearFilter,
}: RelationStarCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const simNodesRef = useRef<StarSimNode[]>([])
  const dragRef = useRef<DragState | null>(null)
  const alphaRef = useRef(0)
  const rafRef = useRef(0)
  const userAdjustedRef = useRef(false)
  const reducedMotionRef = useRef(false)
  const markerPrefix = useId().replace(/:/g, "")

  const [size, setSize] = useState({ width: 760, height: 480 })
  const [view, setView] = useState<StarViewTransform>({ x: 0, y: 0, k: 1 })
  const [renderNodes, setRenderNodes] = useState<StarSimNode[]>([])
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [panning, setPanning] = useState(false)
  const [clusterByDomain, setClusterByDomain] = useState(true)
  const [showAllLabels, setShowAllLabels] = useState(false)
  const [spacingPreset, setSpacingPreset] = useState<SpacingPreset>("normal")
  const [relayoutSeq, setRelayoutSeq] = useState(0)

  const spacing = SPACING_VALUE[spacingPreset]
  const edgesRef = useRef(edges)
  edgesRef.current = edges
  const sizeRef = useRef(size)
  sizeRef.current = size
  const clusterRef = useRef(clusterByDomain)
  clusterRef.current = clusterByDomain
  const spacingRef = useRef(spacing)
  spacingRef.current = spacing

  const nodeSignature = useMemo(
    () =>
      nodes
        .map((n) => `${n.id}:${n.status ?? ""}:${n.visited ? 1 : 0}`)
        .sort()
        .join("|") +
      "#" +
      edges
        .map((e) => `${e.source}->${e.target}:${e.kind}`)
        .sort()
        .join("|"),
    [nodes, edges],
  )

  useEffect(() => {
    const el = hostRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const update = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 1 && h > 1) setSize({ width: w, height: h })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => {
      reducedMotionRef.current = media.matches
    }
    update()
    media.addEventListener?.("change", update)
    return () => media.removeEventListener?.("change", update)
  }, [])

  const startLoop = useCallback(() => {
    if (reducedMotionRef.current || rafRef.current) return
    const tick = () => {
      const currentNodes = simNodesRef.current
      if (currentNodes.length === 0 || alphaRef.current < 0.01) {
        rafRef.current = 0
        return
      }
      stepStarSimulation(currentNodes, edgesRef.current, {
        width: sizeRef.current.width,
        height: sizeRef.current.height,
        clusterByDomain: clusterRef.current,
        alpha: alphaRef.current,
        velocityDecay: dragRef.current?.type === "node" ? 0.66 : 0.72,
        spacing: spacingRef.current,
      })
      if (dragRef.current?.type !== "node") {
        alphaRef.current *= 0.955
      }
      setRenderNodes(currentNodes.map((n) => ({ ...n })))
      rafRef.current = window.requestAnimationFrame(tick)
    }
    rafRef.current = window.requestAnimationFrame(tick)
  }, [])

  // 节点/边/聚类/间距/重排变更时：重建确定性初始态并先预收敛，再柔和落位
  useEffect(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    if (nodes.length === 0) {
      simNodesRef.current = []
      setRenderNodes([])
      return
    }

    const w = Math.max(sizeRef.current.width, 320)
    const h = Math.max(sizeRef.current.height, 280)
    const prevById = relayoutSeq === 0 ? new Map(simNodesRef.current.map((n) => [n.id, n])) : new Map<string, StarSimNode>()
    const nextNodes = buildStarGraphNodes(nodes, edges, {
      width: w,
      height: h,
      clusterByDomain,
      spacing,
    })

    let inheritedCount = 0
    for (const node of nextNodes) {
      const prev = prevById.get(node.id)
      if (prev) {
        node.x = prev.x
        node.y = prev.y
        inheritedCount += 1
      }
    }

    const preTicks = reducedMotionRef.current ? 150 : inheritedCount > 0 ? 52 : 115
    convergeStarSimulation(nextNodes, edges, {
      width: w,
      height: h,
      clusterByDomain,
      ticks: preTicks,
      spacing,
    })
    simNodesRef.current = nextNodes
    setRenderNodes(nextNodes.map((n) => ({ ...n })))

    if (!userAdjustedRef.current || inheritedCount === 0 || relayoutSeq > 0) {
      userAdjustedRef.current = false
      const fit = computeFitTransform(nextNodes, w, h, compact ? 54 : 58)
      setView({ ...fit, y: fit.y + (compact ? 30 : 6) })
    }

    if (!reducedMotionRef.current) {
      alphaRef.current = 0.22
      startLoop()
    }

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [nodeSignature, clusterByDomain, spacing, relayoutSeq, compact, startLoop])

  // 视口真实尺寸就绪或全屏/侧栏尺寸变化时，若用户尚未手动缩放/拖拽则自动居中适配
  useEffect(() => {
    if (userAdjustedRef.current || simNodesRef.current.length === 0) return
    const fit = computeFitTransform(simNodesRef.current, size.width, size.height, compact ? 54 : 58)
    setView({ ...fit, y: fit.y + (compact ? 30 : 6) })
  }, [size.width, size.height, compact])

  // 非 passive 滚轮缩放（锚定鼠标光标；依赖 hasSvgCanvas，避免从加载/空态恢复后监听失效）
  const hasSvgCanvas = nodes.length > 0
  const handleWheel = useCallback((event: WheelEvent) => {
    event.preventDefault()
    userAdjustedRef.current = true
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top
    setView((cur) => zoomAtAnchor(cur, px, py, Math.exp(-event.deltaY * 0.0011)))
  }, [])

  useEffect(() => {
    if (!hasSvgCanvas) return
    const svg = svgRef.current
    if (!svg) return
    svg.addEventListener("wheel", handleWheel, { passive: false })
    return () => svg.removeEventListener("wheel", handleWheel)
  }, [handleWheel, hasSvgCanvas])

  const zoomBy = useCallback(
    (factor: number) => {
      userAdjustedRef.current = true
      const cx = Math.max(size.width, 1) / 2
      const cy = Math.max(size.height, 1) / 2
      setView((cur) => zoomAtAnchor(cur, cx, cy, factor))
    },
    [size.height, size.width],
  )

  const resetView = useCallback(() => {
    userAdjustedRef.current = false
    const fit = computeFitTransform(simNodesRef.current, size.width, size.height, compact ? 54 : 58)
    setView({ ...fit, y: fit.y + (compact ? 30 : 6) })
  }, [compact, size.height, size.width])

  const toGraphPoint = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return null
    return {
      x: (clientX - rect.left - view.x) / view.k,
      y: (clientY - rect.top - view.y) / view.k,
    }
  }

  const handleBackgroundPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      type: "pan",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
    }
    setPanning(true)
  }

  const handleNodePointerDown = (event: ReactPointerEvent<SVGGElement>, nodeId: string) => {
    if (event.button !== 0) return
    event.stopPropagation()
    svgRef.current?.setPointerCapture?.(event.pointerId)
    const pt = toGraphPoint(event.clientX, event.clientY)
    const node = simNodesRef.current.find((n) => n.id === nodeId)
    if (!node) return
    node.fx = node.x
    node.fy = node.y
    dragRef.current = {
      type: "node",
      pointerId: event.pointerId,
      nodeId,
      startX: event.clientX,
      startY: event.clientY,
      grabDx: pt ? pt.x - node.x : 0,
      grabDy: pt ? pt.y - node.y : 0,
      moved: false,
    }
    setDraggedId(nodeId)
  }

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.type === "pan") {
      if (Math.abs(event.clientX - drag.startX) > 3 || Math.abs(event.clientY - drag.startY) > 3) {
        userAdjustedRef.current = true
      }
      setView((cur) => ({
        ...cur,
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      }))
      return
    }
    const pt = toGraphPoint(event.clientX, event.clientY)
    const node = simNodesRef.current.find((n) => n.id === drag.nodeId)
    if (!pt || !node) return
    if (!drag.moved && Math.abs(event.clientX - drag.startX) <= 3 && Math.abs(event.clientY - drag.startY) <= 3) {
      return
    }
    if (!drag.moved) {
      drag.moved = true
      alphaRef.current = Math.max(alphaRef.current, 0.34)
      startLoop()
    }
    node.fx = pt.x - drag.grabDx
    node.fy = pt.y - drag.grabDy
    node.x = node.fx
    node.y = node.fy
    if (reducedMotionRef.current) {
      setRenderNodes(simNodesRef.current.map((n) => ({ ...n })))
    }
  }

  const finishPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag.type === "node") {
      const node = simNodesRef.current.find((n) => n.id === drag.nodeId)
      if (node) {
        node.fx = null
        node.fy = null
      }
      setDraggedId(null)
      if (!drag.moved) {
        onSelect(drag.nodeId)
      } else if (!reducedMotionRef.current) {
        alphaRef.current = Math.max(alphaRef.current, 0.24)
        startLoop()
      }
    } else {
      setPanning(false)
    }
    dragRef.current = null
  }

  const handleNodeKeyDown = (event: ReactKeyboardEvent<SVGGElement>, nodeId: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      onSelect(nodeId)
    }
  }

  const nodeById = useMemo(() => new Map(renderNodes.map((n) => [n.id, n])), [renderNodes])
  // 两级聚光：activeSpotId（悬停/拖拽）启用强聚光；静置 selectedId 仅突出 1-hop，全图仍保持清晰通透
  const activeSpotId = draggedId ?? hoveredId ?? null
  const focusId = activeSpotId ?? selectedId ?? null

  const relatedIds = useMemo(() => {
    const set = new Set<string>()
    if (!focusId) return set
    for (const edge of edges) {
      if (edge.source === focusId) set.add(edge.target)
      if (edge.target === focusId) set.add(edge.source)
    }
    return set
  }, [edges, focusId])

  const visibleLabelIds = useMemo(
    () =>
      computeVisibleLabelIds(renderNodes, edges, {
        zoom: view.k,
        selectedId: selectedId ?? null,
        hoveredId,
        showAllLabels,
      }),
    [renderNodes, edges, view.k, selectedId, hoveredId, showAllLabels],
  )

  // 计算各学科柔和聚类椭圆底晕与胶囊标题位置（多学科轻聚类开启时渲染）
  const domainClusters = useMemo(() => {
    if (!clusterByDomain) return []
    const groups = new Map<
      string,
      { label: string; minX: number; maxX: number; minY: number; maxY: number; count: number }
    >()
    for (const n of renderNodes) {
      const prev = groups.get(n.domain)
      if (!prev) {
        groups.set(n.domain, {
          label: n.domainLabel,
          minX: n.x - n.radius,
          maxX: n.x + n.radius,
          minY: n.y - n.radius,
          maxY: n.y + n.radius,
          count: 1,
        })
      } else {
        prev.minX = Math.min(prev.minX, n.x - n.radius)
        prev.maxX = Math.max(prev.maxX, n.x + n.radius)
        prev.minY = Math.min(prev.minY, n.y - n.radius)
        prev.maxY = Math.max(prev.maxY, n.y + n.radius)
        prev.count += 1
      }
    }
    if (groups.size <= 1) return []
    return [...groups.entries()].map(([domain, g], index) => {
      const cx = (g.minX + g.maxX) / 2
      const cy = (g.minY + g.maxY) / 2
      const rx = Math.max(76, (g.maxX - g.minX) / 2 + 54)
      const ry = Math.max(66, (g.maxY - g.minY) / 2 + 44)
      return {
        domain,
        index,
        label: `${g.label} · ${g.count}`,
        cx,
        cy,
        rx,
        ry,
        pillY: cy - ry - 4,
      }
    })
  }, [clusterByDomain, renderNodes])

  const orderedEdges = useMemo(() => {
    return edges
      .map((edge) => {
        const source = nodeById.get(edge.source)
        const target = nodeById.get(edge.target)
        if (!source || !target) return null
        let kind: StarEdgeKind = edge.kind === "cross" ? "cross" : "plain"
        if (focusId) {
          if (edge.target === focusId) {
            kind = edge.kind === "cross" ? "cross_active" : source.status === "mastered" ? "in" : "weak"
          } else if (edge.source === focusId) {
            kind = edge.kind === "cross" ? "cross_active" : "out"
          } else if (activeSpotId) {
            kind = "dim"
          } else {
            // 静置选中态：非邻边保持安静清晰（不彻底消失）
            kind = edge.kind === "cross" ? "cross" : "plain"
          }
        }
        return { edge, source, target, kind }
      })
      .filter((item): item is NonNullable<typeof item> => item != null)
      .sort((a, b) => EDGE_ORDER[a.kind] - EDGE_ORDER[b.kind])
  }, [edges, focusId, activeSpotId, nodeById])

  // 让焦点/悬停节点排在最后绘制，保证胶囊标签与光环永不被其他节点遮挡
  const orderedNodes = useMemo(() => {
    return [...renderNodes].sort((a, b) => {
      const rank = (n: StarSimNode) => {
        if (n.id === draggedId || n.id === hoveredId) return 3
        if (n.id === selectedId) return 2
        if (relatedIds.has(n.id)) return 1
        return 0
      }
      return rank(a) - rank(b)
    })
  }, [renderNodes, draggedId, hoveredId, selectedId, relatedIds])

  const visitedCount = useMemo(() => nodes.filter((n) => n.visited !== false && n.status !== "unseen").length, [nodes])
  const hasCrossEdges = useMemo(() => edges.some((e) => e.kind === "cross"), [edges])
  const isSparseUnconnected = nodes.length > 0 && visitedCount <= 2 && edges.length === 0 && !showFrontier && !hasFilter

  const arrowInId = `${markerPrefix}-star-in`
  const arrowWeakId = `${markerPrefix}-star-weak`
  const arrowOutId = `${markerPrefix}-star-out`
  const markerScale = clamp(1 / Math.max(view.k, 0.55), 0.72, 1.32)

  if (loading && nodes.length === 0) {
    return (
      <div
        ref={hostRef}
        role="region"
        aria-label="知识点关系图谱"
        className="flex min-h-0 flex-1 items-center justify-center bg-surface-subtle text-[13.5px] text-ink-soft"
      >
        <div className="flex items-center gap-2">
          <Spinner />
          正在构建关系图谱…
        </div>
      </div>
    )
  }

  if (nodes.length === 0) {
    return (
      <div
        ref={hostRef}
        role="region"
        aria-label="知识点关系图谱"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-surface-subtle px-6 py-12 text-center"
      >
        <div className="grid size-11 place-items-center rounded-full border border-line bg-surface text-sea">
          <Sparkles className="size-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p className="text-[14.5px] font-medium text-ink">
            {hasFilter ? "当前筛选条件下没有匹配的已学节点" : "还没有点亮任何知识节点"}
          </p>
          <p className="max-w-[340px] text-[13px] text-ink-soft">
            {hasFilter
              ? "清空搜索词或状态筛选，即可看到你的完整关系图谱。"
              : "先切到「先修图」看看学科脉络，或去刷几道题，学过的知识点会自动在这里连成网络。"}
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {hasFilter ? (
            <Button variant="secondary" size="sm" onClick={onClearFilter}>
              清空筛选
            </Button>
          ) : (
            <>
              <Button variant="primary" size="sm" shape="pill" asChild>
                <Link to="/practice">去刷题</Link>
              </Button>
              <Button variant="secondary" size="sm" onClick={onSwitchToStages}>
                切到先修图
              </Button>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={hostRef}
      role="region"
      aria-label="知识点关系图谱"
      className="relative min-h-0 flex-1 overflow-hidden bg-surface-subtle bg-[radial-gradient(circle_at_1px_1px,var(--line-light)_1px,transparent_0)] bg-[length:28px_28px]"
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        className={cn("block h-full w-full touch-none select-none", panning ? "cursor-grabbing" : "cursor-grab")}
        onPointerDown={handleBackgroundPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
      >
        <defs>
          <marker
            id={arrowInId}
            viewBox="0 0 8 8"
            markerWidth={6.5 * markerScale}
            markerHeight={6.5 * markerScale}
            refX="1.6"
            refY="4"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-sea" />
          </marker>
          <marker
            id={arrowWeakId}
            viewBox="0 0 8 8"
            markerWidth={6.5 * markerScale}
            markerHeight={6.5 * markerScale}
            refX="1.6"
            refY="4"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-ember" />
          </marker>
          <marker
            id={arrowOutId}
            viewBox="0 0 8 8"
            markerWidth={6 * markerScale}
            markerHeight={6 * markerScale}
            refX="1.6"
            refY="4"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-sea/75" />
          </marker>
        </defs>

        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {/* 多学科无框柔雾底晕 + 极简标题（去虚线框与盒子杂音） */}
          {domainClusters.length > 0 && (
            <g pointerEvents="none">
              {domainClusters.map((cluster) => {
                const labelFont = clamp(11 / Math.sqrt(Math.max(view.k, 0.6)), 10, 12)
                return (
                  <g key={cluster.domain}>
                    <ellipse
                      cx={cluster.cx}
                      cy={cluster.cy}
                      rx={cluster.rx}
                      ry={cluster.ry}
                      stroke="none"
                      className={cluster.index % 2 === 0 ? "fill-paper-2/75" : "fill-paper-2/60"}
                    />
                    <text
                      x={cluster.cx}
                      y={cluster.pillY + 2}
                      textAnchor="middle"
                      fontSize={labelFont}
                      fontWeight={600}
                      className="fill-ink-disabled stroke-surface-subtle"
                      style={{ paintOrder: "stroke", strokeWidth: 3.5, strokeLinejoin: "round" }}
                    >
                      {cluster.label}
                    </text>
                  </g>
                )
              })}
            </g>
          )}

          {/* 关联连线（极细 Obsidian 丝线 + 跨学科柔和弧线） */}
          <g pointerEvents="none">
            {orderedEdges.map(({ edge, source, target, kind }) => {
              const sourceR = source.id === selectedId || source.id === hoveredId ? source.radius + 0.8 : source.radius
              const targetR = target.id === selectedId || target.id === hoveredId ? target.radius + 0.8 : target.radius
              const hasArrow = kind === "in" || kind === "weak" || kind === "out"
              const d = starEdgePath(
                { x: source.x, y: source.y, r: sourceR },
                { x: target.x, y: target.y, r: targetR },
                {
                  curved: edge.kind === "cross",
                  sourcePad: source.id === focusId ? 4.5 : 2,
                  targetPad: (target.id === focusId ? 4.5 : 2) + (hasArrow ? 5.2 * markerScale : 0),
                },
              )
              if (!d) return null
              const markerEnd =
                kind === "in"
                  ? `url(#${arrowInId})`
                  : kind === "weak"
                    ? `url(#${arrowWeakId})`
                    : kind === "out"
                      ? `url(#${arrowOutId})`
                      : undefined
              return (
                <path
                  key={`${edge.source}->${edge.target}:${edge.kind}`}
                  data-star-edge={edge.kind}
                  d={d}
                  fill="none"
                  strokeLinecap={hasArrow ? "butt" : "round"}
                  markerEnd={markerEnd}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={
                    kind === "in" || kind === "weak" || kind === "cross_active"
                      ? 1.5
                      : kind === "out"
                        ? 1.3
                        : kind === "cross"
                          ? 1.05
                          : kind === "dim"
                            ? 0.8
                            : 0.95
                  }
                  strokeDasharray={
                    kind === "weak"
                      ? "4 3.5"
                      : edge.kind === "cross"
                        ? "3.5 3.5"
                        : undefined
                  }
                  className={cn(
                    "transition-opacity duration-[140ms] ease-out-snappy motion-reduce:transition-none",
                    kind === "in" && "stroke-sea",
                    kind === "weak" && "stroke-ember",
                    kind === "out" && "stroke-sea/70",
                    kind === "cross_active" && "stroke-info",
                    kind === "cross" && "stroke-info/45",
                    kind === "plain" && "stroke-ink-disabled/25",
                    kind === "dim" && "stroke-ink-disabled/15",
                  )}
                />
              )
            })}
          </g>

          {/* Obsidian 精巧实心微星点节点（克制比例 + Bostock 分离白描边） */}
          <g>
            {orderedNodes.map((node) => {
              const isSelected = node.id === selectedId
              const isHovered = node.id === hoveredId
              const isDragged = node.id === draggedId
              const isPrimary = isSelected || isHovered || isDragged
              const isNeighbor = relatedIds.has(node.id)
              const isSpotDim = Boolean(activeSpotId && !isPrimary && !isNeighbor)
              const isRestDim = Boolean(!activeSpotId && selectedId && !isSelected && !isNeighbor)
              const opacity = isSpotDim ? 0.22 : isRestDim ? 0.82 : 1

              const radius = isPrimary ? node.radius + 0.8 : node.radius
              const showLabel = visibleLabelIds.has(node.id)
              const fontSize = clamp(11.2 / Math.sqrt(Math.max(view.k, 0.65)), 10, 12.2)
              const masteryText = node.status === "unseen" ? "" : percent(node.point.mastery)
              const pillText = masteryText ? `${node.name} ${masteryText}` : node.name
              const pillW = Math.round(estimateTextWidth(pillText, fontSize) + 16)
              const pillH = Math.round(fontSize + 8)

              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  data-star-node={node.id}
                  aria-label={node.name}
                  aria-pressed={isSelected}
                  transform={`translate(${node.x} ${node.y})`}
                  opacity={opacity}
                  className="cursor-pointer outline-none transition-opacity duration-[140ms] ease-out-snappy motion-reduce:transition-none"
                  onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                  onPointerEnter={() => setHoveredId(node.id)}
                  onPointerLeave={() => setHoveredId((cur) => (cur === node.id ? null : cur))}
                  onKeyDown={(e) => handleNodeKeyDown(e, node.id)}
                >
                  <title>
                    {node.name} · {node.domainLabel} ·{" "}
                    {node.status === "unseen" ? labels.unseen : `${percent(node.point.mastery)} ${labels[node.status]}`}
                  </title>

                  {/* 隐形扩大点击热区，确保小星点依然极易点选与拖拽 */}
                  <circle r={Math.max(radius + 9, 15)} fill="transparent" />

                  {/* 焦点/悬停：轻盈径向柔光 + 1.25px 细环（绝不笨重） */}
                  {isPrimary && (
                    <>
                      <circle
                        r={radius + 6.5}
                        className={statusHaloFillClass(node.status)}
                        pointerEvents="none"
                      />
                      <circle
                        r={radius + 2.8}
                        fill="none"
                        strokeWidth={1.25}
                        className={statusRingStrokeClass(node.status)}
                        pointerEvents="none"
                      />
                    </>
                  )}

                  {/* 1-hop 邻居悬停轻晕 */}
                  {!isPrimary && isNeighbor && activeSpotId && (
                    <circle r={radius + 3.5} className={statusHaloFillClass(node.status)} pointerEvents="none" />
                  )}

                  {/* 核心实心微星点（Bostock 1.5px 画布同色分离描边） */}
                  <circle
                    r={radius}
                    strokeWidth={node.status === "unseen" ? 1.25 : 1.5}
                    className={cn(
                      statusFillClass(node.status),
                      node.status === "unseen" ? "stroke-ink-disabled/55" : "stroke-surface-subtle",
                    )}
                  />

                  {/* 标签：焦点/悬停使用极简雾白胶囊（中性细边，与整体 UI 统一），其余使用干净无框字 */}
                  {showLabel &&
                    (isPrimary ? (
                      <g transform={`translate(0 ${radius + 12 + pillH / 2 - 3})`} pointerEvents="none">
                        <rect
                          x={-pillW / 2}
                          y={-pillH / 2}
                          width={pillW}
                          height={pillH}
                          rx={pillH / 2}
                          strokeWidth={1}
                          className="fill-surface stroke-line"
                        />
                        <text
                          y={fontSize * 0.35}
                          textAnchor="middle"
                          fontSize={fontSize}
                          fontWeight={600}
                          className="fill-ink"
                        >
                          {node.name}
                          {masteryText && (
                            <tspan dx={4} fontWeight={600} className={cn("tabular-nums", statusTextAccentClass(node.status))}>
                              {masteryText}
                            </tspan>
                          )}
                        </text>
                      </g>
                    ) : (
                      <text
                        y={radius + 13}
                        textAnchor="middle"
                        fontSize={fontSize}
                        fontWeight={isNeighbor || node.degree >= 4 ? 500 : 400}
                        className={cn(
                          "stroke-surface-subtle",
                          node.status === "unseen"
                            ? "fill-ink-disabled"
                            : isNeighbor
                              ? "fill-ink"
                              : "fill-ink-soft",
                        )}
                        style={{
                          pointerEvents: "none",
                          paintOrder: "stroke",
                          strokeWidth: 3.4,
                          strokeLinejoin: "round",
                        }}
                      >
                        {node.name}
                      </text>
                    ))}
                </g>
              )
            })}
          </g>
        </g>
      </svg>

      {/* 右上角极简缩放 + 显示设置浮条（严格守 DESIGN.md 红线：L3 边框无阴影、移动端 44px 热区） */}
      <div
        role="group"
        aria-label="关系图谱视图控制"
        className="absolute right-3 top-3 z-[3] flex items-center gap-0.5 rounded-full border border-line bg-surface/95 p-1"
      >
        <button
          type="button"
          aria-label="放大关系图谱"
          title="放大"
          onClick={() => zoomBy(1.22)}
          className="inline-flex size-7 items-center justify-center rounded-full text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink focus-ring max-md:size-11"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="缩小关系图谱"
          title="缩小"
          onClick={() => zoomBy(1 / 1.22)}
          className="inline-flex size-7 items-center justify-center rounded-full text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink focus-ring max-md:size-11"
        >
          <Minus className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="居中重置视图"
          title="居中重置"
          onClick={resetView}
          className="inline-flex size-7 items-center justify-center rounded-full text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink focus-ring max-md:size-11"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-line-light" />
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="图谱显示设置"
              title="显示设置"
              className="inline-flex h-7 items-center justify-center gap-1 rounded-full px-2 text-[11.5px] font-medium text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink focus-ring max-md:min-h-11 max-md:min-w-11"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">显示</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3 p-3.5 text-[12.5px]">
            <div className="text-[12px] font-semibold text-ink">关系图谱显示</div>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className={cn("text-ink-soft", !isCrossDomainScope && "text-ink-disabled")}>
                跨学科连线
              </span>
              <Switch
                checked={isCrossDomainScope && includeCross}
                disabled={!isCrossDomainScope}
                onCheckedChange={onIncludeCrossChange}
                aria-label="显示跨学科连线"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="text-ink-soft">按学科轻聚类</span>
              <Switch
                checked={clusterByDomain}
                onCheckedChange={setClusterByDomain}
                aria-label="按学科轻聚类"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="text-ink-soft">始终显示全部标签</span>
              <Switch
                checked={showAllLabels}
                onCheckedChange={setShowAllLabels}
                aria-label="始终显示全部标签"
              />
            </label>

            <div className="space-y-2 border-t border-line-light pt-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-ink-soft">节点间距</span>
                <div role="group" aria-label="节点间距" className="inline-flex rounded-full border border-line bg-surface-subtle p-0.5">
                  {SPACING_LABELS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSpacingPreset(item.id)}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors duration-[140ms] ease-out-snappy focus-ring",
                        spacingPreset === item.id
                          ? "bg-surface text-sea"
                          : "text-ink-disabled can-hover:hover:text-ink-soft",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRelayoutSeq((v) => v + 1)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface-subtle py-1.5 text-[12px] font-medium text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:border-sea/45 can-hover:hover:text-sea focus-ring"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                重新排布力导向图
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* 稀疏冷启动提示条（1-2 个孤立已学点时诚实引导打开相邻待学节点） */}
      {isSparseUnconnected && (
        <div className="pointer-events-auto absolute bottom-12 left-1/2 z-[3] -translate-x-1/2">
          <button
            type="button"
            onClick={() => onToggleFrontier(true)}
            className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface/95 px-3 py-1.5 text-[12px] text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:border-sea/45 can-hover:hover:text-sea focus-ring max-md:min-h-11"
          >
            <span>已点亮 {visitedCount} 个节点 · 打开「显示相邻未学」可预览周边知识网</span>
          </button>
        </div>
      )}

      {/* 左下角悬浮轻图例胶囊（桌面端） */}
      {!compact && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[2] flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3.5 gap-y-1 rounded-full border border-line-light bg-surface/95 px-3 py-1.5 text-[11px] text-ink-disabled">
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="mastered" />
            已掌握
          </span>
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="risk" />
            存在风险
          </span>
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="familiar" />
            表面熟悉
          </span>
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="verify" />
            仍需验证
          </span>
          {showFrontier && (
            <span className="inline-flex items-center gap-1.5">
              <StatusDot status="unseen" />
              相邻未学
            </span>
          )}
          {hasCrossEdges && (
            <span className="inline-flex items-center gap-1.5">
              <svg viewBox="0 0 18 8" className="h-2 w-4 shrink-0" fill="none" aria-hidden="true">
                <path d="M1 4h16" className="stroke-info" strokeWidth="1.5" strokeDasharray="3.5 3.5" strokeLinecap="round" />
              </svg>
              跨学科
            </span>
          )}
          <span className="text-ink-disabled/75">星点越大表示关联越密</span>
        </div>
      )}
    </div>
  )
}
