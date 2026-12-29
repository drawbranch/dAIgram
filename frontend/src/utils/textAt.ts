import type { ExcalidrawElement, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types'
import { inside, near, type Point } from './containerAt'
import { subtextOf } from './textParts'

const CLOSED = new Set(['rectangle', 'ellipse', 'diamond', 'image'])
const LINEAR = new Set(['arrow', 'line', 'freedraw'])

/** The element whose text a part belongs to: a label's container, a subtext's shape, a drawn piece's shape. */
function ownerOf(element: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>): ExcalidrawElement {
  const of = element.type === 'text' ? element.containerId ?? (element.customData?.subtextOf as string | undefined) : undefined
  const drawn = element.groupIds.find((group) => group.endsWith(':shape'))?.slice(0, -':shape'.length)
  const owner = byId.get(of ?? drawn ?? '')
  return owner && !owner.isDeleted ? owner : element
}

/** What can be copied from an element: a frame's name, a text's own words, a shape's label and subtext. Empty for none. */
export function textOf(elements: readonly ExcalidrawElement[], id: string): string {
  const element = elements.find((e) => e.id === id && !e.isDeleted)
  if (!element) return ''
  if (element.type === 'frame') return element.name ?? ''
  if (element.type === 'text') return element.originalText
  const label = elements.find((e): e is ExcalidrawTextElement => e.type === 'text' && !e.isDeleted && e.containerId === id)
  return [label?.originalText, subtextOf(elements, id)?.originalText].filter(Boolean).join('\n')
}

/** The id of the element with text that was clicked at a point of the scene. */
export function textAt(elements: readonly ExcalidrawElement[], at: Point): string | null {
  const byId = new Map(elements.map((e) => [e.id, e]))
  let hit: ExcalidrawElement | null = null
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i]!
    if (element.isDeleted || element.type === 'frame') continue
    if (element.type === 'text' || LINEAR.has(element.type)) {
      if (element.type === 'text' ? !inside(element, at) : !near(element, at)) continue
      hit ??= element
      break
    }
    if (!CLOSED.has(element.type) || !inside(element, at)) continue
    if (!hit || element.width * element.height < hit.width * hit.height) hit = element
    // Nothing under a filled shape can be seen, so nothing under it was clicked.
    if (element.backgroundColor !== 'transparent' || element.type === 'image') break
  }
  if (!hit) return null
  const { id } = ownerOf(hit, byId)
  return textOf(elements, id) ? id : null
}
