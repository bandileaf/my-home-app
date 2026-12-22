import { useEffect, useRef, useState } from 'react'
import { load_settings, on_settings_file_changed, save_settings } from './bridge'
import { default_settings, normalize_settings, type Settings } from './settings'

// 설정(terminal-settings.json)은 모든 프로세스가 공유한다. 어느 프로세스든 저장해 파일이 바뀌면 이 프로세스도 곧바로 다시 읽어 적용하고,
// 설정 화면에서 편집 중이던 값은 버리고 새 설정으로 다시 시작한다 (external_rev 가 바뀌면 SettingsPage 가 초기화한다).
// 내가 저장해서 생긴 변경은 내용이 같아 건너뛴다.
// started: 처음 읽기가 끝났는지 (끝나기 전의 파일 변경 알림은 무시한다)
export function use_settings(on_saved: () => void) {
  const [settings, setSettings] = useState<Settings>(default_settings)
  const [external_rev, setExternalRev] = useState(0)
  const started = useRef(false)
  const latest = useRef(settings)
  latest.current = settings

  const persist = async (next: Settings) => {
    const clean = normalize_settings(next)
    await save_settings(clean)
    setSettings(clean)
    on_saved()
  }
  const reload = async () => {
    const next = await load_settings().then(normalize_settings, () => null)
    if (next && JSON.stringify(next) !== JSON.stringify(latest.current)) { setSettings(next); setExternalRev(n => n + 1) }
  }
  useEffect(() => on_settings_file_changed(() => { if (started.current) void reload() }), [])

  return { settings, setSettings, external_rev, persist, started }
}
