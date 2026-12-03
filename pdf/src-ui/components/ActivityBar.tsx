import { FolderOpen, Layers, LayoutGrid, Search, StickyNote, Bookmark, History } from 'lucide-react'

export type SidePanelKind = 'pages' | 'thumbnails' | 'search' | 'notes' | 'bookmarks' | 'timeline'

interface ActivityBarProps {
  active: SidePanelKind
  onChange: (v: SidePanelKind) => void
  onOpen: () => void
}

// Like VS Code's Activity Bar, these stay clickable regardless of whether a
// document is open (the panel itself shows an empty state — icons are never disabled).
export function ActivityBar({ active, onChange, onOpen }: ActivityBarProps) {
  return (
    <div className="pdf-activitybar">
      <button className="pdf-activity-btn" onClick={onOpen} title="Open File">
        <FolderOpen size={20} />
      </button>
      <div className="pdf-activity-sep" />
      <button
        className={`pdf-activity-btn ${active === 'pages' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('pages')}
        title="Index"
      >
        <Layers size={20} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'thumbnails' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('thumbnails')}
        title="Thumbnails"
      >
        <LayoutGrid size={20} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'search' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('search')}
        title="Search"
      >
        <Search size={20} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'notes' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('notes')}
        title="Sticky Notes"
      >
        <StickyNote size={20} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'bookmarks' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('bookmarks')}
        title="Bookmarks"
      >
        <Bookmark size={20} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'timeline' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('timeline')}
        title="Timeline"
      >
        <History size={20} />
      </button>
    </div>
  )
}
