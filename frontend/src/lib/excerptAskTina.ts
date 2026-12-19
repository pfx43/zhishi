export interface ExcerptAskPayload {
  text: string
  docId?: string | null
  docName?: string | null
  pageNumber?: number | null
  prompt: string
}

type ExcerptAskHandler = (payload: ExcerptAskPayload) => void

let activeHandler: ExcerptAskHandler | null = null

export const TIP_SAVED_EVENT = "zhujian:tip-saved"

/** 注册当前页面的唯一 Tina 预填入口（遵循单对话流铁律）。 */
export function registerExcerptAskHandler(handler: ExcerptAskHandler): () => void {
  activeHandler = handler
  return () => {
    if (activeHandler === handler) activeHandler = null
  }
}

export function hasExcerptAskHandler(): boolean {
  return activeHandler != null
}

export function dispatchExcerptAsk(payload: ExcerptAskPayload): boolean {
  if (!activeHandler) return false
  activeHandler(payload)
  return true
}

export function formatExcerptAskPrompt({
  text,
  docName,
  pageNumber,
}: {
  text: string
  docName?: string | null
  pageNumber?: number | null
}): string {
  const clean = text.replace(/\r\n/g, "\n").trim()
  const clipped = clean.length > 800 ? `${clean.slice(0, 800)}…` : clean
  const source = [docName ? `《${docName}》` : "", pageNumber != null ? `第 ${pageNumber} 页` : ""]
    .filter(Boolean)
    .join(" ")
  const quoted = clipped
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")
  return source
    ? `关于${source}的这段内容：\n${quoted}\n\n请帮我解释一下：`
    : `关于这段内容：\n${quoted}\n\n请帮我解释一下：`
}

export function notifyTipSaved(documentId?: string | null): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(TIP_SAVED_EVENT, { detail: { documentId: documentId || null } }))
}

export function onTipSaved(listener: (documentId: string | null) => void): () => void {
  if (typeof window === "undefined") return () => {}
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ documentId?: string | null }>).detail
    listener(detail?.documentId ?? null)
  }
  window.addEventListener(TIP_SAVED_EVENT, handler)
  return () => window.removeEventListener(TIP_SAVED_EVENT, handler)
}
