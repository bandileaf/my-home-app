import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { SearchPanel } from './components/SearchPanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { Viewer } from './components/Viewer'
import { HomeScreen } from './components/HomeScreen'
import { load_recent, push_recent } from './recent'
import type { Metadata, OutlineNode, RecentFile, SearchMatch, SearchOptions } from './types'
import './pdf.css'

const DEFAULT_DPI = 150
const DEFAULT_SIDEPANEL_WIDTH = 240
const MIN_SIDEPANEL_WIDTH = 170
const MAX_SIDEPANEL_WIDTH = 480

export function App() {
  const [recent, set_recent] = useState<RecentFile[]>([])
  const [path, set_path] = useState<string | null>(null)
  const [meta, set_meta] = useState<Metadata | null>(null)
  const [page_index, set_page_index] = useState(0)
  const [dpi, set_dpi] = useState(DEFAULT_DPI)
  const [image, set_image] = useState<string | null>(null)
  const [loading, set_loading] = useState(false)
  const [error, set_error] = useState<string | null>(null)
  const [panel, set_panel] = useState<SidePanelKind>('pages')
  const [search_results, set_search_results] = useState<SearchMatch[] | null>(null)
  const [outline, set_outline] = useState<OutlineNode[] | null>(null)
  const [sidepanel_width, set_sidepanel_width] = useState(DEFAULT_SIDEPANEL_WIDTH)
  const [resizing, set_resizing] = useState(false)

  useEffect(() => { set_recent(load_recent()) }, [])

  useEffect(() => {
    if (!resizing) return
    function on_move(e: MouseEvent) {
      const next = e.clientX - 48 // 액티비티바(48px) 너비만큼 보정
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

  const load_page = useCallback(async (index: number, zoom: number) => {
    set_loading(true)
    set_error(null)
    try {
      const b64 = await invoke<string>('render_page', { pageIndex: index, dpi: zoom })
      set_image(`data:image/png;base64,${b64}`)
    } catch (e) {
      set_error(String(e))
    } finally {
      set_loading(false)
    }
  }, [])

  const open_path = useCallback(async (target_path: string) => {
    set_error(null)
    set_search_results(null)
    set_panel('pages')
    try {
      const m = await invoke<Metadata>('open_pdf', { path: target_path })
      set_path(target_path)
      set_meta(m)
      set_page_index(0)
      set_recent(push_recent(target_path))
      invoke<OutlineNode[]>('get_outline').then(set_outline).catch(() => set_outline([]))
      await load_page(0, dpi)
    } catch (e) {
      set_error(String(e))
    }
  }, [dpi, load_page])

  async function handle_open() {
    const picked = await open({ filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (typeof picked === 'string') await open_path(picked)
  }

  function handle_close_doc() {
    set_path(null)
    set_meta(null)
    set_image(null)
    set_page_index(0)
    set_search_results(null)
    set_outline(null)
    set_error(null)
  }

  function handle_go_to_page(index: number) {
    set_page_index(index)
    load_page(index, dpi)
  }

  function handle_zoom(next_dpi: number) {
    set_dpi(next_dpi)
    load_page(page_index, next_dpi)
  }

  async function handle_search(query: string, opts: SearchOptions) {
    if (!query.trim()) { set_search_results(null); return }
    try {
      const results = await invoke<SearchMatch[]>('search_pdf', {
        query, matchCase: opts.matchCase, wholeWord: opts.wholeWord, useRegex: opts.useRegex,
      })
      set_search_results(results)
      if (results.length > 0) handle_go_to_page(results[0].pageIndex)
    } catch (e) {
      set_error(String(e))
    }
  }

  const file_name = path?.split(/[\\/]/).pop() ?? null
  const title = meta ? (meta.title ?? file_name ?? 'Family PDF') : null

  return (
    <div className="pdf-app">
      <div className="pdf-main-row">
        <ActivityBar active={panel} onChange={set_panel} onOpen={handle_open} />

        <div className="pdf-sidepanel" style={{ width: sidepanel_width }}>
          {panel === 'pages' ? (
            <Sidebar outline={outline} activePage={page_index} onJump={handle_go_to_page} />
          ) : (
            <SearchPanel hasDoc={!!meta} onSearch={handle_search} results={search_results} onJump={handle_go_to_page} />
          )}
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>

        <div className="pdf-editor-area">
          {meta && <TabBar title={title ?? 'Family PDF'} onClose={handle_close_doc} />}
          {meta && (
            <Toolbar
              pageIndex={page_index}
              pageCount={meta.pageCount}
              dpi={dpi}
              onGoToPage={handle_go_to_page}
              onZoom={handle_zoom}
            />
          )}
          {meta ? (
            <Viewer image={image} loading={loading} error={error} />
          ) : (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>
      </div>

      {meta && <StatusBar pageIndex={page_index} pageCount={meta.pageCount} dpi={dpi} />}
    </div>
  )
}
