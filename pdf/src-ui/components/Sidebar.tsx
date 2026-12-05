import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { OutlineNode } from '../types'

interface NodeProps {
  node: OutlineNode
  depth: number
  activePage: number
  onJump: (pageIndex: number) => void
}

function Node({ node, depth, activePage, onJump }: NodeProps) {
  const [open, set_open] = useState(depth < 1)
  const has_children = node.children.length > 0
  const is_active = node.pageIndex !== null && node.pageIndex === activePage

  return (
    <div>
      <div
        className={`pdf-outline-row ${is_active ? 'pdf-outline-row-active' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        title={node.title}
        onClick={() => {
          if (has_children) set_open((o) => !o)
          if (node.pageIndex !== null) onJump(node.pageIndex)
        }}
      >
        <span className="pdf-outline-chevron">
          {has_children ? (open ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : null}
        </span>
        <span className="pdf-outline-title">{node.title}</span>
      </div>
      {has_children && open && node.children.map((child, i) => (
        <Node key={i} node={child} depth={depth + 1} activePage={activePage} onJump={onJump} />
      ))}
    </div>
  )
}

interface SidebarProps {
  outline: OutlineNode[] | null
  activePage: number
  onJump: (pageIndex: number) => void
}

// Shows the PDF's table of contents (outline) as a tree, instead of thumbnail previews.
export function Sidebar({ outline, activePage, onJump }: SidebarProps) {
  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">Outline</div>
      <div
        className="pdf-outline"
        onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
        onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
      >
        {!outline && <div className="pdf-searchpanel-hint">No document open</div>}
        {outline && outline.length === 0 && <div className="pdf-searchpanel-hint">No outline available</div>}
        {outline?.map((node, i) => (
          <Node key={i} node={node} depth={0} activePage={activePage} onJump={onJump} />
        ))}
      </div>
    </div>
  )
}
