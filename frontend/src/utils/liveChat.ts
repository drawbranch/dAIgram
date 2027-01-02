import { useRef, useState } from 'react'

// What the people on this canvas say to each other. The server holds the last few in memory; the page keeps nothing.

export const MAX_CHAT_TEXT = 1000
// More than the server keeps for a joiner: what arrives while the page is open stays.
const KEPT = 100

export interface ChatMessage { id: string; name: string; text: string; at: string; mine?: boolean }
export interface ChatFrame { history?: ChatMessage[]; message?: ChatMessage; ref?: number; refused?: number; reason?: 'rate' | 'long' }

// Kept for the tab, so that neither a reload nor a switch of canvas shows what was read as unread again.
const readKey = (canvasId: string): string => `daigram-chat-read:${canvasId}`
const lastRead = (canvasId: string): string | null => {
  try { return window.sessionStorage.getItem(readKey(canvasId)) } catch { return null }
}
const markRead = (canvasId: string, id: string): void => {
  try { window.sessionStorage.setItem(readKey(canvasId), id) } catch { /* storage is off: it is only a count */ }
}

export function useLiveChat(canvasId: string, send: (message: object) => boolean) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  // Sent and not yet answered, to be put back in the box if refused.
  const sent = useRef(new Map<number, string>())
  const nextRef = useRef(1)

  return {
    messages,
    draft,
    problem,
    edit(text: string): void {
      setDraft(text)
      setProblem(null)
    },
    say(): void {
      const text = draft.trim()
      if (!text) return
      const ref = nextRef.current++
      if (!send({ type: 'chat', text, ref })) return
      sent.current.set(ref, text)
      setDraft('')
      setProblem(null)
    },
    // A socket can look open long after it is dead, and what was sent on it then never arrived.
    lost(): void {
      if (sent.current.size === 0) return
      const texts = [...sent.current.values()]
      sent.current.clear()
      setDraft((now) => [...texts, now].filter(Boolean).join('\n'))
      setProblem('May not have been sent: the connection was lost.')
    },
    receive(frame: ChatFrame): void {
      if (frame.history) {
        const history = frame.history
        setMessages((all) => {
          const mine = new Set(all.filter((m) => m.mine).map((m) => m.id))
          return history.map((m) => (mine.has(m.id) ? { ...m, mine: true } : m))
        })
      }
      if (frame.message) {
        const message = frame.message
        setMessages((all) => (all.some((m) => m.id === message.id) ? all : [...all, message].slice(-KEPT)))
        if (frame.ref !== undefined) sent.current.delete(frame.ref)
      }
      if (frame.refused !== undefined) {
        const text = sent.current.get(frame.refused)
        sent.current.delete(frame.refused)
        if (text) setDraft((now) => now || text)
        setProblem(frame.reason === 'long' ? 'Not sent: the message is too long.' : 'Not sent: too many messages. Wait a moment.')
      }
    },
    // With `reading` the messages are on screen, so nothing is unread.
    unread(you: string | undefined, reading: boolean): number {
      const last = messages[messages.length - 1]
      if (reading && last) markRead(canvasId, last.id)
      const read = lastRead(canvasId)
      const from = messages.findIndex((m) => m.id === read) + 1
      return messages.slice(from).filter((m) => !isOwn(m, you)).length
    },
  }
}

// A reload is a new tab to the server, which leaves the name a host gave to say what was yours.
export const isOwn = (message: ChatMessage, you?: string): boolean => message.mine === true || (you !== undefined && message.name === you)
