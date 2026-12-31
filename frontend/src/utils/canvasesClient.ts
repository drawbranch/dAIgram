import { listFrames } from './frames'
import type { Frame } from './frames'
import { canvasBaseOf } from './canvasPath'

export interface CanvasInfo {
  id: string
  name: string
  folder?: string
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/canvases${path}`, {
    method,
    signal: AbortSignal.timeout(10000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.success) throw new Error(data?.error || `Request failed (${response.status})`)
  return data as T
}

/** `folders` is the order the folders were put in; one it does not name has not been moved. */
export const listWithFolders = (): Promise<{ canvases: CanvasInfo[]; folders?: string[] }> => call('')
export const listCanvases = async (): Promise<CanvasInfo[]> => (await listWithFolders()).canvases
export const saveOrder = async (order: { canvases?: string[]; folders?: string[] }): Promise<void> => { await call('', 'PUT', order) }
export const createCanvas = async (name: string): Promise<CanvasInfo> => (await call<{ canvas: CanvasInfo }>('', 'POST', { name })).canvas
export const renameCanvas = async (id: string, name: string): Promise<CanvasInfo> => (await call<{ canvas: CanvasInfo }>(`/${id}`, 'PUT', { name })).canvas
export const moveCanvas = async (id: string, folder: string): Promise<void> => { await call(`/${id}`, 'PUT', { folder }) }
export const duplicateCanvas = async (id: string): Promise<CanvasInfo> => (await call<{ canvas: CanvasInfo }>(`/${id}/duplicate`, 'POST', {})).canvas
export const deleteCanvas = async (id: string): Promise<void> => { await call(`/${id}`, 'DELETE') }

export async function listFramesOf(id: string): Promise<Frame[]> {
  const response = await fetch(`${canvasBaseOf(id)}/api/elements`, { signal: AbortSignal.timeout(10000) })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.elements)) throw new Error(`Request failed (${response.status})`)
  return listFrames(data.elements.filter((e: { isDeleted?: boolean }) => !e.isDeleted))
}
