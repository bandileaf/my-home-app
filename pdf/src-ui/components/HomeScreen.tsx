import { FileText, FolderOpen } from 'lucide-react'
import type { RecentFile } from '../types'

interface HomeScreenProps {
  recent: RecentFile[]
  onOpen: () => void
  onOpenRecent: (path: string) => void
}

export function HomeScreen({ recent, onOpen, onOpenRecent }: HomeScreenProps) {
  return (
    <div className="pdf-home">
      <button className="pdf-home-open" onClick={onOpen}>
        <FolderOpen size={28} />
        <span>PDF 파일 열기</span>
      </button>

      {recent.length > 0 && (
        <div className="pdf-home-recent">
          <h3>최근 파일</h3>
          <ul>
            {recent.map((f) => (
              <li key={f.path} onClick={() => onOpenRecent(f.path)}>
                <FileText size={16} />
                <span className="pdf-home-recent-name">{f.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
