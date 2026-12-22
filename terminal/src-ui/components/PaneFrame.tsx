import type { CSSProperties, ReactNode } from 'react'
import { X } from 'lucide-react'

type Props = {
  id: number
  extra_class?: string
  split: boolean
  active: boolean
  dragging: boolean
  style: CSSProperties
  icon: ReactNode
  title: string
  dirty?: boolean
  close_title?: string
  on_activate: () => void
  on_drag_start: (e: React.PointerEvent) => void
  on_close: () => void
  children: ReactNode
}

export function PaneFrame({ id, extra_class = '', split, active, dragging, style, icon, title, dirty, close_title = '닫기', on_activate, on_drag_start, on_close, children }: Props) {
  return (
    <div data-cell={split ? id : undefined}
      className={'settings-view' + extra_class + (split ? ' split' : '') + (active ? ' active' : '') + (split || active ? '' : ' hidden') + (dragging ? ' dragging' : '')}
      style={style} onPointerDownCapture={on_activate}>
      {split && (
        <div className="pane-title" onPointerDown={on_drag_start}>
          {icon}<span>{title}</span>{dirty && <span className="tab-dirty">●</span>}
          <button className="pane-close" title={close_title} onClick={on_close}><X size={13} /></button>
        </div>
      )}
      {children}
    </div>
  )
}
