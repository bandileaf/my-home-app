import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useState, useEffect, useCallback } from 'react'
import type { UserProfile, UserSession } from '../types'

export function useUsers() {
  const [session, setSession] = useState<UserSession | null>(null)
  const [users, setUsers] = useState<UserProfile[]>([])

  const refresh_session = useCallback(async () => {
    try { setSession(await invoke<UserSession | null>('get_session')) }
    catch (e) { invoke('write_front_log', { msg: `[front] get_session failed: ${e}` }).catch(() => {}) }
  }, [])

  const refresh_users = useCallback(async () => {
    try { setUsers(await invoke<UserProfile[]>('list_users')) }
    catch (e) { invoke('write_front_log', { msg: `[front] list_users failed: ${e}` }).catch(() => {}) }
  }, [])

  useEffect(() => {
    refresh_session()
    refresh_users()
    const unsub = listen('refresh', () => { refresh_session(); refresh_users() })
    return () => { unsub.then(f => f()) }
  }, [refresh_session, refresh_users])

  const save_alias = async (alias: string | null) => {
    await invoke('save_alias', { alias })
    await refresh_session()
  }

  const save_avatar = async (avatar: string | null) => {
    await invoke('save_avatar', { avatar })
    await refresh_session()
  }

  return { session, users, save_alias, save_avatar, refresh_session, refresh_users }
}
