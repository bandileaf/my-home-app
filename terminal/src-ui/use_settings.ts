import { useEffect, useRef, useState } from 'react'
import { load_settings, on_settings_file_changed, save_settings } from './bridge'
import { default_settings, normalize_settings, type Settings } from './settings'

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
