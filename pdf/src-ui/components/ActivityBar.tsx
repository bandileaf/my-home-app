import { FolderOpen, Layers, LayoutGrid, Search, StickyNote, Bookmark, History, Settings, type LucideIcon } from 'lucide-react'
import type { ActivityBarItem } from '../types'

export type SidePanelKind = 'pages' | 'thumbnails' | 'search' | 'notes' | 'bookmarks' | 'timeline'

export const PANEL_ICONS: Record<SidePanelKind, LucideIcon> = {
  pages: Layers, thumbnails: LayoutGrid, search: Search, notes: StickyNote, bookmarks: Bookmark, timeline: History,
}
export const PANEL_TITLES: Record<SidePanelKind, string> = {
  pages: 'Index', thumbnails: 'Thumbnails', search: 'Search', notes: 'Sticky Notes', bookmarks: 'Bookmarks', timeline: 'Timeline',
}

interface ActivityBarProps {
  items: ActivityBarItem[]
  active: SidePanelKind
  onChange: (v: SidePanelKind) => void
  onOpen: () => void
  onSettings: () => void
  onContextMenu: (clientX: number, clientY: number, targetKind: SidePanelKind | null) => void
  // Dragged one icon onto another — the dragged one is moved to sit right
  // before the drop target.
  onReorder: (draggedKind: SidePanelKind, targetKind: SidePanelKind) => void
}

const DRAG_MIME = 'application/x-pdf-activity-kind'

// Like VS Code's Activity Bar, these stay clickable regardless of whether a
// document is open (the panel itself shows an empty state — icons are never
// disabled). Order and visibility come from `items` — drag an icon to
// reorder it, or right-click for the same (plus show/hide) — Open File and
// Settings are fixed, not panel toggles.
export function ActivityBar({ items, active, onChange, onOpen, onSettings, onContextMenu, onReorder }: ActivityBarProps) {
  return (
    <div
      className="pdf-activitybar"
      onContextMenu={(e) => {
        e.preventDefault()
        const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]')
        onContextMenu(e.clientX, e.clientY, (btn?.dataset.kind as SidePanelKind) ?? null)
      }}
    >
      <button className="pdf-activity-btn" onClick={onOpen} title="Open File">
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
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(DRAG_MIME, kind); e.dataTransfer.effectAllowed = 'move' }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_MIME)) e.preventDefault() }}
            onDrop={(e) => {
              e.preventDefault()
              const dragged = e.dataTransfer.getData(DRAG_MIME) as SidePanelKind
              if (dragged && dragged !== kind) onReorder(dragged, kind)
            }}
            className={`pdf-activity-btn ${active === kind ? 'pdf-activity-active' : ''}`}
            onClick={() => onChange(kind)}
            title={PANEL_TITLES[kind]}
          >
            <Icon size={20} />
          </button>
        )
      })}
      <div className="pdf-activity-spacer" />
      <button className="pdf-activity-btn" onClick={onSettings} title="Settings">
        <Settings size={20} />
      </button>
    </div>
  )
}
