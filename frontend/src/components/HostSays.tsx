import { useCallback, useEffect, useState } from 'react'
import { fetchHostAnswers } from '../utils/navLinks'
import type { HostAction, HostAnswers, HostSays } from '../utils/navLinks'

export type HostTarget = { frame: string } | { element: string }

interface Host {
  ofFrame: (id: string) => HostSays | undefined
  ofElement: (id: string) => HostSays | undefined
  open: (action: HostAction, target: HostTarget) => void
  /** The page an action opened. It stays while the scene reloads, with what was typed in it. */
  dialog: JSX.Element | null
}

const NOTHING: HostAnswers = { frames: [], elements: [] }

/** What the host says about the canvas's frames and elements. `askHost` is off for a viewer or a locked canvas, and without a host. */
export function useHost(canvasId: string, askHost: boolean, runsDone: number): Host {
  const [host, setHost] = useState<HostAnswers>(NOTHING)
  const [shown, setShown] = useState<{ action: HostAction; target: HostTarget } | null>(null)
  const load = useCallback(() => {
    if (askHost) void fetchHostAnswers(canvasId).then((found) => { if (found) setHost(found) })
  }, [canvasId, askHost])
  useEffect(() => {
    if (!askHost) { setHost(NOTHING); setShown(null) }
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
  const close = useCallback(() => { setShown(null); load() }, [load])
  useEffect(() => {
    if (!shown) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown, close])

  let dialog: JSX.Element | null = null
  if (shown) {
    const { label, href } = shown.action
    const query = new URLSearchParams({ canvas: canvasId, ...shown.target, embed: '1' })
    dialog = (
      <div className="dialog-backdrop" onClick={close}>
        <div className="dialog" role="dialog" aria-label={label} onClick={(event) => event.stopPropagation()}>
          <div className="dialog-head">
            <strong>{label}</strong>
            <button className="btn-secondary" onClick={close} aria-label="Close">×</button>
          </div>
          <iframe className="dialog-panel" title={label} src={`${href}${href.includes('?') ? '&' : '?'}${query}`} sandbox="allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
        </div>
      </div>
    )
  }

  return {
    ofFrame: (id) => (askHost ? host.frames.find((f) => f.frame === id) ?? host.otherFrames : undefined),
    ofElement: (id) => (askHost ? host.elements.find((e) => e.element === id) ?? host.otherElements : undefined),
    open: (action, target) => setShown({ action, target }),
    dialog
  }
}

/** The host's note, details and buttons, as a panel shows them. */
export function HostSection({ says, onAction }: { says: HostSays; onAction: (action: HostAction) => void }): JSX.Element | null {
  const { note, details, actions } = says
  if (!note && !details.length && !actions.length) return null
  return (
    <div className="host-says">
      {note && <p className="host-note">{note}</p>}
      {details.length > 0 && (
        <dl>
          {details.map(({ label, value }, i) => <div key={i} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
      {actions.length > 0 && (
        <div className="panel-buttons">
          {actions.map((action, i) => (
            <button key={i} className={action.primary ? 'btn-primary' : 'btn-secondary'} onClick={() => onAction(action)}>{action.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}
