import { useEffect, useState } from 'react'
import { open as open_file_dialog } from '@tauri-apps/plugin-dialog'
import { KeyChip } from './KeyChip'
import { DEFAULT_COPY_KEY, DEFAULT_LINK_KEY } from '../keys'

export type MetaStore = 'embedded' | 'standard'

interface SettingsDialogProps {
  open: boolean
  metaStore: MetaStore
  onChangeMetaStore: (store: MetaStore) => void
  aiExecutor: string
  aiSource: string
  onSaveAi: (executor: string, source: string) => void
  linkKey: string
  copyKey: string
  onChangeKeys: (link_key: string, copy_key: string) => void
  onClose: () => void
}

// Most controls here apply and persist immediately (no separate Save
// button) — same instant-apply pattern as the mark-display toggle. The AI
// connector fields are the one exception: they're buffered in local state
// and only committed on Save, so picking a script via the file browser (or
// typing a path) doesn't spawn anything until the user means it to.
export function SettingsDialog({ open, metaStore, onChangeMetaStore, aiExecutor, aiSource, onSaveAi, linkKey, copyKey, onChangeKeys, onClose }: SettingsDialogProps) {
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

  // No extension filter — the connector doesn't have to be a .py file (a
  // company's own connector could be a compiled exe, a shell script, etc.).
  async function browse_source() {
    const picked = await open_file_dialog({ multiple: false })
    if (typeof picked === 'string') set_local_source(picked)
  }

  return (
    <div className="pdf-modal-overlay" onClick={onClose}>
      <div className="pdf-modal pdf-modal-settings" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-modal-title">Settings</div>

        <div className="pdf-settings-section-title">Save notes and marks in <span className="pdf-settings-hint">(applied when you press Save)</span></div>
        <div className="pdf-settings-ai-group">
          <label className="pdf-settings-radio">
            <input
              type="radio"
              name="meta-store"
              data-testid="radio-meta-embedded"
              checked={metaStore === 'embedded'}
              onChange={() => onChangeMetaStore('embedded')}
            />
            <span>
              <b>Embedded</b> (recommended)
              <span className="pdf-settings-radio-desc">One attachment inside the PDF; pages are not rewritten.</span>
            </span>
          </label>
          <label className="pdf-settings-radio">
            <input
              type="radio"
              name="meta-store"
              data-testid="radio-meta-standard"
              checked={metaStore === 'standard'}
              onChange={() => onChangeMetaStore('standard')}
            />
            <span>
              <b>Standard</b>
              <span className="pdf-settings-radio-desc">Real PDF annotations; other viewers can read them.</span>
            </span>
          </label>
          {metaStore === 'standard' && (
            <div className="pdf-settings-note">Bookmarks show a [!mark] prefix in other viewers. Save rewrites the whole file.</div>
          )}
        </div>

        <div className="pdf-settings-section-title">Keys <span className="pdf-settings-hint">(hold while clicking or dragging)</span></div>
        <div className="pdf-settings-ai-group">
          <KeyChip id="link" label="Open links" value={linkKey} fallback={DEFAULT_LINK_KEY} other_value={copyKey} other_name="Copy text" onChange={(code) => onChangeKeys(code, copyKey)} />
          <KeyChip id="copy" label="Copy text" value={copyKey} fallback={DEFAULT_COPY_KEY} other_value={linkKey} other_name="Open links" onChange={(code) => onChangeKeys(linkKey, code)} />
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
          <label className="pdf-settings-field-label">Source</label>
          <div className="pdf-settings-file-row">
            <input
              className="pdf-settings-text-input"
              value={local_source}
              onChange={(e) => set_local_source(e.target.value)}
            />
            <button className="pdf-modal-btn" onClick={() => void browse_source()}>Browse...</button>
          </div>
        </div>

        <div className="pdf-modal-actions">
          <button className="pdf-modal-btn" onClick={onClose}>Close</button>
          <button
            className="pdf-modal-btn pdf-modal-btn-primary"
            onClick={() => onSaveAi(local_executor, local_source)}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
