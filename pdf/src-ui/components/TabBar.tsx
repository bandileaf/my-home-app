import { FileText } from 'lucide-react'

interface Tab {
  path: string
  title: string
}

interface TabBarProps {
  tabs: Tab[]
  activePath: string | null
  onSelect: (path: string) => void
}

// 탭을 닫는 버튼은 더 이상 여기 없다 — File > Close Tab(Ctrl+W)로 통일.
export function TabBar({ tabs, activePath, onSelect }: TabBarProps) {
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
        </div>
      ))}
    </div>
  )
}
