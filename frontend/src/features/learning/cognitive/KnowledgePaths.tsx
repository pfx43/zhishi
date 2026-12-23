import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react"
import { ArrowLeft, ArrowRight, Check, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { classify, labels, nodeName, percent, type Edge, type Point, type Status } from "./types"
import { layoutFocusTree } from "./focusLayout"
import {
  MAP_DURATION_MS,
  MAP_EASE_CSS,
  edgePath,
  nodePose,
  useMapMotion,
  type MapOverflowTarget,
  type MapPoint,
  type StageWindow,
} from "./mapMotion"
import type { stageLayout } from "./stageLayout"

export type Layout = ReturnType<typeof stageLayout>
export type StageColumn = Layout["columns"][number]

/** 精巧实心微矢箭头（refX 锚定在尾凹处，曲线在箭头底部精确收止，与箭头 0 重叠）。 */
export const SLEEK_ARROW_PATH = "M 0.8 1.5 L 6.6 4 L 0.8 6.5 C 1.85 4.95 1.85 3.05 0.8 1.5 Z"

const TRACK_TRANSITION = `transform ${MAP_DURATION_MS}ms ${MAP_EASE_CSS}`
const NODE_FADE = "opacity 200ms ease-out"
const EDGE_STYLE_TRANSITION = "stroke 240ms cubic-bezier(0.32, 0.72, 0, 1), stroke-width 240ms cubic-bezier(0.32, 0.72, 0, 1), opacity 240ms cubic-bezier(0.32, 0.72, 0, 1)"

function MapArrowMarkers({ inId, weakId, outId }: { inId: string; weakId: string; outId: string }) {
  return (
    <defs>
      <marker id={inId} viewBox="0 0 8 8" markerWidth={6.8} markerHeight={6.8} refX="1.6" refY="4" orient="auto" markerUnits="userSpaceOnUse">
        <path d={SLEEK_ARROW_PATH} className="fill-sea" />
      </marker>
      <marker id={weakId} viewBox="0 0 8 8" markerWidth={6.8} markerHeight={6.8} refX="1.6" refY="4" orient="auto" markerUnits="userSpaceOnUse">
        <path d={SLEEK_ARROW_PATH} className="fill-ember" />
      </marker>
      <marker id={outId} viewBox="0 0 8 8" markerWidth={6.2} markerHeight={6.2} refX="1.6" refY="4" orient="auto" markerUnits="userSpaceOnUse">
        <path d={SLEEK_ARROW_PATH} className="fill-sea/75" />
      </marker>
    </defs>
  )
}

function LegendArrow({ kind }: { kind: "in" | "weak" | "out" }) {
  const strokeClass = kind === "in" ? "stroke-sea" : kind === "weak" ? "stroke-ember" : "stroke-sea/75"
  const fillClass = kind === "in" ? "fill-sea" : kind === "weak" ? "fill-ember" : "fill-sea/75"
  return (
    <svg viewBox="0 0 20 10" className="h-2.5 w-5 shrink-0" fill="none" aria-hidden="true">
      <path
        d="M 1 5 H 13.5"
        strokeWidth={kind === "out" ? 1.35 : 1.5}
        strokeLinecap="round"
        strokeDasharray={kind === "weak" ? "3.5 2.5" : undefined}
        className={strokeClass}
      />
      <path d="M 12.6 2.3 L 18.8 5 L 12.6 7.7 C 13.7 6 13.7 4 12.6 2.3 Z" className={fillClass} />
    </svg>
  )
}

/**
 * 统一五态哑光语义圆点（与右侧详情栏 StateBadge、关系图谱实心星点 100% 同步）：
 * - 已掌握 sea / 存在风险 ember / 表面熟悉 warning / 仍需验证 info / 未开始 极轻空心石点。
 */
export function StatusDot({ status, size = "sm" }: { status: Status; size?: "sm" | "md" }) {
  const dim = size === "md" ? "size-2.5" : "size-[7px]"
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block shrink-0 rounded-full",
        dim,
        status === "mastered" && "bg-sea",
        status === "risk" && "bg-ember",
        status === "familiar" && "bg-warning",
        status === "verify" && "bg-info",
        status === "unseen" && "border border-ink-disabled/50 bg-surface",
        size === "md" && status === "mastered" && "ring-2 ring-sea/15",
        size === "md" && status === "risk" && "ring-2 ring-ember/20",
        size === "md" && status === "familiar" && "ring-2 ring-warning/20",
        size === "md" && status === "verify" && "ring-2 ring-info/15",
      )}
    />
  )
}

export function MapLegendItems() {
  return (
    <>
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
      <span className="inline-flex items-center gap-1.5">
        <StatusDot status="unseen" />
        未开始
      </span>
      <span className="inline-flex items-center gap-1.5">
        <LegendArrow kind="in" />
        前置
      </span>
      <span className="inline-flex items-center gap-1.5">
        <LegendArrow kind="weak" />
        前置待巩固
      </span>
      <span className="inline-flex items-center gap-1.5">
        <LegendArrow kind="out" />
        后续
      </span>
    </>
  )
}

function stageKind(column: StageColumn, heroId?: string) {
  const mastered = column.all.filter((n) => classify(n) === "mastered").length
  const touched = column.all.some((n) => classify(n) !== "unseen")
  if (heroId && column.all.some((n) => n.id === heroId)) return "current" as const
  if (column.all.length > 0 && mastered === column.all.length) return "done" as const
  if (touched) return "partial" as const
  return "todo" as const
}

/** 轻量无框阶段进度轴（1px 发丝线贴边）。 */
export function StageRail({
  columns,
  window: stageWindow,
  activeIndex,
  heroId,
  onStageChange,
}: {
  columns: StageColumn[]
  window: StageWindow
  activeIndex: number
  heroId?: string
  onStageChange: (index: number) => void
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })
  const kinds = columns.map((col) => stageKind(col, heroId))

  useEffect(() => {
    const element = scrollerRef.current
    if (!element) return
    const update = () => {
      setOverflow({
        left: element.scrollLeft > 4,
        right: element.scrollLeft + element.clientWidth < element.scrollWidth - 4,
      })
    }
    update()
    element.addEventListener("scroll", update, { passive: true })
    if (typeof ResizeObserver === "undefined") return () => element.removeEventListener("scroll", update)
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      element.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [columns.length])

  useEffect(() => {
    const element = scrollerRef.current
    if (!element || typeof element.scrollTo !== "function") return
    const first = element.querySelector<HTMLElement>(`[data-stage="${stageWindow.start}"]`)
    const last = element.querySelector<HTMLElement>(`[data-stage="${stageWindow.end}"]`)
    if (!first || !last) return
    const span = last.offsetLeft + last.offsetWidth - first.offsetLeft
    element.scrollTo({
      left: Math.max(0, first.offsetLeft - (element.clientWidth - span) / 2),
      behavior: "smooth",
    })
  }, [stageWindow.start, stageWindow.end])

  if (!columns.length) return null
  const canPrev = activeIndex > 0
  const canNext = activeIndex < columns.length - 1

  return (
    <nav
      aria-label="先修阶段"
      className="flex shrink-0 items-center gap-1.5 border-b border-line-light bg-surface px-2.5 py-1.5 md:px-4"
    >
      {columns.length > 1 && (
        <button
          type="button"
          aria-label="查看前一阶段"
          disabled={!canPrev}
          onClick={() => onStageChange(Math.max(0, activeIndex - 1))}
          className="group hidden size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:border-sea/45 can-hover:hover:text-sea focus-ring disabled:pointer-events-none disabled:opacity-30 md:inline-flex"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
        </button>
      )}
      <div className="relative min-w-0 flex-1">
        <div
          ref={scrollerRef}
          className="flex overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {columns.map((column, index) => {
            const kind = kinds[index]
            const mastered = column.all.filter((n) => classify(n) === "mastered").length
            const inWindow = index >= stageWindow.start && index <= stageWindow.end
            const windowStart = index === stageWindow.start
            const windowEnd = index === stageWindow.end
            const active = index === activeIndex
            const prevDone = index > 0 && kinds[index - 1] === "done"
            const subtitle =
              kind === "current"
                ? "下一步在这"
                : kind === "done"
                  ? `${column.all.length}/${column.all.length} 已掌握`
                  : kind === "partial"
                    ? `${mastered}/${column.all.length} 已掌握`
                    : `${column.all.length} 个未开始`
            return (
              <button
                key={column.number}
                type="button"
                data-stage={index}
                aria-label={`阶段 ${column.number}，${subtitle}`}
                aria-current={active ? "step" : undefined}
                onClick={() => onStageChange(index)}
                className={cn(
                  "relative flex min-w-[78px] flex-1 shrink-0 basis-0 flex-col items-center gap-0.5 px-1.5 py-1.5 text-center transition-colors duration-[140ms] ease-out-snappy focus-ring sm:min-w-[104px]",
                  inWindow && "border-y border-line-light/90 bg-paper-2/90",
                  windowStart && "rounded-l-xl border-l",
                  windowEnd && "rounded-r-xl border-r",
                  !inWindow && "can-hover:hover:bg-hover-soft",
                )}
              >
                {index > 0 && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute right-1/2 top-[16px] h-[1.5px] w-full",
                      prevDone ? "bg-sea" : "bg-line-strong",
                    )}
                  />
                )}
                <span
                  className={cn(
                    "relative z-[1] flex size-[22px] items-center justify-center rounded-full bg-surface transition-shadow duration-[140ms]",
                    kind === "done" && "bg-sea text-action-foreground",
                    (kind === "current" || active) &&
                      kind !== "done" &&
                      "border-2 border-sea ring-4 ring-sea/15",
                    kind === "partial" && !active && "border-[1.5px] border-sea/45",
                    kind === "todo" && !active && "border-[1.5px] border-dashed border-ink-disabled/60",
                  )}
                >
                  {kind === "done" ? (
                    <Check className="size-3" strokeWidth={3} aria-hidden="true" />
                  ) : kind === "current" || active ? (
                    <span className="size-[7px] rounded-full bg-sea" />
                  ) : kind === "partial" ? (
                    <span className="size-[5px] rounded-full bg-sea/45" />
                  ) : null}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-[12px] leading-tight",
                    active || kind === "current"
                      ? "font-semibold text-sea"
                      : kind === "todo"
                        ? "text-ink-disabled"
                        : "font-medium text-ink-soft",
                  )}
                >
                  阶段 {column.number}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-[10.5px] leading-tight tabular-nums",
                    kind === "current" ? "font-medium text-sea" : "text-ink-disabled",
                  )}
                >
                  {subtitle}
                </span>
              </button>
            )
          })}
        </div>
        {overflow.left && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-surface to-transparent"
          />
        )}
        {overflow.right && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-surface to-transparent"
          />
        )}
      </div>
      {columns.length > 1 && (
        <button
          type="button"
          aria-label="查看后一阶段"
          disabled={!canNext}
          onClick={() => onStageChange(Math.min(columns.length - 1, activeIndex + 1))}
          className="group hidden size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-soft transition-colors duration-[140ms] ease-out-snappy can-hover:hover:border-sea/45 can-hover:hover:text-sea focus-ring disabled:pointer-events-none disabled:opacity-30 md:inline-flex"
        >
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </nav>
  )
}

const PAD_X = 14
const COMPACT_PAD_X = 8
const HEAD_H = 48
const COMPACT_HEAD_H = 38
const CARD_HALF_H = 29
const COMPACT_CARD_HALF_H = 24
const SLOT = 88
const COMPACT_SLOT = 72
const BOTTOM_PAD = 60
const COMPACT_BOTTOM_PAD = 32
const OVERFLOW_ZONE = 36

export const rowHeight = SLOT

type EdgeKind = "in" | "weak" | "out" | "dim" | "plain"

function edgeKey(edge: Edge) {
  return `${edge.source}->${edge.target}`
}

function statusBarClass(status: Status): string {
  switch (status) {
    case "mastered":
      return "bg-sea"
    case "risk":
      return "bg-ember"
    case "familiar":
      return "bg-warning"
    case "verify":
      return "bg-info"
    case "unseen":
      return "bg-transparent"
  }
}

/**
 * 为跨列连线挑选中间列最宽阔的空闲垂直通道，确保曲线平滑穿行、绝不切穿中间卡片。
 */
function pickSafeCorridorY(
  srcCol: number,
  dstCol: number,
  srcY: number,
  dstY: number,
  ysByCol: ReadonlyMap<number, number[]>,
  cardHalfH: number,
  lo: number,
  hi: number,
): number {
  const minCol = Math.min(srcCol, dstCol)
  const maxCol = Math.max(srcCol, dstCol)
  const obstacles: number[] = []
  for (let c = minCol + 1; c < maxCol; c += 1) {
    const ys = ysByCol.get(c)
    if (ys) obstacles.push(...ys)
  }
  const targetY = (srcY + dstY) / 2
  if (obstacles.length === 0) return targetY

  obstacles.sort((a, b) => a - b)
  const candidates: Array<{ y: number; clearance: number }> = []
  const topY = Math.max(lo - cardHalfH - 6, obstacles[0] - cardHalfH - 18)
  candidates.push({ y: topY, clearance: Math.abs(obstacles[0] - topY) - cardHalfH })
  for (let i = 0; i < obstacles.length - 1; i += 1) {
    const mid = (obstacles[i] + obstacles[i + 1]) / 2
    const gap = obstacles[i + 1] - obstacles[i] - cardHalfH * 2
    if (gap >= 14) {
      candidates.push({ y: mid, clearance: gap / 2 })
    }
  }
  const botY = Math.min(hi + cardHalfH + 10, obstacles[obstacles.length - 1] + cardHalfH + 18)
  candidates.push({ y: botY, clearance: Math.abs(botY - obstacles[obstacles.length - 1]) - cardHalfH })

  const viable = candidates.filter((c) => c.clearance >= 10)
  const pool = viable.length > 0 ? viable : candidates
  pool.sort((a, b) => Math.abs(a.y - targetY) - Math.abs(b.y - targetY))
  return pool[0].y
}

/**
 * 雾感学术 × 清透同心架构先修图画布：
 * - 无框纯白纸面 + 无边暖石柔光焦点舱（去顶部横线、去生硬竖格子线）；
 * - 14px 同心圆角清透微浮卡片 + 柔和环境投影 + 细腻悬停上浮与按压微动效；
 * - 多入边/多出边自动垂直分流锚点（每条曲线独立端口与独立箭头，绝不重叠）。
 */
export function StageCanvas({
  columns,
  edges,
  window: stageWindow,
  activeIndex,
  selectedId,
  heroId,
  compact,
  onSelect,
  onStageChange,
  onOpenStage,
}: {
  columns: StageColumn[]
  edges: Edge[]
  window: StageWindow
  activeIndex: number
  selectedId?: string
  heroId?: string
  compact: boolean
  onSelect: (id: string) => void
  onStageChange: (index: number) => void
  onOpenStage: (stageNumber: number) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const swipeStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null)
  const lastWheelRef = useRef(0)
  const markerPrefix = useId().replace(/:/g, "")
  const [size, setSize] = useState({ width: 720, height: 420 })
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    const el = hostRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setReducedMotion(media.matches)
    update()
    media.addEventListener?.("change", update)
    return () => media.removeEventListener?.("change", update)
  }, [])

  const padX = compact ? COMPACT_PAD_X : PAD_X
  const headH = compact ? COMPACT_HEAD_H : HEAD_H
  const cardHalfH = compact ? COMPACT_CARD_HALF_H : CARD_HALF_H
  const slot = compact ? COMPACT_SLOT : SLOT

  const visibleCount = Math.max(1, stageWindow.visibleCount || Math.min(columns.length, compact ? 2 : 4))
  const usableWidth = Math.max(240, size.width - padX * 2)
  const colWidth = Math.max(compact ? 114 : 156, usableWidth / visibleCount)
  // 保证 8 字中文完整呈现，同时为左右端口与自然曲线留出充裕展布通道
  const cardWidth = compact
    ? Math.min(100, Math.max(88, Math.floor(colWidth - 24)))
    : Math.min(136, Math.max(118, Math.floor(colWidth - 42)))
  const cardHalfW = cardWidth / 2
  const trackWidth = padX * 2 + Math.max(1, columns.length) * colWidth
  const offset = -stageWindow.start * colWidth

  const computed = useMemo(() => {
    const height = Math.max(size.height, compact ? 320 : 380)
    const hasOverflow = columns.some((c) => c.all.length > c.shown.length)
    const bottomPad = compact ? COMPACT_BOTTOM_PAD : BOTTOM_PAD
    const lo = headH + cardHalfH + (compact ? 14 : 18)
    const hi = Math.max(lo + 40, height - cardHalfH - bottomPad - (hasOverflow ? OVERFLOW_ZONE : 0))

    const yMap = layoutFocusTree({
      columns: columns.map((c) => c.shown.map((n) => n.id)),
      edges,
      focusId: selectedId ?? heroId ?? null,
      lo,
      hi,
      slot,
    })

    const related = new Set<string>()
    if (selectedId) {
      for (const edge of edges) {
        if (edge.source === selectedId) related.add(edge.target)
        if (edge.target === selectedId) related.add(edge.source)
      }
    }

    const colIndexById = new Map<string, number>()
    const ysByCol = new Map<number, number[]>()
    const points = new Map<string, MapPoint>()
    const statusById = new Map<string, Status>()
    const nodes: Array<{
      point: Point
      status: Status
      selected: boolean
      related: boolean
      hero: boolean
      dim: boolean
      x: number
      y: number
    }> = []
    const overflows: MapOverflowTarget[] = []

    const columnMeta = columns.map((column, colIdx) => {
      const center = padX + colWidth * (colIdx + 0.5)
      let maxBottom = lo
      let hasSelected = false
      const masteredCount = column.all.filter((n) => classify(n) === "mastered").length
      const hasHero = Boolean(heroId && column.all.some((n) => n.id === heroId))
      const colYs: number[] = []
      for (const point of column.shown) {
        const status = classify(point)
        const isSelected = point.id === selectedId
        if (isSelected) hasSelected = true
        const isRelated = related.has(point.id)
        const isHero = point.id === heroId
        const y = yMap.get(point.id) ?? (lo + hi) / 2
        colYs.push(y)
        colIndexById.set(point.id, colIdx)
        statusById.set(point.id, status)
        points.set(point.id, { x: center, y, r: cardHalfW, ry: cardHalfH })
        nodes.push({
          point,
          status,
          selected: isSelected,
          related: isRelated,
          hero: isHero,
          dim: Boolean(selectedId && !isSelected && !isRelated),
          x: center,
          y,
        })
        maxBottom = Math.max(maxBottom, y + cardHalfH + 6)
      }
      ysByCol.set(colIdx, colYs)
      const hidden = column.all.length - column.shown.length
      if (hidden > 0) {
        overflows.push({
          stage: column.number,
          hidden,
          left: center - cardHalfW,
          top: Math.min(height - 34, maxBottom + 4),
        })
      }
      return { column, colIdx, center, hasSelected, hasHero, masteredCount }
    })

    const visibleEdges = edges.filter(
      (edge) => points.has(edge.source) && points.has(edge.target) && edge.source !== edge.target,
    )

    // 按源/目标节点分别对多条出边与多条入边做上下排序分流，彻底消除端口与箭头重叠
    const incomingByTarget = new Map<string, Edge[]>()
    const outgoingBySource = new Map<string, Edge[]>()
    for (const edge of visibleEdges) {
      const inc = incomingByTarget.get(edge.target) ?? []
      inc.push(edge)
      incomingByTarget.set(edge.target, inc)
      const out = outgoingBySource.get(edge.source) ?? []
      out.push(edge)
      outgoingBySource.set(edge.source, out)
    }

    const targetOffsetMap = new Map<string, number>()
    const sourceOffsetMap = new Map<string, number>()
    const maxSpanH = Math.max(18, cardHalfH * 2 - 20)

    for (const [, list] of incomingByTarget) {
      if (list.length <= 1) continue
      const sorted = [...list].sort(
        (a, b) =>
          (points.get(a.source)!.y - points.get(b.source)!.y) ||
          ((colIndexById.get(b.source) ?? 0) - (colIndexById.get(a.source) ?? 0)),
      )
      const step = Math.min(compact ? 12 : 16, maxSpanH / (sorted.length - 1))
      sorted.forEach((e, idx) => {
        targetOffsetMap.set(edgeKey(e), Math.round(((idx - (sorted.length - 1) / 2) * step) * 10) / 10)
      })
    }

    for (const [, list] of outgoingBySource) {
      if (list.length <= 1) continue
      const sorted = [...list].sort(
        (a, b) =>
          (points.get(a.target)!.y - points.get(b.target)!.y) ||
          ((colIndexById.get(a.target) ?? 0) - (colIndexById.get(b.target) ?? 0)),
      )
      const step = Math.min(compact ? 10 : 12, maxSpanH / (sorted.length - 1))
      sorted.forEach((e, idx) => {
        sourceOffsetMap.set(edgeKey(e), Math.round(((idx - (sorted.length - 1) / 2) * step) * 10) / 10)
      })
    }

    const centerY = (lo + hi) / 2
    const layoutEdges = visibleEdges
      .map((edge) => {
        const key = edgeKey(edge)
        const srcCol = colIndexById.get(edge.source) ?? 0
        const dstCol = colIndexById.get(edge.target) ?? 0
        const columnSpan = Math.abs(dstCol - srcCol)
        const sourceOffsetY = sourceOffsetMap.get(key) ?? 0
        const targetOffsetY = targetOffsetMap.get(key) ?? 0
        const srcY = points.get(edge.source)!.y + sourceOffsetY
        const dstY = points.get(edge.target)!.y + targetOffsetY
        const arcDirection: -1 | 1 = (srcY + dstY) / 2 <= centerY ? -1 : 1
        const viaY =
          columnSpan >= 2
            ? pickSafeCorridorY(srcCol, dstCol, srcY, dstY, ysByCol, cardHalfH, lo, hi)
            : undefined
        let kind: EdgeKind = "plain"
        if (selectedId) {
          if (edge.target === selectedId) {
            const srcStatus = statusById.get(edge.source)
            kind = srcStatus === "mastered" ? "in" : "weak"
          } else if (edge.source === selectedId) {
            kind = "out"
          } else {
            kind = "dim"
          }
        }
        return { edge, kind, columnSpan, arcDirection, viaY, sourceOffsetY, targetOffsetY }
      })
      .sort((a, b) => {
        const rank: Record<EdgeKind, number> = { dim: 0, plain: 1, out: 2, in: 3, weak: 4 }
        return rank[a.kind] - rank[b.kind]
      })

    return { height, columnMeta, nodes, points, overflows, layoutEdges }
  }, [columns, edges, size.height, compact, headH, cardHalfH, cardHalfW, slot, padX, colWidth, selectedId, heroId])

  const motion = useMapMotion(computed.points, computed.overflows, reducedMotion)
  const canPrev = stageWindow.start > 0
  const canNext = stageWindow.end < columns.length - 1

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return
    swipeStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId }
  }
  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    if (!start || start.pointerId !== e.pointerId) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.2) return
    if (dx < 0 && activeIndex < columns.length - 1) onStageChange(activeIndex + 1)
    else if (dx > 0 && activeIndex > 0) onStageChange(activeIndex - 1)
  }
  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaX) < 18 || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return
    const now = Date.now()
    if (now - lastWheelRef.current < 260) return
    lastWheelRef.current = now
    if (e.deltaX > 0 && activeIndex < columns.length - 1) onStageChange(activeIndex + 1)
    else if (e.deltaX < 0 && activeIndex > 0) onStageChange(activeIndex - 1)
  }

  const arrowInId = `${markerPrefix}-in`
  const arrowWeakId = `${markerPrefix}-weak`
  const arrowOutId = `${markerPrefix}-out`

  return (
    <div
      ref={hostRef}
      role="region"
      aria-label="知识点先修关系"
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeStartRef.current = null
      }}
      onWheel={handleWheel}
      className="relative min-h-0 flex-1 touch-pan-y overflow-hidden bg-surface bg-[radial-gradient(circle_at_1px_1px,var(--line-light)_1px,transparent_0)] bg-[length:28px_28px]"
    >
      <div
        className="absolute inset-y-0 will-change-transform motion-reduce:!transition-none"
        style={{
          width: trackWidth,
          transform: `translate3d(${offset}px, 0, 0)`,
          transition: TRACK_TRANSITION,
        }}
      >
        {/* 无框柔光焦点舱：去掉顶部横线与生硬竖格子线，仅用同心圆角浅暖石舱轻托当前阶段 */}
        {computed.columnMeta.map(({ column, center, hasSelected }) => (
          <div
            key={`lane-${column.number}`}
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute transition-opacity duration-200 ease-fluid",
              compact ? "inset-y-2 rounded-[16px]" : "bottom-12 top-3 rounded-[20px]",
              hasSelected ? "bg-paper-2/75 opacity-100" : "opacity-0",
            )}
            style={{
              left: center - colWidth / 2 + (compact ? 3 : 6),
              width: colWidth - (compact ? 6 : 12),
            }}
          />
        ))}

        {/* 分流端口先修曲线 + 独立开放折线箭头 + 柔和流动微效 */}
        <svg
          className="pointer-events-none absolute left-0 top-0 overflow-visible"
          width={trackWidth}
          height={computed.height}
          aria-hidden="true"
        >
          <MapArrowMarkers inId={arrowInId} weakId={arrowWeakId} outId={arrowOutId} />
          {computed.layoutEdges.map((item) => {
            const source = motion.points.get(item.edge.source)
            const target = motion.points.get(item.edge.target)
            if (!source || !target) return null
            const isActive = item.kind === "in" || item.kind === "weak" || item.kind === "out"
            const markerEnd =
              item.kind === "in"
                ? `url(#${arrowInId})`
                : item.kind === "weak"
                  ? `url(#${arrowWeakId})`
                  : item.kind === "out"
                    ? `url(#${arrowOutId})`
                    : undefined
            const startPadding = 2
            const endPadding =
              item.kind === "in" || item.kind === "weak"
                ? 8.5
                : item.kind === "out"
                  ? 8
                  : 2
            const d = edgePath(source, target, {
              columnSpan: item.columnSpan,
              arcDirection: item.arcDirection,
              viaY: item.viaY,
              sourceOffsetY: item.sourceOffsetY,
              targetOffsetY: item.targetOffsetY,
              startPadding,
              endPadding,
            })
            return (
              <path
                key={edgeKey(item.edge)}
                d={d}
                fill="none"
                strokeLinecap={isActive ? "butt" : "round"}
                markerEnd={markerEnd}
                style={{ transition: EDGE_STYLE_TRANSITION }}
                className={cn(
                  "motion-reduce:!transition-none",
                  item.kind === "in" && "stroke-sea",
                  item.kind === "weak" && "map-edge-flow stroke-ember",
                  item.kind === "out" && "stroke-sea/70",
                  item.kind === "dim" && "stroke-ink-disabled/20",
                  item.kind === "plain" && "stroke-ink-disabled/30",
                )}
                strokeWidth={
                  item.kind === "in" || item.kind === "weak"
                    ? 1.5
                    : item.kind === "out"
                      ? 1.35
                      : item.kind === "dim"
                        ? 0.95
                        : 1.05
                }
                strokeDasharray={item.kind === "weak" ? "4.5 3.5" : undefined}
              />
            )
          })}
        </svg>

        {/* 阶段列标题：焦点列轻胶囊清透抬头，其余无框静默排版 */}
        {computed.columnMeta.map(({ column, center, hasSelected, hasHero, masteredCount }) => (
          <div
            key={`col-${column.number}`}
            className="pointer-events-none absolute top-4 flex -translate-x-1/2 items-center justify-center"
            style={{ left: center }}
          >
            <span
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full transition-colors duration-200",
                hasSelected
                  ? "border border-line-light bg-surface px-2.5 py-0.5 shadow-xs"
                  : "px-1.5 py-0.5",
              )}
            >
              <span
                className={cn(
                  "text-[11px] tracking-wide",
                  hasSelected ? "font-semibold text-sea" : "font-medium text-ink-disabled",
                )}
              >
                阶段 {column.number}
              </span>
              {!compact && (
                <span
                  className={cn(
                    "text-[10px] tabular-nums",
                    hasHero ? "font-medium text-sea/85" : "text-ink-disabled/75",
                  )}
                >
                  {hasHero ? "下一步" : `${masteredCount}/${column.all.length}`}
                </span>
              )}
            </span>
          </div>
        ))}

        {/* 同心 14px 清透微浮节点容器（外层定位、内层悬停轻抬与按压微动效） */}
        {computed.nodes.map((item) => {
          const point = motion.points.get(item.point.id)
          const pose = point
            ? nodePose(point, cardWidth)
            : { left: item.x - cardHalfW, top: item.y - cardHalfH }
          const entered = motion.enteredIds.has(item.point.id)
          const status = item.status
          const pct = Math.max(0, Math.min(100, Math.round((item.point.mastery ?? 0) * 100)))

          return (
            <button
              key={item.point.id}
              type="button"
              data-point={item.point.id}
              aria-label={nodeName(item.point.name)}
              aria-pressed={item.selected}
              title={`${nodeName(item.point.name)} · ${status === "unseen" ? labels.unseen : `${percent(item.point.mastery)} ${labels[status]}`}`}
              onClick={() => onSelect(item.point.id)}
              className={cn(
                "group absolute text-left will-change-transform focus-ring motion-reduce:!transition-none",
                compact ? "rounded-[12px]" : "rounded-workspace",
                !entered && "opacity-0",
              )}
              style={{
                left: 0,
                top: 0,
                width: cardWidth,
                minHeight: cardHalfH * 2,
                transform: `translate3d(${pose.left}px, ${pose.top}px, 0)`,
                transition: NODE_FADE,
              }}
            >
              <div
                className={cn(
                  "relative flex h-full w-full flex-col justify-center border transition-[transform,box-shadow,border-color,background-color] duration-180 ease-out-snappy group-active:scale-[0.985] motion-reduce:transition-none motion-reduce:group-active:scale-100",
                  compact ? "min-h-[48px] rounded-[12px] px-2 py-2" : "min-h-[58px] rounded-workspace px-2.5 py-2.5",
                  item.selected
                    ? cn(
                        "bg-surface shadow-md ring-1",
                        status === "risk"
                          ? "border-ember/40 ring-ember/15"
                          : "border-sea/45 ring-sea/15",
                      )
                    : status === "unseen"
                      ? "border-line-light/75 bg-paper-2/70 can-hover:group-hover:-translate-y-[1px] can-hover:group-hover:border-line can-hover:group-hover:bg-surface can-hover:group-hover:shadow-xs"
                      : item.dim
                        ? "border-line-light/80 bg-surface can-hover:group-hover:-translate-y-[1px] can-hover:group-hover:border-line can-hover:group-hover:shadow-xs"
                        : "border-line-light bg-surface shadow-xs can-hover:group-hover:-translate-y-[1.5px] can-hover:group-hover:border-line can-hover:group-hover:shadow-sm",
                )}
              >
                <div
                  className={cn(
                    "flex flex-col transition-opacity duration-[160ms] ease-out-snappy",
                    compact ? "gap-1.5" : "gap-2",
                    item.dim && "opacity-55 can-hover:group-hover:opacity-100 group-focus-visible:opacity-100",
                  )}
                >
                  {/* 顶行：哑光语义圆点 + 清晰知识点标题 */}
                  <div className="flex items-center gap-1.5">
                    <StatusDot status={status} size="sm" />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate tracking-[-0.01em] leading-snug",
                        compact ? "text-[10.5px]" : "text-[11.5px]",
                        item.selected
                          ? "font-semibold text-ink"
                          : status === "unseen"
                            ? "font-normal text-ink-disabled"
                            : "font-medium text-ink",
                      )}
                    >
                      {nodeName(item.point.name)}
                    </span>
                  </div>

                  {/* 底行：圆润细进度条 + 右对齐等宽数字 */}
                  {status === "unseen" ? (
                    <div className={cn("pl-[13px] leading-none text-ink-disabled/80", compact ? "text-[9.5px]" : "text-[10.5px]")}>
                      未开始
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pl-[13px]">
                      <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-paper-deep/80">
                        <div
                          className={cn("h-full rounded-full transition-[width] duration-300 ease-fluid", statusBarClass(status))}
                          style={{ width: `${Math.max(pct, 6)}%` }}
                        />
                      </div>
                      <span
                        className={cn(
                          "shrink-0 leading-none tabular-nums",
                          compact ? "text-[9.5px]" : "text-[10.5px]",
                          status === "risk" ? "font-semibold text-ember" : "font-medium text-ink-soft",
                        )}
                      >
                        {percent(item.point.mastery)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </button>
          )
        })}

        {/* 列溢出「+N 个」入口 */}
        {motion.overflows.map((item) => (
          <div
            key={`more-${item.stage}`}
            className="absolute flex justify-center motion-reduce:!transition-none"
            style={{
              left: 0,
              top: 0,
              width: cardWidth,
              transform: `translate3d(${item.left}px, ${item.top}px, 0)`,
            }}
          >
            <button
              type="button"
              aria-label={`查看阶段 ${item.stage} 全部知识点（还有 ${item.hidden} 个）`}
              onClick={() => onOpenStage(item.stage)}
              className="group -my-1.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full focus-ring md:[@media(pointer:fine)]:min-h-8"
            >
              <span className="inline-flex h-7 items-center rounded-full border border-line bg-surface/95 px-2.5 text-[11px] font-medium text-ink-soft shadow-xs transition-colors can-hover:group-hover:border-sea/45 can-hover:group-hover:text-sea">
                +{item.hidden} 个
              </span>
            </button>
          </div>
        ))}
      </div>

      {/* 桌面端左下角悬浮轻图例胶囊 */}
      {!compact && columns.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[2] hidden max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3.5 gap-y-1 rounded-full border border-line-light bg-surface/95 px-3 py-1.5 text-[11px] text-ink-disabled shadow-xs md:flex">
          <MapLegendItems />
        </div>
      )}

      {/* 左右滑出边界微淡提示 */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 z-[2] w-6 bg-gradient-to-r from-surface to-transparent transition-opacity duration-200",
          canPrev ? "opacity-100" : "opacity-0",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 z-[2] w-6 bg-gradient-to-l from-surface to-transparent transition-opacity duration-200",
          canNext ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  )
}

/** 阶段内全部知识点 / 查找弹窗里使用的 L2 发丝线列表行。 */
export function PickerNodeRow({
  point,
  active,
  hero,
  onSelect,
}: {
  point: Point
  active?: boolean
  hero?: boolean
  onSelect: (id: string) => void
}) {
  const status = classify(point)
  return (
    <button
      type="button"
      onClick={() => onSelect(point.id)}
      className={cn(
        "flex min-h-[48px] w-full items-center gap-3 rounded-sm px-2.5 py-2 text-left transition-colors duration-[140ms] ease-out-snappy can-hover:hover:bg-hover-soft focus-ring",
        active && "bg-sea-subtle/60",
      )}
    >
      <StatusDot status={status} size="md" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cn("truncate text-[14px] font-medium", active ? "text-sea" : "text-ink")}>
            {nodeName(point.name)}
          </span>
          {hero && (
            <span className="shrink-0 rounded-full bg-sea-subtle px-1.5 py-px text-[10px] font-medium text-sea">
              下一步
            </span>
          )}
        </div>
        <div className="mt-0.5 text-[12px] tabular-nums text-ink-disabled">
          {status === "unseen" ? labels.unseen : `${percent(point.mastery)} · ${labels[status]}`}
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-ink-disabled" aria-hidden="true" />
    </button>
  )
}
