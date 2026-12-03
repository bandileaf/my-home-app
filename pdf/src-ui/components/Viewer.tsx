import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { PageSize } from '../types'

// 포스트잇 추가 등 "페이지 위 어디를 우클릭했는지"가 필요한 동작을 위한 좌표 —
// u/v는 그 페이지 렌더링 이미지 안에서의 비율(0~1, 왼쪽 위 기준)이고, 실제
// PDF 좌표로의 환산(회전 역산 포함)은 호출하는 쪽(App)이 담당한다.
export interface PageContextInfo {
  pageIndex: number
  u: number
  v: number
  clientX: number
  clientY: number
  pageRight: number
  // 우클릭한 시점에 그 페이지가 이미 렌더링돼 있었다면 그 PNG data URL —
  // "다른 이름으로 사진 저장"/"이미지 복사"에 쓴다. 아직 로딩 중이었다면 null.
  imageDataUrl: string | null
}

interface ViewerProps {
  path: string
  pageCount: number
  pageSize: PageSize | null
  dpi: number
  rotation: number
  pageView: 'single' | 'two'
  pageIndex: number
  scrollEpoch: number
  refreshToken: number
  onPageChange: (index: number) => void
  onViewportSize: (size: { width: number; height: number }) => void
  onPageContextMenu: (info: PageContextInfo) => void
  error: string | null
}

const PAGE_GAP = 16
const WINDOW = 3 // 현재 행 기준 앞뒤로 이만큼의 행만 실제로 렌더링(가상 스크롤)

// Adobe Acrobat처럼 마우스 휠로 내리면 다음 페이지가 이어서 보이는 연속 스크롤
// 뷰어. 수천 페이지짜리 문서도 버틸 수 있도록 현재 보이는 행 주변 몇 개만
// 실제로 렌더링하고, 나머지는 위/아래 여백 div로 자리만 차지하게 한다
// (대부분의 PDF는 모든 페이지 크기가 같다는 전제로 0번 페이지 크기를 재사용).
// pageView==='two'면 한 행에 페이지 두 장을 나란히 두는 것만 다르고, 그 외
// 가상 스크롤/캐시/점프 로직은 한 장짜리와 완전히 동일한 코드 경로를 쓴다.
export function Viewer({ path, pageCount, pageSize, dpi, rotation, pageView, pageIndex, scrollEpoch, refreshToken, onPageChange, onViewportSize, onPageContextMenu, error }: ViewerProps) {
  const container_ref = useRef<HTMLDivElement>(null)
  const [center, set_center] = useState(pageIndex)
  const [images, set_images] = useState<Record<number, string>>({})
  const fresh_key_ref = useRef<Record<number, string>>({})
  const loading_ref = useRef<Set<string>>(new Set())
  const [pannable, set_pannable] = useState(false)
  const [dragging, set_dragging] = useState(false)
  const drag_ref = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null)

  const swapped = rotation === 90 || rotation === 270
  const page_h = pageSize ? ((swapped ? pageSize.width : pageSize.height) * dpi) / 72 : 0
  const page_w = pageSize ? ((swapped ? pageSize.height : pageSize.width) * dpi) / 72 : 0
  const row_h = page_h + PAGE_GAP

  const pages_per_row = pageView === 'two' ? 2 : 1
  const row_count = Math.max(1, Math.ceil(pageCount / pages_per_row))
  const center_row = Math.floor(center / pages_per_row)
  const row_start = Math.max(0, center_row - WINDOW)
  const row_end = Math.min(row_count - 1, center_row + WINDOW)

  function check_overflow() {
    const el = container_ref.current
    if (!el) return
    set_pannable(el.scrollWidth > el.clientWidth + 1)
  }

  // Fit Width/Fit Page 계산을 위해 실제 뷰 영역 크기를 부모에 알려주고, 뷰
  // 영역 크기가 바뀔 때도 "확대된 페이지가 넘치는지"를 다시 확인한다.
  useEffect(() => {
    const el = container_ref.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) onViewportSize({ width: rect.width, height: rect.height })
      check_overflow()
    })
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 줌/회전/페이지뷰로 한 행의 크기가 바뀔 때도 넘침 여부를 다시 확인한다.
  useEffect(() => { check_overflow() }, [page_w, page_h, pages_per_row])

  // 넘쳐서 손바닥 커서(pannable)일 때만 드래그로 화면을 끌어서 움직일 수 있다.
  function handle_mouse_down(e: React.MouseEvent) {
    if (!pannable || e.button !== 0) return
    const el = container_ref.current
    if (!el) return
    e.preventDefault()
    drag_ref.current = { startX: e.clientX, startY: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop }
    set_dragging(true)
  }

  useEffect(() => {
    if (!dragging) return
    function on_move(e: MouseEvent) {
      const el = container_ref.current
      const drag = drag_ref.current
      if (!el || !drag) return
      el.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX)
      el.scrollTop = drag.scrollTop - (e.clientY - drag.startY)
    }
    function on_up() { set_dragging(false); drag_ref.current = null }
    document.addEventListener('mousemove', on_move)
    document.addEventListener('mouseup', on_up)
    return () => {
      document.removeEventListener('mousemove', on_move)
      document.removeEventListener('mouseup', on_up)
    }
  }, [dragging])

  // 문서가 바뀔 때만 캐시를 완전히 비운다. 줌/회전은 일부러 비우지 않는다 —
  // 전에 받아둔(해상도가 다른) 이미지를 새 크기로 늘려서라도 계속 보여주고,
  // 그 사이에 조용히 새 해상도로 다시 받아온 뒤 바뀐 것만 교체한다. 그래야
  // 줌 버튼을 연타해도 매번 빈 "Loading..." 칸으로 번쩍이지 않는다.
  useEffect(() => { set_images({}); fresh_key_ref.current = {}; loading_ref.current.clear() }, [path])

  // 포스트잇 저장처럼 문서 내용이 바뀌었을 때, 지금 보고 있는 dpi/rotation이
  // 그대로라 "새로 받아올 필요 없다"고 오해하지 않도록 캐시만 무효화한다
  // (실제 재요청은 아래 ensure_loaded effect가 deps에 refreshToken을 넣어서 한다).
  useEffect(() => { fresh_key_ref.current = {} }, [refreshToken])

  // 명시적 점프(페이지 입력/목차/검색 클릭 — scrollEpoch 증가)일 때만 강제로
  // 페이지 맨 위로 스크롤을 옮긴다. row_h는 일부러 deps에서 뺐다 — 안 그러면
  // 줌/회전으로 row_h가 바뀔 때마다 지금 보던 위치를 잃고 페이지 맨 위로
  // 튕겨서 어색했다(그건 바로 아래 effect가 비율을 유지하며 처리한다).
  useEffect(() => {
    const el = container_ref.current
    if (!el || row_h === 0) return
    el.scrollTop = Math.floor(pageIndex / pages_per_row) * row_h
    set_center(pageIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollEpoch])

  // 줌/회전으로 페이지 높이(row_h)가 바뀌면, 지금 보고 있던 위치의 "비율"을
  // 유지한 채로만 스크롤을 다시 맞춘다(페이지 맨 위로 튕기지 않게).
  const prev_row_h_ref = useRef(row_h)
  useEffect(() => {
    const el = container_ref.current
    const prev = prev_row_h_ref.current
    if (el && prev > 0 && row_h > 0 && prev !== row_h) {
      el.scrollTop = el.scrollTop * (row_h / prev)
    }
    prev_row_h_ref.current = row_h
  }, [row_h])

  // 한 장/두 장 보기를 토글하면 행 구성이 바뀌므로, 비율 유지 대신 지금 보던
  // 페이지가 포함된 행으로 스크롤을 다시 맞춘다.
  useEffect(() => {
    const el = container_ref.current
    if (!el || row_h === 0) return
    el.scrollTop = Math.floor(center / pages_per_row) * row_h
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageView])

  function ensure_loaded(index: number) {
    if (index < 0 || index >= pageCount) return
    const key = `${dpi}:${rotation}`
    const load_key = `${index}:${key}`
    if (fresh_key_ref.current[index] === key || loading_ref.current.has(load_key)) return
    loading_ref.current.add(load_key)
    invoke<string>('render_page', { path, pageIndex: index, dpi, rotation })
      .then((b64) => {
        fresh_key_ref.current[index] = key
        set_images((prev) => ({ ...prev, [index]: `data:image/png;base64,${b64}` }))
      })
      .catch(() => { /* 실패하면 예전 이미지(있다면)를 그대로 둔다 */ })
      .finally(() => { loading_ref.current.delete(load_key) })
  }

  useEffect(() => {
    if (row_h === 0) return
    const first_page = row_start * pages_per_row
    const last_page = Math.min(pageCount - 1, (row_end + 1) * pages_per_row - 1)
    for (let i = first_page; i <= last_page; i++) ensure_loaded(i)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center, path, dpi, rotation, row_h, pageView, refreshToken])

  function handle_page_context_menu(e: React.MouseEvent<HTMLElement>, idx: number) {
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    onPageContextMenu({
      pageIndex: idx,
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height,
      clientX: e.clientX,
      clientY: e.clientY,
      pageRight: rect.right,
      imageDataUrl: images[idx] ?? null,
    })
  }

  function handle_scroll() {
    const el = container_ref.current
    if (!el || row_h === 0) return
    const row = Math.max(0, Math.min(row_count - 1, Math.round(el.scrollTop / row_h)))
    const next = Math.min(pageCount - 1, row * pages_per_row)
    if (next !== center) { set_center(next); onPageChange(next) }
  }

  if (error) return <div className="pdf-viewer"><div className="pdf-error">{error}</div></div>
  if (row_h === 0) return <div className="pdf-viewer"><div className="pdf-loading">Loading document...</div></div>

  const before_h = row_start * row_h
  const after_h = (row_count - 1 - row_end) * row_h

  return (
    <div
      className={`pdf-viewer pdf-viewer-scroll ${pannable ? (dragging ? 'pdf-viewer-grabbing' : 'pdf-viewer-grab') : ''}`}
      ref={container_ref}
      onScroll={handle_scroll}
      onMouseDown={handle_mouse_down}
      onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
      onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
    >
      <div style={{ height: before_h, flexShrink: 0 }} />
      {Array.from({ length: row_end - row_start + 1 }, (_, i) => row_start + i).map((row) => {
        const first = row * pages_per_row
        const indices = Array.from({ length: pages_per_row }, (_, k) => first + k).filter((idx) => idx < pageCount)
        return (
          <div key={row} className="pdf-page-row" style={{ marginBottom: PAGE_GAP }}>
            {indices.map((idx) => {
              const is_stale = fresh_key_ref.current[idx] !== `${dpi}:${rotation}`
              return images[idx] ? (
                <img
                  key={idx}
                  className={`pdf-page-image ${is_stale ? 'pdf-page-image-loading' : ''}`}
                  src={images[idx]} alt="" width={page_w} height={page_h} draggable={false}
                  onContextMenu={(e) => handle_page_context_menu(e, idx)}
                />
              ) : (
                <div
                  key={idx} className="pdf-page-placeholder" style={{ width: page_w, height: page_h }}
                  onContextMenu={(e) => handle_page_context_menu(e, idx)}
                >
                  Loading page {idx + 1}...
                </div>
              )
            })}
          </div>
        )
      })}
      <div style={{ height: after_h, flexShrink: 0 }} />
      <div className="pdf-scroll-beyond" />
    </div>
  )
}
