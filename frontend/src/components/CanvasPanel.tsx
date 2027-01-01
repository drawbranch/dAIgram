import { useCloseMenu } from '../utils/closeMenu'
import { askToConfirm } from '../utils/confirm'
import { useEffect, useRef, useState } from 'react'
import { createCanvas, deleteCanvas, duplicateCanvas, listWithFolders, moveCanvas, renameCanvas, saveOrder } from '../utils/canvasesClient'
import { FrameList, OtherFrames } from './FrameList'
import type { FrameListProps } from './FrameList'
import type { CanvasInfo } from '../utils/canvasesClient'

interface Props {
  currentId: string
  /** Only the open canvas's frames: the others are not this viewer's to list. */
  readOnly: boolean
  frames: FrameListProps
  onHide: () => void
  onList: (canvases: CanvasInfo[]) => void
  onSwitch: (id: string, frameId?: string) => void
}

const CLOSED_KEY = 'daigram-closed-folders'
const DRAG_TYPE = 'application/x-daigram-list'

type Dragged = { kind: 'canvas' | 'folder'; key: string }
type Spot = Dragged & { where: 'before' | 'after' | 'into' }

const half = (event: React.DragEvent): 'before' | 'after' => {
  const box = event.currentTarget.getBoundingClientRect()
  return event.clientY < box.top + box.height / 2 ? 'before' : 'after'
}

type Beside = { key: string; where: 'before' | 'after' }
/** Next to another in the list, or one step up or down from where it is. */
type To = Beside | { step: -1 | 1 }

// Those never moved follow the ones that were, by name.
const folderNames = (canvases: CanvasInfo[], order: string[]): string[] => {
  const placeOf = (name: string): number => { const at = order.indexOf(name); return at < 0 ? order.length : at }
  return [...new Set(canvases.flatMap((canvas) => canvas.folder ?? []))].sort((a, b) => placeOf(a) - placeOf(b) || a.localeCompare(b))
}

// Null when there is nothing to step past. A neighbour that has since gone leaves it at the end.
const moved = (keys: string[], key: string, to: Beside): string[] => {
  const others = keys.filter((other) => other !== key)
  const at = others.indexOf(to.key)
  others.splice(at < 0 ? others.length : at + (to.where === 'after' ? 1 : 0), 0, key)
  return others
}
const stepped = (keys: string[], key: string, step: -1 | 1): Beside | null => {
  const next = keys[keys.indexOf(key) + step]
  return next === undefined ? null : { key: next, where: step < 0 ? 'before' : 'after' }
}

const readClosed = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((name): name is string => typeof name === 'string') : []
  } catch {
    return []
  }
}

export function CanvasPanel({ currentId, readOnly, frames, onHide, onList, onSwitch: open }: Props): JSX.Element {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [canvases, setCanvases] = useState<CanvasInfo[]>([])
  const [error, setError] = useState('')
  const [menuId, setMenuId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [creating, setCreating] = useState<'canvas' | 'folder' | null>(null)
  const [creatingNow, setCreatingNow] = useState(false)
  const [movingId, setMovingId] = useState<string | null>(null)
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [closed, setClosed] = useState(() => new Set(readClosed()))
  const [folderOrder, setFolderOrder] = useState<string[]>([])
  const [addingIn, setAddingIn] = useState<string | null>(null)
  const [dragged, setDragged] = useState<Dragged | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)

  const saveClosed = (next: Set<string>): void => {
    setClosed(next)
    try { localStorage.setItem(CLOSED_KEY, JSON.stringify([...next])) } catch { /* storage may be off */ }
  }
  const reveal = (folder: string): void => { if (closed.has(folder)) saveClosed(new Set([...closed].filter((name) => name !== folder))) }
  const openMenu = (id: string | null): void => { setMenuId(id); setMovingId(null); setNewFolder(null) }
  useCloseMenu(menuId !== null, () => openMenu(null))

  // The open canvas is shown when the panel appears, even in a folder that was closed.
  const revealed = useRef(false)
  useEffect(() => {
    if (revealed.current || canvases.length === 0) return
    revealed.current = true
    const folder = canvases.find((canvas) => canvas.id === currentId)?.folder
    if (folder) reveal(folder)
  }, [canvases])

  const refresh = (): Promise<void> =>
    listWithFolders().then(({ canvases: list, folders: order }) => { setCanvases(list); setFolderOrder(order ?? []); setError(''); onList(list) }).catch((e: Error) => setError(e.message))
  useEffect(() => { if (!readOnly) refresh() }, [])

  const run = async (action: () => Promise<void>): Promise<void> => {
    try {
      await action()
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // One move at a time: each saves the whole list, so the next must read what the last one saved.
  const queue = useRef(Promise.resolve())
  const inTurn = (action: () => Promise<void>): Promise<void> => (queue.current = queue.current.then(() => run(action)))

  const createInFolder = async (name: string, folder: string): Promise<string> => {
    const { id } = await createCanvas(name)
    // A canvas that never reached the folder would sit unseen, one more for each retry.
    await moveCanvas(id, folder).catch(async (e) => { await deleteCanvas(id).catch(() => {}); throw e })
    return id
  }

  // A second Enter before the switch would make a second canvas.
  const create = (): Promise<void> => run(async () => {
    const name = draft.trim()
    if (!name || creatingNow) return
    setCreatingNow(true)
    try {
      if (creating === 'canvas') return open((await createCanvas(name)).id)
      // A folder is only a canvas's field, so a new one starts with a canvas in it.
      const id = await createInFolder('Untitled', name)
      reveal(name)
      open(id)
    } catch (e) {
      setCreatingNow(false)
      throw e
    }
  })

  const rename = (id: string): Promise<void> => run(async () => {
    if (draft.trim()) await renameCanvas(id, draft.trim())
    setRenamingId(null)
    refresh()
  })

  const remove = (canvas: CanvasInfo): Promise<void> => run(async () => {
    if (!await askToConfirm(`Delete "${canvas.name}"? It cannot be restored from here.`, 'Delete')) return
    await deleteCanvas(canvas.id)
    openMenu(null)
    if (canvas.id !== currentId) { refresh(); return }
    // A host may not give this person a main canvas, so one from their own list comes first.
    const others = canvases.filter((other) => other.id !== canvas.id)
    const next = others.find((other) => other.id === 'main') ?? others[0]
    if (next) open(next.id)
    else window.location.assign('/')
  })

  const move = (id: string, folder: string): Promise<void> => inTurn(async () => {
    await moveCanvas(id, folder)
    // Where it went has to be visible.
    reveal(folder.trim())
    openMenu(null)
    refresh()
  })

  const folders = folderNames(canvases, folderOrder)
  const inFolder = (folder: string): CanvasInfo[] => canvases.filter((canvas) => (canvas.folder ?? '') === folder)

  // Puts a canvas in a folder ('' for none), next to another there, or at the end; a step stays in its folder.
  // The list is read again first: this tab's copy may be behind, and saving it would undo what was done elsewhere.
  const place = (id: string, folder: string, to?: To): Promise<void> => inTurn(async () => {
    const now = (await listWithFolders()).canvases
    const moving = now.find((canvas) => canvas.id === id)
    if (!moving) return refresh()
    const from = moving.folder ?? ''
    let into = folder
    let beside: Beside | undefined
    if (to && 'step' in to) {
      into = from
      const next = stepped(now.filter((canvas) => (canvas.folder ?? '') === from).map((canvas) => canvas.id), id, to.step)
      if (!next) return refresh()
      beside = next
    } else if (to) {
      if (to.key === id) return
      beside = to
      const target = now.find((canvas) => canvas.id === to.key)
      if (target) into = target.folder ?? ''
    } else if (from === into) {
      // Let go over the folder it is already in: it stays where it is.
      return
    }
    if (from !== into) await moveCanvas(id, into)
    await saveOrder({ canvases: moved(now.map((canvas) => canvas.id), id, beside ?? { key: '', where: 'after' }) })
    if (into) reveal(into)
    await refresh()
  })

  const placeFolder = (name: string, to: To): Promise<void> => inTurn(async () => {
    const fresh = await listWithFolders()
    const names = folderNames(fresh.canvases, fresh.folders ?? [])
    const beside = 'step' in to ? stepped(names, name, to.step) : to
    if (beside && names.includes(name)) await saveOrder({ folders: moved(names, name, beside) })
    await refresh()
  })

  const endDrag = (): void => { setDragged(null); setSpot(null) }
  const startDrag = (event: React.DragEvent, what: Dragged): void => {
    // Not text/plain: dropped on the drawing that would be pasted there as text.
    event.dataTransfer.setData(DRAG_TYPE, what.key)
    event.dataTransfer.effectAllowed = 'move'
    openMenu(null)
    setDragged(what)
  }
  const over = (event: React.DragEvent, next: Spot): void => {
    event.preventDefault()
    event.stopPropagation()
    if (spot?.kind !== next.kind || spot.key !== next.key || spot.where !== next.where) setSpot(next)
  }
  const drop = (event: React.DragEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    const [what, to] = [dragged, spot]
    endDrag()
    if (!what || !to) return
    if (what.kind === 'folder') {
      if (to.kind !== 'folder' || to.key === what.key || to.where === 'into') return
      void placeFolder(what.key, { key: to.key, where: to.where })
    } else if (to.kind === 'folder') {
      void place(what.key, to.key)
    } else if (to.where !== 'into') {
      const target = canvases.find((canvas) => canvas.id === to.key)
      if (target) void place(what.key, target.folder ?? '', { key: target.id, where: to.where })
    }
  }
  const marked = (kind: Dragged['kind'], key: string): string => {
    if (spot?.kind !== kind || spot.key !== key) return ''
    if (spot.where === 'into' && (canvases.find((canvas) => canvas.id === dragged?.key)?.folder ?? '') === key) return ''
    return ` drop-${spot.where}`
  }
  // Anywhere that belongs to a folder takes a canvas into it; anywhere else in the panel takes it out.
  const overFolder = (event: React.DragEvent, key: string): void => { if (dragged?.kind === 'canvas') over(event, { kind: 'folder', key, where: 'into' }) }
  const leave = (event: React.DragEvent): void => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setSpot(null) }

  // The buttons that do what a drag does, for a screen that cannot drag and for the keyboard.
  const steps = (names: string[], name: string, go: (step: -1 | 1) => void): JSX.Element => {
    const at = names.indexOf(name)
    return (
      <>
        <button disabled={at <= 0} onClick={() => go(-1)}>Move up</button>
        <button disabled={at >= names.length - 1} onClick={() => go(1)}>Move down</button>
      </>
    )
  }

  const addTo = (folder: string): void => { reveal(folder); setDraft(''); setCreating(null); setAddingIn(folder) }
  const createIn = (folder: string): Promise<void> => run(async () => {
    const name = draft.trim()
    if (!name || creatingNow) return
    setCreatingNow(true)
    try {
      const id = await createInFolder(name, folder)
      setAddingIn(null)
      refresh()
      open(id)
    } finally {
      setCreatingNow(false)
    }
  })

  const folderChoices = (canvas: CanvasInfo): JSX.Element => (
    <>
      {folders.filter((name) => name !== canvas.folder).map((name) => <button key={name} onClick={() => void move(canvas.id, name)}>{name}</button>)}
      {newFolder === null ? (
        <button onClick={() => setNewFolder('')}>New folder…</button>
      ) : (
        <input
          className="canvas-input"
          aria-label="New folder name"
          placeholder="Name, then Enter"
          maxLength={80}
          autoFocus
          value={newFolder}
          onChange={(e) => setNewFolder(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && newFolder.trim()) void move(canvas.id, newFolder); if (e.key === 'Escape') setNewFolder(null) }}
          onBlur={() => setNewFolder(null)}
        />
      )}
      {canvas.folder && <button onClick={() => void move(canvas.id, '')}>No folder</button>}
    </>
  )

  const head = (
    <div className="canvas-panel-head">
      {readOnly
        ? <button className="canvas-panel-title" title="Show all frames (Shift+1)" onClick={frames.onShowAll}>Frames</button>
        : <span>Canvases</span>}
      <button className="canvas-more" aria-label="Hide the canvases panel" onClick={onHide}>«</button>
    </div>
  )
  if (readOnly) {
    return (
      <aside className="canvas-panel" aria-label="Canvases">
        {head}
        <FrameList {...frames} readOnly />
      </aside>
    )
  }

  const item = (canvas: CanvasInfo): JSX.Element => (
    <li key={canvas.id}>
      {renamingId === canvas.id ? (
        <input
          className="canvas-input"
          aria-label="Canvas name"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void rename(canvas.id); if (e.key === 'Escape') setRenamingId(null) }}
          onBlur={() => setRenamingId(null)}
        />
      ) : (
        <div
          className={`canvas-row${canvas.id === currentId ? ' current' : ''}${marked('canvas', canvas.id)}`}
          draggable
          onDragStart={(e) => startDrag(e, { kind: 'canvas', key: canvas.id })}
          onDragEnd={endDrag}
          onDragOver={(e) => { if (dragged?.kind === 'canvas') over(e, { kind: 'canvas', key: canvas.id, where: half(e) }) }}
          onDrop={drop}
          onContextMenu={(e) => { e.preventDefault(); openMenu(canvas.id) }}
        >
          {canvas.id !== currentId && (
            <button
              className="canvas-more"
              aria-label={`${expanded.has(canvas.id) ? 'Hide' : 'Show'} the frames of ${canvas.name}`}
              aria-expanded={expanded.has(canvas.id)}
              onClick={() => setExpanded((all) => { const next = new Set(all); if (!next.delete(canvas.id)) next.add(canvas.id); return next })}
            >{expanded.has(canvas.id) ? '▾' : '▸'}</button>
          )}
          <button
            className="canvas-name"
            aria-current={canvas.id === currentId ? 'page' : undefined}
            title={canvas.id === currentId ? 'Show all frames (Shift+1)' : undefined}
            onClick={() => (canvas.id === currentId ? frames.onShowAll() : open(canvas.id))}
          >{canvas.name}</button>
          <button className="canvas-more" aria-label={`Actions for ${canvas.name}`} onClick={() => openMenu(menuId === canvas.id ? null : canvas.id)}>⋯</button>
        </div>
      )}
      {canvas.id === currentId && <FrameList {...frames} />}
      {canvas.id !== currentId && expanded.has(canvas.id) && <OtherFrames canvasId={canvas.id} onGo={(frameId) => open(canvas.id, frameId)} />}
      {menuId === canvas.id && (
        <div className="canvas-menu">
          {canvas.id === currentId && frames.frames.length > 1 && frames.onArrange && <button onClick={() => { openMenu(null); frames.onArrange!() }}>Arrange frames</button>}
          <button onClick={() => { setDraft(canvas.name); setRenamingId(canvas.id); openMenu(null) }}>Rename</button>
          <button onClick={() => void run(async () => open((await duplicateCanvas(canvas.id)).id))}>Duplicate</button>
          <button aria-expanded={movingId === canvas.id} onClick={() => { setMovingId(movingId === canvas.id ? null : canvas.id); setNewFolder(null) }}>Move to folder {movingId === canvas.id ? '▾' : '▸'}</button>
          {movingId === canvas.id && <div className="canvas-folder-choices">{folderChoices(canvas)}</div>}
          {steps(inFolder(canvas.folder ?? '').map((other) => other.id), canvas.id, (step) => { openMenu(null); void place(canvas.id, canvas.folder ?? '', { step }) })}
          {canvas.id !== 'main' && <button className="danger" onClick={() => void remove(canvas)}>Delete</button>}
        </div>
      )}
    </li>
  )

  return (
    <aside className="canvas-panel" aria-label="Canvases" onDragOver={(e) => overFolder(e, '')} onDragLeave={leave} onDrop={drop}>
      {head}
      <ul className={`canvas-list${marked('folder', '')}`}>
        {inFolder('').map(item)}
        {folders.map((folder) => (
          <li key={`folder:${folder}`} onDragOver={(e) => overFolder(e, folder)}>
            <div
              className={`canvas-folder-row${marked('folder', folder)}`}
              draggable
              onDragStart={(e) => startDrag(e, { kind: 'folder', key: folder })}
              onDragEnd={endDrag}
              onDragOver={(e) => { if (dragged) over(e, { kind: 'folder', key: folder, where: dragged.kind === 'folder' ? half(e) : 'into' }) }}
              onDrop={drop}
              onContextMenu={(e) => { e.preventDefault(); openMenu(`folder:${folder}`) }}
            >
              <button
                className="canvas-folder"
                aria-expanded={!closed.has(folder)}
                onClick={() => { const next = new Set(closed); if (!next.delete(folder)) next.add(folder); saveClosed(next) }}
              >
                {closed.has(folder) ? '▸' : '▾'}
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 4a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1z" fill="#ffd43b" stroke="#e67700" /></svg>
                <span>{folder}</span>
              </button>
              <button className="canvas-more" aria-label={`New canvas in ${folder}`} title="New canvas in this folder" onClick={() => addTo(folder)}>+</button>
              <button className="canvas-more" aria-label={`Actions for folder ${folder}`} onClick={() => openMenu(menuId === `folder:${folder}` ? null : `folder:${folder}`)}>⋯</button>
            </div>
            {menuId === `folder:${folder}` && (
              <div className="canvas-menu">{steps(folders, folder, (step) => { openMenu(null); void placeFolder(folder, { step }) })}</div>
            )}
            {!closed.has(folder) && (
              <ul className="canvas-list canvas-folder-list">
                {inFolder(folder).map(item)}
                <li>
                  {addingIn === folder ? (
                    <input
                      className="canvas-input"
                      aria-label={`Name of a new canvas in ${folder}`}
                      placeholder="Name, then Enter"
                      maxLength={80}
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void createIn(folder); if (e.key === 'Escape') setAddingIn(null) }}
                      onBlur={() => setAddingIn(null)}
                    />
                  ) : (
                    <button className="canvas-add-in" onClick={() => addTo(folder)}>+ Canvas</button>
                  )}
                </li>
              </ul>
            )}
          </li>
        ))}
      </ul>
      {error && <div className="canvas-error" role="alert">{error}</div>}
      {creating ? (
        <input
          className="canvas-input"
          aria-label={creating === 'folder' ? 'New folder name' : 'New canvas name'}
          placeholder={creating === 'folder' ? 'Folder name, then Enter' : 'Name, then Enter'}
          maxLength={80}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void create(); if (e.key === 'Escape') setCreating(null) }}
          onBlur={() => setCreating(null)}
        />
      ) : (
        <div className="canvas-adds">
          <button className="btn-secondary canvas-new" onClick={() => { setDraft(''); setCreating('canvas') }}>+ New canvas</button>
          <button className="btn-secondary canvas-new" onClick={() => { setDraft(''); setCreating('folder') }} title="Start a folder, with a new canvas in it">+ New folder</button>
        </div>
      )}
    </aside>
  )
}
