import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useState, useEffect, useCallback, useRef } from 'react'
import type { LiarRoomView, LiarMessage } from '../../types'

export function useLiarGame() {
  const [room, setRoom] = useState<LiarRoomView | null>(null)
  const [messages, setMessages] = useState<LiarMessage[]>([])
  const [error, setError] = useState<string | null>(null)
  const active_ref = useRef(false)

  const refresh = useCallback(async () => {
    if (!active_ref.current) return
    try {
      let r = await invoke<LiarRoomView | null>('get_liar_room')
      if (!active_ref.current) return
      if (!r) r = await invoke<LiarRoomView>('join_liar_room')
      if (!active_ref.current) return
      setRoom(r)
      const list = r && r.isPlayer ? await invoke<LiarMessage[]>('list_liar_messages') : []
      if (active_ref.current) setMessages(list)
    } catch { }
  }, [])

  useEffect(() => {
    const unsub = listen('refresh', refresh)
    return () => { unsub.then(f => f()) }
  }, [refresh])

  const run_action = async (fn: () => Promise<LiarRoomView>) => {
    try {
      setError(null)
      setRoom(await fn())
      await refresh()
    } catch (e) {
      setError(String(e))
      await refresh()
    }
  }

  const enter = async () => {
    active_ref.current = true
    await run_action(() => invoke<LiarRoomView>('join_liar_room'))
  }

  const leave = async () => {
    active_ref.current = false
    setRoom(null)
    setMessages([])
    setError(null)
    try { await invoke('leave_liar_room') } catch { }
  }

  const start = () => run_action(() => invoke<LiarRoomView>('start_liar_game'))
  const select_vote = (targetUserId: string) => run_action(() => invoke<LiarRoomView>('select_liar_vote', { targetUserId }))
  const confirm_vote = () => run_action(() => invoke<LiarRoomView>('confirm_liar_vote'))

  const send_message = async (text: string) => {
    try {
      setError(null)
      await invoke('send_liar_message', { text })
    } catch (e) { setError(String(e)) }
    await refresh()
  }

  const reset = async () => {
    try {
      await invoke('reset_liar_game')
      setRoom(null)
      setMessages([])
      await refresh()
    } catch (e) { setError(String(e)) }
  }

  return { room, messages, error, refresh, enter, leave, start, select_vote, confirm_vote, send_message, reset }
}
