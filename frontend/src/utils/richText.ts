import { FONT_NAMES, type Measure, richFit, withoutRichDisplay, withRichDisplay } from '../../../src/core/rich-text'
import { rejoin } from './diamondText'
import { stretches, stretchPatch } from '../../../src/core/shape-stretch'
import { subtextOf } from './textParts'
import { touch } from './touch'
import type { ExcalidrawElement, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types'

let context: CanvasRenderingContext2D | null = null
export const measureRich: Measure = (text, fontSize, fontFamily) => {
  context ??= document.createElement('canvas').getContext('2d')!
  context.font = `${fontSize}px ${FONT_NAMES[fontFamily] ?? 'Excalifont'}, Xiaolai, sans-serif`
  return context.measureText(text).width
}

/** The scene as the server holds it, without what only draws rich labels. */
export const storedScene = <T extends ExcalidrawElement>(elements: readonly T[]): T[] => withoutRichDisplay(elements)
export const shownScene = <T extends ExcalidrawElement>(elements: readonly T[], editing?: string, bars = true): T[] | null => withRichDisplay(elements, measureRich, editing, bars)

/**
 * The scene with each shape as high as its rich text needs, its drawn pieces and label moved and its arrows kept joined;
 * null when none has to change.
 */
export function withRichFitted(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] | null {
  let scene = [...elements]
  let changed = false
  for (const { id } of elements) {
    const shape = scene.find((e) => e.id === id)!
    if (shape.isDeleted || !(shape.customData?.richText || shape.customData?.richFit)) continue
    const label = scene.find((e): e is ExcalidrawTextElement => e.type === 'text' && !e.isDeleted && e.containerId === id)
    const fit = richFit(shape, label, measureRich, subtextOf(scene, id))
    if (!fit) continue
    changed = true
    const grown = touch(shape, fit as Partial<ExcalidrawElement>)
    const grew = grown.height - shape.height
    scene = scene.map((e) => {
      if (e.id === id) return grown
      if (grew && stretches(e, shape)) return touch(e, stretchPatch(e, shape, grown) as unknown as Partial<ExcalidrawElement>)
      if (grew && e.id === label?.id && label.verticalAlign !== 'top') return touch(e, { y: e.y + (label.verticalAlign === 'bottom' ? grew : grew / 2) })
      return e
    })
    if (!grew) continue
    scene = scene.map((e) => {
      const { startBinding, endBinding } = e as { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null }
      if (e.type !== 'arrow' || e.isDeleted || (startBinding?.elementId !== id && endBinding?.elementId !== id)) return e
      // The arrow given to the router is written into.
      const arrow = { ...e }
      rejoin(arrow, shape, grown, scene)
      return touch(e, { x: arrow.x, y: arrow.y, width: arrow.width, height: arrow.height, points: (arrow as { points?: unknown }).points } as Partial<ExcalidrawElement>)
    })
  }
  return changed ? scene : null
}
