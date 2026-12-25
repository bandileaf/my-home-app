export interface Metadata {
  title: string | null
  author: string | null
  pageCount: number
}

export interface PageSize {
  width: number
  height: number
}

export interface SearchOptions {
  matchCase: boolean
  wholeWord: boolean
  useRegex: boolean
}

export type SearchScope = 'current' | 'all'

export interface LineMatch {
  snippet: string
  highlightStart: number
  highlightEnd: number
}

export interface SearchMatch {
  pageIndex: number
  matches: LineMatch[]
}

export interface DocumentSearchResult {
  path: string
  matches: SearchMatch[]
}

export interface OutlineNode {
  title: string
  pageIndex: number | null
  children: OutlineNode[]
}

export interface RecentFile {
  path: string
  name: string
  openedAt: number
}

export interface AnnotationInfo {
  pageIndex: number
  annotationIndex: number
  kind: 'bookmark' | 'note'
  text: string
  // The icon's own square bounds (left/bottom corner), in that page's own
  // (rotation-independent) PDF point coordinates.
  xPt: number
  yPt: number
  // Unix seconds the annotation was created at — null for one some other tool
  // made without a /CreationDate.
  createdAt: number | null
}

// A highlight's combined bounding box, in that page's own (rotation-
// independent) PDF point coordinates — highlightIndex is only valid against
// the same list_highlights call it came from (every later highlight on that
// page shifts down by one after a delete).
export interface HighlightInfo {
  pageIndex: number
  highlightIndex: number
  leftPt: number
  bottomPt: number
  rightPt: number
  topPt: number
  // Only set for a sidecar-backed entry merged in when meta_all_record is
  // on — a legacy pdfium-scanned entry never tracked its color, since
  // pdfium already bakes the real fill/stroke into the page bitmap.
  color?: [number, number, number]
}

// A sidecar-backed highlight/stroke's full detail (not just a bbox, unlike
// HighlightInfo) — fetched unconditionally so it can be drawn on top of the
// plain page bitmap, since pdfium never gets a chance to bake its appearance
// in the way it does for a legacy highlight/stroke.
export interface MetaMarkInfo {
  pageIndex: number
  kind: 'highlight' | 'drawing'
  rects: [number, number, number, number][]
  points: [number, number][]
  color: [number, number, number]
  widthPt: number | null
}

// How mark/note markers show up on the page: 'expanded' draws the icon plus
// its text right there, 'icon' draws just the icon (hover for the text), and
// 'hidden' draws neither.
export type MarkDisplay = 'expanded' | 'icon' | 'hidden'

// The zoom a newly opened document starts at.
export type DefaultZoomMode = 'fitWidth' | 'fitPage' | 'original'

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'red'

export const HIGHLIGHT_COLOR_RGB: Record<HighlightColor, [number, number, number]> = {
  yellow: [253, 224, 71], green: [74, 222, 128], blue: [125, 211, 252], pink: [249, 168, 212], red: [239, 68, 68],
}

// Draw's color is a plain "#rrggbb" string throughout (what both a preset
// button and <input type="color"> produce) — this just parses it for the
// backend, which wants plain RGB.
export function hex_to_rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// Five basic preset colors shown up front, with a native <input
// type="color"> (Windows' own system color picker) right after them for
// anything else.
export const PEN_PRESET_COLORS: string[] = ['#1a1a1a', '#ef4444', '#2563eb', '#16a34a', '#f59e0b']

// PDF points — same unit add_drawing's width_pt expects. Six choices, thin
// to thick, previewed as proportionally-sized dots rather than a label.
export const PEN_WIDTHS: number[] = [1, 2, 3, 5, 8, 12]

// The Sticky Notes/Bookmarks panels' own sort order.
export type AnnotationSort = 'page' | 'time'

export interface ActivityBarItem {
  kind: string
  visible: boolean
}

// Converts a screen fraction (u/v, 0..1, top-left origin, as rendered after
// rotation) back to that same fraction in the page's own unrotated space —
// shared by every place that turns a click/drag on the rendered page image
// into real PDF coordinates (bookmarks, notes, highlight drag selection, and
// the highlight-mode text-hover cursor).
export function unrotate_fraction(u: number, v: number, rotation: number): { u0: number; v0: number } {
  switch (rotation) {
    case 90: return { u0: v, v0: 1 - u }
    case 180: return { u0: 1 - u, v0: 1 - v }
    case 270: return { u0: 1 - v, v0: u }
    default: return { u0: u, v0: v }
  }
}

// Turns a drag's two screen-fraction corners into that page's own PDF
// point bounds (left/bottom/right/top) — shared by App's handle_highlight_selection
// (the final, on-mouse-up backend call) and Viewer's highlight_preview_boxes
// (the live, per-mouse-move drag preview), so both agree on exactly the same
// rect for exactly the same drag.
export function drag_to_page_bounds(
  u1: number, v1: number, u2: number, v2: number, rotation: number, pageSize: PageSize,
): { left: number; right: number; top: number; bottom: number } {
  const a = unrotate_fraction(u1, v1, rotation)
  const b = unrotate_fraction(u2, v2, rotation)
  return {
    left: Math.min(a.u0, b.u0) * pageSize.width,
    right: Math.max(a.u0, b.u0) * pageSize.width,
    top: pageSize.height * (1 - Math.min(a.v0, b.v0)),
    bottom: pageSize.height * (1 - Math.max(a.v0, b.v0)),
  }
}

// Same per-point conversion drag_to_page_bounds does for a drag's two
// corners, but for one point — the Pencil tool needs every sampled point
// along a freehand stroke converted this way, not just two corners.
export function fraction_to_page_point(
  u: number, v: number, rotation: number, pageSize: PageSize,
): { x: number; y: number } {
  const { u0, v0 } = unrotate_fraction(u, v, rotation)
  return { x: u0 * pageSize.width, y: pageSize.height * (1 - v0) }
}

export interface TextBoxInfo {
  id: number
  pageIndex: number
  leftPt: number
  topPt: number
  text: string
  sizePt: number
  color: [number, number, number]
}

export interface TextEdit {
  id: number | null
  pageIndex: number
  leftPt: number
  topPt: number
  text: string
  sizePt: number
  color: [number, number, number]
  dirty: boolean
}

export interface TextStyle {
  sizePt: number
  color: [number, number, number]
}

export const TEXT_COLORS: [number, number, number][] = [
  [0, 0, 0], [107, 114, 128], [220, 38, 38], [234, 88, 12], [202, 138, 4], [22, 163, 74],
  [13, 148, 136], [37, 99, 235], [147, 51, 234], [219, 39, 119], [120, 53, 15], [255, 255, 255],
]
export const TEXT_SIZE_MIN = 6
export const TEXT_SIZE_MAX = 96
export const TEXT_LINE_HEIGHT = 1.33

export function rotate_fraction(u0: number, v0: number, rotation: number): { u: number; v: number } {
  switch (rotation) {
    case 90: return { u: 1 - v0, v: u0 }
    case 180: return { u: 1 - u0, v: 1 - v0 }
    case 270: return { u: v0, v: 1 - u0 }
    default: return { u: u0, v: v0 }
  }
}
export const MIN_DPI = 40
export const MAX_DPI = 400
export const WHEEL_ZOOM_FACTOR = 1.1
export interface PageLink {
  rect: [number, number, number, number]
  pageIndex: number | null
  uri: string | null
}
