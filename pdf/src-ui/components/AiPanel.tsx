import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { X, Loader2 } from 'lucide-react'
import { useTestAction } from '../test_action'

const DEFAULT_QUESTION = '이 내용을 요약해줘'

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
  const [answer, set_answer] = useState('')
  const [loading, set_loading] = useState(false)
  const [error, set_error] = useState<string | null>(null)

  useEffect(() => {
    const unsub_chunk = listen<{ delta: string }>('ai:chunk', (e) => set_answer((prev) => prev + e.payload.delta))
    const unsub_done = listen('ai:done', () => set_loading(false))
    const unsub_error = listen<{ message: string }>('ai:error', (e) => { set_error(e.payload.message); set_loading(false) })
    return () => {
      unsub_chunk.then((f) => f())
      unsub_done.then((f) => f())
      unsub_error.then((f) => f())
    }
  }, [])

  function ask() {
    if (!path || loading) return
    set_answer('')
    set_error(null)
    set_loading(true)
    void invoke('ask_ai', { path, question })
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

      {/* Chat-style layout: answer/error grows and scrolls above, the
          question box + Ask button stay pinned at the bottom below it —
          so once there's an answer, the question sits right under it. */}
      <div className="pdf-ai-messages">
        {error && <div className="pdf-ai-error">{error}</div>}
        {!error && answer && <div className="pdf-ai-answer">{answer}</div>}
        {!error && !answer && loading && <div className="pdf-ai-answer pdf-ai-answer-pending">답변 생성 중...</div>}
      </div>

      <div className="pdf-ai-input-row">
        <textarea
          className="pdf-ai-question"
          value={question}
          onChange={(e) => set_question(e.target.value)}
          placeholder={DEFAULT_QUESTION}
        />
        <button className="pdf-ai-ask-btn" onClick={ask} disabled={!path || loading}>
          {loading ? <Loader2 size={14} className="pdf-ai-spin" /> : 'Ask'}
        </button>
      </div>
    </div>
  )
}
