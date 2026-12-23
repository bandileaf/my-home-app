import { FilePen, FileText, X } from 'lucide-react'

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
}

export function TabBar({ tabs, activePath, onSelect, onClose, onContextMenu }: TabBarProps) {
  return (
    <div className="pdf-tabbar">
      {tabs.map((tab) => (
        <div
          key={tab.path}
          className={`pdf-tab ${tab.path === activePath ? 'pdf-tab-active' : ''}`}
          title={tab.path}
          onClick={() => onSelect(tab.path)}
          onContextMenu={(e) => { e.preventDefault(); onContextMenu(tab.path, e.clientX, e.clientY) }}
        >
          {tab.modified ? <FilePen size={14} /> : <FileText size={14} />}
          <span className="pdf-tab-title">{tab.title}</span>
          <button data-testid="tab-close-btn" className="pdf-tab-close" onClick={(e) => { e.stopPropagation(); onClose(tab.path) }} title="Close">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
