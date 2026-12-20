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
import { Minus, Plus, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react"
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

function NodeGlyph({ status, selected, size }: { status: Status; selected: boolean; size: number }) {
  const half = size / 2
  if (status === "mastered") {
    return (
      <g
        transform={`translate(${-half} ${-half}) scale(${size / 14})`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={selected ? "text-action-foreground" : "text-sea"}
        pointerEvents="none"
      >
        <path d="M2.6 7.4 5.7 10.4 11.4 3.6" />
      </g>
    )
  }
  if (status === "risk" || status === "familiar") {
    return (
      <g
        transform={`translate(${-half} ${-half}) scale(${size / 16})`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
        className={status === "risk" ? "text-ember" : "text-ember/85"}
        pointerEvents="none"
      >
        <path d="M8 3.6v5.2" />
        <circle cx="8" cy="12" r="1.2" fill="currentColor" stroke="none" />
      </g>
    )
  }
  if (status === "verify") {
    return <circle r={2.3} className="fill-sea" pointerEvents="none" />
  }
  return null
}

/**
 * Obsidian 式雾感学术关系图谱（星图画布）：
 * - 力导向拖拽、平移、光标锚点缩放；
 * - 悬停/选中 1 跳径向聚光高亮、节点按连接度分级、跨学科点划线区分；
 * - 缩放语义标签防重叠 + 右上角极简控制条（缩放/重置/显示设置）+ 冷启动诚实引导。
 */
export function RelationStarCanvas({
  nodes,
  edges,
  loading = false,
  hasFilter = false,
  selectedId,
  heroId,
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

  const edgesRef = useRef(edges)
  edgesRef.current = edges
  const sizeRef = useRef(size)
  sizeRef.current = size
  const clusterRef = useRef(clusterByDomain)
  clusterRef.current = clusterByDomain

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
      if (currentNodes.length === 0 || alphaRef.current < 0.012) {
        rafRef.current = 0
        return
      }
      stepStarSimulation(currentNodes, edgesRef.current, {
        width: sizeRef.current.width,
        height: sizeRef.current.height,
        clusterByDomain: clusterRef.current,
        alpha: alphaRef.current,
        velocityDecay: dragRef.current?.type === "node" ? 0.52 : 0.62,
      })
      if (dragRef.current?.type !== "node") {
        alphaRef.current *= 0.94
      }
      setRenderNodes(currentNodes.map((n) => ({ ...n })))
      rafRef.current = window.requestAnimationFrame(tick)
    }
    rafRef.current = window.requestAnimationFrame(tick)
  }, [])

  // 节点/边/聚类模式变更时：重建确定性初始态，先预收敛大部分能量避免乱飞，再柔和落位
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
    const prevById = new Map(simNodesRef.current.map((n) => [n.id, n]))
    const nextNodes = buildStarGraphNodes(nodes, edges, {
      width: w,
      height: h,
      clusterByDomain,
    })

    // 尽量继承已有节点位置（如开关相邻未学或筛选时减少跳变）
    let inheritedCount = 0
    for (const node of nextNodes) {
      const prev = prevById.get(node.id)
      if (prev) {
        node.x = prev.x
        node.y = prev.y
        inheritedCount += 1
      }
    }

    const preTicks = reducedMotionRef.current ? 140 : inheritedCount > 0 ? 36 : 95
    convergeStarSimulation(nextNodes, edges, {
      width: w,
      height: h,
      clusterByDomain,
      ticks: preTicks,
    })
    simNodesRef.current = nextNodes
    setRenderNodes(nextNodes.map((n) => ({ ...n })))

    if (!userAdjustedRef.current || inheritedCount === 0) {
      userAdjustedRef.current = false
      setView(computeFitTransform(nextNodes, w, h, compact ? 46 : 64))
    }

    if (!reducedMotionRef.current) {
      alphaRef.current = 0.24
      startLoop()
    }

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [nodeSignature, clusterByDomain, compact, startLoop])

  // 视口真实尺寸就绪或全屏/侧栏尺寸变化时，若用户尚未手动缩放/拖拽则自动居中适配
  useEffect(() => {
    if (userAdjustedRef.current || simNodesRef.current.length === 0) return
    setView(computeFitTransform(simNodesRef.current, size.width, size.height, compact ? 46 : 64))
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
    setView(computeFitTransform(simNodesRef.current, size.width, size.height, compact ? 46 : 64))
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
      alphaRef.current = Math.max(alphaRef.current, 0.22)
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
        alphaRef.current = Math.max(alphaRef.current, 0.16)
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
  const focusId = draggedId ?? hoveredId ?? selectedId ?? null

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

  // 计算各学科实际质心，用于在多学科轻聚类开启时绘制克制水印标签
  const domainClusters = useMemo(() => {
    if (!clusterByDomain) return []
    const groups = new Map<string, { label: string; sumX: number; minY: number; count: number }>()
    for (const n of renderNodes) {
      const prev = groups.get(n.domain)
      if (!prev) {
        groups.set(n.domain, { label: n.domainLabel, sumX: n.x, minY: n.y - n.radius, count: 1 })
      } else {
        prev.sumX += n.x
        prev.minY = Math.min(prev.minY, n.y - n.radius)
        prev.count += 1
      }
    }
    if (groups.size <= 1) return []
    return [...groups.entries()].map(([domain, g]) => ({
      domain,
      label: g.label,
      x: g.sumX / g.count,
      y: g.minY - 24,
      count: g.count,
    }))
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
          } else {
            kind = "dim"
          }
        }
        return { edge, source, target, kind }
      })
      .filter((item): item is NonNullable<typeof item> => item != null)
      .sort((a, b) => EDGE_ORDER[a.kind] - EDGE_ORDER[b.kind])
  }, [edges, focusId, nodeById])

  const visitedCount = useMemo(() => nodes.filter((n) => n.visited !== false && n.status !== "unseen").length, [nodes])
  const hasCrossEdges = useMemo(() => edges.some((e) => e.kind === "cross"), [edges])
  const isSparseUnconnected = nodes.length > 0 && visitedCount <= 2 && edges.length === 0 && !showFrontier && !hasFilter

  const arrowInId = `${markerPrefix}-star-in`
  const arrowWeakId = `${markerPrefix}-star-weak`
  const arrowOutId = `${markerPrefix}-star-out`
  const markerScale = clamp(1 / Math.max(view.k, 0.5), 0.72, 1.4)

  if (loading && nodes.length === 0) {
    return (
      <div
        ref={hostRef}
        role="region"
        aria-label="知识点关系图谱"
        className="flex min-h-0 flex-1 items-center justify-center bg-surface text-[13.5px] text-ink-soft"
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
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-surface px-6 py-12 text-center"
      >
        <div className="grid size-11 place-items-center rounded-full border border-line bg-paper-2 text-sea">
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
      className="relative min-h-0 flex-1 overflow-hidden bg-surface bg-[radial-gradient(circle_at_1px_1px,var(--line)_1px,transparent_0)] bg-[length:24px_24px]"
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
            viewBox="0 0 12 10"
            markerWidth={10 * markerScale}
            markerHeight={8.4 * markerScale}
            refX="3.0"
            refY="5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-sea stroke-sea" strokeWidth="0.8" strokeLinejoin="round" />
          </marker>
          <marker
            id={arrowWeakId}
            viewBox="0 0 12 10"
            markerWidth={10 * markerScale}
            markerHeight={8.4 * markerScale}
            refX="3.0"
            refY="5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-ember stroke-ember" strokeWidth="0.8" strokeLinejoin="round" />
          </marker>
          <marker
            id={arrowOutId}
            viewBox="0 0 12 10"
            markerWidth={8.8 * markerScale}
            markerHeight={7.4 * markerScale}
            refX="3.0"
            refY="5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d={SLEEK_ARROW_PATH} className="fill-sea/75 stroke-sea/75" strokeWidth="0.75" strokeLinejoin="round" />
          </marker>
        </defs>

        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {/* 多学科轻聚类水印标题 */}
          {domainClusters.length > 0 && (
            <g pointerEvents="none">
              {domainClusters.map((cluster) => (
                <text
                  key={cluster.domain}
                  x={cluster.x}
                  y={cluster.y}
                  textAnchor="middle"
                  fontSize={12 / Math.sqrt(Math.max(view.k, 0.55))}
                  fontWeight={600}
                  className="fill-ink-disabled/80 stroke-surface"
                  style={{ paintOrder: "stroke", strokeWidth: 4, strokeLinejoin: "round" }}
                >
                  {cluster.label} · {cluster.count}
                </text>
              ))}
            </g>
          )}

          {/* 关联连线（先修边 + 跨学科点划线） */}
          <g pointerEvents="none">
            {orderedEdges.map(({ edge, source, target, kind }) => {
              const sourceR = source.id === selectedId ? source.radius + 3 : source.radius
              const targetR = target.id === selectedId ? target.radius + 3 : target.radius
              const hasArrow = kind === "in" || kind === "weak" || kind === "out"
              const d = starEdgePath(
                { x: source.x, y: source.y, r: sourceR },
                { x: target.x, y: target.y, r: targetR },
                {
                  curved: edge.kind === "cross",
                  sourcePad: source.id === focusId ? 7 : 3,
                  targetPad: (target.id === focusId ? 7 : 3) + (hasArrow ? 6.5 * markerScale : 0),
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
                  strokeLinecap="round"
                  markerEnd={markerEnd}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={
                    kind === "in" || kind === "weak" || kind === "cross_active"
                      ? 2.1
                      : kind === "out"
                        ? 1.7
                        : kind === "cross"
                          ? 1.35
                          : kind === "dim"
                            ? 0.9
                            : 1.15
                  }
                  strokeDasharray={
                    kind === "weak"
                      ? "5 4"
                      : edge.kind === "cross"
                        ? "3 3.5"
                        : undefined
                  }
                  className={cn(
                    "transition-opacity duration-[140ms] ease-out-snappy motion-reduce:transition-none",
                    kind === "in" && "stroke-sea",
                    kind === "weak" && "stroke-ember",
                    kind === "out" && "stroke-sea/70",
                    kind === "cross_active" && "stroke-info",
                    kind === "cross" && "stroke-info/55",
                    kind === "plain" && "stroke-ink-disabled/35",
                    kind === "dim" && "stroke-ink-disabled/15",
                  )}
                />
              )
            })}
          </g>

          {/* 关系图谱节点 */}
          <g>
            {renderNodes.map((node) => {
              const isSelected = node.id === selectedId
              const isHovered = node.id === hoveredId
              const isFocus = node.id === focusId
              const isNeighbor = relatedIds.has(node.id)
              const isDim = Boolean(focusId && !isFocus && !isSelected && !isNeighbor)
              const radius = isSelected ? node.radius + 3 : node.radius
              const showLabel = visibleLabelIds.has(node.id)
              const isHero = node.id === heroId
              const fontSize = Math.max(10.5, Math.min(13, 12 / Math.sqrt(Math.max(view.k, 0.65))))

              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  data-star-node={node.id}
                  aria-label={node.name}
                  aria-pressed={isSelected}
                  transform={`translate(${node.x} ${node.y})`}
                  opacity={isDim ? 0.28 : 1}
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

                  {/* 焦点/悬停径向光晕与双环 */}
                  {(isSelected || isHovered) && (
                    <>
                      <circle
                        r={radius + 10}
                        className={node.status === "risk" ? "fill-ember/15" : "fill-sea/14"}
                        pointerEvents="none"
                      />
                      <circle r={radius + 3} fill="none" className="stroke-surface" strokeWidth={2.5} pointerEvents="none" />
                      <circle
                        r={radius + 5.2}
                        fill="none"
                        className={node.status === "risk" ? "stroke-ember" : "stroke-sea"}
                        strokeWidth={2}
                        pointerEvents="none"
                      />
                    </>
                  )}
                  {!isSelected && !isHovered && isNeighbor && (
                    <circle r={radius + 6} className="fill-sea/10" pointerEvents="none" />
                  )}

                  <circle
                    r={radius}
                    strokeWidth={isSelected ? 2 : 1.5}
                    strokeDasharray={node.status === "unseen" || node.status === "verify" ? "3.5 3" : undefined}
                    className={cn(
                      isSelected && node.status === "mastered" && "fill-sea stroke-sea",
                      !isSelected && node.status === "mastered" && "fill-sea-subtle stroke-sea/50",
                      node.status === "risk" && "fill-ember-subtle stroke-ember",
                      node.status === "familiar" && "fill-surface stroke-ember/75",
                      node.status === "verify" && "fill-surface stroke-sea/70",
                      node.status === "unseen" && "fill-surface stroke-ink-disabled/60",
                    )}
                  />

                  <NodeGlyph
                    status={node.status}
                    selected={isSelected}
                    size={Math.max(10, Math.min(15, radius * 0.92))}
                  />

                  {/* 建议起点小标记点 */}
                  {isHero && (
                    <circle
                      cx={radius * 0.72}
                      cy={-radius * 0.72}
                      r={3.5}
                      className="fill-sea stroke-surface"
                      strokeWidth={1.5}
                      pointerEvents="none"
                    />
                  )}

                  {showLabel && (
                    <text
                      y={radius + 15}
                      textAnchor="middle"
                      fontSize={fontSize}
                      fontWeight={isSelected || isHovered ? 600 : isNeighbor || node.degree >= 3 ? 500 : 400}
                      className={cn(
                        "stroke-surface",
                        node.status === "unseen" ? "fill-ink-disabled" : "fill-ink",
                      )}
                      style={{
                        pointerEvents: "none",
                        paintOrder: "stroke",
                        strokeWidth: 4,
                        strokeLinejoin: "round",
                      }}
                    >
                      {node.name}
                    </text>
                  )}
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
          <PopoverContent align="end" className="w-60 space-y-3 p-3.5 text-[12.5px]">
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
                <path d="M1 4h16" className="stroke-info" strokeWidth="1.6" strokeDasharray="3 3" strokeLinecap="round" />
              </svg>
              跨学科
            </span>
          )}
          <span className="text-ink-disabled/75">节点越大表示关联越密</span>
        </div>
      )}
    </div>
  )
}
