import { useEffect, useState } from 'react'

// Colours for the app's own menus, panels, buttons and dialogs, never for the canvas or what is drawn on it.
// A palette key is one of COLOURS, or a --variable of a host's stylesheet (or a --ui-* one to set it apart).
export type Palette = Record<string, string>

export interface UiTheme {
  id: string
  name: string
  light: Palette
  dark: Palette
  /** False leaves the host's stylesheet out while this theme is chosen, so the app's own look shows. */
  stylesheet?: false
}

const COLOURS = ['surface', 'card', 'ink', 'muted', 'line', 'accent', 'accentInk', 'selected', 'button']

const DEFAULT = 'default'
const COOKIE = 'daigram-ui-theme'
const MAX_THEMES = 12

const colours = (value: unknown): Palette | null => {
  if (!value || typeof value !== 'object') return null
  // Hex only: CSS.supports also passes values that reach into the rest of the stylesheet.
  const kept = Object.entries(value).filter(([key, colour]) =>
    (COLOURS.includes(key) || /^--[a-z0-9-]+$/.test(key)) && typeof colour === 'string' && /^#([0-9a-f]{3,4}){1,2}$/i.test(colour))
  return kept.length ? Object.fromEntries(kept) as Palette : null
}

/** The themes a host sends with /api/nav. */
export function hostThemes(value: unknown): UiTheme[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_THEMES).flatMap((theme: Partial<UiTheme> | null) => {
    // A theme without the host's stylesheet is complete without colours: the app's own are there.
    const bare = theme?.stylesheet === false ? {} : null
    const light = colours(theme?.light) ?? bare
    const dark = colours(theme?.dark) ?? bare
    if (typeof theme?.id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(theme.id) || theme.id === DEFAULT) return []
    if (typeof theme.name !== 'string' || !theme.name.trim() || !light || !dark) return []
    return [{ id: theme.id, name: theme.name.trim().slice(0, 30), light, dark, ...(bare ? { stylesheet: false as const } : {}) }]
  })
}

// The app's own variables, then the editor's, for what it draws of its interface. Its --color-selection is left alone:
// that one outlines what is picked on the canvas.
function declarations(chosen: Palette): string {
  const { surface, card, ink, muted, line, accent, accentInk, selected, button } = chosen
  const deeper = accent && ink ? `color-mix(in srgb, ${accent} 82%, ${ink})` : undefined
  const pressed = button && ink ? `color-mix(in srgb, ${button} 86%, ${ink})` : undefined
  const variables: Array<[string, string | undefined]> = [
    // A host's stylesheet may lay a picture over the themed surfaces with --ui-texture.
    ['--ui-surface', surface && `${surface} var(--ui-texture, )`],
    ['--ui-surface-colour', surface], ['--ui-card', card], ['--ui-ink', ink], ['--ui-muted', muted], ['--ui-line', line],
    ['--ui-accent', accent], ['--ui-accent-ink', accentInk ?? (accent && '#fff')], ['--ui-active', accent], ['--ui-selected', selected],
    ['--ui-button', button ?? card], ['--ui-button-ink', ink ?? (button && '#fff')], ['--ui-link', accent],
    ['--island-bg-color', card], ['--popup-bg-color', card], ['--sidebar-bg-color', card], ['--popup-secondary-bg-color', surface],
    ['--color-surface-lowest', card], ['--color-surface-low', surface], ['--color-surface-mid', surface], ['--color-surface-high', button],
    ['--color-surface-primary-container', selected], ['--color-on-primary-container', ink],
    ['--color-on-surface', ink], ['--text-primary-color', ink], ['--icon-fill-color', ink], ['--popup-text-color', ink], ['--input-label-color', ink],
    ['--keybinding-color', muted],
    ['--color-primary', accent], ['--color-primary-darker', deeper], ['--color-primary-darkest', deeper], ['--color-primary-hover', deeper],
    ['--color-brand-hover', deeper], ['--color-brand-active', deeper], ['--color-primary-light', selected], ['--color-primary-light-darker', selected],
    ['--color-icon-white', accentInk], ['--color-logo-icon', accent], ['--link-color', accent],
    ['--button-gray-1', button], ['--button-gray-2', pressed], ['--button-hover-bg', button], ['--button-active-bg', selected],
    ['--input-bg-color', card], ['--input-hover-bg-color', button], ['--input-border-color', line],
    ['--default-border-color', line], ['--dialog-border-color', line], ['--sidebar-border-color', line]
  ]
  const own = Object.entries(chosen).filter(([key]) => key.startsWith('--'))
  return [...variables, ...own].filter(([, value]) => value).map(([key, value]) => `${key}:${value}`).join(';')
}

// Kept in a cookie, which a host page on the same origin gets with its request and can follow without a script.
const readChoice = (): string => new RegExp(`(?:^|; )${COOKIE}=([a-z0-9-]+)`).exec(document.cookie)?.[1] ?? DEFAULT
const writeChoice = (id: string, mode: string): void => {
  document.cookie = `${COOKIE}=${id === DEFAULT ? '' : `${id}.${mode}`}; Path=/; SameSite=Lax; Max-Age=${id === DEFAULT ? 0 : 31536000}`
}

export type ThemeChoice = [string, (id: string) => void]

/** The theme this browser chose. Held above the canvas, for the host's stylesheet goes by it too. */
export const useThemeChoice = (): ThemeChoice => useState(readChoice)

/** The chosen theme, out of those the host offers, applied to the page. */
export function useUiTheme(offered: UiTheme[] | undefined, mode: 'light' | 'dark', [chosen, setChosen]: ThemeChoice): { themes: Array<{ id: string; name: string }>; chosen: string; choose: (id: string) => void } {
  const theme = offered?.find((t) => t.id === chosen)
  const css = theme ? declarations(theme[mode]) : ''

  // Only the mode is rewritten, on the choice as it stands now: another tab may have changed it.
  // A choice that is not in the list is left as it is: the host may not have been heard from yet.
  useEffect(() => { writeChoice(readChoice(), mode) }, [mode])
  useEffect(() => {
    if (!css) return
    const style = document.createElement('style')
    // Specific enough to win over a host's stylesheet, wherever that sits, and to reach dialogs the editor puts on the body.
    style.textContent = `html[data-ui-theme] .app[data-theme],html[data-ui-theme] .excalidraw.excalidraw{${css}}`
    document.head.append(style)
    document.documentElement.dataset.uiTheme = chosen
    return () => {
      style.remove()
      delete document.documentElement.dataset.uiTheme
    }
  }, [css])

  return {
    themes: offered?.length ? [{ id: DEFAULT, name: 'Default' }, ...offered.map(({ id, name }) => ({ id, name }))] : [],
    chosen: theme ? chosen : DEFAULT,
    choose: (id: string) => {
      writeChoice(id, mode)
      setChosen(id)
    }
  }
}
