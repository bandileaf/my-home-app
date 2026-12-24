import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { AppContext } from './App.types'

const WHEEL_STEP_MS = 150

export function use_presentation(ctx: AppContext) {
  const {
    active, handle_go_to_page, patch_doc, presentation, presentation_restore_ref, set_ai_panel_open, set_context_menu, set_draw_mode,
    set_edit_mode, set_erase_mode, set_highlight_mode, set_note_editor, set_presentation, set_sidebar_visible, set_text_mode,
  } = ctx

  // Acrobat's "Full Screen Mode" (presentation mode) — puts the window into OS
  // fullscreen and strips out the toolbar/sidebar/tab bar/status bar, showing
  // one page at a time filling the screen. Saves dpi/pageView before entering
  // and restores them on exit.
  async function enter_presentation() {
    if (!active) return
    presentation_restore_ref.current = { dpi: active.dpi, pageView: active.pageView }
    set_highlight_mode(false)
    set_edit_mode(false)
    set_text_mode(false)
    set_erase_mode(false)
    set_draw_mode(false)
    set_context_menu(null)
    set_note_editor(null)
    await getCurrentWindow().setFullscreen(true)
    patch_doc(active.path, { pageView: 'single' })
    set_presentation(true)
  }

  async function exit_presentation() {
    await getCurrentWindow().setFullscreen(false)
    set_presentation(false)
    if (active && presentation_restore_ref.current) patch_doc(active.path, presentation_restore_ref.current)
    presentation_restore_ref.current = null
  }

  function handle_toggle_presentation() {
    if (presentation) void exit_presentation()
    else void enter_presentation()
  }

  // Sidebar/AI panel open-closed state is restored on the next launch (see
  // take_startup_state above) — every place that changes either one goes
  // through these so the persisted copy never falls out of sync with what's
  // actually on screen.
  function update_sidebar_visible(next: boolean) {
    set_sidebar_visible(next)
    void invoke('set_sidebar_visible', { visible: next })
  }

  function update_ai_panel_open(next: boolean) {
    set_ai_panel_open(next)
    void invoke('set_ai_panel_open', { open: next })
  }

  // In presentation mode: keyboard navigation to the next/previous page, Esc to exit.
  useEffect(() => {
    if (!presentation || !active) return
    const path = active.path
    const last = active.meta.pageCount - 1
    const current = active.pageIndex
    let last_wheel = 0
    function on_key(e: KeyboardEvent) {
      if (e.key === 'Escape') { void exit_presentation(); return }
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault()
        handle_go_to_page(path, Math.min(current + 1, last))
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
        e.preventDefault()
        handle_go_to_page(path, Math.max(current - 1, 0))
      } else if (e.key === 'Home') {
        e.preventDefault()
        handle_go_to_page(path, 0)
      } else if (e.key === 'End') {
        e.preventDefault()
        handle_go_to_page(path, last)
      }
    }
    function on_wheel(e: WheelEvent) {
      e.preventDefault()
      const now = Date.now()
      if (now - last_wheel < WHEEL_STEP_MS || e.deltaY === 0) return
      last_wheel = now
      handle_go_to_page(path, e.deltaY > 0 ? Math.min(current + 1, last) : Math.max(current - 1, 0))
    }
    function on_context_menu(e: MouseEvent) {
      e.preventDefault()
      e.stopPropagation()
      handle_go_to_page(path, Math.max(current - 1, 0))
    }
    window.addEventListener('keydown', on_key)
    window.addEventListener('wheel', on_wheel, { passive: false })
    window.addEventListener('contextmenu', on_context_menu, true)
    return () => {
      window.removeEventListener('keydown', on_key)
      window.removeEventListener('wheel', on_wheel)
      window.removeEventListener('contextmenu', on_context_menu, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, active?.path, active?.pageIndex, active?.meta.pageCount])

  return { handle_toggle_presentation, update_ai_panel_open, update_sidebar_visible }
}
