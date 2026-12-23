export interface UnsavedPrompt {
  message: string
  saveLabel: string
  discardLabel: string
  onSave: () => void
  onDiscard: () => void
}

interface ConfirmUnsavedDialogProps {
  prompt: UnsavedPrompt | null
  onCancel: () => void
}

// Shared "you have unsaved changes" confirm dialog — used both when closing
// the window with a dirty tab open, and when Save As is clicked on one.
export function ConfirmUnsavedDialog({ prompt, onCancel }: ConfirmUnsavedDialogProps) {
  if (!prompt) return null

  return (
    <div className="pdf-modal-overlay" onClick={onCancel}>
      <div className="pdf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-modal-body">{prompt.message}</div>
        <div className="pdf-modal-actions">
          <button data-testid="confirm-cancel-btn" className="pdf-modal-btn" onClick={onCancel}>Cancel</button>
          <button data-testid="confirm-discard-btn" className="pdf-modal-btn" onClick={() => { prompt.onDiscard(); onCancel() }}>{prompt.discardLabel}</button>
          <button data-testid="confirm-save-btn" className="pdf-modal-btn pdf-modal-btn-primary" onClick={() => { prompt.onSave(); onCancel() }}>{prompt.saveLabel}</button>
        </div>
      </div>
    </div>
  )
}
