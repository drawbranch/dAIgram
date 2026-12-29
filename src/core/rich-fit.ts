// The server's half of rich text: it measures with the bundled fonts, so a shape written through the API fits its label
// before any browser has seen it.
import type { ServerElement } from '../types.js';
import { measureTextWidth } from './render/text-metrics.js';
import { FONT_NAMES, type Measure, richFit, richLabelOf } from './rich-text.js';
import { stretches, stretchPatch } from './shape-stretch.js';

export const measureRich: Measure = (text, fontSize, fontFamily) => measureTextWidth(text, `${fontSize}px ${FONT_NAMES[fontFamily] ?? 'Excalifont'}`);

/**
 * Grows or gives back the height of a shape for its rich text, in place. When the height changed, returns the shapes its
 * drawn pieces (a lid, an outline) become, to be stored in their place; null when it did not.
 */
export function fitRichShape(shape: ServerElement, others: Iterable<ServerElement>): ServerElement[] | null {
  if (!shape.customData?.richText && !shape.customData?.richFit) return null;
  let bound: ServerElement | undefined;
  let subtext: ServerElement | undefined;
  const drawn: ServerElement[] = [];
  for (const e of others) {
    if (e.isDeleted || e.id === shape.id) continue;
    if (e.type === 'text' && e.containerId === shape.id) bound = e;
    else if (e.type === 'text' && e.customData?.subtextOf === shape.id) subtext = e;
    else if (stretches(e, shape)) drawn.push(e);
  }
  const before = { ...shape, width: shape.width ?? 100, height: shape.height ?? 100 };
  const fit = richFit(before, richLabelOf(shape, bound), measureRich, subtext);
  if (!fit) return null;
  Object.assign(shape, { height: fit.height, customData: fit.customData });
  if (fit.height === before.height) return null;
  return drawn.map(e => ({ ...e, ...stretchPatch({ ...e, width: e.width ?? 0, height: e.height ?? 0 }, before, { ...before, height: fit.height }) }));
}

/** `richText: true|false` is the short way to write `customData.richText`. */
export function withRichFlag<T extends { customData?: Record<string, any> | null; richText?: boolean }>(element: T): T {
  if (element.richText === undefined) return element;
  const { richText, ...rest } = element;
  const { richText: _was, ...customData } = element.customData ?? {};
  return { ...rest, customData: richText ? { ...customData, richText: true } : customData } as unknown as T;
}
