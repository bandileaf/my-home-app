import { useEffect, useState } from 'react'
import { Undo2, X } from 'lucide-react'
import { assign_chord, format_chord, is_valid_chord, read_chord, type ActionDef, type Bindings, type Conflict } from '../keybindings'
import { use_shortcuts } from '../shortcuts'

type Props = {
  action: ActionDef
  bindings: Bindings
  on_change: (next: Bindings) => void
}

// 키 조합 하나를 보여 주고 바꾼다. 칸을 누르면 다음에 누른 조합이 입력된다
export function ChordEditor({ action, bindings, on_change }: Props) {
  const chord = bindings[action.id] ?? ''
  const [capturing, setCapturing] = useState(false)
  const [message, setMessage] = useState('')
  // 다른 바인딩과 겹쳤을 때 바꿀지 묻는 상태
  const [pending, setPending] = useState<{ chord: string; conflict: Extract<Conflict, { kind: 'binding' }> } | null>(null)

  const shortcuts = use_shortcuts()
  const stop = () => { setCapturing(false); shortcuts.capturing = false }

  useEffect(() => {
    if (!capturing) return
    shortcuts.capturing = true
    const on_key = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (e.code === 'Escape') { setMessage(''); stop(); return }
      if ((e.code === 'Backspace' || e.code === 'Delete') && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setMessage(''); setPending(null); stop(); on_change({ ...bindings, [action.id]: '' }); return
      }
      const next = read_chord(e)
      if (!next) return // Ctrl, Alt, Shift 만 누른 상태: 다음 키를 기다린다
      if (!is_valid_chord(next)) { setMessage('Ctrl 또는 Alt 와 함께 눌러 주세요. (End, Home, Page Up/Down, F1~F12 는 단독 가능)'); return }
      const result = assign_chord(bindings, action.id, next)
      if (result.ok) { setMessage(''); setPending(null); stop(); on_change(result.bindings); return }
      if (result.conflict.kind === 'fixed') {
        setMessage(`${format_chord(next)} 는 '${result.conflict.name}' 에 쓰이는 고정 단축키입니다. 다른 키를 눌러 주세요.`)
        return
      }
      setMessage(''); setPending({ chord: next, conflict: result.conflict }); stop()
    }
    window.addEventListener('keydown', on_key, true)
    return () => { window.removeEventListener('keydown', on_key, true); shortcuts.capturing = false }
  })

  // 칸이 사라지거나 화면을 떠날 때 단축키를 다시 켠다
  useEffect(() => () => { shortcuts.capturing = false }, [])

  const begin = () => { setMessage(''); setPending(null); setCapturing(true) }
  const swap = () => {
    if (!pending) return
    const result = assign_chord(bindings, action.id, pending.chord, true)
    setPending(null)
    if (result.ok) on_change(result.bindings)
  }

  return (
    <div className="chord-box" data-action={action.id}>
      <div className="chord-row">
        <button className={'chord-chip' + (capturing ? ' on' : '') + (chord ? '' : ' unset')} data-field={`chord-${action.id}`}
          title="누른 뒤 원하는 키 조합을 입력하세요 (Esc: 취소, Backspace: 지정 해제)" onClick={begin} onBlur={() => { if (capturing) stop() }}>
          {capturing ? '키를 누르세요…' : chord ? format_chord(chord) : '지정 안 함'}
        </button>
        {chord !== action.fallback && !capturing && (
          <button className="reset" title={`기본값(${format_chord(action.fallback)})으로 되돌리기`} data-field={`chord-reset-${action.id}`}
            onClick={() => { setMessage(''); setPending(null); const r = assign_chord(bindings, action.id, action.fallback, false); if (r.ok) on_change(r.bindings); else setMessage(`기본값 ${format_chord(action.fallback)} 는 '${r.conflict.name}' 에 쓰이고 있어 되돌리지 못했습니다.`) }}><Undo2 size={14} /></button>
        )}
        {chord && !capturing && (
          <button className="reset" title="지정 해제" data-field={`chord-clear-${action.id}`}
            onClick={() => { setMessage(''); setPending(null); on_change({ ...bindings, [action.id]: '' }) }}><X size={14} /></button>
        )}
      </div>
      {capturing && !message && <small className="chord-hint">Ctrl 또는 Alt 와 함께 누르세요. Esc 취소, Backspace 해제</small>}
      {message && <small className="chord-msg">{message}</small>}
      {pending && (
        <div className="chord-ask" data-field="chord-conflict">
          <small>{format_chord(pending.chord)} 는 이미 '{pending.conflict.name}' 에 쓰이고 있습니다. 가져올까요?</small>
          <div>
            <button className="secondary" data-field="chord-swap" onClick={swap}>바꾸기</button>
            <button className="secondary" data-field="chord-cancel" onClick={() => setPending(null)}>취소</button>
          </div>
        </div>
      )}
    </div>
  )
}
