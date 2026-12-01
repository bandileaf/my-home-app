import { FileText, X } from 'lucide-react'

interface Tab {
  path: string
  title: string
}

interface TabBarProps {
  tabs: Tab[]
  activePath: string | null
  onSelect: (path: string) => void
  onClose: (path: string) => void
}

export function TabBar({ tabs, activePath, onSelect, onClose }: TabBarProps) {
  return (
    <div className="pdf-tabbar">
      {tabs.map((tab) => (
        <div
          key={tab.path}
          className={`pdf-tab ${tab.path === activePath ? 'pdf-tab-active' : ''}`}
          onClick={() => onSelect(tab.path)}
        >
          <FileText size={14} />
          <span className="pdf-tab-title">{tab.title}</span>
          <button className="pdf-tab-close" onClick={(e) => { e.stopPropagation(); onClose(tab.path) }} title="Close">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
