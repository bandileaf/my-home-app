import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { DrawingSelection, HighlightSelection } from './components/Viewer'
import { type AnnotationInfo, HIGHLIGHT_COLOR_RGB, fraction_to_page_point, hex_to_rgb, unrotate_fraction } from './types'
import type { AppContext } from './App.types'

export function use_annotations(ctx: AppContext) {
  const { active, active_path, context_menu, highlight_color, note_editor, patch_doc, pen_color, pen_width, refresh_token, set_annotations, set_context_menu, set_note_editor, set_refresh_token, set_toast } = ctx

  // Sticky note/bookmark list — refetched whenever the tab changes (active_path)
  // or refresh_token bumps because something was added/removed.
  useEffect(() => {
    if (!active_path) { set_annotations([]); return }
    invoke<AnnotationInfo[]>('list_annotations', { path: active_path })
      .then(set_annotations)
      .catch(() => set_annotations([]))
  }, [active_path, refresh_token])

  // Switching tabs makes any context menu/sticky-note input form that was
  // open for the previous tab meaningless.
  useEffect(() => { set_context_menu(null); set_note_editor(null) }, [active_path])

  // Converts a fraction (u,v, under the currently applied rotation) within the
  // rendered page image back to that page's "own" (rotation-independent) PDF
  // coordinates — saving always happens in the original coordinate system, so
  // it has to point at the same spot regardless of the rotation you're viewing at.
  function open_note_editor() {
    if (!context_menu) return
    const { pageIndex, u, v, clientX, clientY } = context_menu
    set_note_editor({ clientX, clientY, text: '', create: { pageIndex, u, v }, existing: null })
    set_context_menu(null)
  }

  // Double-clicking a mark/note icon on the page opens the same editor, just
  // pre-filled and aimed at updating that annotation instead of creating one.
  function handle_mark_double_click(annotation: AnnotationInfo, clientX: number, clientY: number) {
    set_note_editor({
      clientX, clientY, text: annotation.text,
      create: null,
      existing: { pageIndex: annotation.pageIndex, annotationIndex: annotation.annotationIndex, kind: annotation.kind },
    })
    set_context_menu(null)
  }

  // Unlike a sticky note, there's no input form — core pulls the text of the
  // right-clicked line on the spot to use as the label, and saves immediately.
  function handle_add_bookmark() {
    if (!context_menu || !active || !active.pageSize) return
    const { pageIndex, u, v } = context_menu
    set_context_menu(null)
    const { v0 } = unrotate_fraction(u, v, active.rotation)
    const y = active.pageSize.height * (1 - v0)
    invoke<string>('add_bookmark', { path: active.path, pageIndex, y })
      .then((label) => {
        set_refresh_token((t) => t + 1)
        patch_doc(active.path, { modified: true })
        set_toast(`Bookmarked: ${label || '(empty line)'}`)
      })
      .catch((e) => set_toast(String(e)))
  }

  // A completed highlight drag from the Viewer — converts its two corners
  // from screen fractions back to that page's own PDF coordinates (same
  // unrotate_fraction used everywhere else) and asks core to place the
  // highlight there.
  async function handle_highlight_selection(selection: HighlightSelection) {
    if (!active || !active.pageSize) return
    const { pageIndex, u1, v1, u2, v2 } = selection
    const from = fraction_to_page_point(u1, v1, active.rotation, active.pageSize)
    const to = fraction_to_page_point(u2, v2, active.rotation, active.pageSize)
    try {
      await invoke('add_text_highlight', {
        path: active.path, pageIndex, x1: from.x, y1: from.y, x2: to.x, y2: to.y,
        color: HIGHLIGHT_COLOR_RGB[highlight_color],
      })
      set_refresh_token((t) => t + 1)
      patch_doc(active.path, { modified: true })
    } catch (e) {
      set_toast(String(e))
    }
  }

  // A completed Pencil-tool drag from the Viewer — every sampled point along
  // the stroke gets the same screen-fraction-to-PDF-point conversion a
  // highlight's two corners get (fraction_to_page_point instead of
  // since this is an open polyline, not a rectangle).
  async function handle_draw_selection(selection: DrawingSelection) {
    if (!active || !active.pageSize) return
    const { pageIndex, points: uv_points } = selection
    if (uv_points.length < 2) return
    const page_size = active.pageSize
    const points = uv_points.map((p) => {
      const { x, y } = fraction_to_page_point(p.u, p.v, active.rotation, page_size)
      return [x, y] as [number, number]
    })
    try {
      await invoke('add_drawing', {
        path: active.path, pageIndex, points,
        color: hex_to_rgb(pen_color), widthPt: pen_width,
      })
      set_refresh_token((t) => t + 1)
      patch_doc(active.path, { modified: true })
    } catch (e) {
      set_toast(String(e))
    }
  }

  // Edit mode's Delete key, fired from the Viewer with whatever highlight is
  // currently selected on that page. Only changes the in-memory document —
  // same buffer-until-Save pattern as every other annotation command.
  async function handle_delete_highlight(pageIndex: number, highlightIndex: number) {
    if (!active) return
    try {
      await invoke('delete_highlight', { path: active.path, pageIndex, highlightIndex })
      set_refresh_token((t) => t + 1)
      patch_doc(active.path, { modified: true })
    } catch (e) {
      set_toast(String(e))
    }
  }

  // Erase mode's fallback for a click that missed every tracked outline —
  // x/y are already that page's own PDF coordinates (Viewer's
  // handle_erase_click did the fraction-to-point conversion). Only bumps
  // anything if the backend's hit-test actually found something there;
  // delete_object_at returning false just means the click landed on empty
  // space, which isn't an error worth surfacing.
  async function handle_erase_click_at(pageIndex: number, x: number, y: number) {
    if (!active) return
    try {
      const hit = await invoke<boolean>('delete_object_at', { path: active.path, pageIndex, x, y })
      if (hit) {
        set_refresh_token((t) => t + 1)
        patch_doc(active.path, { modified: true })
      }
    } catch (e) {
      set_toast(String(e))
    }
  }

  function handle_delete_annotation(item: AnnotationInfo) {
    if (!active) return
    invoke('delete_annotation', { path: active.path, pageIndex: item.pageIndex, annotationIndex: item.annotationIndex })
      .then(() => {
        set_refresh_token((t) => t + 1)
        patch_doc(active.path, { modified: true })
      })
      .catch((e) => set_toast(String(e)))
  }

  async function save_note() {
    if (!note_editor || !active || !note_editor.text.trim()) return
    const { text } = note_editor
    try {
      if (note_editor.existing) {
        const { pageIndex, annotationIndex, kind } = note_editor.existing
        await invoke('update_annotation', { path: active.path, pageIndex, annotationIndex, kind, text })
      } else if (note_editor.create && active.pageSize) {
        const { pageIndex, u, v } = note_editor.create
        const { u0, v0 } = unrotate_fraction(u, v, active.rotation)
        const x = u0 * active.pageSize.width
        const y = active.pageSize.height * (1 - v0)
        await invoke('add_sticky_note', { path: active.path, pageIndex, x, y, text })
      } else {
        return
      }
      set_refresh_token((t) => t + 1)
      patch_doc(active.path, { modified: true })
      set_note_editor(null)
    } catch (e) {
      set_toast(String(e))
    }
  }

  return { handle_add_bookmark, handle_delete_annotation, handle_delete_highlight, handle_draw_selection, handle_erase_click_at, handle_highlight_selection, handle_mark_double_click, open_note_editor, save_note }
}
