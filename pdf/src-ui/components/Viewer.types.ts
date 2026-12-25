import type { AnnotationInfo, HighlightColor, MarkDisplay, PageLink, PageSize, TextBoxInfo, TextEdit } from '../types'
import type { RangeMarks, RangeMode } from '../App.range'

// Coordinates for actions like adding a sticky note that need to know "where
// on the page was right-clicked" — u/v are a fraction (0..1, top-left origin)
// within that page's rendered image, and converting to real PDF coordinates
// (including inverting rotation) is the caller's (App's) job.
export interface PageContextInfo {
  pageIndex: number
  u: number
  v: number
  clientX: number
  clientY: number
  pageRight: number
  // If that page had already been rendered at the moment of the right-click,
  // its PNG data URL — used by "Save Image As"/"Copy Image". Null if it was still loading.
  imageDataUrl: string | null
}

// A completed highlight drag — u/v are fractions (0..1, top-left origin)
// within the page's rendered image, same convention as PageContextInfo —
// converting to real PDF coordinates (unrotating + flipping to bottom-left
// origin) is the caller's (App's) job.
export interface HighlightSelection {
  pageIndex: number
  u1: number
  v1: number
  u2: number
  v2: number
}

// A completed Pencil-tool drag — points are u/v fractions (0..1, top-left
// origin) within the page's rendered image, same convention as
// HighlightSelection/PageContextInfo. Unlike a highlight's two corners this
// is every point sampled along the stroke, in drag order, since it draws a
// freehand line rather than a rectangle.
export interface DrawingSelection {
  pageIndex: number
  points: { u: number; v: number }[]
}

export interface ViewerProps {
  path: string
  pageCount: number
  pageSize: PageSize | null
  dpi: number
  onZoom: (dpi: number) => void
  linkKey: string
  copyKey: string
  rotation: number
  pageView: 'single' | 'two'
  presentation: boolean
  pageIndex: number
  scrollEpoch: number
  refreshToken: number
  annotations: AnnotationInfo[]
  markDisplay: MarkDisplay
  highlightMode: boolean
  highlightColor: HighlightColor
  // Edit mode: shows a dashed outline around every highlight already on the
  // page, lets clicking one select it (bold outline), and Delete removes
  // whichever one is selected.
  editMode: boolean
  // Erase mode: shares edit mode's dashed-outline overlay (so there's
  // something to click), but clicking one deletes it immediately instead
  // of selecting it. A click that misses every outline falls through to
  // onEraseClick instead (handle_erase_click below) — the page itself may
  // still have vector ink with no outline to show (see delete_object_at's
  // doc comment in core), and a direct click there is still deliberate.
  eraseMode: boolean
  // Pencil tool: drag anywhere on the page to draw a freehand stroke.
  drawMode: boolean
  textMode: boolean
  textBoxes: TextBoxInfo[]
  textEdit: TextEdit | null
  onTextPageClick: (info: PageContextInfo) => void
  onTextBoxClick: (id: number) => void
  onTextEditChange: (patch: Partial<TextEdit>) => void
  onTextEditDelete: () => void
  penColor: string
  penWidth: number
  onPageChange: (index: number) => void
  onViewportSize: (size: { width: number; height: number }) => void
  onPageContextMenu: (info: PageContextInfo) => void
  onLinkClick: (link: PageLink) => void
  onCopyText: (text: string) => void
  onCopyMode: (on: boolean) => void
  rangeMarks: RangeMarks
  rangeMode: RangeMode
  onRangeClick: (pageIndex: number, x: number, y: number) => void
  onMarkDoubleClick: (annotation: AnnotationInfo, clientX: number, clientY: number) => void
  onHighlight: (selection: HighlightSelection) => void
  onDraw: (selection: DrawingSelection) => void
  onDeleteHighlight: (pageIndex: number, highlightIndex: number) => void
  onEraseClick: (pageIndex: number, xPt: number, yPt: number) => void
  error: string | null
}
