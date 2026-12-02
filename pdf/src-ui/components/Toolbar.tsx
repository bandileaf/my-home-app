import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  PanelLeft, Highlighter, PenTool, Eraser, Type, Languages, ChevronDown,
  Minus, Plus, UnfoldHorizontal, Maximize2, ChevronLeft, ChevronRight, RotateCw, Copy,
  Search, Printer, Save, SaveAll, Maximize, Settings,
} from 'lucide-react'

interface ToolbarProps {
  pageIndex: number
  pageCount: number
  dpi: number
  onGoToPage: (index: number) => void
  onZoom: (dpi: number) => void
  onFitWidth: () => void
  onFitPage: () => void
  onRotate: () => void
  pageView: 'single' | 'two'
  onTogglePageView: () => void
  onPrint: () => void
  sidebarVisible: boolean
  onToggleSidebar: () => void
  onToggleSearch: () => void
}

const MIN_DPI = 40
const MAX_DPI = 400

// Acrobat 툴바를 참고한 레이아웃. 읽기 전용 뷰어라 실제로 동작하는 건
// Index 토글/줌/페이지 이동/폭 맞춤/화면 맞춤/회전/페이지뷰/다중 창 검색/인쇄/전체화면뿐이고,
// 하이라이트/그리기/지우개/텍스트/번역/저장/설정은 지금은
// 아이콘만 있고 클릭해도 아직 아무 동작이 없다(추후 구현 예정).
export function Toolbar({ pageIndex, pageCount, dpi, onGoToPage, onZoom, onFitWidth, onFitPage, onRotate, pageView, onTogglePageView, onPrint, sidebarVisible, onToggleSidebar, onToggleSearch }: ToolbarProps) {
  const [page_input, set_page_input] = useState(String(pageIndex + 1))
  const [fullscreen, set_fullscreen] = useState(false)

  useEffect(() => { set_page_input(String(pageIndex + 1)) }, [pageIndex])

  function commit_page_input() {
    const n = parseInt(page_input, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= pageCount) onGoToPage(n - 1)
    else set_page_input(String(pageIndex + 1))
  }

  async function toggle_fullscreen() {
    const win = getCurrentWindow()
    const next = !fullscreen
    await win.setFullscreen(next)
    set_fullscreen(next)
  }

  return (
    <div className="pdf-toolbar">
      <div className="pdf-toolbar-group">
        <button className={`pdf-btn ${sidebarVisible ? 'active' : ''}`} title="Toggle Sidebar" onClick={onToggleSidebar}>
          <PanelLeft size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" title="Highlight">
          <Highlighter size={16} />
        </button>
        <ChevronDown size={11} className="pdf-toolbar-caret" />
        <button className="pdf-btn" title="Draw">
          <PenTool size={16} />
        </button>
        <ChevronDown size={11} className="pdf-toolbar-caret" />
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" title="Erase">
          <Eraser size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" title="Add Text">
          <Type size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" title="Translate">
          <Languages size={16} />
        </button>
      </div>

      <div className="pdf-toolbar-spacer" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" onClick={() => onZoom(Math.max(MIN_DPI, dpi - 20))} title="Zoom Out">
          <Minus size={16} />
        </button>
        <button className="pdf-btn" onClick={() => onZoom(Math.min(MAX_DPI, dpi + 20))} title="Zoom In">
          <Plus size={16} />
        </button>
        <button className="pdf-btn" onClick={onFitWidth} title="Fit Width">
          <UnfoldHorizontal size={16} />
        </button>
        <button className="pdf-btn" onClick={onFitPage} title="Fit Page">
          <Maximize2 size={16} />
        </button>

        <button className="pdf-btn" disabled={pageIndex <= 0} onClick={() => onGoToPage(pageIndex - 1)} title="Previous Page">
          <ChevronLeft size={16} />
        </button>
        <input
          className="pdf-page-input"
          value={page_input}
          onChange={(e) => set_page_input(e.target.value)}
          onBlur={commit_page_input}
          onKeyDown={(e) => { if (e.key === 'Enter') commit_page_input() }}
        />
        <span>of {pageCount}</span>
        <button className="pdf-btn" disabled={pageIndex >= pageCount - 1} onClick={() => onGoToPage(pageIndex + 1)} title="Next Page">
          <ChevronRight size={16} />
        </button>

        <button className="pdf-btn" onClick={onRotate} title="Rotate">
          <RotateCw size={16} />
        </button>
        <button className={`pdf-btn ${pageView === 'two' ? 'active' : ''}`} onClick={onTogglePageView} title="Page View">
          <Copy size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" onClick={onToggleSearch} title="Search">
          <Search size={16} />
        </button>
        <button className="pdf-btn" onClick={onPrint} title="Print">
          <Printer size={16} />
        </button>
        <button className="pdf-btn" title="Save">
          <Save size={16} />
        </button>
        <button className="pdf-btn" title="Save As">
          <SaveAll size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className={`pdf-btn ${fullscreen ? 'active' : ''}`} onClick={() => void toggle_fullscreen()} title="Fullscreen">
          <Maximize size={16} />
        </button>
        <button className="pdf-btn" title="Settings">
          <Settings size={16} />
        </button>
      </div>
    </div>
  )
}
