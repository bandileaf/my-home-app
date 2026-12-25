import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ask } from '@tauri-apps/plugin-dialog'
import type { DefaultZoomMode, MarkDisplay, PageLink } from './types'
import { type AppContext, MAX_AI_PANEL_WIDTH, MAX_SIDEPANEL_WIDTH, MIN_AI_PANEL_WIDTH, MIN_SIDEPANEL_WIDTH, ORIGINAL_DPI } from './App.types'
import { compute_fit_page_dpi, compute_fit_width_dpi } from './App.utils'

export function use_view(ctx: AppContext) {
  const { active, active_path, ai_resizing, docs, patch_doc, presentation, resizing, set_active_path, set_ai_panel_width, set_ai_resizing, set_mark_display, set_resizing, set_sidepanel_width, viewport_size } = ctx

  useEffect(() => {
    if (!resizing) return
    function on_move(e: MouseEvent) {
      const next = e.clientX - 48 // compensate for the 48px activity bar
      set_sidepanel_width(Math.min(MAX_SIDEPANEL_WIDTH, Math.max(MIN_SIDEPANEL_WIDTH, next)))
    }
    function on_up() { set_resizing(false) }
    document.addEventListener('mousemove', on_move)
    document.addEventListener('mouseup', on_up)
    return () => {
      document.removeEventListener('mousemove', on_move)
      document.removeEventListener('mouseup', on_up)
    }
  }, [resizing])

  // Mirrors the sidepanel resize effect above, but the AI panel sits on the
  // right edge of the window, so width grows as the mouse moves left instead
  // of right.
  useEffect(() => {
    if (!ai_resizing) return
    function on_move(e: MouseEvent) {
      const next = window.innerWidth - e.clientX
      set_ai_panel_width(Math.min(MAX_AI_PANEL_WIDTH, Math.max(MIN_AI_PANEL_WIDTH, next)))
    }
    function on_up() { set_ai_resizing(false) }
    document.addEventListener('mousemove', on_move)
    document.addEventListener('mouseup', on_up)
    return () => {
      document.removeEventListener('mousemove', on_move)
      document.removeEventListener('mouseup', on_up)
    }
  }, [ai_resizing])

  // Explicit navigation (outline/search result click, page number entry) —
  // bumps scrollEpoch so the Viewer actually jumps/scrolls to that page.
  async function handle_link_click(link: PageLink) {
    if (!active) return
    if (link.pageIndex !== null) {
      handle_go_to_page(active.path, link.pageIndex)
      return
    }
    if (!link.uri) return
    const confirmed = await ask(`Open this link in your browser?\n\n${link.uri}`, { title: 'Open Link', kind: 'warning' }).catch(() => false)
    if (confirmed) invoke('open_link', { uri: link.uri }).catch((e) => ctx.set_toast(String(e)))
  }

  function handle_go_to_page(path: string, index: number) {
    const doc = docs.find((d) => d.path === path)
    if (!doc) return
    patch_doc(path, { pageIndex: index, scrollEpoch: doc.scrollEpoch + 1 })
    if (path !== active_path) set_active_path(path)
  }

  // When the user scrolls by hand and the current page changes, that's not a
  // jump, so scrollEpoch is left alone (so we don't disturb the Viewer's scroll position).
  function handle_page_change(path: string, index: number) {
    patch_doc(path, { pageIndex: index })
  }

  // scrollEpoch is deliberately not bumped here — zooming needs to keep the
  // current view position as a ratio (the Viewer handles that), while
  // scrollEpoch means "jump to the top of the page"; bumping it on every zoom
  // used to lose your place and snap back to the top of the page.
  // Manual zoom always drops to Original Size (starting from the dpi it
  // lands on) — otherwise Fit Width/Fit Page would silently snap it back on
  // the next viewport/rotation change.
  function handle_zoom(next_dpi: number) {
    if (!active) return
    patch_doc(active.path, { dpi: next_dpi, zoomMode: 'original' })
  }

  function handle_rotate() {
    if (!active) return
    patch_doc(active.path, { rotation: (active.rotation + 90) % 360 })
  }

  function handle_toggle_page_view() {
    if (!active) return
    patch_doc(active.path, { pageView: active.pageView === 'two' ? 'single' : 'two' })
  }

  const MARK_DISPLAY_ORDER: MarkDisplay[] = ['expanded', 'icon', 'hidden']

  function handle_cycle_mark_display() {
    set_mark_display((m) => {
      const next = MARK_DISPLAY_ORDER[(MARK_DISPLAY_ORDER.indexOf(m) + 1) % MARK_DISPLAY_ORDER.length]
      void invoke('set_mark_display', { display: next })
      return next
    })
  }

  // Default zoom when a document is opened — applied exactly once, the
  // moment both pageSize and viewport_size become known (whichever arrives
  // first). See the comment in open_path for why we don't compute it right
  // away. No longer user-configurable (used to be a Settings radio group);
  // Fit Width/Fit Page's own toolbar toggles are the per-tab, persistent way
  // to change zoom now, so new tabs just start at a fixed sensible default.
  useEffect(() => {
    if (!active || active.initialFitDone || !active.pageSize) return
    if (viewport_size.width === 0 || viewport_size.height === 0) return
    const dpi = compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size)
    patch_doc(active.path, { zoomMode: 'fitPage', dpi, initialFitDone: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.path, active?.initialFitDone, active?.pageSize, viewport_size, active?.rotation])

  // While in presentation mode (always forces Fit Page), or while the
  // document's own zoom mode is Fit Width/Fit Page, keep re-fitting dpi
  // whenever the viewport/document size changes (sidebar toggle, window
  // resize, rotation, etc.) — Original Size leaves dpi alone (manual zoom only).
  useEffect(() => {
    if (!active?.pageSize) return
    const mode = presentation ? 'fitPage' : active.zoomMode
    if (mode === 'original') return
    if (viewport_size.width === 0 || viewport_size.height === 0) return
    const dpi = mode === 'fitWidth'
      ? compute_fit_width_dpi(active.pageSize, active.rotation, viewport_size.width)
      : compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size)
    if (dpi !== active.dpi) patch_doc(active.path, { dpi })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, active?.zoomMode, viewport_size, active?.pageSize, active?.rotation])

  // Fit Width/Fit Page are mutually-exclusive toggles — turning one on fits
  // immediately once (if the size is already known) and switches the other
  // off, turning either off falls back to Original Size, and from then on
  // the effect above keeps following viewport/document size changes.
  function handle_toggle_fit_width() {
    if (!active) return
    const next_mode: DefaultZoomMode = active.zoomMode === 'fitWidth' ? 'original' : 'fitWidth'
    if (next_mode === 'fitWidth' && active.pageSize && viewport_size.width > 0) {
      patch_doc(active.path, { zoomMode: next_mode, dpi: compute_fit_width_dpi(active.pageSize, active.rotation, viewport_size.width) })
    } else {
      patch_doc(active.path, { zoomMode: next_mode, ...(next_mode === 'original' ? { dpi: ORIGINAL_DPI } : {}) })
    }
  }

  function handle_toggle_fit_page() {
    if (!active) return
    const next_mode: DefaultZoomMode = active.zoomMode === 'fitPage' ? 'original' : 'fitPage'
    if (next_mode === 'fitPage' && active.pageSize && viewport_size.width > 0 && viewport_size.height > 0) {
      patch_doc(active.path, { zoomMode: next_mode, dpi: compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size) })
    } else {
      patch_doc(active.path, { zoomMode: next_mode, ...(next_mode === 'original' ? { dpi: ORIGINAL_DPI } : {}) })
    }
  }

  return { handle_cycle_mark_display, handle_go_to_page, handle_link_click, handle_page_change, handle_rotate, handle_toggle_fit_page, handle_toggle_fit_width, handle_toggle_page_view, handle_zoom }
}
