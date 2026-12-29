// The server's half of rich text: it measures with the bundled fonts, so a shape written through the API fits its label
// before any browser has seen it.
import type { ServerElement } from '../types.js';
import { measureTextWidth } from './render/text-metrics.js';
import { FONT_NAMES, type Measure, richFit, richLabelOf } from './rich-text.js';

export const measureRich: Measure = (text, fontSize, fontFamily) => measureTextWidth(text, `${fontSize}px ${FONT_NAMES[fontFamily] ?? 'Excalifont'}`);

/** Grows or gives back the height of a shape for its rich text, in place; true when the height changed. */
export function fitRichShape(shape: ServerElement, others: Iterable<ServerElement>): boolean {
  if (!shape.customData?.richText && !shape.customData?.richFit) return false;
  let bound: ServerElement | undefined;
  let subtext: ServerElement | undefined;
  for (const e of others) {
    if (e.isDeleted || e.type !== 'text') continue;
    if (e.containerId === shape.id) bound = e;
    else if (e.customData?.subtextOf === shape.id) subtext = e;
  }
  const sized = { ...shape, width: shape.width ?? 100, height: shape.height ?? 100 };
  const fit = richFit(sized, richLabelOf(shape, bound), measureRich, subtext);
  if (!fit) return false;
  const changed = fit.height !== sized.height;
  Object.assign(shape, { height: fit.height, customData: fit.customData });
  return changed;
}

/** `richText: true|false` is the short way to write `customData.richText`. */
export function withRichFlag<T extends { customData?: Record<string, any> | null; richText?: boolean }>(element: T): T {
  if (element.richText === undefined) return element;
  const { richText, ...rest } = element;
  const { richText: _was, ...customData } = element.customData ?? {};
  return { ...rest, customData: richText ? { ...customData, richText: true } : customData } as unknown as T;
}
