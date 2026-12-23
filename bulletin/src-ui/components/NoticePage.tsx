import { useEffect, useRef, useState } from 'react'
import { X, Paperclip } from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { UserSession, UserProfile } from '../types'
import type { useNotices } from '../hooks/useNotices'
import { NoticeCard } from './NoticeCard'

type NoticesHook = ReturnType<typeof useNotices>
type NoticeKind = 'file_share' | 'sticker' | 'reply_request' | 'vote'

interface NoticePageProps {
  session: UserSession | null
  get_profile: (id: string) => UserProfile | null
  hook: NoticesHook
}

const KIND_OPTIONS: { key: NoticeKind; label: string }[] = [
  { key: 'file_share',    label: '파일 공유' },
  { key: 'sticker',       label: '일반'      },
  { key: 'reply_request', label: '답글 요청' },
  { key: 'vote',          label: 'Yes / No'  },
]

interface DragIndicator { sx: number; sy: number; cy: number }

export function NoticePage({ session, get_profile, hook }: NoticePageProps){
  const [composing, set_composing] = useState(false)
  const [compose_text, set_compose_text] = useState('')
  const [kind, set_kind] = useState<NoticeKind>('sticker')
  const [file_title, set_file_title] = useState('')
  const [pending_paths, set_pending_paths] = useState<string[]>([])
  const [ind, set_ind] = useState<DragIndicator | null>(null)

  const composing_ref = useRef(composing)
  useEffect(() => { composing_ref.current = composing }, [composing])
  const kind_ref = useRef(kind)
  useEffect(() => { kind_ref.current = kind }, [kind])

  function reset_compose(): void {
    set_composing(false); set_compose_text(''); set_kind('sticker')
    set_file_title(''); set_pending_paths([])
  }

  useEffect(() => {
    const unsub = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      const paths = event.payload.paths
      if (composing_ref.current && kind_ref.current === 'file_share') {
        set_pending_paths((prev) => [...prev, ...paths])
        return
      }
      const ratio = window.devicePixelRatio || 1
      const x = event.payload.position.x / ratio
      const y = event.payload.position.y / ratio
      const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-filedrop-notice]')
      const notice_id = zone?.dataset.filedropNotice
      if (notice_id) hook.add_files(notice_id, paths)
    })
    return () => { unsub.then(f => f()) }
  }, [])

  useEffect(() => {
    let sy: number | null = null, sx: number | null = null
    function on_down(e: MouseEvent): void { sy = e.clientY; sx = e.clientX; set_ind({ sx: e.clientX, sy: e.clientY, cy: e.clientY }) }
    function on_move(e: MouseEvent): void { if (sy === null || sx === null) return; set_ind({ sx: sx!, sy: sy!, cy: e.clientY }) }
    function on_up(e: MouseEvent): void {
      if (sy === null) return
      const delta = e.clientY - sy
      sy = null; sx = null; set_ind(null)
      if (delta > 60 && !composing_ref.current) set_composing(true)
      else if (delta < -60 && composing_ref.current) reset_compose()
    }
    document.addEventListener('mousedown', on_down)
    document.addEventListener('mousemove', on_move)
    document.addEventListener('mouseup', on_up)
    return () => { document.removeEventListener('mousedown', on_down); document.removeEventListener('mousemove', on_move); document.removeEventListener('mouseup', on_up) }
  }, [])

  function handle_post(): void {
    if (!compose_text.trim()) return
    hook.create(compose_text, kind)
    set_compose_text(''); set_kind('sticker'); set_composing(false)
  }

  function handle_post_file_share(): void {
    if (!file_title.trim() || pending_paths.length === 0) return
    hook.share_files(file_title.trim(), pending_paths)
    reset_compose()
  }

  function remove_pending(path: string): void {
    set_pending_paths((prev) => prev.filter((p) => p !== path))
  }

  const renderDrag = () => {
    if (!ind || Math.abs(ind.cy - ind.sy) < 3) return null
    return (
      <svg className="drag-svg-overlay">
        <line x1={ind.sx} y1={ind.sy} x2={ind.sx} y2={ind.cy} stroke="white" strokeWidth={52} strokeLinecap="round" opacity={0.4} />
        <line x1={ind.sx} y1={ind.sy} x2={ind.sx} y2={ind.cy} stroke="white" strokeWidth={24} strokeLinecap="round" opacity={0.4} />
      </svg>
    )
  }

  return (
    <div className="page" style={{ position: 'relative', userSelect: 'none' }}>
      {renderDrag()}
      {composing ? (
        <div className="compose-view">
          <div className="compose-topbar">
            <div className="kind-selector">
              {KIND_OPTIONS.map((o) => (
                <button key={o.key} data-testid={`compose-kind-${o.key}`} className={`kind-btn ${kind === o.key ? 'active' : ''}`} onClick={() => set_kind(o.key)}>{o.label}</button>
              ))}
            </div>
            <button data-testid="compose-close-btn" className="compose-close-btn" onClick={reset_compose}><X size={20} /></button>
          </div>
          <div className="compose-area">
            {kind === 'file_share' ? (
              <>
                <input data-testid="compose-title-input" className="compose-title-input" placeholder="제목을 입력하세요..." value={file_title}
                  onChange={(e) => set_file_title(e.target.value)} onMouseDown={(e) => e.stopPropagation()} autoFocus />
                <div className="compose-filedrop-hint">
                  <Paperclip size={28} strokeWidth={1.5} />
                  {pending_paths.length === 0 ? (
                    <span>파일을 여기로 끌어다 놓으세요</span>
                  ) : (
                    <ul className="compose-pending-files">
                      {pending_paths.map((p) => (
                        <li key={p}>
                          <span>{p.split(/[\\/]/).pop()}</span>
                          <button data-testid="compose-remove-file-btn" onClick={() => remove_pending(p)}><X size={13} /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <span className="compose-filedrop-sub">여러 번 끌어다 놓아 파일을 더 추가할 수 있습니다</span>
                </div>
                <button data-testid="compose-post-file-btn" className="compose-post-btn" disabled={!file_title.trim() || pending_paths.length === 0} onClick={handle_post_file_share}>게시</button>
              </>
            ) : (
              <>
                <textarea data-testid="compose-text-input" className="compose-textarea" placeholder="가족에게 알릴 내용을 입력하세요..." value={compose_text}
                  onChange={(e) => set_compose_text(e.target.value)} onMouseDown={(e) => e.stopPropagation()} autoFocus />
                <button data-testid="compose-post-btn" className="compose-post-btn" onClick={handle_post}>게시</button>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="page-head"><h2>알림장</h2></div>
          {hook.error && <div className="chat-error-banner">{hook.error}</div>}
          {hook.notices.map((notice) => (
            <NoticeCard
              key={notice.id}
              notice={notice}
              session={session}
              get_profile={get_profile}
              on_reply={(id, text) => hook.reply(id, text)}
              on_edit={(id, text) => hook.update(id, text)}
              on_vote={(id, vote) => hook.vote(id, vote)}
              on_delete={(id) => hook.remove(id)}
              on_download={(id, fileId) => hook.mark_downloaded(id, fileId)}
            />
          ))}
        </>
      )}
    </div>
  )
}
