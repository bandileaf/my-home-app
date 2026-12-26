import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useState, useEffect, useCallback } from 'react'
import type { LiarRoomView, LiarMessage } from '../../types'

export function useLiarGame() {
  const [room, setRoom] = useState<LiarRoomView | null>(null)
  const [messages, setMessages] = useState<LiarMessage[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const r = await invoke<LiarRoomView | null>('get_liar_room')
      setRoom(r)
      setMessages(r ? await invoke<LiarMessage[]>('list_liar_messages', { roomId: r.id }) : [])
    } catch { }
  }, [])

  useEffect(() => {
    refresh()
    const unsub = listen('refresh', refresh)
    return () => { unsub.then(f => f()) }
  }, [refresh])

  const apply_room_action = async (fn: () => Promise<LiarRoomView>) => {
    try {
      setError(null)
      setRoom(await fn())
    } catch (e) {
      setError(String(e))
    }
  }

  const join = () => apply_room_action(() => invoke<LiarRoomView>('join_liar_room'))

  const leave = async () => {
    try { await invoke('leave_liar_room') } catch (e) { setError(String(e)) }
  }

  const toggleReady = (roomId: string) => apply_room_action(() => invoke<LiarRoomView>('toggle_liar_ready', { roomId }))

  const openVoting = (roomId: string) => apply_room_action(() => invoke<LiarRoomView>('open_liar_voting', { roomId }))

  const castVote = (roomId: string, targetUserId: string) =>
    apply_room_action(() => invoke<LiarRoomView>('cast_liar_vote', { roomId, targetUserId }))

  const sendMessage = async (roomId: string, text: string) => {
    try {
      await invoke('send_liar_message', { roomId, text })
      await refresh()
    } catch (e) { setError(String(e)) }
  }

  const reset = async () => {
    try {
      await invoke('reset_liar_game')
      await refresh()
    } catch (e) { setError(String(e)) }
  }

  return { room, messages, error, refresh, join, leave, toggleReady, openVoting, castVote, sendMessage, reset }
}
