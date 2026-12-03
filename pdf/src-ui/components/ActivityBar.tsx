import { FolderOpen, Layers, LayoutGrid, Search, StickyNote, Bookmark, History } from 'lucide-react'

export type SidePanelKind = 'pages' | 'thumbnails' | 'search' | 'notes' | 'bookmarks' | 'timeline'

interface ActivityBarProps {
  active: SidePanelKind
  onChange: (v: SidePanelKind) => void
  onOpen: () => void
}

// VS Code의 Activity Bar처럼 열린 문서 유무와 상관없이 항상 클릭 가능하게 둔다
// (패널 쪽에서 빈 상태를 보여주는 방식 — 아이콘을 비활성화하지 않음).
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
