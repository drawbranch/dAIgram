import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, Dispatch, SetStateAction } from 'react'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { descriptionOf, MAX_DESCRIPTION } from '../utils/description'
import { evidenceOf } from '../utils/evidence'
import { halfway, isClosed, middleOf } from '../utils/evidenceHit'
import { shownAt } from '../utils/links'
import { useHoverCard, type HoverHandlers } from '../utils/hoverCard'

export interface Describing {
  id: string
  editing: boolean
  /** Opened by the pointer resting on its badge: it goes when the pointer does, unless clicked. */
  hover?: boolean
}

interface Props {
  elements: readonly ExcalidrawElement[]
  open: Describing | null
  onOpen: Dispatch<SetStateAction<Describing | null>>
  hover: boolean
  onSave: (id: string, description: string) => void
  locked: boolean
  /** A selected element has a resize handle where its badge sits: the badge moves clear of it. */
  selected: Readonly<Record<string, boolean>>
  toScreen: (point: { x: number; y: number }) => { x: number; y: number }
  zoom: number
}

// The badge sits on the top left corner: the evidence badge has the other one.
function corner(e: ExcalidrawElement): { x: number; y: number } {
  const [cx, cy, cos, sin] = [e.x + e.width / 2, e.y + e.height / 2, Math.cos(e.angle), Math.sin(e.angle)]
  return { x: cx - (e.width * cos - e.height * sin) / 2, y: cy - (e.width * sin + e.height * cos) / 2 }
}

// An arrow or an open line has no corner: the badge goes half way along, or before the label that is there.
const isPath = (e: ExcalidrawElement): boolean => e.type === 'arrow' || (e.type === 'line' && !isClosed(e))

function anchor(e: ExcalidrawElement, label: ExcalidrawElement | undefined): { x: number; y: number } {
  if (!isPath(e)) return corner(e)
  if (!label) return halfway(e)
  const middle = middleOf(e)
  return { x: middle.x - label.width / 2, y: middle.y }
}

/** Web addresses become links; everything else is shown as typed. */
const withLinks = (text: string): Array<string | JSX.Element> =>
  text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'])/).map((part, i) =>
    (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part))

interface CardProps {
  text: string
  editing: boolean
  locked: boolean
  at: { x: number; y: number }
  onEdit: () => void
  onSave: (text: string) => void
  onClose: () => void
  hover: HoverHandlers
  onPin: () => void
}

function DescriptionCard({ text, editing, locked, at, onEdit, onSave, onClose, hover, onPin }: CardProps): JSX.Element {
  const [draft, setDraft] = useState(text)
  const card = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ left: at.x, top: at.y + 14 })

  // Kept within the canvas, as the evidence card is.
  useLayoutEffect(() => {
    const own = card.current
    const room = own?.offsetParent
    if (!own || !room) return
    const left = Math.max(8, Math.min(at.x, room.clientWidth - own.offsetWidth - 8))
    const below = at.y + 14
    const top = Math.max(8, below + own.offsetHeight > room.clientHeight - 8 ? at.y - 14 - own.offsetHeight : below)
    if (left !== place.left || top !== place.top) setPlace({ left, top })
  })

  // Leaving the card keeps what was typed; only Escape and Cancel drop it.
  const keep = (): void => { if (editing && draft.trim() !== text) onSave(draft.trim()) }
  const leave = (): void => {
    keep()
    onClose()
  }

  useEffect(() => {
    const press = (event: PointerEvent): void => {
      const target = event.target as Element
      if (card.current?.contains(target)) return
      // A badge or the actions say themselves which card is open next, if any.
      if (target.closest?.('.description-badge, .element-actions')) keep()
      else leave()
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // A card the pointer only rested on must not take the Escape that ends a label being typed.
      const target = event.target as HTMLElement
      if (card.current?.contains(target) || !target.matches('input, textarea, [contenteditable]')) event.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('keydown', key, true)
    }
  })

  return (
    <div ref={card} className="evidence-card description-card" role="dialog" aria-label="Description" style={place} {...hover} onPointerDown={onPin}>
      <div className="evidence-head">
        <strong>Description</strong>
        <button className="evidence-close" aria-label="Close" onClick={leave}>×</button>
      </div>
      {editing ? (
        <form onSubmit={(event) => { event.preventDefault(); leave() }}>
          <textarea value={draft} maxLength={MAX_DESCRIPTION} rows={6} autoFocus aria-label="Description text" placeholder="What this is, what to know about it" onChange={(event) => setDraft(event.target.value)} />
          <span className="description-buttons">
            <button type="submit" className="btn-primary">Save</button>
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          </span>
        </form>
      ) : (
        <>
          <p className="description-text">{withLinks(text)}</p>
          {!locked && <button className="btn-secondary" onClick={onEdit}>Edit</button>}
        </>
      )}
    </div>
  )
}

/** A badge on every element that has a description, and the card that shows or edits one. */
export function DescriptionCards({ elements, open, onOpen, hover, onSave, locked, selected, toScreen, zoom }: Props): JSX.Element {
  const byId = new Map(elements.map((e) => [e.id, e]))
  const labels = new Map(elements.flatMap((e) => (e.type === 'text' && e.containerId && !e.isDeleted ? [[e.containerId, e] as const] : [])))
  const scale = Math.min(1, Math.max(0.6, zoom))
  const shown = open ? elements.find((e) => e.id === open.id && !e.isDeleted) : undefined
  const resting = useHoverCard(hover,
    (id) => onOpen((now) => (now && !now.hover ? now : { id, editing: false, hover: true })),
    () => onOpen((now) => (now?.hover ? null : now)))
  // A card whose element has gone must not come back with it, on an undo.
  useEffect(() => { if (open && !shown) onOpen(null) })
  return (
    <>
      <div className="comment-layer evidence-layer">
        {/* Zoomed far out the badges would pile up on a diagram too small to read. */}
        {zoom >= 0.4 && elements.map((element) => {
          const text = !element.isDeleted && descriptionOf(element)
          if (!text) return null
          const label = labels.get(element.id)
          const point = anchor(element, label)
          if (!shownAt(element, byId, point)) return null
          const at = toScreen(point)
          const before = isPath(element) && !!label
          return (
            <button
              key={element.id}
              className="description-badge"
              data-before={before || undefined}
              data-selected={(selected[element.id] && !before) || undefined}
              // The evidence badge is half way along a bare arrow too.
              data-shifted={(isPath(element) && !label && !selected[element.id] && evidenceOf(element)) ? true : undefined}
              title={text.length > 120 ? `${text.slice(0, 120)}…` : text}
              aria-label="Description"
              aria-expanded={open?.id === element.id}
              style={{ left: at.x, top: at.y, '--scale': scale } as CSSProperties}
              {...resting.badge(element.id)}
              onClick={() => { resting.cancel(); onOpen(open?.id === element.id && !open.hover ? null : { id: element.id, editing: false }) }}
            >≡</button>
          )
        })}
      </div>
      <div className="comment-layer evidence-card-layer">
        {shown && open && (
          <DescriptionCard
            key={`${open.id}:${open.editing}`}
            text={descriptionOf(shown) ?? ''}
            editing={open.editing && !locked}
            locked={locked}
            at={toScreen(anchor(shown, labels.get(shown.id)))}
            onEdit={() => onOpen({ id: shown.id, editing: true })}
            onSave={(text) => onSave(shown.id, text)}
            onClose={() => onOpen(null)}
            hover={resting.card}
            onPin={() => { resting.cancel(); if (open.hover) onOpen({ id: open.id, editing: open.editing }) }}
          />
        )}
      </div>
    </>
  )
}
