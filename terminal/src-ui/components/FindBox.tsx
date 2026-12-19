import { ArrowDown, ArrowUp, X } from 'lucide-react'

export type FindOptions = { caseSensitive: boolean; wholeWord: boolean; regex: boolean }
export const default_find_options: FindOptions = { caseSensitive: false, wholeWord: false, regex: false }

const storage_key = 'terminal.findOptions'

export function read_find_options(): FindOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(storage_key) ?? '{}') as Partial<FindOptions>
    return {
      caseSensitive: saved.caseSensitive === true,
      wholeWord: saved.wholeWord === true,
      regex: saved.regex === true,
    }
  } catch {
    return default_find_options
  }
}

export function write_find_options(options: FindOptions) {
  localStorage.setItem(storage_key, JSON.stringify(options))
}

// 단어 경계는 한글도 단어로 보도록 \p{L}\p{N}_ 기준으로 잡는다. 잘못된 정규식이면 null
export function build_pattern(query: string, options: FindOptions): RegExp | null {
  if (!query) return null
  const core = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const source = options.wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${core})(?![\\p{L}\\p{N}_])` : core
  try {
    return new RegExp(source, 'gu' + (options.caseSensitive ? '' : 'i'))
  } catch {
    return null
  }
}

type Props = {
  value: string
  options: FindOptions
  count_text: string
  invalid: boolean
  input_ref: React.RefObject<HTMLInputElement>
  on_change: (value: string) => void
  on_options: (options: FindOptions) => void
  on_next: () => void
  on_prev: () => void
  on_escape: () => void
  on_close?: () => void
  on_focus?: () => void
  on_blur?: () => void
}

// 터미널과 문서 찾기가 같이 쓰는 검색칸. 입력칸 안 오른쪽에 대소문자·단어·정규식 토글이 붙는다
export function FindBox(p: Props) {
  const toggle = (name: keyof FindOptions) => p.on_options({ ...p.options, [name]: !p.options[name] })
  const option = (name: keyof FindOptions, title: string, label: React.ReactNode) => (
    <button type="button" className={p.options[name] ? 'on' : ''} title={title} aria-pressed={p.options[name]}
      onMouseDown={e => e.preventDefault()} onClick={() => toggle(name)}>{label}</button>
  )
  return (
    <div className="find-box">
      <div className={'find-field' + (p.invalid ? ' invalid' : '')}>
        <input ref={p.input_ref} value={p.value} placeholder="Search" spellCheck={false}
          onChange={e => p.on_change(e.target.value)} onFocus={p.on_focus} onBlur={p.on_blur}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) p.on_prev(); else p.on_next() }
            else if (e.key === 'ArrowDown') { e.preventDefault(); p.on_next() }
            else if (e.key === 'ArrowUp') { e.preventDefault(); p.on_prev() }
            else if (e.key === 'Escape') { e.preventDefault(); p.on_escape() }
          }} />
        <div className="find-opts">
          {option('caseSensitive', 'Match Case', <span>Aa</span>)}
          {option('wholeWord', 'Match Whole Word', <span className="find-ab">ab</span>)}
          {option('regex', 'Use Regular Expression', <span>.*</span>)}
        </div>
      </div>
      <span className="find-count">{p.count_text}</span>
      <button type="button" title="Previous Match (Shift+Enter)" onMouseDown={e => e.preventDefault()} onClick={p.on_prev}><ArrowUp size={15} /></button>
      <button type="button" title="Next Match (Enter)" onMouseDown={e => e.preventDefault()} onClick={p.on_next}><ArrowDown size={15} /></button>
      {p.on_close && <button type="button" title="Close (Esc)" onClick={p.on_close}><X size={15} /></button>}
    </div>
  )
}
