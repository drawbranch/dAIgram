// A frame only moves, clips and deletes what says it is on it, so what a tool draws over one has to be told.
import type { ServerElement } from '../types.js';
import { endsOf } from './frame-members.js';
import { estimatedTextSize, extentOf } from './layout-check.js';

type Box = { x: number; y: number; w: number; h: number };

// What a shape sent with no size is drawn at.
const DEFAULT_SIZE = 100;

// The room a shape takes on the canvas, rotation included.
function roomOf(e: ServerElement): Box {
  const text = e.type === 'text' && !(e.width && e.height) ? estimatedTextSize(String(e.text ?? ''), Number(e.fontSize ?? 20)) : undefined;
  const box = (e as { points?: unknown[] }).points?.length ? extentOf(e)
    : { x: e.x, y: e.y, w: e.width || text?.width || DEFAULT_SIZE, h: e.height || text?.height || DEFAULT_SIZE };
  const angle = Number((e as { angle?: number }).angle ?? 0);
  if (!angle) return box;
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  const [w, h] = [box.w * cos + box.h * sin, box.w * sin + box.h * cos];
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

const isFrame = (e: ServerElement): boolean => ['frame', 'magicframe'].includes(e.type);
const joins = (e: ServerElement): boolean => e.type === 'arrow' || e.type === 'line';
// A line joined to nothing is a drawing like any shape; a joined one goes where the shapes it joins are.
const joined = (e: ServerElement): boolean => joins(e) && endsOf(e).some(Boolean);

/** The shapes that go together: each group, or groups sharing a shape, and every ungrouped shape by itself. */
function units(shapes: readonly ServerElement[]): ServerElement[][] {
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    const up = parent.get(key);
    if (up === undefined || up === key) return key;
    const top = root(up);
    parent.set(key, top);
    return top;
  };
  const keys = (e: ServerElement): string[] => [`element ${e.id}`, ...(e.groupIds ?? []).map(g => `group ${g}`)];
  for (const e of shapes) for (const key of keys(e).slice(1)) parent.set(root(key), root(keys(e)[0]!));
  const out = new Map<string, ServerElement[]>();
  for (const e of shapes) {
    const key = root(keys(e)[0]!);
    out.set(key, [...(out.get(key) ?? []), e]);
  }
  return [...out.values()];
}

/**
 * The frame each element on none should join, by id; membership that exists is never changed. A shape, or a whole group,
 * joins the one frame it lies fully inside, so that nothing gets clipped; inside none or several, it stays. An arrow joins
 * the frame of the two shapes it joins, and a label its container's. `made` limits this to what was just created.
 */
export function framesToAdopt(elements: ReadonlyMap<string, ServerElement>, made?: ReadonlySet<string>): Map<string, string> {
  const live = [...elements.values()].filter(e => !e.isDeleted);
  const frames = live.filter(isFrame).map(f => ({ id: f.id, ...roomOf(f) }));
  const out = new Map<string, string>();
  if (!frames.length) return out;

  const byId = new Map(live.map(e => [e.id, e]));
  const label = (e: ServerElement): boolean => e.type === 'text' && !!e.containerId && byId.has(e.containerId);
  const wanted = (e: ServerElement): boolean => !made || made.has(e.id);
  const frameOf = (id: string): string | null | undefined => out.get(id) ?? byId.get(id)?.frameId;

  for (const unit of units(live.filter(e => !isFrame(e) && !label(e)))) {
    if (!unit.some(wanted)) continue;
    const boxes = unit.map(roomOf);
    const holding = frames.filter(f => boxes.every(b => b.x >= f.x && b.y >= f.y && b.x + b.w <= f.x + f.w && b.y + b.h <= f.y + f.h));
    const home = holding.length === 1 ? holding[0]!.id : undefined;
    if (!home || unit.some(e => e.frameId && e.frameId !== home)) continue;
    for (const e of unit) if (!e.frameId && !joined(e)) out.set(e.id, home);
  }
  for (const e of live) {
    if (e.frameId || !joined(e)) continue;
    const ends = endsOf(e);
    if (!wanted(e) && !ends.some(end => end && out.has(end))) continue;
    const [a, b] = ends.map(end => (end && byId.has(end) ? frameOf(end) : undefined));
    if (a && a === b && frames.some(f => f.id === a)) out.set(e.id, a);
  }
  for (const e of live) {
    if (e.frameId || !label(e) || !(wanted(e) || wanted(byId.get(e.containerId!)!) || out.has(e.containerId!))) continue;
    const home = frameOf(e.containerId!);
    if (home) out.set(e.id, home);
  }
  return out;
}

/** Puts them on their frames, in place, and returns those that changed. */
export function adoptIntoFrames(elements: ReadonlyMap<string, ServerElement>, adopt: ReadonlyMap<string, string>): ServerElement[] {
  const now = new Date().toISOString();
  return [...adopt].map(([id, frameId]) => {
    const element = elements.get(id)!;
    return Object.assign(element, { frameId, updatedAt: now, version: (element.version || 0) + 1 });
  });
}
