// A drawn shape (shapes.ts) keeps its place in a box that grew. Shared with the frontend: no Node imports.
type Element = Record<string, any>;

/** Whether this is a drawn piece that stretches with its shape; a person's figure keeps its size. */
export const stretches = (piece: Element, shape: Element): boolean =>
  shape.customData?.intent?.kind !== 'person' && !!piece.groupIds?.includes(`${shape.id}:shape`) && !(piece.type === 'text' && piece.containerId === shape.id);

// Outlines stretch, and so does the end of a queue; a lid or a head keeps its size. The sums are in the box's own frame,
// as the shape may be turned.
export function stretchPatch(piece: Element, from: Element, to: Element): { x: number; y: number; height: number; points?: Array<[number, number]> } {
  const k = to.height / from.height;
  const line = piece.type === 'line' ? (piece as { points: Array<[number, number]> }) : undefined;
  // A line's x and y are its first point, not its corner.
  const [minX, minY] = line ? [0, 1].map((axis) => Math.min(...line.points.map((p) => p[axis]!))) : [0, 0];
  const height = line || piece.height >= from.height - 1 ? piece.height * k : piece.height;
  const [bx, by] = [to.x + to.width / 2, to.y + to.height / 2];
  const [ax, ay] = [from.x + from.width / 2, from.y + from.height / 2];
  const [ox, oy] = [piece.x + minX! + piece.width / 2 - ax, piece.y + minY! + piece.height / 2 - ay];
  const [sin, cos] = [Math.sin(from.angle ?? 0), Math.cos(from.angle ?? 0)];
  const [dx, dy] = [ox * cos + oy * sin, oy * cos - ox * sin];
  const down = (dy - piece.height / 2) * k + height / 2;
  const x = bx + dx * cos - down * sin - piece.width / 2 - minX!;
  const y = by + dx * sin + down * cos - height / 2 - minY! * (line ? k : 1);
  if (!line) return { x, y, height };
  // A database's body keeps the curve of its ends: only its straight sides get longer.
  if (to.customData?.intent?.kind === 'database' && !from.angle) {
    const top = piece.y - from.y;
    const points = line.points.map(([px, py]): [number, number] => [px, top + py > from.height / 2 ? py + to.height - from.height : py]);
    return { x: piece.x + to.x - from.x, y: piece.y + to.y - from.y, height: piece.height + to.height - from.height, points };
  }
  return { x, y, height, points: line.points.map(([px, py]): [number, number] => [px, py * k]) };
}
