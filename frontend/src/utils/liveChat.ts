import { useRef, useState } from 'react'

// What the people on this canvas say to each other. The server holds the last few in memory; the page keeps nothing.

export const MAX_CHAT_TEXT = 1000
const KEPT = 100

export interface ChatMessage { id: string; name: string; text: string; at: string; mine?: boolean }
export interface ChatFrame { history?: ChatMessage[]; message?: ChatMessage; ref?: number; refused?: number; reason?: 'rate' | 'long' }

// Kept across a switch of canvas, which makes the app anew, so that coming back does not show the same messages as unread.
const lastRead = new Map<string, string>()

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
      if (reading && last) lastRead.set(canvasId, last.id)
      const from = messages.findIndex((m) => m.id === lastRead.get(canvasId)) + 1
      return messages.slice(from).filter((m) => !isOwn(m, you)).length
    },
  }
}

// A reload is a new tab to the server, which leaves the name a host gave to say what was yours.
export const isOwn = (message: ChatMessage, you?: string): boolean => message.mine === true || (you !== undefined && message.name === you)
