import { FileText, X } from 'lucide-react'

interface TabBarProps {
  title: string
  onClose: () => void
}

export function TabBar({ title, onClose }: TabBarProps) {
  return (
    <div className="pdf-tabbar">
      <div className="pdf-tab pdf-tab-active">
        <FileText size={14} />
        <span className="pdf-tab-title">{title}</span>
        <button className="pdf-tab-close" onClick={onClose} title="Close">
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
