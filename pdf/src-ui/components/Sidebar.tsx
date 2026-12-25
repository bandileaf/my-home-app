import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import type { OutlineNode } from '../types'

interface FoldCommand {
  key: string
  levels: number
  token: number
}

const MAX_LEVEL_BUTTONS = 3

function count_levels(nodes: OutlineNode[]): number {
  return nodes.length === 0 ? 0 : 1 + Math.max(...nodes.map((n) => count_levels(n.children)))
}

interface NodeProps {
  node: OutlineNode
  depth: number
  activePage: number
  fold: FoldCommand
  onJump: (pageIndex: number) => void
}

function Node({ node, depth, activePage, fold, onJump }: NodeProps) {
  const [open, set_open] = useState(fold.token > 0 ? depth < fold.levels - 1 : depth < 1)

  useEffect(() => {
    if (fold.token > 0) set_open(depth < fold.levels - 1)
  }, [fold.token])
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
        <Node key={i} node={child} depth={depth + 1} activePage={activePage} fold={fold} onJump={onJump} />
      ))}
    </div>
  )
}

interface SidebarProps {
  outline: OutlineNode[] | null
  // True when `outline` came from the AI panel's OUTLINE feature (a PDF
  // attachment this app wrote) rather than the document's own real
  // PDF Outline — the header says so, since it's not something another
  // PDF viewer would show.
  isCustom: boolean
  activePage: number
  onJump: (pageIndex: number) => void
}

// Shows the PDF's table of contents (outline) as a tree, instead of thumbnail previews.
export function Sidebar({ outline, isCustom, activePage, onJump }: SidebarProps) {
  const [fold, set_fold] = useState<FoldCommand>({ key: '2', levels: 2, token: 0 })
  const has_nodes = !!outline && outline.length > 0
  const level_count = outline ? Math.min(count_levels(outline), MAX_LEVEL_BUTTONS) : 0
  const fold_to = (key: string, levels: number) => set_fold((f) => ({ key, levels, token: f.token + 1 }))

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">
        <span className="pdf-outline-heading">{isCustom ? 'OUTLINE by AI' : 'Outline'}</span>
        <div className="pdf-searchpanel-header-actions">
          {Array.from({ length: level_count }, (_, i) => (
            <button key={i} className={`pdf-outline-level ${fold.key === String(i + 1) ? 'active' : ''}`} data-testid={`fold-outline-${i + 1}`} title={`Show ${i + 1} level${i ? 's' : ''}`} onClick={() => fold_to(String(i + 1), i + 1)}>
              {i + 1}
            </button>
          ))}
          <button className={`pdf-searchpanel-toggle ${fold.key === 'all' ? 'active' : ''}`} data-testid="expand-outline" title="Expand All" disabled={!has_nodes} onClick={() => fold_to('all', Infinity)}>
            <ChevronsUpDown size={13} />
          </button>
          <button className={`pdf-searchpanel-toggle ${fold.key === 'none' ? 'active' : ''}`} data-testid="collapse-outline" title="Collapse All" disabled={!has_nodes} onClick={() => fold_to('none', 1)}>
            <ChevronsDownUp size={13} />
          </button>
        </div>
      </div>
      <div
        className="pdf-outline"
        onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
        onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
      >
        {!outline && <div className="pdf-searchpanel-hint">No document open</div>}
        {outline && outline.length === 0 && <div className="pdf-searchpanel-hint">No outline available</div>}
        {outline?.map((node, i) => (
          <Node key={i} node={node} depth={0} activePage={activePage} fold={fold} onJump={onJump} />
        ))}
      </div>
    </div>
  )
}
