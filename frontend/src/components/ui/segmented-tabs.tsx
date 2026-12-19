import { useLayoutEffect, useRef, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

interface SegmentedTabsProps {
  tabs: { label: string; value: string; icon?: LucideIcon; disabled?: boolean }[]
  value: string
  onChange: (v: string) => void
  className?: string
  size?: "sm" | "md"
}

/** 分段切换（胶囊轨道 + GPU clip-path 阻尼滑动纯白激活胶囊；jsdom 无布局尺寸时回退为激活按钮实底） */
export function SegmentedTabs({ tabs, value, onChange, className, size = "md" }: SegmentedTabsProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const hasMeasuredRef = useRef(false)
  const [indicator, setIndicator] = useState<{
    left: number
    right: number
    ready: boolean
    animated: boolean
  }>({
    left: 0,
    right: 0,
    ready: false,
    animated: false,
  })

  useLayoutEffect(() => {
    const container = containerRef.current
    const activeButton = buttonRefs.current.get(value)
    if (!container || !activeButton) {
      setIndicator((prev) => (prev.ready ? { ...prev, ready: false } : prev))
      return
    }

    const measure = (animated: boolean) => {
      const width = activeButton.offsetWidth
      const trackWidth = container.clientWidth
      if (!width || !trackWidth) return
      const left = activeButton.offsetLeft
      const right = Math.max(0, trackWidth - left - width)
      setIndicator((prev) => {
        if (prev.ready && prev.left === left && prev.right === right) return prev
        return { left, right, ready: true, animated }
      })
      hasMeasuredRef.current = true
    }

    measure(hasMeasuredRef.current)

    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure(false))
    observer.observe(container)
    observer.observe(activeButton)
    return () => observer.disconnect()
  }, [value, tabs])

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative inline-flex self-start w-fit max-w-full overflow-x-auto items-center gap-0.5 p-1 rounded-full bg-paper-2 border border-line-light select-none",
        className,
      )}
      role="tablist"
    >
      {indicator.ready && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-1 inset-x-0 rounded-full bg-surface shadow-sm",
            indicator.animated && "segmented-tab-pill",
          )}
          style={{
            clipPath: `inset(0px ${indicator.right}px 0px ${indicator.left}px round 9999px)`,
          }}
        />
      )}
      {tabs.map((tab) => {
        const active = tab.value === value
        const Icon = tab.icon
        return (
          <button
            key={tab.value}
            ref={(node) => {
              if (node) buttonRefs.current.set(tab.value, node)
              else buttonRefs.current.delete(tab.value)
            }}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={tab.disabled}
            onClick={() => onChange(tab.value)}
            className={cn(
              "relative z-10 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shrink-0 rounded-full font-medium transition-[color,background-color,transform] [transition-duration:var(--dur-micro)] ease-out-snappy focus-ring active:scale-[0.98] motion-reduce:active:scale-100",
              size === "sm" ? "h-7 px-3 text-small" : "h-8 px-3.5 text-caption",
              active
                ? cn("text-primary", !indicator.ready && "bg-surface shadow-sm")
                : "text-ink-soft can-hover:hover:text-ink",
            )}
          >
            {Icon && <Icon className="w-3.5 h-3.5" strokeWidth={2} />}
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}
