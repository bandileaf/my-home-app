import { useEffect, useRef, useState } from 'react'
import {
  PanelLeft, Highlighter, PenTool, Eraser, Type, ChevronDown,
  Minus, Plus, UnfoldHorizontal, Maximize2, ChevronLeft, ChevronRight, RotateCw, Copy,
  Combine, Brackets, Printer, Save, SaveAll, KeyRound, Maximize, Settings, StickyNote, EyeOff, Sparkles,
} from 'lucide-react'
import type { RangeState } from '../App.range'
import { MAX_DPI, MIN_DPI, PEN_PRESET_COLORS, PEN_WIDTHS, type HighlightColor, type MarkDisplay } from '../types'
import { useTestAction } from '../test_action'

const HIGHLIGHT_COLORS: { value: HighlightColor; hex: string }[] = [
  { value: 'yellow', hex: '#fde047' },
  { value: 'green', hex: '#4ade80' },
  { value: 'blue', hex: '#7dd3fc' },
  { value: 'pink', hex: '#f9a8d4' },
  { value: 'red', hex: '#ef4444' },
]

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
  lockedDoc: boolean
  keepLock: boolean
  onToggleKeepLock: () => void
  presentation: boolean
  onTogglePresentation: () => void
  sidebarVisible: boolean
  onToggleSidebar: () => void
  markDisplay: MarkDisplay
  onCycleMarkDisplay: () => void
  textModeOn: boolean
  onToggleTextMode: () => void
  mergeDisabled: boolean
  rangeState: RangeState
  onToggleRange: () => void
  onOpenMerge: () => void
  highlightModeOn: boolean
  onToggleHighlightMode: () => void
  highlightColor: HighlightColor
  onChangeHighlightColor: (c: HighlightColor) => void
  editMode: boolean
  onToggleEditMode: () => void
  eraseModeOn: boolean
  onToggleEraseMode: () => void
  drawModeOn: boolean
  onToggleDrawMode: () => void
  // A "#rrggbb" string straight from <input type="color">, not a fixed
  // enum — Windows' own color dialog already covers "a few basic colors"
  // plus any custom one, so there's no separate preset list to maintain.
  penColor: string
  onChangePenColor: (hex: string) => void
  penWidth: number
  onChangePenWidth: (w: number) => void
  aiPanelOpen: boolean
  onToggleAiPanel: () => void
  onOpenSettings: () => void
}


// Layout modeled on Acrobat's toolbar. Since this is a read-only viewer, the
// only things that actually work are: Index toggle/zoom/page navigation/fit
// width/fit page/rotate/page view/multi-tab search/print/save/presentation
// mode/Highlight/Erase/Draw/Add Text/Ask AI. Settings' own second entry point (a button in the
// ActivityBar) was removed earlier as a duplicate of this one; this button
// itself was briefly action-less too, until the AI connector's settings
// needed a home and this was revived to open that dialog.
const RANGE_BADGES: Partial<Record<RangeState, { text: string; color: string }>> = {
  'pick-a': { text: 'A', color: '#0b5cad' },
  'a-set': { text: 'B', color: '#b3470c' },
  'pick-b': { text: 'B', color: '#b3470c' },
  done: { text: '✓', color: '#1a7f37' },
}

export function Toolbar({ pageIndex, pageCount, dpi, onGoToPage, onZoom, fitWidthOn, onToggleFitWidth, fitPageOn, onToggleFitPage, onRotate, pageView, onTogglePageView, onPrint, onSave, saveDisabled, onSaveAs, lockedDoc, keepLock, onToggleKeepLock, presentation, onTogglePresentation, sidebarVisible, onToggleSidebar, markDisplay, onCycleMarkDisplay, textModeOn, onToggleTextMode, mergeDisabled, onOpenMerge, rangeState, onToggleRange, highlightModeOn, onToggleHighlightMode, highlightColor, onChangeHighlightColor, editMode, onToggleEditMode, eraseModeOn, onToggleEraseMode, drawModeOn, onToggleDrawMode, penColor, onChangePenColor, penWidth, onChangePenWidth, aiPanelOpen, onToggleAiPanel, onOpenSettings }: ToolbarProps) {
  const [page_input, set_page_input] = useState(String(pageIndex + 1))
  // Only the dropdown's open/closed state is local — color/edit mode/highlight
  // mode are controlled from App (it needs them when a drag-selection comes back from the Viewer).
  const [highlight_menu_open, set_highlight_menu_open] = useState(false)
  const [highlight_menu_pos, set_highlight_menu_pos] = useState<{ left: number; top: number } | null>(null)
  const highlight_ref = useRef<HTMLDivElement>(null)
  // Same pattern as the Highlight dropdown above, for Draw's color/width menu.
  const [draw_menu_open, set_draw_menu_open] = useState(false)
  const [draw_menu_pos, set_draw_menu_pos] = useState<{ left: number; top: number } | null>(null)
  const draw_ref = useRef<HTMLDivElement>(null)

  useEffect(() => { set_page_input(String(pageIndex + 1)) }, [pageIndex])

  useEffect(() => {
    if (!highlight_menu_open) return
    function on_pointer_down(e: MouseEvent) {
      if (highlight_ref.current && !highlight_ref.current.contains(e.target as Node)) set_highlight_menu_open(false)
    }
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') set_highlight_menu_open(false) }
    window.addEventListener('mousedown', on_pointer_down)
    window.addEventListener('keydown', on_key)
    return () => {
      window.removeEventListener('mousedown', on_pointer_down)
      window.removeEventListener('keydown', on_key)
    }
  }, [highlight_menu_open])

  function toggle_highlight_dropdown() {
    if (highlight_menu_open) {
      set_highlight_menu_open(false)
      return
    }
    const rect = highlight_ref.current?.getBoundingClientRect()
    if (rect) set_highlight_menu_pos({ left: rect.left, top: rect.bottom + 6 })
    set_highlight_menu_open(true)
  }

  useEffect(() => {
    if (!draw_menu_open) return
    function on_pointer_down(e: MouseEvent) {
      if (draw_ref.current && !draw_ref.current.contains(e.target as Node)) set_draw_menu_open(false)
    }
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') set_draw_menu_open(false) }
    window.addEventListener('mousedown', on_pointer_down)
    window.addEventListener('keydown', on_key)
    return () => {
      window.removeEventListener('mousedown', on_pointer_down)
      window.removeEventListener('keydown', on_key)
    }
  }, [draw_menu_open])

  function toggle_draw_dropdown() {
    if (draw_menu_open) {
      set_draw_menu_open(false)
      return
    }
    const rect = draw_ref.current?.getBoundingClientRect()
    if (rect) set_draw_menu_pos({ left: rect.left, top: rect.bottom + 6 })
    set_draw_menu_open(true)
  }

  // Lets the pdf-test agent (no click/drag capability) exercise these same
  // two buttons through the test-control server (POST /test-action) — it
  // calls the exact functions the real buttons call below, nothing simulated
  // separately.
  useTestAction('HIGHLIGHT_DROPDOWN_TOGGLE', toggle_highlight_dropdown)
  useTestAction('HIGHLIGHT_MODE_TOGGLE', onToggleHighlightMode)
  useTestAction('HIGHLIGHT_EDIT_MODE_TOGGLE', onToggleEditMode)
  useTestAction('ERASE_MODE_TOGGLE', onToggleEraseMode)
  useTestAction('DRAW_DROPDOWN_TOGGLE', toggle_draw_dropdown)
  useTestAction('DRAW_MODE_TOGGLE', onToggleDrawMode)
  useTestAction('AI_PANEL_TOGGLE', onToggleAiPanel)
  useTestAction('SIDEBAR_TOGGLE', onToggleSidebar)
  useTestAction('SETTINGS_OPEN', onOpenSettings)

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
        <div className="pdf-toolbar-dropdown" ref={highlight_ref}>
          <button
            className={`pdf-btn ${highlightModeOn ? 'active' : ''}`}
            onClick={onToggleHighlightMode}
            title="Highlight (drag over text on the page)"
          >
            <Highlighter size={16} />
          </button>
          <ChevronDown
            size={11}
            className="pdf-toolbar-caret"
            style={{ cursor: 'pointer' }}
            onClick={toggle_highlight_dropdown}
          />
          {highlight_menu_open && highlight_menu_pos && (
            <div className="pdf-highlight-menu" style={{ left: highlight_menu_pos.left, top: highlight_menu_pos.top }}>
              <div className="pdf-highlight-menu-title">Color</div>
              <div className="pdf-highlight-colors">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.value}
                    className={`pdf-highlight-swatch ${highlightColor === c.value ? 'selected' : ''}`}
                    style={{ background: c.hex }}
                    onClick={() => onChangeHighlightColor(c.value)}
                    title={c.value}
                  />
                ))}
              </div>
              <div className="pdf-highlight-menu-sep" />
              <label className="pdf-highlight-menu-row">
                <span>Edit mode</span>
                <span
                  className={`pdf-switch ${editMode ? 'on' : ''}`}
                  role="switch"
                  aria-checked={editMode}
                  onClick={onToggleEditMode}
                >
                  <span className="pdf-switch-knob" />
                </span>
              </label>
            </div>
          )}
        </div>
        <div className="pdf-toolbar-dropdown" ref={draw_ref}>
          <button
            className={`pdf-btn ${drawModeOn ? 'active' : ''}`}
            onClick={onToggleDrawMode}
            title="Draw (drag to draw freehand on the page)"
          >
            <PenTool size={16} />
          </button>
          <ChevronDown
            size={11}
            className="pdf-toolbar-caret"
            style={{ cursor: 'pointer' }}
            onClick={toggle_draw_dropdown}
          />
          {draw_menu_open && draw_menu_pos && (
            <div className="pdf-highlight-menu" style={{ left: draw_menu_pos.left, top: draw_menu_pos.top }}>
              <div className="pdf-highlight-menu-title">Color</div>
              <div className="pdf-pen-colors">
                {PEN_PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    className={`pdf-pen-color-swatch ${penColor === hex ? 'selected' : ''}`}
                    style={{ background: hex }}
                    onClick={() => onChangePenColor(hex)}
                    title={hex}
                  />
                ))}
                {/* After the 5 presets, a real <input type="color"> — on
                    WebView2/Chromium this opens Windows' own system color
                    picker dialog (basic-colors grid + "Define Custom
                    Colors" RGB/HSL sliders) for anything not in the list
                    above, rather than a custom picker built from scratch. */}
                <input
                  type="color"
                  className={`pdf-pen-color-input ${PEN_PRESET_COLORS.includes(penColor) ? '' : 'selected'}`}
                  value={penColor}
                  onChange={(e) => onChangePenColor(e.target.value)}
                  title="Custom color"
                />
              </div>
              <div className="pdf-highlight-menu-sep" />
              <div className="pdf-highlight-menu-title">Width</div>
              <div className="pdf-pen-widths">
                {PEN_WIDTHS.map((w) => (
                  <button
                    key={w}
                    className={`pdf-pen-width-btn ${penWidth === w ? 'selected' : ''}`}
                    onClick={() => onChangePenWidth(w)}
                    title={`${w}pt`}
                  >
                    <span className="pdf-pen-width-dot" style={{ width: Math.min(28, 4 + w * 2), height: Math.min(28, 4 + w * 2) }} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button
          className={`pdf-btn ${eraseModeOn ? 'active' : ''}`}
          onClick={onToggleEraseMode}
          title="Erase (click a highlight to remove it)"
        >
          <Eraser size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className={`pdf-btn ${textModeOn ? 'active' : ''}`} data-testid="toggle-text-mode" onClick={onToggleTextMode} title="Add Text (click on the page)">
          <Type size={16} />
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button
          className={`pdf-btn ${markDisplay !== 'hidden' ? 'active' : ''}`}
          onClick={onCycleMarkDisplay}
          title={MARK_DISPLAY_TITLES[markDisplay]}
        >
          {markDisplay === 'hidden' ? <EyeOff size={16} /> : <StickyNote size={16} fill={markDisplay === 'expanded' ? 'currentColor' : 'none'} />}
        </button>
      </div>
      <span className="pdf-toolbar-sep" />

      <div className="pdf-toolbar-group">
        <button className="pdf-btn" data-testid="open-merge" disabled={mergeDisabled} onClick={onOpenMerge} title="Merge PDFs">
          <Combine size={16} />
        </button>
        <button className={`pdf-btn pdf-range-btn ${rangeState === 'pick-a' || rangeState === 'pick-b' ? 'active' : ''}`} data-testid="toggle-range-mark" onClick={onToggleRange} title="Range marks (A → B): select text across pages, then Ctrl+C">
          <Brackets size={16} />
          {RANGE_BADGES[rangeState] && <span className="pdf-range-badge" style={{ background: RANGE_BADGES[rangeState]?.color }}>{RANGE_BADGES[rangeState]?.text}</span>}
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
        <button className="pdf-btn" onClick={onPrint} title="Print">
          <Printer size={16} />
        </button>
        {lockedDoc && (
          <button
            data-testid="toggle-keep-password"
            className={`pdf-btn ${keepLock ? 'active' : ''}`}
            aria-pressed={keepLock}
            onClick={onToggleKeepLock}
            title={keepLock ? 'Save and Save As keep the password (click to remove it)' : 'Save and Save As remove the password (click to keep it)'}
          >
            <KeyRound size={16} />
          </button>
        )}
        <button className="pdf-btn" onClick={onSave} disabled={saveDisabled} title="Save">
          <Save size={16} />
        </button>
        <button className="pdf-btn" onClick={onSaveAs} title="Save As">
          <SaveAll size={16} />
        </button>
        <button className={`pdf-btn ${aiPanelOpen ? 'active' : ''}`} onClick={onToggleAiPanel} title="Ask AI">
          <Sparkles size={16} />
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
