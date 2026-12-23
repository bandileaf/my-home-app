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
        <span>{progress ? `${progress.status} ${progress.pct}%` : '준비 중'}</span>
        {progress?.detail ? <span className="detail">{progress.detail}</span> : null}
      </div>
    )
  }
  switch (app.state) {
    case 'latest':
      return <div className="status ok"><i className="dot" />최신</div>
    case 'update':
      return <div className="status warn"><i className="dot" />업데이트 가능</div>
    case 'missing':
      return <div className="status none"><i className="dot ring" />미설치</div>
    default:
      return <div className="status none"><i className="dot ring" />확인 필요</div>
  }
}

export default function AppRow({ app, progress, on_install, on_cancel, on_remove }: Props) {
  const is_self = app.key === 'installer'
  const installed = app.installed ?? '—'
  return (
    <div className={`row${app.busy ? ' busy' : ''}`}>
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
          <button className="btn" onClick={() => on_cancel(app.key)}>취소</button>
        ) : (
          <>
            {app.state === 'update' && (
              <button className="btn primary" onClick={() => on_install(app.key)}>업데이트</button>
            )}
            {app.state === 'missing' && app.latest && (
              <button className="btn outline" onClick={() => on_install(app.key)}>설치</button>
            )}
            {is_self && app.state !== 'update' && <span className="self-note">자기 자신</span>}
            {!is_self && app.installed && (
              <button className="btn danger" onClick={() => on_remove(app.key)}>제거</button>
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
