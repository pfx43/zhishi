import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, useNavigate } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { UIProvider } from "@/context/UIContext"
import { TooltipProvider } from "@/components/ui/tooltip"

const mocks = vi.hoisted(() => ({
  checkServer: vi.fn(),
  authPhase: "unknown" as "unknown" | "need_setup" | "need_login" | "authed",
  server: undefined as { checked: boolean; ok: boolean; message: string } | undefined,
  isServerConfigured: vi.fn(() => true),
}))

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    checkServer: mocks.checkServer,
    authPhase: mocks.authPhase,
    server: mocks.server,
  }),
}))

vi.mock("@/lib/api", () => ({
  isServerConfigured: () => mocks.isServerConfigured(),
}))

vi.mock("@/components/layout/Sidebar", () => ({ Sidebar: () => <aside data-testid="sidebar" /> }))
vi.mock("@/components/layout/Topbar", () => ({ Topbar: () => <header data-testid="topbar" /> }))
vi.mock("@/components/layout/TinaCompanionRail", () => ({
  TinaCompanionRail: () => <aside data-testid="tina-companion-rail" />,
}))
vi.mock("@/features/calendar/MorningRolloverModal", () => ({
  MorningRolloverModal: () => null,
}))

vi.mock("@/features/dashboard/DashboardPage", () => ({
  DashboardPage: () => {
    const navigate = useNavigate()
    return (
      <div data-testid="dashboard-page">
        Dashboard
        <button type="button" onClick={() => navigate("/library")}>去资料</button>
      </div>
    )
  },
}))

vi.mock("@/features/library/LibraryHubPage", () => ({
  LibraryHubPage: () => <div data-testid="library-page">Library</div>,
}))

import { AppRoutes } from "./index"

function renderRoutes(initialEntry = "/") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UIProvider>
        <TooltipProvider>
          <AppRoutes />
        </TooltipProvider>
      </UIProvider>
    </MemoryRouter>,
  )
}

describe("RequireServer 路由守卫防死卡与持久壳层回归", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isServerConfigured.mockReturnValue(true)
    mocks.server = undefined
  })

  it("后端离线（checkServer 返回 false）且 authPhase 仍为 unknown 时，应立即显示「无法连接服务器」而非永久卡在检测中", async () => {
    mocks.authPhase = "unknown"
    mocks.checkServer.mockResolvedValue(false)

    renderRoutes("/")

    expect(await screen.findByText("无法连接服务器")).toBeInTheDocument()
    expect(screen.queryByText("正在检测服务器连接...")).toBeNull()
  })

  it("后端连通且已完成认证时正常渲染首页", async () => {
    mocks.authPhase = "authed"
    mocks.checkServer.mockResolvedValue(true)

    renderRoutes("/")

    expect(await screen.findByTestId("dashboard-page")).toBeInTheDocument()
  })

  it("会话级服务器检测已通过后，切换受保护路由不再重新检测或卸载持久壳层", async () => {
    mocks.authPhase = "authed"
    mocks.server = { checked: true, ok: true, message: "ok" }

    renderRoutes("/")

    const initialSidebar = screen.getByTestId("sidebar")
    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument()
    expect(screen.queryByText("正在检测服务器连接...")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "去资料" }))

    expect(await screen.findByTestId("library-page")).toBeInTheDocument()
    expect(screen.getByTestId("sidebar")).toBe(initialSidebar)
    expect(screen.queryByText("正在检测服务器连接...")).toBeNull()
    expect(mocks.checkServer).not.toHaveBeenCalled()
  })
})
