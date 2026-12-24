import { useEffect, useRef, useState } from 'react'
import { Lock } from 'lucide-react'

export interface PasswordRequest {
  path: string
  wrong: boolean
  resolve: (password: string | null) => void
}

interface PasswordDialogProps {
  request: PasswordRequest | null
}

function get_file_name(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

export function PasswordDialog({ request }: PasswordDialogProps) {
  const [password, set_password] = useState('')
  const input_ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (request) {
      set_password('')
      input_ref.current?.focus()
    }
  }, [request])

  if (!request) return null

  function submit_password() {
    if (password.length === 0) return
    request?.resolve(password)
  }

  function cancel_password() {
    request?.resolve(null)
  }

  return (
    <div className="pdf-modal-overlay" data-testid="dialog-password" onClick={cancel_password}>
      <div className="pdf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Lock size={14} />
          Password required
        </div>
        <div className="pdf-modal-body" data-testid="text-password-file">{get_file_name(request.path)}</div>
        <input
          ref={input_ref}
          data-testid="input-password"
          className="pdf-settings-text-input pdf-password-input"
          type="password"
          value={password}
          autoFocus
          onChange={(e) => set_password(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit_password()
            if (e.key === 'Escape') cancel_password()
          }}
        />
        {request.wrong && (
          <div className="pdf-modal-body" data-testid="text-password-error" style={{ color: '#c62828' }}>
            Incorrect password. Try again.
          </div>
        )}
        <div className="pdf-modal-actions">
          <button data-testid="cancel-password" className="pdf-modal-btn" onClick={cancel_password}>Cancel</button>
          <button data-testid="submit-password" className="pdf-modal-btn pdf-modal-btn-primary" disabled={password.length === 0} onClick={submit_password}>Open</button>
        </div>
      </div>
    </div>
  )
}
