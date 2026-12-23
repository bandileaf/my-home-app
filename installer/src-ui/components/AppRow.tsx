import { Download, Trash2, X } from 'lucide-react'
import { AppStatus, Progress } from '../api'

interface Props {
  app: AppStatus
  progress?: Progress
  on_install: (key: string) => void
  on_cancel: (key: string) => void
  on_remove: (key: string) => void
}

function StatusCell({ app, progress }: { app: AppStatus; progress?: Progress }) {
  if (app.busy) {
    return (
      <div className="status busy">
        <span>{progress ? (progress.status === 'Downloading' ? `${progress.status} ${progress.pct}%` : progress.status) : 'Preparing'}</span>
        {progress?.detail ? <span className="detail">{progress.detail}</span> : null}
      </div>
    )
  }
  switch (app.state) {
    case 'latest':
      return <div className="status ok"><i className="dot" />Up to date</div>
    case 'update':
      return <div className="status warn"><i className="dot" />Update available</div>
    case 'missing':
      return <div className="status none"><i className="dot ring" />Not installed</div>
    default:
      return <div className="status none"><i className="dot ring" />Unknown</div>
  }
}

export default function AppRow({ app, progress, on_install, on_cancel, on_remove }: Props) {
  const is_self = app.key === 'installer'
  const installed = app.installed ?? '—'
  return (
    <div className={`row${app.busy ? ' busy' : ''}`} data-app={app.key}>
      <div className="app-cell">
        <div className="badge" style={{ background: app.color }}>{app.name[0]}</div>
        <div className="app-name">
          <span className="name">{app.name}</span>
          <span className="exe">{app.exe}</span>
        </div>
      </div>
      <div className={`mono${app.installed && app.installed_known ? '' : ' muted'}`}>{installed}</div>
      <div className={`mono${app.state === 'update' ? ' warn-text' : ' sub'}`}>{app.latest ?? '—'}</div>
      <StatusCell app={app} progress={progress} />
      <div className="actions">
        {app.busy ? (
          <button className="btn icon" data-action="cancel" data-app={app.key} title="Cancel" aria-label="Cancel" onClick={() => on_cancel(app.key)}><X size={15} /></button>
        ) : (
          <>
            {app.state === 'update' && (
              <button className="btn icon primary" data-action="update" data-app={app.key} title="Update" aria-label="Update" onClick={() => on_install(app.key)}><Download size={15} /></button>
            )}
            {app.state === 'missing' && app.latest && (
              <button className="btn icon outline" data-action="install" data-app={app.key} title="Install" aria-label="Install" onClick={() => on_install(app.key)}><Download size={15} /></button>
            )}
            {is_self && app.state !== 'update' && <span className="self-note">This app</span>}
            {!is_self && app.installed && (
              <button className="btn icon danger" data-action="remove" data-app={app.key} title="Remove" aria-label="Remove" onClick={() => on_remove(app.key)}><Trash2 size={15} /></button>
            )}
          </>
        )}
      </div>
      {app.busy && progress && (
        <div className="bar"><div style={{ width: `${progress.pct}%` }} /></div>
      )}
    </div>
  )
}
