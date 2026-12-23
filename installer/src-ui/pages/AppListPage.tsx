import { DownloadCloud, RefreshCw } from 'lucide-react'
import { AppStatus, Overview, Progress } from '../api'
import AppRow from '../components/AppRow'

interface Props {
  overview: Overview
  progress: Record<string, Progress>
  checking: boolean
  on_check: () => void
  on_update_all: () => void
  on_install: (key: string) => void
  on_cancel: (key: string) => void
  on_remove: (key: string) => void
}

function count_state(apps: AppStatus[], state: string): number {
  return apps.filter((a) => a.state === state).length
}

export default function AppListPage(p: Props) {
  const { overview: ov } = p
  const updates = count_state(ov.apps, 'update')
  const any_busy = ov.apps.some((a) => a.busy)

  return (
    <div className="page">
      <div className="toolbar">
        <div>
          <h1>Apps</h1>
          <div className="sub-line">
            <span className="mono">{ov.repo}</span>
            <span>·</span>
            <span>{ov.last_checked ? `Checked at ${ov.last_checked}` : 'Not checked yet'}</span>
          </div>
        </div>
        <div className="toolbar-actions">
          <button className="btn lg" data-testid="check-btn" title="Check for updates" aria-label="Check for updates" disabled={p.checking || any_busy} onClick={p.on_check}>
            <RefreshCw size={16} className={p.checking ? 'spin' : ''} />
            {p.checking ? 'Checking' : 'Check'}
          </button>
          <button className="btn lg primary" data-testid="update-all-btn" title="Update all" aria-label="Update all" disabled={updates === 0 || any_busy} onClick={p.on_update_all}>
            <DownloadCloud size={16} />
            Update all ({updates})
          </button>
        </div>
      </div>

      <div className="table">
        <div className="row head">
          <div>App</div><div>Installed tag</div><div>Latest tag</div><div>Status</div><div className="right">Actions</div>
        </div>
        {ov.apps.map((a) => (
          <AppRow
            key={a.key}
            app={a}
            progress={p.progress[a.key]}
            on_install={p.on_install}
            on_cancel={p.on_cancel}
            on_remove={p.on_remove}
          />
        ))}
      </div>
    </div>
  )
}
