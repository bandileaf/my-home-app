import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Settings, X, Loader2 } from 'lucide-react'
import { useTestAction } from '../test_action'

const DEFAULT_QUESTION = '이 내용을 요약해줘'

interface AiPanelProps {
  path: string | null
  command: string
  apiKey: string
  onChangeCommand: (v: string) => void
  onChangeApiKey: (v: string) => void
  onClose: () => void
}

// Right-side panel mirroring the left Sidebar's own look (see .pdf-ai-panel
// in pdf.css, a border-left mirror of .pdf-sidepanel) — spawns whatever
// external AI connector is configured (ai.rs on the Rust side) and streams
// its answer back via the ai:chunk/ai:done/ai:error events.
export function AiPanel({ path, command, apiKey, onChangeCommand, onChangeApiKey, onClose }: AiPanelProps) {
  const [question, set_question] = useState(DEFAULT_QUESTION)
  const [answer, set_answer] = useState('')
  const [loading, set_loading] = useState(false)
  const [error, set_error] = useState<string | null>(null)
  const [settings_open, set_settings_open] = useState(false)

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

  useTestAction('AI_SETTINGS_TOGGLE', () => set_settings_open((v) => !v))
  useTestAction('AI_ASK_SUBMIT', ask)

  return (
    <div className="pdf-ai-panel">
      <div className="pdf-panel-header">
        <span>Ask AI</span>
        <div className="pdf-ai-header-actions">
          <button className="pdf-ai-icon-btn" onClick={() => set_settings_open((v) => !v)} title="AI connector settings">
            <Settings size={14} />
          </button>
          <button className="pdf-ai-icon-btn" onClick={onClose} title="Close">
            <X size={14} />
          </button>
        </div>
      </div>

      {settings_open && (
        <div className="pdf-ai-settings">
          <label className="pdf-ai-settings-label">AI 연결 명령어</label>
          <input
            className="pdf-ai-settings-input"
            value={command}
            onChange={(e) => onChangeCommand(e.target.value)}
            placeholder='python "C:\path\to\connector.py"'
          />
          <label className="pdf-ai-settings-label">Claude API Key</label>
          <input
            className="pdf-ai-settings-input"
            type="password"
            value={apiKey}
            onChange={(e) => onChangeApiKey(e.target.value)}
            placeholder="sk-ant-..."
          />
        </div>
      )}

      <div className="pdf-ai-body">
        <textarea
          className="pdf-ai-question"
          value={question}
          onChange={(e) => set_question(e.target.value)}
          placeholder={DEFAULT_QUESTION}
        />
        <button className="pdf-ai-ask-btn" onClick={ask} disabled={!path || loading}>
          {loading ? <Loader2 size={14} className="pdf-ai-spin" /> : 'Ask'}
        </button>

        {error && <div className="pdf-ai-error">{error}</div>}
        {!error && answer && <div className="pdf-ai-answer">{answer}</div>}
        {!error && !answer && loading && <div className="pdf-ai-answer pdf-ai-answer-pending">답변 생성 중...</div>}
      </div>
    </div>
  )
}
