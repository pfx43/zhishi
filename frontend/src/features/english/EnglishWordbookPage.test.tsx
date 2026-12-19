import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

const {
  openTinaWithPrompt, getWordbookStats, listWordbookWords, removeWordbookWord,
  reopenWordbookWord, saveWordbookSettings, saveWordbookWord, lookupDict,
} = vi.hoisted(() => ({
  openTinaWithPrompt: vi.fn(),
  getWordbookStats: vi.fn(),
  listWordbookWords: vi.fn(),
  removeWordbookWord: vi.fn(),
  reopenWordbookWord: vi.fn(),
  saveWordbookSettings: vi.fn(),
  saveWordbookWord: vi.fn(),
  lookupDict: vi.fn().mockResolvedValue({ word: "apple", phonetic: "/ˈæpəl/", meanings: ["苹果"] }),
}))

vi.mock("@/context/UIContext", () => ({
  useUI: () => ({ openTinaWithPrompt, setTinaContextLabel: vi.fn() }),
}))

vi.mock("@/lib/englishWordbook", () => ({
  WORD_BOOK_MUTATED_EVENT: "zhishi:wordbook-mutated",
  getWordbookStats,
  getWordbookSettings: vi.fn().mockResolvedValue({ goal: 10, new_limit: 5 }),
  listWordbookWords,
  removeWordbookWord,
  reopenWordbookWord,
  saveWordbookSettings,
  saveWordbookWord,
  wordbookTinaOptions: () => ({
    pluginContext: { plugin_id: "english", page: "wordbook", context: { from: "wordbook" } },
    skill: { plugin_id: "english", name: "背单词" },
  }),
}))

vi.mock("@/lib/englishDict", () => ({
  lookupDict,
}))

import { EnglishWordbookPage } from "./EnglishWordbookPage"

const words = [
  { word: "apple", meaning: "苹果", phonetic: "/ˈæpəl/", status: "due", reviews: 2 },
  { word: "curious", meaning: "好奇的", status: "mastered", reviews: 5 },
]

function renderPage() {
  return render(<MemoryRouter><EnglishWordbookPage /></MemoryRouter>)
}

afterEach(() => { vi.clearAllMocks() })

describe("英语生词本页面", () => {
  it("不重复渲染英语学习顶部导航栏，并把抽考请求带到右侧 Tina", async () => {
    listWordbookWords.mockResolvedValue(words)
    getWordbookStats.mockResolvedValue({ total: 2, due_today: 1, new_pending: 0, mastered_today: 1, reviewed_today: 0, goal: 10, new_limit: 5, new_remaining: 5 })
    renderPage()

    expect(await screen.findByText("apple")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "英语学习页面" })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "让 Tina 抽考今日词" }))
    expect(openTinaWithPrompt).toHaveBeenCalledWith(
      expect.stringContaining("开始抽考我的生词本"),
      expect.objectContaining({
        pluginContext: { plugin_id: "english", page: "wordbook", context: { from: "wordbook" } },
        skill: { plugin_id: "english", name: "背单词" },
      }),
    )
  })

  it("空词本中手动添加单词并同步词典释义", async () => {
    listWordbookWords.mockResolvedValueOnce([]).mockResolvedValue(words)
    getWordbookStats.mockResolvedValue({ total: 0, due_today: 0, new_pending: 0, mastered_today: 0, reviewed_today: 0, goal: 10, new_limit: 5, new_remaining: 5 })
    saveWordbookWord.mockResolvedValue(undefined)
    renderPage()

    await userEvent.click(await screen.findByRole("button", { name: "添加第一个词" }))
    await userEvent.type(screen.getByLabelText("英文单词或短语"), "apple")
    await waitFor(() => expect(screen.getByLabelText("中文释义")).toHaveValue("苹果"))
    await userEvent.click(screen.getByRole("button", { name: "加入生词本" }))

    await waitFor(() => expect(saveWordbookWord).toHaveBeenCalledWith({
      word: "apple", meaning: "苹果", phonetic: "/ˈæpəl/", example: "",
    }, false))
  })

  it("收到变更事件时静默刷新且不闪回骨架屏", async () => {
    let resolveRefresh: ((value: typeof words) => void) | undefined
    listWordbookWords
      .mockResolvedValueOnce(words)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve }))
    getWordbookStats.mockResolvedValue({ total: 2, due_today: 1, new_pending: 0, mastered_today: 1, reviewed_today: 10, goal: 10, new_limit: 5, new_remaining: 5 })
    renderPage()

    expect(await screen.findByText("apple")).toBeInTheDocument()
    expect(screen.getByText("今日目标已达成")).toBeInTheDocument()

    act(() => { window.dispatchEvent(new Event("zhishi:wordbook-mutated")) })
    expect(screen.queryByLabelText("正在加载生词")).toBeNull()
    expect(screen.getByText("apple")).toBeInTheDocument()

    await act(async () => {
      resolveRefresh?.([...words, { word: "benefit", meaning: "益处", status: "new", reviews: 0 }])
    })
    expect(await screen.findByText("benefit")).toBeInTheDocument()
  })

  it("搜索英文无结果时提供把当前词交给 Tina 加入生词本的入口", async () => {
    listWordbookWords.mockResolvedValueOnce(words).mockResolvedValue([])
    getWordbookStats.mockResolvedValue({ total: 2, due_today: 1, new_pending: 0, mastered_today: 1, reviewed_today: 0, goal: 10, new_limit: 5, new_remaining: 5 })
    renderPage()

    expect(await screen.findByText("apple")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("搜索英文或中文释义"), "ephemeral")
    await userEvent.click(await screen.findByRole("button", { name: "把「ephemeral」加入生词本" }))
    expect(openTinaWithPrompt).toHaveBeenCalledWith(
      expect.stringContaining("ephemeral"),
      expect.objectContaining({
        pluginContext: { plugin_id: "english", page: "wordbook", context: { from: "wordbook" } },
      }),
    )
  })

  it("为已掌握词提供重学操作并展示按天计数的逾期时间", async () => {
    const overdue = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000 - 60_000).toISOString()
    listWordbookWords.mockResolvedValue([
      { word: "apple", meaning: "苹果", phonetic: "/ˈæpəl/", status: "due", reviews: 2, due_at: overdue },
      { word: "curious", meaning: "好奇的", status: "mastered", reviews: 5 },
    ])
    getWordbookStats.mockResolvedValue({ total: 2, due_today: 1, new_pending: 0, mastered_today: 1, reviewed_today: 0, goal: 10, new_limit: 5, new_remaining: 5 })
    reopenWordbookWord.mockResolvedValue(undefined)
    renderPage()

    await userEvent.click(await screen.findByRole("button", { name: /apple.*苹果/ }))
    expect(screen.getByText(/已到期 2 天/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "重学" }))
    await waitFor(() => expect(reopenWordbookWord).toHaveBeenCalledWith("curious"))
  })
})
