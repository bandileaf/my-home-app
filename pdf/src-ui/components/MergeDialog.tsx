import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Combine, FolderOpen, GripVertical, KeyRound, X } from 'lucide-react'
import { drop_index, track_pointer } from './pointer_drag'

export interface MergeSource {
  path: string
  pageCount: number
  modified: boolean
  locked: boolean
}

interface MergeDialogProps {
  open: boolean
  sources: MergeSource[]
  busy: boolean
  onBrowse: (current: string) => Promise<string | null>
  onMerge: (paths: string[], output: string, open_after: boolean) => void
  onClose: () => void
}

interface DragState {
  from: number
  delta: number
  to: number
}

function split_path(path: string) {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return { dir: cut >= 0 ? path.slice(0, cut) : '', name: path.slice(cut + 1) }
}

function default_output(first: string) {
  const { dir } = split_path(first)
  return dir ? `${dir}\\merged.pdf` : 'merged.pdf'
}

export function MergeDialog({ open, sources, busy, onBrowse, onMerge, onClose }: MergeDialogProps) {
  const [order, set_order] = useState<string[]>([])
  const [unchecked, set_unchecked] = useState<Set<string>>(new Set())
  const [output, set_output] = useState('')
  const [open_after, set_open_after] = useState(true)
  const [drag, set_drag] = useState<DragState | null>(null)
  const row_refs = useRef<Map<string, HTMLDivElement>>(new Map())

  useEffect(() => {
    if (!open) return
    const paths = sources.map((s) => s.path)
    set_order(paths)
    set_unchecked(new Set())
    set_output(default_output(paths[0] ?? ''))
    set_drag(null)
  }, [open])

  useEffect(() => {
    if (!open) return
    const on_key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !drag) onClose() }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [open, drag, onClose])

  if (!open) return null

  const by_path = new Map(sources.map((s) => [s.path, s]))
  const rows = order.map((p) => by_path.get(p)).filter((s): s is MergeSource => !!s)
  const selected = rows.filter((r) => !unchecked.has(r.path))
  const total_pages = selected.reduce((sum, r) => sum + r.pageCount, 0)
  const has_unsaved = selected.some((r) => r.modified)
  const can_merge = selected.length >= 2 && output.trim().toLowerCase().endsWith('.pdf') && !busy

  function move_item(from: number, to: number) {
    if (to < 0 || to >= order.length || from === to) return
    const next = order.slice()
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    set_order(next)
  }

  function toggle_item(path: string) {
    set_unchecked((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function start_drag(e: React.PointerEvent, index: number) {
    if (e.button !== 0 || busy) return
    e.preventDefault()
    const rects = order.map((p) => row_refs.current.get(p)?.getBoundingClientRect()).filter((r): r is DOMRect => !!r)
    if (rects.length !== order.length) return
    const start_y = e.clientY
    let last: DragState = { from: index, delta: 0, to: index }
    set_drag(last)
    const stop = track_pointer(
      (ev) => {
        const delta = ev.clientY - start_y
        last = { from: index, delta, to: drop_index(rects, index, 'y', delta) }
        set_drag(last)
      },
      () => { stop(); set_drag(null); move_item(last.from, last.to) },
      () => { stop(); set_drag(null) },
    )
  }

  async function browse_output() {
    const picked = await onBrowse(output)
    if (picked) set_output(picked.toLowerCase().endsWith('.pdf') ? picked : `${picked}.pdf`)
  }

  return (
    <div className="pdf-modal-overlay" data-testid="dialog-merge" onClick={busy ? undefined : onClose}>
      <div className="pdf-modal pdf-merge-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-merge-head">
          <span className="pdf-merge-head-icon"><Combine size={20} /></span>
          <div className="pdf-merge-head-text">
            <div className="pdf-merge-title">Merge PDFs</div>
            <div className="pdf-merge-sub">Combine the open files into one PDF, in this order.</div>
          </div>
          <button className="pdf-btn" data-testid="close-merge" onClick={onClose} disabled={busy} title="Close"><X size={16} /></button>
        </div>

        <div className="pdf-merge-label-row">
          <span className="pdf-merge-label">Open files</span>
          <span className="pdf-merge-hint">Drag <GripVertical size={14} /> or use the arrows to reorder</span>
        </div>
        <div className="pdf-merge-list" data-testid="list-merge-files">
          {rows.map((r, i) => {
            const checked = !unchecked.has(r.path)
            const dragging = drag?.from === i
            const target = drag && drag.to === i && drag.from !== i
            const { dir, name } = split_path(r.path)
            return (
              <div
                key={r.path}
                ref={(el) => { if (el) row_refs.current.set(r.path, el); else row_refs.current.delete(r.path) }}
                className={`pdf-merge-row ${dragging ? 'dragging' : ''} ${target ? (drag!.to > drag!.from ? 'target-after' : 'target-before') : ''}`}
                style={dragging ? { transform: `translateY(${drag!.delta}px)` } : undefined}
                data-testid={`row-merge-${i}`}
              >
                <button
                  className={`pdf-merge-check ${checked ? 'on' : ''}`}
                  data-testid={`toggle-merge-file-${i}`}
                  onClick={() => toggle_item(r.path)}
                  title={checked ? 'Leave this file out' : 'Include this file'}
                >
                  {checked && <Check size={13} strokeWidth={3} />}
                </button>
                <span className="pdf-merge-grip" data-testid={`drag-merge-file-${i}`} onPointerDown={(e) => start_drag(e, i)}><GripVertical size={16} /></span>
                <span className="pdf-merge-num">{i + 1}</span>
                <span className={`pdf-merge-info ${checked ? '' : 'off'}`}>
                  <span className="pdf-merge-name" title={r.path}>{name}</span>
                  <span className="pdf-merge-meta">{dir ? `${dir}  ·  ` : ''}{r.pageCount} {r.pageCount === 1 ? 'page' : 'pages'}</span>
                </span>
                {r.locked && <span className="pdf-merge-chip"><KeyRound size={12} />Password</span>}
                {r.modified && <span className="pdf-merge-chip warn">Unsaved</span>}
                <span className="pdf-merge-arrows">
                  <button className="pdf-btn" data-testid={`move-merge-file-up-${i}`} disabled={i === 0 || busy} onClick={() => move_item(i, i - 1)} title="Move up"><ArrowUp size={15} /></button>
                  <button className="pdf-btn" data-testid={`move-merge-file-down-${i}`} disabled={i === rows.length - 1 || busy} onClick={() => move_item(i, i + 1)} title="Move down"><ArrowDown size={15} /></button>
                </span>
              </div>
            )
          })}
        </div>

        {has_unsaved && (
          <div className="pdf-merge-warning">Files marked Unsaved are merged as last saved; their unsaved changes are not included.</div>
        )}
        {selected.length < 2 && <div className="pdf-merge-note">Select at least two files to merge.</div>}
        {selected.some((r) => r.locked) && <div className="pdf-merge-note">The merged file is saved without a password.</div>}

        <div className="pdf-merge-label pdf-merge-label-gap">Save merged file as</div>
        <div className="pdf-merge-output">
          <input
            className="pdf-merge-path"
            data-testid="input-merge-output"
            value={output}
            onChange={(e) => set_output(e.target.value)}
            spellCheck={false}
          />
          <button className="pdf-merge-browse" data-testid="browse-merge-output" onClick={() => void browse_output()} disabled={busy}>
            <FolderOpen size={14} />Browse...
          </button>
        </div>
        <label className="pdf-merge-open-after">
          <input type="checkbox" data-testid="toggle-merge-open" checked={open_after} onChange={(e) => set_open_after(e.target.checked)} />
          Open the merged file in a new tab
        </label>

        <div className="pdf-merge-foot">
          <span className="pdf-merge-summary" data-testid="text-merge-summary">{selected.length} of {rows.length} files  ·  {total_pages} pages</span>
          <span className="pdf-merge-buttons">
            <button className="pdf-merge-secondary" data-testid="cancel-merge" onClick={onClose} disabled={busy}>Close</button>
            <button
              className="pdf-merge-primary"
              data-testid="submit-merge"
              disabled={!can_merge}
              onClick={() => onMerge(selected.map((r) => r.path), output.trim(), open_after)}
            >
              <Combine size={15} />{busy ? 'Merging...' : selected.length >= 2 ? `Merge ${selected.length} files` : 'Merge'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
