import { useEffect, useRef, useState } from 'react'
import { FolderSearch, type LucideIcon } from 'lucide-react'
import { list_dir, type DirEntry } from '../bridge'

// 명령 팔레트: 입력칸에 '>' 를 치면 명령 목록이 펼쳐지고, 고르면 그 글자가 압축되어 아이콘이 된다.
// 새 명령은 palette_commands 에 한 줄을 더하고 아래 CommandPalette 의 mode 별 처리에 추가한다
export type PaletteCommand = { id: string; name: string; icon: LucideIcon }
export const palette_commands: PaletteCommand[] = [
  { id: 'file', name: 'File completion', icon: FolderSearch },
]

type Candidates = { dir: string; sep: string; items: DirEntry[]; at: number }

type Props = {
  drop: 'down' | 'up'
  on_pick: (text: string) => void
  on_close: () => void
}

function common_prefix(names: string[]): string {
  let head = names[0]
  for (const name of names) {
    let n = 0
    while (n < head.length && n < name.length && head[n].toLowerCase() === name[n].toLowerCase()) n++
    head = head.slice(0, n)
  }
  return head
}

const full_name = (c: Candidates, item: DirEntry) => c.dir + item.name + (item.isDir ? c.sep : '')
const quote_path = (text: string) => /\s/.test(text) && !/^".*"$/.test(text) ? `"${text}"` : text

export function CommandPalette({ drop, on_pick, on_close }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [mode, setMode] = useState<PaletteCommand | null>(null)
  const [morph, setMorph] = useState('')
  const [selected, setSelected] = useState(0)
  const [cands, setCands] = useState<Candidates | null>(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  const rest = value.startsWith('>') ? value.slice(1).trim().toLowerCase() : null
  const menu = mode || rest === null ? [] : palette_commands.filter(c => c.name.toLowerCase().includes(rest))

  const choose = (command: PaletteCommand) => {
    setMorph(`> ${command.name}`)
    setMode(command)
    setValue('')
    setCands(null)
    inputRef.current?.focus()
  }

  const complete = async () => {
    if (cands && cands.items.length > 1 && value === (cands.at >= 0 ? full_name(cands, cands.items[cands.at]) : value)) {
      const at = (cands.at + 1) % cands.items.length
      setCands({ ...cands, at })
      setValue(full_name(cands, cands.items[at]))
      return
    }
    const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'))
    if (cut < 0) {
      if (/^[A-Za-z]:$/.test(value)) setValue(value + '\\')
      return
    }
    const dir = value.slice(0, cut + 1)
    const sep = value[cut]
    const prefix = value.slice(cut + 1)
    const all = await list_dir(dir).catch(() => [] as DirEntry[])
    const items = all.filter(e => e.name.toLowerCase().startsWith(prefix.toLowerCase()))
    const next: Candidates = { dir, sep, items, at: -1 }
    if (items.length === 0) { setCands(null); return }
    if (items.length === 1) { setValue(full_name(next, items[0])); setCands(null); return }
    const common = common_prefix(items.map(e => e.name))
    if (common.length > prefix.length) { setValue(dir + common); setCands(next); return }
    setCands({ ...next, at: 0 })
    setValue(full_name(next, items[0]))
  }

  const on_key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); on_close(); return }
    if (!mode) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (menu.length) setSelected(s => (s + (e.key === 'ArrowDown' ? 1 : -1) + menu.length) % menu.length)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const item = menu[Math.min(selected, menu.length - 1)]
        if (item) choose(item)
      }
      return
    }
    if (e.key === 'Tab') { e.preventDefault(); void complete() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (value.trim()) on_pick(quote_path(value.trim()))
    } else if (e.key === 'Backspace' && value === '') {
      e.preventDefault()
      setMode(null); setMorph(''); setCands(null); setValue('>')
    }
  }

  const Icon = mode?.icon
  const listing = mode && cands && cands.items.length > 1
  return (
    <div className={'palette' + (mode ? ' has-mode' : '')}
      onContextMenu={e => e.stopPropagation()}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) on_close() }}>
      <div className="palette-field">
        {Icon && <span className="palette-icon" key={mode.id}><Icon size={16} /></span>}
        {morph && <span className="palette-morph" key={morph} onAnimationEnd={() => setMorph('')}>{morph}</span>}
        <input ref={inputRef} value={value} spellCheck={false} placeholder={mode ? 'C:\\path  (Tab to complete)' : 'Type > for commands'}
          onChange={e => { setValue(e.target.value); setSelected(0); setCands(null) }} onKeyDown={on_key} />
      </div>
      {(menu.length > 0 || listing) && (
        <div className={'palette-list ' + drop} onMouseDown={e => e.preventDefault()}>
          {menu.map((c, i) => (
            <div key={c.id} className={'palette-item' + (i === Math.min(selected, menu.length - 1) ? ' on' : '')}
              onMouseEnter={() => setSelected(i)} onClick={() => choose(c)}>
              <c.icon size={15} /><span>{c.name}</span>
            </div>
          ))}
          {listing && cands.items.map((item, i) => (
            <div key={item.name} className={'palette-item' + (i === cands.at ? ' on' : '')}
              onClick={() => { setValue(full_name(cands, item)); setCands(null); inputRef.current?.focus() }}>
              <span>{item.name + (item.isDir ? cands.sep : '')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
