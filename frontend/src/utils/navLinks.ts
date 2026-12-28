export interface NavLink {
  label: string
  href: string
  // 'export' adds a tab to the export dialog that shows the page there (given ?canvas=<id>, ?frame=<name> and ?embed=1);
  // 'file' puts the link in the File menu; without a group it sits in the header.
  group?: 'file' | 'export'
}

/** What the host says about a frame of a canvas, shown in the frame's panel. */
export interface HostSays {
  /** A few words, to draw the eye to the frame. */
  note?: string
  details: { label: string; value: string }[]
  actions: HostAction[]
}

export interface HostFrame extends HostSays {
  frame: string
}

/** `other` is for a frame the host did not list, such as one drawn since it was asked. */
export interface HostFrames {
  frames: HostFrame[]
  other?: HostSays
}

/** A button in the frame's panel, opening the host's page (given ?canvas=<id>, ?frame=<id> and ?embed=1) in a dialog. */
export interface HostAction {
  label: string
  href: string
  primary?: boolean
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
}

const sitePath = (value: unknown): value is string => typeof value === 'string' && /^\/(?![/\\])/.test(value)

const MAX_DETAILS = 6
const MAX_ACTIONS = 4

const listOf = <T>(value: unknown, valid: (item: Partial<T>) => boolean): T[] =>
  Array.isArray(value) ? value.filter((item): item is T => !!item && valid(item as Partial<T>)) : []

// Asked again for each canvas: what there is to say about its frames is the host's to decide.
// Null when the host could not be asked, which says nothing about what it offers.
export async function fetchHostFrames(canvasId: string): Promise<HostFrames | null> {
  try {
    const response = await fetch(`/api/nav?canvas=${encodeURIComponent(canvasId)}`, { signal: AbortSignal.timeout(5000) })
    const data = await response.json()
    if (!response.ok) return null
    const said = ({ note, details, actions }: Partial<HostFrame>): HostSays => ({
      ...(typeof note === 'string' && note ? { note: note.slice(0, 40) } : {}),
      details: listOf<{ label: string; value: string }>(details, (d) => typeof d.label === 'string' && typeof d.value === 'string')
        .slice(0, MAX_DETAILS).map(({ label, value }) => ({ label: label.slice(0, 30), value: value.slice(0, 200) })),
      actions: listOf<HostAction>(actions, (a) => typeof a.label === 'string' && sitePath(a.href))
        .slice(0, MAX_ACTIONS).map(({ label, href, primary }) => ({ label: label.slice(0, 30), href, ...(primary === true ? { primary } : {}) }))
    })
    return {
      frames: listOf<HostFrame>(data?.frames, (f) => typeof f.frame === 'string').map((f) => ({ frame: f.frame, ...said(f) })),
      ...(data?.otherFrames && typeof data.otherFrames === 'object' ? { other: said(data.otherFrames) } : {})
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
      ...(typeof data.name === 'string' && data.name.trim() ? { name: data.name.trim().slice(0, 40) } : {}),
      ...(sitePath(data.signIn) ? { signIn: data.signIn } : {}),
      ...(sitePath(data.icon) ? { icon: data.icon } : {}),
      ...(sitePath(data.stylesheet) ? { stylesheet: data.stylesheet } : {})
    }
  } catch {
    return { links: [] }
  }
}
