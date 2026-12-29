import { serializeAsJSON } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { storedScene } from './richText'

export interface MenuItem {
  label: string
  run: () => void
  disabled?: boolean
  /** A setting that is on or off: shown ticked when on. */
  checked?: boolean
  /** One of several, of which one is ticked. */
  radio?: boolean
  /** A caption above the item. */
  heading?: string
}

export const download = (blob: Blob, name: string): void => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Safari and older Firefox start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The whole scene, or one frame or some elements of it, with what belongs to them. */
export function sceneFile(api: ExcalidrawImperativeAPI, only?: readonly string[]): Blob {
  let elements = storedScene(api.getSceneElements())
  if (only) {
    const chosen = new Set(only)
    for (const e of elements) if (e.frameId && chosen.has(e.frameId)) chosen.add(e.id)
    for (const e of elements) if (e.type === 'text' && e.containerId && chosen.has(e.containerId)) chosen.add(e.id)
    // A frame left behind would leave its elements pointing at nothing.
    elements = elements.filter((e) => chosen.has(e.id)).map((e) => (e.frameId && !chosen.has(e.frameId) ? { ...e, frameId: null } : e))
  }
  return new Blob([serializeAsJSON(elements, api.getAppState(), api.getFiles(), 'local')], { type: 'application/json' })
}

// The canvas lives on the server, so a file is sent to the server's import and arrives back over the socket like any other change.
export async function openSceneFile(file: File, base: string): Promise<void> {
  const response = await fetch(`${base}/api/import?mode=replace`, {
    method: 'POST',
    headers: { 'Content-Type': file.type === 'image/png' ? 'image/png' : 'text/plain' },
    body: await file.arrayBuffer()
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(data?.error ?? 'Could not open the file')
  }
}

export const showHelp = (api: ExcalidrawImperativeAPI): void => {
  api.updateScene({ appState: { openDialog: { name: 'help' } } })
}

export const showSearch = (api: ExcalidrawImperativeAPI): void => {
  api.updateScene({ appState: { openSidebar: { name: 'default', tab: 'search' } } })
}
