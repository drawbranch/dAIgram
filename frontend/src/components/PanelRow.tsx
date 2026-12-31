import type { ButtonHTMLAttributes } from 'react'

// Strokes on a 16x16 grid. A host names one of these in an action's `icon` (docs/canvas.md).
const ICONS = {
  check: 'M3 8.5l3.5 3.5L13 4.5',
  download: 'M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  'eye-off': 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM2.5 13.5l11-11',
  history: 'M3 8a5 5 0 1 0 1.6-3.7M3 2v2.6h2.6M8 5.5V8l2 1.5',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1',
  link: 'M6.5 9.5l3-3M7.5 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M8.5 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1',
  note: 'M3.5 2.5h9v11h-9zM6 6h4M6 8.5h4M6 11h2',
  plus: 'M8 3v10M3 8h10',
  play: 'M5 3.5l7 4.5-7 4.5z',
  refresh: 'M13 8a5 5 0 1 1-1.6-3.7M13 2v2.6h-2.6',
  resize: 'M9.5 2.5h4v4M13.5 2.5l-4 4M6.5 13.5h-4v-4M2.5 13.5l4-4',
  stop: 'M4.5 4.5h7v7h-7z',
  swap: 'M3 5.5h10M10.5 3L13 5.5 10.5 8M13 10.5H3M5.5 8L3 10.5 5.5 13',
  zoom: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3'
}

export type IconName = keyof typeof ICONS

export const isIconName = (value: unknown): value is IconName => typeof value === 'string' && Object.hasOwn(ICONS, value)

/** A quiet full-width button of a panel. Without an icon its label still lines up with the others. */
export function PanelRow({ icon, note, children, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; note?: string }): JSX.Element {
  return (
    <button type="button" className="panel-row" {...button}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{icon && <path d={ICONS[icon]} />}</svg>
      <span>{children}</span>
      {note && <small className="panel-note">{note}</small>}
    </button>
  )
}
