import { useEffect } from 'react'
import { X } from 'lucide-react'

interface ToastProps {
  message: string | null
  onDismiss: () => void
}

const AUTO_DISMISS_MS = 5000

// Popup for cases like print/save/search where "the document on screen is
// fine, only this action failed". These errors used to go through the
// Viewer's full-screen error too, wiping out the page you were looking at —
// now they show briefly as a popup instead.
export function Toast({ message, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!message) return
    const id = setTimeout(onDismiss, AUTO_DISMISS_MS)
    return () => clearTimeout(id)
  }, [message, onDismiss])

  if (!message) return null

  return (
    <div className="pdf-toast">
      <span className="pdf-toast-message">{message}</span>
      <button className="pdf-toast-close" onClick={onDismiss} title="Dismiss">
        <X size={14} />
      </button>
    </div>
  )
}
