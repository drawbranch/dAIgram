import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyText } from '../utils/clipboard'

/** The button that a click on a shape brings up while the canvas cannot be edited, where its text cannot be selected. */
export function CopyTextButton({ at, text, onDone }: { at: { x: number; y: number }; text: string; onDone: () => void }): JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [place, setPlace] = useState({ left: at.x, top: at.y })

  // Above the click, clear of a finger, and kept within the canvas.
  useLayoutEffect(() => {
    const own = button.current
    const room = own?.offsetParent
    if (!own || !room) return
    const left = Math.max(8, Math.min(at.x - own.offsetWidth / 2, room.clientWidth - own.offsetWidth - 8))
    const above = at.y - own.offsetHeight - 12
    const top = above < 8 ? at.y + 16 : above
    if (left !== place.left || top !== place.top) setPlace({ left, top })
  })

  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(onDone, 1200)
    return () => clearTimeout(timer)
  }, [state])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onDone() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="comment-layer evidence-card-layer">
      <button ref={button} className="copy-text" style={place} title={text.length > 120 ? `${text.slice(0, 120)}…` : text}
        onClick={() => void copyText(text).then((done) => setState(done ? 'copied' : 'failed'))}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy text'}
      </button>
    </div>
  )
}
