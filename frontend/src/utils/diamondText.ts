import { convertToExcalidrawElements } from '@excalidraw/excalidraw'
import { routeArrowAround } from '../../../src/core/arrow-routing'
import { followShape } from '../../../src/core/binding-integrity'
import { touch } from './touch'
import type { ExcalidrawArrowElement, ExcalidrawElbowArrowElement, ExcalidrawElement, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types'

// The editor grows a shape only downwards for its label, and a diamond has half its width for text: a long label makes a sliver.
const SLIVER = 1
const STEP = 20
const WIDEST = 1600

export interface Box { x: number; y: number; width: number; height: number }

/**
 * A diamond while its label is typed, with the arrows joined to it as they were when the typing started. Everything is
 * worked out from these each time: a step per keystroke would pile up bends.
 */
export interface Typed { id: string; start: Box; arrows: ExcalidrawElement[]; widened: boolean }

const bound = (e: ExcalidrawElement, id: string): boolean => {
  const { startBinding, endBinding } = e as ExcalidrawArrowElement
  return e.type === 'arrow' && !e.isDeleted && (startBinding?.elementId === id || endBinding?.elementId === id)
}

export const typedDiamond = ({ id, x, y, width, height }: ExcalidrawElement, elements: readonly ExcalidrawElement[]): Typed =>
  ({ id, start: { x, y, width, height }, arrows: elements.filter((e) => bound(e, id)), widened: false })

/** The diamond's label laid out by the editor's own converter in a diamond `width` wide, with the height that takes. */
const fitted = (diamond: ExcalidrawElement, label: ExcalidrawTextElement, width: number): [ExcalidrawElement, ExcalidrawTextElement] =>
  convertToExcalidrawElements([{
    type: 'diamond', x: diamond.x, y: diamond.y, width, height: 10,
    label: { text: label.originalText, fontSize: label.fontSize, fontFamily: label.fontFamily, textAlign: label.textAlign, verticalAlign: label.verticalAlign }
  }] as Parameters<typeof convertToExcalidrawElements>[0]) as unknown as [ExcalidrawElement, ExcalidrawTextElement]

const unbroken = (label: ExcalidrawTextElement, wrapped: string): boolean =>
  wrapped.split(/\s+/).join(' ') === label.originalText.trim().split(/\s+/).join(' ')

/** The box for this label: as wide as it started unless that makes a sliver, else about twice as wide as high. */
const boxFor = (diamond: ExcalidrawElement, label: ExcalidrawTextElement | undefined, start: Box): Box => {
  // One that was already tall was drawn that way.
  if (!label?.originalText.trim() || start.height > start.width * 1.2) return start
  const [plain] = fitted(diamond, label, start.width)
  if (plain.height <= start.height || plain.height <= start.width * SLIVER) return start

  let best = plain
  let least = Infinity
  for (let width = Math.ceil(start.width) + STEP; width <= Math.max(WIDEST, start.width + STEP); width += STEP) {
    const [box, text] = fitted(diamond, label, width)
    const height = Math.max(box.height, start.height)
    const whole = unbroken(label, text.text)
    const off = Math.abs(Math.log(box.width / height / 2)) + (whole ? 0 : 10)
    if (off < least) [best, least] = [box, off]
    // Wider only gets flatter from here.
    if (whole && box.width >= height * 2) break
  }
  return { x: start.x + (start.width - best.width) / 2, y: start.y, width: best.width, height: Math.max(best.height, start.height) }
}

const same = (a: object, b: object, keys: readonly string[]): boolean =>
  keys.every((k) => JSON.stringify((a as Record<string, unknown>)[k]) === JSON.stringify((b as Record<string, unknown>)[k]))
const BOX = ['x', 'y', 'width', 'height']
const PATH = [...BOX, 'points', 'fixedSegments']

/** As the server does for a shape that changed: an elbow arrow is routed again, unless that would lose a pinned segment or an end is free. */
export const rejoin = (arrow: ExcalidrawElement, before: ExcalidrawElement, after: ExcalidrawElement, elements: readonly ExcalidrawElement[]): void => {
  const { elbowed, fixedSegments, startBinding, endBinding } = arrow as ExcalidrawElbowArrowElement
  const [start, end] = [startBinding, endBinding].map((b) => elements.find((e) => e.id === b?.elementId && !e.isDeleted))
  if (elbowed && !fixedSegments?.length && start && end && routeArrowAround(arrow as never, start as never, end as never, elements as never)) return
  followShape(arrow as never, before as never, after as never)
}

/**
 * The scene with a diamond that typing is turning into a sliver widened, and the arrows of one widened kept joined to it,
 * or null when nothing has to change. Updates `typed` to match.
 */
export function withSliverWidened(elements: readonly ExcalidrawElement[], typed: Typed): ExcalidrawElement[] | null {
  const diamond = elements.find((e) => e.id === typed.id && !e.isDeleted && e.type === 'diamond')
  const label = elements.find((e): e is ExcalidrawTextElement => e.type === 'text' && !e.isDeleted && e.containerId === typed.id)
  if (!diamond || diamond.angle !== 0) return null
  const box = boxFor(diamond, label, typed.start)
  typed.widened ||= box !== typed.start
  // Until it has been widened, the editor's own growing is left alone.
  if (!typed.widened) return null
  // The height is the editor's once the width is right: it has its own idea of it, and each would undo the other's for ever.
  const now = same(diamond, box, ['x', 'width']) ? diamond : touch(diamond, box as Partial<ExcalidrawElement>)
  let changed = now !== diamond
  const scene = elements.map((e) => (e.id === typed.id ? now : e))

  const next = scene.map((e) => {
    const before = typed.arrows.find((a) => a.id === e.id)
    if (!before || e.isDeleted) return e
    // The editor leaves arrows where they are while text grows their shape. The arrow it is given is written into.
    const arrow = { ...before }
    // Back at its own width it is the editor's again, which shrinks it to short text and leaves the arrows.
    if (now.width !== typed.start.width) rejoin(arrow, { ...now, ...typed.start }, now, scene)
    if (same(e, arrow, PATH)) return e
    changed = true
    return touch(e, Object.fromEntries(PATH.map((k) => [k, (arrow as unknown as Record<string, unknown>)[k]])) as Partial<ExcalidrawElement>)
  })
  return changed ? next : null
}
