import { useEffect, useRef, useState } from 'react'
import { File as FileIcon, Folder, TextCursorInput, Terminal as TerminalIcon, type LucideIcon } from 'lucide-react'
import { list_commands, list_dir, type DirEntry } from '../bridge'

// 명령 팔레트: 입력칸에 '>' 를 치면 명령 목록이 펼쳐지고, 고르면 그 글자가 압축되어 아이콘이 된다.
// 새 명령은 palette_commands 에 한 줄을 더하고 아래 CommandPalette 의 mode 별 처리에 추가한다
export type PaletteCommand = { id: string; name: string; icon: LucideIcon }
export const palette_commands: PaletteCommand[] = [
  { id: 'completion', name: 'Completion', icon: TextCursorInput },
]

type Listing = { dir: string; sep: string; items: DirEntry[] }

type Props = {
  drop: 'down' | 'up'
  get_cwd?: () => Promise<string | null>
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

/** 절대 경로가 아니면 터미널의 현재 폴더를 앞에 붙인다. 현재 폴더를 모르면 null */
function resolve_dir(dir: string, cwd: string | null): string | null {
  if (/^([A-Za-z]:|[\\/])/.test(dir)) return dir
  return cwd ? cwd.replace(/[\\/]+$/, '') + '\\' + dir : null
}
const quote_path = (text: string) => /\s/.test(text) && !/^".*"$/.test(text) ? `"${text}"` : text

/** 입력한 경로를 '폴더 부분'과 '이어 쓰는 이름 부분'으로 나눈다. 폴더 구분자가 없으면 null */
function split_path(value: string): { dir: string; sep: string; prefix: string } | null {
  const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'))
  if (cut < 0) return null
  return { dir: value.slice(0, cut + 1), sep: value[cut], prefix: value.slice(cut + 1) }
}

export function CommandPalette({ drop, get_cwd, on_pick, on_close }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [mode, setMode] = useState<PaletteCommand | null>(null)
  const [morph, setMorph] = useState('')
  const [selected, setSelected] = useState(0)
  const [listing, setListing] = useState<Listing | null>(null)
  const [at, setAt] = useState(-1) // 경로 목록에서 고른 줄 (-1: 아직 고르지 않음)
  const folder = useRef<{ dir: string; items: DirEntry[] } | null>(null)
  const ticket = useRef(0)
  const cwd = useRef<string | null>(null)
  useEffect(() => { void get_cwd?.().then(v => { cwd.current = v }, () => {}) }, [])

  useEffect(() => { inputRef.current?.focus() }, [])

  const rest = value.startsWith('>') ? value.slice(1).trim().toLowerCase() : null
  const menu = mode || rest === null ? [] : palette_commands.filter(c => c.name.toLowerCase().includes(rest))

  // 완성 모드: 입력할 때마다 후보를 보여 주고, 이어 쓰는 글자로 범위를 줄인다. 처음에는 아무것도 고르지 않는다
  // - 구분자(\ /)가 없는 단어: PATH 의 명령 + 터미널 현재 폴더의 폴더
  // - 구분자가 있는 경로: 그 폴더의 항목 (상대 경로는 터미널 현재 폴더 기준)
  useEffect(() => {
    if (mode?.id !== 'completion') return
    const word = value.trim()
    if (!word || /^[A-Za-z]:$/.test(word)) { setListing(null); return }
    const parts = split_path(value) ?? { dir: '', sep: '\\', prefix: value }
    const mine = ++ticket.current
    const show = (items: DirEntry[]) => {
      if (mine !== ticket.current) return
      const found = items.filter(e => e.name.toLowerCase().startsWith(parts.prefix.toLowerCase()))
      setListing(found.length ? { dir: parts.dir, sep: parts.sep, items: found } : null)
      setAt(-1)
    }
    if (parts.dir && folder.current?.dir === parts.dir) { show(folder.current.items); return }
    const base = resolve_dir(parts.dir, cwd.current)
    if (parts.dir) {
      if (base === null) { show([]); return }
      void list_dir(base).catch(() => [] as DirEntry[]).then(items => { folder.current = { dir: parts.dir, items }; show(items) })
      return
    }
    // 단어: 명령과 현재 폴더의 폴더를 섞는다
    const dirs = cwd.current ? list_dir(cwd.current + '\\').catch(() => [] as DirEntry[]) : Promise.resolve([] as DirEntry[])
    void Promise.all([list_commands(parts.prefix).catch(() => [] as string[]), dirs]).then(([names, entries]) => {
      const folders = entries.filter(e => e.isDir)
      const have = new Set(folders.map(e => e.name.toLowerCase()))
      const cmds: DirEntry[] = names.filter(n => !have.has(n.toLowerCase())).slice(0, 150).map(name => ({ name, isDir: false, cmd: true }))
      // 폴더가 명령 사이에 묻히지 않게 폴더를 먼저, 그 뒤에 명령을 이름순으로 둔다
      const by_name = (x: DirEntry, y: DirEntry) => x.name.toLowerCase().localeCompare(y.name.toLowerCase())
      show([...folders.sort(by_name), ...cmds.sort(by_name)])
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
    if (/^[A-Za-z]:$/.test(value)) { setValue(value + '\\'); return }
    if (!listing) return
    if (at >= 0) { take(listing, listing.items[at]); return }
    if (listing.items.length === 1) { take(listing, listing.items[0]); return }
    const prefix = split_path(value)?.prefix ?? value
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
        <input ref={inputRef} value={value} spellCheck={false} placeholder={mode ? 'Command or path  (Tab to complete)' : 'Type > for commands'}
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
              {item.isDir ? <Folder size={15} /> : item.cmd ? <TerminalIcon size={15} /> : <FileIcon size={15} />}<span>{item.name + (item.isDir ? listing.sep : '')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
