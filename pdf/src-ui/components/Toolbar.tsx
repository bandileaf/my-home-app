import { useEffect, useState } from 'react'
import {
  PanelLeft, Highlighter, PenTool, Eraser, Type, Languages, ChevronDown,
  Minus, Plus, UnfoldHorizontal, Maximize2, ChevronLeft, ChevronRight, RotateCw, Copy,
  Search, Printer, Save, SaveAll, Maximize, Settings, StickyNote, EyeOff,
} from 'lucide-react'
import type { MarkDisplay } from '../types'

// Governs sticky notes ("post-it") only — bookmark icons always show and
// aren't affected by this.
const MARK_DISPLAY_TITLES: Record<MarkDisplay, string> = {
  expanded: 'Sticky Notes: Expanded (click for icon only)',
  icon: 'Sticky Notes: Icon Only (click to hide)',
  hidden: 'Sticky Notes: Hidden (click to expand)',
}

interface ToolbarProps {
  pageIndex: number
  pageCount: number
  dpi: number
  onGoToPage: (index: number) => void
  onZoom: (dpi: number) => void
  fitWidthOn: boolean
  onToggleFitWidth: () => void
  fitPageOn: boolean
  onToggleFitPage: () => void
  onRotate: () => void
  pageView: 'single' | 'two'
  onTogglePageView: () => void
  onPrint: () => void
  onSave: () => void
  saveDisabled: boolean
  onSaveAs: () => void
  presentation: boolean
  onTogglePresentation: () => void
  sidebarVisible: boolean
  onToggleSidebar: () => void
  onToggleSearch: () => void
  markDisplay: MarkDisplay
  onCycleMarkDisplay: () => void
  onOpenSettings: () => void
}

const MIN_DPI = 40
const MAX_DPI = 400

// Layout modeled on Acrobat's toolbar. Since this is a read-only viewer, the
// only things that actually work are: Index toggle/zoom/page navigation/fit
// width/fit page/rotate/page view/multi-tab search/print/save/presentation
// mode/Settings. Highlight/Draw/Erase/Add Text/Translate are icon-only for
// now and do nothing when clicked (planned for later).
export function Toolbar({ pageIndex, pageCount, dpi, onGoToPage, onZoom, fitWidthOn, onToggleFitWidth, fitPageOn, onToggleFitPage, onRotate, pageView, onTogglePageView, onPrint, onSave, saveDisabled, onSaveAs, presentation, onTogglePresentation, sidebarVisible, onToggleSidebar, onToggleSearch, markDisplay, onCycleMarkDisplay, onOpenSettings }: ToolbarProps) {
  const [page_input, set_page_input] = useState(String(pageIndex + 1))

  useEffect(() => { set_page_input(String(pageIndex + 1)) }, [pageIndex])

  function commit_page_input() {
    const n = parseInt(page_input, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= pageCount) onGoToPage(n - 1)
    else set_page_input(String(pageIndex + 1))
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
        <button
          className={`pdf-btn ${markDisplay !== 'hidden' ? 'active' : ''}`}
          onClick={onCycleMarkDisplay}
          title={MARK_DISPLAY_TITLES[markDisplay]}
        >
          {markDisplay === 'hidden' ? <EyeOff size={16} /> : <StickyNote size={16} fill={markDisplay === 'expanded' ? 'currentColor' : 'none'} />}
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
        <button className={`pdf-btn ${fitWidthOn ? 'active' : ''}`} onClick={onToggleFitWidth} title="Fit Width">
          <UnfoldHorizontal size={16} />
        </button>
        <button className={`pdf-btn ${fitPageOn ? 'active' : ''}`} onClick={onToggleFitPage} title="Fit Page">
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
        <button className="pdf-btn" onClick={onSave} disabled={saveDisabled} title="Save">
          <Save size={16} />
        </button>
        <button className="pdf-btn" onClick={onSaveAs} title="Save As">
          <SaveAll size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className={`pdf-btn ${presentation ? 'active' : ''}`} onClick={onTogglePresentation} title="Presentation Mode">
          <Maximize size={16} />
        </button>
        <button className="pdf-btn" onClick={onOpenSettings} title="Settings">
          <Settings size={16} />
        </button>
      </div>
    </div>
  )
}
