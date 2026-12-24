import { useEffect, useState } from 'react'

interface PresentationHudProps {
  pageIndex: number
  pageCount: number
}

const HUD_VISIBLE_MS = 1500
const CURSOR_IDLE_MS = 2000

export function PresentationHud({ pageIndex, pageCount }: PresentationHudProps) {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    setVisible(true)
    const timer = window.setTimeout(() => setVisible(false), HUD_VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [pageIndex])

  useEffect(() => {
    let hud_timer = 0
    let cursor_timer = 0
    const hide_cursor = () => document.body.classList.add('pdf-cursor-hidden')
    const on_move = () => {
      document.body.classList.remove('pdf-cursor-hidden')
      setVisible(true)
      window.clearTimeout(hud_timer)
      window.clearTimeout(cursor_timer)
      hud_timer = window.setTimeout(() => setVisible(false), HUD_VISIBLE_MS)
      cursor_timer = window.setTimeout(hide_cursor, CURSOR_IDLE_MS)
    }
    cursor_timer = window.setTimeout(hide_cursor, CURSOR_IDLE_MS)
    window.addEventListener('mousemove', on_move)
    return () => {
      window.clearTimeout(hud_timer)
      window.clearTimeout(cursor_timer)
      window.removeEventListener('mousemove', on_move)
      document.body.classList.remove('pdf-cursor-hidden')
    }
  }, [])

  return (
    <div className={`pdf-presentation-hud ${visible ? 'pdf-presentation-hud-visible' : ''}`} data-testid="presentation-hud">
      {pageIndex + 1} / {pageCount}
    </div>
  )
}
