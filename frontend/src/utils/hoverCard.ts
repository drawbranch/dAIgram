import { useEffect, useRef } from 'react'
import type { PointerEvent } from 'react'

export interface HoverHandlers {
  onPointerEnter?: (event: PointerEvent) => void
  onPointerLeave?: (event: PointerEvent) => void
}

// Long enough that passing over a badge opens nothing, and to cross the gap from a badge to its card.
const OPEN_AFTER = 150
const CLOSE_AFTER = 300

/** Shows a badge's card while a mouse rests on the badge or the card. */
export function useHoverCard(enabled: boolean, show: (id: string) => void, hide: () => void): {
  badge: (id: string) => HoverHandlers
  card: HoverHandlers
  cancel: () => void
} {
  const timer = useRef<number>()
  const cancel = (): void => window.clearTimeout(timer.current)
  const after = (ms: number, run: () => void): void => {
    cancel()
    timer.current = window.setTimeout(run, ms)
  }
  useEffect(() => cancel, [])
  const leave = (event: PointerEvent): void => { if (event.pointerType === 'mouse') after(CLOSE_AFTER, hide) }
  return {
    badge: (id) => (!enabled ? {} : {
      // Not while something is being dragged across the badge.
      onPointerEnter: (event) => { if (event.pointerType === 'mouse' && !event.buttons) after(OPEN_AFTER, () => show(id)) },
      onPointerLeave: leave
    }),
    card: { onPointerEnter: cancel, onPointerLeave: leave },
    cancel
  }
}
