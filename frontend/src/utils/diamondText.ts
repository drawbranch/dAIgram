import { convertToExcalidrawElements } from '@excalidraw/excalidraw'
import { followShape } from '../../../src/core/binding-integrity'
import { touch } from './touch'
import type { ExcalidrawElement, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types'

// The editor grows a shape only downwards for its label, and a diamond has half its width for text: a long label makes a sliver.
const SLIVER = 1
// One already widened is kept near its shape as the typing goes on, not left to grow tall again.
const FLAT = 1.6
const STEP = 20
const WIDEST = 1600

export interface Box { x: number; y: number; width: number; height: number }

/** A diamond while its label is typed: how it started, and the box its arrows were last joined to. */
export interface Typed { id: string; start: Box; joined: Box; widened: boolean }

const boxOf = ({ x, y, width, height }: ExcalidrawElement): Box => ({ x, y, width, height })
export const typedDiamond = (e: ExcalidrawElement): Typed => ({ id: e.id, start: boxOf(e), joined: boxOf(e), widened: false })

/** The diamond's label laid out by the editor's own converter in a diamond `width` wide, with the height that takes. */
const fitted = (diamond: ExcalidrawElement, label: ExcalidrawTextElement, width: number): [ExcalidrawElement, ExcalidrawTextElement] =>
  convertToExcalidrawElements([{
    type: 'diamond', x: diamond.x, y: diamond.y, width, height: 10,
    label: { text: label.originalText, fontSize: label.fontSize, fontFamily: label.fontFamily, textAlign: label.textAlign, verticalAlign: label.verticalAlign }
  }] as Parameters<typeof convertToExcalidrawElements>[0]) as unknown as [ExcalidrawElement, ExcalidrawTextElement]

const unbroken = (label: ExcalidrawTextElement, wrapped: string): boolean =>
  wrapped.split(/\s+/).join(' ') === label.originalText.trim().split(/\s+/).join(' ')

/** The diamond at about twice as wide as high for its label, or null when it is no sliver. The editor re-wraps the label itself. */
const widened = (diamond: ExcalidrawElement, label: ExcalidrawTextElement, { start, widened: again }: Typed): ExcalidrawElement | null => {
  // One that was already tall was drawn that way.
  const tall = again ? diamond.width < diamond.height * FLAT : diamond.height > diamond.width * SLIVER
  if (diamond.height <= start.height || !tall || start.height > start.width * 1.2) return null

  const off = ([box, text]: [ExcalidrawElement, ExcalidrawTextElement]): number =>
    Math.abs(Math.log(box.width / Math.max(box.height, start.height) / 2)) + (unbroken(label, text.text) ? 0 : 10)
  let best: [ExcalidrawElement, ExcalidrawTextElement] | undefined
  for (let width = Math.ceil(diamond.width) + STEP; width <= Math.max(WIDEST, diamond.width + STEP); width += STEP) {
    const next = fitted(diamond, label, width)
    if (!best || off(next) < off(best)) best = next
  }
  const [box] = best!
  const x = diamond.x + (diamond.width - box.width) / 2
  return touch(diamond, { x, width: box.width, height: Math.max(box.height, start.height) } as Partial<ExcalidrawElement>)
}

/**
 * The scene with a diamond that typing is turning into a sliver widened, and the arrows of one widened kept joined to it,
 * or null when nothing has to change. Updates `typed` to match.
 */
export function withSliverWidened(elements: readonly ExcalidrawElement[], typed: Typed): ExcalidrawElement[] | null {
  const diamond = elements.find((e) => e.id === typed.id && !e.isDeleted && e.type === 'diamond')
  const label = elements.find((e): e is ExcalidrawTextElement => e.type === 'text' && !e.isDeleted && e.containerId === typed.id)
  if (!diamond || !label || diamond.angle !== 0) return null
  const grown = widened(diamond, label, typed)
  typed.widened ||= !!grown
  const now = grown ?? diamond
  const moved = typed.widened && (['x', 'y', 'width', 'height'] as const).some((k) => now[k] !== typed.joined[k])
  if (!grown && !moved) return null
  // The editor leaves arrows where they are while text grows their shape.
  const was = { ...now, ...typed.joined }
  typed.joined = boxOf(now)

  return elements.map((e) => {
    if (e.id === typed.id) return now
    if (e.type !== 'arrow' || e.isDeleted) return e
    // followShape writes into the arrow it is given.
    const arrow = { ...e }
    return followShape(arrow as never, was as never, now as never) ? touch(arrow, {}) : e
  })
}
