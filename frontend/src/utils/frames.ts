import { nextFrameRect as gridRect } from '../../../src/core/frame-layout'
// Every top-level frame is listed in the side panel: nothing is stored beyond the frame element itself.
export interface Frame {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
}

interface Placed {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  name?: string | null
  customData?: Record<string, any> | null
  isDeleted?: boolean
}

const HASH_KEY = '#frame='

// An ambiguous name opens nothing rather than guessing.
export function frameFromHash(frames: readonly Frame[], hash: string): Frame | null {
  if (!hash.startsWith(HASH_KEY)) return null
  let ref: string
  try { ref = decodeURIComponent(hash.slice(HASH_KEY.length)) } catch { return null }
  const byId = frames.find((f) => f.id === ref)
  if (byId) return byId
  const named = frames.filter((f) => f.name.toLowerCase() === ref.toLowerCase())
  return named.length === 1 ? named[0]! : null
}

export function hashForFrame(frames: readonly Pick<Frame, 'id' | 'name'>[], frame: Pick<Frame, 'id' | 'name'>): string {
  const unique = frames.filter((f) => f.name.toLowerCase() === frame.name.toLowerCase()).length === 1
  return HASH_KEY + encodeURIComponent(unique ? frame.name : frame.id)
}

// Only the frame link is ours to write: other hashes belong to Excalidraw (shared scenes, rooms).
export const ownsHash = (hash: string): boolean => hash === '' || hash.startsWith(HASH_KEY)

// The first "Frame N" no other frame uses; names are how the CLI addresses frames, so they stay unique.
export function uniqueFrameName(frames: readonly Frame[], wanted?: string, exceptId?: string): string {
  const taken = new Set(frames.filter((f) => f.id !== exceptId).map((f) => f.name.toLowerCase()))
  const fresh = (name: string): boolean => !taken.has(name.toLowerCase())
  if (wanted && fresh(wanted)) return wanted
  const base = wanted || 'Frame'
  for (let n = wanted ? 2 : 1; ; n++) if (fresh(`${base} ${n}`)) return `${base} ${n}`
}

// The same limit the server holds names to (MAX_FRAME_NAME in src/core/frames.ts): a long name is cut off in the side panel.
export const MAX_FRAME_NAME = 24

const orderOf = (e: Placed): number =>
  typeof e.customData?.frameOrder === 'number' && Number.isFinite(e.customData.frameOrder) ? e.customData.frameOrder : Infinity

// Tab order is stored on the frame (customData.frameOrder) and has nothing to do with where frames sit. Frames
// without one come after the numbered ones, in the order they were created.
export function listFrames(elements: readonly Placed[]): Frame[] {
  const frames = elements
    .map((e, index) => ({ e, index }))
    .filter(({ e }) => !e.isDeleted && e.type === 'frame')
    .sort((a, b) => {
      const [oa, ob] = [orderOf(a.e), orderOf(b.e)]
      return oa !== ob ? (oa < ob ? -1 : 1) : a.index - b.index
    })
    .map(({ e }) => e)
  return frames.map((f, index) => ({
    id: f.id,
    name: f.name?.trim() || `Frame ${index + 1}`,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height
  }))
}

interface Viewport {
  x: number
  y: number
  width: number
  height: number
}

// The frame covering most of the view; none while zoomed out far enough that no frame dominates, or to see them all.
export function activeFrameId(frames: readonly Frame[], view: Viewport): string | null {
  const whole = (p: Frame): boolean => p.x >= view.x && p.y >= view.y && p.x + p.width <= view.x + view.width && p.y + p.height <= view.y + view.height
  if (frames.length > 1 && frames.every(whole)) return null
  let best: { id: string; share: number } | null = null
  for (const p of frames) {
    const w = Math.min(p.x + p.width, view.x + view.width) - Math.max(p.x, view.x)
    const h = Math.min(p.y + p.height, view.y + view.height) - Math.max(p.y, view.y)
    if (w <= 0 || h <= 0) continue
    const share = (w * h) / (view.width * view.height)
    if (share >= 0.15 && (!best || share > best.share)) best = { id: p.id, share }
  }
  return best?.id ?? null
}

export function nextFrameRect(frames: readonly Frame[], elements: readonly Placed[]): Viewport {
  return gridRect(frames, elements.filter((e) => !e.isDeleted))
}
