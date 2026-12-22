import { useEffect, useState, type ReactNode } from 'react'
import { clean_extensions, json_tab_widths } from '../settings'

export type Item = { title: string; description: string; control: ReactNode; below?: ReactNode } // below: 카드 아래에 전체 폭으로 놓는 줄

// 설정 항목 카드 목록
export const cards = (items: Item[]) => items.map(i => (
  <div className={'card' + (i.below ? ' has-below' : '')} key={i.title}>
    <div className="card-text"><b>{i.title}</b><small>{i.description}</small></div>
    {i.control}
    {i.below && <div style={{ flexBasis: '100%' }}>{i.below}</div>}
  </div>
))

export function Toggle({ value, on_change, field }: { value: boolean; on_change: (v: boolean) => void; field?: string }) {
  return (
    <label className="toggle">
      <span>{value ? '켬' : '끔'}</span>
      <input type="checkbox" data-field={field} checked={value} onChange={e => on_change(e.target.checked)} />
      <i />
    </label>
  )
}

// 확장자 목록 입력칸: 쉼표로 이어 쓴다. 입력을 마치면(포커스를 잃거나 Enter) 다듬어서 알린다
export function ExtensionsInput({ value, field, on_commit }: { value: string[]; field: string; on_commit: (list: string[]) => void }) {
  const [text, setText] = useState(value.join(', '))
  useEffect(() => { setText(value.join(', ')) }, [value.join(',')])
  const commit = () => { const list = clean_extensions(text) ?? []; setText(list.join(', ')); on_commit(list) }
  return <input type="text" data-field={field} value={text} spellCheck={false} placeholder="예: md, markdown"
    onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

// 공백 수 선택칸 (2, 4, 8)
export function WidthSelect({ value, field, on_pick }: { value: number; field: string; on_pick: (n: number) => void }) {
  return (
    <select data-field={field} value={value} onChange={e => on_pick(Number(e.target.value))}>
      {json_tab_widths.map(n => <option key={n} value={n}>{n}칸</option>)}
    </select>
  )
}

function format_env(env: Record<string, string> | undefined): string {
  return Object.entries(env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')
}

function parse_env(text: string): Record<string, string> | undefined {
  const pairs = text.split('\n')
    .filter(line => line.indexOf('=') > 0)
    .map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)] as const)
    .filter(([key]) => key)
  return pairs.length ? Object.fromEntries(pairs) : undefined
}

export function EnvEditor({ value, on_change }: { value: Record<string, string> | undefined; on_change: (v: Record<string, string> | undefined) => void }) {
  const [text, setText] = useState(() => format_env(value))
  return <textarea rows={4} value={text} placeholder={'이름=값 (한 줄에 하나)'}
    onChange={e => { setText(e.target.value); on_change(parse_env(e.target.value)) }} />
}

