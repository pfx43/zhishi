import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Outlet, useLocation } from "react-router-dom"

import { Sidebar } from "./Sidebar"
import { Topbar } from "./Topbar"
import { MobileTabBar } from "./MobileTabBar"
import { TinaCompanionRail } from "./TinaCompanionRail"
import { hasDedicatedAiStream } from "@/data/nav"
import { useUI } from "@/context/UIContext"
import { useKeyboardInset } from "@/hooks/useKeyboardInset"
import { useOverflowDebug } from "@/lib/overflowDebug"
import { useRouteTransitionKind, type RouteTransitionKind } from "@/lib/routeMotion"
import { cn } from "@/lib/utils"
import { MorningRolloverModal } from "@/features/calendar/MorningRolloverModal"

export interface AppShellConfig {
  /** 主内容区最大宽度 px，null 表示全宽 */
  maxWidth?: number | null
  /** 是否禁用横向内边距（如全宽伴读/图谱页） */
  noPadding?: boolean
  /** 移动端表面语法：grouped（暖灰分组列表）| paper（纯白精读纸面） */
  mobileSurface?: "grouped" | "paper"
  /** 是否隐藏移动端底部悬浮双岛（如沉浸式考试/刷题态） */
  hideMobileBar?: boolean
}

interface AppShellProps extends AppShellConfig {
  children: ReactNode
}

const DEFAULT_SHELL_CONFIG: Required<AppShellConfig> = {
  maxWidth: 1040,
  noPadding: false,
  mobileSurface: "grouped",
  hideMobileBar: false,
}

type ShellRegistryEntry = {
  id: string
  config: Required<AppShellConfig>
}

interface PersistentShellContextValue {
  register: (id: string, config: Required<AppShellConfig>) => void
  unregister: (id: string) => void
}

const PersistentShellContext = createContext<PersistentShellContextValue | null>(null)

function normalizeShellConfig(config: AppShellConfig): Required<AppShellConfig> {
  return {
    maxWidth: config.maxWidth === undefined ? DEFAULT_SHELL_CONFIG.maxWidth : config.maxWidth,
    noPadding: config.noPadding ?? DEFAULT_SHELL_CONFIG.noPadding,
    mobileSurface: config.mobileSurface ?? DEFAULT_SHELL_CONFIG.mobileSurface,
    hideMobileBar: config.hideMobileBar ?? DEFAULT_SHELL_CONFIG.hideMobileBar,
  }
}

function configsEqual(a: Required<AppShellConfig>, b: Required<AppShellConfig>): boolean {
  return (
    a.maxWidth === b.maxWidth &&
    a.noPadding === b.noPadding &&
    a.mobileSurface === b.mobileSurface &&
    a.hideMobileBar === b.hideMobileBar
  )
}

const IMMERSIVE_ROUTES = ["/quiz/session", "/companion", "/tina", "/chat", "/onboarding", "/login", "/register", "/setup"]

function RouteContent({ children, maxWidth, noPadding, pathname, transition }: {
  children: ReactNode
  maxWidth?: number | null
  noPadding: boolean
  pathname: string
  transition: RouteTransitionKind
}) {
  const contentRef = useRef<HTMLDivElement>(null)
  const activeClassRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content) return

    const previousClass = activeClassRef.current
    if (previousClass) {
      content.classList.remove(previousClass)
      activeClassRef.current = null
    }

    if (transition === "none") return

    const motionClass = `animate-page-${transition}`
    const finish = (event: AnimationEvent) => {
      // Release the filled transform so fixed descendants return to viewport positioning.
      if (event.target === content) {
        content.classList.remove(motionClass)
        if (activeClassRef.current === motionClass) activeClassRef.current = null
      }
    }
    // Only force a reflow when replaying the exact same animation class back-to-back.
    if (previousClass === motionClass) {
      void content.offsetWidth
    }
    content.classList.add(motionClass)
    activeClassRef.current = motionClass
    content.addEventListener("animationend", finish)
    return () => {
      content.classList.remove(motionClass)
      if (activeClassRef.current === motionClass) activeClassRef.current = null
      content.removeEventListener("animationend", finish)
    }
  }, [pathname, transition])

  return (
    <div
      ref={contentRef}
      className={cn("route-motion-content mx-auto w-full", noPadding && "h-full")}
      style={maxWidth ? { maxWidth } : undefined}
    >
      {children}
    </div>
  )
}

function AppShellFrame({
  children,
  maxWidth = DEFAULT_SHELL_CONFIG.maxWidth,
  noPadding = DEFAULT_SHELL_CONFIG.noPadding,
  mobileSurface = DEFAULT_SHELL_CONFIG.mobileSurface,
  hideMobileBar = DEFAULT_SHELL_CONFIG.hideMobileBar,
}: AppShellProps) {
  const {
    mobileMenuOpen, setMobileMenuOpen, sidebarCollapsed, setSidebarCollapsed,
    setTinaOpen, aiRailSide, tinaOpen, setTinaContextPath,
  } = useUI()
  const { pathname, search } = useLocation()
  useLayoutEffect(() => setTinaContextPath(pathname), [pathname, setTinaContextPath])
  const routeTransition = useRouteTransitionKind(pathname)
  const keyboardInset = useKeyboardInset()
  const dedicatedAi = hasDedicatedAiStream(pathname)
  const isElectron =
    typeof window !== "undefined" &&
    Boolean((window as unknown as { zhishi?: { isElectron?: boolean } }).zhishi?.isElectron)

  useOverflowDebug(new URLSearchParams(search).has("overflow"), pathname)

  useEffect(() => {
    setMobileMenuOpen(false)
    if (dedicatedAi) {
      setTinaOpen(false)
    }
  }, [pathname, dedicatedAi, setMobileMenuOpen, setTinaOpen])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [mobileMenuOpen, setMobileMenuOpen])

  const [tablet, setTablet] = useState(() => window.matchMedia("(min-width: 768px) and (max-width: 1279px)").matches)
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px) and (max-width: 1279px)")
    const update = () => setTablet(query.matches)
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])
  const collapseForTina = !dedicatedAi && tablet && tinaOpen && aiRailSide === "left"

  const embedded = typeof window !== "undefined" && window.self !== window.top
  if (embedded) {
    return (
      <div className="h-full w-full overflow-y-auto scroll-thin bg-surface p-3 [scrollbar-gutter:stable]">
        <RouteContent pathname={pathname} maxWidth={maxWidth} noPadding={noPadding} transition={routeTransition}>
          {children}
        </RouteContent>
      </div>
    )
  }

  const isImmersive =
    hideMobileBar || IMMERSIVE_ROUTES.some((prefix) => pathname.startsWith(prefix))
  const showMobileBar = !isImmersive && keyboardInset <= 80

  return (
    <div className="relative flex h-full overflow-hidden bg-shell text-ink">
      {/* 仅平板窄轨展开时的轻遮罩 */}
      <div
        className={cn(
          "fixed inset-0 z-[40] hidden bg-black/[0.08] transition-opacity ease-fluid md:max-lg:block",
          (sidebarCollapsed || collapseForTina)
            ? "pointer-events-none opacity-0 [transition-duration:var(--dur-panel-close)]"
            : "opacity-100 [transition-duration:var(--dur-panel-open)]",
        )}
        onClick={() => setSidebarCollapsed(true)}
        aria-hidden="true"
      />

      {/* 桌面/平板左侧无框贴边侧栏（直接落于 bg-shell 暖灰无缝底盘） */}
      <div className="hidden h-full shrink-0 flex-col md:flex md:max-lg:relative md:max-lg:z-[41]">
        <Sidebar forceCollapsed={collapseForTina} />
      </div>

      {/* Codex 风格连续纯白工作区：Electron 紧贴 40px 窗栏（md:pt-0），Web 预览留 8px 顶边（md:pt-2）完整露出左上 14px 圆角；右/底 0px 贴窗边 */}
      <div className={cn("relative flex min-w-0 flex-1 overflow-hidden", !isElectron && "md:pt-2")}>
        <div
          className={cn(
            "relative flex min-w-0 flex-1 overflow-hidden",
            "md:rounded-tl-[14px] md:border-t md:border-l md:border-line-light md:bg-surface",
            mobileSurface === "paper" ? "bg-surface" : "bg-ios-grouped",
          )}
        >
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            <Topbar />
            <main
              className={cn(
                "ios-scroll flex-1 min-h-0",
                noPadding
                  ? "overflow-hidden pb-[env(safe-area-inset-bottom)]"
                  : cn(
                      "overflow-y-auto overscroll-contain px-4 pt-3 sm:px-6 lg:px-10 lg:pt-4 lg:pb-10",
                      showMobileBar
                        ? "pb-[calc(112px+env(safe-area-inset-bottom))] md:pb-8"
                        : "pb-[max(1.5rem,env(safe-area-inset-bottom))]",
                    ),
              )}
              style={keyboardInset > 80 ? { paddingBottom: `${keyboardInset}px` } : undefined}
            >
              <RouteContent
                pathname={pathname}
                noPadding={noPadding}
                maxWidth={noPadding ? null : maxWidth}
                transition={routeTransition}
              >
                {children}
              </RouteContent>
            </main>
          </div>

          {/* 单对话流铁律：在已有专属 AI 对话/辅导流的页面不叠加全局 Tina 侧栏；桌面端以 1px 垂直细线共居同一白纸 */}
          {!dedicatedAi && <TinaCompanionRail />}
        </div>
      </div>

      {/* 移动端 Apple iOS 26 底部悬浮双岛导航 */}
      {showMobileBar && <MobileTabBar paperSurface={mobileSurface === "paper"} />}
      {!isImmersive && !dedicatedAi && <MorningRolloverModal />}
    </div>
  )
}

/**
 * 持久外壳布局路由：跨页面保持 Sidebar / Topbar / MobileTabBar / TinaCompanionRail 常驻不卸载，
 * 避免切页整壳闪动与丢失 Tina 输入/展开态；页面通过 <AppShell ...> 注册自身布局配置。
 */
export function PersistentAppShellLayout() {
  const [entries, setEntries] = useState<ShellRegistryEntry[]>([])

  const register = useCallback((id: string, config: Required<AppShellConfig>) => {
    setEntries((prev) => {
      const idx = prev.findIndex((entry) => entry.id === id)
      if (idx >= 0 && configsEqual(prev[idx].config, config)) return prev
      const next = prev.filter((entry) => entry.id !== id)
      next.push({ id, config })
      return next
    })
  }, [])

  const unregister = useCallback((id: string) => {
    setEntries((prev) => {
      const next = prev.filter((entry) => entry.id !== id)
      return next.length === prev.length ? prev : next
    })
  }, [])

  const contextValue = useMemo<PersistentShellContextValue>(
    () => ({ register, unregister }),
    [register, unregister],
  )

  const activeConfig = entries.length > 0 ? entries[entries.length - 1].config : DEFAULT_SHELL_CONFIG

  return (
    <PersistentShellContext.Provider value={contextValue}>
      <AppShellFrame
        maxWidth={activeConfig.maxWidth}
        noPadding={activeConfig.noPadding}
        mobileSurface={activeConfig.mobileSurface}
        hideMobileBar={activeConfig.hideMobileBar}
      >
        <Outlet />
      </AppShellFrame>
    </PersistentShellContext.Provider>
  )
}

/**
 * 竹渐双端自适应骨架（Codex 无缝壳体 × Apple iOS 26 移动端 · 02.05.03）：
 * - 在 PersistentAppShellLayout 内时仅同步布局配置并直出正文，不重复挂载壳层
 * - 独立渲染（如单元测试）时完整渲染双端壳层
 */
export function AppShell({
  children,
  maxWidth = DEFAULT_SHELL_CONFIG.maxWidth,
  noPadding = DEFAULT_SHELL_CONFIG.noPadding,
  mobileSurface = DEFAULT_SHELL_CONFIG.mobileSurface,
  hideMobileBar = DEFAULT_SHELL_CONFIG.hideMobileBar,
}: AppShellProps) {
  const persistent = useContext(PersistentShellContext)
  const id = useId()
  const config = useMemo(
    () => normalizeShellConfig({ maxWidth, noPadding, mobileSurface, hideMobileBar }),
    [maxWidth, noPadding, mobileSurface, hideMobileBar],
  )

  useLayoutEffect(() => {
    if (!persistent) return
    persistent.register(id, config)
    return () => persistent.unregister(id)
  }, [persistent, id, config])

  if (persistent) {
    return <>{children}</>
  }

  return (
    <AppShellFrame
      maxWidth={config.maxWidth}
      noPadding={config.noPadding}
      mobileSurface={config.mobileSurface}
      hideMobileBar={config.hideMobileBar}
    >
      {children}
    </AppShellFrame>
  )
}
