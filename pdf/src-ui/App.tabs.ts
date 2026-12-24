import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { AppContext } from './App.types'
import { dirname, doc_title, removes_password } from './App.utils'

export function use_tabs(ctx: AppContext) {
  const { active_path, docs, docs_ref, last_open_dir, open_path, patch_doc, set_active_path, set_docs, set_last_open_dir, set_search_results, set_toast, set_unsaved_prompt } = ctx

  // Dropping any number of PDF files on the window opens them all as new tabs.
  useEffect(() => {
    const unsub = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      for (const p of event.payload.paths) {
        if (p.toLowerCase().endsWith('.pdf')) void open_path(p)
      }
    })
    return () => { unsub.then((f) => f()) }
  }, [open_path])

  // Sent when another process hands this one a PDF path to open (e.g. a
  // second instance launched by double-clicking a file, or "Open with").
  useEffect(() => {
    const unsub_open_path = listen<string>('menu-open-path', (e) => { void open_path(e.payload) })
    return () => { unsub_open_path.then((f) => f()) }
  }, [open_path])

  // The window's close button (and Alt+F4) is held off on the Rust side
  // (prevent_close) until this fires back a decision — if nothing's unsaved,
  // confirm immediately; otherwise ask, and only confirm once that's resolved.
  useEffect(() => {
    const unsub = listen('close-requested', () => {
      const dirty = docs_ref.current.filter((d) => d.modified)
      if (dirty.length === 0) {
        void invoke('confirm_close')
        return
      }
      set_unsaved_prompt({
        message: `${dirty.length} document${dirty.length === 1 ? ' has' : 's have'} unsaved changes. Save before closing?`,
        saveLabel: 'Save All & Close',
        discardLabel: 'Discard & Close',
        onSave: () => {
          Promise.all(dirty.map((d) => invoke('save_pdf', { path: d.path, dest: null, removePassword: removes_password(d) })))
            .then(() => { for (const d of dirty) patch_doc(d.path, { modified: false, unlockSaved: removes_password(d) }) })
            .catch((e) => set_toast(String(e)))
            .finally(() => void invoke('confirm_close'))
        },
        onDiscard: () => void invoke('confirm_close'),
      })
    })
    return () => { unsub.then((f) => f()) }
  }, [])

  async function handle_open() {
    const picked = await open({
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      defaultPath: last_open_dir ?? undefined,
    }).catch(() => null)
    if (typeof picked !== 'string') return
    const dir = dirname(picked)
    set_last_open_dir(dir)
    void invoke('set_last_open_dir', { dir })
    await open_path(picked)
  }

  function handle_close_doc(path: string) {
    void invoke('close_pdf', { path })
    set_docs((prev) => {
      const next = prev.filter((d) => d.path !== path)
      if (active_path === path) set_active_path(next.length > 0 ? next[next.length - 1].path : null)
      return next
    })
    set_search_results(null)
  }

  function handle_move_doc(path: string, target_path: string) {
    set_docs((prev) => {
      const from = prev.findIndex((d) => d.path === path)
      const to = prev.findIndex((d) => d.path === target_path)
      if (from < 0 || to < 0 || from === to) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  async function handle_detach_doc(path: string) {
    const doc = docs.find((d) => d.path === path)
    if (!doc) return
    if (doc.modified) {
      set_toast(`${doc_title(doc)} has unsaved changes, so it was not moved to a new window. Save it first.`)
      return
    }
    try {
      await invoke('detach_tab', { path })
    } catch (e) {
      set_toast(`Could not open ${doc_title(doc)} in a new window: ${e}`)
      return
    }
    handle_close_doc(path)
  }

  function handle_close_all_tabs() {
    set_docs((prev) => {
      for (const d of prev) void invoke('close_pdf', { path: d.path })
      return []
    })
    set_active_path(null)
    set_search_results(null)
  }

  return { handle_close_all_tabs, handle_close_doc, handle_detach_doc, handle_move_doc, handle_open }
}
