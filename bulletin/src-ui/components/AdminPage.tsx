import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { RefreshCw, RotateCcw, Download, Upload, FolderInput, PauseCircle, PlayCircle, FileText, Loader2, Check, X, Copy } from 'lucide-react'
import type { DeviceStatus, UserProfile } from '../types'

type BtnState = 'idle' | 'loading' | 'ok' | 'error'

interface SettingsEditor { text: string; from: string; error: string | null }

function BtnIcon({ state, idle }: { state: BtnState; idle: React.ReactNode }) {
  if (state === 'loading') return <Loader2 size={13} className="spin" />
  if (state === 'ok')      return <Check size={13} />
  if (state === 'error')   return <X size={13} />
  return <>{idle}</>
}

export function AdminPage({ users }: { users: UserProfile[] }) {
  const [clients, set_clients] = useState<DeviceStatus[]>([])
  const [scanning, set_scanning] = useState(false)
  const [btn, set_btn] = useState<Record<string, BtnState>>({})
  const [local_disabled, set_local_disabled] = useState<Record<string, boolean>>({})
  const [settings_by_ip, set_settings_by_ip] = useState<Record<string, SettingsEditor>>({})
  const [copied, set_copied] = useState(false)
  const [saved_log_path, set_saved_log_path] = useState<string | null>(null)

  function set_button_state(key: string, state: BtnState): void {
    set_btn(b => ({ ...b, [key]: state }))
  }

  async function wait_for_client_online(ip: string, timeout_ms = 15000): Promise<boolean> {
    const deadline = Date.now() + timeout_ms
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 600))
      try {
        await invoke('fetch_client_log', { ip })
        return true
      } catch { }
    }
    return false
  }

  async function run_client_command_and_wait(key: string, ip: string, cmd: string): Promise<void> {
    close_settings_editor(ip)
    set_button_state(key, 'loading')
    try {
      await invoke(cmd, { ip })
      const back = await wait_for_client_online(ip)
      set_button_state(key, back ? 'ok' : 'error')
    } catch { set_button_state(key, 'error') }
  }

  async function scan_clients(): Promise<void> {
    set_scanning(true)
    set_clients([])
    set_btn({})
    set_local_disabled({})
    set_settings_by_ip({})
    set_saved_log_path(null)
    try {
      const found = await invoke<DeviceStatus[]>('scan_subnet')
      set_clients(found)
    } finally {
      set_scanning(false)
    }
  }

  async function toggle_disable(ip: string, currently_disabled: boolean): Promise<void> {
    close_settings_editor(ip)
    const key = ip + '/toggle'
    set_button_state(key, 'loading')
    try {
      const cmd = currently_disabled ? 'enable_client' : 'disable_client'
      await invoke(cmd, { ip })
      const now_disabled = !currently_disabled
      set_local_disabled(d => ({ ...d, [ip]: now_disabled }))
      set_button_state(key, 'ok')
      if (now_disabled) void run_client_command_and_wait(ip + '/restart', ip, 'restart_client')
    } catch { set_button_state(key, 'error') }
  }

  function get_client_label(c: DeviceStatus): string {
    const alias = users.find(u => u.deviceId === c.deviceId)?.alias?.trim()
    return alias ? `${c.hostname} (${alias})` : c.hostname
  }

  async function download_log(ip: string, hostname: string): Promise<void> {
    const key = ip + '/log'
    set_button_state(key, 'loading')
    try {
      set_saved_log_path(await invoke<string>('download_client_log', { ip, hostname }))
      set_button_state(key, 'ok')
    } catch { set_button_state(key, 'error') }
  }

  function close_settings_editor(ip: string): void {
    set_settings_by_ip(prev => {
      const { [ip]: _removed, ...rest } = prev
      return rest
    })
  }

  function update_settings_editor(ip: string, patch: Partial<SettingsEditor>): void {
    set_settings_by_ip(prev => prev[ip] ? { ...prev, [ip]: { ...prev[ip], ...patch } } : prev)
  }

  async function get_settings(ip: string, hostname: string): Promise<void> {
    const key = ip + '/settings-get'
    set_button_state(key, 'loading')
    try {
      const text = await invoke<string>('fetch_client_settings', { ip })
      let shown = text
      try { shown = JSON.stringify(JSON.parse(text), null, 2) } catch { shown = text }
      set_settings_by_ip(prev => ({ ...prev, [ip]: { text: shown, from: hostname, error: null } }))
      set_button_state(key, 'ok')
    } catch { set_button_state(key, 'error') }
  }

  async function save_settings(ip: string): Promise<void> {
    const key = ip + '/settings-get'
    update_settings_editor(ip, { error: null })
    try {
      const parsed = JSON.parse(settings_by_ip[ip]?.text ?? '')
      set_button_state(key, 'loading')
      await invoke('send_client_settings', { ip, body: parsed })
      close_settings_editor(ip)
      set_button_state(key, 'ok')
    } catch (e) {
      update_settings_editor(ip, { error: String(e) })
      set_button_state(key, 'error')
    }
  }

  function insert_tab_indent(ip: string, e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const el = e.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd
    const text = settings_by_ip[ip]?.text ?? ''
    update_settings_editor(ip, { text: text.substring(0, start) + '    ' + text.substring(end) })
    requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = start + 4 })
  }

  return (
    <div className="page admin-page">
      <div className="admin-top">
        <div className="page-head">
          <h2>관리페이지</h2>
          <button className="admin-scan-btn" onClick={scan_clients} disabled={scanning}>
            <RefreshCw size={16} className={scanning ? 'spin' : ''} />
            {scanning ? '스캔 중...' : '네트워크 스캔'}
          </button>
        </div>

        {clients.length === 0 && !scanning && (
          <div className="admin-empty">스캔 버튼을 눌러 클라이언트를 찾으세요</div>
        )}

        {clients.length > 0 && (
          <>
            <div className="admin-toolbar">
              <span className="admin-found">{clients.length}개 발견</span>
              <button className="admin-btn" disabled={btn['all/restart'] === 'loading'}
                onClick={() => void Promise.all(clients.map(c => run_client_command_and_wait('all/restart', c.ip, 'restart_client')))}>
                <BtnIcon state={btn['all/restart'] ?? 'idle'} idle={<RotateCcw size={14} />} /> 전체 재시작
              </button>
              <button className="admin-btn" disabled={btn['all/update'] === 'loading'}
                onClick={() => void Promise.all(clients.map(c => run_client_command_and_wait('all/update', c.ip, 'update_client')))}>
                <BtnIcon state={btn['all/update'] ?? 'idle'} idle={<Download size={14} />} /> 전체 업데이트
              </button>
            </div>
            {saved_log_path && <div className="admin-saved-log">로그 저장됨: {saved_log_path}</div>}
            <div className="admin-list">
              {clients.map(c => {
                const is_disabled = local_disabled[c.ip] ?? c.disabled
                const toggle_state = btn[c.ip + '/toggle'] ?? 'idle'
                const editor = settings_by_ip[c.ip]
                const is_settings_loaded = !!editor
                const settings_key = c.ip + '/settings-get'
                const settings_state = btn[settings_key] ?? 'idle'

                return (
                  <div key={c.ip} className="admin-client-block">
                  <div className="admin-client">
                    <div className="admin-client-info">
                      <span className="admin-hostname">{get_client_label(c)}</span>
                      <span className="admin-meta">{c.ip} · {c.version}</span>
                      {!c.hasSettings && <span className="admin-state admin-state-warn">초기설정필요</span>}
                      {c.hasSettings && is_disabled  && <span className="admin-state admin-state-stop">강제 정지</span>}
                      {c.hasSettings && !is_disabled && <span className="admin-state admin-state-ok">정상 동작</span>}
                    </div>
                    <div className="admin-client-actions">
                      <button className="admin-btn" disabled={btn[c.ip + '/restart'] === 'loading'}
                        onClick={() => void run_client_command_and_wait(c.ip + '/restart', c.ip, 'restart_client')}>
                        <BtnIcon state={btn[c.ip + '/restart'] ?? 'idle'} idle={<RotateCcw size={13} />} /> 재시작
                      </button>
                      <button className="admin-btn" disabled={btn[c.ip + '/update'] === 'loading'}
                        onClick={() => void run_client_command_and_wait(c.ip + '/update', c.ip, 'update_client')}>
                        <BtnIcon state={btn[c.ip + '/update'] ?? 'idle'} idle={<Download size={13} />} /> 업데이트
                      </button>
                      <button className={`admin-btn ${!is_disabled ? 'admin-btn-stop' : 'admin-btn-ok'}`}
                        disabled={toggle_state === 'loading'} onClick={() => void toggle_disable(c.ip, is_disabled)}>
                        <BtnIcon state={toggle_state} idle={!is_disabled ? <PauseCircle size={13} /> : <PlayCircle size={13} />} />
                        {toggle_state === 'error' ? '오류' : !is_disabled ? '정지' : '해제'}
                      </button>
                      <button className="admin-btn" disabled={btn[c.ip + '/log'] === 'loading'}
                        onClick={() => void download_log(c.ip, c.hostname)}>
                        <BtnIcon state={btn[c.ip + '/log'] ?? 'idle'} idle={<FileText size={13} />} /> 로그
                      </button>
                      {is_settings_loaded ? (
                        <button className="admin-btn admin-btn-export" disabled={settings_state === 'loading'}
                          onClick={() => void save_settings(c.ip)}>
                          <BtnIcon state={settings_state} idle={<Upload size={13} />} /> 설정저장
                        </button>
                      ) : (
                        <button className="admin-btn" disabled={settings_state === 'loading'}
                          onClick={() => void get_settings(c.ip, c.hostname)}>
                          <BtnIcon state={settings_state} idle={<FolderInput size={13} />} /> 설정얻기
                        </button>
                      )}
                    </div>
                  </div>
                  {editor && (
                    <div className="admin-settings-panel">
                      <div className="admin-settings-label">
                        {`${editor.from} 설정`}
                        <button className="admin-copy-btn" onClick={() => {
                          void navigator.clipboard.writeText(editor.text)
                          set_copied(true)
                          setTimeout(() => set_copied(false), 1500)
                        }}>
                          {copied ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <button className="admin-copy-btn" onClick={() => close_settings_editor(c.ip)}>
                          <X size={13} />
                        </button>
                      </div>
                      <textarea className="admin-settings-editor" style={{ height: Math.min(Math.max(editor.text.split('\n').length * 21 + 28, 180), 520) }} value={editor.text}
                        onChange={e => update_settings_editor(c.ip, { text: e.target.value })} onKeyDown={e => insert_tab_indent(c.ip, e)} spellCheck={false} />
                      {editor.error && <div className="admin-settings-error">저장 실패: {editor.error}</div>}
                    </div>
                  )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
