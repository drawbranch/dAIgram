import type { IncomingHttpHeaders } from 'http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { Allowance, ChatHistory, chatText } from './chat.js';

// Who else has a canvas open, where their pointer and selection are, and what they say to each other. Held in memory only:
// never part of the scene.

// A host in front of the canvas may name each person on a request or WebSocket upgrade, percent-encoded. It is shown
// to the others and kept on their comments, so a host that knows who someone is must replace whatever the client sent.
export const DISPLAY_NAME_HEADER = 'x-daigram-display-name';
const MAX_NAME = 40;
// One tab's changes reach the others this often at most, whatever it sends; the latest of each is what goes.
const FLUSH_MS = 50;
const MAX_SELECTED = 200;
const MAX_ID = 100;
// A tab this far behind misses pointer moves, which the next one replaces.
const BACKLOG_BYTES = 1024 * 1024;

export function givenName(headers: IncomingHttpHeaders): string | undefined {
  const raw = headers[DISPLAY_NAME_HEADER];
  let name = typeof raw === 'string' ? raw : '';
  try { name = decodeURIComponent(name); } catch { /* not encoded: taken as it is */ }
  return [...name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, MAX_NAME).join('') || undefined;
}

export const displayName = (headers: IncomingHttpHeaders): string => givenName(headers) ?? 'Guest';

// The MCP and AI routes reach the canvas through its own HTTP address, and what they write there is still that person's.
const acting = new AsyncLocalStorage<string | undefined>();
export const actingAs = <T>(name: string | undefined, run: () => T): T => acting.run(name, run);
export const actingName = (): string | undefined => acting.getStore();

interface Pointer { x: number; y: number; tool: 'pointer' | 'laser' }
type Field = 'pointer' | 'button' | 'selected';
interface Peer {
  ws: WebSocket;
  canvas: string;
  id: string;
  name: string;
  joined: boolean;
  announced: boolean;
  /** Who else is here has still to be sent to it. */
  owed: boolean;
  /** How much may wait for it unread before it is cut off. */
  backlog: number;
  pointer: Pointer | null;
  button: 'up' | 'down';
  selected: string[];
  changed: Set<Field>;
  says: Allowance;
  timer?: NodeJS.Timeout;
}

const pointerOf = (value: unknown): Pointer | null => {
  const { x, y, tool } = (value ?? {}) as Record<string, unknown>;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: x as number, y: y as number, tool: tool === 'laser' ? 'laser' : 'pointer' };
};

export class Presence {
  private peers = new Map<WebSocket, Peer>();
  private rooms = new Map<string, Set<Peer>>();
  private chats = new ChatHistory();

  connect(ws: WebSocket, canvas: string, name: string, backlog: number): void {
    const peer: Peer = { ws, canvas, id: randomUUID(), name, joined: false, announced: false, owed: false, backlog, pointer: null, button: 'up', selected: [], changed: new Set(), says: new Allowance(5, 1000) };
    this.peers.set(ws, peer);
    let room = this.rooms.get(canvas);
    if (!room) this.rooms.set(canvas, room = new Set());
    room.add(peer);
    this.chats.occupied(canvas);
    const said = this.chats.of(canvas);
    if (said.length > 0) this.deliver(peer, { type: 'chat', history: said }, true);
  }

  // Reaches every tab of the canvas, one that is away too: it has something unread when it is back.
  chat(ws: WebSocket, message: { text?: unknown; ref?: unknown }): void {
    const peer = this.peers.get(ws);
    // A closing tab's last messages would start the history of a removed canvas again.
    if (!peer || ws.readyState !== WebSocket.OPEN) return;
    const said = chatText(message.text);
    if (!said) return;
    const ref = typeof message.ref === 'number' ? message.ref : undefined;
    const refuse = (reason: string): void => this.deliver(peer, { type: 'chat', refused: ref, reason }, true);
    if ('refused' in said) return refuse(said.refused);
    const kept = peer.says.take() ? this.chats.add(peer.canvas, peer.name, said.text) : undefined;
    if (!kept) return refuse('rate');
    this.deliver(peer, { type: 'chat', message: { ...kept, mine: true }, ref }, true);
    for (const other of this.others(peer)) this.deliver(other, { type: 'chat', message: kept }, true);
  }

  /** For a canvas that is removed: a later one by the same name must not be given what was said on it. */
  forget(canvas: string): void {
    this.chats.forget(canvas);
  }

  // A tab takes part from its first `presence` message, and one that says it is away leaves until the next.
  update(ws: WebSocket, message: { away?: unknown; pointer?: unknown; button?: unknown }): void {
    const peer = this.peers.get(ws);
    if (!peer) return;
    if (message.away === true) {
      if (!peer.joined) return;
      peer.joined = false;
      peer.owed = false;
      peer.pointer = null;
      peer.button = 'up';
      // Back before the others were told it left, and they still have to lose its pointer.
      peer.changed.add('pointer').add('button');
    } else {
      if ('pointer' in message) {
        peer.pointer = pointerOf(message.pointer);
        peer.changed.add('pointer');
      }
      if (message.button === 'up' || message.button === 'down') {
        peer.button = message.button;
        peer.changed.add('button');
      }
      if (!peer.joined) {
        peer.joined = true;
        peer.owed = true;
      }
    }
    this.schedule(peer);
  }

  select(ws: WebSocket, ids: unknown[]): void {
    const peer = this.peers.get(ws);
    if (!peer) return;
    peer.selected = ids.filter((id): id is string => typeof id === 'string' && id.length <= MAX_ID).slice(0, MAX_SELECTED);
    peer.changed.add('selected');
    this.schedule(peer);
  }

  disconnect(ws: WebSocket): void {
    const peer = this.peers.get(ws);
    if (!peer) return;
    this.peers.delete(ws);
    clearTimeout(peer.timer);
    const room = this.rooms.get(peer.canvas);
    room?.delete(peer);
    if (room?.size === 0) {
      this.rooms.delete(peer.canvas);
      this.chats.emptied(peer.canvas);
    }
    if (peer.announced || peer.joined) this.tell(peer, { id: peer.id, left: true }, true);
  }

  private others(peer: Peer): Peer[] {
    return [...this.rooms.get(peer.canvas) ?? []].filter(other => other !== peer);
  }

  private whole(peer: Peer): object {
    return { id: peer.id, name: peer.name, pointer: peer.pointer, button: peer.button, selected: peer.selected };
  }

  private schedule(peer: Peer): void {
    // The first change goes at once, those close behind it together.
    if (peer.timer) return;
    this.flush(peer);
    peer.timer = setTimeout(() => {
      peer.timer = undefined;
      if (peer.changed.size > 0 || peer.owed || peer.joined !== peer.announced) this.schedule(peer);
    }, FLUSH_MS);
  }

  private flush(peer: Peer): void {
    if (!peer.joined) {
      if (peer.announced) this.tell(peer, { id: peer.id, left: true }, true);
      peer.announced = false;
      peer.changed.clear();
      return;
    }
    // Here rather than on arrival, so that a tab saying it left and came back over and over is not sent everyone each time.
    if (peer.owed) {
      peer.owed = false;
      const others = this.others(peer).filter(other => other.joined);
      if (others.length > 0) this.send(peer, others.map(other => this.whole(other)), true);
    }
    const arriving = !peer.announced;
    // With nothing changed this still goes out: it says the tab is there.
    const patch = arriving ? this.whole(peer) : {
      id: peer.id, name: peer.name,
      ...Object.fromEntries([...peer.changed].map(field => [field, peer[field]])),
    };
    peer.announced = true;
    peer.changed.clear();
    this.tell(peer, patch, arriving);
  }

  private tell(from: Peer, patch: object, important: boolean): void {
    for (const other of this.others(from)) {
      if (other.joined) this.send(other, [patch], important);
    }
  }

  private send(to: Peer, peers: object[], important: boolean): void {
    this.deliver(to, { type: 'presence', peers }, important);
  }

  private deliver(to: Peer, message: object, important: boolean): void {
    if (to.ws.readyState !== WebSocket.OPEN) return;
    // What may not be missed would otherwise pile up in memory for a tab that has stopped reading; its page reconnects.
    if (important && to.ws.bufferedAmount > to.backlog) return to.ws.terminate();
    if (!important && to.ws.bufferedAmount > BACKLOG_BYTES) return;
    try {
      to.ws.send(JSON.stringify(message));
    } catch {
      // Its own close or error handler takes it out.
    }
  }
}
