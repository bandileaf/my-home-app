import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { SearchPanel } from './components/SearchPanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { Viewer } from './components/Viewer'
import { HomeScreen } from './components/HomeScreen'
import { load_recent, push_recent } from './recent'
import type { DocumentSearchResult, Metadata, OutlineNode, RecentFile, SearchOptions, SearchScope } from './types'
import './pdf.css'

const DEFAULT_DPI = 150
const DEFAULT_SIDEPANEL_WIDTH = 240
const MIN_SIDEPANEL_WIDTH = 170
const MAX_SIDEPANEL_WIDTH = 480

interface OpenDoc {
  path: string
  meta: Metadata
  pageIndex: number
  dpi: number
  image: string | null
  loading: boolean
  error: string | null
  outline: OutlineNode[] | null
}

function doc_title(doc: OpenDoc): string {
  const file_name = doc.path.split(/[\\/]/).pop() ?? 'Family PDF'
  return doc.meta.title ?? file_name
}

export function App() {
  const [recent, set_recent] = useState<RecentFile[]>([])
  const [docs, set_docs] = useState<OpenDoc[]>([])
  const [active_path, set_active_path] = useState<string | null>(null)
  const [panel, set_panel] = useState<SidePanelKind>('pages')
  const [search_results, set_search_results] = useState<DocumentSearchResult[] | null>(null)
  const [sidepanel_width, set_sidepanel_width] = useState(DEFAULT_SIDEPANEL_WIDTH)
  const [resizing, set_resizing] = useState(false)

  const active = docs.find((d) => d.path === active_path) ?? null

  useEffect(() => { set_recent(load_recent()) }, [])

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

  function patch_doc(path: string, patch: Partial<OpenDoc>) {
    set_docs((prev) => prev.map((d) => (d.path === path ? { ...d, ...patch } : d)))
  }

  const load_page = useCallback(async (path: string, index: number, zoom: number) => {
    patch_doc(path, { loading: true, error: null })
    try {
      const b64 = await invoke<string>('render_page', { path, pageIndex: index, dpi: zoom })
      patch_doc(path, { image: `data:image/png;base64,${b64}`, loading: false })
    } catch (e) {
      patch_doc(path, { error: String(e), loading: false })
    }
  }, [])

  // 이미 열려 있는 파일이면 그 탭을 활성화만 하고, 아니면 새 탭으로 연다 —
  // 드래그 드롭으로 또 다른 파일을 올렸을 때도 기존 탭은 그대로 두고 추가된다.
  const open_path = useCallback(async (target_path: string) => {
    if (docs.some((d) => d.path === target_path)) {
      set_active_path(target_path)
      set_panel('pages')
      return
    }
    try {
      const m = await invoke<Metadata>('open_pdf', { path: target_path })
      const new_doc: OpenDoc = {
        path: target_path, meta: m, pageIndex: 0, dpi: DEFAULT_DPI,
        image: null, loading: true, error: null, outline: null,
      }
      set_docs((prev) => [...prev, new_doc])
      set_active_path(target_path)
      set_panel('pages')
      set_recent(push_recent(target_path))
      invoke<OutlineNode[]>('get_outline', { path: target_path })
        .then((outline) => patch_doc(target_path, { outline }))
        .catch(() => patch_doc(target_path, { outline: [] }))
      await load_page(target_path, 0, DEFAULT_DPI)
    } catch (e) {
      // 문서를 열지 못하면 탭 자체를 만들지 않고, 지금 보고 있는 탭에 에러만 띄운다
      if (active_path) patch_doc(active_path, { error: String(e) })
    }
  }, [docs, active_path, load_page])

  // 창에 PDF 파일을 끌어다 놓으면 몇 개든 전부 새 탭으로 연다.
  useEffect(() => {
    const unsub = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      for (const p of event.payload.paths) {
        if (p.toLowerCase().endsWith('.pdf')) void open_path(p)
      }
    })
    return () => { unsub.then((f) => f()) }
  }, [open_path])

  // 네이티브 File 메뉴(Open.../Close Tab)에서 보내는 이벤트
  useEffect(() => {
    const unsub_open = listen('menu-open', () => { void handle_open() })
    const unsub_close = listen('menu-close-tab', () => { if (active_path) handle_close_doc(active_path) })
    return () => { unsub_open.then((f) => f()); unsub_close.then((f) => f()) }
  }, [active_path])

  async function handle_open() {
    const picked = await open({ filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (typeof picked === 'string') await open_path(picked)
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

  function handle_go_to_page(path: string, index: number) {
    const doc = docs.find((d) => d.path === path)
    if (!doc) return
    patch_doc(path, { pageIndex: index })
    load_page(path, index, doc.dpi)
  }

  function handle_zoom(next_dpi: number) {
    if (!active) return
    patch_doc(active.path, { dpi: next_dpi })
    load_page(active.path, active.pageIndex, next_dpi)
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
      if (active_path) patch_doc(active_path, { error: String(e) })
    }
  }

  return (
    <div className="pdf-app">
      <div className="pdf-main-row">
        <ActivityBar active={panel} onChange={set_panel} onOpen={handle_open} />

        <div className="pdf-sidepanel" style={{ width: sidepanel_width }}>
          {panel === 'pages' ? (
            <Sidebar outline={active?.outline ?? null} activePage={active?.pageIndex ?? 0}
              onJump={(index) => active && handle_go_to_page(active.path, index)} />
          ) : (
            <SearchPanel hasDoc={docs.length > 0} onSearch={handle_search} results={search_results}
              onJump={handle_go_to_page} getTitle={(path) => {
                const d = docs.find((x) => x.path === path)
                return d ? doc_title(d) : path
              }} />
          )}
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>

        <div className="pdf-editor-area">
          {docs.length > 0 && (
            <TabBar
              tabs={docs.map((d) => ({ path: d.path, title: doc_title(d) }))}
              activePath={active_path}
              onSelect={set_active_path}
              onClose={handle_close_doc}
            />
          )}
          {active && (
            <Toolbar
              pageIndex={active.pageIndex}
              pageCount={active.meta.pageCount}
              dpi={active.dpi}
              onGoToPage={(index) => handle_go_to_page(active.path, index)}
              onZoom={handle_zoom}
            />
          )}
          {active ? (
            <Viewer image={active.image} loading={active.loading} error={active.error} />
          ) : (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>
      </div>

      {active && <StatusBar pageIndex={active.pageIndex} pageCount={active.meta.pageCount} dpi={active.dpi} />}
    </div>
  )
}
