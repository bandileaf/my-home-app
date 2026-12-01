import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'

interface ToolbarProps {
  pageIndex: number
  pageCount: number
  dpi: number
  onGoToPage: (index: number) => void
  onZoom: (dpi: number) => void
}

const MIN_DPI = 40
const MAX_DPI = 400

export function Toolbar({ pageIndex, pageCount, dpi, onGoToPage, onZoom }: ToolbarProps) {
  const [page_input, set_page_input] = useState(String(pageIndex + 1))

  useEffect(() => { set_page_input(String(pageIndex + 1)) }, [pageIndex])

  function commit_page_input() {
    const n = parseInt(page_input, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= pageCount) onGoToPage(n - 1)
    else set_page_input(String(pageIndex + 1))
  }

  return (
    <div className="pdf-toolbar">
      <div className="pdf-page-nav">
        <button className="pdf-btn" disabled={pageIndex <= 0} onClick={() => onGoToPage(pageIndex - 1)}>
          <ChevronLeft size={16} />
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
          <ChevronRight size={16} />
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
    </div>
  )
}
