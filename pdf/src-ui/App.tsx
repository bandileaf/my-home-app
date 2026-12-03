import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { ThumbnailPanel } from './components/ThumbnailPanel'
import { SearchPanel } from './components/SearchPanel'
import { TimelinePanel } from './components/TimelinePanel'
import { AnnotationPanel } from './components/AnnotationPanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { Viewer, type PageContextInfo } from './components/Viewer'
import { StickyNoteLayer, type NoteEditorState } from './components/StickyNoteLayer'
import { TabContextMenu, type TabMenuState } from './components/TabContextMenu'
import { HomeScreen } from './components/HomeScreen'
import { Toast } from './components/Toast'
import { load_recent, push_recent } from './recent'
import type { AnnotationInfo, DocumentSearchResult, Metadata, OutlineNode, PageSize, RecentFile, SearchOptions, SearchScope } from './types'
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
  fitPageOn: boolean // on이면 화면/문서 크기가 바뀔 때마다 계속 Fit Page를 다시 맞춘다
  initialFitDone: boolean // 문서를 열 때 한 번 Fit Page 기본값을 적용했는지
  error: string | null
  outline: OutlineNode[] | null
}

function doc_title(doc: OpenDoc): string {
  const file_name = doc.path.split(/[\\/]/).pop() ?? 'Family PDF'
  return doc.meta.title ?? file_name
}

// .pdf-viewer의 padding(상 24 / 좌우 24 / 하 0)만큼을 빼고 남는 실제 쓸 수
// 있는 영역에 페이지가 맞도록 dpi를 역산한다. Fit Width/Fit Page/문서를
// 처음 열었을 때의 기본 줌 모두 이 두 함수를 공유한다.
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
  const [viewport_size, set_viewport_size] = useState({ width: 0, height: 0 })
  const [sidebar_visible, set_sidebar_visible] = useState(true)
  const [presentation, set_presentation] = useState(false)
  const presentation_restore_ref = useRef<{ dpi: number; pageView: 'single' | 'two' } | null>(null)
  const [refresh_token, set_refresh_token] = useState(0)
  const [context_menu, set_context_menu] = useState<PageContextInfo | null>(null)
  const [note_editor, set_note_editor] = useState<NoteEditorState | null>(null)
  const [tab_menu, set_tab_menu] = useState<TabMenuState | null>(null)
  // 인쇄/저장/검색처럼 "지금 보던 문서는 멀쩡한데 이 동작만 실패"한 경우를 위한
  // 팝업 — Viewer의 전체 화면 에러(문서 자체가 안 열리는 경우)와는 다르다.
  const [toast, set_toast] = useState<string | null>(null)
  const [annotations, set_annotations] = useState<AnnotationInfo[]>([])

  const active = docs.find((d) => d.path === active_path) ?? null

  useEffect(() => { set_recent(load_recent()) }, [])

  // 포스트잇/북마크 목록 — 탭을 바꾸거나(active_path) 뭔가 추가/삭제돼서
  // refresh_token이 올라갈 때마다 다시 받아온다.
  useEffect(() => {
    if (!active_path) { set_annotations([]); return }
    invoke<AnnotationInfo[]>('list_annotations', { path: active_path })
      .then(set_annotations)
      .catch(() => set_annotations([]))
  }, [active_path, refresh_token])

  // 지난 세션에서 열려 있던 탭들(session.toml)을 시작할 때 한 번 당겨와서
  // 순서대로 다 열고, 그중 활성 탭이었던 걸로 되돌린다(open_path는 열 때마다
  // 그 파일을 활성으로 만들어서, 마지막에 한 번 더 덮어써야 한다).
  useEffect(() => {
    invoke<{ openFiles: string[]; activeFile: string | null }>('take_startup_state').then(async ({ openFiles, activeFile }) => {
      for (const path of openFiles) await open_path(path)
      if (activeFile) set_active_path(activeFile)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 탭 상태(열린 파일 순서 + 활성 탭)가 바뀔 때마다 백엔드에 알려서, 창을
  // 닫을 때 session.toml에 그 사본이 적히게 한다.
  useEffect(() => {
    void invoke('set_session_tabs', { openFiles: docs.map((d) => d.path), activeFile: active_path })
  }, [docs, active_path])

  // 탭을 바꾸면 이전 탭 기준으로 뜬 우클릭 메뉴/포스트잇 입력 폼은 의미가 없다.
  useEffect(() => { set_context_menu(null); set_note_editor(null) }, [active_path])

  // File > Open Recent 네이티브 메뉴를 최근 파일 목록이 바뀔 때마다 다시 채운다.
  useEffect(() => {
    void invoke('set_recent_menu', { paths: recent.map((f) => f.path) })
  }, [recent])

  // 열린 탭이 하나도 없으면 File > Close Tab/Close All Tabs를 회색으로 비활성화한다.
  useEffect(() => {
    void invoke('set_has_docs', { hasDocs: docs.length > 0 })
  }, [docs.length > 0])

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
        dpi: DEFAULT_DPI, rotation: 0, pageView: 'single', fitPageOn: false, initialFitDone: false,
        error: null, outline: null,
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
      // 기본 줌(Fit Page)은 여기서 바로 계산하지 않는다 — 막 처음 여는 문서면
      // Viewer가 아직 뷰 영역 크기를 측정하기 전이라 viewport_size가 아직
      // 0일 수 있어서, 그 경우 그대로 적용하면 고정 DPI로 굳어버린다. 대신
      // pageSize만 받아두고, 아래 effect가 viewport_size가 실제로 잡히는
      // 시점에 반응해서 적용하게 한다(타이밍에 안전).
      invoke<PageSize>('get_page_size', { path: target_path, pageIndex: 0 })
        .then((pageSize) => patch_doc(target_path, { pageSize }))
        .catch((e) => patch_doc(target_path, { error: String(e) }))
    } catch (e) {
      // 문서를 열지 못하면 탭 자체를 만들지 않는다 — 관계없는 다른 탭에 에러를
      // 박아넣는 대신 팝업으로 알린다.
      set_toast(String(e))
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

  // 네이티브 File 메뉴(Open.../Open Recent/Close Tab/Close All Tabs)에서 보내는 이벤트
  useEffect(() => {
    const unsub_open = listen('menu-open', () => { void handle_open() })
    const unsub_open_path = listen<string>('menu-open-path', (e) => { void open_path(e.payload) })
    const unsub_close = listen('menu-close-tab', () => { if (active_path) handle_close_doc(active_path) })
    const unsub_close_all = listen('menu-close-all-tabs', () => handle_close_all_tabs())
    return () => {
      unsub_open.then((f) => f()); unsub_open_path.then((f) => f())
      unsub_close.then((f) => f()); unsub_close_all.then((f) => f())
    }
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

  function handle_close_all_tabs() {
    set_docs((prev) => {
      for (const d of prev) void invoke('close_pdf', { path: d.path })
      return []
    })
    set_active_path(null)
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

  // Acrobat의 "Full Screen Mode"(프리젠테이션 모드) — 창을 OS 전체화면으로
  // 돌리고 툴바/사이드바/탭바/상태바를 다 걷어낸 채 한 장씩 화면에 꽉 차게
  // 보여준다. 들어가기 전 dpi/pageView를 저장해 두고 나올 때 되돌린다.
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

  // 문서를 열었을 때의 기본 줌(Fit Page) — pageSize와 viewport_size가 둘 다
  // 알려지는 순간(둘 중 뭐가 먼저 와도 상관없이) 딱 한 번만 적용한다. 열자마자
  // 바로 계산하지 않는 이유는 위 open_path 주석 참고.
  useEffect(() => {
    if (!active || active.initialFitDone || !active.pageSize) return
    if (viewport_size.width === 0 || viewport_size.height === 0) return
    const dpi = compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size)
    patch_doc(active.path, { dpi, initialFitDone: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.path, active?.initialFitDone, active?.pageSize, viewport_size, active?.rotation])

  // 프리젠테이션 모드이거나 Fit Page 토글이 켜져 있으면, 뷰 영역/문서 크기가
  // 바뀔 때마다 계속 dpi를 Fit Page로 다시 맞춘다(사이드바 토글, 창 크기
  // 변경, 회전 등으로 영역이 바뀔 때도 적용 — 둘 다 꺼지면 더 이상 안 건드림).
  useEffect(() => {
    if (!(presentation || active?.fitPageOn) || !active?.pageSize) return
    if (viewport_size.width === 0 || viewport_size.height === 0) return
    const dpi = compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size)
    if (dpi !== active.dpi) patch_doc(active.path, { dpi })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, active?.fitPageOn, viewport_size, active?.pageSize, active?.rotation])

  // 프리젠테이션 모드일 때 키보드로 다음/이전 페이지 이동, Esc로 나가기.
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

  // 뷰어 폭에 페이지 가로폭이 딱 맞도록 dpi를 역산한다.
  function handle_fit_width() {
    if (!active || !active.pageSize || viewport_size.width === 0) return
    handle_zoom(compute_fit_width_dpi(active.pageSize, active.rotation, viewport_size.width))
  }

  // Fit Page는 토글 — 켜지는 순간 바로 한 번 맞추고(크기가 이미 알려져
  // 있으면), 그 뒤로는 위 effect가 화면/문서 크기 변화를 계속 따라간다.
  function handle_toggle_fit_page() {
    if (!active) return
    const next_on = !active.fitPageOn
    if (next_on && active.pageSize && viewport_size.width > 0 && viewport_size.height > 0) {
      patch_doc(active.path, { fitPageOn: true, dpi: compute_fit_page_dpi(active.pageSize, active.rotation, viewport_size) })
    } else {
      patch_doc(active.path, { fitPageOn: next_on })
    }
  }

  // path를 직접 받는 버전 — 툴바(항상 현재 탭)뿐 아니라 탭 우클릭 메뉴(꼭
  // 현재 탭이 아닐 수도 있음)에서도 같이 쓴다.
  function print_path(path: string) {
    invoke('print_pdf', { path }).catch((e) => set_toast(String(e)))
  }

  async function save_as_path(path: string) {
    const dest = await save({ defaultPath: path, filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    if (!dest) return
    try {
      await invoke('save_pdf', { path, dest })
    } catch (e) {
      set_toast(String(e))
    }
  }

  function handle_print() {
    if (active) print_path(active.path)
  }

  function handle_save() {
    if (!active) return
    invoke('save_pdf', { path: active.path, dest: null }).catch((e) => set_toast(String(e)))
  }

  function handle_save_as() {
    if (active) void save_as_path(active.path)
  }

  // 페이지 렌더링 이미지 안에서의 비율(u,v, 회전이 적용된 상태 기준)을 그
  // 페이지 "자신의"(회전 적용 전) PDF 좌표로 되돌린다 — 저장은 항상 원본
  // 좌표계에 하므로, 보고 있는 회전과 무관하게 같은 지점을 가리켜야 한다.
  function unrotate_fraction(u: number, v: number, rotation: number): { u0: number; v0: number } {
    switch (rotation) {
      case 90: return { u0: v, v0: 1 - u }
      case 180: return { u0: 1 - u, v0: 1 - v }
      case 270: return { u0: 1 - v, v0: u }
      default: return { u0: u, v0: v }
    }
  }

  function open_note_editor() {
    if (!context_menu) return
    set_note_editor({ ...context_menu, text: '' })
    set_context_menu(null)
  }

  // 포스트잇과 달리 입력 폼이 없다 — 우클릭한 줄의 텍스트를 core가 그 자리에서
  // 뽑아 라벨로 쓰고 바로 저장한다.
  function handle_add_bookmark() {
    if (!context_menu || !active || !active.pageSize) return
    const { pageIndex, u, v } = context_menu
    set_context_menu(null)
    const { v0 } = unrotate_fraction(u, v, active.rotation)
    const y = active.pageSize.height * (1 - v0)
    invoke<string>('add_bookmark', { path: active.path, pageIndex, y })
      .then((label) => {
        set_refresh_token((t) => t + 1)
        set_toast(`Bookmarked: ${label || '(empty line)'}`)
      })
      .catch((e) => set_toast(String(e)))
  }

  function handle_delete_annotation(item: AnnotationInfo) {
    if (!active) return
    invoke('delete_annotation', { path: active.path, pageIndex: item.pageIndex, annotationIndex: item.annotationIndex })
      .then(() => set_refresh_token((t) => t + 1))
      .catch((e) => set_toast(String(e)))
  }

  // WebView2가 <img> 우클릭에서 원래 보여주던 "다른 이름으로 사진 저장/이미지
  // 복사/이미지 링크 복사"를 우리 메뉴로 되살린 것 — 포스트잇 메뉴와 같이 뜬다.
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
    if (!note_editor || !active || !active.pageSize || !note_editor.text.trim()) return
    const { pageIndex, u, v, text } = note_editor
    const { u0, v0 } = unrotate_fraction(u, v, active.rotation)
    const x = u0 * active.pageSize.width
    const y = active.pageSize.height * (1 - v0)
    try {
      await invoke('add_sticky_note', { path: active.path, pageIndex, x, y, text })
      set_refresh_token((t) => t + 1)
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
        onFitWidth={handle_fit_width}
        fitPageOn={active?.fitPageOn ?? false}
        onToggleFitPage={handle_toggle_fit_page}
        onRotate={handle_rotate}
        pageView={active?.pageView ?? 'single'}
        onTogglePageView={handle_toggle_page_view}
        onPrint={handle_print}
        onSave={handle_save}
        onSaveAs={() => void handle_save_as()}
        presentation={presentation}
        onTogglePresentation={handle_toggle_presentation}
        sidebarVisible={sidebar_visible}
        onToggleSidebar={() => set_sidebar_visible((v) => !v)}
        onToggleSearch={() => { set_panel('search'); set_sidebar_visible(true) }}
      />
      )}
      <div className="pdf-main-row">
        {!presentation && <ActivityBar active={panel} onChange={(k) => { set_panel(k); set_sidebar_visible(true) }} onOpen={handle_open} />}

        {!presentation && sidebar_visible && (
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
          {panel === 'notes' && (
            <AnnotationPanel title="Sticky Notes" kind="note" hasDoc={!!active} annotations={annotations}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          )}
          {panel === 'bookmarks' && (
            <AnnotationPanel title="Bookmarks" kind="bookmark" hasDoc={!!active} annotations={annotations}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          )}
          {panel === 'timeline' && <TimelinePanel recent={recent} onOpen={open_path} />}
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>
        )}

        <div
          className={`pdf-editor-area ${presentation ? 'pdf-editor-area-presentation' : ''}`}
          // 프리젠테이션 모드에서는 페이지를 클릭하면 다음 페이지로 — 파워포인트
          // 슬라이드쇼와 동일한 통념. (확대돼서 패닝 중일 땐 Viewer가 드래그로
          // 먼저 처리하므로 거기까지 번지지 않는다.)
          onClick={presentation && active ? () => handle_go_to_page(active.path, Math.min(active.pageIndex + 1, active.meta.pageCount - 1)) : undefined}
        >
          {!presentation && docs.length > 0 && (
            <TabBar
              tabs={docs.map((d) => ({ path: d.path, title: doc_title(d) }))}
              activePath={active_path}
              onSelect={set_active_path}
              onClose={handle_close_doc}
              onContextMenu={(path, clientX, clientY) => set_tab_menu({ path, clientX, clientY })}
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
              onPageChange={(index) => handle_page_change(active.path, index)}
              onViewportSize={set_viewport_size}
              onPageContextMenu={(info) => { set_context_menu(info); set_note_editor(null) }}
              error={active.error}
            />
          ) : (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>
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

      <TabContextMenu
        menu={tab_menu}
        onClose={() => { if (tab_menu) handle_close_doc(tab_menu.path); set_tab_menu(null) }}
        onCloseAllTabs={() => { handle_close_all_tabs(); set_tab_menu(null) }}
        onSaveAs={() => { if (tab_menu) void save_as_path(tab_menu.path); set_tab_menu(null) }}
        onPrint={() => { if (tab_menu) print_path(tab_menu.path); set_tab_menu(null) }}
        onCloseMenu={() => set_tab_menu(null)}
      />
    </div>
  )
}
