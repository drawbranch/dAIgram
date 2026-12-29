/**
 * The app's own yes-or-no pop-up, in the look of its other dialogs; with no `action` it only says something. Resolves true
 * when the action is chosen.
 */
export function askToConfirm(message: string, action: string | null): Promise<boolean> {
  // One at a time: the key that asked may be held down.
  if (document.querySelector('.dialog-ask')) return Promise.resolve(false)
  return new Promise((resolve) => {
    const backdrop = document.createElement('div')
    backdrop.className = 'dialog-backdrop'
    backdrop.innerHTML = '<div class="dialog dialog-ask" role="alertdialog" aria-modal="true"><div class="dialog-body"><p></p><div class="dialog-actions"></div></div></div>'
    const text = backdrop.querySelector('p')!
    text.textContent = message
    backdrop.firstElementChild!.setAttribute('aria-label', message)
    const before = document.activeElement
    const close = (answer: boolean): void => {
      window.removeEventListener('keydown', onKey, true)
      backdrop.remove()
      if (before instanceof HTMLElement) before.focus()
      resolve(answer)
    }
    const button = (label: string, look: string, answer: boolean): HTMLButtonElement => {
      const made = document.createElement('button')
      made.className = look
      made.textContent = label
      made.onclick = () => close(answer)
      backdrop.querySelector('.dialog-actions')!.append(made)
      return made
    }
    const chosen = action === null ? button('OK', 'btn-primary', false) : (button('Cancel', 'btn-secondary', false), button(action, 'btn-primary danger', true))
    // The editor's shortcuts must not act on the drawing while this is asked.
    const onKey = (event: KeyboardEvent): void => {
      event.stopImmediatePropagation()
      if (event.key === 'Escape') { event.preventDefault(); close(false) }
      // Tab stays among the pop-up's own buttons.
      if (event.key === 'Tab') {
        event.preventDefault()
        const all = [...backdrop.querySelectorAll('button')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + (event.shiftKey ? all.length - 1 : 1)) % all.length]!.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    ;(document.querySelector('.app') ?? document.body).append(backdrop)
    chosen.focus()
  })
}
