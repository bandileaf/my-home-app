import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { Viewer } from './components/Viewer'
import { HomeScreen } from './components/HomeScreen'
import { load_recent, push_recent } from './recent'
import type { Metadata, RecentFile, SearchMatch } from './types'
import './pdf.css'

const DEFAULT_DPI = 150

export function App() {
  const [recent, set_recent] = useState<RecentFile[]>([])
  const [path, set_path] = useState<string | null>(null)
  const [meta, set_meta] = useState<Metadata | null>(null)
  const [page_index, set_page_index] = useState(0)
  const [dpi, set_dpi] = useState(DEFAULT_DPI)
  const [image, set_image] = useState<string | null>(null)
  const [loading, set_loading] = useState(false)
  const [error, set_error] = useState<string | null>(null)
  const [search_results, set_search_results] = useState<SearchMatch[] | null>(null)

  useEffect(() => { set_recent(load_recent()) }, [])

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
    try {
      const m = await invoke<Metadata>('open_pdf', { path: target_path })
      set_path(target_path)
      set_meta(m)
      set_page_index(0)
      set_recent(push_recent(target_path))
      await load_page(0, dpi)
    } catch (e) {
      set_error(String(e))
    }
  }, [dpi, load_page])

  async function handle_open() {
    const picked = await open({ filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (typeof picked === 'string') await open_path(picked)
  }

  function handle_go_to_page(index: number) {
    set_page_index(index)
    load_page(index, dpi)
  }

  function handle_zoom(next_dpi: number) {
    set_dpi(next_dpi)
    load_page(page_index, next_dpi)
  }

  async function handle_search(query: string) {
    if (!query.trim()) { set_search_results(null); return }
    try {
      const results = await invoke<SearchMatch[]>('search_pdf', { query })
      set_search_results(results)
      if (results.length > 0) handle_go_to_page(results[0].pageIndex)
    } catch (e) {
      set_error(String(e))
    }
  }

  return (
    <div className="pdf-app">
      <Toolbar
        title={meta ? (meta.title ?? path?.split(/[\\/]/).pop() ?? null) : null}
        pageIndex={page_index}
        pageCount={meta?.pageCount ?? 0}
        dpi={dpi}
        onOpen={handle_open}
        onGoToPage={handle_go_to_page}
        onZoom={handle_zoom}
        onSearch={handle_search}
      />

      {search_results && (
        <div className="pdf-search-results">
          {search_results.length === 0
            ? <span>검색 결과 없음</span>
            : search_results.map((m) => (
                <button key={m.pageIndex} onClick={() => handle_go_to_page(m.pageIndex)}>
                  {m.pageIndex + 1}페이지
                </button>
              ))}
        </div>
      )}

      {meta ? (
        <div className="pdf-body">
          <Sidebar pageCount={meta.pageCount} activeIndex={page_index} onSelect={handle_go_to_page} />
          <Viewer
            image={image}
            loading={loading}
            error={error}
            canPrev={page_index > 0}
            canNext={page_index < (meta.pageCount ?? 1) - 1}
            onPrevPage={() => handle_go_to_page(page_index - 1)}
            onNextPage={() => handle_go_to_page(page_index + 1)}
          />
        </div>
      ) : (
        <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
      )}
    </div>
  )
}
