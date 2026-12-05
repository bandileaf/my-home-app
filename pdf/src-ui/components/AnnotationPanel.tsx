import { StickyNote, Bookmark, Trash2, Hash, Clock } from 'lucide-react'
import type { AnnotationInfo, AnnotationSort } from '../types'

interface AnnotationPanelProps {
  title: string
  kind: 'bookmark' | 'note'
  hasDoc: boolean
  annotations: AnnotationInfo[]
  sort: AnnotationSort
  onChangeSort: (sort: AnnotationSort) => void
  onJump: (pageIndex: number) => void
  onDelete: (item: AnnotationInfo) => void
}

// Sticky-note/bookmark panel — both follow the same shape ("collect one kind
// of annotation, click to jump to its page, trash icon to delete"), so they
// share this one component. Sort order is lifted to the caller so it can be
// persisted to session.toml.
export function AnnotationPanel({ title, kind, hasDoc, annotations, sort, onChangeSort, onJump, onDelete }: AnnotationPanelProps) {
  const items = annotations
    .filter((a) => a.kind === kind)
    .sort((a, b) => sort === 'page'
      ? a.pageIndex - b.pageIndex || a.annotationIndex - b.annotationIndex
      : (a.createdAt ?? 0) - (b.createdAt ?? 0))
  const Icon = kind === 'bookmark' ? Bookmark : StickyNote

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">
        <span>{title}</span>
        <div className="pdf-searchpanel-header-actions">
          <button
            className={`pdf-searchpanel-toggle ${sort === 'page' ? 'active' : ''}`}
            title="Sort by page"
            onClick={() => onChangeSort('page')}
          >
            <Hash size={13} />
          </button>
          <button
            className={`pdf-searchpanel-toggle ${sort === 'time' ? 'active' : ''}`}
            title="Sort by time added"
            onClick={() => onChangeSort('time')}
          >
            <Clock size={13} />
          </button>
        </div>
      </div>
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
