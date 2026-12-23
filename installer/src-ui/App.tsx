import { useCallback, useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { List, Settings as SettingsIcon } from 'lucide-react'
import {
  Overview, Progress, cancel_install, check_updates, get_overview,
  install_app, remove_app, update_all,
} from './api'
import TitleBar from './components/TitleBar'
import AppListPage from './pages/AppListPage'
import SettingsPage from './pages/SettingsPage'

type Page = 'apps' | 'settings'

const NAV: Array<[Page, string, typeof List]> = [
  ['apps', 'Apps', List],
  ['settings', 'Settings', SettingsIcon],
]

export default function App() {
  const [page, set_page] = useState<Page>('apps')
  const [overview, set_overview] = useState<Overview | null>(null)
  const [progress, set_progress] = useState<Record<string, Progress>>({})
  const [checking, set_checking] = useState(false)
  const [error, set_error] = useState('')

  const refresh = useCallback(async () => {
    const ov = await get_overview()
    set_overview(ov)
    set_progress((prev) => {
      const next: Record<string, Progress> = {}
      for (const a of ov.apps) if (a.busy && prev[a.key]) next[a.key] = prev[a.key]
      return next
    })
  }, [])

  useEffect(() => {
    void refresh()
    const subs = [
      listen('installer://overview', () => void refresh()),
      listen<Progress>('installer://progress', (e) =>
        set_progress((prev) => ({ ...prev, [e.payload.key]: e.payload }))),
    ]
    return () => { subs.forEach((s) => void s.then((off) => off())) }
  }, [refresh])

  const guard = async (job: () => Promise<unknown>) => {
    set_error('')
    try { await job() } catch (e) { set_error(String(e)) }
    await refresh()
  }

  const on_check = () => {
    set_checking(true)
    void guard(check_updates).finally(() => set_checking(false))
  }

  return (
    <div className="window">
      <TitleBar />
      <div className="body">
        <nav className="sidebar">
          {NAV.map(([id, label, Icon]) => (
            <button key={id} data-testid={`nav-${id}`} className={page === id ? 'active' : ''} onClick={() => set_page(id)}>
              <Icon size={15} />{label}
            </button>
          ))}
        </nav>
        <main>
          {error && <div className="error" role="alert">{error}</div>}
          {overview && page === 'apps' && (
            <AppListPage
              overview={overview} progress={progress} checking={checking}
              on_check={on_check}
              on_update_all={() => void guard(update_all)}
              on_install={(k) => void guard(() => install_app(k))}
              on_cancel={(k) => void cancel_install(k)}
              on_remove={(k) => void guard(() => remove_app(k))}
            />
          )}
          {overview && page === 'settings' && <SettingsPage apps={overview.apps} />}
        </main>
      </div>
      <footer className="statusbar">
        <span>
          {overview
            ? `${overview.interval_min > 0 ? `Check every ${overview.interval_min >= 60 ? `${overview.interval_min / 60}h` : `${overview.interval_min}min`}` : 'Manual check'} · Auto-update on: ${overview.auto_count}`
            : ''}
        </span>
        <span>{overview ? `Install folder ${overview.install_dir}` : ''}</span>
      </footer>
    </div>
  )
}
