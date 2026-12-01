import { FileText } from 'lucide-react'
import type { RecentFile } from '../types'

interface TimelinePanelProps {
  recent: RecentFile[]
  onOpen: (path: string) => void
}

function format_relative(ms: number): string {
  const diff = Math.floor((Date.now() - ms) / 60000)
  if (diff < 1) return 'Just now'
  if (diff < 60) return `${diff}m ago`
  if (diff < 1440) return `${Math.floor(diff / 60)}h ago`
  return `${Math.floor(diff / 1440)}d ago`
}

// 최근 연 문서 목록 — File > Open Recent 네이티브 메뉴와 같은 데이터를 쓰지만,
// 여기서는 사이드바에서 바로 클릭해 열 수 있게 보여준다.
export function TimelinePanel({ recent, onOpen }: TimelinePanelProps) {
  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">Timeline</div>
      <div className="pdf-outline">
        {recent.length === 0 && <div className="pdf-searchpanel-hint">No recent files</div>}
        {recent.map((f) => (
          <div key={f.path} className="pdf-timeline-row" onClick={() => onOpen(f.path)}>
            <FileText size={14} />
            <span className="pdf-timeline-name">{f.name}</span>
            <span className="pdf-timeline-time">{format_relative(f.openedAt)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
