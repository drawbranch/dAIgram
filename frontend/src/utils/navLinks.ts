import { isIconName } from '../components/PanelRow'
import type { IconName } from '../components/PanelRow'
import { hostThemes } from './themes'
import type { UiTheme } from './themes'

export interface NavLink {
  label: string
  href: string
  // 'export' adds a tab to the export dialog that shows the page there (given ?canvas=<id>, ?frame=<name> and ?embed=1);
  // 'file' puts the link in the File menu; without a group it sits in the header.
  group?: 'file' | 'export'
}

/** What the host says about a frame or another element of a canvas, shown in the panel while it is selected. */
export interface HostSays {
  /** A few words, to draw the eye. */
  note?: string
  details: { label: string; value: string }[]
  actions: HostAction[]
}

export interface HostFrame extends HostSays {
  frame: string
}

export interface HostElement extends HostSays {
  element: string
}

/** `otherFrames` and `otherElements` are for what the host did not list, such as what was drawn since it was asked. */
export interface HostAnswers {
  frames: HostFrame[]
  otherFrames?: HostSays
  elements: HostElement[]
  otherElements?: HostSays
}

/** A button in the panel, opening the host's page (given ?canvas=<id>, ?frame=<id> or ?element=<id>, and ?embed=1) in a dialog. */
export interface HostAction {
  label: string
  href: string
  /** The first one so marked is the panel's one filled button. */
  primary?: boolean
  /** The heading the button is listed under; in a frame's panel, "Frame" joins the built-in buttons. */
  group?: string
  icon?: IconName
  /** A few muted words at the right end of the row, such as a time or a count. */
  note?: string
  /** The dialog's heading, where the label is not it. */
  title?: string
}

export interface Host {
  links: NavLink[]
  /** Shown in place of the app's own name, in the header and the tab. */
  name?: string
  /** A picture on the host for the tab's icon. */
  icon?: string
  /** A stylesheet on the host, loaded after the app's own so that it can restyle the page. */
  stylesheet?: string
  /** A page of the host that signs a person in again, once their session has ended. */
  signIn?: string
  /** Colour themes offered beside the app's own look. */
  themes?: UiTheme[]
}

const sitePath = (value: unknown): value is string => typeof value === 'string' && /^\/(?![/\\])/.test(value)

const MAX_DETAILS = 6
const MAX_ACTIONS = 12

const listOf = <T>(value: unknown, valid: (item: Partial<T>) => boolean): T[] =>
  Array.isArray(value) ? value.filter((item): item is T => !!item && valid(item as Partial<T>)) : []

// Asked again for each canvas: what there is to say about its frames and elements is the host's to decide.
// Null when the host could not be asked, which says nothing about what it offers.
export async function fetchHostAnswers(canvasId: string): Promise<HostAnswers | null> {
  try {
    // `actions` tells the host how many are shown, so that it can list more where there is room.
    const response = await fetch(`/api/nav?canvas=${encodeURIComponent(canvasId)}&actions=${MAX_ACTIONS}`, { signal: AbortSignal.timeout(5000) })
    const data = await response.json()
    if (!response.ok) return null
    const said = ({ note, details, actions }: Partial<HostSays>): HostSays => ({
      ...(typeof note === 'string' && note ? { note: note.slice(0, 40) } : {}),
      details: listOf<{ label: string; value: string }>(details, (d) => typeof d.label === 'string' && typeof d.value === 'string')
        .slice(0, MAX_DETAILS).map(({ label, value }) => ({ label: label.slice(0, 30), value: value.slice(0, 200) })),
      actions: listOf<HostAction>(actions, (a) => typeof a.label === 'string' && sitePath(a.href))
        .slice(0, MAX_ACTIONS).map(({ label, href, primary, group, icon, note, title }) => ({
          label: label.slice(0, 30), href,
          ...(primary === true ? { primary } : {}),
          ...(typeof group === 'string' && group.trim() ? { group: group.trim().slice(0, 20) } : {}),
          ...(isIconName(icon) ? { icon } : {}),
          ...(typeof note === 'string' && note.trim() ? { note: note.trim().slice(0, 20) } : {}),
          ...(typeof title === 'string' && title.trim() ? { title: title.trim().slice(0, 60) } : {})
        }))
    })
    const other = (value: unknown): HostSays | undefined => (value && typeof value === 'object' ? said(value) : undefined)
    return {
      frames: listOf<HostFrame>(data?.frames, (f) => typeof f.frame === 'string').map((f) => ({ frame: f.frame, ...said(f) })),
      elements: listOf<HostElement>(data?.elements, (e) => typeof e.element === 'string').map((e) => ({ element: e.element, ...said(e) })),
      otherFrames: other(data?.otherFrames),
      otherElements: other(data?.otherElements)
    }
  } catch {
    return null
  }
}

// A host in front of the canvas can answer /api/nav with links for the signed-in user, its name and its sign-in page;
// without one there are none.
export async function fetchHost(): Promise<Host> {
  try {
    const response = await fetch('/api/nav', { signal: AbortSignal.timeout(5000) })
    const data = await response.json()
    if (!response.ok || !Array.isArray(data?.links)) return { links: [] }
    const links: NavLink[] = data.links.filter((l: unknown): l is NavLink => {
      const link = l as Partial<NavLink> | null
      return typeof link?.label === 'string' && sitePath(link.href)
    }).map(({ label, href, group }: NavLink) => ({ label, href, ...(group === 'file' || group === 'export' ? { group } : {}) }))
    return {
      links,
      themes: hostThemes(data.themes),
      ...(typeof data.name === 'string' && data.name.trim() ? { name: data.name.trim().slice(0, 40) } : {}),
      ...(sitePath(data.signIn) ? { signIn: data.signIn } : {}),
      ...(sitePath(data.icon) ? { icon: data.icon } : {}),
      ...(sitePath(data.stylesheet) ? { stylesheet: data.stylesheet } : {})
    }
  } catch {
    return { links: [] }
  }
}
