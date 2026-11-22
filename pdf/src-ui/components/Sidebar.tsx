import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

const THUMB_DPI = 40

// 썸네일은 사이드바에 스크롤해서 보일 때만 렌더링 요청한다 (수천 페이지짜리 문서에서
// 전체 페이지를 한꺼번에 렌더링하면 IPC가 폭주해 창이 "응답 없음" 상태가 된다).
function Thumbnail({ pageIndex, active, onClick }: { pageIndex: number; active: boolean; onClick: () => void }) {
  const [src, set_src] = useState<string | null>(null)
  const [visible, set_visible] = useState(false)
  const el_ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = el_ref.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) set_visible(true) },
      { rootMargin: '400px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || src) return
    let cancelled = false
    invoke<string>('render_page', { pageIndex, dpi: THUMB_DPI })
      .then((b64) => { if (!cancelled) set_src(`data:image/png;base64,${b64}`) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [visible, pageIndex, src])

  return (
    <div ref={el_ref} className={`pdf-thumb ${active ? 'pdf-thumb-active' : ''}`} onClick={onClick}>
      {src ? <img src={src} alt="" /> : <div className="pdf-thumb-placeholder" />}
      <span className="pdf-thumb-num">{pageIndex + 1}</span>
    </div>
  )
}

interface SidebarProps {
  pageCount: number
  activeIndex: number
  onSelect: (index: number) => void
}

export function Sidebar({ pageCount, activeIndex, onSelect }: SidebarProps) {
  return (
    <div className="pdf-sidebar">
      {Array.from({ length: pageCount }, (_, i) => (
        <Thumbnail key={i} pageIndex={i} active={i === activeIndex} onClick={() => onSelect(i)} />
      ))}
    </div>
  )
}
