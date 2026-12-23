import { invoke } from '@tauri-apps/api/core'

export type AppState = 'latest' | 'update' | 'missing' | 'unknown'

export interface AppStatus {
  key: string
  name: string
  exe: string
  color: string
  installed: string | null
  installed_known: boolean
  latest: string | null
  state: AppState
  busy: boolean
  auto: boolean
}

export interface Overview {
  apps: AppStatus[]
  repo: string
  last_checked: string
  install_dir: string
  interval_min: number
  auto_count: number
}

export interface Progress {
  key: string
  pct: number
  status: string
  detail: string
}

export interface Settings {
  repo: string
  check_interval_min: number
  include_prerelease: boolean
  install_dir: string
  autostart: boolean
  auto_update: Record<string, boolean>
}

export const get_overview = () => invoke<Overview>('get_overview')
export const check_updates = () => invoke<Overview>('check_updates')
export const install_app = (key: string) => invoke<void>('install_app', { key })
export const update_all = () => invoke<void>('update_all')
export const cancel_install = (key: string) => invoke<void>('cancel_install', { key })
export const remove_app = (key: string) => invoke<void>('remove_app', { key })
export const get_settings = () => invoke<Settings>('get_settings')
export const save_app_settings = (settings: Settings) => invoke<void>('save_app_settings', { settings })
