// What belongs to a frame. Shared by the server and the editor page, so it imports nothing.

export interface Member {
  id: string;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  frameId?: string | null;
  containerId?: string | null;
  isDeleted?: boolean;
}

export interface Pin { id: string; status: string; x: number; y: number; anchorElementId?: string }

type Joined = { start?: { id?: string }; end?: { id?: string }; startBinding?: { elementId?: string } | null; endBinding?: { elementId?: string } | null };

const joins = (e: Member): boolean => e.type === 'arrow' || e.type === 'line';

// The binding where there is one, even when it says "free": `start`/`end` can be left over from how the arrow was first drawn.
export const endsOf = (arrow: object): [string | undefined, string | undefined] => {
  const a = arrow as Joined;
  return [
    a.startBinding !== undefined ? a.startBinding?.elementId : a.start?.id,
    a.endBinding !== undefined ? a.endBinding?.elementId : a.end?.id
  ];
};

/**
 * Everything that is deleted with these frames (and `also`): the frames, what is on them, the arrows that only joined
 * those, whether or not they say which frame they are on, and the labels of all of these.
 */
export function goesWithFrames(elements: readonly Member[], frameIds: ReadonlySet<string>, also: Readonly<Record<string, unknown>> = {}): Set<string> {
  const live = elements.filter(e => !e.isDeleted);
  const goes = new Set(live.filter(e => frameIds.has(e.id) || also[e.id] || (e.frameId && frameIds.has(e.frameId))).map(e => e.id));
  for (const e of live) if (joins(e) && endsOf(e).every(end => !!end && goes.has(end))) goes.add(e.id);
  for (const e of live) if (e.type === 'text' && e.containerId && goes.has(e.containerId)) goes.add(e.id);
  return goes;
}

/** The open comments left without their subject: on an element that goes, or pinned to no element inside a frame that goes. */
export function commentsGoing(comments: readonly Pin[], elements: readonly Member[], goes: ReadonlySet<string>, frameIds: ReadonlySet<string>): string[] {
  const live = new Set(elements.filter(e => !e.isDeleted).map(e => e.id));
  const boxes = elements.filter(e => frameIds.has(e.id) && !e.isDeleted);
  const within = (c: Pin): boolean => boxes.some(f => c.x >= f.x && c.x <= f.x + (f.width ?? 0) && c.y >= f.y && c.y <= f.y + (f.height ?? 0));
  return comments
    .filter(c => c.status === 'open' && (c.anchorElementId && live.has(c.anchorElementId) ? goes.has(c.anchorElementId) : within(c)))
    .map(c => c.id);
}

/**
 * An arrow that joins two shapes of one frame is on that frame, however it was made, or moving and deleting the frame
 * leave it behind. `changed` maps what was just written to the frame it was on before; the arrows it touches, and their
 * labels, are changed in place and returned. An arrow leaves a frame its shape has left, and one of the `rebound` (joined
 * to something else just now) leaves a frame whose shapes it no longer joins.
 */
export function frameArrows<T extends Member>(elements: ReadonlyMap<string, T>, changed: ReadonlyMap<string, string | null | undefined>, rebound: ReadonlySet<string> = new Set()): T[] {
  const moved = new Map<string, string | null>();
  for (const e of elements.values()) {
    if (e.isDeleted || !joins(e)) continue;
    const ends = endsOf(e);
    if (!rebound.has(e.id) && !changed.has(e.id) && !ends.some(end => end && changed.has(end))) continue;
    const [a, b] = ends.map(end => (end ? elements.get(end) : undefined));
    const both = !!a && !!b && !a.isDeleted && !b.isDeleted;
    const home = both && a.frameId && a.frameId === b.frameId && elements.has(a.frameId) ? a.frameId : null;
    if (home) {
      if (e.frameId !== home) moved.set(e.id, home);
    } else if (e.frameId && (rebound.has(e.id) || (both && ends.some(end => changed.get(end!) === e.frameId)))) {
      moved.set(e.id, null);
    }
  }
  const out: T[] = [];
  for (const e of elements.values()) {
    const key = moved.has(e.id) ? e.id : e.type === 'text' && e.containerId && moved.has(e.containerId) ? e.containerId : undefined;
    if (key === undefined) continue;
    e.frameId = moved.get(key)!;
    out.push(e);
  }
  return out;
}
