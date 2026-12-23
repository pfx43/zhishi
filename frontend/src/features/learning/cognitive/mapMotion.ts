import { useEffect, useRef, useState } from "react"

/** 对齐 DESIGN.md --ease-fluid：cubic-bezier(0.32, 0.72, 0, 1) */
export const MAP_EASE_CSS = "cubic-bezier(0.32, 0.72, 0, 1)"
export const MAP_DURATION_MS = 460

export type MapPoint = {
  x: number
  y: number
  r: number
  /** 卡片式节点垂直半高（缺省时回退为 r，兼容圆形节点） */
  ry?: number
}

export type MapPose = {
  left: number
  top: number
}

export type MapOverflowTarget = {
  stage: number
  hidden: number
  left: number
  top: number
}

export type StageWindow = {
  start: number
  end: number
  visibleCount: number
}

const P1X = 0.32
const P1Y = 0.72
const P2X = 0
const P2Y = 1

function sampleBezier(a: number, b: number, t: number) {
  const rest = 1 - t
  return 3 * rest * rest * t * a + 3 * rest * t * t * b + t * t * t
}

function sampleBezierDerivative(a: number, b: number, t: number) {
  const rest = 1 - t
  return 3 * rest * rest * a + 6 * rest * t * (b - a) + 3 * t * t * (1 - b)
}

export function mapEase(progress: number): number {
  const x = Math.min(1, Math.max(0, progress))
  if (x <= 0) return 0
  if (x >= 1) return 1
  let guess = x
  for (let i = 0; i < 8; i += 1) {
    const current = sampleBezier(P1X, P2X, guess)
    const derivative = sampleBezierDerivative(P1X, P2X, guess)
    if (Math.abs(derivative) < 1e-6) break
    guess = Math.min(1, Math.max(0, guess - (current - x) / derivative))
  }
  return sampleBezier(P1Y, P2Y, guess)
}

function lerp(from: number, to: number, t: number) {
  return from + (to - from) * t
}

/** 根据画布可用宽度计算完整可容纳的阶段列数，杜绝右侧截断半个节点。 */
export function computeVisibleStageCount(width: number, compact: boolean): number {
  if (width <= 0) return compact ? 2 : 4
  const padX = compact ? 12 : 20
  const minCol = compact ? 116 : 156
  const usable = Math.max(0, width - padX * 2)
  const cap = compact ? 3 : 5
  return Math.max(2, Math.min(cap, Math.floor(usable / minCol)))
}

/** 将激活阶段尽量保持在可视窗口居中位置。 */
export function buildStageWindow(total: number, activeIndex: number, maxVisible: number): StageWindow {
  if (total <= 0) return { start: 0, end: -1, visibleCount: 0 }
  const visibleCount = Math.min(total, Math.max(1, maxVisible))
  const clamped = Math.max(0, Math.min(total - 1, activeIndex))
  const half = Math.floor(visibleCount / 2)
  let start = clamped - half
  if (start < 0) start = 0
  if (start + visibleCount > total) start = Math.max(0, total - visibleCount)
  return { start, end: start + visibleCount - 1, visibleCount }
}

export type EdgePathOptions = {
  /** 跨越的阶段列数（相邻列为 1，跨过中间列时 >= 2）。 */
  columnSpan?: number
  /** 跨列拱弧方向：-1 向上绕行，1 向下绕行（未指定 viaY 时使用）。 */
  arcDirection?: -1 | 1
  /** 跨列穿行安全走廊 Y 坐标（避开中间列卡片，零穿切）。 */
  viaY?: number
  /** 源节点右侧端口垂直偏移（多条出边分流，避免叠线）。 */
  sourceOffsetY?: number
  /** 目标节点左侧端口垂直偏移（多条入边分流，避免箭头重叠）。 */
  targetOffsetY?: number
  /** 起点与源节点右边缘的间距。 */
  startPadding?: number
  /** 终点与目标节点左边缘的间距（给箭头留出落点）。 */
  endPadding?: number
}

export function edgePath(source: MapPoint, target: MapPoint, options?: EdgePathOptions) {
  const x1 = round1(source.x + source.r + (options?.startPadding ?? 2))
  const x2 = round1(target.x - target.r - (options?.endPadding ?? 2))
  const y1 = round1(source.y + (options?.sourceOffsetY ?? 0))
  const y2 = round1(target.y + (options?.targetOffsetY ?? 0))
  const span = x2 - x1
  const dy = y2 - y1
  const columnSpan = options?.columnSpan ?? 1

  if (columnSpan <= 1 || span <= 12) {
    // 极简自然缓弧：张力克制（0.38），顺势舒展无生硬 S 折角，箭头与曲线自然顺接
    const c = round1(Math.max(4, span * 0.38))
    const cp1y = round1(y1 + dy * 0.18)
    const cp2y = round1(y2 - dy * 0.14)
    return `M ${x1} ${y1} C ${round1(x1 + c)} ${cp1y}, ${round1(x2 - c)} ${cp2y}, ${x2} ${y2}`
  }

  // 跨列单段三次贝塞尔精准穿廊：在 t=0.5 严格经过 (midX, viaY)，低倾角缓穿中间列不擦角
  const direction = options?.arcDirection ?? -1
  const fallbackAnchor = direction < 0 ? Math.min(y1, y2) : Math.max(y1, y2)
  const rawViaY = options?.viaY ?? fallbackAnchor + Math.min(76, 38 + (columnSpan - 1) * 14) * direction
  const isMonotonic = rawViaY >= Math.min(y1, y2) - 4 && rawViaY <= Math.max(y1, y2) + 4
  // 上行时走廊略向下偏移、下行时略向上偏移，防止曲线在 t=0.68 处擦碰中间列卡片外角
  const viaY = round1(rawViaY + (isMonotonic ? clampNum(-dy * 0.08, -7, 7) : 0))
  const midAvgY = (y1 + y2) / 2
  const cpCenterY = (4 * viaY - midAvgY) / 3
  const tilt = clampNum(dy * (isMonotonic ? 0.12 : 0.08), -32, 32)
  const c = round1(span * 0.38)
  const cp1y = round1(cpCenterY - tilt)
  const cp2y = round1(cpCenterY + tilt)
  return `M ${x1} ${y1} C ${round1(x1 + c)} ${cp1y}, ${round1(x2 - c)} ${cp2y}, ${x2} ${y2}`
}

function clampNum(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

function round1(v: number) {
  return Math.round(v * 10) / 10
}

export function nodePose(point: MapPoint, nodeWidth: number): MapPose {
  return { left: point.x - nodeWidth / 2, top: point.y - (point.ry ?? point.r) }
}

function clonePoints(points: ReadonlyMap<string, MapPoint>) {
  return new Map([...points.entries()].map(([id, point]) => [id, { ...point }]))
}

function clonePoses(poses: ReadonlyMap<number, MapPose>) {
  return new Map([...poses.entries()].map(([id, pose]) => [id, { ...pose }]))
}

function interpolatePoints(from: ReadonlyMap<string, MapPoint>, to: ReadonlyMap<string, MapPoint>, t: number) {
  const next = new Map<string, MapPoint>()
  to.forEach((target, id) => {
    const start = from.get(id)
    if (!start) {
      next.set(id, { ...target })
      return
    }
    const startRy = start.ry ?? start.r
    const targetRy = target.ry ?? target.r
    next.set(id, {
      x: lerp(start.x, target.x, t),
      y: lerp(start.y, target.y, t),
      r: lerp(start.r, target.r, t),
      ...(target.ry != null || start.ry != null ? { ry: lerp(startRy, targetRy, t) } : {}),
    })
  })
  return next
}

function interpolatePoses(from: ReadonlyMap<number, MapPose>, to: ReadonlyMap<number, MapPose>, t: number) {
  const next = new Map<number, MapPose>()
  to.forEach((target, id) => {
    const start = from.get(id)
    if (!start) {
      next.set(id, { ...target })
      return
    }
    next.set(id, {
      left: lerp(start.left, target.left, t),
      top: lerp(start.top, target.top, t),
    })
  })
  return next
}

function fingerprintPoints(points: ReadonlyMap<string, MapPoint>) {
  return [...points.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, point]) => `${id}:${point.x.toFixed(1)}:${point.y.toFixed(1)}:${point.r.toFixed(1)}`)
    .join("|")
}

function fingerprintOverflows(overflows: readonly MapOverflowTarget[]) {
  return overflows
    .map((item) => `${item.stage}:${item.hidden}:${item.left.toFixed(1)}:${item.top.toFixed(1)}`)
    .join("|")
}

function overflowPoses(overflows: readonly MapOverflowTarget[]) {
  return new Map(overflows.map((item) => [item.stage, { left: item.left, top: item.top }]))
}

function nearPoint(left: MapPoint, right: MapPoint, epsilon = 0.05) {
  return Math.abs(left.x - right.x) < epsilon && Math.abs(left.y - right.y) < epsilon && Math.abs(left.r - right.r) < epsilon
}

function nearPose(left: MapPose, right: MapPose, epsilon = 0.05) {
  return Math.abs(left.left - right.left) < epsilon && Math.abs(left.top - right.top) < epsilon
}

function atRest(
  fromPoints: ReadonlyMap<string, MapPoint>,
  toPoints: ReadonlyMap<string, MapPoint>,
  fromPoses: ReadonlyMap<number, MapPose>,
  toPoses: ReadonlyMap<number, MapPose>,
) {
  if (toPoints.size !== fromPoints.size || toPoses.size !== fromPoses.size) return false
  for (const [id, target] of toPoints) {
    const start = fromPoints.get(id)
    if (!start || !nearPoint(start, target)) return false
  }
  for (const [id, target] of toPoses) {
    const start = fromPoses.get(id)
    if (!start || !nearPose(start, target)) return false
  }
  return true
}

function startFromCurrent(current: ReadonlyMap<string, MapPoint>, target: ReadonlyMap<string, MapPoint>) {
  const from = new Map<string, MapPoint>()
  target.forEach((point, id) => {
    const previous = current.get(id)
    from.set(id, previous ? { ...previous } : { ...point })
  })
  return from
}

function startPosesFromCurrent(current: ReadonlyMap<number, MapPose>, target: ReadonlyMap<number, MapPose>) {
  const from = new Map<number, MapPose>()
  target.forEach((pose, id) => {
    const previous = current.get(id)
    from.set(id, previous ? { ...previous } : { ...pose })
  })
  return from
}

function mergeOverflows(overflows: readonly MapOverflowTarget[], poses: ReadonlyMap<number, MapPose>) {
  return overflows.map((item) => {
    const pose = poses.get(item.stage)
    return pose ? { ...item, left: pose.left, top: pose.top } : { ...item }
  })
}

/**
 * 同步驱动画布节点与连线的平滑插值（支持中途反向，遵循 prefers-reduced-motion）。
 */
export function useMapMotion(
  targetPoints: ReadonlyMap<string, MapPoint>,
  targetOverflows: readonly MapOverflowTarget[],
  reducedMotion: boolean,
) {
  const targetKey = `${fingerprintPoints(targetPoints)}::${fingerprintOverflows(targetOverflows)}`
  const targetPointsRef = useRef(targetPoints)
  const targetOverflowsRef = useRef(targetOverflows)

  const [display, setDisplay] = useState(() => ({
    points: clonePoints(targetPoints),
    overflows: targetOverflows.map((item) => ({ ...item })),
  }))
  const [enteredIds, setEnteredIds] = useState(() => new Set(targetPoints.keys()))
  const displayPointsRef = useRef(display.points)
  const displayPosesRef = useRef(overflowPoses(display.overflows))

  useEffect(() => {
    targetPointsRef.current = targetPoints
    targetOverflowsRef.current = targetOverflows
  })

  useEffect(() => {
    const points = targetPointsRef.current
    const overflows = targetOverflowsRef.current
    const targetPoseMap = overflowPoses(overflows)
    if (reducedMotion || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      const nextPoints = clonePoints(points)
      displayPointsRef.current = nextPoints
      displayPosesRef.current = clonePoses(targetPoseMap)
      setDisplay({ points: nextPoints, overflows: overflows.map((item) => ({ ...item })) })
      setEnteredIds(new Set(points.keys()))
      return
    }

    const fromPoints = startFromCurrent(displayPointsRef.current, points)
    const fromPoses = startPosesFromCurrent(displayPosesRef.current, targetPoseMap)
    const toPoints = clonePoints(points)
    const toPoses = clonePoses(targetPoseMap)

    if (atRest(fromPoints, toPoints, fromPoses, toPoses)) {
      displayPointsRef.current = toPoints
      displayPosesRef.current = toPoses
      setDisplay({ points: toPoints, overflows: mergeOverflows(overflows, toPoses) })
      return
    }

    let frame = 0
    const startedAt = performance.now()
    const tick = (now: number) => {
      const raw = Math.min(1, Math.max(0, (now - startedAt) / MAP_DURATION_MS))
      const t = mapEase(raw)
      const nextPoints = interpolatePoints(fromPoints, toPoints, t)
      const nextPoses = interpolatePoses(fromPoses, toPoses, t)
      displayPointsRef.current = nextPoints
      displayPosesRef.current = nextPoses
      setDisplay({ points: nextPoints, overflows: mergeOverflows(overflows, nextPoses) })
      if (raw < 1) frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [reducedMotion, targetKey])

  useEffect(() => {
    if (reducedMotion || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return
    const ids = [...targetPointsRef.current.keys()]
    const frame = window.requestAnimationFrame(() => {
      setEnteredIds(new Set(ids))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [reducedMotion, targetKey])

  return { ...display, enteredIds }
}
