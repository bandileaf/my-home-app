import { useMemo, useState } from 'react'
import { ArrowLeft, TrainFront, ExternalLink } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTestAction } from '../../test_action'

interface TrainSearchPageProps {
  on_back: () => void
}

type PassengerPreset = 'adult1' | 'family'

const PASSENGER_LABELS: Record<PassengerPreset, string> = {
  adult1: '성인 1명',
  family: '성인 3명 + 어린이 1명',
}

const DAYS_KO = ['일', '월', '화', '수', '목', '금', '토']
const MONTHS_KO = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월']

const SRT_URL = 'https://etk.srail.kr/hpg/hra/01/selectScheduleList.do'
const KORAIL_URL = 'https://www.korail.com'

function pad2(n: number): string { return String(n).padStart(2, '0') }
function to_ymd(y: number, m: number, d: number): string { return `${y}-${pad2(m + 1)}-${pad2(d)}` }
function today_str(): string { const d = new Date(); return to_ymd(d.getFullYear(), d.getMonth(), d.getDate()) }
function fmt_label(ymd: string): string {
  const d = new Date(ymd + 'T00:00:00')
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS_KO[d.getDay()]})`
}

export function TrainSearchPage({ on_back }: TrainSearchPageProps) {
  const today = today_str()
  const [year, set_year] = useState(() => new Date().getFullYear())
  const [month, set_month] = useState(() => new Date().getMonth())

  const [suwon, set_suwon] = useState(true)
  const [dongtan, set_dongtan] = useState(true)
  const [passenger, set_passenger] = useState<PassengerPreset>('adult1')

  const [dep_date, set_dep_date] = useState(today)
  const [ret_date, set_ret_date] = useState(today)
  const [picking_return, set_picking_return] = useState(false)

  const [searched, set_searched] = useState(false)

  const first_dow = new Date(year, month, 1).getDay()
  const days_in_month = new Date(year, month + 1, 0).getDate()
  const cells: (string | null)[] = [
    ...Array(first_dow).fill(null),
    ...Array.from({ length: days_in_month }, (_, i) => to_ymd(year, month, i + 1)),
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  function prev_month(): void { if (month === 0) { set_year(y => y - 1); set_month(11) } else set_month(m => m - 1) }
  function next_month(): void { if (month === 11) { set_year(y => y + 1); set_month(0) } else set_month(m => m + 1) }

  function on_day_click(d: string): void {
    set_searched(false)
    if (!picking_return) {
      set_dep_date(d); set_ret_date(d); set_picking_return(true)
    } else {
      if (d >= dep_date) set_ret_date(d)
      else { set_dep_date(d); set_ret_date(d) }
      set_picking_return(false)
    }
  }

  function open(url: string): void {
    openUrl(url).catch(() => {})
  }

  const no_station = !suwon && !dongtan
  const passenger_label = PASSENGER_LABELS[passenger]

  useTestAction('TRAIN_SEARCH', () => { if (!no_station) set_searched(true) })
  useTestAction('TRAIN_BACK', on_back)

  const result_cols = useMemo(() => [
    { key: 'dep' as const, label: `가는 날 · ${fmt_label(dep_date)}` },
    { key: 'ret' as const, label: `오는 날 · ${fmt_label(ret_date)}` },
  ], [dep_date, ret_date])

  return (
    <div className="page">
      <div className="page-head">
        <button className="liar-back-btn" onClick={on_back}><ArrowLeft size={18} /> 게임 목록</button>
        <h2><TrainFront size={22} style={{ verticalAlign: 'middle', marginRight: 8 }} />기차표 검색</h2>
      </div>

      <div className="train-form">
        <div className="train-form-row">
          <span className="train-form-label">출발역</span>
          <label className="cal-toggle-inline">
            <input type="checkbox" checked={suwon} onChange={e => { set_suwon(e.target.checked); set_searched(false) }} />
            <span>수원역 (KTX)</span>
          </label>
          <label className="cal-toggle-inline">
            <input type="checkbox" checked={dongtan} onChange={e => { set_dongtan(e.target.checked); set_searched(false) }} />
            <span>동탄역 (SRT)</span>
          </label>
          <span className="train-arrow">→ 목포</span>
        </div>

        <div className="train-form-row">
          <span className="train-form-label">인원</span>
          <select className="cal-field train-select" value={passenger} onChange={e => { set_passenger(e.target.value as PassengerPreset); set_searched(false) }}>
            <option value="adult1">{PASSENGER_LABELS.adult1}</option>
            <option value="family">{PASSENGER_LABELS.family}</option>
          </select>
        </div>

        <div className="train-cal">
          <div className="cal-header">
            <button className="cal-nav-btn" onClick={prev_month}>‹</button>
            <span className="cal-month-label">{year}년 {MONTHS_KO[month]}</span>
            <button className="cal-nav-btn" onClick={next_month}>›</button>
          </div>
          <div className="cal-dow-row">
            {DAYS_KO.map(d => <span key={d} className="cal-dow">{d}</span>)}
          </div>
          <div className="train-cal-grid">
            {cells.map((d, i) => {
              const is_dep = d === dep_date
              const is_ret = d === ret_date
              const in_range = d !== null && d > dep_date && d < ret_date
              return (
                <div
                  key={i}
                  className={['train-cal-cell', !d ? 'cal-cell-empty' : '', d === today ? 'cal-cell-today' : '', (is_dep || is_ret) ? 'train-cal-cell-sel' : '', in_range ? 'train-cal-cell-range' : ''].filter(Boolean).join(' ')}
                  onClick={() => d && on_day_click(d)}
                >
                  {d && parseInt(d.split('-')[2] ?? '0')}
                </div>
              )
            })}
          </div>
          <div className="train-cal-hint">
            {picking_return ? '도착(귀가) 날짜를 선택하세요' : '출발 날짜를 선택하세요'} · 가는 날 {fmt_label(dep_date)} / 오는 날 {fmt_label(ret_date)}
          </div>
        </div>

        <button className="liar-primary-btn train-search-btn" disabled={no_station} onClick={() => set_searched(true)}>
          Search
        </button>
        {no_station && <div className="chat-error-banner">출발역을 하나 이상 선택하세요.</div>}
      </div>

      {searched && !no_station && (
        <div className="train-results">
          <div className="train-hint">실시간 좌석 조회는 두 사이트 모두 자동 요청을 차단하고 있어, 조건에 맞는 공식 사이트 검색 화면으로 연결만 해드려요. 인원: {passenger_label}</div>
          <div className="train-results-cols">
            {result_cols.map(col => (
              <div key={col.key} className="train-col">
                <div className="train-col-title">{col.label}</div>
                {dongtan && (
                  <div className="train-site-card">
                    <div className="train-site-route">SRT · {col.key === 'dep' ? '동탄 → 목포' : '목포 → 동탄'}</div>
                    <button className="liar-ghost-btn train-open-btn" onClick={() => open(SRT_URL)}>
                      SRT 사이트에서 조회 <ExternalLink size={14} />
                    </button>
                  </div>
                )}
                {suwon && (
                  <div className="train-site-card">
                    <div className="train-site-route">KTX · {col.key === 'dep' ? '수원 → 목포' : '목포 → 수원'}</div>
                    <button className="liar-ghost-btn train-open-btn" onClick={() => open(KORAIL_URL)}>
                      코레일 사이트에서 조회 <ExternalLink size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
