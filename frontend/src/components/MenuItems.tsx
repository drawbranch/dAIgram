import { Fragment } from 'react'
import type { MenuItem } from '../utils/fileActions'

export function MenuItems({ items, close }: { items: MenuItem[]; close: () => void }): JSX.Element {
  return (
    <>
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.heading && <div className="menu-heading" role="presentation">{item.heading}</div>}
          <button
            className={item.danger ? 'danger' : undefined}
            role={item.checked === undefined ? 'menuitem' : item.radio ? 'menuitemradio' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={() => { close(); item.run() }}
          >{item.checked ? '✓ ' : ''}{item.label}</button>
        </Fragment>
      ))}
    </>
  )
}
