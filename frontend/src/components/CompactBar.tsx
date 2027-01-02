import { useEffect, useState } from 'react'
import { ConnectionStatus } from './HeaderStatus'
import { MenuItems } from './MenuItems'
import type { NavLink } from '../utils/navLinks'
import type { MenuItem } from '../utils/fileActions'

interface Props {
  panelOpen: boolean
  connected: boolean
  readOnly: boolean
  locked: boolean
  openComments: number
  commentsOpen: boolean
  aiOpen: boolean
  unread: number
  syncing: boolean
  canSync: boolean
  syncFailed: boolean
  unsaved: boolean
  menuItems: MenuItem[]
  /** The host's own section, which goes first. */
  hostLinks: NavLink[]
  navLinks: NavLink[]
  onPanel: () => void
  onLock: () => void
  onComments: () => void
  onAi: () => void
  onSync: () => void
}

// The header on a narrow screen: one row of what is used most, the rest behind "More".
export function CompactBar(props: Props): JSX.Element {
  const [moreOpen, setMoreOpen] = useState(false)
  const close = (): void => setMoreOpen(false)
  useEffect(() => {
    if (!moreOpen) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setMoreOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])
  return (
    <div className="compact-bar">
      <button className={props.panelOpen ? 'btn-primary' : 'btn-secondary'} onClick={props.onPanel} aria-pressed={props.panelOpen} aria-label="Canvases">☰</button>
      <ConnectionStatus connected={props.connected} short />
      {props.connected && props.syncFailed && <span className="status-problem">Not saved</span>}
      {props.readOnly ? <span className="read-only">Read-only</span> : (<>
      <button className={props.locked ? 'btn-secondary' : 'btn-primary'} onClick={props.onLock} aria-pressed={!props.locked}>{props.locked ? 'Edit' : 'Done'}</button>
      <button className={props.commentsOpen ? 'btn-primary' : 'btn-secondary'} onClick={props.onComments} aria-pressed={props.commentsOpen}>
        Comments{props.openComments > 0 ? ` (${props.openComments})` : ''}
      </button>
      <button className={props.aiOpen ? 'btn-primary' : 'btn-secondary'} onClick={props.onAi} aria-pressed={props.aiOpen}>Chat{props.unread > 0 && <span className="chat-unread" aria-label={`${props.unread} unread`}>{props.unread}</span>}</button>
      </>)}
      <button className="btn-secondary" onClick={() => setMoreOpen((open) => !open)} aria-expanded={moreOpen} aria-haspopup="menu" aria-label={props.syncFailed ? 'More (not saved)' : 'More'}>
        ⋯{(props.syncFailed || props.unsaved) && <span className={`unsaved-mark${props.syncFailed ? '' : ' pending'}`} />}
      </button>
      {moreOpen && (
        <>
          <div className="more-backdrop" onClick={close} />
          <div className="more-menu" role="menu">
            {props.hostLinks.map((link) => <a key={link.href} role="menuitem" href={link.href}>{link.label}</a>)}
            {props.hostLinks.length > 0 && <hr />}
            {!props.readOnly && <button role="menuitem" onClick={() => { close(); props.onSync() }} disabled={!props.canSync}>{props.syncing ? 'Saving…' : props.syncFailed ? 'Save now (not saved)' : 'Save now'}</button>}
            <MenuItems items={props.menuItems} close={close} />
            {props.navLinks.map((link) => <a key={link.href} role="menuitem" href={link.href}>{link.label}</a>)}
          </div>
        </>
      )}
    </div>
  )
}
