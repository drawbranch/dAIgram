import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CopyLinkButton } from './CopyLinkButton'
import { HostSection } from './HostSays'
import { PanelRow } from './PanelRow'
import type { HostAction, HostSays } from '../utils/navLinks'
import type { Frame } from '../utils/frames'
import { toolbarBox } from '../utils/toolbarOffsets'

// Excalidraw draws each frame's name as an element of its own, and only while the frame is in view.
const nameOf = (id: string): HTMLElement | null => document.querySelector(`.excalidraw [id$="-frame-name-${CSS.escape(id)}"]`)

export function frameNameAt(frames: readonly Frame[], clientX: number, clientY: number): string | null {
  return frames.find(({ id }) => {
    const box = nameOf(id)?.getBoundingClientRect()
    return !!box && clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
  })?.id ?? null
}

interface ViewState {
  openMenu: unknown
  openPopup: unknown
  openDialog: unknown
  openSidebar: unknown
  contextMenu: unknown
  editingFrame: string | null
}

interface Props {
  /** Off while the scene reloads. */
  ready: boolean
  frames: Frame[]
  selected: Frame | undefined
  appState: ViewState | undefined
  toScreen: (point: { x: number; y: number }) => { x: number; y: number }
  compact: boolean
  /** The end of the editor's format panel, where there is one: the frame's panel is a card of its own without. */
  slot: HTMLElement | null
  hostOf: (id: string) => HostSays | undefined
  onAction: (action: HostAction, frame: string) => void
  onSelect: (id: string | null) => void
  onZoom: (id: string) => void
  onExport?: (id: string) => void
  onResize?: (id: string) => void
  canResize: boolean
}

const PANEL_WIDTH = 240
// Where the editor's own format panel ends, and where its top right buttons do.
const LEFT_PANEL = 232
const TOP_BUTTONS = 56
// A name's button and the gap before it.
const BUTTON_ROOM = 30

type Place = { className: string; style: { left?: number; top?: number; right?: number; bottom?: number } }

/** The frames' buttons beside their names, and the panel of the selected frame. */
export function FrameTools({ ready, frames, selected, appState, toScreen, compact, slot, hostOf, onAction, onSelect, onZoom, onExport, onResize, canResize }: Props): JSX.Element {
  // A menu, a popup or a dialog of the editor's would otherwise open under the card.
  const busy = !slot && !!appState && !!(appState.openMenu || appState.openPopup || appState.openDialog || appState.contextMenu || (compact && appState.openSidebar))
  const shown = ready && !busy ? selected : undefined
  const floating = slot ? undefined : shown

  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [names, setNames] = useState<{ id: string; left: number; top: number }[]>([])
  const [place, setPlace] = useState<Place>({ className: 'docked', style: {} })
  // Read from the page after every render: the editor has drawn its names and panels by then.
  useLayoutEffect(() => {
    const stage = layer.current?.getBoundingClientRect()
    if (!stage) return
    const boxes = !ready ? [] : frames.flatMap(({ id }) => {
      const box = nameOf(id)?.getBoundingClientRect()
      return box ? [{ id, box }] : []
    })
    // Zoomed out, a button would lie over the next frame's name; the name and the list still select its own frame.
    const found = boxes.filter(({ id, box }) => id !== appState?.editingFrame && !boxes.some(({ box: other }) =>
      other !== box && other.left < box.right + BUTTON_ROOM && other.right > box.right && other.top < box.bottom && other.bottom > box.top
    )).map(({ id, box }) => ({ id, left: Math.round(box.right - stage.left + 6), top: Math.round(box.top - stage.top + box.height / 2) }))
    if (JSON.stringify(found) !== JSON.stringify(names)) setNames(found)

    if (!floating) return
    let next: Place
    if (compact) {
      // The editor's bottom bar, which is there but hidden while the canvas is locked.
      const bar = document.querySelector('.excalidraw .App-bottom-bar > .Island')
      const box = bar && getComputedStyle(bar).visibility !== 'hidden' ? bar.getBoundingClientRect() : null
      next = { className: 'sheet', style: { bottom: box?.height ? Math.round(stage.bottom - box.top + 8) : 12 } }
    } else {
      const sidebar = appState?.openSidebar ? document.querySelector('.excalidraw .sidebar')?.getBoundingClientRect().width ?? 0 : 0
      const corner = toScreen({ x: floating.x + floating.width, y: floating.y })
      const left = Math.round(corner.x + 12)
      // Beside the frame where there is room, so that nothing on it is covered; in the corner otherwise.
      if (left >= LEFT_PANEL && left + PANEL_WIDTH + 8 <= stage.width - sidebar) {
        const highest = Math.max(TOP_BUTTONS, (toolbarBox()?.bottom ?? 0) + 8)
        const lowest = stage.height - (panel.current?.offsetHeight ?? 0) - 64
        next = { className: 'beside', style: { left, top: Math.round(Math.max(highest, Math.min(corner.y, lowest))) } }
      } else next = { className: 'docked', style: sidebar ? { right: Math.round(sidebar + 16) } : {} }
    }
    if (JSON.stringify(next) !== JSON.stringify(place)) setPlace(next)
  })

  // The editor hears keys only while the canvas has the focus, and in view mode lets nothing go.
  useEffect(() => {
    if (!shown) return
    const onKey = (event: KeyboardEvent): void => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName))
      if (event.key === 'Escape' && !typing && !document.querySelector('.dialog-backdrop')) onSelect(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const body = shown && (
    <HostSection says={hostOf(shown.id)} onAction={(action) => onAction(action, shown.id)} own={{
      heading: 'Frame',
      rows: (
        <>
          <PanelRow icon="zoom" onClick={() => onZoom(shown.id)}>Zoom to frame</PanelRow>
          {onResize && <PanelRow icon="resize" disabled={!canResize} title={canResize ? undefined : 'Nothing to resize: the frame is empty, locked or already fits'} onClick={() => onResize(shown.id)}>Resize to contents</PanelRow>}
          <PanelRow icon="download" disabled={!onExport} onClick={() => onExport?.(shown.id)}>Export</PanelRow>
          <CopyLinkButton id={shown.id} />
        </>
      )
    }} />
  )

  return (
    <>
      <div ref={layer} className="comment-layer evidence-layer">
        {names.map(({ id, left, top }) => {
          const frame = frames.find((f) => f.id === id)
          if (!frame) return null
          const note = hostOf(id)?.note
          return (
            <button key={id} className="frame-open" style={{ left, top }} data-noted={note ? true : undefined} aria-label={`Open the panel of ${frame.name}`} title={note ?? 'Frame panel'} onClick={() => onSelect(id)}>⋯</button>
          )
        })}
      </div>
      {shown && slot && createPortal(
        <div className="element-actions in-panel" role="region" aria-label="Frame panel">
          {body}
        </div>, slot)}
      {floating && (
        <div ref={panel} className={`frame-panel ${place.className}`} style={place.style} role="region" aria-label="Frame panel">
          <div className="frame-panel-head">
            <strong title={floating.name}>{floating.name}</strong>
            <button onClick={() => onSelect(null)} aria-label="Close frame panel">×</button>
          </div>
          {body}
        </div>
      )}
    </>
  )
}
