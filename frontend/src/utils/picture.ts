import type { FileUpload, Picture } from './aiClient'

// The server's limits (src/ai/attachment.ts).
const MAX_PDF_BYTES = 5 * 1024 * 1024
const MAX_TEXT_CHARS = 100_000

const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_FILE_BYTES = 20 * 1024 * 1024
// Enough to read small labels; models scale larger pictures down themselves.
const MAX_EDGE = 2048
// The server's limit (src/ai/routes.ts).
const MAX_DATA_CHARS = 4_000_000

export type Attached = { picture: Picture } | { file: FileUpload }

const NOT_TAKEN = 'Attach a picture (PNG, JPEG, WebP or GIF), a PDF or a text file. Save Word, Excel and other documents as PDF first.'

const base64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => { const url = reader.result as string; resolve(url.slice(url.indexOf(',') + 1)) }
  reader.onerror = () => reject(new Error('That file could not be read.'))
  reader.readAsDataURL(file)
})

// What the file is goes by its content, since browsers give code files no type, or a wrong one (.ts is "video/mp2t").
export async function readAttachment(file: File): Promise<Attached> {
  if (TYPES.has(file.type)) return { picture: await readPicture(file) }
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') throw new Error(NOT_TAKEN)
  const pdf = await file.slice(0, 5).text() === '%PDF-'
  if (pdf) {
    if (file.size > MAX_PDF_BYTES) throw new Error('That PDF is over 5 MB.')
  } else {
    // UTF-8 takes at most four bytes a character.
    if (file.size > MAX_TEXT_CHARS * 4) throw new Error('That file is too long; attach at most 100,000 characters.')
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) } catch { throw new Error(NOT_TAKEN) }
    if (/[\x00-\x08\x0b\x0e-\x1a\x1c-\x1f]/.test(text)) throw new Error(NOT_TAKEN)
    if (!text.trim()) throw new Error('That file is empty.')
    if (text.length > MAX_TEXT_CHARS) throw new Error('That file is too long; attach at most 100,000 characters.')
  }
  return { file: { name: file.name || 'file', data: await base64(file) } }
}

async function readPicture(file: File): Promise<Picture> {
  if (file.size > MAX_FILE_BYTES) throw new Error('That picture is over 20 MB.')
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('That picture could not be read.') })
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  // Dark lines on a transparent background would vanish as JPEG.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  // PNG keeps the text of a screenshot sharp; a photo is often too big that way.
  for (const [mediaType, quality] of [['image/png', 1], ['image/jpeg', 0.9], ['image/jpeg', 0.7]] as const) {
    const url = canvas.toDataURL(mediaType, quality)
    const data = url.slice(url.indexOf(',') + 1)
    if (data.length <= MAX_DATA_CHARS) return { mediaType, data }
  }
  throw new Error('That picture is too detailed to send; crop or shrink it.')
}
