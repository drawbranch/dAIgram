import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { PanelRow } from './PanelRow'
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
    const { label, href, title = label } = shown.action
    const query = new URLSearchParams({ canvas: canvasId, ...shown.target, embed: '1' })
    dialog = (
      <div className="dialog-backdrop" onClick={close}>
        <div className="dialog" role="dialog" aria-label={title} onClick={(event) => event.stopPropagation()}>
          <div className="dialog-head">
            <strong>{title}</strong>
            <button className="btn-secondary" onClick={close} aria-label="Close">×</button>
          </div>
          <iframe className="dialog-panel" title={title} src={`${href}${href.includes('?') ? '&' : '?'}${query}`} sandbox="allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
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

interface SectionProps {
  says?: HostSays
  onAction: (action: HostAction) => void
  /** The panel's own section: host actions of the same group are listed in it, ahead of its rows. */
  own?: { heading: string; rows: ReactNode }
}

/** The host's note, details, primary button and grouped rows, as a panel shows them. */
export function HostSection({ says, onAction, own }: SectionProps): JSX.Element | null {
  const { note, details, actions } = says ?? { details: [], actions: [] }
  if (!own && !note && !details.length && !actions.length) return null
  const primary = actions.find((action) => action.primary)
  const sections = new Map<string, { heading?: string; actions: HostAction[] }>([['', { actions: [] }]])
  for (const action of actions) {
    if (action === primary) continue
    const key = action.group?.toLowerCase() ?? ''
    const section = sections.get(key) ?? { heading: action.group, actions: [] }
    section.actions.push(action)
    sections.set(key, section)
  }
  const ownKey = own?.heading.toLowerCase()
  const joined = (ownKey && sections.get(ownKey)?.actions) || []
  if (ownKey) sections.delete(ownKey)
  const rows = (list: HostAction[]): JSX.Element[] => list.map((action, i) => <PanelRow key={i} icon={action.icon} note={action.note} onClick={() => onAction(action)}>{action.label}</PanelRow>)
  return (
    <div className="host-says">
      {note && <p className="host-note">{note}</p>}
      {details.length > 0 && (
        <dl>
          {details.map(({ label, value }, i) => <div key={i} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
      {primary && <button className="btn-primary panel-primary" onClick={() => onAction(primary)}>{primary.label}</button>}
      {[...sections.values()].filter((section) => section.actions.length).map((section) => (
        <PanelSection key={section.heading ?? ''} heading={section.heading}>{rows(section.actions)}</PanelSection>
      ))}
      {own && <PanelSection heading={own.heading}>{rows(joined)}{own.rows}</PanelSection>}
    </div>
  )
}

export function PanelSection({ heading, children }: { heading?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="panel-rows" role="group" aria-label={heading}>
      {heading && <h4 className="panel-heading" aria-hidden="true">{heading}</h4>}
      {children}
    </div>
  )
}
