import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import type { AppContext } from './App.types'
import { removes_password } from './App.utils'

export function make_save(ctx: AppContext) {
  const { active, context_menu, docs, patch_doc, set_context_menu, set_toast, set_unsaved_prompt } = ctx

  // Path-taking versions — used by both the toolbar (always the current tab)
  // and the tab context menu (not necessarily the current tab).
  function print_path(path: string) {
    invoke('print_pdf', { path }).catch((e) => set_toast(String(e)))
  }

  async function save_as_path(path: string, remove_password: boolean) {
    const dest = await save({ defaultPath: path, filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (!dest) return
    try {
      await invoke('save_pdf', { path, dest, removePassword: remove_password })
    } catch (e) {
      set_toast(String(e))
    }
  }

  // If the tab has unsaved changes, asks whether to save them to the
  // original file first — otherwise Save As would silently leave the
  // original untouched while the new copy gets everything.
  function save_as_with_prompt(path: string) {
    const doc = docs.find((d) => d.path === path)
    const remove_password = !!doc && doc.locked && !doc.keepLock
    if (!doc?.modified) {
      void save_as_path(path, remove_password)
      return
    }
    set_unsaved_prompt({
      message: 'This document has unsaved changes. Save them to the original file before Save As?',
      saveLabel: 'Save, then Save As',
      discardLabel: 'Save As without saving',
      onSave: () => {
        invoke('save_pdf', { path, dest: null, removePassword: remove_password })
          .then(() => { patch_doc(path, { modified: false, unlockSaved: remove_password }); return save_as_path(path, remove_password) })
          .catch((e) => set_toast(String(e)))
      },
      onDiscard: () => void save_as_path(path, remove_password),
    })
  }

  function handle_print() {
    if (active) print_path(active.path)
  }

  function handle_save() {
    if (!active) return
    invoke('save_pdf', { path: active.path, dest: null, removePassword: removes_password(active) })
      .then(() => patch_doc(active.path, { modified: false, unlockSaved: removes_password(active) }))
      .catch((e) => set_toast(String(e)))
  }

  function handle_save_as() {
    if (active) save_as_with_prompt(active.path)
  }

  // Restores "Save Image As.../Copy Image", which WebView2
  // used to show on an <img> right-click, as our own menu items — shown
  // together with the sticky-note menu.
  async function handle_save_image_as() {
    if (!context_menu?.imageDataUrl) return
    const data_url = context_menu.imageDataUrl
    set_context_menu(null)
    const dest = await save({ defaultPath: 'page.png', filters: [{ name: 'PNG', extensions: ['png'] }] }).catch(() => null)
    if (!dest) return
    const base64Png = data_url.split(',')[1] ?? ''
    try {
      await invoke('save_page_image', { base64Png, dest })
    } catch (e) {
      set_toast(String(e))
    }
  }

  async function handle_save_page_pdf() {
    if (!context_menu || !active) return
    const page_index = context_menu.pageIndex
    const path = active.path
    set_context_menu(null)
    const default_path = path.replace(/\.pdf$/i, '') + `_p${page_index + 1}.pdf`
    const dest = await save({ defaultPath: default_path, filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (!dest) return
    try {
      await invoke('save_page_pdf', { path, pageIndex: page_index, dest })
    } catch (e) {
      set_toast(String(e))
    }
  }

  async function handle_copy_image() {
    if (!context_menu?.imageDataUrl) return
    const data_url = context_menu.imageDataUrl
    set_context_menu(null)
    const blob = await (await fetch(data_url)).blob()
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
  }

  return { handle_copy_image, handle_save_page_pdf, handle_print, handle_save, handle_save_as, handle_save_image_as }
}
