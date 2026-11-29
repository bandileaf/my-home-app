import { useEffect, useRef, useState } from 'react'
import { Pencil, Check, Trash2, Paperclip, X, Plus } from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { Notice, UserProfile, UserSession } from '../types'
import { display_name_of, initials_of } from '../utils'
import { decode_file_share } from '../fileShare'
import { SharedFileMessage } from './SharedFileMessage'

interface NoticeCardProps {
  notice: Notice
  session: UserSession | null
  get_profile: (id: string) => UserProfile | null
  on_reply: (noticeId: string, text: string) => void
  on_edit: (noticeId: string, text: string) => void
  on_vote: (noticeId: string, vote: 'yes' | 'no') => void
  on_delete: (noticeId: string) => void
  on_add_files: (noticeId: string, paths: string[]) => void
  on_download: (noticeId: string, fileId: string) => void
}

function format_relative_time(ms: number): string {
  const diff = Math.floor((Date.now() - ms) / 60000)
  if (diff < 1) return '방금'
  if (diff < 60) return `${diff}분 전`
  if (diff < 1440) return `${Math.floor(diff / 60)}시간 전`
  return `${Math.floor(diff / 1440)}일 전`
}

function Avatar({ profile, size = 40 }: { profile: UserProfile | null; size?: number }){
  const style = { width: size, height: size, borderRadius: '50%', flexShrink: 0 as const }
  if (profile?.avatar) return <img src={profile.avatar} style={{ ...style, objectFit: 'cover' }} alt="" />
  return <span className="card-avatar-circle" style={{ ...style, fontSize: size * 0.38 }}>{initials_of(profile)}</span>
}

export function NoticeCard({ notice, session, get_profile, on_reply, on_edit, on_vote, on_delete, on_add_files, on_download }: NoticeCardProps){
  const is_mine = session?.userId === notice.userId
  const my_vote = notice.votes.find((v) => v.userId === session?.userId)?.vote ?? null
  const yes_count = notice.votes.filter((v) => v.vote === 'yes').length
  const no_count  = notice.votes.filter((v) => v.vote === 'no').length

  const [editing,    set_editing]    = useState(false)
  const [edit_text,  set_edit_text]  = useState(notice.text)
  const [replying,   set_replying]   = useState(false)
  const [leaving,    set_leaving]    = useState(false)
  const [reply_text, set_reply_text] = useState('')
  const [adding_files, set_adding_files] = useState(false)

  const author_profile = get_profile(notice.userId)
  const my_profile = session?.userId ? get_profile(session.userId) : null

  const adding_ref = useRef(adding_files)
  useEffect(() => { adding_ref.current = adding_files }, [adding_files])

  // 파일공유 공지에 파일을 이어서 추가 — "+ 파일 추가"로 이 카드만 드롭을 받도록 해둔 뒤 드롭.
  useEffect(() => {
    if (notice.kind !== 'file_share' || !is_mine) return
    const unsub = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop' || !adding_ref.current) return
      on_add_files(notice.id, event.payload.paths)
      set_adding_files(false)
    })
    return () => { unsub.then(f => f()) }
  }, [notice.kind, notice.id, is_mine])

  function handle_edit_save(): void {
    if (!edit_text.trim()) return
    on_edit(notice.id, edit_text)
    set_editing(false)
  }

  function open_reply(): void { set_replying(true); set_leaving(false) }

  function submit_reply(): void {
    if (!reply_text.trim()) return
    on_reply(notice.id, reply_text)
    set_reply_text('')
    set_leaving(true)
  }

  const file_share = notice.kind === 'file_share' ? decode_file_share(notice.text) : null
  const can_edit = is_mine && notice.kind !== 'file_share'

  return (
    <div className="card">
      {notice.kind === 'reply_request' && <div className="kind-badge kind-reply">💬 답글을 남겨주세요</div>}
      {notice.kind === 'vote'          && <div className="kind-badge kind-vote">🗳️ Yes / No 투표</div>}
      {notice.kind === 'file_share'    && <div className="kind-badge kind-file">📎 파일 공유</div>}

      <div className="card-row">
        <Avatar profile={author_profile} size={42} />
        <div className="card-body">
          <div className="card-header">
            <span className="card-author">{display_name_of(author_profile)}</span>
            <span className="card-time">{format_relative_time(notice.createdAt)}</span>
            {can_edit && !editing && (
              <button className="card-edit-btn" onClick={() => { set_edit_text(notice.text); set_editing(true) }}>
                <Pencil size={15} />
              </button>
            )}
            {is_mine && !editing && (
              <button className="card-del-btn" onClick={() => on_delete(notice.id)}>
                <Trash2 size={15} />
              </button>
            )}
          </div>

          {editing ? (
            <div className="card-edit-area">
              <textarea className="card-edit-textarea" value={edit_text} onChange={(e) => set_edit_text(e.target.value)} autoFocus />
              <div className="card-edit-actions">
                <button className="edit-cancel-btn" onClick={() => set_editing(false)}>취소</button>
                <button className="edit-save-btn" onClick={handle_edit_save}><Check size={14} /> 저장</button>
              </div>
            </div>
          ) : file_share ? (
            <div className="card-fileshare">
              <div className="card-text">{file_share.title}</div>
              <div className="card-fileshare-list">
                {file_share.files.map((f) => {
                  const downloader_ids = (file_share.downloads ?? [])
                    .filter((d) => d.fileId === f.id)
                    .map((d) => d.userId)
                  return (
                    <div key={f.id} className="card-fileshare-item">
                      <SharedFileMessage
                        senderUserId={notice.userId}
                        meta={f}
                        on_downloaded={() => on_download(notice.id, f.id)}
                      />
                      {downloader_ids.length > 0 && (
                        <div className="card-fileshare-downloaders">
                          {downloader_ids.map((uid) => (
                            <Avatar key={uid} profile={get_profile(uid)} size={20} />
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              {is_mine && (
                adding_files ? (
                  <div className="card-filedrop-hint">
                    <Paperclip size={16} strokeWidth={1.5} />
                    <span>파일을 끌어다 놓으세요</span>
                    <button className="card-filedrop-cancel" onClick={() => set_adding_files(false)}><X size={13} /></button>
                  </div>
                ) : (
                  <button className="card-fileshare-add-btn" onClick={() => set_adding_files(true)}><Plus size={14} /> 파일 추가</button>
                )
              )}
            </div>
          ) : (
            <div className="card-text">{notice.text}</div>
          )}

          {notice.kind === 'vote' && (
            <div className="vote-area">
              <button className={`vote-btn vote-yes ${my_vote === 'yes' ? 'selected' : ''}`} onClick={() => on_vote(notice.id, 'yes')}>
                👍 Yes {yes_count > 0 && <span className="vote-count">{yes_count}</span>}
              </button>
              <button className={`vote-btn vote-no ${my_vote === 'no' ? 'selected' : ''}`} onClick={() => on_vote(notice.id, 'no')}>
                👎 No {no_count > 0 && <span className="vote-count">{no_count}</span>}
              </button>
            </div>
          )}

          {notice.kind !== 'file_share' && notice.replies.length > 0 && (
            <div className="replies-list">
              {notice.replies.map((r) => {
                const rp = get_profile(r.userId)
                return (
                  <div key={r.id} className="reply-item">
                    <Avatar profile={rp} size={26} />
                    <span className="reply-author">{display_name_of(rp)}</span>
                    <span className="reply-text">{r.text}</span>
                  </div>
                )
              })}
            </div>
          )}

          {notice.kind !== 'file_share' && replying && (
            <div
              className={`reply-input-row ${leaving ? 'reply-slide-out' : 'reply-slide-in'}`}
              onAnimationEnd={() => { if (leaving) { set_replying(false); set_leaving(false) } }}
            >
              <Avatar profile={my_profile} size={26} />
              <input
                className="reply-input"
                placeholder="답글을 입력하세요..."
                value={reply_text}
                onChange={(e) => set_reply_text(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submit_reply() }}
                autoFocus
              />
            </div>
          )}

          {notice.kind !== 'file_share' && (
            <div className="card-foot">
              <button
                className={`reply-btn ${replying && !leaving ? 'reply-btn-active' : ''}`}
                onClick={replying ? submit_reply : open_reply}
              >
                {replying && !leaving ? '등록' : '답글'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
