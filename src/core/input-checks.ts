import { isDeepStrictEqual } from 'node:util';
import { ZodError } from 'zod';
import type { ServerElement } from '../types.js';
import { EvidenceSchema } from './evidence.js';

// What a new or changed element must not be: each of these was accepted and drew something nobody asked for.

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const NAMED_COLORS = new Set(('transparent aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));

// The length first: the rgb() pattern takes quadratically long on a long one that never closes.
const isColor = (value: string): boolean => value.length <= 64 && (
  NAMED_COLORS.has(value.toLowerCase()) || /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^(?:rgb|hsl)a?\([\d\s.,%/+-]+(?:deg)?[\d\s.,%/+-]*\)$/i.test(value));

const SIZED = new Set(['rectangle', 'ellipse', 'diamond', 'frame', 'image']);

// Far past any real drawing. Beyond these a screenshot shrinks to nothing, and what is placed after it lands out of sight too.
export const MAX_POSITION = 1e7;
export const MAX_SIZE = 1e6;

const RANGES: Array<[key: string, min: number, max: number]> = [
  ['x', -MAX_POSITION, MAX_POSITION], ['y', -MAX_POSITION, MAX_POSITION],
  ['width', -MAX_SIZE, MAX_SIZE], ['height', -MAX_SIZE, MAX_SIZE],
  ['opacity', 0, 100], ['strokeWidth', 0, 1000], ['roughness', 0, 100], ['fontSize', 1, 10_000]
];
const STROKE_STYLES = ['solid', 'dashed', 'dotted'];

/** Whether an element is near enough for new things to be placed beside it: a stored scene may hold one that is not. */
export const placeable = (e: { x: number; y: number; width?: number; height?: number }): boolean =>
  Math.abs(e.x) <= MAX_POSITION && Math.abs(e.y) <= MAX_POSITION && Math.abs(e.width ?? 0) <= MAX_SIZE && Math.abs(e.height ?? 0) <= MAX_SIZE;

// Only what changes is checked: a stored element that already breaks a rule can still be edited and put right.
export function checkLook(given: Record<string, any>, type: string | undefined, stored: Record<string, any> = {}): void {
  const changed = (key: string): boolean => given[key] !== undefined && !isDeepStrictEqual(given[key], stored[key]);
  for (const key of ['strokeColor', 'backgroundColor'] as const) {
    const value = given[key];
    // Empty means "leave it to the default" to callers that send every field.
    if (changed(key) && typeof value === 'string' && value && !isColor(value)) throw new InputError(`${key} "${value}" is not a colour: use a name, #rrggbb, rgb(), hsl() or "transparent"`);
  }
  if (type && SIZED.has(type)) {
    for (const key of ['width', 'height'] as const) {
      if (changed(key) && given[key] < 0) throw new InputError(`${key} must not be negative`);
    }
  }
  for (const [key, min, max] of RANGES) {
    if (changed(key) && typeof given[key] === 'number' && !(given[key] >= min && given[key] <= max)) {
      throw new InputError(`${key} ${given[key]} is out of range: use ${min} to ${max}`);
    }
  }
  if (changed('strokeStyle') && given.strokeStyle && !STROKE_STYLES.includes(given.strokeStyle)) {
    throw new InputError(`strokeStyle "${String(given.strokeStyle).slice(0, 40)}" is not a style: use ${STROKE_STYLES.join(', ')}`);
  }
  if (changed('points') && Array.isArray(given.points) && given.points.some((p: any) => [p?.[0] ?? p?.x, p?.[1] ?? p?.y].some(n => typeof n === 'number' && !(Math.abs(n) <= MAX_SIZE)))) {
    throw new InputError(`points must stay within ${MAX_SIZE} of the element's position`);
  }
  const evidence = given.customData?.evidence;
  if (evidence != null && !isDeepStrictEqual(evidence, stored.customData?.evidence)) checkEvidenceShape(evidence);
}

function checkEvidenceShape(evidence: unknown): void {
  const parsed = EvidenceSchema.safeParse(evidence);
  if (parsed.success) return;
  throw new InputError(`customData.evidence cannot be read (${messageOf(parsed.error)}). Expected {grade: "parsed" | "cited" | "inferred", file?, lines?: [first, last], quote?, symbol?, commit?}: parsed and cited name a file, cited also gives lines and quote`);
}

export function checkEnds(given: Record<string, any>, exists: (id: string) => boolean): void {
  for (const end of ['start', 'end'] as const) {
    const id = given[end]?.id;
    if (typeof id === 'string' && !exists(id)) throw new InputError(`${end}ElementId "${id}" does not match an element`);
  }
}

/** New elements, before they are added to `canvas`: none may take an id already in use. */
export function checkNew(created: readonly ServerElement[], canvas: ReadonlyMap<string, ServerElement>): void {
  const batch = new Set<string>();
  for (const element of created) {
    if (batch.has(element.id)) throw new InputError(`The id "${element.id}" already exists earlier in this batch`);
    if (canvas.has(element.id)) throw new InputError(`An element with the id "${element.id}" already exists: update it, or leave the id out`, 409);
    batch.add(element.id);
  }
  for (const element of created) {
    checkLook(element, element.type);
    checkEnds(element, (id) => batch.has(id) || canvas.has(id));
  }
}

/** A validation failure in words: zod's own message is a JSON dump. */
export function messageOf(error: unknown): string {
  if (error instanceof ZodError) return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
  return (error as Error).message;
}
