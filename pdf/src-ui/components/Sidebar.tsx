import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

const THUMB_DPI = 40

function Thumbnail({ pageIndex, active, onClick }: { pageIndex: number; active: boolean; onClick: () => void }) {
  const [src, set_src] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke<string>('render_page', { pageIndex, dpi: THUMB_DPI })
      .then((b64) => { if (!cancelled) set_src(`data:image/png;base64,${b64}`) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [pageIndex])

  return (
    <div className={`pdf-thumb ${active ? 'pdf-thumb-active' : ''}`} onClick={onClick}>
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
