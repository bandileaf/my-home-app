import { useEffect, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { AppStatus, Settings, get_settings, save_app_settings } from '../api'
import Toggle from '../components/Toggle'

const INTERVALS: Array<[number, string]> = [
  [60, '1시간마다'],
  [240, '4시간마다'],
  [1440, '하루 한 번'],
  [0, '직접 확인할 때만'],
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
      <div className="toolbar"><h1>설정</h1></div>
      <div className="settings-grid">
        <div className="col">
          <section className="card">
            <h2>릴리즈 저장소</h2>
            <div className="field">
              <label htmlFor="repo">GitHub 저장소</label>
              <input
                id="repo" className="mono-input" value={repo_text}
                onChange={(e) => set_repo_text(e.target.value)}
                onBlur={() => { if (repo_text.trim() && repo_text !== s.repo) apply({ ...s, repo: repo_text.trim() }) }}
              />
            </div>
            <div className="field">
              <label htmlFor="interval">확인 주기</label>
              <select
                id="interval" value={s.check_interval_min}
                onChange={(e) => apply({ ...s, check_interval_min: Number(e.target.value) })}
              >
                {INTERVALS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <div className="switch-row">
              <div><div>시험판 포함</div><div className="hint">prerelease 로 표시된 릴리즈도 받습니다</div></div>
              <Toggle on={s.include_prerelease} label="시험판 포함" onChange={(v) => apply({ ...s, include_prerelease: v })} />
            </div>
          </section>

          <section className="card">
            <h2>설치 위치와 실행</h2>
            <div className="field">
              <label htmlFor="dir">설치 폴더</label>
              <div className="inline">
                <input
                  id="dir" className="mono-input" value={dir_text} placeholder="비워 두면 installer 가 있는 폴더"
                  onChange={(e) => set_dir_text(e.target.value)}
                  onBlur={() => { if (dir_text !== s.install_dir) apply({ ...s, install_dir: dir_text.trim() }) }}
                />
                <button className="btn lg" onClick={pick_dir}>찾아보기</button>
              </div>
            </div>
            <div className="switch-row">
              <div><div>Windows 시작 시 실행</div><div className="hint">트레이에 상주하며 주기마다 확인합니다</div></div>
              <Toggle on={s.autostart} label="Windows 시작 시 실행" onChange={(v) => apply({ ...s, autostart: v })} />
            </div>
          </section>
        </div>

        <section className="card">
          <h2>앱별 자동 업데이트</h2>
          {apps.map((a) => (
            <div className="switch-row bordered" key={a.key}>
              <div className="inline-gap"><i className="swatch" style={{ background: a.color }} />{a.name}</div>
              <Toggle
                on={s.auto_update[a.key] === true}
                label={`${a.name} 자동 업데이트`}
                onChange={(v) => apply({ ...s, auto_update: { ...s.auto_update, [a.key]: v } })}
              />
            </div>
          ))}
          <div className="hint note">켜 두면 새 버전이 나왔을 때 앱을 종료하고 교체한 뒤, 실행 중이었던 앱은 다시 실행합니다.</div>
        </section>
      </div>
    </div>
  )
}
