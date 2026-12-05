import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { X, Loader2, Archive } from 'lucide-react'
import { useTestAction } from '../test_action'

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
  // Lets the parent mark the tab's Save indicator dirty — Keep/Delete only
  // ever touch the in-memory document (same buffer-until-Save pattern as
  // every other annotation), so the usual modified-state plumbing still
  // needs telling.
  onChanged: () => void
}

// Right-side panel mirroring the left Sidebar's own look (see .pdf-ai-panel
// in pdf.css, a border-left mirror of .pdf-sidepanel) — spawns whatever
// external AI connector is configured in Settings (ai.rs on the Rust side)
// and streams its answer back via the ai:chunk/ai:done/ai:error events. The
// connector's executor/script path (and its own API key, which this app
// never sees) live in Settings, not here — this panel is just the chat UI.
// Width/resizing live in App.tsx (same split as the left Sidebar's own
// resize handle) so a drag survives this component unmounting/remounting.
export function AiPanel({ path, onClose, width, resizing, onResizeStart, onChanged }: AiPanelProps) {
  const [question, set_question] = useState('')
  // A growing list, not a single answer — asking again appends a new turn
  // instead of overwriting the previous one, so the whole conversation for
  // this document stays visible and scrolls, newest at the bottom next to
  // the input row. Each turn's id doubles as its request id (sent to
  // ask_ai and echoed back in every ai:chunk/ai:done/ai:error payload):
  // switching tabs resets this list without cancelling the still-running
  // backend task, so a stale request's trailing events are matched by id
  // and silently dropped if they don't land on any turn still in the list.
  const [turns, set_turns] = useState<AiTurn[]>([])
  const [loading, set_loading] = useState(false)
  const [keep_dialog_open, set_keep_dialog_open] = useState(false)
  const [keep_error, set_keep_error] = useState<string | null>(null)
  const messages_ref = useRef<HTMLDivElement>(null)
  // The id of the request `loading` is currently waiting on — used to make
  // sure a stale ai:done/ai:error from a request the user has navigated
  // away from can't clear `loading` for a different, still-running one.
  const active_request_id_ref = useRef<string | null>(null)

  // A different document is a different conversation — reload whatever was
  // Kept into *this* file (if anything) instead of carrying over the
  // previous tab's turns. get_chat_history reads a PDF attachment, so it's
  // only ever non-null if this document's own file was Kept into before.
  useEffect(() => {
    set_loading(false)
    set_keep_dialog_open(false)
    set_keep_error(null)
    active_request_id_ref.current = null
    if (!path) {
      set_turns([])
      return
    }
    let cancelled = false
    invoke<string | null>('get_chat_history', { path })
      .then((json) => {
        if (cancelled) return
        if (!json) {
          set_turns([])
          return
        }
        try {
          const restored = JSON.parse(json) as AiTurn[]
          set_turns(Array.isArray(restored) ? restored.map((t) => ({ ...t, loading: false })) : [])
        } catch {
          set_turns([])
        }
      })
      .catch(() => set_turns([]))
    return () => { cancelled = true }
  }, [path])

  useEffect(() => {
    // Applies an update only to the turn whose id matches this event's
    // requestId — a no-op (returns prev unchanged) if that turn isn't in
    // the list, which is exactly what happens for a stale event from a
    // request the user has since navigated away from.
    function apply_to_turn(prev: AiTurn[], requestId: string, patch: (t: AiTurn) => AiTurn) {
      const index = prev.findIndex((t) => String(t.id) === requestId)
      if (index === -1) return prev
      const next = [...prev]
      next[index] = patch(next[index])
      return next
    }

    const unsub_chunk = listen<{ delta: string; requestId: string }>('ai:chunk', (e) =>
      set_turns((prev) => apply_to_turn(prev, e.payload.requestId, (t) => ({ ...t, answer: t.answer + e.payload.delta })))
    )
    const unsub_done = listen<{ requestId: string }>('ai:done', (e) => {
      if (e.payload.requestId === active_request_id_ref.current) set_loading(false)
      set_turns((prev) => apply_to_turn(prev, e.payload.requestId, (t) => ({ ...t, loading: false })))
    })
    const unsub_error = listen<{ message: string; requestId: string }>('ai:error', (e) => {
      if (e.payload.requestId === active_request_id_ref.current) set_loading(false)
      set_turns((prev) => apply_to_turn(prev, e.payload.requestId, (t) => ({ ...t, error: e.payload.message, loading: false })))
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
    const id = Date.now()
    active_request_id_ref.current = String(id)
    set_turns((prev) => [...prev, { id, question: asked, answer: '', error: null, loading: true }])
    set_question('')
    set_loading(true)
    void invoke('ask_ai', { path, question: asked, requestId: String(id) })
  }

  useTestAction('AI_ASK_SUBMIT', ask)

  function keep() {
    if (!path) return
    void invoke('set_chat_history', { path, json: JSON.stringify(turns) })
      .then(() => { onChanged(); set_keep_dialog_open(false) })
      .catch((e) => set_keep_error(String(e)))
  }

  function delete_kept() {
    if (!path) return
    void invoke('delete_chat_history', { path })
      .then(() => { onChanged(); set_turns([]); set_keep_dialog_open(false) })
      .catch((e) => set_keep_error(String(e)))
  }

  useTestAction('AI_KEEP_DIALOG_OPEN', () => set_keep_dialog_open(true))
  useTestAction('AI_KEEP_CONFIRM', keep)
  useTestAction('AI_KEEP_DELETE', delete_kept)

  return (
    <div className="pdf-ai-panel" style={{ width }}>
      <div
        className={`pdf-ai-panel-resize ${resizing ? 'pdf-ai-panel-resize-active' : ''}`}
        onMouseDown={onResizeStart}
      />
      <div className="pdf-panel-header">
        <span>Ask AI</span>
        <div className="pdf-ai-header-actions">
          <button
            className="pdf-ai-icon-btn"
            onClick={() => { set_keep_error(null); set_keep_dialog_open(true) }}
            disabled={!path}
            title="Keep this conversation in the PDF"
          >
            <Archive size={14} />
          </button>
          <button className="pdf-ai-icon-btn" onClick={onClose} title="Close">
            <X size={14} />
          </button>
        </div>
      </div>

      {keep_dialog_open && (
        <div className="pdf-modal-overlay" onClick={() => set_keep_dialog_open(false)}>
          <div className="pdf-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pdf-modal-body">
              This keeps the current conversation inside the PDF file. Some PDF viewers can't display this kind of attachment, which may cause compatibility issues. Continue?
              {keep_error && <div className="pdf-ai-error">{keep_error}</div>}
            </div>
            <div className="pdf-modal-actions pdf-modal-actions-split">
              <button className="pdf-modal-btn" onClick={delete_kept}>Delete</button>
              <div className="pdf-modal-actions-group">
                <button className="pdf-modal-btn pdf-modal-btn-primary" onClick={keep}>Yes</button>
                <button className="pdf-modal-btn" onClick={() => set_keep_dialog_open(false)}>No</button>
              </div>
            </div>
          </div>
        </div>
      )}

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
                {t.answer || (t.loading ? 'Generating answer...' : '')}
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
        />
        <button className="pdf-ai-ask-btn" onClick={ask} disabled={!path || loading || !question.trim()}>
          {loading ? <Loader2 size={14} className="pdf-ai-spin" /> : 'Ask'}
        </button>
      </div>
    </div>
  )
}
