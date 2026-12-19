import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useLocation } from "react-router-dom"
import { Pencil, Sparkles, StickyNote } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { BottomSheet } from "@/components/ui/bottom-sheet"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useUI } from "@/context/UIContext"
import { hasDedicatedAiStream } from "@/data/nav"
import { documentImageUrl, kbApi, notesApi } from "@/lib/api"
import {
  dispatchExcerptAsk,
  formatExcerptAskPrompt,
  hasExcerptAskHandler,
  notifyTipSaved,
} from "@/lib/excerptAskTina"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

const MIN_LEN = 2
const SURFACE_SELECTOR = "[data-tip-doc]"
const IGNORE = "input, textarea, select, [contenteditable='true'], #app-sidebar, [data-no-tip], [data-tip-toolbar]"
const SKIP_SANITIZE_SELECTOR = "[data-no-tip], [data-tip-toolbar], button, svg, input, textarea, select, nav, header, footer"
const NO_DOC_VALUE = "__none__"

const BAR_GAP = 8
const EDGE_GAP = 12
const FALLBACK_BAR_HEIGHT = 38
const FALLBACK_BAR_WIDTH = 196
const EXIT_DURATION_MS = 130
const MOUSE_SETTLE_MS = 80
const TOUCH_SETTLE_MS = 360
const IMG_LEAVE_GRACE_MS = 120

const IGNORED_KEYUP_KEYS = new Set(["Escape", "Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"])

type Modality = "mouse" | "touch"
type Placement = "above" | "below"

interface SelectionAnchor {
  html: string
  text: string
  x: number
  y: number
  placement: Placement
  modality: Modality
  docId: string
  docName: string | null
  pageNumber: number | null
  canAskTina: boolean
}

interface HoverImageAnchor {
  el: HTMLImageElement
  html: string
  src: string
  docId: string
  docName: string | null
  pageNumber: number | null
  x: number
  y: number
}

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TR",
  "SECTION",
  "ARTICLE",
  "BLOCKQUOTE",
  "PRE",
  "UL",
  "OL",
])

const KEEP_TAGS = new Set([
  "P",
  "DIV",
  "SPAN",
  "BR",
  "IMG",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "UL",
  "OL",
  "CODE",
  "PRE",
  "BLOCKQUOTE",
  "SUP",
  "SUB",
])

function inferDocId(pathname: string, search: string): string | null {
  const m =
    pathname.match(/\/(?:companion|quiz|knowledge)\/doc\/([^/?#]+)/) ||
    pathname.match(/\/question-gen\/doc\/([^/?#]+)/) ||
    pathname.match(/\/library\/([^/?#]+)/)
  if (m) return decodeURIComponent(m[1])
  const params = new URLSearchParams(search)
  return params.get("document_id") || params.get("doc") || null
}

function closestAttr(node: Node | null, selector: string, attr: string): string | null {
  const el = node instanceof Element ? node : node?.parentElement
  return el?.closest(selector)?.getAttribute(attr) ?? null
}

function buildDefaultTitle(text: string, html: string, page: number | null): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find(Boolean)
  if (firstLine) {
    const cleaned = firstLine.slice(0, 24).replace(/[·•。，、；;：:,.…\s]+$/, "")
    if (cleaned) return cleaned
  }
  if (page != null) return `第 ${page} 页摘录`
  if (html.includes("<img")) return "图片摘录"
  return "阅读摘录"
}

/** 从 img src 或 markdown 路径解析图床文件名 */
export function tipImageFileName(src: string | null | undefined): string | null {
  if (!src) return null
  try {
    const path = src.startsWith("http") ? new URL(src).pathname : src
    const m = path.match(/\/images\/([^/?#]+)$/i) || path.match(/(?:^|\/)images\/([^/?#]+)$/i)
    if (m) return decodeURIComponent(m[1])
    if (!/[\\/]/.test(src) && /\.(png|jpe?g|gif|webp|bmp)$/i.test(src)) return src
  } catch {
    /* ignore */
  }
  return null
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function plainToHtml(text: string): string {
  const t = text.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").trim()
  if (!t) return ""
  return `<p>${escapeHtml(t).replace(/\n/g, "<br>")}</p>`
}

function sanitizeFragment(root: ParentNode): string {
  const dest = document.createElement("div")
  const copy = (from: Node, to: HTMLElement) => {
    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(child.textContent || ""))
        continue
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const el = child as HTMLElement
      if (el.matches?.(SKIP_SANITIZE_SELECTOR)) continue
      const tag = el.tagName
      if (tag === "IMG") {
        const src = el.getAttribute("src") || (el as HTMLImageElement).currentSrc
        if (!src) continue
        const img = document.createElement("img")
        img.src = src
        img.alt = el.getAttribute("alt") || ""
        to.appendChild(img)
        continue
      }
      if (!KEEP_TAGS.has(tag)) {
        copy(el, to)
        continue
      }
      const next = document.createElement(tag.toLowerCase())
      copy(el, next)
      to.appendChild(next)
    }
  }
  copy(root, dest)
  return dest.innerHTML
}

function rangeToEditorHtml(range: Range): string {
  const html = sanitizeFragment(range.cloneContents())
  const stripped = html.replace(/<br\s*\/?>/gi, "").replace(/&nbsp;/gi, " ").replace(/<[^>]+>/g, "").trim()
  if (html.trim() && stripped) return html
  if (html.includes("<img")) return html
  return plainToHtml(range.toString())
}

function serializeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || ""
  if (node.nodeType !== Node.ELEMENT_NODE) return ""
  const el = node as HTMLElement
  const tag = el.tagName
  if (tag === "BR") return "\n"
  if (tag === "IMG") {
    const file = tipImageFileName(el.getAttribute("src") || (el as HTMLImageElement).currentSrc)
    return file ? `\n\n![](images/${file})\n\n` : ""
  }
  let inner = ""
  for (const child of Array.from(el.childNodes)) inner += serializeNode(child)
  if (BLOCK_TAGS.has(tag)) return `${inner.replace(/\s+$/, "")}\n\n`
  return inner
}

function htmlToTipMarkdown(html: string): string {
  const root = document.createElement("div")
  root.innerHTML = html
  return serializeNode(root)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function countVisibleChars(markdown: string): number {
  return markdown.replace(/!\[[^\]]*\]\([^)]+\)/g, "").replace(/\s+/g, "").length
}

function getLineRects(range: Range): DOMRect[] {
  const raw = typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : []
  const valid = raw.filter((r) => r.width > 0 || r.height > 0)
  if (valid.length > 0) return valid
  const fallback = range.getBoundingClientRect()
  if (fallback && (fallback.width > 0 || fallback.height > 0)) return [fallback]
  return []
}

function isRectVisibleInScrollAncestors(rect: DOMRect, node: Node | null): boolean {
  if (
    rect.bottom <= 0 ||
    rect.top >= window.innerHeight ||
    rect.right <= 0 ||
    rect.left >= window.innerWidth
  ) {
    return false
  }
  let cur = node instanceof Element ? node : node?.parentElement ?? null
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur)
    const clipsY = /auto|scroll|clip|hidden/.test(style.overflowY)
    const clipsX = /auto|scroll|clip|hidden/.test(style.overflowX)
    if (clipsY || clipsX) {
      const box = cur.getBoundingClientRect()
      if (clipsY && (rect.bottom <= box.top || rect.top >= box.bottom)) return false
      if (clipsX && (rect.right <= box.left || rect.left >= box.right)) return false
    }
    cur = cur.parentElement
  }
  return true
}

function computeBarPosition(
  rects: DOMRect[],
  modality: Modality,
  barWidth: number,
  barHeight: number,
): { x: number; y: number; placement: Placement } {
  let topRect = rects[0]
  let bottomRect = rects[0]
  for (const r of rects) {
    if (r.top < topRect.top) topRect = r
    if (r.bottom > bottomRect.bottom) bottomRect = r
  }
  const halfW = barWidth / 2
  const minX = Math.min(halfW + EDGE_GAP, window.innerWidth / 2)
  const maxX = Math.max(window.innerWidth - halfW - EDGE_GAP, window.innerWidth / 2)

  let placement: Placement
  if (modality === "touch") {
    const fitsBelow = bottomRect.bottom + BAR_GAP + barHeight <= window.innerHeight - EDGE_GAP
    const fitsAbove = topRect.top - BAR_GAP - barHeight >= EDGE_GAP
    placement = !fitsBelow && fitsAbove ? "above" : "below"
  } else {
    const fitsAbove = topRect.top - BAR_GAP - barHeight >= EDGE_GAP
    placement = fitsAbove ? "above" : "below"
  }

  const anchorRect = placement === "above" ? topRect : bottomRect
  const rawX = anchorRect.left + anchorRect.width / 2
  const x = Math.min(Math.max(rawX, minX), maxX)
  const rawY = placement === "above" ? topRect.top - BAR_GAP : bottomRect.bottom + BAR_GAP
  const y =
    placement === "above"
      ? Math.max(rawY, EDGE_GAP + barHeight)
      : Math.min(rawY, Math.max(EDGE_GAP, window.innerHeight - EDGE_GAP - barHeight))

  return { x, y, placement }
}

/** 不受父组件 tag/资料列表更新影响，避免 React 把 contentEditable 清空。 */
const TipExcerptEditor = memo(function TipExcerptEditor({
  initialHtml,
  onReady,
  onInput,
}: {
  initialHtml: string
  onReady: (el: HTMLDivElement | null) => void
  onInput: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = initialHtml
  }, [initialHtml])
  return (
    <div
      ref={(node) => {
        ref.current = node
        onReady(node)
      }}
      contentEditable
      data-no-tip
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label="摘录内容"
      onInput={onInput}
      className="ios-scroll min-h-[112px] max-h-[36dvh] w-full overflow-y-auto px-3.5 py-2.5 text-[14px] leading-[1.7] text-ink outline-none whitespace-pre-wrap [&_img]:my-2 [&_img]:max-h-56 [&_img]:max-w-full [&_img]:rounded-md [&_p]:my-1.5 [&_h1]:text-base [&_h2]:text-[15px] [&_li]:my-0.5"
    />
  )
}, (a, b) => a.initialHtml === b.initialHtml)

export function GlobalTipCapture() {
  const location = useLocation()
  const { openTinaWithPrompt } = useUI()
  const editorRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const pendingHtmlRef = useRef("")
  const lastModalityRef = useRef<Modality>("mouse")
  const savingQuickRef = useRef(false)
  const exitTimerRef = useRef<number | null>(null)
  const imgHideTimerRef = useRef<number | null>(null)
  const hoverImgElRef = useRef<HTMLImageElement | null>(null)

  const [anchor, setAnchor] = useState<SelectionAnchor | null>(null)
  const [renderedAnchor, setRenderedAnchor] = useState<SelectionAnchor | null>(null)
  const [barState, setBarState] = useState<"open" | "closed">("closed")
  const [hoverImg, setHoverImg] = useState<HoverImageAnchor | null>(null)
  const [open, setOpen] = useState(false)
  const [quickSaving, setQuickSaving] = useState(false)
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  )
  const [title, setTitle] = useState("")
  const [draftHtml, setDraftHtml] = useState("")
  const [charCount, setCharCount] = useState(0)
  const [saving, setSaving] = useState(false)
  const [docId, setDocId] = useState("")
  const [pageNumber, setPageNumber] = useState<number | null>(null)
  const [docs, setDocs] = useState<Array<{ id: string; name: string }>>([])
  const [knownTags, setKnownTags] = useState<string[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [tagDraft, setTagDraft] = useState("")
  const [canSave, setCanSave] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const update = () => setMobile(mq.matches)
    update()
    mq.addEventListener("change", update)
    return () => mq.removeEventListener("change", update)
  }, [])

  // 控制浮条进退场（退场 130ms 短于进场 180ms）
  useEffect(() => {
    if (exitTimerRef.current != null) {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
    if (anchor && !open) {
      setRenderedAnchor(anchor)
      setBarState("open")
      return
    }
    if (renderedAnchor) {
      setBarState("closed")
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null
        setRenderedAnchor(null)
      }, EXIT_DURATION_MS)
    }
    return () => {
      if (exitTimerRef.current != null) {
        window.clearTimeout(exitTimerRef.current)
        exitTimerRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, open])

  // 路由切换时立刻收起浮条和图片悬停按钮
  useEffect(() => {
    setAnchor(null)
    setHoverImg(null)
    hoverImgElRef.current = null
  }, [location.pathname])

  const resetForm = () => {
    setTitle("")
    setDraftHtml("")
    setCharCount(0)
    setSelectedTags([])
    setTagDraft("")
    setCanSave(false)
    pendingHtmlRef.current = ""
    if (editorRef.current) editorRef.current.innerHTML = ""
  }

  const openEditor = useCallback((
    html: string,
    text: string,
    nextDocId: string,
    nextPage: number | null,
  ) => {
    const next = html.trim() || plainToHtml(text)
    const md = htmlToTipMarkdown(next)
    pendingHtmlRef.current = next
    setDocId(nextDocId)
    setPageNumber(nextPage)
    setDraftHtml(next)
    setCharCount(countVisibleChars(md))
    setCanSave(Boolean(md))
    setTitle(buildDefaultTitle(text, next, nextPage))
    setOpen(true)
    setAnchor(null)
    setHoverImg(null)
    hoverImgElRef.current = null
  }, [])

  const quickSaveExcerpt = useCallback(async (params: {
    html: string
    text: string
    docId: string
    pageNumber: number | null
    isImage?: boolean
  }) => {
    if (savingQuickRef.current) return
    const nextHtml = params.html.trim() || plainToHtml(params.text)
    const body = htmlToTipMarkdown(nextHtml)
    if (!body) return
    savingQuickRef.current = true
    setQuickSaving(true)
    try {
      const saved = await notesApi.saveTip({
        document_id: params.docId || null,
        page_number: params.pageNumber,
        title: buildDefaultTitle(params.text, nextHtml, params.pageNumber),
        content: body,
        tags: [],
      })
      notifyTipSaved(saved?.document_id ?? (params.docId || null))
      setAnchor(null)
      setHoverImg(null)
      hoverImgElRef.current = null
      window.getSelection()?.removeAllRanges()
      toast.success(params.isImage ? "已保存图片摘录" : "已保存阅读摘录", {
        action: saved?.id
          ? {
              label: "撤销",
              onClick: () => {
                void notesApi
                  .remove(saved.id)
                  .then(() => {
                    notifyTipSaved(saved.document_id ?? (params.docId || null))
                    toast.success("已撤销这次摘录")
                  })
                  .catch(() => {
                    toast.error("撤销没成功，可以在「笔记 → 阅读摘录」里删除")
                  })
              },
            }
          : undefined,
      })
    } catch {
      toast.error("这段摘录暂时没存上，再试一次")
    } finally {
      savingQuickRef.current = false
      setQuickSaving(false)
    }
  }, [])

  const handleAskTina = useCallback((target: SelectionAnchor) => {
    const prompt = formatExcerptAskPrompt({
      text: target.text,
      docName: target.docName,
      pageNumber: target.pageNumber,
    })
    const handled = dispatchExcerptAsk({
      text: target.text,
      docId: target.docId || null,
      docName: target.docName,
      pageNumber: target.pageNumber,
      prompt,
    })
    if (!handled) {
      if (hasDedicatedAiStream(location.pathname)) return
      openTinaWithPrompt(prompt, { autoSend: false })
    }
    setAnchor(null)
    window.getSelection()?.removeAllRanges()
  }, [location.pathname, openTinaWithPrompt])

  useEffect(() => {
    let showTimer: number | null = null
    let scrollRaf: number | null = null

    const clearShowTimer = () => {
      if (showTimer != null) {
        window.clearTimeout(showTimer)
        showTimer = null
      }
    }

    const clearImgHideTimer = () => {
      if (imgHideTimerRef.current != null) {
        window.clearTimeout(imgHideTimerRef.current)
        imgHideTimerRef.current = null
      }
    }

    const hide = () => {
      if (!open) setAnchor(null)
    }

    const hideHoverImg = () => {
      clearImgHideTimer()
      hoverImgElRef.current = null
      setHoverImg(null)
    }

    const evaluateSelection = (modality: Modality) => {
      if (open) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        hide()
        return
      }
      const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement
      const focusEl = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement
      if (!anchorEl || !focusEl || anchorEl.closest(IGNORE) || focusEl.closest(IGNORE)) {
        hide()
        return
      }
      // 严格白名单：起止点必须位于同一个学习正文容器内
      const anchorSurface = anchorEl.closest(SURFACE_SELECTOR)
      const focusSurface = focusEl.closest(SURFACE_SELECTOR)
      if (!anchorSurface || !focusSurface || anchorSurface !== focusSurface) {
        hide()
        return
      }
      const text = sel.toString().replace(/\u00a0/g, " ").replace(/\r\n/g, "\n").trim()
      const range = sel.getRangeAt(0)
      const inPdfTextLayer = Boolean(anchorEl.closest("[data-pdf-text-layer]"))
      const html = inPdfTextLayer ? plainToHtml(text) : rangeToEditorHtml(range)
      const sanitizedText = htmlToTipMarkdown(html)
      if (sanitizedText.length < MIN_LEN && !html.includes("<img")) {
        hide()
        return
      }
      const rects = getLineRects(range)
      if (rects.length === 0) {
        hide()
        return
      }
      const unionRect = range.getBoundingClientRect()
      if (unionRect && !isRectVisibleInScrollAncestors(unionRect, anchorSurface)) {
        hide()
        return
      }
      const pageRaw =
        closestAttr(sel.anchorNode, "[data-page]", "data-page") ??
        closestAttr(sel.focusNode, "[data-page]", "data-page")
      const nextPage = pageRaw && Number.isFinite(Number(pageRaw)) ? Number(pageRaw) : null
      const attrDocId = anchorSurface.getAttribute("data-tip-doc")
      const nextDocId = attrDocId != null ? attrDocId : (inferDocId(location.pathname, location.search) || "")
      const nextDocName = anchorSurface.getAttribute("data-tip-doc-name") || null
      const barWidth = barRef.current?.offsetWidth || FALLBACK_BAR_WIDTH
      const barHeight = barRef.current?.offsetHeight || FALLBACK_BAR_HEIGHT
      const pos = computeBarPosition(rects, modality, barWidth, barHeight)
      const canAskTina = hasExcerptAskHandler() || !hasDedicatedAiStream(location.pathname)

      setDocId(nextDocId)
      setPageNumber(nextPage)
      setAnchor({
        html,
        text: sanitizedText || text,
        x: pos.x,
        y: pos.y,
        placement: pos.placement,
        modality,
        docId: nextDocId,
        docName: nextDocName,
        pageNumber: nextPage,
        canAskTina,
      })
    }

    const scheduleShow = (delayMs: number, modality: Modality) => {
      clearShowTimer()
      showTimer = window.setTimeout(() => {
        showTimer = null
        evaluateSelection(modality)
      }, delayMs)
    }

    const onPointerDown = (e: PointerEvent) => {
      lastModalityRef.current = e.pointerType === "touch" || e.pointerType === "pen" ? "touch" : "mouse"
      const target = e.target as HTMLElement | null
      if (target?.closest("[data-tip-toolbar]")) return
      hideHoverImg()
      window.setTimeout(() => {
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || !sel.toString().trim()) hide()
      }, 0)
    }

    const onMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest("[data-tip-toolbar]")) return
      if (lastModalityRef.current === "touch") return
      scheduleShow(MOUSE_SETTLE_MS, "mouse")
    }

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return
      lastModalityRef.current = "touch"
      const target = e.target as HTMLElement | null
      if (target?.closest("[data-tip-toolbar]")) return
      // Android/iPadOS：松手后系统选区句柄才落定
      scheduleShow(TOUCH_SETTLE_MS, "touch")
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearShowTimer()
        hide()
        hideHoverImg()
        return
      }
      if (IGNORED_KEYUP_KEYS.has(e.key)) return
      const target = e.target as HTMLElement | null
      if (target?.closest(IGNORE)) return
      scheduleShow(MOUSE_SETTLE_MS, "mouse")
    }

    const onSelectionChange = () => {
      if (open) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        clearShowTimer()
        hide()
        return
      }
      // 桌面鼠标拖拽期间不触发重算，彻底消除闪烁；仅触控端依赖 selectionchange 跟踪句柄微调
      if (lastModalityRef.current === "touch") {
        scheduleShow(TOUCH_SETTLE_MS, "touch")
      }
    }

    const onPointerOver = (e: PointerEvent) => {
      if (open || e.pointerType !== "mouse") return
      const target = e.target as HTMLElement | null
      if (!target) return
      if (target.closest("[data-tip-img-bar]")) {
        clearImgHideTimer()
        return
      }
      const img = target.closest("img") as HTMLImageElement | null
      if (!img || img.closest(IGNORE)) return
      const surface = img.closest(SURFACE_SELECTOR)
      if (!surface) return
      const file = tipImageFileName(img.getAttribute("src") || img.currentSrc)
      if (!file) return
      const rect = img.getBoundingClientRect()
      if (rect.width < 48 || rect.height < 48) return
      clearImgHideTimer()
      const attrDocId = surface.getAttribute("data-tip-doc")
      const nextDocId = attrDocId != null ? attrDocId : (inferDocId(location.pathname, location.search) || "")
      const nextDocName = surface.getAttribute("data-tip-doc-name") || null
      const pageRaw = closestAttr(img, "[data-page]", "data-page")
      const nextPage = pageRaw && Number.isFinite(Number(pageRaw)) ? Number(pageRaw) : null
      const src = nextDocId ? documentImageUrl(nextDocId, file) : (img.currentSrc || img.src)
      hoverImgElRef.current = img
      setHoverImg({
        el: img,
        html: `<p><img src="${escapeHtml(src)}" alt=""></p>`,
        src,
        docId: nextDocId,
        docName: nextDocName,
        pageNumber: nextPage,
        x: Math.min(Math.max(rect.right - 8, 80), window.innerWidth - 12),
        y: Math.min(Math.max(rect.top + 8, 12), window.innerHeight - 44),
      })
    }

    const onPointerOut = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return
      const target = e.target as HTMLElement | null
      const related = e.relatedTarget as HTMLElement | null
      if (!target?.closest("img, [data-tip-img-bar]")) return
      if (related?.closest("[data-tip-img-bar]") || (related && related === hoverImgElRef.current)) return
      clearImgHideTimer()
      imgHideTimerRef.current = window.setTimeout(() => {
        imgHideTimerRef.current = null
        hoverImgElRef.current = null
        setHoverImg(null)
      }, IMG_LEAVE_GRACE_MS)
    }

    const updateOnScrollOrResize = () => {
      if (lastModalityRef.current === "touch") {
        hide()
        hideHoverImg()
        return
      }
      if (scrollRaf != null) return
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null
        if (!open) {
          const sel = window.getSelection()
          if (sel && !sel.isCollapsed && sel.rangeCount) {
            setAnchor((prev) => {
              if (!prev) return prev
              const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement
              const surface = anchorEl?.closest(SURFACE_SELECTOR)
              if (!surface) return null
              const range = sel.getRangeAt(0)
              const rects = getLineRects(range)
              const unionRect = range.getBoundingClientRect()
              if (rects.length === 0 || (unionRect && !isRectVisibleInScrollAncestors(unionRect, surface))) {
                return null
              }
              const barWidth = barRef.current?.offsetWidth || FALLBACK_BAR_WIDTH
              const barHeight = barRef.current?.offsetHeight || FALLBACK_BAR_HEIGHT
              const pos = computeBarPosition(rects, prev.modality, barWidth, barHeight)
              return { ...prev, x: pos.x, y: pos.y, placement: pos.placement }
            })
          }
        }
        const img = hoverImgElRef.current
        if (img) {
          if (!img.isConnected) {
            hideHoverImg()
            return
          }
          const rect = img.getBoundingClientRect()
          if (!isRectVisibleInScrollAncestors(rect, img.parentElement)) {
            hideHoverImg()
            return
          }
          setHoverImg((prev) =>
            prev
              ? {
                  ...prev,
                  x: Math.min(Math.max(rect.right - 8, 80), window.innerWidth - 12),
                  y: Math.min(Math.max(rect.top + 8, 12), window.innerHeight - 44),
                }
              : null,
          )
        }
      })
    }

    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("mouseup", onMouseUp)
    document.addEventListener("pointerup", onPointerUp)
    document.addEventListener("keyup", onKeyUp)
    document.addEventListener("selectionchange", onSelectionChange)
    document.addEventListener("pointerover", onPointerOver)
    document.addEventListener("pointerout", onPointerOut)
    document.addEventListener("scroll", updateOnScrollOrResize, true)
    window.addEventListener("resize", updateOnScrollOrResize)
    return () => {
      clearShowTimer()
      clearImgHideTimer()
      if (scrollRaf != null) window.cancelAnimationFrame(scrollRaf)
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("mouseup", onMouseUp)
      document.removeEventListener("pointerup", onPointerUp)
      document.removeEventListener("keyup", onKeyUp)
      document.removeEventListener("selectionchange", onSelectionChange)
      document.removeEventListener("pointerover", onPointerOver)
      document.removeEventListener("pointerout", onPointerOut)
      document.removeEventListener("scroll", updateOnScrollOrResize, true)
      window.removeEventListener("resize", updateOnScrollOrResize)
    }
  }, [open, location.pathname, location.search])

  useEffect(() => {
    if (!open) return
    kbApi
      .listDocuments(1, 100)
      .then((res) => {
        const raw = res?.documents || res?.data || []
        setDocs(
          (Array.isArray(raw) ? raw : [])
            .map((d: { id?: string; name?: string; display_name?: string }) => ({
              id: String(d.id || ""),
              name: String(d.name || d.display_name || "未命名资料"),
            }))
            .filter((d: { id: string }) => d.id),
        )
      })
      .catch(() => setDocs([]))
    notesApi
      .listTipTags()
      .then((res) => setKnownTags(res.tags || []))
      .catch(() => setKnownTags([]))
  }, [open])

  const chipTags = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const t of [...selectedTags, ...knownTags]) {
      const name = t.trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      out.push(name)
    }
    return out
  }, [knownTags, selectedTags])

  const addDraftTag = () => {
    const name = tagDraft.trim().replace(/^[#＃]/, "")
    if (!name) return
    setSelectedTags((prev) => (prev.includes(name) ? prev : [...prev, name]))
    setTagDraft("")
  }

  const bodyFromEditor = () => htmlToTipMarkdown(editorRef.current?.innerHTML || draftHtml)

  const handleSave = async () => {
    const body = bodyFromEditor()
    if (!body || saving) return
    setSaving(true)
    try {
      const saved = await notesApi.saveTip({
        document_id: docId || null,
        page_number: pageNumber,
        title:
          title.trim() ||
          (pageNumber != null
            ? `第 ${pageNumber} 页摘录`
            : body.replace(/!\[[^\]]*\]\([^)]+\)/g, "").trim().slice(0, 24) || "图片摘录"),
        content: body,
        tags: selectedTags,
      })
      notifyTipSaved(saved?.document_id ?? (docId || null))
      toast.success("已保存阅读摘录", {
        action: saved?.id
          ? {
              label: "撤销",
              onClick: () => {
                void notesApi
                  .remove(saved.id)
                  .then(() => {
                    notifyTipSaved(saved.document_id ?? (docId || null))
                    toast.success("已撤销这次摘录")
                  })
                  .catch(() => {
                    toast.error("撤销没成功，可以在「笔记 → 阅读摘录」里删除")
                  })
              },
            }
          : undefined,
      })
      setOpen(false)
      setAnchor(null)
      resetForm()
      window.getSelection()?.removeAllRanges()
    } catch {
      toast.error("这段摘录暂时没存上，再试一次")
    } finally {
      setSaving(false)
    }
  }

  const handleOpenChange = (v: boolean) => {
    setOpen(v)
    if (!v) {
      setAnchor(null)
      resetForm()
    }
  }

  const activeDocName = docs.find((d) => d.id === docId)?.name

  const formBody = (
    <div
      className="space-y-4"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave && !saving) {
          e.preventDefault()
          void handleSave()
        }
      }}
    >
      <div>
        <label htmlFor="tip-capture-title" className="mb-1.5 block text-[12.5px] font-medium text-ink-soft">
          标题
        </label>
        <Input
          id="tip-capture-title"
          type="text"
          value={title}
          maxLength={40}
          placeholder="给这条摘录起个名字"
          onChange={(e) => setTitle(e.target.value)}
          className="h-9 bg-surface text-[14px]"
        />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-ink-soft">摘录内容</span>
          <span className="text-[11.5px] tabular-nums text-ink-disabled">{charCount} 字</span>
        </div>
        <div className="overflow-hidden rounded-lg border border-line-light bg-paper-2/60 transition-[border-color,box-shadow] [transition-duration:var(--dur-micro)] focus-within:border-sea-bright/60 focus-within:ring-2 focus-within:ring-sea-bright/15">
          {open ? (
            <TipExcerptEditor
              initialHtml={pendingHtmlRef.current || draftHtml}
              onReady={(el) => {
                editorRef.current = el
              }}
              onInput={() => {
                const md = htmlToTipMarkdown(editorRef.current?.innerHTML || "")
                setCharCount(countVisibleChars(md))
                setCanSave(Boolean(md))
              }}
            />
          ) : null}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label htmlFor="tip-capture-doc" className="text-[12.5px] font-medium text-ink-soft">
            关联资料
          </label>
          {pageNumber != null && (
            <span className="text-[11.5px] tabular-nums text-ink-disabled">第 {pageNumber} 页</span>
          )}
        </div>
        <Select
          value={docId || NO_DOC_VALUE}
          onValueChange={(value) => setDocId(value === NO_DOC_VALUE ? "" : value)}
        >
          <SelectTrigger id="tip-capture-doc" className="h-9 w-full bg-surface text-[13.5px]">
            <SelectValue placeholder="不关联资料" />
          </SelectTrigger>
          <SelectContent position="popper" className="z-[95]">
            <SelectItem value={NO_DOC_VALUE}>不关联资料</SelectItem>
            {docs.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <label htmlFor="tip-capture-tag" className="mb-1.5 block text-[12.5px] font-medium text-ink-soft">
          标签
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="tip-capture-tag"
            type="text"
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                addDraftTag()
              }
            }}
            placeholder="输入标签，按回车添加"
            className="h-9 flex-1 bg-surface text-[13.5px]"
          />
          <Button type="button" variant="secondary" size="sm" onClick={addDraftTag} disabled={!tagDraft.trim()}>
            添加
          </Button>
        </div>
        {chipTags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {chipTags.map((tag) => {
              const on = selectedTags.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setSelectedTags((prev) =>
                      on ? prev.filter((t) => t !== tag) : [...prev, tag],
                    )
                  }
                  className={cn(
                    "h-7 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors",
                    on
                      ? "border-sea/35 bg-sea-subtle text-sea"
                      : "border-line bg-surface text-ink-soft can-hover:hover:border-sea/40 can-hover:hover:text-sea",
                  )}
                >
                  {tag}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="hidden text-[12px] text-ink-disabled sm:inline">
        保存至「笔记」· Ctrl+Enter
      </span>
      <div className="flex flex-1 items-center justify-end gap-2 sm:flex-none">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => handleOpenChange(false)}>
          取消
        </Button>
        <Button type="button" size="sm" onClick={() => void handleSave()} disabled={!canSave || saving}>
          {saving ? "保存中…" : "保存摘录"}
        </Button>
      </div>
    </div>
  )

  const isTouchBar = renderedAnchor?.modality === "touch"

  return (
    <>
      {renderedAnchor && (
        <div
          data-tip-toolbar
          data-placement={renderedAnchor.placement}
          data-modality={renderedAnchor.modality}
          className={cn(
            "fixed z-[70]",
            barState === "closed" && "pointer-events-none",
          )}
          style={{
            left: renderedAnchor.x,
            top: renderedAnchor.y,
            transform:
              renderedAnchor.placement === "above"
                ? "translate(-50%, -100%)"
                : "translate(-50%, 0)",
          }}
        >
          <div
            ref={barRef}
            role="toolbar"
            aria-label="选区操作"
            data-state={barState}
            data-tip-fab
            className={cn(
              "inline-flex items-center gap-0.5 rounded-md border border-line bg-surface-elevated p-1 text-ink shadow-float",
              renderedAnchor.placement === "above" ? "origin-bottom" : "origin-top",
              "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:var(--dur-normal)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:[animation-duration:130ms] [animation-timing-function:var(--ease-out-snappy)] motion-reduce:![animation-duration:120ms] motion-reduce:[animation-timing-function:ease]",
              "motion-safe:data-[state=open]:zoom-in-[0.96] motion-safe:data-[state=closed]:zoom-out-[0.96]",
            )}
          >
            <button
              type="button"
              disabled={quickSaving}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                void quickSaveExcerpt({
                  html: renderedAnchor.html,
                  text: renderedAnchor.text,
                  docId: renderedAnchor.docId,
                  pageNumber: renderedAnchor.pageNumber,
                })
              }
              className={cn(
                "inline-flex touch-manipulation items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] font-medium text-ink transition-[transform,background-color,color] [transition-duration:var(--dur-micro)] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-sea active:scale-[0.97] active:[transition-duration:var(--dur-press)] motion-reduce:active:scale-100 disabled:opacity-50",
                isTouchBar ? "min-h-11 px-3.5" : "h-7",
              )}
            >
              <StickyNote className="h-3.5 w-3.5 shrink-0 text-sea" strokeWidth={2} />
              <span>{quickSaving ? "保存中…" : "摘录"}</span>
            </button>

            {renderedAnchor.canAskTina && (
              <>
                <span aria-hidden className="mx-0.5 h-4 w-px bg-line-light" />
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAskTina(renderedAnchor)}
                  className={cn(
                    "inline-flex touch-manipulation items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] font-medium text-ink-soft transition-[transform,background-color,color] [transition-duration:var(--dur-micro)] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink active:scale-[0.97] active:[transition-duration:var(--dur-press)] motion-reduce:active:scale-100",
                    isTouchBar ? "min-h-11 px-3.5" : "h-7",
                  )}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-sea" strokeWidth={2} />
                  <span>问 Tina</span>
                </button>
              </>
            )}

            <span aria-hidden className="mx-0.5 h-4 w-px bg-line-light" />
            <button
              type="button"
              aria-label="编辑后保存"
              title="编辑标题、内容或标签"
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                openEditor(
                  renderedAnchor.html,
                  renderedAnchor.text,
                  renderedAnchor.docId,
                  renderedAnchor.pageNumber,
                )
              }
              className={cn(
                "inline-flex touch-manipulation items-center justify-center rounded-[7px] text-ink-soft transition-[transform,background-color,color] [transition-duration:var(--dur-micro)] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink active:scale-[0.97] active:[transition-duration:var(--dur-press)] motion-reduce:active:scale-100",
                isTouchBar ? "min-h-11 min-w-11" : "size-7",
              )}
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {hoverImg && !open && (
        <div
          data-tip-toolbar
          data-tip-img-bar
          className="fixed z-[70]"
          style={{
            left: hoverImg.x,
            top: hoverImg.y,
            transform: "translateX(-100%)",
          }}
        >
          <div className="inline-flex items-center gap-0.5 rounded-md border border-line bg-surface-elevated p-0.5 text-ink shadow-float animate-in fade-in-0 [animation-duration:var(--dur-fast)] ease-out-snappy motion-reduce:![animation-duration:120ms]">
            <button
              type="button"
              disabled={quickSaving}
              onClick={() =>
                void quickSaveExcerpt({
                  html: hoverImg.html,
                  text: "",
                  docId: hoverImg.docId,
                  pageNumber: hoverImg.pageNumber,
                  isImage: true,
                })
              }
              className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[12px] font-medium text-ink transition-[transform,background-color,color] [transition-duration:var(--dur-micro)] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-sea active:scale-[0.97] disabled:opacity-50"
            >
              <StickyNote className="h-3.5 w-3.5 text-sea" strokeWidth={2} />
              <span>摘录图片</span>
            </button>
            <span aria-hidden className="mx-0.5 h-3.5 w-px bg-line-light" />
            <button
              type="button"
              aria-label="编辑图片摘录"
              title="编辑标题或标签"
              onClick={() => openEditor(hoverImg.html, "", hoverImg.docId, hoverImg.pageNumber)}
              className="inline-flex size-7 items-center justify-center rounded-[7px] text-ink-soft transition-[transform,background-color,color] [transition-duration:var(--dur-micro)] ease-out-snappy can-hover:hover:bg-hover-soft can-hover:hover:text-ink active:scale-[0.97]"
            >
              <Pencil className="h-3 w-3" strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {mobile ? (
        <BottomSheet
          open={open}
          onClose={() => handleOpenChange(false)}
          title="保存摘录"
          subtitle={activeDocName ? `来自《${activeDocName}》` : undefined}
        >
          <div data-tip-toolbar className="pb-2">
            {formBody}
            <div className="mt-4 border-t border-line-light pt-3">{footer}</div>
          </div>
        </BottomSheet>
      ) : (
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogContent
            data-tip-toolbar
            showCloseButton
            overlayClassName="z-[80]"
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="z-[80] flex max-h-[82dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[540px]"
          >
            <div className="shrink-0 border-b border-line-light px-6 py-4 pr-12">
              <DialogTitle>保存摘录</DialogTitle>
              <DialogDescription className={activeDocName ? "mt-1 text-[12.5px]" : "sr-only"}>
                {activeDocName ? `来自《${activeDocName}》` : "整理摘录标题、内容与标签后保存到笔记"}
              </DialogDescription>
            </div>

            <div className="ios-scroll min-h-0 flex-1 overflow-y-auto px-6 py-4">
              {formBody}
            </div>

            <div className="shrink-0 border-t border-line-light px-6 py-3.5">
              {footer}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
