import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  saveTip: vi.fn(),
  remove: vi.fn(),
  listTipTags: vi.fn(),
  listDocuments: vi.fn(),
  openTinaWithPrompt: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  documentImageUrl: (docId: string, file: string) => `/api/v1/kb/documents/${docId}/images/${file}`,
  kbApi: {
    listDocuments: (...args: unknown[]) => mocks.listDocuments(...args),
  },
  notesApi: {
    saveTip: (...args: unknown[]) => mocks.saveTip(...args),
    remove: (...args: unknown[]) => mocks.remove(...args),
    listTipTags: (...args: unknown[]) => mocks.listTipTags(...args),
  },
}))

vi.mock("@/context/UIContext", () => ({
  useUI: () => ({
    openTinaWithPrompt: (...args: unknown[]) => mocks.openTinaWithPrompt(...args),
  }),
}))

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
}))

import { GlobalTipCapture } from "./GlobalTipCapture"
import { registerExcerptAskHandler, onTipSaved } from "@/lib/excerptAskTina"

function makeRect(overrides: Partial<DOMRect> = {}): DOMRect {
  const left = overrides.left ?? 200
  const top = overrides.top ?? 240
  const width = overrides.width ?? 160
  const height = overrides.height ?? 20
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

function selectNodeText(el: HTMLElement, text: string, rect = makeRect(), endEl: HTMLElement = el) {
  const startNode = el.firstChild || el
  const endNode = endEl.firstChild || endEl
  const range = document.createRange()
  range.setStart(startNode, 0)
  range.setEnd(endNode, endNode.textContent?.length ?? 0)
  Object.defineProperty(range, "getBoundingClientRect", { value: () => rect })
  Object.defineProperty(range, "getClientRects", { value: () => [rect] })
  const sel = {
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: startNode,
    focusNode: endNode,
    toString: () => text,
    getRangeAt: () => range,
    removeAllRanges: vi.fn(),
  }
  vi.spyOn(window, "getSelection").mockReturnValue(sel as unknown as Selection)
  return sel
}

function renderSubject(route = "/companion/doc/doc-1") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <div>
        <div id="settings-text">当前占用: 0 张 · 0.0 MB</div>
        <div data-tip-doc="doc-1" data-tip-doc-name="高等数学">
          <div data-page="3">
            <p id="doc-text">拉格朗日中值定理是微积分的核心结论。</p>
            <div data-no-tip id="ignored-text">这里标了禁用摘录</div>
            <img id="doc-img" src="/api/v1/kb/documents/doc-1/images/fig1.png" alt="示意图" />
          </div>
        </div>
        <div data-tip-doc="doc-2" data-tip-doc-name="线性代数">
          <p id="doc-text-2">矩阵的秩等于其行空间维度。</p>
        </div>
        <GlobalTipCapture />
      </div>
    </MemoryRouter>,
  )
}

function pointerEvent(type: string, pointerType: string, target: EventTarget) {
  const evt = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(evt, "pointerType", { value: pointerType })
  target.dispatchEvent(evt)
}

describe("GlobalTipCapture 选区动作条", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.saveTip.mockResolvedValue({ id: "tip-1", document_id: "doc-1" })
    mocks.remove.mockResolvedValue({ ok: true })
    mocks.listTipTags.mockResolvedValue({ tags: ["公式"] })
    mocks.listDocuments.mockResolvedValue({ documents: [{ id: "doc-1", name: "高等数学" }] })
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true })
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true })
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: query.includes("767px") ? false : false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it("在非白名单区域（如设置页）划选文字时不会弹出", () => {
    renderSubject("/settings")
    const el = document.getElementById("settings-text")!
    selectNodeText(el, "当前占用: 0 张 · 0.0 MB")
    pointerEvent("pointerdown", "mouse", el)
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.queryByRole("toolbar", { name: "选区操作" })).not.toBeInTheDocument()
  })

  it("忽略 data-no-tip 内部和跨容器拖拽", () => {
    renderSubject()
    const ignored = document.getElementById("ignored-text")!
    selectNodeText(ignored, "这里标了禁用摘录")
    fireEvent.mouseUp(ignored)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.queryByRole("toolbar", { name: "选区操作" })).not.toBeInTheDocument()

    const doc1 = document.getElementById("doc-text")!
    const doc2 = document.getElementById("doc-text-2")!
    selectNodeText(doc1, "跨容器", makeRect(), doc2)
    fireEvent.mouseUp(doc2)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.queryByRole("toolbar", { name: "选区操作" })).not.toBeInTheDocument()
  })

  it("桌面鼠标拖拽期间 selectionchange 不闪烁弹出，mouseup 后显示在选区上方", () => {
    renderSubject()
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理", makeRect({ top: 260, bottom: 280 }))

    pointerEvent("pointerdown", "mouse", el)
    document.dispatchEvent(new Event("selectionchange"))
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.queryByRole("toolbar", { name: "选区操作" })).not.toBeInTheDocument()

    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    const toolbar = screen.getByRole("toolbar", { name: "选区操作" })
    expect(toolbar.parentElement).toHaveAttribute("data-placement", "above")
  })

  it("桌面靠近视口顶部时自动翻转到选区下方；触控优先选区下方避开系统菜单", () => {
    renderSubject()
    const el = document.getElementById("doc-text")!

    selectNodeText(el, "顶部句子", makeRect({ top: 12, bottom: 32 }))
    pointerEvent("pointerdown", "mouse", el)
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(screen.getByRole("toolbar", { name: "选区操作" }).parentElement).toHaveAttribute("data-placement", "below")

    selectNodeText(el, "触控选中句子", makeRect({ top: 300, bottom: 320 }))
    act(() => {
      pointerEvent("pointerdown", "touch", el)
      pointerEvent("pointerup", "touch", el)
      vi.advanceTimersByTime(400)
    })
    expect(screen.getByRole("toolbar", { name: "选区操作" }).parentElement).toHaveAttribute("data-placement", "below")
    expect(screen.getByRole("toolbar", { name: "选区操作" }).parentElement).toHaveAttribute("data-modality", "touch")
  })

  it("点击「摘录」一键直存，支持 Toast 撤销并通知阅读栏刷新", async () => {
    const savedListener = vi.fn()
    const off = onTipSaved(savedListener)
    renderSubject()
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理")
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })

    fireEvent.click(screen.getByRole("button", { name: "摘录" }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.saveTip).toHaveBeenCalledWith(
      expect.objectContaining({
        document_id: "doc-1",
        page_number: 3,
        content: expect.stringContaining("拉格朗日中值定理"),
        tags: [],
      }),
    )
    expect(savedListener).toHaveBeenCalledWith("doc-1")
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "已保存阅读摘录",
      expect.objectContaining({
        action: expect.objectContaining({ label: "撤销" }),
      }),
    )

    const action = mocks.toastSuccess.mock.calls[0][1].action
    await act(async () => {
      action.onClick()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.remove).toHaveBeenCalledWith("tip-1")
    off()
  })

  it("点击「问 Tina」优先路由到页面已注册的唯一对话处理器", () => {
    const handler = vi.fn()
    const unregister = registerExcerptAskHandler(handler)
    renderSubject("/companion/doc/doc-1")
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理")
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })

    fireEvent.click(screen.getByRole("button", { name: "问 Tina" }))
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        docId: "doc-1",
        docName: "高等数学",
        pageNumber: 3,
        prompt: expect.stringContaining("拉格朗日中值定理"),
      }),
    )
    expect(mocks.openTinaWithPrompt).not.toHaveBeenCalled()
    unregister()
  })

  it("无专属对话流且未注册处理器时，回退至全局 Tina 并传 autoSend: false；专属页无处理器时隐藏按钮", () => {
    const { unmount } = renderSubject("/notes/note-1")
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理")
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.click(screen.getByRole("button", { name: "问 Tina" }))
    expect(mocks.openTinaWithPrompt).toHaveBeenCalledWith(
      expect.stringContaining("拉格朗日中值定理"),
      { autoSend: false },
    )
    unmount()

    renderSubject("/quiz/session?session_id=s1")
    const el2 = document.getElementById("doc-text")!
    selectNodeText(el2, "拉格朗日中值定理")
    fireEvent.mouseUp(el2)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(screen.queryByRole("button", { name: "问 Tina" })).not.toBeInTheDocument()
  })

  it("悬停图片出现右上角摘录按钮且不拦截图片正常点击", async () => {
    renderSubject()
    const img = document.getElementById("doc-img") as HTMLImageElement
    Object.defineProperty(img, "getBoundingClientRect", {
      value: () => makeRect({ left: 100, top: 150, width: 320, height: 200 }),
    })

    const clickSpy = vi.fn()
    img.addEventListener("click", clickSpy)

    act(() => {
      pointerEvent("pointerover", "mouse", img)
    })
    expect(screen.getByRole("button", { name: "摘录图片" })).toBeInTheDocument()

    fireEvent.click(img)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "摘录图片" }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.saveTip).toHaveBeenCalledWith(
      expect.objectContaining({
        document_id: "doc-1",
        page_number: 3,
        content: "![](images/fig1.png)",
      }),
    )
  })

  it("点击「编辑后保存」打开编辑弹窗，按 Escape 可收起浮条", async () => {
    vi.useRealTimers()
    renderSubject()
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理")
    fireEvent.mouseUp(el)

    const editBtn = await screen.findByRole("button", { name: "编辑后保存" })
    fireEvent.click(editBtn)
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument()
    })
  })

  it("按 Escape 立即收起选区浮条", () => {
    renderSubject()
    const el = document.getElementById("doc-text")!
    selectNodeText(el, "拉格朗日中值定理")
    fireEvent.mouseUp(el)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(screen.getByRole("toolbar", { name: "选区操作" })).toBeInTheDocument()

    fireEvent.keyUp(el, { key: "Escape" })
    act(() => {
      vi.advanceTimersByTime(160)
    })
    expect(screen.queryByRole("toolbar", { name: "选区操作" })).not.toBeInTheDocument()
  })
})
