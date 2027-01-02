import { useEffect, useRef } from 'react'
import { MAX_CHAT_TEXT, isOwn } from '../utils/liveChat'
import type { useLiveChat } from '../utils/liveChat'

interface Props {
  chat: ReturnType<typeof useLiveChat>
  you?: string
  /** Whether the drawer is shown: a log cannot be scrolled while it is not. */
  open: boolean
  /** The names of the others on the canvas now. */
  here: string[]
  connected: boolean
}

export function PeopleChat({ chat, open, you, here, connected }: Props): JSX.Element {
  const log = useRef<HTMLDivElement>(null)
  const last = chat.messages[chat.messages.length - 1]?.id
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [last, open])
  return (
    <>
      <p className="ai-note chat-here">{here.length > 0 ? `Here now: ${here.join(', ')}` : 'Nobody else is here now.'}</p>
      <div className="ai-log" ref={log} role="log" aria-live="polite" aria-label="Messages">
        {chat.messages.length === 0 && <p className="ai-empty">Messages go to whoever is on this canvas. They are not saved with it.</p>}
        {chat.messages.map((message) => {
          const own = isOwn(message, you)
          return (
            <div key={message.id} className={`ai-item ${own ? 'ai-user' : 'ai-assistant'} chat-message`}>
              <span className="chat-author" title={new Date(message.at).toLocaleString()}>{own ? 'You' : message.name}</span>
              <span className="chat-text" dir="auto">{message.text}</span>
            </div>
          )
        })}
      </div>
      {chat.problem && <p className="ai-note" role="status">{chat.problem}</p>}
      <div className="ai-composer">
        <textarea
          aria-label="Message to the others"
          value={chat.draft}
          maxLength={MAX_CHAT_TEXT}
          placeholder="Say something to the others"
          onChange={(event) => chat.edit(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); chat.say() } }}
        />
        <div className="ai-send">
          <button className="btn-primary" onClick={() => chat.say()} disabled={!connected || !chat.draft.trim()}>Send</button>
        </div>
      </div>
    </>
  )
}
