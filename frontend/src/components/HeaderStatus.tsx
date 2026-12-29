// The header's connection dot and save button: quiet while all is well, in words when it is not.
export function ConnectionStatus({ connected, short }: { connected: boolean; short?: boolean }): JSX.Element {
  const label = connected ? 'Connected' : 'Disconnected'
  return (
    <span className="status">
      <span className={`status-dot ${connected ? 'status-connected' : 'status-disconnected'}`} role="img" aria-label={label} title={label} />
      {!connected && <span className="status-problem" aria-hidden="true">{short ? 'Offline' : label}</span>}
    </span>
  )
}

interface SaveProps {
  status: 'idle' | 'syncing' | 'success' | 'error'
  unsaved: boolean
  savedAt: string
  disabled: boolean
  onSave: () => void
}

export function SaveControl({ status, unsaved, savedAt, disabled, onSave }: SaveProps): JSX.Element {
  const state = status === 'syncing' ? 'Saving…'
    : status === 'error' ? 'Not saved'
    : unsaved ? 'Unsaved changes'
    : savedAt ? `Saved ${savedAt}` : ''
  return (
    <span className="sync-controls">
      {status === 'error' && <span id="save-state" className="sync-error status-problem">Not saved</span>}
      {status === 'syncing' && <span id="save-state" className="sync-state">Saving…</span>}
      <button
        className="btn-secondary save-button"
        onClick={onSave}
        disabled={disabled}
        aria-label="Save now"
        aria-describedby="save-state"
        title={state ? `Save now (${state})` : 'Save now'}
      >
        {status === 'syncing' ? <span className="spinner" /> : status === 'success' ? (
          <svg className="sync-success" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l5 5L20 7" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 4v5h7V4M8 20v-6h8v6" /></svg>
        )}
        {unsaved && status === 'idle' && <span className="unsaved-mark pending" />}
        {status === 'error' && <span className="unsaved-mark" />}
      </button>
      {/* One element carries the description: the words when they show, else this. */}
      {status !== 'error' && status !== 'syncing' && <span id="save-state" className="sr-only">{state}</span>}
    </span>
  )
}
