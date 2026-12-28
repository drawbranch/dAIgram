import { useEffect } from 'react'

/** A row's menu closes on Escape, and on a press anywhere but on it or the button that opens it. */
export function useCloseMenu(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return
    // On the click, not the press: the menu takes room in the list, and closing early would move what is being pressed.
    const onPress = (event: MouseEvent): void => {
      if (!(event.target instanceof Element && event.target.closest('.canvas-menu, .canvas-more'))) close()
    }
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('click', onPress, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('click', onPress, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, close])
}
