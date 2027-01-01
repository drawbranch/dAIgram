import type { ServerElement } from '../types.js';
import { segmentCrosses } from './layout-check.js';

// An arrow to a whole table belongs on its title row: an end elsewhere on the table's outline reads as pointing at a column.

type Arrow = ServerElement & {
  start?: { id: string }; end?: { id: string }; elbowed?: boolean; points?: Array<[number, number]>;
  startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null;
};
const SIDES = [['start', 'startBinding'], ['end', 'endBinding']] as const;
const intentOf = (e: ServerElement): { id?: string; kind?: string; part?: string } => (e.customData?.intent ?? {}) as { id?: string; kind?: string; part?: string };

/** The title row of a table, when this shape is the card of one. */
export function titleOf(card: ServerElement, elements: Iterable<ServerElement>): ServerElement | undefined {
  const { kind, part, id } = intentOf(card);
  const lane = card.groupIds?.[0];
  if (kind !== 'table' || part || !lane) return undefined;
  for (const e of elements) {
    if (!e.isDeleted && intentOf(e).part === 'header' && intentOf(e).id === id && e.groupIds?.[0] === lane) return e;
  }
  return undefined;
}

const centre = (e: ServerElement): [number, number] => [e.x + (e.width ?? 0) / 2, e.y + (e.height ?? 0) / 2];

// Whether a straight end aimed at the title would run over the table's own rows.
function overRows(arrow: Arrow, first: boolean, card: ServerElement, title: ServerElement, other: ServerElement | undefined): boolean {
  const top = title.y + (title.height ?? 0);
  const rows = { x: card.x, y: top, w: card.width ?? 0, h: card.y + (card.height ?? 0) - top };
  const points = arrow.points && arrow.points.length > 2 ? arrow.points : undefined;
  const waypoint = points?.[first ? 1 : points.length - 2];
  const next: [number, number] | undefined = waypoint ? [arrow.x + waypoint[0], arrow.y + waypoint[1]] : other && centre(other);
  return !!next && rows.h > 0 && segmentCrosses(centre(title), next, rows);
}

/**
 * Turns an end given as a table (`start`/`end`) to its title row. A straight arrow that would then cross the rows is made
 * right-angled; one that says it is straight, or has waypoints of its own, is left where it was put.
 */
export function joinTitles(arrow: ServerElement, byId: ReadonlyMap<string, ServerElement>): void {
  const a = arrow as Arrow;
  // A table joined to itself can only loop: a straight arrow would have no length.
  const itself = !!a.start && a.start.id === a.end?.id;
  for (const [end, binding] of SIDES) {
    const card = a[end] && byId.get(a[end]!.id);
    const title = card && titleOf(card, byId.values());
    // One the card already lists was drawn there: route_arrows moves it, lists and all.
    if (!card || !title || ((card.boundElements ?? []) as ReadonlyArray<{ id: string }>).some(b => b.id === a.id)) continue;
    const far = a[end === 'start' ? 'end' : 'start'];
    const other = far && byId.get(far.id);
    // A table at the far end is aimed at on its title too, whether or not that end has been turned yet.
    if (a.elbowed !== true && (itself || overRows(a, end === 'start', card, title, other && (titleOf(other, byId.values()) ?? other)))) {
      if (a.elbowed === false || (a.points?.length ?? 0) > 2) continue;
      a.elbowed = true;
    }
    a[end] = { id: title.id };
    if (a[binding]?.elementId === card.id) a[binding] = { ...a[binding]!, elementId: title.id };
  }
}

/** Moves an arrow already drawn from a table's card to its title row, in the arrow and in both shapes' lists. */
export function rejoin(arrow: ServerElement, card: ServerElement, title: ServerElement): void {
  const a = arrow as Arrow;
  for (const [end, binding] of SIDES) {
    if (a[end]?.id === card.id) a[end] = { id: title.id };
    if (a[binding]?.elementId === card.id) a[binding] = { ...a[binding]!, elementId: title.id };
  }
  const listed = (card.boundElements ?? []) as ReadonlyArray<{ id: string; type: string }>;
  const ref = listed.find(b => b.id === arrow.id);
  if (!ref) return;
  card.boundElements = listed.filter(b => b !== ref) as ServerElement['boundElements'];
  title.boundElements = [...((title.boundElements ?? []) as ReadonlyArray<{ id: string; type: string }>).filter(b => b.id !== arrow.id), ref] as ServerElement['boundElements'];
}
