import { useCallback, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { evidenceOf, evidenceReference } from '../utils/evidence'
import { badgePoint } from '../utils/evidenceHit'
import { shownAt } from '../utils/links'
import { EvidenceCard } from './EvidenceCard'
import { useHoverCard } from '../utils/hoverCard'

interface Props {
  elements: readonly ExcalidrawElement[]
  template: string | null
  /** A selected element has a handle where its badge sits (a corner, an arrow's middle): the badge moves clear of it. */
  selected: Readonly<Record<string, boolean>>
  toScreen: (point: { x: number; y: number }) => { x: number; y: number }
  zoom: number
  hover: boolean
}

export function EvidenceBadges({ elements, template, selected, toScreen, zoom, hover }: Props): JSX.Element | null {
  const [open, setOpen] = useState<{ id: string; hover?: boolean } | null>(null)
  const openId = open?.id ?? null
  const close = useCallback(() => setOpen(null), [])
  const resting = useHoverCard(hover,
    (id) => setOpen((now) => (now && !now.hover ? now : { id, hover: true })),
    () => setOpen((now) => (now?.hover ? null : now)))
  // Zoomed far out the badges would pile up on a diagram too small to read.
  if (zoom < 0.4) {
    if (open) setOpen(null)
    return null
  }
  const scale = Math.min(1, Math.max(0.6, zoom))
  const labels = new Map(elements.flatMap((e) => (e.type === 'text' && e.containerId && !e.isDeleted ? [[e.containerId, e] as const] : [])))
  const byId = new Map(elements.map((e) => [e.id, e]))
  let card: JSX.Element | null = null

  const badges = (
    <>
      {elements.map((element) => {
        const evidence = !element.isDeleted && evidenceOf(element)
        if (!evidence) return null
        const label = labels.get(element.id)
        const beside = element.type === 'arrow' && !!label
        const point = badgePoint(element, label)
        if (!shownAt(element, byId, point)) return null
        const at = toScreen(point)
        if (openId === element.id) {
          const pin = (): void => { resting.cancel(); if (open?.hover) setOpen({ id: element.id }) }
          card = <EvidenceCard key={element.id} evidence={evidence} sourceTemplate={template} at={at} onClose={close} hover={resting.card} onPin={pin} />
        }
        const title = [evidence.grade, evidenceReference(evidence)].filter(Boolean).join(' · ')
        return (
          <button
            key={element.id}
            className="evidence-badge"
            data-grade={evidence.grade}
            data-beside={beside || undefined}
            data-selected={(selected[element.id] && !beside) || undefined}
            title={title}
            aria-label={`Evidence: ${title}`}
            aria-expanded={openId === element.id}
            style={{ left: at.x, top: at.y, '--scale': scale } as CSSProperties}
            {...resting.badge(element.id)}
            onClick={() => { resting.cancel(); setOpen(openId === element.id && !open?.hover ? null : { id: element.id }) }}
          >{'</>'}</button>
        )
      })}
    </>
  )
  // A card whose element has gone must not come back with it, on an undo.
  if (open && !card) setOpen(null)
  // The card has a layer of its own, above the editor's controls; the badges stay under them.
  return (
    <>
      <div className="comment-layer evidence-layer">{badges}</div>
      <div className="comment-layer evidence-card-layer">{card}</div>
    </>
  )
}
