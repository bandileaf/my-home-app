import { useEffect, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { AppStatus, Settings, get_settings, save_app_settings } from '../api'
import Toggle from '../components/Toggle'

const INTERVALS: Array<[number, string]> = [
  [60, 'Every hour'],
  [240, 'Every 4 hours'],
  [1440, 'Once a day'],
  [0, 'Manual only'],
]

export default function SettingsPage({ apps }: { apps: AppStatus[] }) {
  const [s, set_s] = useState<Settings | null>(null)
  const [repo_text, set_repo_text] = useState('')
  const [dir_text, set_dir_text] = useState('')

  useEffect(() => {
    get_settings().then((v) => { set_s(v); set_repo_text(v.repo); set_dir_text(v.install_dir) })
  }, [])

  if (!s) return <div className="page" />

  const apply = (next: Settings) => { set_s(next); void save_app_settings(next) }
  const pick_dir = async () => {
    const dir = await open({ directory: true, multiple: false })
    if (typeof dir === 'string') { set_dir_text(dir); apply({ ...s, install_dir: dir }) }
  }

  return (
    <div className="page">
      <div className="toolbar"><h1>Settings</h1></div>
      <div className="settings-grid">
        <div className="col">
          <section className="card">
            <h2>Release source</h2>
            <div className="field">
              <label htmlFor="repo">GitHub repository</label>
              <input
                id="repo" className="mono-input" value={repo_text}
                onChange={(e) => set_repo_text(e.target.value)}
                onBlur={() => { if (repo_text.trim() && repo_text !== s.repo) apply({ ...s, repo: repo_text.trim() }) }}
              />
            </div>
            <div className="field">
              <label htmlFor="interval">Check interval</label>
              <select
                id="interval" value={s.check_interval_min}
                onChange={(e) => apply({ ...s, check_interval_min: Number(e.target.value) })}
              >
                {INTERVALS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <div className="switch-row">
              <div><div>Include pre-releases</div><div className="hint">Also use releases marked as pre-release</div></div>
              <Toggle on={s.include_prerelease} label="Include pre-releases" onChange={(v) => apply({ ...s, include_prerelease: v })} />
            </div>
          </section>

          <section className="card">
            <h2>Install location and startup</h2>
            <div className="field">
              <label htmlFor="dir">Install folder</label>
              <div className="inline">
                <input
                  id="dir" className="mono-input" value={dir_text} placeholder="Empty = the folder the installer is in"
                  onChange={(e) => set_dir_text(e.target.value)}
                  onBlur={() => { if (dir_text !== s.install_dir) apply({ ...s, install_dir: dir_text.trim() }) }}
                />
                <button className="btn lg" onClick={pick_dir}>Browse</button>
              </div>
            </div>
            <div className="switch-row">
              <div><div>Start with Windows</div><div className="hint">Stays in the tray and checks on the interval</div></div>
              <Toggle on={s.autostart} label="Start with Windows" onChange={(v) => apply({ ...s, autostart: v })} />
            </div>
          </section>
        </div>

        <section className="card">
          <h2>Auto-update per app</h2>
          {apps.map((a) => (
            <div className="switch-row bordered" key={a.key}>
              <div className="inline-gap"><i className="swatch" style={{ background: a.color }} />{a.name}</div>
              <Toggle
                on={s.auto_update[a.key] === true}
                label={`${a.name} auto-update`}
                onChange={(v) => apply({ ...s, auto_update: { ...s.auto_update, [a.key]: v } })}
              />
            </div>
          ))}
          <div className="hint note">When on, a new release stops the app, replaces it, and restarts it if it was running.</div>
        </section>
      </div>
    </div>
  )
}
