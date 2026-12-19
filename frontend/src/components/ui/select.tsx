import * as React from "react"
import * as SelectPrimitive from "@radix-ui/react-select"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"

import { cn } from "@/lib/utils"

function Select({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default" | "lg"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "group flex w-fit min-w-0 items-center justify-between gap-2 rounded-md border border-line bg-surface text-ink whitespace-nowrap outline-none select-none cursor-pointer",
        "min-h-[44px] md:min-h-0",
        "data-[size=sm]:h-8 data-[size=sm]:px-2.5 data-[size=sm]:text-[16px] md:data-[size=sm]:text-[13px]",
        "data-[size=default]:h-9 data-[size=default]:px-3 data-[size=default]:text-[16px] md:data-[size=default]:text-[13.5px]",
        "data-[size=lg]:h-10 data-[size=lg]:px-3.5 data-[size=lg]:text-[16px] lg:data-[size=lg]:text-[14px]",
        "transition-[border-color,box-shadow,background-color] [transition-duration:var(--dur-micro)] ease-out-snappy",
        "data-[placeholder]:text-ink-disabled",
        "can-hover:hover:border-line-strong",
        "data-[state=open]:border-sea data-[state=open]:ring-2 data-[state=open]:ring-sea/15",
        "focus-visible:border-sea focus-visible:ring-2 focus-visible:ring-sea/20",
        "aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:border-danger aria-[invalid=true]:focus-visible:ring-danger/20",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "[&_[data-slot=select-value]]:min-w-0 [&_[data-slot=select-value]]:truncate [&_[data-slot=select-value]]:text-left",
        "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 text-ink-disabled transition-transform [transition-duration:var(--dur-micro)] ease-out-snappy group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  position = "popper",
  align = "start",
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          "relative z-[60] max-h-[min(var(--radix-select-content-available-height),20rem)] min-w-[8rem] origin-[var(--radix-select-content-transform-origin)] overflow-x-hidden overflow-y-auto rounded-md border border-line bg-surface-elevated text-ink shadow-float outline-none",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:var(--dur-normal)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:[animation-duration:130ms] [animation-timing-function:var(--ease-out-snappy)] motion-reduce:![animation-duration:120ms] motion-reduce:[animation-timing-function:ease]",
          "motion-safe:data-[state=open]:zoom-in-[0.96] motion-safe:data-[state=closed]:zoom-out-[0.96]",
          className
        )}
        position={position}
        align={align}
        sideOffset={sideOffset}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("text-ink-disabled px-2.5 py-1.5 text-[12px] font-medium", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-pointer items-center gap-2 rounded-xs py-1.5 pr-8 pl-2.5 text-[13.5px] leading-[1.4] text-ink outline-none select-none min-h-[44px] md:min-h-[34px]",
        "transition-colors [transition-duration:var(--dur-micro)] ease-out-snappy",
        "focus:bg-ink/[0.05] focus:text-ink data-[highlighted]:bg-ink/[0.05] data-[highlighted]:text-ink",
        "data-[state=checked]:bg-sea-subtle data-[state=checked]:font-medium data-[state=checked]:text-sea",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className="absolute right-2.5 flex size-3.5 items-center justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-3.5 text-sea" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("bg-line-light pointer-events-none -mx-1 my-1 h-px", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1 text-ink-disabled",
        className
      )}
      {...props}
    >
      <ChevronUpIcon className="size-3.5" />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1 text-ink-disabled",
        className
      )}
      {...props}
    >
      <ChevronDownIcon className="size-3.5" />
    </SelectPrimitive.ScrollDownButton>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
