import type { DefaultZoomMode } from '../types'

interface SettingsDialogProps {
  open: boolean
  defaultZoomMode: DefaultZoomMode
  onChangeDefaultZoomMode: (mode: DefaultZoomMode) => void
  onClose: () => void
}

const ZOOM_OPTIONS: { value: DefaultZoomMode; label: string }[] = [
  { value: 'fitWidth', label: 'Fit Width' },
  { value: 'fitPage', label: 'Fit Page' },
  { value: 'original', label: 'Original Size' },
]

// Each control here applies and persists immediately (no separate Save
// button) — same instant-apply pattern as the mark-display toggle.
export function SettingsDialog({ open, defaultZoomMode, onChangeDefaultZoomMode, onClose }: SettingsDialogProps) {
  if (!open) return null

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
        <div className="pdf-modal-actions">
          <button className="pdf-modal-btn pdf-modal-btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
