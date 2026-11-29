import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useState, useEffect, useCallback } from 'react'
import type { Notice } from '../types'

export function useNotices() {
  const [notices, setNotices] = useState<Notice[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try { setNotices(await invoke<Notice[]>('list_notices')) } catch { /* db not ready */ }
  }, [])

  useEffect(() => {
    refresh()
    const unsub = listen('refresh', refresh)
    return () => { unsub.then(f => f()) }
  }, [refresh])

  const report_error = (e: unknown) => {
    setError(String(e))
    setTimeout(() => setError(null), 3000)
  }

  const create = async (text: string, kind: string) => {
    await invoke('create_notice', { text, kind })
    await refresh()
  }

  const share_files = async (title: string, paths: string[]) => {
    try {
      await invoke('notice_share_file', { title, paths })
      await refresh()
    } catch (e) { report_error(e) }
  }

  const add_files = async (noticeId: string, paths: string[]) => {
    try {
      await invoke('notice_add_files', { noticeId, paths })
      await refresh()
    } catch (e) { report_error(e) }
  }

  const mark_downloaded = async (noticeId: string, fileId: string) => {
    try {
      await invoke('notice_mark_downloaded', { noticeId, fileId })
      await refresh()
    } catch (e) { report_error(e) }
  }

  const reply = async (noticeId: string, text: string) => {
    await invoke('create_reply', { noticeId, text })
    await refresh()
  }

  const vote = async (noticeId: string, vote: string) => {
    await invoke('cast_vote', { noticeId, vote })
    await refresh()
  }

  const update = async (noticeId: string, text: string) => {
    await invoke('update_notice', { noticeId, text })
    await refresh()
  }

  const remove = async (noticeId: string) => {
    await invoke('delete_notice', { noticeId })
    await refresh()
  }

  return { notices, error, refresh, create, share_files, add_files, mark_downloaded, reply, vote, update, remove, report_error }
}
