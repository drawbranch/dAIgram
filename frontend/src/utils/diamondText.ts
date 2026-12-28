import { convertToExcalidrawElements } from '@excalidraw/excalidraw'
import { followShape } from '../../../src/core/binding-integrity'
import { touch } from './touch'
import type { ExcalidrawElement, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types'

// The editor grows a shape only downwards for its label, and a diamond has half its width for text: a long label makes a sliver.
const SLIVER = 1.2
const STEP = 20
const WIDEST = 1600

export interface Size { width: number; height: number }

/** The diamond's label laid out by the editor's own converter in a diamond `width` wide, with the height that takes. */
const fitted = (diamond: ExcalidrawElement, label: ExcalidrawTextElement, width: number): [ExcalidrawElement, ExcalidrawTextElement] =>
  convertToExcalidrawElements([{
    type: 'diamond', x: diamond.x, y: diamond.y, width, height: 10,
    label: { text: label.originalText, fontSize: label.fontSize, fontFamily: label.fontFamily, textAlign: label.textAlign, verticalAlign: label.verticalAlign }
  }] as Parameters<typeof convertToExcalidrawElements>[0]) as unknown as [ExcalidrawElement, ExcalidrawTextElement]

const unbroken = (label: ExcalidrawTextElement, wrapped: string): boolean =>
  wrapped.split(/\s+/).join(' ') === label.originalText.trim().split(/\s+/).join(' ')

/**
 * The scene with a diamond that typing turned into a sliver widened to about twice as wide as high, or null when it needs
 * nothing. `before` is its size when the typing started.
 */
export function withSliverWidened(elements: readonly ExcalidrawElement[], id: string, before: Size): ExcalidrawElement[] | null {
  const diamond = elements.find((e) => e.id === id && !e.isDeleted && e.type === 'diamond')
  const label = elements.find((e): e is ExcalidrawTextElement => e.type === 'text' && !e.isDeleted && e.containerId === id)
  if (!diamond || !label || diamond.angle !== 0) return null
  // One that was already tall was drawn that way.
  if (diamond.height <= before.height || diamond.height <= diamond.width * SLIVER || before.height > before.width * SLIVER) return null

  const off = ([box, text]: [ExcalidrawElement, ExcalidrawTextElement]): number =>
    Math.abs(Math.log(box.width / Math.max(box.height, before.height) / 2)) + (unbroken(label, text.text) ? 0 : 10)
  let best: [ExcalidrawElement, ExcalidrawTextElement] | undefined
  for (let width = Math.ceil(diamond.width) + STEP; width <= Math.max(WIDEST, diamond.width + STEP); width += STEP) {
    const next = fitted(diamond, label, width)
    if (!best || off(next) < off(best)) best = next
  }
  const [box, text] = best!
  const width = box.width
  const height = Math.max(box.height, before.height)
  const x = diamond.x + (diamond.width - width) / 2
  const grown = touch(diamond, { x, width, height } as Partial<ExcalidrawElement>)

  return elements.map((e) => {
    if (e.id === id) return grown
    if (e.id === label.id) {
      return touch(label, {
        x: x + text.x - box.x, y: diamond.y + text.y - box.y + (label.verticalAlign === 'middle' ? (height - box.height) / 2 : 0),
        width: text.width, height: text.height, text: text.text
      })
    }
    if (e.type !== 'arrow' || e.isDeleted) return e
    // followShape writes into the arrow it is given.
    const arrow = { ...e }
    return followShape(arrow as never, diamond as never, grown as never) ? touch(arrow, {}) : e
  })
}
