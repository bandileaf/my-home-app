import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ask, open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'

export type Profile = { id: string; name: string }
export type PtyEvent = { kind: 'data'; data: string } | { kind: 'exit'; code: number }

export const list_profiles = () => invoke<Profile[]>('list_profiles')

export function spawn_pty(profileId: string, cols: number, rows: number,
                          on_event: (e: PtyEvent) => void, cwd?: string) {
  const channel = new Channel<PtyEvent>()
  channel.onmessage = on_event
  return invoke<number>('spawn_pty', { profileId, cols, rows, channel, cwd: cwd ?? null })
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
/** 예/아니요를 묻는다. window.confirm 은 Tauri 가 비동기 함수로 바꿔 두어서(항상 참으로 보인다) 쓰지 않는다 */
export const confirm_box = (message: string) => ask(message, { kind: 'warning', okLabel: '예', cancelLabel: '아니요' })

/** 창을 닫으려 할 때 부른다. false 를 돌려주면 닫지 않는다 */
export function on_close_requested(allow: () => Promise<boolean>): () => void {
  const un = getCurrentWindow().onCloseRequested(async e => { if (!(await allow())) e.preventDefault() })
  return () => void un.then(f => f())
}
// 창은 숨긴 채로 시작하므로 준비가 끝나면 이것으로 보인다
export const show_window = () => invoke<void>('show_main_window')

export type WindowInfo = { elevated: boolean; profile: string | null; files: string[]; cwd: string | null; detached: boolean }
export const read_window_info = () => invoke<WindowInfo>('read_window_info')
// 탭을 새 독립 창(별도 프로세스)으로 연다. 문서·편집기는 path, 터미널은 profileId 와 cwd 로. 놓은 자리는 Rust 가 커서 위치로 읽는다
export const detach_tab = (kind: string, profileId: string, path: string, cwd: string) =>
  invoke<void>('detach_tab', { kind, profileId, path, cwd })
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
export type DirEntry = { name: string; isDir: boolean; cmd?: boolean }
export const list_commands = (prefix: string) => invoke<string[]>('list_commands', { prefix })
export const set_alt_space_captured = (on: boolean) => invoke<void>('set_alt_space_captured', { on })
// Alt+Space 는 화면(WebView2)이 키 입력으로 받지 못하므로 Rust 가 이벤트로 알려 준다
export function on_alt_space(handler: () => void): () => void {
  let stop: (() => void) | null = null
  let gone = false
  void listen('alt-space', handler).then(un => { if (gone) un(); else stop = un })
  return () => { gone = true; stop?.() }
}
export type OpenEntry = { name: string; isDir: boolean; modified: number }
// 폴더 한 곳의 하위 폴더와 열 수 있는 파일. 폴더가 아니면 거부된다
export const list_openable = (dir: string) => invoke<OpenEntry[]>('list_openable', { dir })
export const read_pty_cwd = (id: number) => invoke<string | null>('read_pty_cwd', { id })
export const list_dir = (path: string) => invoke<DirEntry[]>('list_dir', { path })
export const read_markdown = (path: string) => invoke<string>('read_markdown', { path })
// 큰 파일을 JSON 문자열로 감싸 주고받으면 느려서, 읽기·쓰기 모두 바이트 그대로 주고받는다 (lib.rs 의 read_text_file / write_text_file)
export type TextFile = { text: string; encoding: string; eol: 'crlf' | 'lf'; bom: boolean }
export async function read_text_file(path: string, encoding?: string): Promise<TextFile> {
  const buf = await invoke<ArrayBuffer>('read_text_file', { path, encoding: encoding ?? null })
  const meta_len = new DataView(buf).getUint32(0, true)
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, meta_len)))
  return { ...meta, text: new TextDecoder().decode(new Uint8Array(buf, 4 + meta_len)) }
}
export const write_text_file = (path: string, text: string, encoding: string, eol: string, bom: boolean) =>
  invoke<void>('write_text_file', new TextEncoder().encode(text), {
    headers: { 'x-path': encodeURIComponent(path), 'x-encoding': encoding, 'x-eol': eol, 'x-bom': bom ? '1' : '0' },
  })
export const read_markdown_image = (mdPath: string, src: string) => invoke<string>('read_markdown_image', { mdPath, src })
// 열 수 있는 확장자 목록(설정)을 Rust 에 알린다. markdown: 마크다운, json: JSON 과 JSON Lines
export const set_open_extensions = (markdown: string[], json: string[]) => invoke<void>('set_open_extensions', { markdown, json })
export const watch_markdown = (path: string) => invoke<void>('watch_markdown', { path })
export const unwatch_markdown = (path: string) => invoke<void>('unwatch_markdown', { path })

// 다른 창(프로세스)이 설정 파일을 바꿨다 (내가 저장한 것도 같이 온다)
export function on_settings_file_changed(handler: () => void): () => void {
  const un = listen('settings-file-changed', () => handler())
  return () => void un.then(f => f())
}

export function on_markdown_changed(handler: (path: string) => void): () => void {
  const un = listen<string>('md-changed', e => handler(e.payload))
  return () => void un.then(f => f())
}

/**
 * 창에 파일을 끌어다 놓으면 그 경로들을 알린다.
 * 브라우저 드롭에서 파일 객체를 WebView2 로 넘기면 Rust 가 경로를 꺼내 'files-dropped' 로 돌려준다 (lib.rs 의 forward_dropped_files).
 */
export function on_files_dropped(handler: (paths: string[]) => void): () => void {
  const has_files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
  const on_over = (e: DragEvent) => { if (has_files(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'link' } }
  const on_drop = (e: DragEvent) => {
    if (!has_files(e)) return
    e.preventDefault()
    const webview = (window as unknown as { chrome?: { webview?: { postMessageWithAdditionalObjects?: (message: string, objects: unknown) => void } } }).chrome?.webview
    if (webview?.postMessageWithAdditionalObjects) webview.postMessageWithAdditionalObjects('files-dropped', e.dataTransfer!.files)
    else write_client_log('[드롭] 파일 경로를 전달할 수 없어 무시했습니다 (WebView2 postMessageWithAdditionalObjects 없음)')
  }
  // 캡처 단계에서 받는다: 편집기 안에 놓아도 편집기가 파일 내용을 글자로 끼워 넣지 않고(EditorPane 이 전파를 막는다) 새 탭으로만 열린다
  window.addEventListener('dragover', on_over, true)
  window.addEventListener('drop', on_drop, true)
  const un = listen<string[]>('files-dropped', e => handler(e.payload))
  return () => {
    window.removeEventListener('dragover', on_over, true)
    window.removeEventListener('drop', on_drop, true)
    void un.then(f => f())
  }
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

export type FontFamily = { name: string; monospaced: boolean; korean?: string | null }
export const list_fonts = () => invoke<FontFamily[]>('list_fonts')
