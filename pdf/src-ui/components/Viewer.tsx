import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Bookmark, StickyNote } from 'lucide-react'
import {
  HIGHLIGHT_COLOR_RGB, MAX_DPI, MIN_DPI, WHEEL_ZOOM_FACTOR, unrotate_fraction, fraction_to_page_point,
  type AnnotationInfo, type HighlightColor, type HighlightInfo, type MarkDisplay, type MetaMarkInfo, type PageLink, type PageSize, type TextBoxInfo, type TextEdit,
} from '../types'
import { TextBoxLayer } from './TextBoxLayer'
import { is_editable_target } from '../keys'
import { RangeMarkLayer } from './RangeMarkLayer'
import type { RangeMarks, RangeMode } from '../App.range'

// Mirrors core's STICKY_NOTE_SIZE (pdf/core/src/document.rs) — the square
// footprint pdfium would have drawn its (now hidden) default icon in. Used
// only to find that footprint's center; the icon we draw there is rendered
// larger (MARK_ICON_DISPLAY_SCALE) for visibility, independent of this size.
const MARK_ICON_SIZE_PT = 18
const MARK_ICON_DISPLAY_SCALE = 2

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

interface ViewerProps {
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

const PAGE_GAP = 16
const WINDOW = 3 // only this many rows before/after the current one are actually rendered (virtual scroll)

// Continuous-scroll viewer where scrolling down with the mouse wheel flows
// into the next page, like Adobe Acrobat. To hold up on thousand-page
// documents, only the rows around the currently visible one are actually
// rendered, with the rest just taking up space as margin divs above/below
// (assumes most PDFs use the same size for every page, reusing page 0's
// size). When pageView === 'two', the only difference is placing two pages
// side by side per row — everything else (virtual scroll/cache/jump logic) follows the exact same code path as single-page.
export function Viewer({ path, pageCount, pageSize, dpi, onZoom, linkKey, copyKey, rotation, pageView, presentation, pageIndex, scrollEpoch, refreshToken, annotations, markDisplay, highlightMode, highlightColor, editMode, eraseMode, drawMode, textMode, textBoxes, textEdit, onTextPageClick, onTextBoxClick, onTextEditChange, onTextEditDelete, penColor, penWidth, onPageChange, onViewportSize, onPageContextMenu, onLinkClick, onCopyText, onCopyMode, rangeMarks, rangeMode, onRangeClick, onMarkDoubleClick, onHighlight, onDraw, onDeleteHighlight, onEraseClick, error }: ViewerProps) {
  const container_ref = useRef<HTMLDivElement>(null)
  const [center, set_center] = useState(pageIndex)
  // In-progress highlight drag (highlightMode only) — u/v fractions within
  // the page image that was dragged on, same coordinate convention as
  // PageContextInfo/HighlightSelection.
  const [drag_select, set_drag_select] = useState<{ pageIndex: number; u1: number; v1: number; u2: number; v2: number } | null>(null)
  // In-progress Pencil drag (drawMode only) — every point sampled so far,
  // same u/v convention as drag_select. Grows on every mousemove rather
  // than just tracking two corners, since the live preview needs the whole
  // freehand shape, not a rectangle.
  const [draw_path, set_draw_path] = useState<{ pageIndex: number; points: { u: number; v: number }[] } | null>(null)
  // Each page's text line rects (left, bottom, right, top; PDF points),
  // fetched lazily the first time highlight mode hovers that page — lets the
  // cursor switch to an I-beam over real text without a round-trip per move.
  const [text_rects, set_text_rects] = useState<Record<number, [number, number, number, number][]>>({})
  const text_rects_pending_ref = useRef<Set<number>>(new Set())
  const [hover_state, set_hover_state] = useState<{ pageIndex: number; overText: boolean } | null>(null)
  const [page_links, set_page_links] = useState<Record<number, PageLink[]>>({})
  const links_pending_ref = useRef<Set<number>>(new Set())
  const link_down_ref = useRef<{ x: number; y: number } | null>(null)
  const [link_hover, set_link_hover] = useState<{ pageIndex: number } | null>(null)
  const [ctrl_down, set_ctrl_down] = useState(false)
  const [alt_down, set_alt_down] = useState(false)
  const [copy_drag, set_copy_drag] = useState<{ pageIndex: number } | null>(null)
  const [copy_sel, set_copy_sel] = useState<{ pageIndex: number; rects: [number, number, number, number][] } | null>(null)
  const [hl_flow, set_hl_flow] = useState<{ pageIndex: number; rects: [number, number, number, number][] } | null>(null)

  useEffect(() => {
    function on_key(e: KeyboardEvent) {
      if (is_editable_target(e.target)) return
      const pressed = e.type === 'keydown'
      if (e.code === copyKey) {
        if (e.key === 'Alt') e.preventDefault()
        set_alt_down(pressed)
      }
      if (e.code === linkKey) {
        if (e.key === 'Alt') e.preventDefault()
        set_ctrl_down(pressed)
      }
    }
    function on_blur() { set_ctrl_down(false); set_alt_down(false) }
    window.addEventListener('keydown', on_key)
    window.addEventListener('keyup', on_key)
    window.addEventListener('blur', on_blur)
    return () => {
      window.removeEventListener('keydown', on_key)
      window.removeEventListener('keyup', on_key)
      window.removeEventListener('blur', on_blur)
    }
  }, [linkKey, copyKey])
  // Edit mode's dashed-outline overlay — each page's existing highlights,
  // fetched lazily the first time it's visible while editMode is on.
  // Indices are only valid against the fetch they came from, so any add/
  // delete (refreshToken) invalidates the whole cache rather than patching it.
  // Keyed "pageIndex:refreshToken" rather than just pageIndex — an add/delete
  // bumps refreshToken, and keying on it (same idea as fresh_key_ref's
  // "index:dpi:rotation") guarantees a fresh fetch instead of racing the
  // separate "clear the cache" effect: that reset and this fetch both fire
  // from the same refreshToken change, so the fetch's closure could still
  // see the pre-clear cache and skip re-fetching a page that had, say, a
  // stale empty list cached from before the addition.
  const [highlights, set_highlights] = useState<Record<string, HighlightInfo[]>>({})
  const highlights_pending_ref = useRef<Set<string>>(new Set())
  const [selected_highlight, set_selected_highlight] = useState<{ pageIndex: number; highlightIndex: number } | null>(null)
  // Sidecar-backed highlights/strokes (meta_all_record) — unlike `highlights`
  // above, fetched unconditionally (every page, regardless of edit/erase
  // mode) since this is what actually draws their fill/stroke on screen; a
  // legacy one needs no such thing, pdfium already baked it into the page
  // bitmap. Same "keyed by refreshToken" cache-invalidation idea as highlights.
  const [meta_marks, set_meta_marks] = useState<Record<string, MetaMarkInfo[]>>({})
  const meta_marks_pending_ref = useRef<Set<string>>(new Set())
  const [images, set_images] = useState<Record<number, string>>({})
  const fresh_key_ref = useRef<Record<number, string>>({})
  const loading_ref = useRef<Set<string>>(new Set())
  const retry_ref = useRef<Record<number, number>>({})
  // Pages that failed to render 3 times in a row — shown with an explicit
  // "failed, tap to retry" placeholder instead of a spinner stuck forever.
  const [failed, set_failed] = useState<Set<number>>(new Set())
  const [pannable, set_pannable] = useState(false)
  const [dragging, set_dragging] = useState(false)
  const drag_ref = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null)
  // Marks the user clicked to pin expanded while markDisplay === 'icon' (keyed
  // "pageIndex-annotationIndex") — cleared when the document changes.
  const [pinned_marks, set_pinned_marks] = useState<Set<string>>(new Set())

  const swapped = rotation === 90 || rotation === 270
  const page_h = pageSize ? ((swapped ? pageSize.width : pageSize.height) * dpi) / 72 : 0
  const page_w = pageSize ? ((swapped ? pageSize.height : pageSize.width) * dpi) / 72 : 0
  const row_h = page_h + PAGE_GAP

  const pages_per_row = pageView === 'two' ? 2 : 1
  const row_count = Math.max(1, Math.ceil(pageCount / pages_per_row))
  const center_row = Math.floor(center / pages_per_row)
  const row_start = Math.max(0, center_row - WINDOW)
  const row_end = Math.min(row_count - 1, center_row + WINDOW)
  const render_start = presentation ? center_row : row_start
  const render_end = presentation ? center_row : row_end

  function check_overflow() {
    const el = container_ref.current
    if (!el) return
    set_pannable(el.scrollWidth > el.clientWidth + 1)
  }

  // Reports the actual viewport size to the parent (for Fit Width/Fit Page
  // calculations), and re-checks "is the zoomed-in page overflowing" whenever
  // the viewport size changes too.
  useEffect(() => {
    const el = container_ref.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) onViewportSize({ width: rect.width, height: rect.height })
      check_overflow()
    })
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const el = container_ref.current
    if (!el || presentation) return
    function on_wheel(e: WheelEvent) {
      if (!e.ctrlKey) return
      e.preventDefault()
      const factor = e.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR
      const next = Math.round(Math.min(MAX_DPI, Math.max(MIN_DPI, dpi * factor)))
      if (next !== dpi) onZoom(next)
    }
    el.addEventListener('wheel', on_wheel, { passive: false })
    return () => el.removeEventListener('wheel', on_wheel)
  }, [dpi, onZoom, presentation])

  // Re-checks overflow whenever zoom/rotation/page view changes a row's size.
  useEffect(() => { check_overflow() }, [page_w, page_h, pages_per_row])

  // Dragging to pan is only available while overflowing with the hand cursor
  // (pannable) — and never while a highlight drag is starting on the same
  // mousedown, or while clicking an edit-mode highlight outline to select
  // it (handle_highlight_mouse_down and the outline's own onMouseDown below
  // no longer stop propagation to get here, since that also blocked
  // Toolbar's own window-level outside-click listener from closing its
  // dropdown — so this is where that conflict gets guarded against instead).
  function handle_mouse_down(e: React.MouseEvent) {
    if (highlightMode || drawMode || eraseMode || textMode || copy_active || !pannable || e.button !== 0) return
    if ((e.target as HTMLElement).closest('.pdf-highlight-outline')) return
    const el = container_ref.current
    if (!el) return
    e.preventDefault()
    drag_ref.current = { startX: e.clientX, startY: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop }
    set_dragging(true)
  }

  useEffect(() => {
    if (!dragging) return
    function on_move(e: MouseEvent) {
      const el = container_ref.current
      const drag = drag_ref.current
      if (!el || !drag) return
      el.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX)
      el.scrollTop = drag.scrollTop - (e.clientY - drag.startY)
    }
    function on_up() { set_dragging(false); drag_ref.current = null }
    document.addEventListener('mousemove', on_move)
    document.addEventListener('mouseup', on_up)
    return () => {
      document.removeEventListener('mousemove', on_move)
      document.removeEventListener('mouseup', on_up)
    }
  }, [dragging])

  // Only wipe the cache fully when the document changes. Zoom/rotation
  // deliberately don't clear it — we keep showing the previously fetched
  // (different-resolution) image stretched to the new size, quietly refetch
  // at the new resolution in the background, and swap in only what changed.
  // That way mashing the zoom buttons doesn't flash an empty "Loading..." box each time.
  useEffect(() => {
    set_images({}); fresh_key_ref.current = {}; loading_ref.current.clear(); set_pinned_marks(new Set())
    retry_ref.current = {}; set_failed(new Set())
    set_text_rects({}); text_rects_pending_ref.current.clear(); set_hover_state(null)
    set_highlights({}); highlights_pending_ref.current.clear(); set_selected_highlight(null)
    set_meta_marks({}); meta_marks_pending_ref.current.clear()
  }, [path])

  // When the document's content changes (e.g. a sticky note was saved), just
  // invalidate the cache so we don't mistakenly think "dpi/rotation are the
  // same, no need to refetch" (the actual refetch happens because the
  // ensure_loaded effect below has refreshToken in its deps). Highlights'
  // own cache doesn't need clearing here — it's keyed by refreshToken itself
  // (see the comment on its declaration) — but the current selection does,
  // since an add/delete shifts every later highlight_index on that page, so
  // a stale selection could point at the wrong one (or the one just deleted).
  useEffect(() => {
    fresh_key_ref.current = {}
    set_selected_highlight(null)
  }, [refreshToken])

  // Leaving edit mode drops the selection so it doesn't silently come back bold on re-entry.
  useEffect(() => { if (!editMode) set_selected_highlight(null) }, [editMode])

  // Only force-scrolls to the top of the page on an explicit jump (page entry/
  // outline/search click — scrollEpoch incrementing). row_h is deliberately
  // left out of the deps — otherwise every row_h change from zoom/rotation
  // would snap back to the top of the page and lose your place (the effect
  // right below handles that case by preserving the ratio instead).
  useEffect(() => {
    const el = container_ref.current
    if (!el || row_h === 0) return
    if (!presentation) el.scrollTop = Math.floor(pageIndex / pages_per_row) * row_h
    set_center(pageIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollEpoch])

  // When zoom/rotation changes the row height (row_h), only preserve the
  // "ratio" of the current scroll position (so it doesn't snap to the top of the page).
  const prev_row_h_ref = useRef(row_h)
  useEffect(() => {
    const el = container_ref.current
    const prev = prev_row_h_ref.current
    if (el && prev > 0 && row_h > 0 && prev !== row_h) {
      el.scrollTop = el.scrollTop * (row_h / prev)
    }
    prev_row_h_ref.current = row_h
  }, [row_h])

  // Toggling single/two-page view changes the row layout, so instead of
  // preserving the ratio, re-align scroll to the row containing the current page.
  useEffect(() => {
    const el = container_ref.current
    if (!el || row_h === 0 || presentation) return
    el.scrollTop = Math.floor(center / pages_per_row) * row_h
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageView])

  // A failed render_page (e.g. a transient pdfium hiccup) used to leave the
  // page silently stuck on "Loading..." forever — the surrounding effect
  // only re-triggers ensure_loaded when scroll/zoom/rotation changes, so if
  // the user doesn't touch anything after a failure, nothing ever retries.
  // Now it retries a few times on its own, then shows an explicit
  // failed state with a manual retry button instead of an endless spinner.
  function ensure_loaded(index: number) {
    if (index < 0 || index >= pageCount) return
    const key = `${dpi}:${rotation}`
    const load_key = `${index}:${key}`
    if (fresh_key_ref.current[index] === key || loading_ref.current.has(load_key)) return
    loading_ref.current.add(load_key)
    invoke<string>('render_page', { path, pageIndex: index, dpi, rotation })
      .then((b64) => {
        fresh_key_ref.current[index] = key
        retry_ref.current[index] = 0
        set_failed((prev) => (prev.has(index) ? (() => { const next = new Set(prev); next.delete(index); return next })() : prev))
        set_images((prev) => ({ ...prev, [index]: `data:image/png;base64,${b64}` }))
      })
      .catch(() => {
        const attempts = (retry_ref.current[index] ?? 0) + 1
        retry_ref.current[index] = attempts
        if (attempts < 3) setTimeout(() => ensure_loaded(index), 500 * attempts)
        else set_failed((prev) => new Set(prev).add(index))
      })
      .finally(() => { loading_ref.current.delete(load_key) })
  }

  function retry_page(index: number) {
    retry_ref.current[index] = 0
    set_failed((prev) => { const next = new Set(prev); next.delete(index); return next })
    ensure_loaded(index)
  }

  function ensure_highlights(idx: number) {
    const key = `${idx}:${refreshToken}`
    if (highlights[key] || highlights_pending_ref.current.has(key)) return
    highlights_pending_ref.current.add(key)
    invoke<HighlightInfo[]>('list_highlights', { path, pageIndex: idx })
      .then((list) => set_highlights((prev) => ({ ...prev, [key]: list })))
      .catch(() => {})
      .finally(() => { highlights_pending_ref.current.delete(key) })
  }

  // Unconditional (unlike ensure_highlights) — a sidecar-backed mark needs
  // this to show up on screen at all in plain viewing, not just edit/erase mode.
  function ensure_meta_marks(idx: number) {
    const key = `${idx}:${refreshToken}`
    if (meta_marks[key] || meta_marks_pending_ref.current.has(key)) return
    meta_marks_pending_ref.current.add(key)
    invoke<MetaMarkInfo[]>('list_meta_marks', { path, pageIndex: idx })
      .then((list) => set_meta_marks((prev) => ({ ...prev, [key]: list })))
      .catch(() => {})
      .finally(() => { meta_marks_pending_ref.current.delete(key) })
  }

  useEffect(() => {
    if (row_h === 0) return
    const first_page = row_start * pages_per_row
    const last_page = Math.min(pageCount - 1, (row_end + 1) * pages_per_row - 1)
    for (let i = first_page; i <= last_page; i++) {
      ensure_loaded(i)
      ensure_meta_marks(i)
      if (editMode || eraseMode) ensure_highlights(i)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center, path, dpi, rotation, row_h, pageView, refreshToken, editMode, eraseMode])

  // Drag-to-highlight — only active while highlightMode is on, tracked with
  // plain mouse events (not HTML5 drag-and-drop, same reason as the Activity
  // Bar's reordering: Tauri's own native drag-drop handling for files dropped
  // onto the window would otherwise swallow it).
  function handle_highlight_mouse_down(e: React.MouseEvent<HTMLElement>, idx: number) {
    // This only ever fires for a mousedown that actually landed on the page
    // image — a highlight's own outline div is a sibling, not an ancestor,
    // so clicking one never reaches here at all, regardless of propagation.
    // Reaching this line in edit mode therefore means the click missed
    // every highlight on the page — deselect.
    if (editMode) set_selected_highlight(null)
    if (!highlightMode || e.button !== 0) return
    // No e.stopPropagation() here (React's synthetic stopPropagation calls
    // the real native one too) — it used to stop this mousedown from ever
    // reaching Toolbar's window-level outside-click listener, so its
    // Highlight dropdown couldn't close once you started dragging on the
    // page. handle_mouse_down's own pan-drag guard above covers the one
    // thing stopping propagation was actually protecting against.
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const u1 = (e.clientX - rect.left) / rect.width
    const v1 = (e.clientY - rect.top) / rect.height
    set_drag_select({ pageIndex: idx, u1, v1, u2: u1, v2: v1 })
    const size = pageSize
    let busy = false

    function request_flow(u2: number, v2: number) {
      if (busy || !size) return
      busy = true
      const a = fraction_to_page_point(u1, v1, rotation, size)
      const b = fraction_to_page_point(u2, v2, rotation, size)
      invoke<{ text: string; rects: [number, number, number, number][] }>('select_page_text', { path, pageIndex: idx, x1: a.x, y1: a.y, x2: b.x, y2: b.y })
        .then((r) => set_hl_flow({ pageIndex: idx, rects: r.rects }))
        .catch(() => {})
        .finally(() => { busy = false })
    }

    function on_move(me: MouseEvent) {
      const u2 = Math.min(1, Math.max(0, (me.clientX - rect.left) / rect.width))
      const v2 = Math.min(1, Math.max(0, (me.clientY - rect.top) / rect.height))
      set_drag_select({ pageIndex: idx, u1, v1, u2, v2 })
      request_flow(u2, v2)
    }
    function on_up(me: MouseEvent) {
      window.removeEventListener('mousemove', on_move)
      window.removeEventListener('mouseup', on_up)
      set_drag_select(null)
      set_hl_flow(null)
      const u2 = Math.min(1, Math.max(0, (me.clientX - rect.left) / rect.width))
      const v2 = Math.min(1, Math.max(0, (me.clientY - rect.top) / rect.height))
      // Ignore accidental clicks/tiny drags.
      if (Math.abs(u2 - u1) * rect.width > 3 || Math.abs(v2 - v1) * rect.height > 3) {
        onHighlight({
          pageIndex: idx,
          u1, v1, u2, v2,
        })
      }
    }
    window.addEventListener('mousemove', on_move)
    window.addEventListener('mouseup', on_up)
  }

  // Erase mode's fallback for a click that landed on the page image itself
  // rather than one of highlight_outline_boxes' divs — meaning it missed
  // every highlight/drawing this app can recognize by signature (see
  // delete_object_at's doc comment in core for why that list can be
  // incomplete: a pen stroke saved before DRAWING_STROKE_ALPHA existed, or
  // any other pre-existing vector ink, has no outline to click). Still a
  // deliberate, explicit click, so this converts the point to that page's
  // own PDF coordinates and hands it to onEraseClick for a server-side
  // hit-test against every Path object on the page, tracked or not.
  function handle_erase_click(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (!eraseMode || e.button !== 0 || !pageSize) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const u = (e.clientX - rect.left) / rect.width
    const v = (e.clientY - rect.top) / rect.height
    const { x, y } = fraction_to_page_point(u, v, rotation, pageSize)
    onEraseClick(idx, x, y)
  }

  function handle_range_click(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (e.button !== 0 || !pageSize) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const { x, y } = fraction_to_page_point((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, rotation, pageSize)
    onRangeClick(idx, x, y)
  }

  // Drag-to-draw — same plain-mouse-events approach as
  // handle_highlight_mouse_down (and the same reason), but collects every
  // point sampled along the drag instead of just two corners, since a
  // freehand stroke isn't a rectangle. points is mutated directly in this
  // closure (the single source of truth while dragging) and copied into
  // state on every move purely to trigger the live-preview re-render.
  function handle_draw_mouse_down(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (!drawMode || e.button !== 0) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const u1 = (e.clientX - rect.left) / rect.width
    const v1 = (e.clientY - rect.top) / rect.height
    const points = [{ u: u1, v: v1 }]
    set_draw_path({ pageIndex: idx, points })

    function on_move(me: MouseEvent) {
      const u = Math.min(1, Math.max(0, (me.clientX - rect.left) / rect.width))
      const v = Math.min(1, Math.max(0, (me.clientY - rect.top) / rect.height))
      points.push({ u, v })
      set_draw_path({ pageIndex: idx, points: [...points] })
    }
    function on_up() {
      window.removeEventListener('mousemove', on_move)
      window.removeEventListener('mouseup', on_up)
      set_draw_path(null)
      if (points.length >= 2) onDraw({ pageIndex: idx, points })
    }
    window.addEventListener('mousemove', on_move)
    window.addEventListener('mouseup', on_up)
  }

  function ensure_text_rects(idx: number) {
    if (text_rects[idx] || text_rects_pending_ref.current.has(idx)) return
    text_rects_pending_ref.current.add(idx)
    invoke<[number, number, number, number][]>('get_text_rects', { path, pageIndex: idx })
      .then((rects) => set_text_rects((prev) => ({ ...prev, [idx]: rects })))
      .catch(() => {})
      .finally(() => { text_rects_pending_ref.current.delete(idx) })
  }

  // While highlight mode is on (and not mid-drag), shows an I-beam over real
  // text instead of the crosshair, so it's clear where a highlight would
  // actually catch something — same u/v-to-page-point conversion as the
  // completed drag selection uses (App's handle_highlight_selection).
  function handle_highlight_mouse_move(e: React.MouseEvent<HTMLElement>, idx: number) {
    if ((!highlightMode && !copy_active) || drag_select) return
    ensure_text_rects(idx)
    const rect = e.currentTarget.getBoundingClientRect()
    const u = (e.clientX - rect.left) / rect.width
    const v = (e.clientY - rect.top) / rect.height
    const { u0, v0 } = unrotate_fraction(u, v, rotation)
    const rects = text_rects[idx]
    let over_text = false
    if (rects && pageSize) {
      const x_pt = u0 * pageSize.width
      const y_pt = pageSize.height * (1 - v0)
      over_text = rects.some(([l, b, r, t]) => x_pt >= l && x_pt <= r && y_pt >= b && y_pt <= t)
    }
    set_hover_state({ pageIndex: idx, overText: over_text })
  }

  function handle_highlight_mouse_leave() {
    set_hover_state(null)
    set_link_hover(null)
  }

  function ensure_links(idx: number) {
    if (page_links[idx] || links_pending_ref.current.has(idx)) return
    links_pending_ref.current.add(idx)
    invoke<PageLink[]>('list_page_links', { path, pageIndex: idx })
      .then((list) => set_page_links((prev) => ({ ...prev, [idx]: list })))
      .catch(() => set_page_links((prev) => ({ ...prev, [idx]: [] })))
      .finally(() => { links_pending_ref.current.delete(idx) })
  }

  const links_enabled = !highlightMode && !drawMode && !eraseMode && !textMode && !editMode && !rangeMode
  const copy_active = (alt_down && links_enabled) || !!copy_drag

  useEffect(() => { onCopyMode(copy_active) }, [copy_active])

  function handle_copy_mouse_down(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (!pageSize || e.button !== 0) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const size = pageSize
    function to_point(clientX: number, clientY: number) {
      const u = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      const v = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height))
      const { u0, v0 } = unrotate_fraction(u, v, rotation)
      return { x: u0 * size.width, y: size.height * (1 - v0) }
    }
    const from = to_point(e.clientX, e.clientY)
    let busy = false
    let latest = from
    set_copy_drag({ pageIndex: idx })
    ensure_text_rects(idx)

    function select_to(point: { x: number; y: number }) {
      return invoke<{ text: string; rects: [number, number, number, number][] }>('select_page_text', {
        path, pageIndex: idx, x1: from.x, y1: from.y, x2: point.x, y2: point.y,
      })
    }
    function on_move(me: MouseEvent) {
      latest = to_point(me.clientX, me.clientY)
      if (busy) return
      busy = true
      select_to(latest)
        .then((r) => set_copy_sel({ pageIndex: idx, rects: r.rects }))
        .catch(() => {})
        .finally(() => { busy = false })
    }
    const start_client = { x: e.clientX, y: e.clientY }
    function on_up(me: MouseEvent) {
      window.removeEventListener('mousemove', on_move)
      window.removeEventListener('mouseup', on_up)
      if (Math.hypot(me.clientX - start_client.x, me.clientY - start_client.y) < 4) {
        onCopyText('')
        set_copy_drag(null)
        set_copy_sel(null)
        return
      }
      select_to(to_point(me.clientX, me.clientY))
        .then((r) => onCopyText(r.text))
        .catch(() => onCopyText(''))
        .finally(() => { set_copy_drag(null); set_copy_sel(null) })
    }
    window.addEventListener('mousemove', on_move)
    window.addEventListener('mouseup', on_up)
  }

  function copy_selection_boxes(idx: number) {
    if (!copy_sel || copy_sel.pageIndex !== idx) return []
    return rects_to_boxes(copy_sel.rects)
  }

  function find_link_at(e: React.MouseEvent<HTMLElement>, idx: number): PageLink | null {
    const list = page_links[idx]
    if (!list || !pageSize) return null
    const rect = e.currentTarget.getBoundingClientRect()
    const { u0, v0 } = unrotate_fraction((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, rotation)
    const x_pt = u0 * pageSize.width
    const y_pt = pageSize.height * (1 - v0)
    return list.find(({ rect: [l, b, r, t] }) => x_pt >= l && x_pt <= r && y_pt >= b && y_pt <= t) ?? null
  }

  function handle_link_mouse_move(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (!links_enabled) { if (link_hover) set_link_hover(null); return }
    ensure_links(idx)
    const over = !!find_link_at(e, idx)
    if (over !== (link_hover?.pageIndex === idx)) set_link_hover(over ? { pageIndex: idx } : null)
  }

  function handle_link_click(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (!links_enabled || e.button !== 0 || !ctrl_down) return
    const down = link_down_ref.current
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
    const link = find_link_at(e, idx)
    if (link) onLinkClick(link)
  }

  // Deletes whichever highlight is selected in edit mode — bound to the
  // Delete key below, guarded against firing while the user is typing
  // somewhere else (e.g. editing a sticky note's text).
  useEffect(() => {
    if (!editMode || !selected_highlight) return
    const to_delete = selected_highlight
    function on_key(e: KeyboardEvent) {
      if (e.key !== 'Delete') return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      e.preventDefault()
      onDeleteHighlight(to_delete.pageIndex, to_delete.highlightIndex)
      set_selected_highlight(null)
    }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [editMode, selected_highlight, onDeleteHighlight])

  function handle_text_click(e: React.MouseEvent<HTMLElement>, idx: number) {
    if (e.button !== 0) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    onTextPageClick({
      pageIndex: idx,
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height,
      clientX: e.clientX,
      clientY: e.clientY,
      pageRight: rect.right,
      imageDataUrl: null,
    })
  }

  function handle_page_context_menu(e: React.MouseEvent<HTMLElement>, idx: number) {
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    onPageContextMenu({
      pageIndex: idx,
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height,
      clientX: e.clientX,
      clientY: e.clientY,
      pageRight: rect.right,
      imageDataUrl: images[idx] ?? null,
    })
  }

  // Inverse of App's unrotate_fraction: maps a fraction within the page's own
  // (rotation-independent) space back to a fraction within the currently
  // rendered (possibly rotated) page image, so the mark icon lands on the
  // same spot it was saved at regardless of the current rotation.
  function rotate_fraction(u0: number, v0: number, rotation: number): { u: number; v: number } {
    switch (rotation) {
      case 90: return { u: 1 - v0, v: u0 }
      case 180: return { u: 1 - u0, v: 1 - v0 }
      case 270: return { u: v0, v: 1 - u0 }
      default: return { u: u0, v: v0 }
    }
  }

  // While dragging, the live preview should hug the actual text lines it's
  // crossing (like a real highlighter pen following the words) instead of
  // showing one plain rectangle — so this mirrors add_highlight's text-line
  // narrowing using the page's cached line rects, clipped to the drag's
  // current horizontal extent for a close approximation without a backend
  // round trip on every mouse move. Falls back to a single rectangle when
  // there's no text there (or the text rects aren't cached yet) — same
  // fallback core's add_highlight itself uses.
  function rects_to_boxes(rects: [number, number, number, number][]) {
    if (!pageSize) return []
    return rects.map(([l, bo, r, t]) => {
      const c1 = rotate_fraction(l / pageSize.width, 1 - t / pageSize.height, rotation)
      const c2 = rotate_fraction(r / pageSize.width, 1 - bo / pageSize.height, rotation)
      return {
        left: Math.min(c1.u, c2.u) * page_w,
        top: Math.min(c1.v, c2.v) * page_h,
        width: Math.abs(c2.u - c1.u) * page_w,
        height: Math.abs(c2.v - c1.v) * page_h,
      }
    })
  }

  function highlight_preview_boxes(
    idx: number,
    d: { u1: number; v1: number; u2: number; v2: number },
  ): { left: number; top: number; width: number; height: number }[] {
    if (hl_flow && hl_flow.pageIndex === idx && hl_flow.rects.length > 0) return rects_to_boxes(hl_flow.rects)
    return [{
      left: Math.min(d.u1, d.u2) * page_w,
      top: Math.min(d.v1, d.v2) * page_h,
      width: Math.abs(d.u2 - d.u1) * page_w,
      height: Math.abs(d.v2 - d.v1) * page_h,
    }]
  }

  // Edit mode's dashed outlines — one box per highlight already on the page,
  // from the cached list_highlights fetch (ensure_highlights). Same
  // page-point-to-screen-fraction conversion as render_marks/the preview boxes.
  function highlight_outline_boxes(
    idx: number,
  ): { highlightIndex: number; left: number; top: number; width: number; height: number }[] {
    if (!pageSize) return []
    const list = highlights[`${idx}:${refreshToken}`]
    if (!list) return []
    return list.map((h) => {
      const c1 = rotate_fraction(h.leftPt / pageSize.width, 1 - h.bottomPt / pageSize.height, rotation)
      const c2 = rotate_fraction(h.rightPt / pageSize.width, 1 - h.topPt / pageSize.height, rotation)
      return {
        highlightIndex: h.highlightIndex,
        left: Math.min(c1.u, c2.u) * page_w,
        top: Math.min(c1.v, c2.v) * page_h,
        width: Math.abs(c2.u - c1.u) * page_w,
        height: Math.abs(c2.v - c1.v) * page_h,
      }
    })
  }

  // Sidecar-backed highlights/strokes (meta_all_record) — unlike a legacy
  // highlight/stroke, pdfium never gets a chance to bake these into the page
  // bitmap (they're never written as real page content objects), so this is
  // the only thing that actually draws them. Mounted every time the page is
  // shown, not just mid-drag like pdf-highlight-drag/pdf-draw-preview.
  function render_meta_marks(idx: number) {
    if (!pageSize) return null
    const list = meta_marks[`${idx}:${refreshToken}`]
    if (!list) return null
    return list.map((m, i) => {
      const [r, g, b] = m.color
      if (m.kind === 'highlight') {
        return m.rects.map(([l, bo, right, t], j) => {
          const c1 = rotate_fraction(l / pageSize.width, 1 - bo / pageSize.height, rotation)
          const c2 = rotate_fraction(right / pageSize.width, 1 - t / pageSize.height, rotation)
          return (
            <div
              key={`${i}-${j}`}
              className="pdf-meta-highlight"
              style={{
                left: Math.min(c1.u, c2.u) * page_w,
                top: Math.min(c1.v, c2.v) * page_h,
                width: Math.abs(c2.u - c1.u) * page_w,
                height: Math.abs(c2.v - c1.v) * page_h,
                background: `rgba(${r}, ${g}, ${b}, 0.43)`,
              }}
            />
          )
        })
      }
      const points = m.points
        .map(([x, y]) => {
          const { u, v } = rotate_fraction(x / pageSize.width, 1 - y / pageSize.height, rotation)
          return `${u * page_w},${v * page_h}`
        })
        .join(' ')
      return (
        <svg key={i} className="pdf-meta-drawing" width={page_w} height={page_h}>
          <polyline
            points={points}
            fill="none"
            stroke={`rgb(${r}, ${g}, ${b})`}
            strokeWidth={((m.widthPt ?? 2) * dpi) / 72}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    })
  }

  // pdfium's own icon for these annotations is hidden (see core's
  // add_text_annotation) — this draws our own in its place, centered on the
  // same square footprint, so it survives rotation/zoom like any other overlay.
  // markDisplay only governs sticky notes ("post-it") — bookmarks always show
  // as a plain icon (click still pins one open, just no hover/global toggle).
  function render_marks(idx: number) {
    if (!pageSize) return null
    const icon_px = (MARK_ICON_SIZE_PT * dpi * MARK_ICON_DISPLAY_SCALE) / 72
    return annotations
      .filter((a) => a.pageIndex === idx)
      .filter((a) => a.kind === 'bookmark' || markDisplay !== 'hidden')
      .map((a) => {
        const u0 = (a.xPt + MARK_ICON_SIZE_PT / 2) / pageSize.width
        const v0 = 1 - (a.yPt + MARK_ICON_SIZE_PT / 2) / pageSize.height
        const { u, v } = rotate_fraction(u0, v0, rotation)
        const key = `${a.pageIndex}-${a.annotationIndex}`
        const is_note = a.kind === 'note'
        return (
          <MarkMarker
            key={key}
            annotation={a}
            left={u * page_w - icon_px / 2}
            top={v * page_h - icon_px / 2}
            iconPx={icon_px}
            forceExpanded={(is_note && markDisplay === 'expanded') || pinned_marks.has(key)}
            allowHover={is_note && markDisplay === 'icon'}
            onTogglePin={() => set_pinned_marks((prev) => {
              const next = new Set(prev)
              if (next.has(key)) next.delete(key); else next.add(key)
              return next
            })}
            onDoubleClick={(clientX, clientY) => onMarkDoubleClick(a, clientX, clientY)}
          />
        )
      })
  }

  function handle_scroll() {
    const el = container_ref.current
    if (!el || row_h === 0 || presentation) return
    const row = Math.max(0, Math.min(row_count - 1, Math.round(el.scrollTop / row_h)))
    const next = Math.min(pageCount - 1, row * pages_per_row)
    if (next !== center) { set_center(next); onPageChange(next) }
  }

  if (error) return <div className="pdf-viewer"><div className="pdf-error">{error}</div></div>
  if (row_h === 0) return <div className="pdf-viewer"><div className="pdf-loading">Loading document...</div></div>

  const before_h = presentation ? 0 : row_start * row_h
  const after_h = presentation ? 0 : (row_count - 1 - row_end) * row_h

  return (
    <div
      className={`pdf-viewer pdf-viewer-scroll ${presentation ? 'pdf-viewer-presentation' : ''} ${pannable ? (dragging ? 'pdf-viewer-grabbing' : 'pdf-viewer-grab') : ''}`}
      ref={container_ref}
      onScroll={handle_scroll}
      onMouseDown={handle_mouse_down}
      onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
      onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
    >
      <div style={{ height: before_h, flexShrink: 0 }} />
      {Array.from({ length: render_end - render_start + 1 }, (_, i) => render_start + i).map((row) => {
        const first = row * pages_per_row
        const indices = Array.from({ length: pages_per_row }, (_, k) => first + k).filter((idx) => idx < pageCount)
        return (
          <div key={row} className="pdf-page-row" style={{ marginBottom: presentation ? 0 : PAGE_GAP }}>
            {indices.map((idx) => {
              const is_stale = fresh_key_ref.current[idx] !== `${dpi}:${rotation}`
              return (
                <div key={idx} className="pdf-page-wrap" style={{ position: 'relative', width: page_w, height: page_h }}>
                  {images[idx] ? (
                    <img
                      className={`pdf-page-image ${is_stale ? 'pdf-page-image-loading' : ''} ${highlightMode ? 'pdf-page-image-highlight-mode' : ''} ${highlightMode && hover_state?.pageIndex === idx && hover_state.overText ? 'pdf-page-image-text-hover' : ''} ${eraseMode ? 'pdf-page-image-erase-mode' : ''} ${rangeMode ? 'pdf-page-image-range-mode' : ''} ${drawMode ? 'pdf-page-image-draw-mode' : ''} ${textMode ? 'pdf-page-image-text-mode' : ''} ${links_enabled && ctrl_down && link_hover?.pageIndex === idx ? 'pdf-page-image-link-hover' : ''} ${copy_active ? (hover_state?.pageIndex === idx && hover_state.overText ? 'pdf-page-image-copy-text' : 'pdf-page-image-copy-mode') : ''}`}
                      src={images[idx]} alt="" width={page_w} height={page_h} draggable={false}
                      onContextMenu={(e) => handle_page_context_menu(e, idx)}
                      onMouseDown={(e) => { if (rangeMode) handle_range_click(e, idx); else if (alt_down && links_enabled) handle_copy_mouse_down(e, idx); else if (textMode) handle_text_click(e, idx); else if (drawMode) handle_draw_mouse_down(e, idx); else if (eraseMode) handle_erase_click(e, idx); else handle_highlight_mouse_down(e, idx) }}
                      onMouseDownCapture={(e) => { link_down_ref.current = { x: e.clientX, y: e.clientY } }}
                      onClick={(e) => handle_link_click(e, idx)}
                      onMouseMove={(e) => { handle_highlight_mouse_move(e, idx); handle_link_mouse_move(e, idx) }}
                      onMouseLeave={handle_highlight_mouse_leave}
                    />
                  ) : failed.has(idx) ? (
                    <div
                      className="pdf-page-placeholder pdf-page-placeholder-error" style={{ width: page_w, height: page_h }}
                      onContextMenu={(e) => handle_page_context_menu(e, idx)}
                    >
                      <span>Failed to load page {idx + 1}</span>
                      <button onClick={() => retry_page(idx)}>Retry</button>
                    </div>
                  ) : (
                    <div
                      className="pdf-page-placeholder" style={{ width: page_w, height: page_h }}
                      onContextMenu={(e) => handle_page_context_menu(e, idx)}
                    >
                      Loading page {idx + 1}...
                    </div>
                  )}
                  {render_meta_marks(idx)}
                  {pageSize && (
                    <TextBoxLayer
                      pageIndex={idx} pageSize={pageSize} rotation={rotation} dpi={dpi} pageWidth={page_w} pageHeight={page_h}
                      boxes={textBoxes} edit={textEdit} textMode={textMode}
                      onBoxClick={onTextBoxClick} onEditChange={onTextEditChange} onEditDelete={onTextEditDelete}
                    />
                  )}
                  {!presentation && render_marks(idx)}
                  {drag_select && drag_select.pageIndex === idx && highlight_preview_boxes(idx, drag_select).map((box, i) => {
                    const [r, g, b] = HIGHLIGHT_COLOR_RGB[highlightColor]
                    return (
                      <div
                        key={i}
                        className="pdf-highlight-drag"
                        style={{ ...box, background: `rgba(${r}, ${g}, ${b}, 0.35)`, borderColor: `rgba(${r}, ${g}, ${b}, 0.8)` }}
                      />
                    )
                  })}
                  {copy_selection_boxes(idx).map((box, i) => (
                    <div key={`copy-${i}`} className="pdf-copy-selection" style={box} />
                  ))}
                  <RangeMarkLayer path={path} pageIndex={idx} marks={rangeMarks} toBoxes={rects_to_boxes} />
                  {draw_path && draw_path.pageIndex === idx && draw_path.points.length >= 2 && (
                    <svg className="pdf-draw-preview" width={page_w} height={page_h}>
                      <polyline
                        points={draw_path.points.map((p) => `${p.u * page_w},${p.v * page_h}`).join(' ')}
                        fill="none"
                        stroke={penColor}
                        strokeWidth={(penWidth * dpi) / 72}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                  {(editMode || eraseMode) && highlight_outline_boxes(idx).map((box) => {
                    const is_selected = selected_highlight !== null && selected_highlight.pageIndex === idx && selected_highlight.highlightIndex === box.highlightIndex
                    return (
                      <div
                        key={box.highlightIndex}
                        className={`pdf-highlight-outline ${is_selected ? 'selected' : ''} ${eraseMode ? 'erase' : ''}`}
                        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                        onMouseDown={(e) => {
                          // No e.stopPropagation() — same reason as
                          // handle_highlight_mouse_down: it would block
                          // Toolbar's window-level outside-click listener
                          // from closing its dropdown. This div is a
                          // sibling of the page's <img> (both direct
                          // children of pdf-page-wrap), not nested inside
                          // it, so the click never reaches that img's own
                          // mousedown handler (and its deselect-on-miss
                          // logic) either way — the only other ancestor
                          // handler it could still reach is handle_mouse_down
                          // (pan-drag start), which is guarded below instead.
                          e.preventDefault()
                          if (eraseMode) {
                            onDeleteHighlight(idx, box.highlightIndex)
                            return
                          }
                          set_selected_highlight({ pageIndex: idx, highlightIndex: box.highlightIndex })
                        }}
                      />
                    )
                  })}
                </div>
              )
            })}
          </div>
        )
      })}
      <div style={{ height: after_h, flexShrink: 0 }} />
      {!presentation && <div className="pdf-scroll-beyond" />}
    </div>
  )
}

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
function MarkMarker({ annotation, left, top, iconPx, forceExpanded, allowHover, onTogglePin, onDoubleClick }: MarkMarkerProps) {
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
