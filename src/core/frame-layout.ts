// Where frames go, and how one moves with what is on it. Shared by the server and the editor page.
import type { ServerElement } from '../types.js';
import { routeArrowAround } from './arrow-routing.js';
import { followShape } from './binding-integrity.js';
import { endsOf, goesWithFrames } from './frame-members.js';

export interface Rect { x: number; y: number; width: number; height: number }
export interface Delta { dx: number; dy: number }

/** Between frames: room for the next one's name, and no more, so that they can all be read at once. */
export const FRAME_GAP = 180;
export const FRAME_WIDTH = 1600;
export const FRAME_HEIGHT = 1000;
// Three frames of the usual size and their rows fill a screen's shape better than a strip; more columns only for many frames.
const columnsFor = (count: number): number => Math.max(3, Math.ceil(Math.sqrt(count)));

const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The next frame: after the last one in its row, or at the start of a new row below them all once that row is full. */
export function nextFrameRect(frames: readonly Rect[], elements: readonly Rect[], size?: { width?: number; height?: number }): Rect {
  const width = size?.width ?? FRAME_WIDTH;
  const height = size?.height ?? FRAME_HEIGHT;
  const last = frames[frames.length - 1];
  let x = 0;
  let y = 0;
  let down = false;
  if (last) {
    const row = frames.filter(f => f.y < last.y + last.height && f.y + f.height > last.y);
    down = row.length >= columnsFor(frames.length + 1);
    x = Math.ceil(down ? Math.min(...frames.map(f => f.x)) : Math.max(...row.map(f => f.x + f.width)) + FRAME_GAP);
    y = Math.round(down ? Math.max(...frames.map(f => f.y + f.height)) + FRAME_GAP : last.y);
  } else if (elements.length > 0) {
    x = Math.ceil(Math.max(...elements.map(e => e.x + e.width)) + FRAME_GAP);
    y = Math.round(Math.min(...elements.map(e => e.y)));
  }
  for (let i = 0; i < 200 && elements.some(e => meets(e, { x, y, width, height })); i++) {
    if (down) y += height + FRAME_GAP;
    else x += width + FRAME_GAP;
  }
  return { x, y, width, height };
}

/** How far each frame moves to stand in a grid, in the order given. Anything on no frame stays, and the grid keeps below it. */
export function gridDeltas(frames: readonly (Rect & { id: string })[], loose: readonly Rect[]): Map<string, Delta> {
  const columns = columnsFor(frames.length);
  const left = Math.round(Math.min(...frames.map(f => f.x)));
  const from = (top: number): (Rect & { id: string })[] => {
    const placed: (Rect & { id: string })[] = [];
    let x = left;
    let y = top;
    let tallest = 0;
    frames.forEach((f, i) => {
      if (i > 0 && i % columns === 0) { x = left; y += tallest + FRAME_GAP; tallest = 0; }
      placed.push({ id: f.id, x, y, width: f.width, height: f.height });
      x += Math.ceil(f.width) + FRAME_GAP;
      tallest = Math.max(tallest, Math.ceil(f.height));
    });
    return placed;
  };
  let placed = from(Math.round(Math.min(...frames.map(f => f.y))));
  const covered = loose.filter(e => placed.some(p => meets(e, p)));
  if (covered.length) placed = from(Math.round(Math.max(...loose.map(e => e.y + e.height)) + FRAME_GAP));
  return new Map(placed.map((p, i) => [p.id, { dx: p.x - frames[i]!.x, dy: p.y - frames[i]!.y }]).filter(([, d]) => (d as Delta).dx || (d as Delta).dy) as [string, Delta][]);
}

/**
 * The frames that have to move for one that grew, which keeps its top-left corner: those to its right by as much as it
 * came near the ones in its row, then those below likewise. Frames it already overlapped stay.
 */
export function roomFor(frames: readonly (Rect & { id: string })[], id: string, was: Rect, now: Rect): Map<string, Delta> {
  const moves = new Map<string, Delta>();
  const others = frames.filter(f => f.id !== id);
  const push = (axis: 'x' | 'y'): void => {
    const [size, across, extent, key] = axis === 'x' ? ['width', 'y', 'height', 'dx'] as const : ['height', 'x', 'width', 'dy'] as const;
    if (now[size] <= was[size]) return;
    const edge = was[axis] + was[size];
    const beyond = others.map(f => ({ ...f, x: f.x + (moves.get(f.id)?.dx ?? 0) })).filter(f => f[axis] >= edge);
    const by = Math.ceil(Math.max(0, ...beyond
      .filter(f => f[across] < now[across] + now[extent] && f[across] + f[extent] > now[across])
      .map(f => now[axis] + now[size] + Math.min(FRAME_GAP, f[axis] - edge) - f[axis])));
    if (by <= 0) return;
    for (const f of beyond) moves.set(f.id, { dx: 0, dy: 0, ...moves.get(f.id), [key]: by });
  };
  push('x');
  push('y');
  return moves;
}

type Arrow = ServerElement & { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null; elbowed?: boolean; fixedSegments?: unknown[] | null };

const STILL: Delta = { dx: 0, dy: 0 };
const same = (a: Delta, b: Delta): boolean => a.dx === b.dx && a.dy === b.dy;
const shifted = (e: ServerElement, { dx, dy }: Delta): ServerElement => ({ ...e, x: e.x + dx, y: e.y + dy });
const centreOf = (e: ServerElement): [number, number] => {
  const points = (e as { points?: [number, number][] }).points ?? [[0, 0]];
  const mid = (axis: 0 | 1): number => (Math.min(...points.map(p => p[axis])) + Math.max(...points.map(p => p[axis]))) / 2;
  return [e.x + mid(0), e.y + mid(1)];
};

/**
 * The elements that change when these frames move, as new objects by id: the frames, what is on them, and the arrows and
 * labels of that. An arrow to something that moved differently keeps both its ends where they are joined.
 */
export function moveFrames(elements: readonly ServerElement[], deltas: ReadonlyMap<string, Delta>): Map<string, ServerElement> {
  const live = new Map(elements.filter(e => !e.isDeleted).map(e => [e.id, e]));
  const delta = new Map<string, Delta>();
  for (const [frameId, by] of deltas) for (const id of goesWithFrames([...live.values()], new Set([frameId]))) delta.set(id, by);

  const out = new Map<string, ServerElement>();
  const joins = (e: ServerElement): boolean => e.type === 'arrow' || e.type === 'line';
  for (const e of live.values()) {
    const by = delta.get(e.id);
    if (by && !joins(e) && !(e.type === 'text' && e.containerId && live.get(e.containerId) && joins(live.get(e.containerId)!))) out.set(e.id, shifted(e, by));
  }
  const after = (id: string): ServerElement => out.get(id) ?? live.get(id)!;
  const rerouted: Arrow[] = [];
  for (const e of live.values()) {
    if (!joins(e)) continue;
    const ends = endsOf(e).filter((id): id is string => !!id && live.has(id));
    const own = delta.get(e.id) ?? STILL;
    const moved = ends.map(id => delta.get(id) ?? STILL);
    const whole = moved[0] ?? own;
    // Both ends joined to what moved alike say where it goes; a free end goes only with the arrow's own frame.
    if (moved.every(d => same(d, whole)) && ((ends.length === 2 && !delta.has(e.id)) || same(own, whole))) {
      if (!same(whole, STILL)) out.set(e.id, shifted(e, whole));
      continue;
    }
    const [startId, endId] = endsOf(e);
    const arrow = {
      ...e,
      points: ((e as { points?: [number, number][] }).points ?? []).map(p => [...p]),
      startBinding: (e as Arrow).startBinding ?? (startId ? { elementId: startId } : null),
      endBinding: (e as Arrow).endBinding ?? (endId ? { elementId: endId } : null)
    } as unknown as Arrow;
    // A free end moves as if it were joined to a point there, which keeps an elbow at right angles.
    if (!same(own, STILL) && (arrow as unknown as { points: [number, number][] }).points.length > 1) {
      for (const [side, id, at] of [['startBinding', startId, 0], ['endBinding', endId, -1]] as const) {
        if (id && live.has(id)) continue;
        const [px, py] = (arrow as unknown as { points: [number, number][] }).points.at(at)!;
        const spot = { id: 'free end', type: 'rectangle', x: arrow.x + px, y: arrow.y + py, width: 0, height: 0 } as ServerElement;
        const was = arrow[side];
        arrow[side] = { elementId: spot.id };
        followShape(arrow, spot, shifted(spot, own));
        arrow[side] = was;
      }
    }
    for (const id of new Set(ends)) if (delta.has(id)) followShape(arrow, live.get(id)!, after(id));
    // Only what the arrow had: the editor reads a binding made up here as a real one.
    for (const side of ['startBinding', 'endBinding'] as const) if ((e as Arrow)[side] === undefined) delete arrow[side];
    out.set(e.id, arrow);
    rerouted.push(arrow);
  }
  const everything = [...live.keys()].map(after);
  for (const arrow of rerouted) {
    const [start, end] = endsOf(arrow).map(id => (id && live.has(id) ? after(id) : undefined));
    if (arrow.elbowed && !arrow.fixedSegments?.length && start && end) routeArrowAround(arrow, start, end, everything);
  }
  // An arrow's label keeps its place along the arrow.
  for (const e of live.values()) {
    const arrow = e.type === 'text' && e.containerId ? live.get(e.containerId) : undefined;
    if (!arrow || !joins(arrow) || !out.has(arrow.id)) continue;
    const [from, to] = [centreOf(arrow), centreOf(out.get(arrow.id)!)];
    out.set(e.id, shifted(e, { dx: to[0] - from[0], dy: to[1] - from[1] }));
  }
  return out;
}
