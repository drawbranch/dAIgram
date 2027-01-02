import type { Collaborator, SocketId } from '@excalidraw/excalidraw/types'

// The other tabs on this canvas, as Excalidraw draws collaborators. Nothing here touches the scene.

const SEND_MS = 50
// While someone else is here each tab says so this often; one silent for much longer is gone without having said.
const ALIVE_MS = 20_000
const STALE_MS = 70_000

interface PeerPatch {
  id: string
  left?: boolean
  name?: string
  pointer?: { x: number; y: number; tool: 'pointer' | 'laser' } | null
  button?: 'up' | 'down'
  selected?: string[]
}
interface Mine { pointer?: PeerPatch['pointer']; button?: 'up' | 'down' }

export function createPresence(send: (message: object) => void, show: (peers: Map<SocketId, Collaborator>) => void) {
  const peers = new Map<string, Collaborator & { heard: number }>()
  let pending: Mine = {}
  let sent: Mine = {}
  let sendTimer: ReturnType<typeof setTimeout> | undefined
  let shownAt: number | undefined
  const here = (): boolean => document.visibilityState === 'visible'

  const render = (): void => {
    shownAt ??= requestAnimationFrame(() => {
      shownAt = undefined
      show(new Map([...peers].map(([id, { heard: _heard, ...peer }]) => [id as SocketId, peer])))
    })
  }
  const clear = (): void => {
    if (peers.size === 0) return
    peers.clear()
    render()
  }
  const flush = (): void => {
    sendTimer = undefined
    const next = { ...sent, ...pending }
    const changed = JSON.stringify(next) !== JSON.stringify(sent)
    pending = {}
    if (!changed || peers.size === 0 || !here()) return
    sent = next
    send({ type: 'presence', ...next })
  }
  const alive = setInterval(() => {
    if (peers.size > 0 && here()) send({ type: 'presence' })
    let dropped = false
    for (const [id, peer] of peers) if (Date.now() - peer.heard > STALE_MS) dropped = peers.delete(id)
    if (dropped) render()
  }, ALIVE_MS)
  const join = (): void => {
    sent = {}
    if (here()) send({ type: 'presence' })
  }
  const onVisibility = (): void => {
    if (here()) return join()
    // Away tabs are told nothing, so what they hold would go out of date.
    send({ type: 'presence', away: true })
    clear()
  }
  document.addEventListener('visibilitychange', onVisibility)

  return {
    join,
    leave: clear,
    // Alone, nothing is sent: there is nobody to see it.
    move(mine: Mine): void {
      if (peers.size === 0) return
      Object.assign(pending, mine)
      sendTimer ??= setTimeout(flush, SEND_MS)
    },
    receive(patches: PeerPatch[]): void {
      const had = peers.size > 0
      for (const patch of patches) {
        if (patch.left) {
          peers.delete(patch.id)
          continue
        }
        const known = peers.get(patch.id)
        peers.set(patch.id, {
          ...known,
          id: patch.id,
          socketId: patch.id as SocketId,
          username: patch.name ?? known?.username,
          ...('pointer' in patch ? { pointer: patch.pointer ?? undefined } : {}),
          ...(patch.button ? { button: patch.button } : {}),
          ...(patch.selected ? { selectedElementIds: Object.fromEntries(patch.selected.map((id) => [id, true as const])) } : {}),
          heard: Date.now(),
        })
      }
      // Alone again: the server must not give the next to arrive a pointer that has since moved on.
      if (had && peers.size === 0 && here()) {
        sent = {}
        send({ type: 'presence', pointer: null, button: 'up' })
      }
      render()
    },
    pointerOf: (id: string) => peers.get(id)?.pointer,
    company: () => peers.size > 0,
    close(): void {
      document.removeEventListener('visibilitychange', onVisibility)
      clearInterval(alive)
      clearTimeout(sendTimer)
      if (shownAt !== undefined) cancelAnimationFrame(shownAt)
    },
  }
}
