import { useEffect, useRef, useState } from 'react'
import { use_request } from './use_request'

export function use_floating_toolbar(pin_start: boolean, query: string, search_request: number, focused: boolean) {
  const [pinned, setPinned] = useState(pin_start)
  useEffect(() => { setPinned(pin_start) }, [pin_start])
  const [revealed, setRevealed] = useState(false)
  const [typing, setTyping] = useState(false)
  const hideTimer = useRef(0)
  const paneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const queryRef = useRef('')
  queryRef.current = query

  const cancel_hide = () => { window.clearTimeout(hideTimer.current); hideTimer.current = 0 }
  const schedule_hide = (ms: number) => {
    if (hideTimer.current) return
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0
      setRevealed(false)
      if (queryRef.current === '') inputRef.current?.blur()
    }, ms)
  }
  const on_pane_move = (e: React.MouseEvent) => {
    if (pinned) return
    const top = paneRef.current!.getBoundingClientRect().top
    if (e.clientY - top <= (revealed ? 46 : 24)) { cancel_hide(); setRevealed(true) } else schedule_hide(500)
  }
  const on_pane_leave = () => { if (!pinned) schedule_hide(300) }
  const reveal_toolbar = () => { cancel_hide(); setRevealed(true) }
  const toggle_pin = () => setPinned(p => !p)
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  use_request(search_request, focused, () => {
    reveal_toolbar()
    requestAnimationFrame(() => inputRef.current?.select())
  })

  return { pinned, toggle_pin, revealed, typing, setTyping, paneRef, inputRef, cancel_hide, on_pane_move, on_pane_leave, reveal_toolbar }
}
