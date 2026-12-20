import { useEffect, useRef, useState } from 'react'
import { list_fonts, type FontFamily } from '../bridge'
import { SchemePicker } from '../components/AppearanceEditor'
import type { Appearance } from '../settings'

type Props = {
  value: Appearance
  font_set: boolean // 글꼴을 직접 정했는지 (아니면 기본 글꼴)
  on_change: (change: Partial<Appearance>) => void
  on_busy: (busy: boolean) => void // 목록이 열려 있거나 글꼴을 입력하는 동안 도구 줄이 숨지 않게 알린다
}

const min_pt = 6, max_pt = 30

// 마크다운 도구 줄의 테마 · 글꼴 · 크기. 바꾸면 모든 문서 탭에 바로 적용된다 (설정의 "마크다운" 프로필 값)
export function MdThemeBar({ value, font_set, on_change, on_busy }: Props) {
  const [fonts, setFonts] = useState<FontFamily[] | null>(null)
  const [text, setText] = useState<string | null>(null)
  const loading = useRef(false)
  useEffect(() => () => on_busy(false), [])  // eslint-disable-line react-hooks/exhaustive-deps
  const load = () => {
    if (loading.current) return
    loading.current = true
    void list_fonts().then(setFonts, () => setFonts([]))
  }
  const pt = Math.round(value.fontSize * 75) / 100
  const step = (d: number) => {
    const next = Math.min(Math.max(Math.round((pt + d) * 100) / 100, min_pt), max_pt)
    on_change({ fontSize: Math.round(next / 0.75 * 100) / 100 })
  }
  const commit = () => {
    if (text === null) return
    const v = text.trim()
    on_change({ fontFamily: v || undefined } as Partial<Appearance>)
    setText(null)
  }
  const listId = 'md-fonts'
  return (
    <>
      <SchemePicker value={value.scheme} on_pick={name => on_change({ scheme: name })} on_open={on_busy} />
      <input className="md-font" list={listId} data-field="md-font" title="글꼴" spellCheck={false}
        value={text ?? (font_set ? value.fontFamily : '')} placeholder="기본 글꼴"
        onFocus={() => { load(); on_busy(true) }}
        onBlur={() => { commit(); on_busy(false) }}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { commit(); e.currentTarget.blur() } else if (e.key === 'Escape') { setText(null); e.currentTarget.blur() } }} />
      <datalist id={listId}>{(fonts ?? []).map(f => <option key={f.name} value={f.name} />)}</datalist>
      <span className="md-size" title="글꼴 크기 (pt)">
        <button type="button" data-field="md-size-down" onMouseDown={e => e.preventDefault()} onClick={() => step(-0.5)}>−</button>
        <span data-field="md-size">{pt}</span>
        <button type="button" data-field="md-size-up" onMouseDown={e => e.preventDefault()} onClick={() => step(0.5)}>＋</button>
      </span>
      <span className="md-sep" />
    </>
  )
}
