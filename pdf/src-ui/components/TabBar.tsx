import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { FilePen, FileText, X } from 'lucide-react'
import { drop_index, track_pointer } from './pointer_drag'

interface Tab {
  path: string
  title: string
  modified: boolean
}

interface TabBarProps {
  tabs: Tab[]
  activePath: string | null
  onSelect: (path: string) => void
  onClose: (path: string) => void
  onContextMenu: (path: string, clientX: number, clientY: number) => void
  onMove: (path: string, targetPath: string) => void
  onDetach: (path: string) => void | Promise<void>
}

interface DragState {
  path: string
  from: number
  to: number
  dx: number
  dy: number
  width: number
  settling: boolean
  out: boolean
}

const DRAG_START_PX = 5

export function TabBar({ tabs, activePath, onSelect, onClose, onContextMenu, onMove, onDetach }: TabBarProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const stopDrag = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [detaching, setDetaching] = useState<string | null>(null)
  const outside = drag?.out ?? false

  useEffect(() => () => stopDrag.current?.(), [])

  useEffect(() => {
    if (!outside) return
    const previous = document.body.style.cursor
    document.body.style.cursor = 'alias'
    return () => { document.body.style.cursor = previous }
  }, [outside])

  const start_drag = (e: ReactPointerEvent, path: string) => {
    suppressClick.current = false
    if (e.button !== 0 || (e.target as Element).closest('.pdf-tab-close') || stopDrag.current || !stripRef.current) return
    const rects = [...stripRef.current.querySelectorAll('.pdf-tab')].map((n) => n.getBoundingClientRect())
    const from = tabs.findIndex((t) => t.path === path)
    const self = rects[from]
    const startX = e.clientX
    const startY = e.clientY
    const detachable = tabs.length > 1
    let state: DragState | null = null
    let timer = 0

    const on_move = (ev: PointerEvent) => {
      const raw = ev.clientX - startX
      if (!state && Math.hypot(raw, ev.clientY - startY) < DRAG_START_PX) return
      if (!state) onSelect(path)
      suppressClick.current = true
      const dx = Math.min(Math.max(raw, rects[0].left - self.left), rects[rects.length - 1].right - self.right)
      const out = detachable && (ev.clientX < 0 || ev.clientX > window.innerWidth || ev.clientY < 0 || ev.clientY > window.innerHeight)
      const to = out ? from : drop_index(rects, from, 'x', dx)
      state = { path, from, to, dx, dy: out ? ev.clientY - startY : 0, width: self.width, settling: false, out }
      setDrag(state)
    }
    const finish = () => {
      remove_listeners()
      window.clearTimeout(timer)
      stopDrag.current = null
      setDrag(null)
    }
    const remove_listeners = track_pointer(on_move, () => on_up(), () => finish())
    const on_up = () => {
      remove_listeners()
      if (!state) { finish(); return }
      if (state.out) {
        finish()
        setDetaching(path)
        void Promise.resolve(onDetach(path)).finally(() => setDetaching(null))
        return
      }
      const { to } = state
      const passed = to > from ? rects.slice(from + 1, to + 1) : rects.slice(to, from)
      const offset = passed.reduce((sum, r) => sum + r.width, 0) * Math.sign(to - from)
      setDrag({ ...state, dx: offset, dy: 0, settling: true })
      timer = window.setTimeout(() => {
        const target = tabs[to]
        finish()
        if (to !== from && target) onMove(path, target.path)
      }, 180)
    }
    stopDrag.current = finish
  }

  const tab_style = (tab: Tab, index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (tab.path === drag.path) {
      return {
        zIndex: 2,
        position: 'relative',
        transform: `translate(${drag.dx}px, ${drag.dy}px) scale(${drag.out ? 0.92 : 1})`,
        opacity: drag.out ? 0.5 : 1,
        transition: drag.settling ? 'transform 180ms ease' : 'opacity 120ms ease',
      }
    }
    let shift = 0
    if (index > drag.from && index <= drag.to) shift = -drag.width
    if (index < drag.from && index >= drag.to) shift = drag.width
    return { transform: `translateX(${shift}px)`, transition: 'transform 180ms ease' }
  }

  return (
    <div className="pdf-tabbar" ref={stripRef}>
      {tabs.map((tab, index) => (
        <div
          key={tab.path}
          data-testid={`tab-item-${index}`}
          className={`pdf-tab ${tab.path === activePath ? 'pdf-tab-active' : ''} ${tab.path === detaching ? 'pdf-tab-detaching' : ''}`}
          title={tab.path}
          style={tab_style(tab, index)}
          onPointerDown={(e) => start_drag(e, tab.path)}
          onClick={() => { if (!suppressClick.current) onSelect(tab.path) }}
          onContextMenu={(e) => { e.preventDefault(); onContextMenu(tab.path, e.clientX, e.clientY) }}
        >
          {tab.modified ? <FilePen size={14} /> : <FileText size={14} />}
          <span className="pdf-tab-title">{tab.title}</span>
          <button data-testid="tab-close-btn" className="pdf-tab-close" onClick={(e) => { e.stopPropagation(); onClose(tab.path) }} title="Close">
            <X size={13} />
          </button>
        </div>
      ))}
      {outside && (
        <div className="pdf-detach-overlay" data-testid="detach-overlay">
          <span className="pdf-detach-label">Release to open in a new window</span>
        </div>
      )}
    </div>
  )
}
