import { useEffect, useState } from 'react'
import { open as open_file_dialog } from '@tauri-apps/plugin-dialog'
import type { DefaultZoomMode } from '../types'

interface SettingsDialogProps {
  open: boolean
  defaultZoomMode: DefaultZoomMode
  onChangeDefaultZoomMode: (mode: DefaultZoomMode) => void
  aiExecutor: string
  aiSource: string
  onSaveAi: (executor: string, source: string) => void
  onClose: () => void
}

const ZOOM_OPTIONS: { value: DefaultZoomMode; label: string }[] = [
  { value: 'fitWidth', label: 'Fit Width' },
  { value: 'fitPage', label: 'Fit Page' },
  { value: 'original', label: 'Original Size' },
]

// Most controls here apply and persist immediately (no separate Save
// button) — same instant-apply pattern as the mark-display toggle. The AI
// connector fields are the one exception: they're buffered in local state
// and only committed on Save, so picking a script via the file browser (or
// typing a path) doesn't spawn anything until the user means it to.
export function SettingsDialog({ open, defaultZoomMode, onChangeDefaultZoomMode, aiExecutor, aiSource, onSaveAi, onClose }: SettingsDialogProps) {
  const [local_executor, set_local_executor] = useState(aiExecutor)
  const [local_source, set_local_source] = useState(aiSource)

  // Resync the buffered fields to the last-saved values every time the
  // dialog opens, so closing without Save discards any unsaved edits.
  useEffect(() => {
    if (open) {
      set_local_executor(aiExecutor)
      set_local_source(aiSource)
    }
  }, [open, aiExecutor, aiSource])

  if (!open) return null

  async function browse_source() {
    const picked = await open_file_dialog({ multiple: false, filters: [{ name: 'Python', extensions: ['py'] }] })
    if (typeof picked === 'string') set_local_source(picked)
  }

  return (
    <div className="pdf-modal-overlay" onClick={onClose}>
      <div className="pdf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-modal-title">Settings</div>
        <div className="pdf-settings-section-title">Default zoom when opening a document</div>
        <div className="pdf-settings-radio-group">
          {ZOOM_OPTIONS.map((opt) => (
            <label key={opt.value} className="pdf-settings-radio">
              <input
                type="radio"
                name="default-zoom-mode"
                checked={defaultZoomMode === opt.value}
                onChange={() => onChangeDefaultZoomMode(opt.value)}
              />
              {opt.label}
            </label>
          ))}
        </div>

        <div className="pdf-settings-section-title">AI connector (Ask AI panel)</div>
        <div className="pdf-settings-ai-group">
          <label className="pdf-settings-field-label">Executor</label>
          <input
            className="pdf-settings-text-input"
            value={local_executor}
            onChange={(e) => set_local_executor(e.target.value)}
            placeholder="python"
          />
          <label className="pdf-settings-field-label">Source (.py)</label>
          <div className="pdf-settings-file-row">
            <input
              className="pdf-settings-text-input"
              value={local_source}
              onChange={(e) => set_local_source(e.target.value)}
            />
            <button className="pdf-modal-btn" onClick={() => void browse_source()}>Browse...</button>
          </div>
          <button
            className="pdf-modal-btn pdf-modal-btn-primary pdf-settings-ai-save"
            onClick={() => onSaveAi(local_executor, local_source)}
          >
            Save
          </button>
        </div>

        <div className="pdf-modal-actions">
          <button className="pdf-modal-btn pdf-modal-btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
