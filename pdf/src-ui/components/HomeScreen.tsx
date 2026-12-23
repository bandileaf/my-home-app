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
      <button data-testid="home-open-btn" className="pdf-home-open" onClick={onOpen}>
        <FolderOpen size={28} />
        <span>Open PDF File</span>
      </button>

      {recent.length > 0 && (
        <div className="pdf-home-recent">
          <h3>Recent Files</h3>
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
