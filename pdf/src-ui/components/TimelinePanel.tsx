import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { FileText, Image as ImageIcon, Clock, FolderTree, Trash2 } from 'lucide-react'
import type { RecentFile } from '../types'

type TimelineView = 'thumb' | 'time' | 'path'

interface TimelinePanelProps {
  recent: RecentFile[]
  // Paths already open as a real tab — their Document must stay open, so a
  // thumbnail fetch must not close it afterward.
  openPaths: string[]
  onOpen: (path: string) => void
  onRemove: (path: string) => void
}

function format_relative(ms: number): string {
  const diff = Math.floor((Date.now() - ms) / 60000)
  if (diff < 1) return 'Just now'
  if (diff < 60) return `${diff}m ago`
  if (diff < 1440) return `${Math.floor(diff / 60)}h ago`
  return `${Math.floor(diff / 1440)}d ago`
}

const THUMB_WIDTH = 86
const THUMB_DPI = 40

// Recently opened documents — uses the same data as the native File > Open
// Recent menu, but shown here so it can be clicked open directly from the
// sidebar. Three views over the same list: thumbnails, a time-ordered list
// (recent's own order), and a full-path list sorted alphabetically.
export function TimelinePanel({ recent, openPaths, onOpen, onRemove }: TimelinePanelProps) {
  const [view, set_view] = useState<TimelineView>('time')
  const [thumbs, set_thumbs] = useState<Record<string, string>>({})
  const loading_ref = useRef<Set<string>>(new Set())

  const items = view === 'path' ? [...recent].sort((a, b) => a.path.localeCompare(b.path)) : recent

  // Thumbnails are only ever fetched for files not already open as a tab, and
  // closed again right after — a synthetic open purely to render page 0, never
  // visible as a tab of its own.
  useEffect(() => {
    if (view !== 'thumb') return
    for (const f of recent) {
      if (thumbs[f.path] || loading_ref.current.has(f.path)) continue
      loading_ref.current.add(f.path)
      const already_open = openPaths.includes(f.path)
      ;(async () => {
        try {
          if (!already_open) await invoke('open_pdf', { path: f.path })
          const b64 = await invoke<string>('render_page', { path: f.path, pageIndex: 0, dpi: THUMB_DPI, rotation: 0 })
          set_thumbs((prev) => ({ ...prev, [f.path]: `data:image/png;base64,${b64}` }))
        } catch {
          /* leave it without a thumbnail — the row still shows a plain file icon */
        } finally {
          if (!already_open) void invoke('close_pdf', { path: f.path }).catch(() => {})
          loading_ref.current.delete(f.path)
        }
      })()
    }
  }, [view, recent, openPaths, thumbs])

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">
        <span>Timeline</span>
        <div className="pdf-searchpanel-header-actions">
          <button className={`pdf-searchpanel-toggle ${view === 'thumb' ? 'active' : ''}`} title="Thumbnails" onClick={() => set_view('thumb')}>
            <ImageIcon size={13} />
          </button>
          <button className={`pdf-searchpanel-toggle ${view === 'time' ? 'active' : ''}`} title="By time" onClick={() => set_view('time')}>
            <Clock size={13} />
          </button>
          <button className={`pdf-searchpanel-toggle ${view === 'path' ? 'active' : ''}`} title="By full path" onClick={() => set_view('path')}>
            <FolderTree size={13} />
          </button>
        </div>
      </div>

      {items.length === 0 && <div className="pdf-searchpanel-hint">No recent files</div>}

      {view === 'thumb' ? (
        <div className="pdf-timeline-grid">
          {items.map((f) => (
            <div key={f.path} className="pdf-timeline-thumb" title={f.path} onClick={() => onOpen(f.path)}>
              <button
                className="pdf-timeline-thumb-remove"
                title="Remove from list"
                onClick={(e) => { e.stopPropagation(); onRemove(f.path) }}
              >
                <Trash2 size={11} />
              </button>
              {thumbs[f.path] ? (
                <img className="pdf-timeline-thumb-image" src={thumbs[f.path]} alt="" style={{ width: THUMB_WIDTH }} draggable={false} />
              ) : (
                <div className="pdf-timeline-thumb-placeholder" style={{ width: THUMB_WIDTH }}><FileText size={22} /></div>
              )}
              <span className="pdf-timeline-thumb-name">{f.name}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="pdf-outline">
          {items.map((f) => (
            <div key={f.path} className="pdf-timeline-row" title={f.path} onClick={() => onOpen(f.path)}>
              <FileText size={14} />
              <span className="pdf-timeline-name">{view === 'path' ? f.path : f.name}</span>
              {view === 'time' && <span className="pdf-timeline-time">{format_relative(f.openedAt)}</span>}
              <button
                className="pdf-annot-delete"
                title="Remove from list"
                onClick={(e) => { e.stopPropagation(); onRemove(f.path) }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
