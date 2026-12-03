import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { PageSize } from '../types'

interface ThumbnailPanelProps {
  path: string | null
  pageCount: number
  pageSize: PageSize | null
  rotation: number
  activePage: number
  onJump: (pageIndex: number) => void
}

const THUMB_WIDTH = 120
const THUMB_GAP = 10
const LABEL_H = 18

// Page thumbnail grid, placed right below Index in the sidebar. Just like the
// Viewer, it only actually renders the "visible range plus a margin", so even
// a thousand-page document never gets requested all at once.
export function ThumbnailPanel({ path, pageCount, pageSize, rotation, activePage, onJump }: ThumbnailPanelProps) {
  const container_ref = useRef<HTMLDivElement>(null)
  const [images, set_images] = useState<Record<number, string>>({})
  const fresh_key_ref = useRef<Record<number, string>>({})
  const loading_ref = useRef<Set<string>>(new Set())
  const [visible_range, set_visible_range] = useState({ start: 0, end: -1 })

  const swapped = rotation === 90 || rotation === 270
  const width_pt = pageSize ? (swapped ? pageSize.height : pageSize.width) : 0
  const height_pt = pageSize ? (swapped ? pageSize.width : pageSize.height) : 0
  const dpi = width_pt > 0 ? Math.round(((THUMB_WIDTH / width_pt) * 72) / 5) * 5 : 50
  const thumb_h = width_pt > 0 ? (height_pt * dpi) / 72 : THUMB_WIDTH * 1.3
  const row_h = thumb_h + LABEL_H + THUMB_GAP

  useEffect(() => { set_images({}); fresh_key_ref.current = {}; loading_ref.current.clear() }, [path])

  function recompute_visible_range() {
    const el = container_ref.current
    if (!el || row_h === 0) return
    const first = Math.max(0, Math.floor(el.scrollTop / row_h) - 4)
    const last = Math.min(pageCount - 1, Math.ceil((el.scrollTop + el.clientHeight) / row_h) + 4)
    set_visible_range({ start: first, end: last })
  }

  useEffect(() => { recompute_visible_range() }, [row_h, pageCount, path])

  useEffect(() => {
    if (!path) return
    const key = `${dpi}:${rotation}`
    for (let i = visible_range.start; i <= visible_range.end; i++) {
      if (i < 0 || i >= pageCount) continue
      const load_key = `${i}:${key}`
      if (fresh_key_ref.current[i] === key || loading_ref.current.has(load_key)) continue
      loading_ref.current.add(load_key)
      invoke<string>('render_page', { path, pageIndex: i, dpi, rotation })
        .then((b64) => {
          fresh_key_ref.current[i] = key
          set_images((prev) => ({ ...prev, [i]: `data:image/png;base64,${b64}` }))
        })
        .catch(() => { /* leave the placeholder in place on failure */ })
        .finally(() => { loading_ref.current.delete(load_key) })
    }
  }, [visible_range, path, dpi, rotation, pageCount])

  if (!path) {
    return (
      <div className="pdf-panel">
        <div className="pdf-panel-header">Thumbnails</div>
        <div className="pdf-searchpanel-hint">No document open</div>
      </div>
    )
  }

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">Thumbnails</div>
      <div
        className="pdf-thumbs"
        ref={container_ref}
        onScroll={recompute_visible_range}
        onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
        onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
      >
        {Array.from({ length: pageCount }, (_, i) => i).map((idx) => (
          <div
            key={idx}
            className={`pdf-thumb-item ${idx === activePage ? 'pdf-thumb-item-active' : ''}`}
            onClick={() => onJump(idx)}
          >
            {idx >= visible_range.start && idx <= visible_range.end ? (
              images[idx] ? (
                <img className="pdf-thumb-image" src={images[idx]} alt="" style={{ width: THUMB_WIDTH, height: thumb_h }} draggable={false} />
              ) : (
                <div className="pdf-thumb-placeholder" style={{ width: THUMB_WIDTH, height: thumb_h }} />
              )
            ) : (
              <div className="pdf-thumb-placeholder" style={{ width: THUMB_WIDTH, height: thumb_h }} />
            )}
            <div className="pdf-thumb-label">{idx + 1}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
