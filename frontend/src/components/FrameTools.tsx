import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fetchHostFrames } from '../utils/navLinks'
import type { HostAction, HostFrames, HostSays } from '../utils/navLinks'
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
  canvasId: string
  /** Off for a viewer or a locked canvas, and without a host. */
  askHost: boolean
  /** Off while the scene reloads: the panel goes, an open dialog stays with what was typed in it. */
  ready: boolean
  frames: Frame[]
  selected: Frame | undefined
  appState: ViewState | undefined
  toScreen: (point: { x: number; y: number }) => { x: number; y: number }
  compact: boolean
  onSelect: (id: string | null) => void
  onExport?: (id: string) => void
  onFit?: (id: string) => void
  canFit: boolean
  /** Goes up as AI runs finish, after which the host may say something else. */
  runsDone: number
}

const PANEL_WIDTH = 240
// Where the editor's own format panel ends, and where its top right buttons do.
const LEFT_PANEL = 232
const TOP_BUTTONS = 56

type Place = { className: string; style: { left?: number; top?: number; right?: number; bottom?: number } }

/** The frames' buttons beside their names, the panel of the selected frame, and the host's dialog. */
export function FrameTools({ canvasId, runsDone, askHost, ready, frames, selected, appState, toScreen, compact, onSelect, onExport, onFit, canFit }: Props): JSX.Element {
  const [host, setHost] = useState<HostFrames>({ frames: [] })
  const [open, setOpen] = useState<(HostAction & { frame: string }) | null>(null)
  const load = useCallback(() => {
    if (askHost) void fetchHostFrames(canvasId).then((found) => { if (found) setHost(found) })
  }, [canvasId, askHost])
  useEffect(() => {
    if (!askHost) { setHost({ frames: [] }); setOpen(null) }
    load()
  }, [load])
  // Asked again a little later too: a host may only learn what a run did once it is over.
  useEffect(() => {
    if (!runsDone) return
    load()
    const timer = setTimeout(load, 5000)
    return () => clearTimeout(timer)
  }, [runsDone])
  // What the page changed may have changed what it offers.
  const close = useCallback(() => { setOpen(null); load() }, [load])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  const hostOf = (id: string): HostSays | undefined => (askHost ? host.frames.find((f) => f.frame === id) ?? host.other : undefined)
  // A menu, a popup or a dialog of the editor's would otherwise open under the panel.
  const busy = !!appState && !!(appState.openMenu || appState.openPopup || appState.openDialog || appState.contextMenu || (compact && appState.openSidebar))
  const shown = ready && !busy ? selected : undefined

  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [names, setNames] = useState<{ id: string; left: number; top: number }[]>([])
  const [place, setPlace] = useState<Place>({ className: 'docked', style: {} })
  // Read from the page after every render: the editor has drawn its names and panels by then.
  useLayoutEffect(() => {
    const stage = layer.current?.getBoundingClientRect()
    if (!stage) return
    const found = !ready ? [] : frames.flatMap(({ id }) => {
      const box = id === appState?.editingFrame ? undefined : nameOf(id)?.getBoundingClientRect()
      return box ? [{ id, left: Math.round(box.right - stage.left + 6), top: Math.round(box.top - stage.top + box.height / 2) }] : []
    })
    if (JSON.stringify(found) !== JSON.stringify(names)) setNames(found)

    if (!shown) return
    let next: Place
    if (compact) {
      // The editor's bottom bar, which is there but hidden while the canvas is locked.
      const bar = document.querySelector('.excalidraw .App-bottom-bar > .Island')
      const box = bar && getComputedStyle(bar).visibility !== 'hidden' ? bar.getBoundingClientRect() : null
      next = { className: 'sheet', style: { bottom: box?.height ? Math.round(stage.bottom - box.top + 8) : 12 } }
    } else {
      const sidebar = appState?.openSidebar ? document.querySelector('.excalidraw .sidebar')?.getBoundingClientRect().width ?? 0 : 0
      const corner = toScreen({ x: shown.x + shown.width, y: shown.y })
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

  const info = shown && hostOf(shown.id)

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
      {shown && (
        <div ref={panel} className={`frame-panel ${place.className}`} style={place.style} role="region" aria-label="Frame panel">
          <div className="frame-panel-head">
            <strong title={shown.name}>{shown.name}</strong>
            <button onClick={() => onSelect(null)} aria-label="Close frame panel">×</button>
          </div>
          {info?.note && <p className="frame-panel-note">{info.note}</p>}
          {!!info?.details.length && (
            <dl>
              {info.details.map(({ label, value }, i) => <div key={i} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          )}
          {!!info?.actions.length && (
            <div className="frame-panel-buttons">
              {info.actions.map((action, i) => (
                <button key={i} className={action.primary ? 'btn-primary' : 'btn-secondary'} onClick={() => setOpen({ ...action, frame: shown.id })}>{action.label}</button>
              ))}
            </div>
          )}
          <div className="frame-panel-buttons">
            <button className="btn-secondary" disabled={!onExport} onClick={() => onExport?.(shown.id)}>Export</button>
            {onFit && <button className="btn-secondary" disabled={!canFit} onClick={() => onFit(shown.id)}>Fit to content</button>}
          </div>
        </div>
      )}
      {open && (
        <div className="dialog-backdrop" onClick={close}>
          <div className="dialog" role="dialog" aria-label={open.label} onClick={(event) => event.stopPropagation()}>
            <div className="dialog-head">
              <strong>{open.label}</strong>
              <button className="btn-secondary" onClick={close} aria-label="Close">×</button>
            </div>
            <iframe className="dialog-panel" title={open.label} src={`${open.href}${open.href.includes('?') ? '&' : '?'}canvas=${encodeURIComponent(canvasId)}&frame=${encodeURIComponent(open.frame)}&embed=1`} sandbox="allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
          </div>
        </div>
      )}
    </>
  )
}
