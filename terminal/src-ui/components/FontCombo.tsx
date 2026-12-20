import { useEffect, useRef, useState } from 'react'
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

const unquote = (name: string) => name.trim().replace(/^['"]|['"]$/g, '')
// CSS 에서 여러 단어 이름(Malgun Gothic)도 따옴표 없이 쓸 수 있다. 숫자로 시작하는 단어나 특수문자가 있을 때만 따옴표가 필요하다
const is_ident = (word: string) => /^-?[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF-]*$/.test(word)
const quote = (name: string) => (name.split(/\s+/).every(is_ident) ? name : `'${name}'`)

// 고른 글꼴을 목록에 반영한다. 직접 입력 중이던 마지막 항목은 고른 글꼴로 바꾸고,
// 그냥 고르면 맨 앞에 두고 나머지는 대체용으로 유지한다 (이미 있던 같은 이름은 앞으로 옮긴다)
function apply_pick(value: string, name: string, typed: boolean): string {
  const parts = value.split(',').map(p => p.trim()).filter(Boolean)
  const rest = (typed ? parts.slice(0, -1) : parts).filter(p => unquote(p).toLowerCase() !== name.toLowerCase())
  return [quote(name), ...rest].join(', ')
}

// 설정의 "글꼴 스타일" 입력. 설정 화면과 마크다운 도구 줄이 같이 쓴다
export function FontCombo({ value, fonts, on_change, all_fonts_default = false, check_in_list = false, on_busy }: Props) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false) // 글자를 직접 입력한 뒤에만 거른다 (그냥 열면 전체 목록)
  const [allFonts, setAllFonts] = useState(all_fonts_default)
  const [active, setActive] = useState(-1) // 방향키로 강조한 항목
  const listRef = useRef<HTMLUListElement>(null)
  const set_open = (v: boolean) => { setOpen(v); on_busy?.(v) }
  const needle = typed ? last_name(value) : ''
  const listed = fonts.filter(f => (allFonts || f.monospaced) && (!needle || f.name.toLowerCase().startsWith(needle)))
  useEffect(() => { listRef.current?.querySelector('li.active')?.scrollIntoView({ block: 'nearest' }) }, [active])
  const pick = (name: string) => { on_change(apply_pick(value, name, typed)); setTyped(false); setActive(-1); set_open(false) }
  const move = (d: number) => {
    if (!open) { set_open(true); return }
    if (listed.length) setActive(i => (i < 0 ? (d > 0 ? 0 : listed.length - 1) : (i + d + listed.length) % listed.length))
  }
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
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
            else if (e.key === 'Enter') {
              e.preventDefault()
              if (open && listed[active]) pick(listed[active].name); else set_open(false)
            } else if (e.key === 'Escape') set_open(false)
          }}
          onChange={e => { setTyped(true); setActive(-1); set_open(true); on_change(e.target.value) }} />
        {open && (listed.length > 0 || check_in_list) && (
          <ul className="combo-list" ref={listRef}>
            {check_in_list && <li className="muted" onMouseDown={e => e.preventDefault()}>{checkbox}</li>}
            {listed.map((f, i) => (
              <li key={f.name} data-font={f.name} className={i === active ? 'active selected' : ''} style={{ fontFamily: `'${f.name}'` }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(f.name)}>{f.name}</li>
            ))}
          </ul>
        )}
      </div>
      {!check_in_list && checkbox}
    </div>
  )
}
