import { useEffect, useRef } from 'react'

interface ViewerProps {
  image: string | null
  loading: boolean
  error: string | null
  canNext: boolean
  canPrev: boolean
  onNextPage: () => void
  onPrevPage: () => void
}

const SCROLL_EDGE_PX = 4
const NAV_COOLDOWN_MS = 400

// 스크롤로 페이지 끝/시작에 닿으면 다음/이전 페이지로 자연스럽게 넘어가도록 한다.
export function Viewer({ image, loading, error, canNext, canPrev, onNextPage, onPrevPage }: ViewerProps) {
  const container_ref = useRef<HTMLDivElement>(null)
  const pending_dir_ref = useRef<'next' | 'prev' | null>(null)
  const cooldown_ref = useRef(false)

  useEffect(() => {
    const el = container_ref.current
    const dir = pending_dir_ref.current
    if (!el || !dir || loading) return
    el.scrollTop = dir === 'next' ? 0 : el.scrollHeight
    pending_dir_ref.current = null
  }, [image, loading])

  function handle_wheel(e: React.WheelEvent<HTMLDivElement>) {
    if (cooldown_ref.current) return
    const el = e.currentTarget
    const at_bottom = el.scrollHeight - el.scrollTop - el.clientHeight < SCROLL_EDGE_PX
    const at_top = el.scrollTop < SCROLL_EDGE_PX

    if (e.deltaY > 0 && at_bottom && canNext) {
      pending_dir_ref.current = 'next'
      cooldown_ref.current = true
      setTimeout(() => { cooldown_ref.current = false }, NAV_COOLDOWN_MS)
      onNextPage()
    } else if (e.deltaY < 0 && at_top && canPrev) {
      pending_dir_ref.current = 'prev'
      cooldown_ref.current = true
      setTimeout(() => { cooldown_ref.current = false }, NAV_COOLDOWN_MS)
      onPrevPage()
    }
  }

  return (
    <div className="pdf-viewer" ref={container_ref} onWheel={handle_wheel}>
      {error && <div className="pdf-error">{error}</div>}
      {!error && image && (
        <img
          className={`pdf-page-image ${loading ? 'pdf-page-image-loading' : ''}`}
          src={image}
          alt=""
        />
      )}
      {!error && loading && !image && <div className="pdf-loading">페이지 불러오는 중...</div>}
      {!error && !loading && !image && <div className="pdf-empty-hint">PDF 파일을 열어주세요</div>}
    </div>
  )
}
