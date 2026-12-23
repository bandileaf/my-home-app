import { Download, RefreshCw } from 'lucide-react'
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
  const latest = count_state(ov.apps, 'latest')
  const missing = count_state(ov.apps, 'missing')
  const any_busy = ov.apps.some((a) => a.busy)

  return (
    <div className="page">
      <div className="toolbar">
        <div>
          <h1>설치된 앱</h1>
          <div className="sub-line">
            <span className="mono">{ov.repo}</span>
            <span>·</span>
            <span>{ov.last_checked ? `${ov.last_checked}에 확인함` : '아직 확인하지 않음'}</span>
          </div>
        </div>
        <div className="toolbar-actions">
          <button className="btn lg" disabled={p.checking || any_busy} onClick={p.on_check}>
            <RefreshCw size={16} className={p.checking ? 'spin' : ''} />
            {p.checking ? '확인 중' : '전체 확인'}
          </button>
          <button className="btn lg primary" disabled={updates === 0 || any_busy} onClick={p.on_update_all}>
            <Download size={16} />
            전체 업데이트 ({updates})
          </button>
        </div>
      </div>

      <div className="chips">
        <div className="chip warn"><i className="dot" />업데이트 {updates}</div>
        <div className="chip ok"><i className="dot" />최신 {latest}</div>
        <div className="chip none"><i className="dot ring" />미설치 {missing}</div>
      </div>

      <div className="table">
        <div className="row head">
          <div>앱</div><div>설치된 태그</div><div>최신 태그</div><div>상태</div><div className="right">작업</div>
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
