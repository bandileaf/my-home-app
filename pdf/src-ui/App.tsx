import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { ThumbnailPanel } from './components/ThumbnailPanel'
import { SearchPanel } from './components/SearchPanel'
import { TimelinePanel } from './components/TimelinePanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { Viewer } from './components/Viewer'
import { HomeScreen } from './components/HomeScreen'
import { load_recent, push_recent } from './recent'
import type { DocumentSearchResult, Metadata, OutlineNode, PageSize, RecentFile, SearchOptions, SearchScope } from './types'
import './pdf.css'

const DEFAULT_DPI = 150
const DEFAULT_SIDEPANEL_WIDTH = 240
const MIN_SIDEPANEL_WIDTH = 170
const MAX_SIDEPANEL_WIDTH = 480

interface OpenDoc {
  path: string
  meta: Metadata
  pageSize: PageSize | null
  pageIndex: number
  scrollEpoch: number // bump this to force the Viewer to jump to pageIndex
  dpi: number
  rotation: number // 0 | 90 | 180 | 270
  pageView: 'single' | 'two'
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
  const [viewport_width, set_viewport_width] = useState(0)
  const [sidebar_visible, set_sidebar_visible] = useState(true)

  const active = docs.find((d) => d.path === active_path) ?? null

  useEffect(() => { set_recent(load_recent()) }, [])

  // File > Open Recent 네이티브 메뉴를 최근 파일 목록이 바뀔 때마다 다시 채운다.
  useEffect(() => {
    void invoke('set_recent_menu', { paths: recent.map((f) => f.path) })
  }, [recent])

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
        path: target_path, meta: m, pageSize: null, pageIndex: 0, scrollEpoch: 0,
        dpi: DEFAULT_DPI, rotation: 0, pageView: 'single', error: null, outline: null,
      }
      set_docs((prev) => [...prev, new_doc])
      set_active_path(target_path)
      set_panel('pages')
      set_recent(push_recent(target_path))
      // 북마크(목차)가 하나도 없는 문서는 Index 패널이 비어 보이므로, 그 대신
      // 바로 쓸 수 있는 페이지 썸네일 패널을 기본으로 보여준다.
      invoke<OutlineNode[]>('get_outline', { path: target_path })
        .then((outline) => {
          patch_doc(target_path, { outline })
          if (outline.length === 0) set_panel('thumbnails')
        })
        .catch(() => {
          patch_doc(target_path, { outline: [] })
          set_panel('thumbnails')
        })
      invoke<PageSize>('get_page_size', { path: target_path, pageIndex: 0 })
        .then((pageSize) => patch_doc(target_path, { pageSize }))
        .catch((e) => patch_doc(target_path, { error: String(e) }))
    } catch (e) {
      // 문서를 열지 못하면 탭 자체를 만들지 않고, 지금 보고 있는 탭에 에러만 띄운다
      if (active_path) patch_doc(active_path, { error: String(e) })
    }
  }, [docs, active_path])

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

  // 네이티브 File 메뉴(Open.../Open Recent/Close Tab)에서 보내는 이벤트
  useEffect(() => {
    const unsub_open = listen('menu-open', () => { void handle_open() })
    const unsub_open_path = listen<string>('menu-open-path', (e) => { void open_path(e.payload) })
    const unsub_close = listen('menu-close-tab', () => { if (active_path) handle_close_doc(active_path) })
    return () => { unsub_open.then((f) => f()); unsub_open_path.then((f) => f()); unsub_close.then((f) => f()) }
  }, [active_path, open_path])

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

  // 명시적 이동(목차/검색 결과 클릭, 페이지 번호 입력) — scrollEpoch를 올려서
  // Viewer가 실제로 그 페이지로 스크롤을 점프하게 만든다.
  function handle_go_to_page(path: string, index: number) {
    const doc = docs.find((d) => d.path === path)
    if (!doc) return
    patch_doc(path, { pageIndex: index, scrollEpoch: doc.scrollEpoch + 1 })
    if (path !== active_path) set_active_path(path)
  }

  // 사용자가 손으로 스크롤해서 현재 페이지가 바뀐 경우 — 점프는 아니므로
  // scrollEpoch는 그대로 둔다(Viewer 쪽 스크롤 위치를 건드리지 않기 위해).
  function handle_page_change(path: string, index: number) {
    patch_doc(path, { pageIndex: index })
  }

  // scrollEpoch는 일부러 안 올린다 — 줌은 지금 보던 위치를 비율로 유지해야
  // 하는데(Viewer가 알아서 처리), scrollEpoch는 "페이지 맨 위로 점프"용이라
  // 같이 올리면 줌마다 보던 위치를 잃고 페이지 꼭대기로 튕기는 문제가 있었다.
  function handle_zoom(next_dpi: number) {
    if (!active) return
    patch_doc(active.path, { dpi: next_dpi })
  }

  function handle_rotate() {
    if (!active) return
    patch_doc(active.path, { rotation: (active.rotation + 90) % 360 })
  }

  function handle_toggle_page_view() {
    if (!active) return
    patch_doc(active.path, { pageView: active.pageView === 'two' ? 'single' : 'two' })
  }

  // 뷰어 폭에 페이지 가로폭이 딱 맞도록 dpi를 역산한다.
  function handle_fit_width() {
    if (!active || !active.pageSize || viewport_width === 0) return
    const swapped = active.rotation === 90 || active.rotation === 270
    const width_pt = swapped ? active.pageSize.height : active.pageSize.width
    const usable_px = viewport_width - 48 // .pdf-viewer의 좌우 padding(24px * 2)
    const next_dpi = Math.max(40, Math.min(400, Math.floor((usable_px / width_pt) * 72)))
    handle_zoom(next_dpi)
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
      <Toolbar
        pageIndex={active?.pageIndex ?? 0}
        pageCount={active?.meta.pageCount ?? 0}
        dpi={active?.dpi ?? DEFAULT_DPI}
        onGoToPage={(index) => { if (active) handle_go_to_page(active.path, index) }}
        onZoom={handle_zoom}
        onFitWidth={handle_fit_width}
        onRotate={handle_rotate}
        pageView={active?.pageView ?? 'single'}
        onTogglePageView={handle_toggle_page_view}
        sidebarVisible={sidebar_visible}
        onToggleSidebar={() => set_sidebar_visible((v) => !v)}
        onToggleSearch={() => { set_panel('search'); set_sidebar_visible(true) }}
      />
      <div className="pdf-main-row">
        <ActivityBar active={panel} onChange={(k) => { set_panel(k); set_sidebar_visible(true) }} onOpen={handle_open} />

        {sidebar_visible && (
        <div className="pdf-sidepanel" style={{ width: sidepanel_width }}>
          {panel === 'pages' && (
            <Sidebar outline={active?.outline ?? null} activePage={active?.pageIndex ?? 0}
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
          {panel === 'timeline' && <TimelinePanel recent={recent} onOpen={open_path} />}
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>
        )}

        <div className="pdf-editor-area">
          {docs.length > 0 && (
            <TabBar
              tabs={docs.map((d) => ({ path: d.path, title: doc_title(d) }))}
              activePath={active_path}
              onSelect={set_active_path}
              onClose={handle_close_doc}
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
              onPageChange={(index) => handle_page_change(active.path, index)}
              onViewportWidth={set_viewport_width}
              error={active.error}
            />
          ) : (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>
      </div>

      {active && <StatusBar pageIndex={active.pageIndex} pageCount={active.meta.pageCount} dpi={active.dpi} />}
    </div>
  )
}
