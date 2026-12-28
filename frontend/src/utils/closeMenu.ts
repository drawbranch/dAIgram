import { useEffect } from 'react'

/** A row's menu closes on Escape, and on a press anywhere but on it or the button that opens it. */
export function useCloseMenu(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onPress = (event: PointerEvent): void => {
      if (!(event.target instanceof Element && event.target.closest('.canvas-menu, .canvas-more'))) close()
    }
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, close])
}
