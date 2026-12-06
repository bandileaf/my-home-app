import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { X, Loader2 } from 'lucide-react'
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
  // Fires with the raw outline text right after a successful Outline Save,
  // so the parent can turn it into the Sidebar's outline tree immediately
  // instead of waiting for the document to be reopened.
  onOutlineSaved: (raw: string) => void
  // Fires after the Keep dialog's Delete wipes the custom outline too, so
  // the parent can clear whatever it's showing in the Sidebar's Outline panel.
  onOutlineDeleted: () => void
}

// Right-side panel mirroring the left Sidebar's own look (see .pdf-ai-panel
// in pdf.css, a border-left mirror of .pdf-sidepanel) — spawns whatever
// external AI connector is configured in Settings (ai.rs on the Rust side)
// and streams its answer back via the ai:chunk/ai:done/ai:error events. The
// connector's executor/script path (and its own API key, which this app
// never sees) live in Settings, not here — this panel is just the chat UI.
// Width/resizing live in App.tsx (same split as the left Sidebar's own
// resize handle) so a drag survives this component unmounting/remounting.
export function AiPanel({ path, onClose, width, resizing, onResizeStart, onChanged, onOutlineSaved, onOutlineDeleted }: AiPanelProps) {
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
  const [outline_dialog_open, set_outline_dialog_open] = useState(false)
  const [outline_text, set_outline_text] = useState('')
  const [outline_generating, set_outline_generating] = useState(false)
  const [outline_error, set_outline_error] = useState<string | null>(null)
  // Whether this document already has a custom outline saved — drives the
  // OUTLINE button's "by AI" label/color. Distinct from outline_generating:
  // this is about what's on disk/in-memory for the document, not about a
  // request currently in flight.
  const [outline_saved, set_outline_saved] = useState(false)
  const messages_ref = useRef<HTMLDivElement>(null)
  // The id of the request `loading` is currently waiting on — used to make
  // sure a stale ai:done/ai:error from a request the user has navigated
  // away from can't clear `loading` for a different, still-running one.
  const active_request_id_ref = useRef<string | null>(null)
  // Same idea as active_request_id_ref, but for generate_outline — a
  // separate ref since an outline generation and a chat question can be in
  // flight at the same time.
  const active_outline_request_id_ref = useRef<string | null>(null)
  // This panel instance isn't remounted when the active tab changes (only
  // its `path` prop changes), so a still-in-flight set_custom_outline call
  // started for one document must not apply its outline_saved/dialog state
  // to whatever document is active by the time it resolves. Mirrors the
  // request-id-ref pattern above, just keyed by path instead.
  const path_ref = useRef(path)
  useEffect(() => { path_ref.current = path }, [path])

  // A different document is a different conversation — reload whatever was
  // Kept into *this* file (if anything) instead of carrying over the
  // previous tab's turns. get_chat_history reads a PDF attachment, so it's
  // only ever non-null if this document's own file was Kept into before.
  // Same idea for get_custom_outline, just driving outline_saved/outline_text
  // instead of the chat turns list.
  useEffect(() => {
    set_loading(false)
    set_keep_dialog_open(false)
    set_keep_error(null)
    set_outline_dialog_open(false)
    set_outline_error(null)
    set_outline_generating(false)
    active_request_id_ref.current = null
    active_outline_request_id_ref.current = null
    if (!path) {
      set_turns([])
      set_outline_saved(false)
      set_outline_text('')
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
    invoke<string | null>('get_custom_outline', { path })
      .then((raw) => {
        if (cancelled) return
        set_outline_saved(!!raw)
        set_outline_text(raw ?? '')
      })
      .catch(() => { set_outline_saved(false); set_outline_text('') })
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

  // Streams generate_outline's raw-text response straight into the editable
  // textarea as it arrives — unlike chat turns there's only ever one
  // outline in flight at a time, so a ref (not a list keyed by id) is
  // enough to tell a stale request's trailing events apart from the
  // current one.
  useEffect(() => {
    const unsub_chunk = listen<{ delta: string; requestId: string }>('outline:chunk', (e) => {
      if (e.payload.requestId !== active_outline_request_id_ref.current) return
      set_outline_text((prev) => prev + e.payload.delta)
    })
    const unsub_done = listen<{ requestId: string }>('outline:done', (e) => {
      if (e.payload.requestId !== active_outline_request_id_ref.current) return
      set_outline_generating(false)
    })
    const unsub_error = listen<{ message: string; requestId: string }>('outline:error', (e) => {
      if (e.payload.requestId !== active_outline_request_id_ref.current) return
      set_outline_generating(false)
      set_outline_error(e.payload.message)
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

  // Wipes everything this app may have written into the PDF — chat history
  // and the custom outline alike — not just the conversation. This is the
  // "something looks broken, undo whatever we added" recovery option, so
  // it clears both rather than only the one the dialog happens to also be
  // offering to save.
  function delete_kept() {
    if (!path) return
    const deleted_for_path = path
    void Promise.allSettled([
      invoke('delete_chat_history', { path }),
      invoke('delete_custom_outline', { path }),
    ]).then(([chat_result, outline_result]) => {
      const failure = [chat_result, outline_result].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined
      // Still reflect whichever of the two actually succeeded — the two
      // backend mutations aren't transactional, so a partial failure
      // shouldn't be reported as if nothing happened.
      if (chat_result.status === 'fulfilled') onChanged()
      if (outline_result.status === 'fulfilled') onOutlineDeleted()
      // This panel instance isn't remounted per tab (see save_outline's own
      // path_ref guard above) — these all affect this instance's shared,
      // "whatever document is currently active" state, so none of them may
      // apply if the user has since switched away from the document this
      // delete was actually for.
      if (path_ref.current === deleted_for_path) {
        if (chat_result.status === 'fulfilled') set_turns([])
        if (outline_result.status === 'fulfilled') { set_outline_saved(false); set_outline_text('') }
        if (!failure) set_keep_dialog_open(false)
        if (failure) set_keep_error(String(failure.reason))
      }
    })
  }

  useTestAction('AI_KEEP_DIALOG_OPEN', () => set_keep_dialog_open(true))
  useTestAction('AI_KEEP_CONFIRM', keep)
  useTestAction('AI_KEEP_DELETE', delete_kept)

  // Opens the editable Outline dialog. If this document has no saved
  // custom outline yet, kicks off generate_outline right away so the
  // dialog opens straight into "generating" instead of needing a second
  // click — if one was already saved, the dialog just shows/edits that
  // (no need to spend an AI request regenerating it every time it's opened).
  function open_outline() {
    set_outline_error(null)
    set_outline_dialog_open(true)
    if (!outline_saved && !outline_generating && path) {
      const id = Date.now()
      active_outline_request_id_ref.current = String(id)
      set_outline_text('')
      set_outline_generating(true)
      void invoke('generate_outline', { path, requestId: String(id) })
    }
  }

  function save_outline() {
    if (!path) return
    const saved_for_path = path
    void invoke('set_custom_outline', { path, raw: outline_text })
      .then(() => {
        onChanged()
        onOutlineSaved(outline_text)
        // path may have changed while this was in flight (this panel
        // instance isn't remounted per tab) — only reflect the save in
        // this panel's own state if it's still showing the document the
        // save was actually for.
        if (path_ref.current === saved_for_path) {
          set_outline_saved(true)
          set_outline_dialog_open(false)
        }
      })
      .catch((e) => { if (path_ref.current === saved_for_path) set_outline_error(String(e)) })
  }

  useTestAction('AI_OUTLINE_OPEN', open_outline)
  useTestAction('AI_OUTLINE_SAVE', save_outline)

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

      {keep_dialog_open && (
        <div className="pdf-modal-overlay" onClick={() => set_keep_dialog_open(false)}>
          <div className="pdf-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pdf-modal-body">
              Yes keeps the current conversation inside the PDF file. Some PDF viewers can't display this kind of attachment, which may cause compatibility issues. Delete removes both the kept conversation and the AI-generated outline — use it to undo whatever this app has written into the file if something looks wrong.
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

      {outline_dialog_open && (
        <div className="pdf-modal-overlay" onClick={() => set_outline_dialog_open(false)}>
          <div className="pdf-modal pdf-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="pdf-modal-title">Outline (raw)</div>
            <div className="pdf-modal-body">
              One heading per line: level, page, title — separated by tabs. Edit freely, then Save.
            </div>
            <textarea
              className="pdf-ai-outline-textarea"
              value={outline_text}
              onChange={(e) => set_outline_text(e.target.value)}
              placeholder={outline_generating ? 'Generating outline...' : ''}
              disabled={outline_generating}
            />
            {outline_error && <div className="pdf-ai-error">{outline_error}</div>}
            <div className="pdf-modal-actions">
              <button className="pdf-modal-btn" onClick={() => set_outline_dialog_open(false)}>Cancel</button>
              <button
                className="pdf-modal-btn pdf-modal-btn-primary"
                onClick={save_outline}
                disabled={outline_generating || !outline_text.trim()}
              >
                Save
              </button>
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
        <div className="pdf-ai-input-actions">
          <button className="pdf-ai-outline-btn" onClick={open_outline} disabled={!path}>
            OUTLINE
          </button>
          <div className="pdf-modal-actions-group">
            <button className="pdf-ai-keep-btn" onClick={() => { set_keep_error(null); set_keep_dialog_open(true) }} disabled={!path}>
              MAINTAIN
            </button>
            <button className="pdf-ai-ask-btn" onClick={ask} disabled={!path || loading || !question.trim()}>
              {loading ? <Loader2 size={14} className="pdf-ai-spin" /> : 'Ask'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
