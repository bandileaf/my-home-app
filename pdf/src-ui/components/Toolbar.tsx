import { useState } from 'react'
import { FolderOpen, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Search } from 'lucide-react'

interface ToolbarProps {
  title: string | null
  pageIndex: number
  pageCount: number
  dpi: number
  onOpen: () => void
  onGoToPage: (index: number) => void
  onZoom: (dpi: number) => void
  onSearch: (query: string) => void
}

const MIN_DPI = 40
const MAX_DPI = 400

export function Toolbar({ title, pageIndex, pageCount, dpi, onOpen, onGoToPage, onZoom, onSearch }: ToolbarProps) {
  const [page_input, set_page_input] = useState(String(pageIndex + 1))
  const [query, set_query] = useState('')

  function commit_page_input() {
    const n = parseInt(page_input, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= pageCount) onGoToPage(n - 1)
    else set_page_input(String(pageIndex + 1))
  }

  return (
    <div className="pdf-toolbar">
      <button className="pdf-btn" onClick={onOpen} title="파일 열기">
        <FolderOpen size={18} />
      </button>

      <span className="pdf-toolbar-title">{title ?? 'Family PDF'}</span>

      {pageCount > 0 && (
        <>
          <div className="pdf-page-nav">
            <button className="pdf-btn" disabled={pageIndex <= 0} onClick={() => onGoToPage(pageIndex - 1)}>
              <ChevronLeft size={18} />
            </button>
            <input
              className="pdf-page-input"
              value={page_input}
              onChange={(e) => set_page_input(e.target.value)}
              onBlur={commit_page_input}
              onKeyDown={(e) => { if (e.key === 'Enter') commit_page_input() }}
            />
            <span>/ {pageCount}</span>
            <button className="pdf-btn" disabled={pageIndex >= pageCount - 1} onClick={() => onGoToPage(pageIndex + 1)}>
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="pdf-zoom">
            <button className="pdf-btn" onClick={() => onZoom(Math.max(MIN_DPI, dpi - 20))}>
              <ZoomOut size={16} />
            </button>
            <span>{Math.round((dpi / 150) * 100)}%</span>
            <button className="pdf-btn" onClick={() => onZoom(Math.min(MAX_DPI, dpi + 20))}>
              <ZoomIn size={16} />
            </button>
          </div>

          <div className="pdf-search">
            <Search size={16} />
            <input
              placeholder="문서 내 검색..."
              value={query}
              onChange={(e) => set_query(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onSearch(query) }}
            />
          </div>
        </>
      )}
    </div>
  )
}
