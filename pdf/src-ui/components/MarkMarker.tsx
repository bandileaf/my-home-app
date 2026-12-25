import { useState } from 'react'
import { Bookmark, StickyNote } from 'lucide-react'
import type { AnnotationInfo } from '../types'

interface MarkMarkerProps {
  annotation: AnnotationInfo
  left: number
  top: number
  iconPx: number
  // Expanded because markDisplay === 'expanded' (notes only) or this one was clicked to pin.
  forceExpanded: boolean
  // Only sticky notes in "icon" display mode react to hover — bookmarks never do.
  allowHover: boolean
  onTogglePin: () => void
  onDoubleClick: (clientX: number, clientY: number) => void
}

// A single mark/note marker — its own component (rather than inline JSX in
// render_marks) to keep each marker's own logic self-contained.
export function MarkMarker({ annotation, left, top, iconPx, forceExpanded, allowHover, onTogglePin, onDoubleClick }: MarkMarkerProps) {
  const [hovered, set_hovered] = useState(false)
  const expanded = forceExpanded || (allowHover && hovered)
  const Icon = annotation.kind === 'bookmark' ? Bookmark : StickyNote

  return (
    <div
      className={`pdf-mark ${expanded ? 'pdf-mark-expanded' : ''}`}
      style={{ left, top }}
      onMouseEnter={allowHover ? () => set_hovered(true) : undefined}
      onMouseLeave={allowHover ? () => set_hovered(false) : undefined}
      onClick={(e) => { e.stopPropagation(); onTogglePin() }}
      onDoubleClick={(e) => { e.stopPropagation(); onDoubleClick(e.clientX, e.clientY) }}
    >
      <div className="pdf-mark-icon" style={{ width: iconPx, height: iconPx, filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }}>
        {annotation.kind === 'bookmark'
          ? <Icon size={iconPx} fill="#2563eb" stroke="#ffffff" strokeWidth={1.5} />
          : <Icon size={iconPx} fill="#eab308" stroke="#ffffff" strokeWidth={1.5} />}
      </div>
      {expanded && <span className="pdf-mark-text">{annotation.text || '(empty note)'}</span>}
    </div>
  )
}
