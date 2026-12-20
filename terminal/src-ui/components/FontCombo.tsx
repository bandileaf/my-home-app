import { useState } from 'react'
import type { FontFamily } from '../bridge'

type Props = {
  value: string
  fonts: FontFamily[]
  on_change: (value: string) => void
  all_fonts_default?: boolean // 처음부터 모든 글꼴을 보일지 (아니면 고정폭만)
  check_in_list?: boolean // "모든 글꼴 표시" 를 입력칸 아래가 아니라 목록 안에 둔다 (좁은 도구 줄용)
  on_busy?: (busy: boolean) => void
}

// 입력한 글자로 시작하는 글꼴만 보인다. 쉼표로 여러 글꼴을 쓸 수 있으므로 마지막 항목만 비교한다
function last_name(value: string): string {
  return (value.split(',').pop() ?? '').trim().replace(/^['"]|['"]$/g, '').toLowerCase()
}

// 설정의 "글꼴 스타일" 입력. 설정 화면과 마크다운 도구 줄이 같이 쓴다
export function FontCombo({ value, fonts, on_change, all_fonts_default = false, check_in_list = false, on_busy }: Props) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false) // 글자를 직접 입력한 뒤에만 거른다 (그냥 열면 전체 목록)
  const [allFonts, setAllFonts] = useState(all_fonts_default)
  const set_open = (v: boolean) => { setOpen(v); on_busy?.(v) }
  const needle = typed ? last_name(value) : ''
  const listed = fonts.filter(f => (allFonts || f.monospaced) && (!needle || f.name.toLowerCase().startsWith(needle)))
  const checkbox = (
    <label className="check" onMouseDown={e => e.preventDefault()}>
      <input type="checkbox" data-field="allFonts" checked={allFonts} onChange={e => setAllFonts(e.target.checked)} />
      모든 글꼴 표시
    </label>
  )
  return (
    <div className="field">
      <div className="combo">
        <input type="text" data-field="fontFamily" value={value}
          onFocus={() => set_open(true)} onBlur={() => { set_open(false); setTyped(false) }} onClick={() => set_open(true)}
          onKeyDown={e => { if (e.key === 'Escape' || e.key === 'Enter') set_open(false) }}
          onChange={e => { setTyped(true); set_open(true); on_change(e.target.value) }} />
        {open && (listed.length > 0 || check_in_list) && (
          <ul className="combo-list">
            {check_in_list && <li className="muted" onMouseDown={e => e.preventDefault()}>{checkbox}</li>}
            {listed.map(f => (
              <li key={f.name} data-font={f.name} style={{ fontFamily: `'${f.name}'` }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => { on_change(f.name); setTyped(false); set_open(false) }}>{f.name}</li>
            ))}
          </ul>
        )}
      </div>
      {!check_in_list && checkbox}
    </div>
  )
}
