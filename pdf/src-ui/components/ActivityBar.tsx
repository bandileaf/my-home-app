import { useRef, useState } from 'react'
import { FolderOpen, Layers, LayoutGrid, Search, StickyNote, Bookmark, History, type LucideIcon } from 'lucide-react'
import type { ActivityBarItem } from '../types'

export type SidePanelKind = 'pages' | 'thumbnails' | 'search' | 'notes' | 'bookmarks' | 'timeline'

export const PANEL_ICONS: Record<SidePanelKind, LucideIcon> = {
  pages: Layers, thumbnails: LayoutGrid, search: Search, notes: StickyNote, bookmarks: Bookmark, timeline: History,
}
export const PANEL_TITLES: Record<SidePanelKind, string> = {
  pages: 'Outline', thumbnails: 'Thumbnails', search: 'Search', notes: 'Sticky Notes', bookmarks: 'Bookmarks', timeline: 'Timeline',
}

const DRAG_THRESHOLD_PX = 5

interface ActivityBarProps {
  items: ActivityBarItem[]
  active: SidePanelKind
  onChange: (v: SidePanelKind) => void
  onOpen: () => void
  onContextMenu: (clientX: number, clientY: number, targetKind: SidePanelKind | null) => void
  // Dragged one icon onto another — the dragged one is moved to sit right
  // before the drop target.
  onReorder: (draggedKind: SidePanelKind, targetKind: SidePanelKind) => void
}

// Native HTML5 drag-and-drop doesn't work here — Tauri's own window-level
// drag-drop handling (used to open a PDF dropped onto the app) takes over the
// OS drag session and starves the browser's dragover/drop events, which is
// why that always showed a "not allowed" cursor. This tracks the drag with
// plain mouse events instead, which Tauri never intercepts.
export function ActivityBar({ items, active, onChange, onOpen, onContextMenu, onReorder }: ActivityBarProps) {
  const [dragging, set_dragging] = useState<SidePanelKind | null>(null)
  const [drag_over, set_drag_over] = useState<SidePanelKind | null>(null)
  const dragging_ref = useRef<SidePanelKind | null>(null)
  const moved_ref = useRef(false)

  function start_drag(kind: SidePanelKind, start_x: number, start_y: number) {
    dragging_ref.current = kind
    moved_ref.current = false
    set_dragging(kind)

    function on_move(e: MouseEvent) {
      if (!moved_ref.current && Math.hypot(e.clientX - start_x, e.clientY - start_y) < DRAG_THRESHOLD_PX) return
      moved_ref.current = true
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-kind]')
      set_drag_over((target?.dataset.kind as SidePanelKind) ?? null)
    }
    function on_up(e: MouseEvent) {
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-kind]')
      const target_kind = target?.dataset.kind as SidePanelKind | undefined
      if (moved_ref.current && target_kind && target_kind !== kind) onReorder(kind, target_kind)
      dragging_ref.current = null
      set_dragging(null)
      set_drag_over(null)
      window.removeEventListener('mousemove', on_move)
      window.removeEventListener('mouseup', on_up)
    }
    window.addEventListener('mousemove', on_move)
    window.addEventListener('mouseup', on_up)
  }

  return (
    <div
      className="pdf-activitybar"
      onContextMenu={(e) => {
        e.preventDefault()
        const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]')
        onContextMenu(e.clientX, e.clientY, (btn?.dataset.kind as SidePanelKind) ?? null)
      }}
    >
      <button data-testid="open-file-btn" className="pdf-activity-btn" onClick={onOpen} title="Open File">
        <FolderOpen size={20} />
      </button>
      <div className="pdf-activity-sep" />
      {items.filter((it) => it.visible).map((it) => {
        const kind = it.kind as SidePanelKind
        const Icon = PANEL_ICONS[kind]
        if (!Icon) return null
        return (
          <button
            key={kind}
            data-kind={kind}
            data-testid={`activity-${kind}`}
            onMouseDown={(e) => { if (e.button === 0) start_drag(kind, e.clientX, e.clientY) }}
            className={[
              'pdf-activity-btn',
              active === kind ? 'pdf-activity-active' : '',
              dragging === kind ? 'pdf-activity-dragging' : '',
              drag_over === kind && dragging !== kind ? 'pdf-activity-drag-over' : '',
            ].filter(Boolean).join(' ')}
            onClick={() => { if (!moved_ref.current) onChange(kind) }}
            title={PANEL_TITLES[kind]}
          >
            <Icon size={20} />
          </button>
        )
      })}
    </div>
  )
}
