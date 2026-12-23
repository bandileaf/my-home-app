import { useEffect, useRef, useState } from 'react'
import { confirm_event, type Choice, type ConfirmRequest } from '../confirm'

export function ConfirmHost() {
  const [queue, setQueue] = useState<ConfirmRequest[]>([])
  const okRef = useRef<HTMLButtonElement>(null)
  const req = queue[0]

  useEffect(() => {
    const on_ask = (e: Event) => setQueue(q => [...q, (e as CustomEvent<ConfirmRequest>).detail])
    window.addEventListener(confirm_event, on_ask)
    return () => window.removeEventListener(confirm_event, on_ask)
  }, [])

  useEffect(() => {
    if (!req) return
    const before = document.activeElement as HTMLElement | null
    okRef.current?.focus()
    return () => { before?.focus?.() }
  }, [req])

  if (!req) return null
  const done = (choice: Choice) => { req.resolve(choice); setQueue(q => q.slice(1)) }
  return (
    <div className="overlay confirm-overlay" onMouseDown={e => { if (e.target === e.currentTarget) done('cancel') }}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done('cancel') }
        else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); done('ok') }
        e.stopPropagation()
      }}>
      <div className="about confirm" role="alertdialog" aria-modal="true">
        <p>{req.message}</p>
        <div className="confirm-buttons">
          {req.cancel && <button data-testid="confirm-cancel-btn" onClick={() => done('cancel')}>{req.cancel}</button>}
          {req.no && <button data-testid="confirm-no-btn" onClick={() => done('no')}>{req.no}</button>}
          <button data-testid="confirm-ok-btn" ref={okRef} className="main" onClick={() => done('ok')}>{req.ok}</button>
        </div>
      </div>
    </div>
  )
}
