import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { ChevronRight, CircleHelp, Maximize2, Minimize2, Network, Search, Waypoints } from "lucide-react"
import { useUI } from "@/context/UIContext"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { BottomSheet } from "@/components/ui/bottom-sheet"
import { SearchInput } from "@/components/ui/search-input"
import { SegmentedTabs } from "@/components/ui/segmented-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import type { TagStats } from "@/types"
import { NodeDetailPanel } from "./NodeDetailPanel"
import { RelationStarCanvas } from "./RelationStarCanvas"
import { classify, domainName, domainOfId, labels, nodeName, percent, type GraphViewMode, type Point, type Status } from "./types"
import { stageLayout } from "./stageLayout"
import { buildStageWindow, computeVisibleStageCount } from "./mapMotion"
import {
  MapLegendItems,
  PickerNodeRow,
  StageCanvas,
  StageRail,
  StatusDot,
  rowHeight,
  type Layout,
} from "./KnowledgePaths"
import type { Diagnosis } from "./useCognitiveDiagnosis"

function subscribe(change: () => void) {
  window.addEventListener("resize", change)
  return () => window.removeEventListener("resize", change)
}

export function useWidth() {
  return useSyncExternalStore(subscribe, () => window.innerWidth)
}

export const detailMode = (width: number, tinaOpen: boolean) =>
  width < 768 ? "bottom" : width < 1280 || tinaOpen ? "sheet" : "rail"

type Filter = Status | "all"

function StatusFilter({ value, change }: { value: Filter; change: (value: Filter) => void }) {
  return (
    <Select value={value} onValueChange={(v) => change(v as Filter)}>
      <SelectTrigger className="h-8 w-[108px] text-[12.5px] max-md:min-h-11 max-md:w-auto" aria-label="按掌握状态筛选">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="z-[60]">
        {Object.entries({ all: "全部状态", ...labels }).map(([id, label]) => (
          <SelectItem className="max-md:min-h-11" key={id} value={id}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Overlay({
  open,
  mobile,
  title,
  close,
  children,
}: {
  open: boolean
  mobile: boolean
  title: string
  close: () => void
  children: ReactNode
}) {
  return mobile ? (
    <BottomSheet open={open} title={title} onClose={close}>
      {children}
    </BottomSheet>
  ) : (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <SheetContent
        aria-describedby={undefined}
        className="gap-0 [animation-timing-function:var(--ease-fluid)] data-[state=open]:[animation-duration:var(--dur-sheet-open)] data-[state=closed]:[animation-duration:var(--dur-sheet-close)] motion-reduce:!animate-page-tab"
      >
        <SheetTitle className="border-b border-line-light px-4 py-3 text-[15px] font-semibold">{title}</SheetTitle>
        <div className="overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

function PointPicker({
  columns,
  activeId,
  heroId,
  select,
}: Pick<Layout, "columns"> & {
  activeId?: string
  heroId?: string
  select: (id: string) => void
}) {
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const query = q.trim().toLowerCase()
  const groups = columns
    .map((c) => ({
      ...c,
      all: c.all.filter(
        (n) => n.name.toLowerCase().includes(query) && (filter === "all" || classify(n) === filter),
      ),
    }))
    .filter((c) => c.all.length)

  return (
    <div className="pb-6 md:px-4">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line-light bg-surface-elevated py-3 md:bg-surface">
        <div className="min-w-0 flex-1 [&>div]:w-full">
          <SearchInput
            aria-label="搜索知识点"
            placeholder="搜索知识点"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <StatusFilter value={filter} change={setFilter} />
      </div>
      {groups.map((c) => (
        <section key={c.number} className="mt-4">
          <h3 className="mb-1 px-2 text-caption font-medium text-ink-disabled">
            阶段 {c.number} · {c.all.length} 个
          </h3>
          <div className="divide-y divide-line-light border-y border-line-light">
            {c.all.map((n) => (
              <PickerNodeRow
                key={n.id}
                point={n}
                active={n.id === activeId}
                hero={n.id === heroId}
                onSelect={select}
              />
            ))}
          </div>
        </section>
      ))}
      {!groups.length && (
        <div className="py-8 text-center">
          <Button
            variant="ghost"
            onClick={() => {
              setQ("")
              setFilter("all")
            }}
          >
            没有找到匹配的知识点 · 清空筛选
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * 知识地图工作区（DESIGN.md 模板 C/D 无框 L1 连续纸面）：
 * - 统一承载「先修图」（按先修阶段分层）与「关系图谱」（Obsidian 式力导向星图）；
 * - 工具条与右侧 1px 细线详情栏常驻不动，仅画布区按静水流体 150ms 柔和切换；
 * - 同一开关位随视图智能切换：先修图「仅看已学」↔ 关系图谱「显示相邻未学」。
 */
export function KnowledgeMapView({ d, tags }: { d: Diagnosis; tags: TagStats[] }) {
  const { tinaOpen } = useUI()
  const width = useWidth()
  const [full, setFull] = useState(false)
  const mode = detailMode(width, tinaOpen || full)
  const mobile = mode === "bottom"
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [picker, setPicker] = useState<number | "all">()
  const [cursor, setCursor] = useState<string>()
  const [activeStageIdx, setActiveStageIdx] = useState(0)
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const canvasBoxRef = useRef<HTMLDivElement>(null)

  const graphView: GraphViewMode = d.graphView ?? "stages"
  const isStar = graphView === "star"
  const prevGraphViewRef = useRef(graphView)
  const [animateCanvasSwap, setAnimateCanvasSwap] = useState(false)
  useEffect(() => {
    if (prevGraphViewRef.current !== graphView) {
      prevGraphViewRef.current = graphView
      setAnimateCanvasSwap(true)
    }
  }, [graphView])
  const requested = d.params.get("node") || undefined
  const hero = d.graph.next_nodes?.[0]?.id
  const focusCandidate = requested ?? cursor ?? hero

  useEffect(() => {
    const el = canvasBoxRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const update = () => setCanvasSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mode, full, graphView])

  const maxPerCol = Math.max(
    2,
    Math.min(5, Math.floor((Math.max(canvasSize.height, mobile ? 340 : 420) - 96) / rowHeight)),
  )

  const layout = stageLayout(
    d.graph,
    d.onlyVisited,
    mobile ? "" : q,
    mobile ? "all" : filter,
    focusCandidate,
    maxPerCol,
  )
  const { columns } = layout
  const stagePoints = columns.flatMap((c) => c.all)

  // 关系图谱（星图）按当前搜索词与状态筛选过滤
  const starFiltered = useMemo(() => {
    const rawNodes = d.footprint?.nodes ?? []
    const rawEdges = d.footprint?.edges ?? []
    const keyword = (mobile ? "" : q).trim().toLowerCase()
    const statusFilter = mobile ? "all" : filter
    const nodes = rawNodes.filter((n) => {
      if (keyword && !nodeName(n.name).toLowerCase().includes(keyword) && !domainName(n.domain, n.domain_label).toLowerCase().includes(keyword)) {
        return false
      }
      if (statusFilter !== "all" && classify(n) !== statusFilter) return false
      return true
    })
    const ids = new Set(nodes.map((n) => n.id))
    const edges = rawEdges.filter((e) => ids.has(e.source) && ids.has(e.target))
    return { nodes, edges }
  }, [d.footprint, mobile, q, filter])

  const activePool: Point[] = isStar ? starFiltered.nodes : stagePoints
  const requestedFallback: Point | undefined = requested
    ? d.footprint?.nodes.find((n) => n.id === requested) ??
      d.graph.nodes.find((n) => n.id === requested) ??
      { id: requested, name: nodeName(requested), mastery: null, visited: false, status: "unseen" }
    : undefined
  const focusPoint =
    activePool.find((n) => n.id === requested) ??
    requestedFallback ??
    activePool.find((n) => n.id === cursor) ??
    activePool.find((n) => n.id === hero) ??
    activePool[0]
  const activeId = focusPoint?.id
  const overlaySelected = requested ? activePool.find((n) => n.id === requested) ?? requestedFallback : undefined

  const activePointStageIdx = activeId
    ? Math.max(
        0,
        columns.findIndex((c) => c.all.some((n) => n.id === activeId)),
      )
    : 0

  useEffect(() => {
    if (columns.length === 0) return
    setActiveStageIdx((prev) => {
      if (activeId) {
        const idx = columns.findIndex((c) => c.all.some((n) => n.id === activeId))
        if (idx >= 0) return idx
      }
      return Math.max(0, Math.min(columns.length - 1, prev))
    })
  }, [activeId, columns])

  const clampedStageIdx = Math.max(0, Math.min(Math.max(0, columns.length - 1), activeStageIdx))
  const measuredW = canvasSize.width || (mobile ? Math.max(320, width) : Math.max(600, width - (mode === "rail" ? 560 : 280)))
  const maxVisibleStages = computeVisibleStageCount(measuredW, mobile)
  const stageWindow = buildStageWindow(columns.length, clampedStageIdx, maxVisibleStages)

  const openDetail = (id: string) => {
    setCursor(id)
    const targetDomain = domainOfId(id, d.domain)
    const patch: Record<string, string | undefined> = { node: id }
    if (isStar) {
      if (!starFiltered.nodes.some((n) => n.id === id)) {
        if (q || filter !== "all") {
          setQ("")
          setFilter("all")
        }
        if (!d.footprint?.nodes.some((n) => n.id === id)) {
          patch.frontier = "1"
        }
        if (d.starDomain && targetDomain && targetDomain !== d.starDomain) {
          patch.domain = undefined
        }
      }
    } else {
      const idx = columns.findIndex((c) => c.all.some((n) => n.id === id))
      if (idx >= 0) {
        setActiveStageIdx(idx)
      } else {
        if (q || filter !== "all") {
          setQ("")
          setFilter("all")
        }
        if (d.onlyVisited) patch.onlyVisited = undefined
        if (targetDomain && targetDomain !== d.domain) patch.domain = targetDomain
      }
    }
    d.change(patch)
  }

  const handleNodeTap = (id: string) => {
    setCursor(id)
    const idx = columns.findIndex((c) => c.all.some((n) => n.id === id))
    if (idx >= 0) setActiveStageIdx(idx)
    if (mode === "rail") {
      d.change({ node: id })
    } else if (mobile) {
      if (id === activeId) d.change({ node: id })
    } else {
      d.change({ node: id })
    }
  }

  const closeDetail = () => d.change({ node: undefined })

  const jumpStage = (index: number) => {
    const clamped = Math.max(0, Math.min(columns.length - 1, index))
    setActiveStageIdx(clamped)
    const col = columns[clamped]
    if (col && (!activeId || !col.all.some((n) => n.id === activeId))) {
      const nextPoint = col.all.find((n) => n.id === hero) ?? col.shown[0] ?? col.all[0]
      if (nextPoint) {
        setCursor(nextPoint.id)
        if (mode === "rail") d.change({ node: nextPoint.id })
      }
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (picker !== undefined) {
          setPicker(undefined)
          return
        }
        if (full) {
          setFull(false)
          return
        }
        if (mode !== "rail" && requested) closeDetail()
        return
      }
      if (picker !== undefined || isStar) return
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      const tag = document.activeElement?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
      const dir = e.key === "ArrowLeft" ? -1 : 1
      setActiveStageIdx((cur) => Math.max(0, Math.min(Math.max(0, columns.length - 1), cur + dir)))
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [columns.length, full, isStar, mode, picker, requested])

  const visited = d.graph.nodes.filter((n) => classify(n) !== "unseen").length
  const total = d.graph.nodes.length
  const starVisitedTotal = (d.footprint?.nodes ?? []).filter((n) => classify(n) !== "unseen").length
  const pickerColumns = useMemo(() => {
    if (picker !== "all") return columns.filter((c) => c.number === picker)
    if (!isStar) return columns
    const byDomain = new Map<string, Point[]>()
    for (const node of d.footprint?.nodes ?? []) {
      const dom = node.domain || domainOfId(node.id, d.domain)
      const list = byDomain.get(dom) ?? []
      list.push(node)
      byDomain.set(dom, list)
    }
    return [...byDomain.values()].map((all, index) => ({ number: index + 1, all, shown: all }))
  }, [columns, d.domain, d.footprint, isStar, picker])
  const focusStageNumber =
    !isStar && activeId && columns.some((c) => c.all.some((n) => n.id === activeId))
      ? columns[activePointStageIdx]?.number
      : undefined
  const focusStatus = focusPoint ? classify(focusPoint) : undefined
  const focusDomain =
    focusPoint && "domain" in focusPoint && typeof focusPoint.domain === "string"
      ? focusPoint.domain
      : focusPoint
        ? domainOfId(focusPoint.id, d.domain)
        : d.domain
  const hasFilter = Boolean(q.trim() || filter !== "all")

  const switchGraphView = (next: string) => {
    const nextView: GraphViewMode = next === "star" ? "star" : "stages"
    d.change({
      view: nextView === "star" ? "star" : undefined,
      // 切到关系图谱默认开放全学科跨学科视图；切回先修图时自动对齐当前选中节点所属学科
      domain: nextView === "star" ? undefined : focusDomain || d.domain || undefined,
    })
  }

  const emptyStageState = (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {d.graphLoading ? (
        <div className="flex items-center gap-2 text-[13.5px] text-ink-soft">
          <Spinner />
          正在读取知识地图…
        </div>
      ) : (
        <>
          <p className="text-[14px] text-ink-soft">
            {d.graph.nodes.length === 0
              ? d.graphError
                ? "知识地图暂时没拉取出来，再试一次就好。"
                : "这个学科暂时还没有先修知识图谱。"
              : d.onlyVisited && !hasFilter
                ? "当前学科还没有已接触的知识点。"
                : "当前筛选条件下没有匹配的知识点。"}
          </p>
          {d.graph.nodes.length === 0 && d.graphError && (
            <Button variant="secondary" size="sm" onClick={() => void d.refresh()}>
              重新加载
            </Button>
          )}
          {d.graph.nodes.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setQ("")
                setFilter("all")
                if (d.onlyVisited) d.change({ onlyVisited: undefined })
              }}
            >
              {d.onlyVisited && !hasFilter ? "显示全部节点" : "清空筛选"}
            </Button>
          )}
        </>
      )}
    </div>
  )

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col bg-surface",
        full && "fixed inset-0 z-50 bg-surface",
      )}
    >
      {/* 紧凑单行工具条：左侧筛选 + 随视图复用开关位，右侧图谱双视图胶囊 + 计数 + 全屏 */}
      <div className="flex min-h-[44px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-light px-3 py-1.5 md:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {mobile ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              shape="pill"
              className="min-h-11 shrink-0"
              onClick={() => setPicker("all")}
            >
              <Search className="size-3.5" aria-hidden="true" />
              查找
            </Button>
          ) : (
            <>
              <div className="w-[184px] shrink-0 [&>div]:w-full [&_input]:h-8 [&_input]:text-[12.5px]">
                <SearchInput
                  aria-label="搜索知识点"
                  placeholder="搜索知识点…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <StatusFilter value={filter} change={setFilter} />
            </>
          )}

          {/* 同一开关位按视图智能切换：先修图「仅看已学」↔ 关系图谱「显示相邻未学」 */}
          {isStar ? (
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[12.5px] text-ink-soft select-none">
              <Switch
                checked={Boolean(d.showFrontier)}
                onCheckedChange={(v) => d.change({ frontier: v ? "1" : undefined })}
                aria-label="显示相邻未学"
              />
              <span>显示相邻未学</span>
            </label>
          ) : (
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[12.5px] text-ink-soft select-none">
              <Switch
                checked={d.onlyVisited}
                onCheckedChange={(v) => d.change({ onlyVisited: v ? "1" : undefined })}
                aria-label="仅看已学"
              />
              <span>仅看已学</span>
            </label>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!mobile && !isStar && total > 0 && (
            <span className="hidden text-[12px] tabular-nums text-ink-disabled lg:inline">
              已接触 <b className="font-medium text-ink-soft">{visited}</b> / {total}
            </span>
          )}
          {!mobile && isStar && starVisitedTotal > 0 && (
            <span className="hidden text-[12px] tabular-nums text-ink-disabled lg:inline">
              已点亮 <b className="font-medium text-ink-soft">{starVisitedTotal}</b> 个节点
            </span>
          )}

          <SegmentedTabs
            size="sm"
            className="max-md:[&_button]:min-h-11"
            value={graphView}
            onChange={switchGraphView}
            tabs={[
              { value: "stages", label: "先修图", icon: Waypoints },
              { value: "star", label: "关系图谱", icon: Network },
            ]}
          />

          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="查看图谱说明与图例"
                title="图谱说明与图例"
              >
                <CircleHelp className="size-4" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-2.5 p-3 text-[12px] leading-relaxed text-ink-soft">
              <p>
                {isStar
                  ? "关系图谱展示你已接触知识点之间的真实关联（支持跨学科连线）；节点越大表示连接越密，可拖拽、缩放或打开「显示相邻未学」探索相邻待学知识点。"
                  : "先修图按知识点之间的前置依赖从左到右分层（不等于教材章节），越靠左越基础，越靠右越进阶。"}
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5 border-t border-line-light pt-2 text-[11.5px] text-ink-soft">
                <MapLegendItems />
              </div>
            </PopoverContent>
          </Popover>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={full ? "退出全屏" : "全屏"}
            title={full ? "退出全屏" : "全屏查看"}
            onClick={() => setFull((v) => !v)}
          >
            {full ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
          </Button>
        </div>
      </div>

      {/* 阶段进度轴仅在「先修图」展示；切到「关系图谱」时收起，释放完整画布纵高 */}
      {!isStar && columns.length > 0 && (
        <StageRail
          columns={columns}
          window={stageWindow}
          activeIndex={clampedStageIdx}
          heroId={hero}
          onStageChange={jumpStage}
        />
      )}

      {/* 主画布 + 右侧 1px 细线常驻详情栏（切换先修图/关系图谱时右栏纹丝不动） */}
      <div className="flex min-h-0 flex-1">
        <div ref={canvasBoxRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div key={graphView} className={cn("flex min-h-0 flex-1 flex-col", animateCanvasSwap && "animate-page-tab")}>
            {isStar ? (
              <RelationStarCanvas
                nodes={starFiltered.nodes}
                edges={starFiltered.edges}
                loading={d.footprintLoading}
                hasFilter={hasFilter}
                selectedId={activeId}
                heroId={hero}
                compact={mobile}
                isCrossDomainScope={!d.starDomain}
                showFrontier={Boolean(d.showFrontier)}
                includeCross={d.includeCross !== false}
                onIncludeCrossChange={(v) => d.change({ cross: v ? undefined : "0" })}
                onToggleFrontier={(v) => d.change({ frontier: v ? "1" : undefined })}
                onSelect={handleNodeTap}
                onSwitchToStages={() => switchGraphView("stages")}
                onClearFilter={() => {
                  setQ("")
                  setFilter("all")
                }}
              />
            ) : columns.length === 0 ? (
              emptyStageState
            ) : (
              <StageCanvas
                columns={columns}
                edges={layout.edges}
                window={stageWindow}
                activeIndex={clampedStageIdx}
                selectedId={activeId}
                heroId={hero}
                compact={mobile}
                onSelect={handleNodeTap}
                onStageChange={jumpStage}
                onOpenStage={(stageNumber) => setPicker(stageNumber)}
              />
            )}
          </div>

          {/* 手机端底部焦点操作条（两种图谱统一复用） */}
          {mobile && focusPoint && focusStatus && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line-light bg-surface px-3.5 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <StatusDot status={focusStatus} size="md" />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-medium text-ink">{nodeName(focusPoint.name)}</div>
                  <div className="text-[11.5px] tabular-nums text-ink-disabled">
                    {focusStageNumber ? `阶段 ${focusStageNumber} · ` : ""}
                    {focusStatus === "unseen" ? labels.unseen : `${percent(focusPoint.mastery)} · ${labels[focusStatus]}`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openDetail(focusPoint.id)}
                className="inline-flex min-h-10 shrink-0 items-center gap-0.5 rounded-full bg-sea-subtle px-3.5 text-[13px] font-medium text-sea transition-transform active:scale-[0.97] focus-ring"
              >
                <span>查看详情</span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* 桌面宽屏右侧 1px 细线常驻详情栏（去重栏头，直出节点内容） */}
        {mode === "rail" && focusPoint && (
          <aside
            aria-label="知识点详情"
            className="flex w-[304px] shrink-0 flex-col border-l border-line-light bg-surface"
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <NodeDetailPanel
                point={focusPoint}
                domain={focusDomain}
                d={d}
                tags={tags}
                stage={focusStageNumber}
                select={openDetail}
                onAsk={() => {}}
              />
            </div>
          </aside>
        )}
      </div>

      {/* 平板 / 窄屏 / 手机端节点详情抽屉 */}
      {mode !== "rail" && (
        <Overlay
          open={Boolean(overlaySelected)}
          mobile={mobile}
          title={overlaySelected ? nodeName(overlaySelected.name) : "知识点详情"}
          close={closeDetail}
        >
          {overlaySelected && (
            <NodeDetailPanel
              point={overlaySelected}
              domain={
                "domain" in overlaySelected && typeof overlaySelected.domain === "string"
                  ? overlaySelected.domain
                  : domainOfId(overlaySelected.id, d.domain)
              }
              d={d}
              tags={tags}
              stage={
                !isStar
                  ? columns.find((c) => c.all.some((n) => n.id === overlaySelected.id))?.number
                  : undefined
              }
              select={openDetail}
              onAsk={closeDetail}
            />
          )}
        </Overlay>
      )}

      {/* 查找 / 阶段全部知识点弹层 */}
      <Overlay
        open={picker !== undefined}
        mobile={mobile}
        title={picker === "all" ? "查找知识点" : `阶段 ${picker} 全部知识点`}
        close={() => setPicker(undefined)}
      >
        {picker !== undefined && (
          <PointPicker
            columns={pickerColumns}
            activeId={activeId}
            heroId={hero}
            select={(id) => {
              setPicker(undefined)
              openDetail(id)
            }}
          />
        )}
      </Overlay>
    </div>
  )
}
