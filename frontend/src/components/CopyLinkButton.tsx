import { useEffect, useState } from 'react'
import { PanelRow } from './PanelRow'

/** Copies the link that jumps to an element of the open canvas. */
export function CopyLinkButton({ id }: { id: string }): JSX.Element {
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = (): void => {
    void navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}?element=${id}`)
    setCopied(id)
  }
  return <PanelRow icon={copied === id ? 'check' : 'link'} onClick={copy} title="Copy a link that jumps to this element">{copied === id ? 'Copied' : 'Copy link to this'}</PanelRow>
}
