import { routeArrowAround, spreadParallel } from './arrow-routing.js';
import { checkLayout } from './layout-check.js';
import { prepareElement } from './normalize.js';
import type { DiagramSpec, LaidOutDiagram } from './diagram-layout.js';
import type { ServerElement } from '../types.js';

// Past this ratio either way, and this long, a diagram fitted to a screen is too small to read.
const STRIP_RATIO = 2.5;
const STRIP_LENGTH = 1200;
const SCREEN = 1.6;

export const isStrip = ({ width, height }: LaidOutDiagram): boolean =>
  Math.max(width, height) > STRIP_LENGTH && Math.max(width / height, height / width) > STRIP_RATIO;

// Routing and checking every variant blocks the server, the more so the more arrows there are to get round shapes and rows.
const BUDGET = 200;
const EDGE_WEIGHT = 3;

export const affordsVariants = ({ nodes, edges }: DiagramSpec): boolean =>
  nodes.reduce((sum, node) => sum + 1 + (node.rows?.length ?? 0), 0) + EDGE_WEIGHT * (edges?.length ?? 0) <= BUDGET;

/** How large a screen has to be to show the whole diagram: the smaller, the larger it is drawn on one. */
export const fitSize = ({ width, height }: LaidOutDiagram): number => Math.max(width / SCREEN, height);

interface Box { x: number; y: number; width?: number; height?: number }
const meet = (a: Box, b: Box): boolean =>
  a.x < b.x + (b.width ?? 0) && b.x < a.x + (a.width ?? 0) && a.y < b.y + (b.height ?? 0) && b.y < a.y + (a.height ?? 0);

/** What checkLayout would find once the server has routed the arrows, and any zone lying over what is not its own. */
export function readability(laid: LaidOutDiagram, spec: DiagramSpec): { faults: number; crossings: number } {
  const elements = laid.elements.map(e => prepareElement({ ...e }));
  const byId = new Map(elements.map(e => [e.id, e]));
  const routed: ServerElement[] = [];
  for (const arrow of elements as Array<ServerElement & { start?: { id: string }; end?: { id: string } }>) {
    const [start, end] = [arrow.start, arrow.end].map(ref => (ref ? byId.get(ref.id) : undefined));
    if (arrow.type === 'arrow' && start && end && routeArrowAround(arrow, start, end, byId.values())) routed.push(arrow);
  }
  spreadParallel(routed, byId);
  const { issues, omitted = {} } = checkLayout(elements);
  // The report is cut off after a number of issues: the ones it only counts are faults all the same.
  const total = issues.length + Object.values(omitted).reduce((sum, n) => sum + n, 0);
  const crossings = issues.filter(i => i.kind === 'crossing-arrows').length + (omitted['crossing-arrows'] ?? 0);

  // The zone of a group given no id is named by its place in the list.
  const groups = new Map((spec.groups ?? []).map((g, i) => [g.id ?? `group-${i + 1}`, g.nodes]));
  const intentOf = (e: ServerElement): { group?: string; part?: string } => (e.customData?.intent ?? {}) as { group?: string; part?: string };
  const zones = elements.filter(e => e.type === 'rectangle' && intentOf(e).group !== undefined);
  const nodeOf = new Map(Object.entries(laid.shapes).map(([node, element]) => [element, node]));
  const within = (node: string, group: string, depth = 0): boolean =>
    depth < 20 && (groups.get(group) ?? []).some(member => member === node || within(node, member, depth + 1));
  const strays = zones.filter(zone => groups.has(intentOf(zone).group!))
    .flatMap(zone => elements.filter(e => nodeOf.has(e.id) && !within(nodeOf.get(e.id)!, intentOf(zone).group!) && meet(zone, e)));
  return { faults: total - crossings + strays.length, crossings };
}
