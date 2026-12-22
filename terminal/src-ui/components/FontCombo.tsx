import { useEffect, useRef, useState } from 'react'
import type { FontFamily } from '../bridge'
import { quote_font, split_fonts, unquote_font } from '../font_list'

type Props = {
  value: string
  fonts: FontFamily[]
  on_change: (value: string) => void
  all_fonts_default?: boolean
}

function last_name(value: string): string {
  return unquote_font(value.split(',').pop() ?? '').toLowerCase()
}

function apply_pick(value: string, name: string, typed: boolean): string {
  const parts = split_fonts(value)
  const rest = (typed ? parts.slice(0, -1) : parts).filter(p => p.toLowerCase() !== name.toLowerCase())
  return [name, ...rest].map(quote_font).join(', ')
}

export function FontCombo({ value, fonts, on_change, all_fonts_default = false }: Props) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [allFonts, setAllFonts] = useState(all_fonts_default)
  const [hangulOnly, setHangulOnly] = useState(false)
  const [active, setActive] = useState(-1)
  const listRef = useRef<HTMLUListElement>(null)
  const needle = typed ? last_name(value) : ''
  const listed = fonts.filter(f => (allFonts || f.monospaced) && (!hangulOnly || !!f.korean) && (!needle || f.name.toLowerCase().startsWith(needle) || (f.korean ?? '').startsWith(needle)))
  useEffect(() => { listRef.current?.querySelector('li.active')?.scrollIntoView({ block: 'nearest' }) }, [active])
  const pick = (name: string) => { on_change(apply_pick(value, name, typed)); setTyped(false); setActive(-1); setOpen(false) }
  const move = (d: number) => {
    if (!open) { setOpen(true); return }
    if (listed.length) setActive(i => (i < 0 ? (d > 0 ? 0 : listed.length - 1) : (i + d + listed.length) % listed.length))
  }
  const toggle_check = (field: string, label: string, value: boolean, set: (v: boolean) => void) => (
    <div className="check" role="checkbox" aria-checked={value} onMouseDown={e => e.preventDefault()}
      onClick={() => { set(!value); setActive(-1) }}>
      <input type="checkbox" data-field={field} checked={value} readOnly tabIndex={-1} />
      {label}
    </div>
  )
  const checkbox = (
    <div className="font-checks">
      {toggle_check('allFonts', '모든 글꼴 표시', allFonts, setAllFonts)}
      {toggle_check('hangulOnly', '한글 글꼴 지원', hangulOnly, setHangulOnly)}
    </div>
  )
  return (
    <div className="field">
      <div className="combo">
        <input type="text" data-field="fontFamily" value={value}
          onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setTyped(false) }} onClick={() => setOpen(true)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
            else if (e.key === 'Enter') {
              e.preventDefault()
              if (open && listed[active]) pick(listed[active].name); else setOpen(false)
            } else if (e.key === 'Escape') setOpen(false)
          }}
          onChange={e => { setTyped(true); setActive(-1); setOpen(true); on_change(e.target.value) }} />
        {open && listed.length > 0 && (
          <ul className="combo-list font-list" ref={listRef}>
            {listed.map((f, i) => (
              <li key={f.name} data-font={f.name} className={'font-item' + (i === active ? ' active selected' : '')}
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(f.name)}>
                <span className="font-name" style={{ fontFamily: `'${f.name}'` }}>{f.name}</span>
                <span className="font-sample" style={{ fontFamily: `'${f.name}'` }}>{f.korean ?? '바른글씨'}</span>
                <span className="font-sample" style={{ fontFamily: `'${f.name}'` }}>0123</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {checkbox}
    </div>
  )
}
