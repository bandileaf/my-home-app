import { useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { push_recent } from './recent'
import type { Metadata, OutlineNode, PageSize } from './types'
import { type AppContext, DEFAULT_DPI, type OpenDoc } from './App.types'
import { parse_custom_outline } from './App.utils'

export function use_documents(ctx: AppContext) {
  const { active_path, docs, password_chain, patch_doc, set_active_path, set_docs, set_panel, set_password_request, set_recent, set_toast } = ctx

  function ask_password(path: string, wrong: boolean): Promise<string | null> {
    const run = () => new Promise<string | null>((resolve) => {
      set_password_request({
        path,
        wrong,
        resolve: (password) => { set_password_request(null); resolve(password) },
      })
    })
    const next = password_chain.current.then(run, run)
    password_chain.current = next
    return next
  }

  async function open_with_password(path: string): Promise<{ meta: Metadata; locked: boolean } | null> {
    let password: string | null = null
    for (;;) {
      try {
        const meta = await invoke<Metadata>('open_pdf', { path, password })
        return { meta, locked: password !== null }
      } catch (e) {
        const message = String(e)
        const required = message.includes('PASSWORD_REQUIRED')
        const incorrect = message.includes('PASSWORD_INCORRECT')
        if (!required && !incorrect) throw e
        password = await ask_password(path, incorrect)
        if (password === null) return null
      }
    }
  }

  // If the file is already open, just activate that tab; otherwise open a new
  // one — dropping another file in also keeps existing tabs and adds to them.
  const open_path = useCallback(async (target_path: string) => {
    if (docs.some((d) => d.path === target_path)) {
      set_active_path(target_path)
      set_panel('pages')
      return
    }
    try {
      const opened = await open_with_password(target_path)
      if (!opened) return
      const m = opened.meta
      const new_doc: OpenDoc = {
        path: target_path, meta: m, pageSize: null, pageIndex: 0, scrollEpoch: 0,
        dpi: DEFAULT_DPI, rotation: 0, pageView: 'single', zoomMode: 'original', initialFitDone: false,
        error: null, outline: null, outlineIsCustom: false, modified: false,
        locked: opened.locked, keepLock: true, unlockSaved: false,
      }
      set_docs((prev) => [...prev, new_doc])
      set_active_path(target_path)
      set_panel('pages')
      set_recent(push_recent(target_path))
      // A document with no bookmarks (outline) at all leaves the Index panel
      // looking empty, so default to the immediately-useful page thumbnails
      // instead — unless a custom outline (AI panel's OUTLINE button) was
      // saved for this document in an earlier session, in which case that
      // stands in for the missing real one.
      invoke<OutlineNode[]>('get_outline', { path: target_path })
        .then(async (outline) => {
          if (outline.length === 0) {
            const custom = await invoke<string | null>('get_custom_outline', { path: target_path }).catch(() => null)
            if (custom) {
              patch_doc(target_path, { outline: parse_custom_outline(custom), outlineIsCustom: true })
              return
            }
          }
          patch_doc(target_path, { outline, outlineIsCustom: false })
          if (outline.length === 0) set_panel('thumbnails')
        })
        .catch(() => {
          patch_doc(target_path, { outline: [], outlineIsCustom: false })
          set_panel('thumbnails')
        })
      // We don't compute the default zoom (Fit Page) here — for a document
      // that's just now opening, the Viewer hasn't measured the viewport yet,
      // so viewport_size may still be 0, and applying it as-is would freeze
      // us at a fixed dpi. Instead we only store pageSize, and let the effect
      // below react once viewport_size actually arrives (safe against timing).
      invoke<PageSize>('get_page_size', { path: target_path, pageIndex: 0 })
        .then((pageSize) => patch_doc(target_path, { pageSize }))
        .catch((e) => patch_doc(target_path, { error: String(e) }))
    } catch (e) {
      // If the document fails to open, don't create a tab at all — report it
      // via a toast instead of stuffing the error into some unrelated tab.
      set_toast(String(e))
    }
  }, [docs, active_path])

  return { open_path }
}
