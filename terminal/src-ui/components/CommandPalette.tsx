import { useEffect, useRef, useState } from 'react'
import { FolderSearch, type LucideIcon } from 'lucide-react'
import { list_dir, type DirEntry } from '../bridge'

// 명령 팔레트: 입력칸에 '>' 를 치면 명령 목록이 펼쳐지고, 고르면 그 글자가 압축되어 아이콘이 된다.
// 새 명령은 palette_commands 에 한 줄을 더하고 아래 CommandPalette 의 mode 별 처리에 추가한다
export type PaletteCommand = { id: string; name: string; icon: LucideIcon }
export const palette_commands: PaletteCommand[] = [
  { id: 'file', name: 'File completion', icon: FolderSearch },
]

type Listing = { dir: string; sep: string; items: DirEntry[] }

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

const full_name = (l: Listing, item: DirEntry) => l.dir + item.name + (item.isDir ? l.sep : '')
const quote_path = (text: string) => /\s/.test(text) && !/^".*"$/.test(text) ? `"${text}"` : text

/** 입력한 경로를 '폴더 부분'과 '이어 쓰는 이름 부분'으로 나눈다. 폴더 구분자가 없으면 null */
function split_path(value: string): { dir: string; sep: string; prefix: string } | null {
  const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'))
  if (cut < 0) return null
  return { dir: value.slice(0, cut + 1), sep: value[cut], prefix: value.slice(cut + 1) }
}

export function CommandPalette({ drop, on_pick, on_close }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [mode, setMode] = useState<PaletteCommand | null>(null)
  const [morph, setMorph] = useState('')
  const [selected, setSelected] = useState(0)
  const [listing, setListing] = useState<Listing | null>(null)
  const [at, setAt] = useState(-1) // 경로 목록에서 고른 줄 (-1: 아직 고르지 않음)
  const folder = useRef<{ dir: string; items: DirEntry[] } | null>(null)
  const ticket = useRef(0)

  useEffect(() => { inputRef.current?.focus() }, [])

  const rest = value.startsWith('>') ? value.slice(1).trim().toLowerCase() : null
  const menu = mode || rest === null ? [] : palette_commands.filter(c => c.name.toLowerCase().includes(rest))

  // 경로 모드: 입력할 때마다 그 폴더의 항목을 보여 주고, 이어 쓰는 글자로 범위를 줄인다. 처음에는 아무것도 고르지 않는다
  useEffect(() => {
    if (mode?.id !== 'file') return
    const parts = split_path(value)
    if (!parts) { setListing(null); return }
    const mine = ++ticket.current
    const show = (items: DirEntry[]) => {
      const found = items.filter(e => e.name.toLowerCase().startsWith(parts.prefix.toLowerCase()))
      setListing(found.length ? { dir: parts.dir, sep: parts.sep, items: found } : null)
      setAt(-1)
    }
    if (folder.current?.dir === parts.dir) { show(folder.current.items); return }
    void list_dir(parts.dir).catch(() => [] as DirEntry[]).then(items => {
      if (mine !== ticket.current) return
      folder.current = { dir: parts.dir, items }
      show(items)
    })
  }, [value, mode])

  const choose = (command: PaletteCommand) => {
    setMorph(`> ${command.name}`)
    setMode(command)
    setValue('')
    setListing(null)
    inputRef.current?.focus()
  }

  // 목록에서 고른 항목으로 이어 쓴다 (폴더면 그 안으로 들어간다)
  const take = (l: Listing, item: DirEntry) => { setValue(full_name(l, item)); inputRef.current?.focus() }

  const complete = () => {
    if (value && !split_path(value)) { if (/^[A-Za-z]:$/.test(value)) setValue(value + '\\'); return }
    if (!listing) return
    if (at >= 0) { take(listing, listing.items[at]); return }
    if (listing.items.length === 1) { take(listing, listing.items[0]); return }
    const prefix = split_path(value)!.prefix
    const common = common_prefix(listing.items.map(e => e.name))
    if (common.length > prefix.length) setValue(listing.dir + common)
    else setAt(0)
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!listing) return
      const n = listing.items.length
      setAt(a => e.key === 'ArrowDown' ? (a + 1) % n : a < 0 ? n - 1 : (a - 1 + n) % n)
    } else if (e.key === 'Tab') { e.preventDefault(); complete() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (listing && at >= 0) take(listing, listing.items[at])
      else if (value.trim()) on_pick(quote_path(value.trim()))
    } else if (e.key === 'Backspace' && value === '') {
      e.preventDefault()
      setMode(null); setMorph(''); setListing(null); setValue('>')
    }
  }

  const Icon = mode?.icon
  return (
    <div className={'palette' + (mode ? ' has-mode' : '')}
      onContextMenu={e => e.stopPropagation()}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) on_close() }}>
      <div className="palette-field">
        {Icon && <span className="palette-icon" key={mode.id}><Icon size={16} /></span>}
        {morph && <span className="palette-morph" key={morph} onAnimationEnd={() => setMorph('')}>{morph}</span>}
        <input ref={inputRef} value={value} spellCheck={false} placeholder={mode ? 'C:\\path  (Tab to complete)' : 'Type > for commands'}
          onChange={e => { setValue(e.target.value); setSelected(0) }} onKeyDown={on_key} />
      </div>
      {(menu.length > 0 || listing) && (
        <div className={'palette-list ' + drop} onMouseDown={e => e.preventDefault()}
          ref={el => el?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })}>
          {menu.map((c, i) => (
            <div key={c.id} className={'palette-item' + (i === Math.min(selected, menu.length - 1) ? ' on' : '')}
              onMouseEnter={() => setSelected(i)} onClick={() => choose(c)}>
              <c.icon size={15} /><span>{c.name}</span>
            </div>
          ))}
          {mode && listing && listing.items.map((item, i) => (
            <div key={item.name} className={'palette-item' + (i === at ? ' on' : '')}
              onClick={() => take(listing, item)}>
              <span>{item.name + (item.isDir ? listing.sep : '')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
