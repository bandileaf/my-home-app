import { invoke } from '@tauri-apps/api/core'
import { useState, useEffect, useCallback } from 'react'
import type { ChatMessage } from '../types'

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try { setMessages(await invoke<ChatMessage[]>('list_chat_messages')) } catch { }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const report_error = (e: unknown) => {
    setError(String(e))
    setTimeout(() => setError(null), 3000)
  }

  const send = async (text: string) => {
    try {
      await invoke('send_chat_message', { text })
      await refresh()
    } catch (e) { report_error(e) }
  }

  const remove = async (id: string) => {
    await invoke('delete_chat_message', { id })
    await refresh()
  }

  const read = async () => {
    await invoke('mark_messages_read')
  }

  return { messages, error, refresh, send, remove, read, report_error }
}
