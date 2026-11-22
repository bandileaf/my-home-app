import { FolderOpen, Layers, Search } from 'lucide-react'

export type SidePanelKind = 'pages' | 'search'

interface ActivityBarProps {
  active: SidePanelKind
  onChange: (v: SidePanelKind) => void
  onOpen: () => void
  disabled: boolean
}

export function ActivityBar({ active, onChange, onOpen, disabled }: ActivityBarProps) {
  return (
    <div className="pdf-activitybar">
      <button className="pdf-activity-btn" onClick={onOpen} title="파일 열기">
        <FolderOpen size={22} />
      </button>
      <div className="pdf-activity-sep" />
      <button
        className={`pdf-activity-btn ${active === 'pages' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('pages')}
        disabled={disabled}
        title="페이지"
      >
        <Layers size={22} />
      </button>
      <button
        className={`pdf-activity-btn ${active === 'search' ? 'pdf-activity-active' : ''}`}
        onClick={() => onChange('search')}
        disabled={disabled}
        title="검색"
      >
        <Search size={22} />
      </button>
    </div>
  )
}
