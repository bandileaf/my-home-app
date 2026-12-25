import { useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { check_key, format_key } from '../keys'

interface KeyChipProps {
  id: string
  label: string
  value: string
  fallback: string
  other_value: string
  other_name: string
  onChange: (code: string) => void
}

export function KeyChip({ id, label, value, fallback, other_value, other_name, onChange }: KeyChipProps) {
  const [capturing, set_capturing] = useState(false)
  const [message, set_message] = useState('')

  useEffect(() => {
    if (!capturing) return
    function on_key(e: KeyboardEvent) {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const problem = check_key(e.code, other_value, other_name)
      if (problem) { set_message(problem); return }
      set_message('')
      set_capturing(false)
      onChange(e.code)
    }
    window.addEventListener('keydown', on_key, true)
    return () => window.removeEventListener('keydown', on_key, true)
  })

  function reset_key() {
    const problem = check_key(fallback, other_value, other_name)
    if (problem) { set_message(problem); return }
    set_message('')
    onChange(fallback)
  }

  return (
    <div className="pdf-key-row">
      <span className="pdf-key-label">{label}</span>
      <button
        className={`pdf-key-chip ${capturing ? 'on' : ''}`}
        data-testid={`key-${id}`}
        title="Click, then press the key to use"
        onClick={() => { set_message(''); set_capturing(true) }}
        onBlur={() => { set_capturing(false); set_message('') }}
      >
        {capturing ? 'Press a key...' : format_key(value)}
      </button>
      {value !== fallback && !capturing && (
        <button className="pdf-key-reset" data-testid={`reset-key-${id}`} title={`Reset to ${format_key(fallback)}`} onClick={reset_key}>
          <Undo2 size={14} />
        </button>
      )}
      {message && <span className="pdf-key-invalid" data-testid={`invalid-key-${id}`}>Invalid: {message}</span>}
    </div>
  )
}
