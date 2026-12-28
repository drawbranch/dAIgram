import { useState } from 'react'

/** A setting of this browser that is off until switched on. */
export function useStoredFlag(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try { return window.localStorage.getItem(key) === 'on' } catch { return false }
  })
  const toggle = (): void => setOn((was) => {
    try { window.localStorage.setItem(key, was ? 'off' : 'on') } catch { /* per-viewer convenience only */ }
    return !was
  })
  return [on, toggle]
}
