import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { X, Loader2 } from 'lucide-react'
import { useTestAction } from '../test_action'

const DEFAULT_QUESTION = '이 내용을 요약해줘'

interface AiTurn {
  id: number
  question: string
  answer: string
  error: string | null
  loading: boolean
}

interface AiPanelProps {
  path: string | null
  onClose: () => void
  width: number
  resizing: boolean
  onResizeStart: () => void
}

// Right-side panel mirroring the left Sidebar's own look (see .pdf-ai-panel
// in pdf.css, a border-left mirror of .pdf-sidepanel) — spawns whatever
// external AI connector is configured in Settings (ai.rs on the Rust side)
// and streams its answer back via the ai:chunk/ai:done/ai:error events. The
// connector's executor/script path (and its own API key, which this app
// never sees) live in Settings, not here — this panel is just the chat UI.
// Width/resizing live in App.tsx (same split as the left Sidebar's own
// resize handle) so a drag survives this component unmounting/remounting.
export function AiPanel({ path, onClose, width, resizing, onResizeStart }: AiPanelProps) {
  const [question, set_question] = useState(DEFAULT_QUESTION)
  // A growing list, not a single answer — asking again appends a new turn
  // instead of overwriting the previous one, so the whole conversation for
  // this document stays visible and scrolls, newest at the bottom next to
  // the input row. Only one request is ever in flight at a time (ask()
  // below refuses to start a second one), so ai:chunk/done/error always
  // apply to the last turn in the list.
  const [turns, set_turns] = useState<AiTurn[]>([])
  const [loading, set_loading] = useState(false)
  const messages_ref = useRef<HTMLDivElement>(null)

  // A different document is a different conversation — don't carry one
  // file's chat history into another when the active tab changes.
  useEffect(() => {
    set_turns([])
    set_loading(false)
  }, [path])

  useEffect(() => {
    const unsub_chunk = listen<{ delta: string }>('ai:chunk', (e) => set_turns((prev) => {
      if (prev.length === 0) return prev
      const last = prev[prev.length - 1]
      return [...prev.slice(0, -1), { ...last, answer: last.answer + e.payload.delta }]
    }))
    const unsub_done = listen('ai:done', () => {
      set_loading(false)
      set_turns((prev) => prev.length === 0 ? prev : [...prev.slice(0, -1), { ...prev[prev.length - 1], loading: false }])
    })
    const unsub_error = listen<{ message: string }>('ai:error', (e) => {
      set_loading(false)
      set_turns((prev) => prev.length === 0 ? prev : [...prev.slice(0, -1), { ...prev[prev.length - 1], error: e.payload.message, loading: false }])
    })
    return () => {
      unsub_chunk.then((f) => f())
      unsub_done.then((f) => f())
      unsub_error.then((f) => f())
    }
  }, [])

  // Keep the newest turn in view as it streams in.
  useEffect(() => {
    if (messages_ref.current) messages_ref.current.scrollTop = messages_ref.current.scrollHeight
  }, [turns])

  function ask() {
    if (!path || loading || !question.trim()) return
    const asked = question
    set_turns((prev) => [...prev, { id: Date.now(), question: asked, answer: '', error: null, loading: true }])
    set_question('')
    set_loading(true)
    void invoke('ask_ai', { path, question: asked })
  }

  useTestAction('AI_ASK_SUBMIT', ask)

  return (
    <div className="pdf-ai-panel" style={{ width }}>
      <div
        className={`pdf-ai-panel-resize ${resizing ? 'pdf-ai-panel-resize-active' : ''}`}
        onMouseDown={onResizeStart}
      />
      <div className="pdf-panel-header">
        <span>Ask AI</span>
        <div className="pdf-ai-header-actions">
          <button className="pdf-ai-icon-btn" onClick={onClose} title="Close">
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Chat-style layout: every past question/answer stays visible and
          scrolls here, newest at the bottom; the question box + Ask button
          stay pinned below, right under whatever was just asked. */}
      <div className="pdf-ai-messages" ref={messages_ref}>
        {turns.map((t) => (
          <div key={t.id} className="pdf-ai-turn">
            <div className="pdf-ai-turn-question">{t.question}</div>
            <div className="pdf-ai-turn-divider" />
            {t.error ? (
              <div className="pdf-ai-error">{t.error}</div>
            ) : (
              <div className={`pdf-ai-answer ${t.loading && !t.answer ? 'pdf-ai-answer-pending' : ''}`}>
                {t.answer || (t.loading ? '답변 생성 중...' : '')}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="pdf-ai-input-row">
        <textarea
          className="pdf-ai-question"
          value={question}
          onChange={(e) => set_question(e.target.value)}
          placeholder={DEFAULT_QUESTION}
        />
        <button className="pdf-ai-ask-btn" onClick={ask} disabled={!path || loading || !question.trim()}>
          {loading ? <Loader2 size={14} className="pdf-ai-spin" /> : 'Ask'}
        </button>
      </div>
    </div>
  )
}
