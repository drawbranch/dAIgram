// Block-style rich text in a shape: '# ' heading, '- ' or '* ' bullet, '> ' note. An Excalidraw text has one size and
// colour, so the shape's label keeps the source as typed and is only drawn differently: blank, with these pieces over it.
// Pieces exist in a drawing and on the editor's canvas, never in the stored scene. Shared with the frontend: no Node imports.
import { FIGURE, lidSize } from './shapes.js';

export type Measure = (text: string, fontSize: number, fontFamily: number) => number;

type Element = Record<string, any>;
type Kind = 'heading' | 'bullet' | 'note' | 'plain';

export const FONT_NAMES: Record<number, string> = {
  1: 'Virgil', 2: 'Helvetica', 3: 'Cascadia', 5: 'Excalifont', 6: 'Nunito', 7: 'Lilita One', 8: 'Comic Shanns', 9: 'Liberation Sans'
};
const NOTE_COLOUR = '#868e96';
const LINE_HEIGHT = 1.25;
/** What the editor keeps clear between a box and its text. */
const PADDING = 5;
const SUBTEXT_GAP = 4;
const SHAPES = new Set(['rectangle', 'ellipse', 'diamond']);
// What a hidden label draws. Not its opacity or colour: the style panel writes those, and its `text` is made from `originalText`.
const HIDDEN = ' ';

export const isRich = (shape: Element): boolean => SHAPES.has(shape.type) && shape.customData?.richText === true;
export const isRichPiece = (element: Element): boolean => typeof element.customData?.richPieceOf === 'string';

const sourceOf = (label: Element): string => String(label.originalText ?? label.text ?? '');

export function parseLine(line: string): { kind: Kind; text: string } {
  const marked = /^(#|-|\*|>) (.*)$/.exec(line);
  if (!marked) return { kind: 'plain', text: line };
  return { kind: marked[1] === '#' ? 'heading' : marked[1] === '>' ? 'note' : 'bullet', text: marked[2]! };
}

const sizeOf = (kind: Kind, fontSize: number): number =>
  kind === 'heading' ? Math.round(fontSize * 1.4) : kind === 'note' ? Math.max(10, Math.round(fontSize * 0.75)) : fontSize;

function wrap(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const [i, word] of text.split(' ').entries()) {
    const joined = i === 0 ? word : `${line} ${word}`;
    if (measure(joined) <= width) { line = joined; continue; }
    if (i > 0 && line !== '') lines.push(line);
    line = '';
    for (const char of word) {
      if (line !== '' && measure(line + char) > width) { lines.push(line); line = ''; }
      line += char;
    }
  }
  return [...lines, line];
}

/** Consecutive lines of one kind, drawn together. A bullet's `items` each have the dot; other kinds have one item per line. */
interface Run { kind: Kind; size: number; top: number; height: number; width: number; indent: number; items: string[][] }

export function layoutRich(source: string, fontSize: number, fontFamily: number, width: number, measure: Measure): { runs: Run[]; height: number } {
  const runs: Run[] = [];
  let top = 0;
  for (const { kind, text } of source.split('\n').map(parseLine)) {
    const size = sizeOf(kind, fontSize);
    const widthOf = (s: string): number => measure(s, size, fontFamily);
    const indent = kind === 'bullet' ? widthOf('• ') : kind === 'note' ? 8 : 0;
    const lines = wrap(text, Math.max(1, width - indent), widthOf);
    let run = runs.at(-1);
    if (!run || run.kind !== kind) {
      if (run) top += Math.round(fontSize * 0.25);
      run = { kind, size, top, height: 0, width: 0, indent, items: [] };
      runs.push(run);
    }
    run.items.push(lines);
    run.width = Math.max(run.width, indent + Math.max(...lines.map(widthOf)));
    run.height += lines.length * size * LINE_HEIGHT;
    top += lines.length * size * LINE_HEIGHT;
  }
  return { runs, height: top };
}

const shareOf = (type: string): number => (type === 'ellipse' ? Math.SQRT1_2 : type === 'diamond' ? 0.5 : 1);
const lidOf = (shape: Element): { along: number; down: number } => {
  const kind = shape.customData?.intent?.kind;
  return {
    along: kind === 'queue' ? lidSize('queue', shape.width, shape.height) : 0,
    down: kind === 'database' ? lidSize('database', shape.width, shape.height) : kind === 'person' ? Math.min(FIGURE, shape.height) : 0
  };
};
const textWidth = (shape: Element): number => Math.max(1, (shape.width - lidOf(shape).along) * shareOf(shape.type) - 2 * PADDING);

const layoutIn = (shape: Element, label: Element, measure: Measure) =>
  layoutRich(sourceOf(label), Number(label.fontSize ?? 20), Number(label.fontFamily ?? 5), textWidth(shape), measure);

/** The height a shape must have to hold its rich label (and the subtext under it, which keeps its place against the middle). */
export function richHeight(shape: Element, label: Element, measure: Measure, subtext?: { below: number; height: number }): number {
  const text = layoutIn(shape, label, measure).height;
  let room = text;
  if (subtext && label.verticalAlign !== 'bottom') room = Math.max(text, 2 * (text + SUBTEXT_GAP - subtext.below));
  else if (subtext) room = text + subtext.height + SUBTEXT_GAP;
  const inner = (room + 2 * PADDING) / shareOf(shape.type);
  const kind = shape.customData?.intent?.kind;
  // A database's lid and a person's figure are above the text.
  const lid = kind === 'database' ? Math.min(lidSize('database', 0, Infinity), inner / 2) : kind === 'person' ? FIGURE : 0;
  return Math.ceil(inner + lid);
}

/**
 * The height and record a shape should have for its rich text, or null when it has them. `customData.richFit` keeps what
 * the height was before the text grew it, so that a shorter text, an undo or the switch going off gives it back.
 */
export function richFit(shape: Element, label: Element | undefined, measure: Measure, subtext?: Element): { height: number; customData: Element } | null {
  const fit = shape.customData?.richFit;
  // A height that is not the one the fit set was chosen by someone since: it is the base now.
  const base: number = fit && Math.abs(shape.height - fit.set) < 1 ? fit.base : shape.height;
  // A subtext keeps its place against the middle of the box, so that is how far below it the text must end.
  const under = subtext && { below: subtext.y - (shape.y + shape.height / 2 + lidOf(shape).down / 2), height: subtext.height };
  const height = Math.max(base, label && isRich(shape) && sourceOf(label) ? richHeight({ ...shape, height: base }, label, measure, under) : 0);
  const { richFit: _old, ...rest } = shape.customData ?? {};
  const customData = height > base ? { ...rest, richFit: { base, set: height } } : rest;
  if (Math.abs(height - shape.height) < 1 && JSON.stringify(customData.richFit) === JSON.stringify(fit)) return null;
  return { height, customData };
}

const hash = (text: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 1) + 1;
};

/** The shape's label as rich text reads it: the shorthand is newer than a bound text the browser made earlier. */
export function richLabelOf(shape: Element, bound?: Element): Record<string, unknown> | undefined {
  const label = shape.label;
  const text = label?.text ?? bound?.originalText ?? bound?.text ?? (shape.type === 'text' ? undefined : shape.text);
  if (!text) return undefined;
  return {
    originalText: text,
    fontSize: Number(label?.fontSize ?? bound?.fontSize ?? shape.fontSize ?? 20),
    fontFamily: Number(label?.fontFamily ?? bound?.fontFamily ?? shape.fontFamily ?? 5),
    verticalAlign: label?.verticalAlign ?? bound?.verticalAlign
  };
}

/** The elements that draw the shape's rich label. */
export function richPieces(shape: Element, label: Element, measure: Measure, subtext?: Element): Element[] {
  const { runs, height } = layoutIn(shape, label, measure);
  const lid = lidOf(shape);
  const width = textWidth(shape);
  const [cx, cy] = [shape.x + shape.width / 2, shape.y + shape.height / 2];
  const middle = { x: cx + lid.along / 2, y: cy + lid.down / 2 };
  const room = { w: width, h: (shape.height - lid.down) * shareOf(shape.type) - 2 * PADDING };
  let top = label.verticalAlign === 'top' ? middle.y - room.h / 2 : label.verticalAlign === 'bottom' ? middle.y + room.h / 2 - height : middle.y - height / 2;
  if (subtext) top = Math.min(top, subtext.y - SUBTEXT_GAP - height);

  const angle = shape.angle ?? 0;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const align = label.textAlign ?? 'center';
  const fontFamily = Number(label.fontFamily ?? 5);
  const opacity = label.opacity ?? 100;
  const pieces: Element[] = [];

  const add = (x: number, y: number, w: number, h: number, extra: Element): void => {
    // Turned with the shape, about the shape's middle.
    const [dx, dy] = [x + w / 2 - cx, y + h / 2 - cy];
    const made = {
      id: `${label.id}~${pieces.length}`,
      x: cx + dx * cos - dy * sin - w / 2, y: cy + dx * sin + dy * cos - h / 2, width: w, height: h, angle,
      backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity,
      groupIds: [], frameId: shape.frameId ?? null, roundness: null, boundElements: null, link: null, locked: true,
      isDeleted: false, version: 1, updated: 1, ...extra
    } as Element;
    const key = hash(JSON.stringify(made));
    pieces.push({ ...made, seed: key, versionNonce: key, customData: { richPieceOf: label.id, key } });
  };
  const write = (text: string, x: number, y: number, w: number, size: number, textAlign: string, colour: string): void => {
    if (!text.trim()) return;
    add(x, y, w, text.split('\n').length * size * LINE_HEIGHT, {
      type: 'text', text, originalText: text, fontSize: size, fontFamily, textAlign, verticalAlign: 'top',
      // A container that does not exist: the editor neither snaps to nor picks a text that belongs to another element.
      strokeColor: colour, containerId: `${label.id}~none`, autoResize: true, lineHeight: LINE_HEIGHT
    });
  };

  for (const run of runs) {
    const left = align === 'left' ? middle.x - width / 2 : align === 'right' ? middle.x + width / 2 - run.width : middle.x - run.width / 2;
    let y = top + run.top;
    const colour = run.kind === 'note' ? NOTE_COLOUR : label.strokeColor ?? '#1e1e1e';
    if (run.kind === 'bullet') {
      for (const lines of run.items) {
        write('•', left, y, run.indent / 2, run.size, 'left', colour);
        write(lines.join('\n'), left + run.indent, y, run.width - run.indent, run.size, 'left', colour);
        y += lines.length * run.size * LINE_HEIGHT;
      }
      continue;
    }
    if (run.kind === 'note') {
      add(left + 1, y, 0, run.height, {
        type: 'line', points: [[0, 0], [0, run.height]], strokeColor: NOTE_COLOUR, lastCommittedPoint: null,
        startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null
      });
    }
    write(run.items.flat().join('\n'), left + run.indent, y, run.width - run.indent, run.size, run.kind === 'note' ? 'left' : align, colour);
  }
  return pieces;
}

/** Rich labels by the id of their shape, with the subtext each shape has. */
function richLabels(elements: readonly Element[]): Map<string, { shape: Element; label: Element; subtext?: Element }> {
  const shapes = new Map(elements.filter((e) => !e.isDeleted && isRich(e)).map((e) => [e.id, e]));
  const found = new Map<string, { shape: Element; label: Element; subtext?: Element }>();
  if (shapes.size === 0) return found;
  for (const label of elements) {
    const shape = label.type === 'text' && !label.isDeleted ? shapes.get(label.containerId) : undefined;
    if (shape) found.set(shape.id, { shape, label });
  }
  for (const e of elements) {
    const entry = e.type === 'text' && !e.isDeleted ? found.get(e.customData?.subtextOf) : undefined;
    if (entry) entry.subtext = e;
  }
  return found;
}

const hidden = <T extends Element>(label: T): T =>
  label.text === HIDDEN && label.customData?.richHidden !== undefined
    ? label
    : { ...label, text: HIDDEN, customData: { ...label.customData, richHidden: label.text } };

const letters = (text: unknown): string => String(text).replace(/\s/g, '');

/** The label with the text it draws: the wrapped one kept while it was hidden, if it is still the source's. */
function revealed<T extends Element>(label: T): T {
  const kept = label.customData?.richHidden;
  if (kept === undefined && !(label.type === 'text' && label.text === HIDDEN && label.originalText)) return label;
  const { richHidden: _kept, ...rest } = label.customData ?? {};
  const source = sourceOf({ ...label, text: kept });
  const text = label.text !== HIDDEN ? label.text : kept !== undefined && letters(kept) === letters(source) ? kept : source;
  return { ...label, text, customData: Object.keys(rest).length ? rest : undefined };
}

/** The scene as it is stored: no pieces, every label as it was. Elements that were not touched are the same objects. */
export function withoutRichDisplay<T extends object>(elements: readonly T[]): T[] {
  return (elements as readonly Element[]).filter((e) => !isRichPiece(e)).map(revealed) as T[];
}

// The editor may move or re-measure a piece it was not meant to touch.
const unchanged = (old: Element, piece: Element): boolean =>
  !old.isDeleted && old.locked && old.customData.key === piece.customData.key && old.text === piece.text &&
  ['x', 'y', 'width', 'height'].every((key) => Math.abs(old[key] - piece[key]) < 0.5);

/**
 * The scene as the editor shows it, with rich labels hidden under their pieces; `editing` is the label being typed, which
 * shows its source instead. Without `bars` the notes' lines are left out, for while the editor picks or snaps to
 * elements. Null when nothing has to change.
 */
export function withRichDisplay<T extends object>(elements: readonly T[], measure: Measure, editing?: string, bars = true): T[] | null {
  const all = elements as readonly Element[];
  const rich = new Map([...richLabels(all).values()].map((entry) => [entry.label.id, entry]));
  const drawn = new Map(all.filter(isRichPiece).map((e) => [e.id, e]));
  if (rich.size === 0 && drawn.size === 0 && !all.some((e) => e.customData?.richHidden !== undefined)) return null;

  const scene: Element[] = [];
  for (const e of all) {
    if (isRichPiece(e)) continue;
    const entry = e.id === editing ? undefined : rich.get(e.id);
    if (!entry) { scene.push(revealed(e)); continue; }
    scene.push(hidden(e));
    for (const piece of richPieces(entry.shape, e, measure, entry.subtext)) {
      if (!bars && piece.type === 'line') continue;
      const old = drawn.get(piece.id);
      scene.push(old && unchanged(old, piece) ? old : piece);
    }
  }
  const same = scene.length === all.length && scene.every((e, i) => e === all[i]);
  return same ? null : (scene as T[]);
}

/** The scene as a picture of it shows it: rich labels replaced by their pieces. */
export function richDrawing<T extends object>(elements: readonly T[], measure: Measure): T[] {
  const shown = withRichDisplay(elements, measure) ?? elements;
  return (shown as readonly Element[]).filter((e) => e.customData?.richHidden === undefined) as T[];
}
