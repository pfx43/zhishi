import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import {
  BookOpen, Check, ChevronDown, Loader2, MoreHorizontal, Plus, RotateCcw,
  Settings2, Sparkles, Trash2, Volume2, X,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/search-input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { SegmentedTabs } from "@/components/ui/segmented-tabs"
import { BottomSheet } from "@/components/ui/bottom-sheet"
import { useUI } from "@/context/UIContext"
import { ApiError } from "@/lib/api"
import { lookupDict } from "@/lib/englishDict"
import {
  getWordbookSettings, getWordbookStats, listWordbookWords, removeWordbookWord,
  reopenWordbookWord, saveWordbookSettings, saveWordbookWord, WORD_BOOK_MUTATED_EVENT,
  wordbookTinaOptions, type WordbookCard, type WordbookSettings, type WordbookSort,
  type WordbookStats,
} from "@/lib/englishWordbook"
import { speakText } from "@/lib/speech"
import { cn } from "@/lib/utils"

type WordFilter = "all" | "due" | "new" | "mastered"
type WordDraft = { word: string; meaning: string; phonetic: string; example: string }

const EMPTY_DRAFT: WordDraft = { word: "", meaning: "", phonetic: "", example: "" }
const FILTERS: { label: string; value: WordFilter }[] = [
  { label: "全部", value: "all" },
  { label: "待复习", value: "due" },
  { label: "新词", value: "new" },
  { label: "已掌握", value: "mastered" },
]

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请重试。"
}

function useMobileViewport(): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  )
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)")
    const update = () => setMobile(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  return mobile
}

function statusLabel(status: WordbookCard["status"]): string {
  return { due: "待复习", new: "新词", scheduled: "学习中", mastered: "已掌握" }[status]
}

function dueLabel(card: WordbookCard): string {
  if (card.status === "mastered") return "已掌握"
  if (card.status === "new") return "等待学习"
  const value = card.due_at
  if (!value) return "待复习"
  const time = new Date(value).getTime()
  if (!Number.isFinite(time)) return "待复习"
  const minutes = Math.round((time - Date.now()) / 60_000)
  if (minutes <= 0) {
    const overdue = Math.max(1, Math.abs(minutes))
    if (overdue >= 1440) return `已到期 ${Math.floor(overdue / 1440)} 天`
    if (overdue >= 60) return `已到期 ${Math.floor(overdue / 60)} 小时`
    return `已到期 ${overdue} 分钟`
  }
  if (minutes < 60) return `${minutes} 分钟后复习`
  if (minutes < 1440) return `${Math.ceil(minutes / 60)} 小时后复习`
  return `${Math.ceil(minutes / 1440)} 天后复习`
}

function statusBadgeClass(status: WordbookCard["status"]): string {
  if (status === "due") return "bg-warning-soft text-warning"
  if (status === "mastered") return "bg-success-soft text-success"
  if (status === "new") return "bg-sea-subtle text-sea"
  return "bg-paper-2 text-ink-soft"
}

function WordbookDialog({
  open,
  initialValue,
  editing,
  onOpenChange,
  onSave,
  onAskTina,
}: {
  open: boolean
  initialValue: WordDraft
  editing: boolean
  onOpenChange: (open: boolean) => void
  onSave: (draft: WordDraft) => Promise<void>
  onAskTina: (word: string) => void
}) {
  const mobile = useMobileViewport()
  const [draft, setDraft] = useState(initialValue)
  const [saving, setSaving] = useState(false)
  const [lookingUp, setLookingUp] = useState(false)
  const lookupWordRef = useRef("")
  const lookupTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!open) return
    setDraft(initialValue)
    lookupWordRef.current = ""
  }, [initialValue, open])

  useEffect(() => {
    if (!open || editing) {
      setLookingUp(false)
      return
    }
    const word = draft.word.trim()
    if (!word || word === lookupWordRef.current) return
    let cancelled = false
    window.clearTimeout(lookupTimer.current)
    lookupTimer.current = window.setTimeout(() => {
      setLookingUp(true)
      void lookupDict(word).then((entry) => {
        if (cancelled) return
        lookupWordRef.current = word
        setDraft((current) => {
          if (current.word.trim().toLowerCase() !== word.toLowerCase()) return current
          return {
            ...current,
            phonetic: current.phonetic || entry.phonetic || "",
            meaning: current.meaning || (entry.meanings || []).join("；"),
          }
        })
      }).finally(() => {
        if (!cancelled) setLookingUp(false)
      })
    }, 320)
    return () => {
      cancelled = true
      window.clearTimeout(lookupTimer.current)
    }
  }, [draft.word, editing, open])

  const change = (field: keyof WordDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    try {
      await onSave(draft)
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  const form = (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <label className="block space-y-1.5 text-caption font-medium text-ink">
        英文单词或短语
        <input autoFocus={!editing} maxLength={64} required value={draft.word} disabled={editing} onChange={(event) => change("word", event.target.value)} className="h-11 w-full rounded-md border border-line bg-surface px-3 text-body outline-none focus:border-sea" />
      </label>
      <label className="block space-y-1.5 text-caption font-medium text-ink">
        音标
        <input maxLength={200} value={draft.phonetic} onChange={(event) => change("phonetic", event.target.value)} className="h-11 w-full rounded-md border border-line bg-surface px-3 text-body outline-none focus:border-sea" />
      </label>
      <label className="block space-y-1.5 text-caption font-medium text-ink">
        中文释义
        <textarea maxLength={2000} required rows={3} value={draft.meaning} onChange={(event) => change("meaning", event.target.value)} className="w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-body outline-none focus:border-sea" />
      </label>
      <label className="block space-y-1.5 text-caption font-medium text-ink">
        例句（选填）
        <textarea maxLength={1000} rows={2} value={draft.example} onChange={(event) => change("example", event.target.value)} className="w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-body outline-none focus:border-sea" />
      </label>
      {!editing && (
        <button type="button" onClick={() => { onOpenChange(false); onAskTina(draft.word.trim()) }} disabled={!draft.word.trim()} className="min-h-11 text-small font-medium text-sea hover:underline disabled:opacity-45">交给 Tina 查词并加入</button>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>取消</Button>
        <Button type="submit" disabled={saving || !draft.word.trim() || !draft.meaning.trim()}>{saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}{editing ? "保存修改" : "加入生词本"}</Button>
      </DialogFooter>
    </form>
  )

  return (
    <>
    <Dialog open={open && !mobile} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑生词" : "添加生词"}</DialogTitle>
          <DialogDescription>{editing ? "修改词条信息，复习进度会保留。" : lookingUp ? "正在查词典…" : "输入单词后会尝试补充音标和释义。"}</DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
    <BottomSheet open={open && mobile} onClose={() => onOpenChange(false)} title={editing ? "编辑生词" : "添加生词"} subtitle={lookingUp ? "正在查词典…" : "输入单词后会尝试补充音标和释义。"} className="max-h-[88dvh]">
      {form}
    </BottomSheet>
    </>
  )
}

function SettingsDialog({
  open,
  onOpenChange,
  onSaved,
}: { open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void }) {
  const mobile = useMobileViewport()
  const [goalInput, setGoalInput] = useState("10")
  const [newLimitInput, setNewLimitInput] = useState("5")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setError("")
    void getWordbookSettings().then((next) => {
      if (cancelled) return
      setGoalInput(String(next.goal))
      setNewLimitInput(String(next.new_limit))
    }).catch((reason) => {
      if (!cancelled) setError(errorMessage(reason))
    })
    return () => { cancelled = true }
  }, [open])

  const parsedGoal = goalInput.trim() === "" ? Number.NaN : Number(goalInput)
  const parsedNewLimit = newLimitInput.trim() === "" ? Number.NaN : Number(newLimitInput)
  const settingsValid = Number.isInteger(parsedGoal)
    && parsedGoal >= 1
    && parsedGoal <= 100
    && Number.isInteger(parsedNewLimit)
    && parsedNewLimit >= 0
    && parsedNewLimit <= 50

  const save = async () => {
    if (!settingsValid) return
    setSaving(true)
    setError("")
    try {
      const next: WordbookSettings = { goal: parsedGoal, new_limit: parsedNewLimit }
      await saveWordbookSettings(next)
      toast.success("每日目标已更新")
      onSaved()
      onOpenChange(false)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  const fields = (
    <>
      <label className="flex items-center justify-between gap-4 py-2 text-small text-ink">
        每日复习目标
        <input type="number" min={1} max={100} step={1} value={goalInput} onChange={(event) => setGoalInput(event.target.value)} className="h-10 w-24 rounded-md border border-line bg-surface px-3 text-right tabular-nums" />
      </label>
      <label className="flex items-center justify-between gap-4 py-2 text-small text-ink">
        每日新词上限
        <input type="number" min={0} max={50} step={1} value={newLimitInput} onChange={(event) => setNewLimitInput(event.target.value)} className="h-10 w-24 rounded-md border border-line bg-surface px-3 text-right tabular-nums" />
      </label>
      {!settingsValid && <p className="text-caption text-ink-soft">每日复习目标范围 1–100，每日新词上限范围 0–50（请输入整数）。</p>}
      {error && <p role="alert" className="text-small text-danger">{error}</p>}
      <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>取消</Button><Button onClick={() => void save()} disabled={saving || !settingsValid}>{saving ? <Loader2 className="size-4 animate-spin" /> : null}保存目标</Button></DialogFooter>
    </>
  )

  return (
    <>
    <Dialog open={open && !mobile} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>每日目标</DialogTitle><DialogDescription>调整每天希望完成的复习量和新词量。</DialogDescription></DialogHeader>
        {fields}
      </DialogContent>
    </Dialog>
    <BottomSheet open={open && mobile} onClose={() => onOpenChange(false)} title="每日目标" subtitle="调整每天希望完成的复习量和新词量。">
      {fields}
    </BottomSheet>
    </>
  )
}

export function EnglishWordbookPage() {
  const { openTinaWithPrompt, setTinaContextLabel } = useUI()
  const [words, setWords] = useState<WordbookCard[]>([])
  const [stats, setStats] = useState<WordbookStats | null>(null)
  const [filter, setFilter] = useState<WordFilter>("all")
  const [sort, setSort] = useState<WordbookSort>("due")
  const [query, setQuery] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [expandedWord, setExpandedWord] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [isAuthError, setIsAuthError] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [editingWord, setEditingWord] = useState<string | null>(null)
  const [draft, setDraft] = useState<WordDraft>(EMPTY_DRAFT)
  const [pendingDelete, setPendingDelete] = useState<WordbookCard | null>(null)
  const [deleting, setDeleting] = useState(false)
  const loadSequence = useRef(0)

  useEffect(() => { setTinaContextLabel("生词本") }, [setTinaContextLabel])

  const load = useCallback(async (silent = false) => {
    const sequence = ++loadSequence.current
    if (!silent) {
      setLoading(true)
      setError("")
      setIsAuthError(false)
    }
    try {
      const [nextWords, nextStats] = await Promise.all([
        listWordbookWords({ status: filter, query: searchQuery, sort }),
        getWordbookStats(),
      ])
      if (loadSequence.current !== sequence) return
      setWords(nextWords)
      setStats(nextStats)
      setError("")
      setIsAuthError(false)
    } catch (reason) {
      if (loadSequence.current === sequence && !silent) {
        const msg = errorMessage(reason)
        setError(msg)
        setIsAuthError((reason instanceof ApiError && reason.status === 401) || msg.includes("401") || msg.includes("未登录"))
      }
    } finally {
      if (loadSequence.current === sequence && !silent) setLoading(false)
    }
  }, [filter, searchQuery, sort])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(query.trim()), 180)
    return () => window.clearTimeout(timer)
  }, [query])
  useEffect(() => {
    const refresh = () => { void load(true) }
    window.addEventListener(WORD_BOOK_MUTATED_EVENT, refresh)
    return () => window.removeEventListener(WORD_BOOK_MUTATED_EVENT, refresh)
  }, [load])

  const filterCounts = useMemo(() => ({
    all: stats?.total ?? words.length,
    due: stats?.due_today ?? 0,
    new: stats?.new_pending ?? 0,
    mastered: stats?.mastered_today ?? 0,
  }), [stats, words.length])

  const openCreate = () => { setEditingWord(null); setDraft(EMPTY_DRAFT); setDialogOpen(true) }
  const saveDraft = async (value: WordDraft) => {
    try {
      await saveWordbookWord(value, Boolean(editingWord))
      toast.success(editingWord ? "词条已更新" : "已加入生词本")
    } catch (reason) {
      toast.error(errorMessage(reason))
      throw reason
    }
  }

  const askTina = (prompt: string, skill = "单词讲解") => {
    const message = prompt.trim()
    if (!message) return
    openTinaWithPrompt(message, {
      ...wordbookTinaOptions(),
      skill: { plugin_id: "english", name: skill },
    })
  }

  const askTinaToAdd = (word: string) => {
    askTina(`请查词并把「${word}」加入我的生词本，提供常用中文释义、音标和一个自然例句。`, "单词讲解")
  }

  const startQuiz = () => askTina("开始抽考我的生词本，先考待复习的词，一次只问一个。等我回答后再评价并记录复习结果。", "背单词")

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      await removeWordbookWord(pendingDelete.word)
      toast.success(`已移除 ${pendingDelete.word}`)
      setPendingDelete(null)
      setExpandedWord(null)
    } catch (reason) {
      toast.error(errorMessage(reason))
    } finally {
      setDeleting(false)
    }
  }

  const reopen = async (word: string) => {
    try {
      await reopenWordbookWord(word)
      toast.success("已重新加入复习队列")
    } catch (reason) {
      toast.error(errorMessage(reason))
    }
  }

  const goal = stats?.goal ?? 10
  const reviewedToday = stats?.reviewed_today ?? 0
  const progressPct = Math.min(100, Math.round((reviewedToday / Math.max(1, goal)) * 100))
  const goalMet = Boolean(stats && reviewedToday >= goal)
  const queueCleared = Boolean(stats && stats.due_today === 0 && (stats.new_remaining ?? 0) === 0)
  const canQuickAddSearch = Boolean(stats?.total && searchQuery && /[a-zA-Z]/.test(searchQuery))

  return (
    <section aria-label="英语生词本" className="mx-auto w-full max-w-[1180px] pb-8">
      <div className="flex flex-col gap-3 border-b border-line-light pb-4 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-small text-ink-soft tabular-nums">
          <span className="inline-flex items-center gap-2 font-medium text-ink">
            <span>今日 {reviewedToday}/{goal}</span>
            <span aria-hidden className="h-[2px] w-14 overflow-hidden rounded-full bg-paper-2">
              <span className="block h-full rounded-full bg-sea transition-[width] [transition-duration:var(--dur-micro)] ease-out-snappy" style={{ width: `${progressPct}%` }} />
            </span>
          </span>
          {goalMet && (
            <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
              <Check className="size-3" />今日目标已达成
            </span>
          )}
          <span aria-hidden>·</span><span>待复习 {stats?.due_today ?? 0}</span>
          <span aria-hidden>·</span><span>新词 {stats?.new_pending ?? 0}</span>
          <span aria-hidden>·</span><span>已掌握 {stats?.mastered_today ?? 0}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label="每日目标设置" title="每日目标设置" onClick={() => setSettingsOpen(true)}><Settings2 /></Button>
          <Button variant="secondary" onClick={openCreate}><Plus />添加生词</Button>
          <Button variant={queueCleared ? "secondary" : "primary"} onClick={startQuiz}><Sparkles />{queueCleared ? "再来一轮抽考" : "让 Tina 抽考今日词"}</Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedTabs
          tabs={FILTERS.map((item) => ({ label: `${item.label} ${filterCounts[item.value]}`, value: item.value }))}
          value={filter}
          onChange={(value) => setFilter(value as WordFilter)}
          size="sm"
          className="max-w-full overflow-x-auto"
        />
        <div className="flex min-w-0 gap-2 sm:items-center">
          <SearchInput aria-label="搜索英文或中文释义" placeholder="搜索单词或释义" value={query} onChange={(event) => setQuery(event.target.value)} className="w-full sm:w-[260px]" />
          <label className="sr-only" htmlFor="wordbook-sort">排序方式</label>
          <Select value={sort} onValueChange={(value) => setSort(value as WordbookSort)}>
            <SelectTrigger id="wordbook-sort" className="shrink-0 min-w-[7rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="due">待复习优先</SelectItem>
              <SelectItem value="recent">最近添加</SelectItem>
              <SelectItem value="alpha">字母 A–Z</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {error ? (
        <div role="alert" className="flex flex-col items-start gap-3 py-8">
          <p className="text-small text-danger">{isAuthError ? "登录后即可同步个人生词本与复习进度。" : error}</p>
          <div className="flex gap-2"><Button variant="secondary" onClick={() => void load()}>重试</Button>{isAuthError ? <Button asChild><Link to="/login">去登录</Link></Button> : null}</div>
        </div>
      ) : loading ? (
        <div className="divide-y divide-line-light" aria-label="正在加载生词">
          {Array.from({ length: 5 }, (_, index) => <div key={index} className="h-[70px] animate-pulse bg-paper-2/60" />)}
        </div>
      ) : words.length === 0 ? (
        <div className="flex flex-col items-center py-14 text-center">
          <BookOpen className="size-8 text-ink-disabled" strokeWidth={1.5} />
          <h2 className="mt-3 text-card-title font-semibold text-ink">{stats?.total ? "没有匹配的生词" : "生词本还是空的"}</h2>
          <p className="mt-1 max-w-sm text-caption leading-relaxed text-ink-soft">
            {stats?.total
              ? (filter === "due" && !searchQuery ? "今天没有待复习的词，可以去学新词或切换「背单词」刷词表。" : "试试修改搜索条件，或清空筛选。")
              : "阅读查词时可以收藏，也可以手动添加或请 Tina 帮你整理。"}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {stats?.total ? <Button variant="secondary" onClick={() => { setQuery(""); setFilter("all") }}>清空筛选</Button> : <Button variant="secondary" onClick={openCreate}>添加第一个词</Button>}
            {canQuickAddSearch ? (
              <Button onClick={() => askTinaToAdd(searchQuery)}>把「{searchQuery}」加入生词本</Button>
            ) : (
              <Button onClick={() => askTina("帮我从一段英文里挑出生词并加入生词本。")}>问 Tina 帮我记词</Button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-1 divide-y divide-line-light overflow-hidden rounded-[20px] border border-line-light bg-ios-card md:contents md:overflow-visible md:rounded-none md:border-0 md:bg-transparent">
            {words.map((word) => {
              const expanded = expandedWord === word.word
              const tinaPrompt = `请讲解生词本里的「${word.word}」。音标：${word.phonetic || "未记录"}。释义：${word.meaning}。例句：${word.example || "暂无"}。请说明常见词性、构词或词根、两个例句及翻译。`
              return (
                <article key={word.word} className={cn("group px-4 py-3 md:border-b md:border-line-light md:px-1 md:first:border-t", expanded && "bg-hover-soft/35")}>
                  <div className="flex min-h-[56px] items-center gap-3">
                    <button type="button" onClick={() => setExpandedWord(expanded ? null : word.word)} aria-expanded={expanded} className="min-w-0 flex-1 text-left">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[15px] font-semibold text-ink">{word.word}</span>
                        {word.phonetic && <span className="font-mono text-[12px] text-ink-disabled">{word.phonetic}</span>}
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", statusBadgeClass(word.status))}>{statusLabel(word.status)}</span>
                      </span>
                      <span className="mt-1 block truncate text-[13px] text-ink-soft">{word.meaning}</span>
                    </button>
                    <button type="button" aria-label={`朗读 ${word.word}`} title="朗读" onClick={() => speakText(word.word, "en-US")} className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-disabled hover:bg-hover-soft hover:text-sea md:size-9"><Volume2 className="size-4" /></button>
                    {word.status === "mastered" && <Button variant="ghost" size="sm" onClick={() => void reopen(word.word)}><RotateCcw />重学</Button>}
                    <Button variant="soft" size="sm" className="hidden sm:inline-flex" onClick={() => askTina(tinaPrompt)}><Sparkles />让 Tina 讲</Button>
                    <button type="button" aria-label={expanded ? `收起 ${word.word}` : `展开 ${word.word}`} aria-expanded={expanded} onClick={() => setExpandedWord(expanded ? null : word.word)} className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-disabled hover:bg-hover-soft md:size-9">{expanded ? <ChevronDown className="size-4 rotate-180" /> : <MoreHorizontal className="size-4" />}</button>
                  </div>
                  {expanded && (
                    <div className="space-y-3 pb-2 pt-3 md:ml-4">
                      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink">{word.meaning}</p>
                      {word.example && <div className="border-l-2 border-sea/35 pl-3 text-small leading-relaxed text-ink-soft">{word.example}<button type="button" aria-label={`朗读例句 ${word.word}`} onClick={() => speakText(word.example || "", "en-US")} className="ml-2 inline-flex size-8 items-center justify-center rounded-full hover:bg-hover-soft hover:text-sea"><Volume2 className="size-3.5" /></button></div>}
                      <p className="text-[11.5px] text-ink-disabled tabular-nums">复习 {word.reviews ?? 0} 次 · {dueLabel(word)}</p>
                      {editingWord === word.word ? (
                        <InlineWordEditor word={word} onCancel={() => setEditingWord(null)} onSave={async (value) => { await saveWordbookWord(value, true); setEditingWord(null); toast.success("词条已更新") }} />
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button variant="soft" size="sm" onClick={() => askTina(`请抽考我生词本里的「${word.word}」，一次问一个，等我回答后记录复习结果。`, "背单词")}><Sparkles />让 Tina 考我这个词</Button>
                          <Button variant="secondary" size="sm" onClick={() => setEditingWord(word.word)}>编辑</Button>
                          {word.status === "mastered" && <Button variant="ghost" size="sm" onClick={() => void reopen(word.word)}><RotateCcw />重新加入复习</Button>}
                          <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setPendingDelete(word)}><Trash2 />删除</Button>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
        </div>
      )}

      <WordbookDialog
        open={dialogOpen}
        initialValue={draft}
        editing={Boolean(editingWord)}
        onOpenChange={setDialogOpen}
        onSave={saveDraft}
        onAskTina={askTinaToAdd}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} onSaved={() => void load(true)} />
      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>从生词本删除「{pendingDelete?.word}」？</AlertDialogTitle><AlertDialogDescription>这会一并移除该词的复习进度。</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel><AlertDialogAction disabled={deleting} className="bg-danger text-danger-foreground hover:bg-danger/90" onClick={(event) => { event.preventDefault(); void confirmDelete() }}>{deleting ? <Loader2 className="size-4 animate-spin" /> : null}删除生词</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function InlineWordEditor({
  word,
  onCancel,
  onSave,
}: { word: WordbookCard; onCancel: () => void; onSave: (draft: WordDraft) => Promise<void> }) {
  const [draft, setDraft] = useState<WordDraft>({ word: word.word, meaning: word.meaning, phonetic: word.phonetic || "", example: word.example || "" })
  const [saving, setSaving] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    try { await onSave(draft) } catch (reason) { toast.error(errorMessage(reason)) } finally { setSaving(false) }
  }
  const field = (name: keyof WordDraft, label: string) => (
    <label className="block space-y-1 text-[12px] font-medium text-ink-soft">{label}<input value={draft[name]} onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.value }))} className="h-10 w-full rounded-md border border-line bg-surface px-3 text-small text-ink" /></label>
  )
  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2">
      {field("phonetic", "音标")}
      <label className="block space-y-1 text-[12px] font-medium text-ink-soft">中文释义<textarea required rows={2} value={draft.meaning} onChange={(event) => setDraft((current) => ({ ...current, meaning: event.target.value }))} className="w-full rounded-md border border-line bg-surface px-3 py-2 text-small text-ink" /></label>
      <label className="block space-y-1 text-[12px] font-medium text-ink-soft sm:col-span-2">例句<textarea rows={2} value={draft.example} onChange={(event) => setDraft((current) => ({ ...current, example: event.target.value }))} className="w-full rounded-md border border-line bg-surface px-3 py-2 text-small text-ink" /></label>
      <div className="flex gap-2 sm:col-span-2"><Button size="sm" type="submit" disabled={saving}>{saving ? <Loader2 className="size-4 animate-spin" /> : <Check />}保存</Button><Button size="sm" variant="ghost" type="button" onClick={onCancel}><X />取消</Button></div>
    </form>
  )
}
