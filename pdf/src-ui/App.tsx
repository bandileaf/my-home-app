import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { ActivityBarMenu, type ActivityBarMenuState } from './components/ActivityBarMenu'
import { SettingsDialog, type MetaStore } from './components/SettingsDialog'
import { AiPanel } from './components/AiPanel'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { ThumbnailPanel } from './components/ThumbnailPanel'
import { SearchPanel } from './components/SearchPanel'
import { TimelinePanel } from './components/TimelinePanel'
import { AnnotationPanel } from './components/AnnotationPanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { Viewer, type DrawingSelection, type HighlightSelection, type PageContextInfo } from './components/Viewer'
import { StickyNoteLayer, type NoteEditorState } from './components/StickyNoteLayer'
import { TabContextMenu, type TabMenuState } from './components/TabContextMenu'
import { HomeScreen } from './components/HomeScreen'
import { Toast } from './components/Toast'
import { ConfirmUnsavedDialog, type UnsavedPrompt } from './components/ConfirmUnsavedDialog'
import { PasswordDialog, type PasswordRequest } from './components/PasswordDialog'
import { load_recent, push_recent, remove_recent } from './recent'
import {
  HIGHLIGHT_COLOR_RGB, PEN_WIDTHS, drag_to_page_bounds, fraction_to_page_point, hex_to_rgb, unrotate_fraction,
  type ActivityBarItem, type AnnotationInfo, type AnnotationSort, type DefaultZoomMode, type DocumentSearchResult,
  type HighlightColor, type MarkDisplay, type Metadata, type OutlineNode, type PageSize,
  type RecentFile, type SearchOptions, type SearchScope,
} from './types'
import './pdf.css'

const DEFAULT_DPI = 150
const ORIGINAL_DPI = 72 // "Original Size" — 1 PDF point = 1 pixel
const DEFAULT_SIDEPANEL_WIDTH = 240
const MIN_SIDEPANEL_WIDTH = 170
const MAX_SIDEPANEL_WIDTH = 480
const DEFAULT_AI_PANEL_WIDTH = 320
const MIN_AI_PANEL_WIDTH = 260
const MAX_AI_PANEL_WIDTH = 560

// Turns the AI panel's Outline editor's raw text ("<level>\t<page>\t<title>"
// per line, 1-based level and page — see OUTLINE_PROMPT in lib.rs, the same
// format the AI is asked to produce and the user hand-edits) into the tree
// shape Sidebar.tsx already knows how to render, so documents with no real
// PDF outline can still get one without Sidebar needing to know this is a
// stand-in. Malformed/blank lines are skipped rather than thrown on, since
// this can come from free-form AI output or hand-editing.
function parse_custom_outline(raw: string): OutlineNode[] {
  const root: OutlineNode[] = []
  const stack: { level: number; node: OutlineNode }[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split('\t')
    if (parts.length < 3) continue
    const level = Math.max(1, parseInt(parts[0], 10) || 1)
    const page = parseInt(parts[1], 10)
    const pageIndex = Number.isFinite(page) && page > 0 ? page - 1 : null
    const title = parts.slice(2).join('\t').trim()
    if (!title) continue
    const node: OutlineNode = { title, pageIndex, children: [] }
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop()
    if (stack.length === 0) root.push(node)
    else stack[stack.length - 1].node.children.push(node)
    stack.push({ level, node })
  }
  return root
}

const DEFAULT_ACTIVITY_ITEMS: ActivityBarItem[] = [
  { kind: 'pages', visible: true },
  { kind: 'thumbnails', visible: true },
  { kind: 'search', visible: true },
  { kind: 'notes', visible: true },
  { kind: 'bookmarks', visible: true },
  { kind: 'timeline', visible: true },
]

interface OpenDoc {
  path: string
  meta: Metadata
  pageSize: PageSize | null
  pageIndex: number
  scrollEpoch: number // bump this to force the Viewer to jump to pageIndex
  dpi: number
  rotation: number // 0 | 90 | 180 | 270
  pageView: 'single' | 'two'
  // 'fitWidth'/'fitPage' keep re-fitting dpi whenever viewport/document size
  // changes; 'original' leaves dpi alone (manual zoom only).
  zoomMode: DefaultZoomMode
  initialFitDone: boolean // whether the default zoom has been applied once for this document
  error: string | null
  outline: OutlineNode[] | null
  // Whether `outline` is the AI panel's custom outline (a PDF attachment
  // this app wrote) rather than the document's own real PDF Outline — see
  // Sidebar's isCustom prop, which uses this to change its header text.
  outlineIsCustom: boolean
  modified: boolean // true once a mark/note/delete has changed the in-memory doc since the last Save
  locked: boolean
  keepLock: boolean
  unlockSaved: boolean
}

function removes_password(doc: OpenDoc | null | undefined): boolean {
  return !!doc && doc.locked && !doc.keepLock
}

// The tab label is always the actual file name — a PDF's embedded
// metadata Title can be stale or simply wrong (e.g. copied from an
// unrelated template) and has nothing to do with which file is actually
// open, which is what the tab needs to communicate unambiguously.
function doc_title(doc: OpenDoc): string {
  return doc.path.split(/[\\/]/).pop() ?? 'Family PDF'
}

function dirname(path: string): string {
  const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return idx >= 0 ? path.slice(0, idx) : path
}

// Inverts the dpi so the page fits the usable area left after subtracting
// .pdf-viewer's padding (24 top, 24 left/right, 0 bottom). Fit Width/Fit Page/
// the default zoom on first opening a document all share these two functions.
function compute_fit_width_dpi(pageSize: PageSize, rotation: number, viewport_width: number): number {
  const swapped = rotation === 90 || rotation === 270
  const width_pt = swapped ? pageSize.height : pageSize.width
  const usable_w = viewport_width - 48
  return Math.max(40, Math.min(400, Math.floor((usable_w / width_pt) * 72)))
}

function compute_fit_page_dpi(pageSize: PageSize, rotation: number, viewport: { width: number; height: number }): number {
  const swapped = rotation === 90 || rotation === 270
  const width_pt = swapped ? pageSize.height : pageSize.width
  const height_pt = swapped ? pageSize.width : pageSize.height
  const dpi_w = ((viewport.width - 48) / width_pt) * 72
  const dpi_h = ((viewport.height - 24) / height_pt) * 72
  return Math.max(40, Math.min(400, Math.floor(Math.min(dpi_w, dpi_h))))
}

export function App() {
  const [recent, set_recent] = useState<RecentFile[]>([])
  const [docs, set_docs] = useState<OpenDoc[]>([])
  const [active_path, set_active_path] = useState<string | null>(null)
  const [panel, set_panel] = useState<SidePanelKind>('pages')
  const [search_results, set_search_results] = useState<DocumentSearchResult[] | null>(null)
  const [sidepanel_width, set_sidepanel_width] = useState(DEFAULT_SIDEPANEL_WIDTH)
  const [resizing, set_resizing] = useState(false)
  const [ai_panel_width, set_ai_panel_width] = useState(DEFAULT_AI_PANEL_WIDTH)
  const [ai_resizing, set_ai_resizing] = useState(false)
  const [viewport_size, set_viewport_size] = useState({ width: 0, height: 0 })
  const [sidebar_visible, set_sidebar_visible] = useState(true)
  const [presentation, set_presentation] = useState(false)
  const presentation_restore_ref = useRef<{ dpi: number; pageView: 'single' | 'two' } | null>(null)
  const [refresh_token, set_refresh_token] = useState(0)
  const [context_menu, set_context_menu] = useState<PageContextInfo | null>(null)
  const [note_editor, set_note_editor] = useState<NoteEditorState | null>(null)
  const [tab_menu, set_tab_menu] = useState<TabMenuState | null>(null)
  const [activity_menu, set_activity_menu] = useState<ActivityBarMenuState | null>(null)
  // Popup for cases like print/save/search where "the document on screen is
  // fine, only this action failed" — different from Viewer's full-screen error
  // (used when the document itself can't be opened).
  const [toast, set_toast] = useState<string | null>(null)
  const [annotations, set_annotations] = useState<AnnotationInfo[]>([])
  const [mark_display, set_mark_display] = useState<MarkDisplay>('icon')
  const [unsaved_prompt, set_unsaved_prompt] = useState<UnsavedPrompt | null>(null)
  const [notes_sort, set_notes_sort] = useState<AnnotationSort>('page')
  const [bookmarks_sort, set_bookmarks_sort] = useState<AnnotationSort>('page')
  const [last_open_dir, set_last_open_dir] = useState<string | null>(null)
  const [activity_items, set_activity_items] = useState<ActivityBarItem[]>(DEFAULT_ACTIVITY_ITEMS)
  const [settings_open, set_settings_open] = useState(false)
  const [password_request, set_password_request] = useState<PasswordRequest | null>(null)
  const password_chain = useRef<Promise<unknown>>(Promise.resolve())
  const [highlight_mode, set_highlight_mode] = useState(false)
  const [highlight_color, set_highlight_color] = useState<HighlightColor>('yellow')
  // Edit mode (was "텍스트만 강조 표시" — that toggle was repurposed): off by
  // default; when on, existing highlights on the page get a dashed outline,
  // clicking one selects it (bold dashed outline), and Delete removes it.
  // Not persisted — always starts off, unlike Sidebar/AI panel visibility.
  const [edit_mode, set_edit_mode] = useState(false)
  // Erase mode: off by default; shares edit mode's dashed-outline overlay
  // (so there's something to click), but clicking one deletes it directly —
  // no select-then-Delete-key step.
  const [erase_mode, set_erase_mode] = useState(false)
  const [draw_mode, set_draw_mode] = useState(false)
  const [pen_color, set_pen_color] = useState('#000000')
  const [pen_width, set_pen_width] = useState<number>(PEN_WIDTHS[0])
  const [ai_panel_open, set_ai_panel_open] = useState(false)
  const [ai_executor, set_ai_executor] = useState('')
  const [meta_store, set_meta_store] = useState<MetaStore>('embedded')
  const [ai_source, set_ai_source] = useState('')
  // The window's close-requested listener fires outside React's render cycle,
  // so it needs a way to read the latest tab state rather than whatever was
  // captured when the listener was first attached.
  const docs_ref = useRef(docs)
  docs_ref.current = docs

  const active = docs.find((d) => d.path === active_path) ?? null

  useEffect(() => { set_recent(load_recent()) }, [])

  // Sticky note/bookmark list — refetched whenever the tab changes (active_path)
  // or refresh_token bumps because something was added/removed.
  useEffect(() => {
    if (!active_path) { set_annotations([]); return }
    invoke<AnnotationInfo[]>('list_annotations', { path: active_path })
      .then(set_annotations)
      .catch(() => set_annotations([]))
  }, [active_path, refresh_token])

  // Pulls the tabs that were open in the last session (session.toml) once on
  // startup, opens them all in order, and restores whichever one was active
  // (open_path makes each file active as it opens, so we need to override
  // that once more at the end).
  useEffect(() => {
    invoke<{
      openFiles: string[]; launchFiles: string[]; activeFile: string | null; markDisplay: MarkDisplay
      notesSort: AnnotationSort; bookmarksSort: AnnotationSort
      lastOpenDir: string | null; activityBar: ActivityBarItem[]; aiExecutor: string; aiSource: string
      sidebarVisible: boolean; aiPanelOpen: boolean; metaStore: MetaStore
    }>('take_startup_state').then(async ({
      openFiles, launchFiles, activeFile, markDisplay, notesSort, bookmarksSort, lastOpenDir, activityBar, aiExecutor, aiSource,
      sidebarVisible, aiPanelOpen, metaStore,
    }) => {
      set_mark_display(markDisplay)
      set_notes_sort(notesSort)
      set_bookmarks_sort(bookmarksSort)
      set_last_open_dir(lastOpenDir)
      if (activityBar.length > 0) set_activity_items(activityBar)
      set_ai_executor(aiExecutor)
      set_ai_source(aiSource)
      set_sidebar_visible(sidebarVisible)
      set_ai_panel_open(aiPanelOpen)
      set_meta_store(metaStore)
      for (const path of openFiles) await open_path(path)
      if (launchFiles.length > 0) {
        for (const path of launchFiles) await open_path(path)
      } else if (activeFile) {
        set_active_path(activeFile)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tells the backend whenever tab state (open file order + active tab)
  // changes, so that copy gets written into session.toml on close.
  useEffect(() => {
    void invoke('set_session_tabs', { openFiles: docs.map((d) => d.path), activeFile: active_path })
  }, [docs, active_path])

  // Switching tabs makes any context menu/sticky-note input form that was
  // open for the previous tab meaningless.
  useEffect(() => { set_context_menu(null); set_note_editor(null) }, [active_path])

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

  function patch_doc(path: string, patch: Partial<OpenDoc>) {
    set_docs((prev) => prev.map((d) => (d.path === path ? { ...d, ...patch } : d)))
  }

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

  // Explicit navigation (outline/search result click, page number entry) —
  // bumps scrollEpoch so the Viewer actually jumps/scrolls to that page.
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

  function persist_activity_items(items: ActivityBarItem[]) {
    set_activity_items(items)
    void invoke('set_activity_bar', { items })
    // If that just hid the currently open panel, fall back to the first one
    // still visible rather than leaving the sidebar on a panel with no icon.
    const still_visible = items.some((it) => it.visible && it.kind === panel)
    if (!still_visible) {
      const fallback = items.find((it) => it.visible)
      if (fallback) set_panel(fallback.kind as SidePanelKind)
    }
  }

  function handle_activity_move(kind: SidePanelKind, dir: -1 | 1) {
    const index = activity_items.findIndex((it) => it.kind === kind)
    const swap_with = index + dir
    if (index < 0 || swap_with < 0 || swap_with >= activity_items.length) return
    const next = [...activity_items]
    ;[next[index], next[swap_with]] = [next[swap_with], next[index]]
    persist_activity_items(next)
  }

  function handle_activity_reorder(dragged_kind: SidePanelKind, target_kind: SidePanelKind) {
    const dragged_index = activity_items.findIndex((it) => it.kind === dragged_kind)
    const target_index = activity_items.findIndex((it) => it.kind === target_kind)
    if (dragged_index < 0 || target_index < 0) return
    const next = [...activity_items]
    const [moved] = next.splice(dragged_index, 1)
    next.splice(next.findIndex((it) => it.kind === target_kind), 0, moved)
    persist_activity_items(next)
  }

  function handle_activity_toggle_visible(kind: SidePanelKind) {
    persist_activity_items(activity_items.map((it) => (it.kind === kind ? { ...it, visible: !it.visible } : it)))
  }

  // Acrobat's "Full Screen Mode" (presentation mode) — puts the window into OS
  // fullscreen and strips out the toolbar/sidebar/tab bar/status bar, showing
  // one page at a time filling the screen. Saves dpi/pageView before entering
  // and restores them on exit.
  async function enter_presentation() {
    if (!active) return
    presentation_restore_ref.current = { dpi: active.dpi, pageView: active.pageView }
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

  // In presentation mode: keyboard navigation to the next/previous page, Esc to exit.
  useEffect(() => {
    if (!presentation || !active) return
    const path = active.path
    const last = active.meta.pageCount - 1
    const current = active.pageIndex
    function on_key(e: KeyboardEvent) {
      if (e.key === 'Escape') { void exit_presentation(); return }
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault()
        handle_go_to_page(path, Math.min(current + 1, last))
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
        e.preventDefault()
        handle_go_to_page(path, Math.max(current - 1, 0))
      }
    }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, active?.path, active?.pageIndex, active?.meta.pageCount])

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
    const { left, right, top, bottom } = drag_to_page_bounds(u1, v1, u2, v2, active.rotation, active.pageSize)
    try {
      await invoke('add_highlight', {
        path: active.path, pageIndex, left, bottom, right, top,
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
  // drag_to_page_bounds, since this is an open polyline, not a rectangle).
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

  // Restores "Save Image As.../Copy Image/Copy Image Link", which WebView2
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

  async function handle_copy_image() {
    if (!context_menu?.imageDataUrl) return
    const data_url = context_menu.imageDataUrl
    set_context_menu(null)
    const blob = await (await fetch(data_url)).blob()
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
  }

  async function handle_copy_image_link() {
    if (!context_menu?.imageDataUrl) return
    const data_url = context_menu.imageDataUrl
    set_context_menu(null)
    await navigator.clipboard.writeText(data_url)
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

  async function handle_search(query: string, opts: SearchOptions, scope: SearchScope) {
    if (!query.trim()) { set_search_results(null); return }
    try {
      const results = await invoke<DocumentSearchResult[]>('search_pdf', {
        scope, path: scope === 'current' ? active_path : undefined,
        query, matchCase: opts.matchCase, wholeWord: opts.wholeWord, useRegex: opts.useRegex,
      })
      set_search_results(results)
      const first = results[0]?.matches[0]
      if (first) handle_go_to_page(results[0].path, first.pageIndex)
    } catch (e) {
      set_toast(String(e))
    }
  }

  return (
    <div className="pdf-app">
      {!presentation && (
      <Toolbar
        pageIndex={active?.pageIndex ?? 0}
        pageCount={active?.meta.pageCount ?? 0}
        dpi={active?.dpi ?? DEFAULT_DPI}
        onGoToPage={(index) => { if (active) handle_go_to_page(active.path, index) }}
        onZoom={handle_zoom}
        fitWidthOn={active?.zoomMode === 'fitWidth'}
        onToggleFitWidth={handle_toggle_fit_width}
        fitPageOn={active?.zoomMode === 'fitPage'}
        onToggleFitPage={handle_toggle_fit_page}
        onRotate={handle_rotate}
        pageView={active?.pageView ?? 'single'}
        onTogglePageView={handle_toggle_page_view}
        onPrint={handle_print}
        onSave={handle_save}
        saveDisabled={!((active?.modified ?? false) || (removes_password(active) && !active?.unlockSaved))}
        onSaveAs={() => void handle_save_as()}
        lockedDoc={active?.locked ?? false}
        keepLock={active?.keepLock ?? true}
        onToggleKeepLock={() => { if (active) patch_doc(active.path, { keepLock: !active.keepLock, unlockSaved: false }) }}
        presentation={presentation}
        onTogglePresentation={handle_toggle_presentation}
        sidebarVisible={sidebar_visible}
        onToggleSidebar={() => update_sidebar_visible(!sidebar_visible)}
        onToggleSearch={() => { set_panel('search'); update_sidebar_visible(true) }}
        markDisplay={mark_display}
        onCycleMarkDisplay={handle_cycle_mark_display}
        highlightModeOn={highlight_mode}
        onToggleHighlightMode={() => { set_highlight_mode((v) => !v); set_draw_mode(false) }}
        highlightColor={highlight_color}
        onChangeHighlightColor={set_highlight_color}
        editMode={edit_mode}
        onToggleEditMode={() => set_edit_mode((v) => !v)}
        eraseModeOn={erase_mode}
        onToggleEraseMode={() => set_erase_mode((v) => !v)}
        drawModeOn={draw_mode}
        onToggleDrawMode={() => { set_draw_mode((v) => !v); set_highlight_mode(false) }}
        penColor={pen_color}
        onChangePenColor={set_pen_color}
        penWidth={pen_width}
        onChangePenWidth={set_pen_width}
        aiPanelOpen={ai_panel_open}
        onToggleAiPanel={() => update_ai_panel_open(!ai_panel_open)}
        onOpenSettings={() => set_settings_open(true)}
      />
      )}
      <div className="pdf-main-row">
        {!presentation && (
          <ActivityBar
            items={activity_items}
            active={panel}
            onChange={(k) => { set_panel(k); update_sidebar_visible(true) }}
            onOpen={handle_open}
            onContextMenu={(clientX, clientY, targetKind) => set_activity_menu({ clientX, clientY, targetKind })}
            onReorder={handle_activity_reorder}
          />
        )}

        {!presentation && sidebar_visible && (
        <div className="pdf-sidepanel" style={{ width: sidepanel_width }} onContextMenu={(e) => e.preventDefault()}>
          {panel === 'pages' && (
            <Sidebar outline={active?.outline ?? null} isCustom={active?.outlineIsCustom ?? false} activePage={active?.pageIndex ?? 0}
              onJump={(index) => active && handle_go_to_page(active.path, index)} />
          )}
          {panel === 'thumbnails' && (
            <ThumbnailPanel path={active?.path ?? null} pageCount={active?.meta.pageCount ?? 0}
              pageSize={active?.pageSize ?? null} rotation={active?.rotation ?? 0} activePage={active?.pageIndex ?? 0}
              onJump={(index) => active && handle_go_to_page(active.path, index)} />
          )}
          {panel === 'search' && (
            <SearchPanel hasDoc={docs.length > 0} onSearch={handle_search} results={search_results}
              onJump={handle_go_to_page} getTitle={(path) => {
                const d = docs.find((x) => x.path === path)
                return d ? doc_title(d) : path
              }} />
          )}
          {panel === 'notes' && (
            <AnnotationPanel title="Sticky Notes" kind="note" hasDoc={!!active} annotations={annotations}
              sort={notes_sort}
              onChangeSort={(s) => { set_notes_sort(s); void invoke('set_annotation_sort', { kind: 'note', sort: s }) }}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          )}
          {panel === 'bookmarks' && (
            <AnnotationPanel title="Bookmarks" kind="bookmark" hasDoc={!!active} annotations={annotations}
              sort={bookmarks_sort}
              onChangeSort={(s) => { set_bookmarks_sort(s); void invoke('set_annotation_sort', { kind: 'bookmark', sort: s }) }}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          )}
          {panel === 'timeline' && (
            <TimelinePanel
              recent={recent}
              openPaths={docs.map((d) => d.path)}
              onOpen={open_path}
              onRemove={(path) => set_recent(remove_recent(path))}
            />
          )}
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>
        )}

        <div
          className={`pdf-editor-area ${presentation ? 'pdf-editor-area-presentation' : ''}`}
          // In presentation mode, clicking the page goes to the next page —
          // the same convention as a PowerPoint slideshow. (While zoomed in
          // and panning, the Viewer's own drag handling takes it first, so it
          // never reaches here.)
          onClick={presentation && active ? () => handle_go_to_page(active.path, Math.min(active.pageIndex + 1, active.meta.pageCount - 1)) : undefined}
        >
          {!presentation && docs.length > 0 && (
            <TabBar
              tabs={docs.map((d) => ({ path: d.path, title: doc_title(d), modified: d.modified }))}
              activePath={active_path}
              onSelect={set_active_path}
              onClose={handle_close_doc}
              onContextMenu={(path, clientX, clientY) => set_tab_menu({ path, clientX, clientY })}
              onMove={handle_move_doc}
              onDetach={(path) => void handle_detach_doc(path)}
            />
          )}
          {active ? (
            <Viewer
              key={active.path}
              path={active.path}
              pageCount={active.meta.pageCount}
              pageSize={active.pageSize}
              dpi={active.dpi}
              rotation={active.rotation}
              pageView={active.pageView}
              pageIndex={active.pageIndex}
              scrollEpoch={active.scrollEpoch}
              refreshToken={refresh_token}
              annotations={annotations}
              markDisplay={mark_display}
              highlightMode={highlight_mode}
              highlightColor={highlight_color}
              editMode={edit_mode}
              eraseMode={erase_mode}
              drawMode={draw_mode}
              penColor={pen_color}
              penWidth={pen_width}
              onPageChange={(index) => handle_page_change(active.path, index)}
              onViewportSize={set_viewport_size}
              onPageContextMenu={(info) => { set_context_menu(info); set_note_editor(null) }}
              onMarkDoubleClick={handle_mark_double_click}
              onHighlight={(s) => void handle_highlight_selection(s)}
              onDraw={(s) => void handle_draw_selection(s)}
              onDeleteHighlight={(pageIndex, highlightIndex) => void handle_delete_highlight(pageIndex, highlightIndex)}
              onEraseClick={(pageIndex, x, y) => void handle_erase_click_at(pageIndex, x, y)}
              error={active.error}
            />
          ) : (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>

        {!presentation && ai_panel_open && (
          <AiPanel
            path={active?.path ?? null}
            onClose={() => update_ai_panel_open(false)}
            width={ai_panel_width}
            resizing={ai_resizing}
            onResizeStart={() => set_ai_resizing(true)}
            onChanged={() => { if (active) patch_doc(active.path, { modified: true }) }}
            onOutlineSaved={(raw) => {
              if (!active) return
              patch_doc(active.path, { outline: parse_custom_outline(raw), outlineIsCustom: true })
              set_panel('pages')
              update_sidebar_visible(true)
            }}
            onOutlineDeleted={() => {
              if (!active) return
              patch_doc(active.path, { outline: [], outlineIsCustom: false })
              if (panel === 'pages') set_panel('thumbnails')
            }}
          />
        )}
      </div>

      {!presentation && active && <StatusBar pageIndex={active.pageIndex} pageCount={active.meta.pageCount} dpi={active.dpi} />}

      <StickyNoteLayer
        contextMenu={context_menu}
        onAddNote={open_note_editor}
        onAddBookmark={handle_add_bookmark}
        onSaveImageAs={() => void handle_save_image_as()}
        onCopyImage={() => void handle_copy_image()}
        onCopyImageLink={() => void handle_copy_image_link()}
        onCloseMenu={() => set_context_menu(null)}
        noteEditor={note_editor}
        onTextChange={(text) => set_note_editor((prev) => (prev ? { ...prev, text } : prev))}
        onSave={() => void save_note()}
        onCancel={() => set_note_editor(null)}
      />

      <Toast message={toast} onDismiss={() => set_toast(null)} />

      <ConfirmUnsavedDialog prompt={unsaved_prompt} onCancel={() => set_unsaved_prompt(null)} />

      <ActivityBarMenu
        menu={activity_menu}
        items={activity_items}
        onMoveUp={(k) => handle_activity_move(k, -1)}
        onMoveDown={(k) => handle_activity_move(k, 1)}
        onToggleVisible={handle_activity_toggle_visible}
        onClose={() => set_activity_menu(null)}
      />

      <PasswordDialog request={password_request} />

      <SettingsDialog
        open={settings_open}
        aiExecutor={ai_executor}
        aiSource={ai_source}
        onSaveAi={(executor, source) => {
          set_ai_executor(executor)
          set_ai_source(source)
          void invoke('set_ai_executor', { executor })
          void invoke('set_ai_source', { source })
        }}
        metaStore={meta_store}
        onChangeMetaStore={(store) => {
          set_meta_store(store)
          void invoke('set_meta_store', { store }).then(() => set_refresh_token((t) => t + 1))
        }}
        onClose={() => set_settings_open(false)}
      />

      <TabContextMenu
        menu={tab_menu}
        onClose={() => { if (tab_menu) handle_close_doc(tab_menu.path); set_tab_menu(null) }}
        onCloseAllTabs={() => { handle_close_all_tabs(); set_tab_menu(null) }}
        onSave={() => {
          if (tab_menu) {
            const path = tab_menu.path
            invoke('save_pdf', { path, dest: null, removePassword: removes_password(docs.find((d) => d.path === path)) }).then(() => patch_doc(path, { modified: false, unlockSaved: removes_password(docs.find((d) => d.path === path)) })).catch((e) => set_toast(String(e)))
          }
          set_tab_menu(null)
        }}
        onCopyPath={() => { if (tab_menu) void navigator.clipboard.writeText(dirname(tab_menu.path)); set_tab_menu(null) }}
        onCopyFullPath={() => { if (tab_menu) void navigator.clipboard.writeText(tab_menu.path); set_tab_menu(null) }}
        onCloseMenu={() => set_tab_menu(null)}
      />
    </div>
  )
}
