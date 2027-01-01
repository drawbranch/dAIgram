import type { ServerElement } from '../types.js';
import { describeScene } from './describe.js';
import {
  createElementStrict, deleteElementStrict, getElements, listComments, moveFramesOnCanvas, resolveComment, updateElementStrict
} from './canvas-client.js';
import { roomFor } from './frame-layout.js';
import { commentsGoing, goesWithFrames } from './frame-members.js';
import type { Frame } from './frames.js';
import {
  findFrame, frameToFit, fromFrameSpace, inFrame, listFrames, MAX_FRAME_NAME, nextFrameRect, overlappingFrames, pointInFrame, toFrameSpace
} from './frames.js';

export interface FrameScope { frame: Frame; frames: Frame[] }

type CanvasRect = { canvasX: number; canvasY: number; width: number; height: number };
export interface FrameGrowth { frame: string; from: CanvasRect; to: CanvasRect; shifted?: Array<{ frame: string; dx: number; dy: number }>; note?: string; overlaps?: string[]; warning?: string }

const canvasRect = (r: { x: number; y: number; width: number; height: number }): CanvasRect =>
  ({ canvasX: r.x, canvasY: r.y, width: r.width, height: r.height });

const describeFrame = (f: Frame, position: number) => ({ id: f.id, name: f.name, position, ...canvasRect(f) });

export async function frameScope(ref: string): Promise<FrameScope> {
  const frames = listFrames(await getElements());
  return { frame: findFrame(frames, ref), frames };
}

/**
 * A caller that names the frame element and also passes that frame means the frame itself. It may be read and resized so; a
 * position could be meant either way, and moving a frame leaves its contents behind, so anything else is refused.
 */
export function ownFrame(id: string, scope: FrameScope | undefined, updates: object = {}): { scope: FrameScope | undefined; note?: string } {
  if (!scope || scope.frame.id !== id) return { scope };
  const other = Object.keys(updates).find(key => !['width', 'height'].includes(key));
  if (other) throw new Error(`${id} is the frame "${scope.frame.name}" itself: with "frame" only its width and height can be changed, not "${other}". Leave out "frame" to change that; x and y are then canvas coordinates, and what is on the frame does not move with it`);
  return { scope: undefined, note: `${id} is the frame "${scope.frame.name}" itself, so "frame" was ignored: its x and y are canvas coordinates` };
}

/** The note on a resized frame, with the frames it now overlaps. */
export function resizedNote(note: string, frames: readonly Frame[], frame: ServerElement): string {
  const covered = overlappingFrames({ x: frame.x, y: frame.y, width: frame.width ?? 0, height: frame.height ?? 0 }, frames, frame.id);
  return covered.length ? `${note}. It now overlaps ${covered.map(n => `"${n}"`).join(', ')}` : note;
}

export function assertOnFrame(element: ServerElement, frame: Frame): void {
  if (element.frameId !== frame.id) {
    throw new Error(element.id === frame.id
      ? `${element.id} is the frame "${frame.name}" itself; it is positioned in canvas coordinates, so leave out the frame option (the frame itself can be resized or moved with update_element without it)`
      : `Element ${element.id} is not on frame "${frame.name}"`);
  }
}

/**
 * What to tell a caller whose positions took shapes off their frame: most often frame coordinates sent as canvas ones.
 * `before` is the scene as it was, `after` as it is now.
 */
export function strayWarning(before: readonly ServerElement[], after: readonly ServerElement[], ids: readonly string[]): string | undefined {
  const [was, now] = [before, after].map(scene => new Map(scene.map(e => [e.id, e])));
  const touches = (e: ServerElement, f: ServerElement): boolean =>
    e.x <= f.x + (f.width ?? 0) && e.x + (e.width ?? 0) >= f.x && e.y <= f.y + (f.height ?? 0) && e.y + (e.height ?? 0) >= f.y;
  const frames = listFrames(after);
  const gone = ids.flatMap(id => {
    const [old, next] = [was!.get(id), now!.get(id)];
    // An arrow follows its shapes, and a label its shape.
    if (!old?.frameId || !next || next.frameId !== old.frameId || ['arrow', 'line', 'frame'].includes(next.type) || (next.type === 'text' && next.containerId)) return [];
    const [from, to] = [was!.get(old.frameId), now!.get(old.frameId)];
    const frame = frames.find(f => f.id === old.frameId);
    return from && to && frame && touches(old, from) && !touches(next, to) ? [{ id, frame }] : [];
  });
  if (!gone.length) return undefined;
  const { frame } = gone[0]!;
  const these = gone.filter(g => g.frame.id === frame.id).map(g => g.id);
  return `${these.join(', ')} ${these.length > 1 ? 'are' : 'is'} now outside the frame "${frame.name}", which clips what lies outside it. x and y are canvas coordinates unless "frame" is passed (this frame's top-left corner is at x ${Math.round(frame.x)}, y ${Math.round(frame.y)}): to place a shape on it, use update_element with frame "${frame.name}" and positions from that corner`;
}

export const intoFrame = (el: any, { frame }: FrameScope): any =>
  ({ ...fromFrameSpace({ ...el, x: el.x ?? 0, y: el.y ?? 0 }, frame), frameId: frame.id });

// A frame clips what lies outside it, so the frame grows to hold what was just added or moved. from/to are canvas coordinates.
// Frames beside and below one that grew move along, with what is on them.
export async function growFrame({ frame }: FrameScope, shapes: ServerElement[]): Promise<FrameGrowth | undefined> {
  // An earlier growth in the same call may have moved these since they were read.
  const elements = await getElements();
  const frames = listFrames(elements);
  const stored = new Map(elements.map(e => [e.id, e]));
  const current = frames.find(f => f.id === frame.id) ?? frame;
  const grown = frameToFit(current, shapes.map(s => ({ ...s, x: stored.get(s.id)?.x ?? s.x, y: stored.get(s.id)?.y ?? s.y })));
  if (!grown) return undefined;
  await updateElementStrict({ id: frame.id, ...grown });
  const moves = roomFor(frames, frame.id, current, grown);
  if (moves.size) await moveFramesOnCanvas([...moves].map(([id, by]) => ({ id, ...by })));
  const after = frames.map(f => ({ ...f, x: f.x + (moves.get(f.id)?.dx ?? 0), y: f.y + (moves.get(f.id)?.dy ?? 0) }));
  const shifted = frames.flatMap(f => (moves.has(f.id) ? [{ frame: f.name, ...moves.get(f.id)! }] : []));
  const overlaps = overlappingFrames(grown, after, frame.id);
  return {
    frame: frame.name, from: canvasRect(current), to: canvasRect(grown),
    ...(shifted.length ? { shifted, note: movedNote(shifted) } : {}),
    ...(overlaps.length ? { overlaps, warning: coveringWarning(frame.name, overlaps) } : {})
  };
}

const movedNote = (shifted: NonNullable<FrameGrowth['shifted']>): string => {
  const moved = shifted.map(({ frame, dx, dy }) => `"${frame}" ${[dx ? `right by ${dx}` : '', dy ? `down by ${dy}` : ''].filter(Boolean).join(' and ')}`).join(', ');
  return `To make room, frames moved with everything on them: ${moved}. Canvas positions read earlier for those are out of date; positions relative to a frame are not`;
};

// For a caller that may not be able to move the other frame, as a run limited to one cannot.
const coveringWarning = (frame: string, overlaps: readonly string[]): string =>
  `Frame "${frame}" grew over ${overlaps.map(n => `"${n}"`).join(', ')} and now covers part of it: tell the user the frames now overlap`;

export const overlapWarning = (frame: string, overlaps: readonly string[]): string =>
  `warning: frame "${frame}" now overlaps ${overlaps.map(n => `"${n}"`).join(', ')}; move one of them`;

export async function listFrameSummaries() {
  const [elements, comments] = await Promise.all([getElements(), listComments('open')]);
  const frames = listFrames(elements);
  const byId = new Map(elements.map(e => [e.id, e]));
  return frames.map((p, i) => {
    const overlaps = overlappingFrames(p, frames, p.id);
    return {
      ...describeFrame(p, i + 1),
      ...(overlaps.length ? { overlaps } : {}),
      elements: elements.filter(e => e.frameId === p.id).length,
      openComments: comments.filter(c => {
        const anchor = c.anchorElementId ? byId.get(c.anchorElementId) : undefined;
        return pointInFrame(anchor ? { x: anchor.x + (c.dx ?? 0), y: anchor.y + (c.dy ?? 0) } : c, p);
      }).length
    };
  });
}

// `hint` names the option that keeps the reader in these coordinates.
export async function describeFrameScene(ref: string, hint: string): Promise<string> {
  const elements = await getElements();
  const frame = findFrame(listFrames(elements), ref);
  return `Frame "${frame.name}", ${frame.width}x${frame.height}. Positions are relative to the frame's top-left corner, which is (0, 0); ${hint}\n\n` +
    describeScene(elements.filter(e => inFrame(e, frame)).map(e => toFrameSpace(e, frame)));
}

async function numberFrames(elements: readonly ServerElement[], orderedIds: readonly string[]): Promise<void> {
  for (const [index, id] of orderedIds.entries()) {
    const frame = elements.find(e => e.id === id);
    if (frame && frame.customData?.frameOrder !== index) {
      await updateElementStrict({ id, customData: { ...(frame.customData ?? {}), frameOrder: index } } as never);
    }
  }
}

// `place` puts the frame at exactly this rectangle (canvas coordinates) instead of in free space to the right.
export async function addFrame(given: string, size: { width?: number; height?: number }, place?: { x: number; y: number; width: number; height: number }) {
  const name = given.trim();
  if (!name) throw new Error('A frame needs a name that is not blank');
  if (name.length > MAX_FRAME_NAME) throw new Error(`A frame name is at most ${MAX_FRAME_NAME} characters (it is its label in the side panel): "${name.slice(0, 30)}…" has ${name.length}`);
  const elements = await getElements();
  const frames = listFrames(elements);
  if (frames.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`A frame named "${name}" already exists`);
  const rect = place ?? nextFrameRect(frames, elements, size);
  await numberFrames(elements, frames.map(p => p.id));
  const created = await createElementStrict({ type: 'frame', name, customData: { frameOrder: frames.length }, ...rect } as never);
  return describeFrame({ id: created.id, name, ...rect }, frames.length + 1);
}

export async function reorderFrame(ref: string, slot: number): Promise<string[]> {
  const elements = await getElements();
  const frames = listFrames(elements);
  if (slot > frames.length) throw new Error(`There are ${frames.length} frames; position ${slot} does not exist`);
  const target = findFrame(frames, ref);
  const ids = frames.map(p => p.id).filter(id => id !== target.id);
  ids.splice(slot - 1, 0, target.id);
  await numberFrames(elements, ids);
  return ids.map(id => frames.find(p => p.id === id)!.name);
}

export async function deleteFrame(ref: string): Promise<{ deleted: string; elements: number; resolvedComments: number }> {
  const [elements, comments] = await Promise.all([getElements(), listComments('open')]);
  const target = findFrame(listFrames(elements), ref);
  const ids = new Set([target.id]);
  const goes = goesWithFrames(elements, ids);
  const resolved = commentsGoing(comments, elements, goes, ids);
  for (const id of goes) await deleteElementStrict(id);
  for (const id of resolved) await resolveComment(id);
  return { deleted: target.name, elements: goes.size - 1, resolvedComments: resolved.length };
}
