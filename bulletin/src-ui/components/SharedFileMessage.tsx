import { useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { File as FileIcon } from 'lucide-react'
import { format_file_size, type FileMeta } from '../fileShare'

interface SharedFileMessageProps {
  senderUserId: string
  meta: FileMeta
  on_downloaded?: () => void
}

// chat_share_file / notice_share_file 로 등록된 파일을 받는 공통 UI — 클릭하면
// download_shared_file로 전송자 기기에서 직접 받아온다 (DB 경유 없음).
export function SharedFileMessage({ senderUserId, meta, on_downloaded }: SharedFileMessageProps){
  const [status, set_status] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
  const [progress, set_progress] = useState(-1) // -1 = 전체 크기 모름(진행바 숨김)
  const [error_msg, set_error_msg] = useState('')

  async function start_save(){
    if (status === 'saving') return
    const dest_path = await save({ defaultPath: meta.name }).catch(() => null)
    if (!dest_path) return // 사용자가 취소

    set_status('saving')
    set_progress(-1)
    const unsub = await listen<{ fileId: string; received: number; total?: number }>('chat-download-progress', (e) => {
      if (e.payload.fileId !== meta.id) return
      set_progress(e.payload.total ? Math.min(100, Math.round((e.payload.received / e.payload.total) * 100)) : -1)
    })
    try {
      await invoke('download_shared_file', { senderUserId, fileId: meta.id, destPath: dest_path })
      set_status('done')
      on_downloaded?.()
      setTimeout(() => set_status('idle'), 3000)
    } catch (e) {
      set_error_msg(String(e))
      set_status('error')
      setTimeout(() => set_status('idle'), 8000)
    } finally {
      unsub()
    }
  }

  const label = status === 'saving'
    ? (progress >= 0 ? `저장 중... ${progress}%` : '저장 중...')
    : status === 'done' ? '저장 완료'
    : status === 'error' ? error_msg
    : format_file_size(meta.size)

  return (
    <div className="chat-file" onClick={start_save} role="button">
      <FileIcon size={22} strokeWidth={1.5} />
      <div className="chat-file-info">
        <span className="chat-file-name">{meta.name}</span>
        <span className={`chat-file-meta ${status === 'error' ? 'chat-file-meta-error' : ''}`}>{label}</span>
        {status === 'saving' && progress >= 0 && (
          <div className="chat-file-progress"><div className="chat-file-progress-fill" style={{ width: `${progress}%` }} /></div>
        )}
      </div>
    </div>
  )
}
