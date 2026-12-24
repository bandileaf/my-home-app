import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { PageContextInfo } from './components/Viewer'
import { fraction_to_page_point, type TextBoxInfo, type TextEdit } from './types'
import type { AppContext } from './App.types'

export function use_textbox(ctx: AppContext) {
  const { active, active_path, patch_doc, set_text_boxes, set_text_edit, set_text_mode, set_text_style, set_toast, text_boxes_token, set_text_boxes_token, text_edit, text_mode, text_style } = ctx

  useEffect(() => {
    set_text_edit(null)
    if (!active_path) { set_text_boxes([]); return }
    invoke<TextBoxInfo[]>('list_text_boxes', { path: active_path })
      .then(set_text_boxes)
      .catch(() => set_text_boxes([]))
  }, [active_path, text_boxes_token])

  function handle_text_page_click(info: PageContextInfo) {
    if (!active || !active.pageSize) return
    const point = fraction_to_page_point(info.u, info.v, active.rotation, active.pageSize)
    set_text_edit({ id: null, pageIndex: info.pageIndex, leftPt: point.x, topPt: point.y, text: '', sizePt: text_style.sizePt, color: text_style.color, dirty: false })
  }

  function handle_text_box_click(id: number) {
    const found = ctx.text_boxes.find((b) => b.id === id)
    if (!found) return
    set_text_edit({ ...found, dirty: false })
  }

  function handle_text_edit_change(patch: Partial<TextEdit>) {
    set_text_edit((prev) => (prev ? { ...prev, ...patch, dirty: true } : prev))
    if (patch.sizePt !== undefined || patch.color !== undefined) {
      set_text_style((prev) => ({ sizePt: patch.sizePt ?? prev.sizePt, color: patch.color ?? prev.color }))
    }
  }

  async function run_text_change(task: () => Promise<unknown>) {
    if (!active) return
    try {
      await task()
      set_text_boxes_token((t) => t + 1)
      patch_doc(active.path, { modified: true })
    } catch (e) {
      set_toast(String(e))
    }
  }

  async function commit_text_edit() {
    const current = text_edit
    set_text_edit(null)
    if (!current || !active || !current.dirty) return
    const text = current.text.replace(/\s+$/, '')
    const path = active.path
    if (current.id === null) {
      if (!text.trim()) return
      await run_text_change(() => invoke('add_text_box', { path, pageIndex: current.pageIndex, leftPt: current.leftPt, topPt: current.topPt, text, sizePt: current.sizePt, color: current.color }))
    } else if (!text.trim()) {
      await run_text_change(() => invoke('delete_text_box', { path, id: current.id }))
    } else {
      await run_text_change(() => invoke('update_text_box', { path, id: current.id, text, sizePt: current.sizePt, color: current.color, leftPt: current.leftPt, topPt: current.topPt }))
    }
  }

  async function handle_text_edit_delete() {
    const current = text_edit
    set_text_edit(null)
    if (!current || current.id === null || !active) return
    const path = active.path
    await run_text_change(() => invoke('delete_text_box', { path, id: current.id }))
  }

  useEffect(() => {
    if (!text_edit) return
    function on_mouse_down(e: MouseEvent) {
      if ((e.target as HTMLElement).closest('[data-textbox-editor]')) return
      void commit_text_edit()
    }
    window.addEventListener('mousedown', on_mouse_down, true)
    return () => window.removeEventListener('mousedown', on_mouse_down, true)
  }, [text_edit, active_path])

  useEffect(() => {
    if (!text_mode) return
    function on_key(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (text_edit) void commit_text_edit()
      else set_text_mode(false)
    }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [text_mode, text_edit])

  return { handle_text_page_click, handle_text_box_click, handle_text_edit_change, handle_text_edit_delete, commit_text_edit }
}
