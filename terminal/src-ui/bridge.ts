import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'

export type Profile = { id: string; name: string }
export type PtyEvent = { kind: 'data'; data: string } | { kind: 'exit'; code: number }

export const list_profiles = () => invoke<Profile[]>('list_profiles')

export function spawn_pty(profileId: string, cols: number, rows: number,
                          on_event: (e: PtyEvent) => void) {
  const channel = new Channel<PtyEvent>()
  channel.onmessage = on_event
  return invoke<number>('spawn_pty', { profileId, cols, rows, channel })
}

export const write_pty = (id: number, data: string) => invoke<void>('write_pty', { id, data })
export const resize_pty = (id: number, cols: number, rows: number) => invoke<void>('resize_pty', { id, cols, rows })
export const kill_pty = (id: number) => invoke<void>('kill_pty', { id })
export const open_link = (url: string) => openUrl(url)

export const load_settings = () => invoke<unknown>('load_settings')
export const save_settings = (value: unknown) => invoke<void>('save_settings', { value })
export const open_settings_file = () => invoke<void>('open_settings_file')
export const read_autostart = () => invoke<boolean>('read_autostart')
export const write_autostart = (enabled: boolean) => invoke<void>('write_autostart', { enabled })

export const minimize_window = () => getCurrentWindow().minimize()
export const maximize_window = () => getCurrentWindow().toggleMaximize()
export const close_window = () => getCurrentWindow().close()
// 창은 숨긴 채로 시작하므로 준비가 끝나면 이것으로 보인다
export const show_window = () => invoke<void>('show_main_window')

export type WindowInfo = { elevated: boolean; profile: string | null }
export const read_window_info = () => invoke<WindowInfo>('read_window_info')
export const open_elevated = (profileId: string) => invoke<void>('open_elevated', { profileId })
export const read_icon = (path: string) => invoke<string>('read_icon', { path })

export async function pick_path(kind: 'folder' | 'program' | 'image'): Promise<string | null> {
  const filters = kind === 'program'
    ? [{ name: '프로그램', extensions: ['exe', 'bat', 'cmd', 'com'] }]
    : kind === 'image' ? [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'gif', 'ico', 'svg'] }] : undefined
  const picked = await open({ directory: kind === 'folder', multiple: false, filters })
  return typeof picked === 'string' ? picked : null
}

// 마크다운 열람: 파일 읽기·변경 감시·문서 옆 이미지
export const read_markdown = (path: string) => invoke<string>('read_markdown', { path })
export const read_markdown_image = (mdPath: string, src: string) => invoke<string>('read_markdown_image', { mdPath, src })
export const watch_markdown = (path: string) => invoke<void>('watch_markdown', { path })
export const unwatch_markdown = (path: string) => invoke<void>('unwatch_markdown', { path })

export function on_markdown_changed(handler: (path: string) => void): () => void {
  const un = listen<string>('md-changed', e => handler(e.payload))
  return () => void un.then(f => f())
}

/** 창에 파일을 끌어다 놓으면 그 경로들을 알린다 */
export function on_files_dropped(handler: (paths: string[]) => void): () => void {
  const un = getCurrentWebview().onDragDropEvent(e => {
    // 드롭이 안 될 때 원인을 가리려고 'over' 를 뺀 모든 이벤트를 로그에 남긴다
    if (e.payload.type !== 'over') write_client_log(`[드롭] ${e.payload.type}${e.payload.type === 'drop' || e.payload.type === 'enter' ? ' ' + JSON.stringify(e.payload.paths) : ''}`)
    if (e.payload.type === 'drop') handler(e.payload.paths)
  })
  un.then(() => write_client_log('[드롭] 이벤트 수신 등록됨'), err => write_client_log(`[드롭] 이벤트 수신 등록 실패: ${err}`))
  return () => void un.then(f => f(), () => {})
}

export const count_monitors = () => invoke<number>('count_monitors')
export const write_client_log = (message: string) => void invoke<void>('write_client_log', { message }).catch(() => {})

/** step: 1 은 다음 모니터, -1 은 이전 모니터 */
export const move_to_monitor = (step: number) => invoke<void>('move_to_monitor', { step })

export function watch_window(on_change: (maximized: boolean, monitors: number) => void): () => void {
  const win = getCurrentWindow()
  const refresh = () => void Promise.all([win.isMaximized(), count_monitors()]).then(([m, n]) => on_change(m, n), () => {})
  refresh()
  const listeners = [win.onResized(refresh), win.onFocusChanged(refresh)]
  return () => listeners.forEach(p => void p.then(unlisten => unlisten()))
}

export type FontFamily = { name: string; monospaced: boolean }
export const list_fonts = () => invoke<FontFamily[]>('list_fonts')
