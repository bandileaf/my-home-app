import { StickyNote, Bookmark, Trash2 } from 'lucide-react'
import type { AnnotationInfo } from '../types'

interface AnnotationPanelProps {
  title: string
  kind: 'bookmark' | 'note'
  hasDoc: boolean
  annotations: AnnotationInfo[]
  onJump: (pageIndex: number) => void
  onDelete: (item: AnnotationInfo) => void
}

// 포스트잇/북마크 패널 — 둘 다 "같은 종류의 annotation을 모아 보여주고, 클릭하면
// 그 페이지로 이동, 옆의 휴지통으로 삭제" 라는 동일한 모양이라 하나로 공유한다.
export function AnnotationPanel({ title, kind, hasDoc, annotations, onJump, onDelete }: AnnotationPanelProps) {
  const items = annotations.filter((a) => a.kind === kind)
  const Icon = kind === 'bookmark' ? Bookmark : StickyNote

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">{title}</div>
      <div
        className="pdf-annot-list"
        onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
        onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
      >
        {!hasDoc && <div className="pdf-searchpanel-hint">No document open</div>}
        {hasDoc && items.length === 0 && <div className="pdf-searchpanel-hint">None yet</div>}
        {items.map((item) => (
          <div key={`${item.pageIndex}-${item.annotationIndex}`} className="pdf-annot-row" onClick={() => onJump(item.pageIndex)}>
            <Icon size={14} className="pdf-annot-icon" />
            <span className="pdf-annot-text">{item.text || '(empty line)'}</span>
            <button
              className="pdf-annot-delete"
              title="Delete"
              onClick={(e) => { e.stopPropagation(); onDelete(item) }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
