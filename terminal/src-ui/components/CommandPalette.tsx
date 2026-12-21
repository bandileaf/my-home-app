import { useEffect, useRef, useState } from 'react'
import { File as FileIcon, FileText, Folder, History as HistoryIcon, TextCursorInput, TextSearch, Terminal as TerminalIcon, type LucideIcon } from 'lucide-react'
import { list_commands, list_dir, list_openable, type DirEntry, type OpenEntry } from '../bridge'

// 명령 팔레트: 입력칸에 '>' 를 치면 명령 목록이 펼쳐지고, 고르면 그 글자가 압축되어 아이콘이 된다.
// 새 명령은 palette_commands 에 한 줄을 더하고 아래 CommandPalette 의 mode 별 처리에 추가한다
export type PaletteCommand = { id: string; name: string; icon: LucideIcon }
export const palette_commands: PaletteCommand[] = [
  { id: 'completion', name: 'Completion', icon: TextCursorInput },
  { id: 'history', name: 'History', icon: HistoryIcon },
  { id: 'open', name: 'Open', icon: FileText },
  { id: 'find', name: 'Find', icon: TextSearch },
]

// Open: 입력한 경로의 폴더 한 곳. dir 는 입력한 모양 그대로의 폴더 경로(끝에 \ 포함, 현재 폴더면 빈 글자), base 는 실제 절대 경로
type OpenList = { dir: string; base: string; filter: string; items: OpenEntry[] }

type Listing = { head: string; quoted: boolean; dir: string; prefix: string; items: DirEntry[] }

type Props = {
  drop: 'down' | 'up'
  get_cwd?: () => Promise<string | null>
  get_history?: () => string[]
  get_words?: () => string[]
  quick_mode?: string // 빠른 팔레트로 열 때의 명령 id (기본 completion)
  quick?: string // 있으면 메뉴 없이 Completion 으로 바로 열고 이 글자를 입력칸에 채운다
  on_open?: (path: string) => void
  on_pick: (text: string) => void
  on_close: () => void
}

/** 수정 시각을 '3m ago' 처럼 짧게 */
function ago(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  if (min < 60 * 24) return `${Math.floor(min / 60)}h ago`
  if (min < 60 * 48) return 'yesterday'
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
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

/** 절대 경로가 아니면 터미널의 현재 폴더를 앞에 붙인다. 현재 폴더를 모르면 null */
function resolve_dir(dir: string, cwd: string | null): string | null {
  if (/^([A-Za-z]:|\\\\)/.test(dir)) return dir
  return cwd ? cwd.replace(/[\\/]+$/, '') + '\\' + dir : null
}

/** 명령줄을 '앞부분(head)'과 '커서가 있는 마지막 낱말(token)'로 나눈다. 따옴표 안의 공백은 낱말을 나누지 않는다 */
function split_line(value: string): { head: string; token: string; quoted: boolean } {
  let quote = false
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"') quote = !quote
    else if (!quote && /\s/.test(value[i])) start = i + 1
  }
  let token = value.slice(start)
  const quoted = token.startsWith('"')
  if (quoted) token = token.slice(1)
  return { head: value.slice(0, start), token: token.replace(/"$/, ''), quoted }
}

/** 경로로 보이는 낱말이면 구분자를 \ 로 통일해서 돌려주고, 아니면 null.
 *  경로: 드라이브(C:), ./ ../ ~, 또는 구분자가 들어 있되 주소(://)나 옵션(-x, /x)이 아닌 것 */
function to_path(token: string): string | null {
  const path = /^([A-Za-z]:|\.\.?(?=[\\/]|$)|~)/.test(token) || /^\\\\/.test(token)
    || (/[\\/]/.test(token) && !token.includes('://') && !/^[-\\/]/.test(token))
  return path ? token.replace(/\//g, '\\') : null
}

/** 터미널에 넣을 글자: 줄 안의 경로 낱말은 Windows 규칙(\)으로 바꾼다 */
function normalize_line(value: string): string {
  let out = ''
  let quote = false
  let word = ''
  const flush = () => {
    const bare = word.replace(/^"/, '').replace(/"$/, '')
    const fixed = to_path(bare)
    out += fixed === null ? word : word.replace(bare, fixed)
    word = ''
  }
  for (const c of value) {
    if (c === '"') quote = !quote
    if (!quote && /\s/.test(c)) { flush(); out += c } else word += c
  }
  flush()
  return out
}

/** 목록에서 고른 항목을 마지막 낱말 자리에 넣은 명령줄. 공백이 있으면 그 낱말만 따옴표로 감싼다 (폴더는 따옴표를 열어 둬서 이어 쓸 수 있다) */
function compose_line(head: string, quoted: boolean, dir: string, name: string, is_dir: boolean): string {
  const token = dir + name + (is_dir ? '\\' : '')
  const quote = quoted || /\s/.test(token)
  return head + (quote ? '"' + token + (is_dir ? '' : '"') : token)
}

export function CommandPalette({ drop, get_cwd, get_history, get_words, quick, quick_mode, on_open, on_pick, on_close }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(quick ?? '')
  const [mode, setMode] = useState<PaletteCommand | null>(() => quick === undefined ? null : palette_commands.find(c => c.id === quick_mode && (c.id !== 'find' || get_words)) ?? palette_commands[0])
  const [morph, setMorph] = useState('')
  const [selected, setSelected] = useState(0)
  const [listing, setListing] = useState<Listing | null>(null)
  const [at, setAt] = useState(-1) // 경로 목록에서 고른 줄 (-1: 아직 고르지 않음)
  const folder = useRef<{ dir: string; items: DirEntry[] } | null>(null)
  const ticket = useRef(0)
  const cwd = useRef<string | null>(null)
  const [cwdLoaded, setCwdLoaded] = useState(false)
  useEffect(() => { void get_cwd?.().then(v => { cwd.current = v }, () => {}).then(() => setCwdLoaded(true)) }, [])

  useEffect(() => { const input = inputRef.current; input?.focus(); input?.setSelectionRange(input.value.length, input.value.length) }, [])

  // History: 열 때의 기록(최근 순)에서 입력한 글자가 들어간 것만 보여 준다
  const [past] = useState(() => get_history?.() ?? [])
  const needle = value.trim().toLowerCase()
  // Open: 입력한 경로의 폴더 한 곳을 보여 준다 (하위를 훑지 않는다). 입력이 실제 폴더면 그 안을, 아니면 마지막 낱말로 상위 폴더의 이름을 거른다
  const [openList, setOpenList] = useState<OpenList | null>(null)
  const openTicket = useRef(0)
  useEffect(() => {
    if (mode?.id !== 'open') return
    const mine = ++openTicket.current
    const typed = value.trim().replace(/^"/, '').replace(/"$/, '').replace(/\//g, '\\')
    const path = /^[A-Za-z]:$/.test(typed) ? typed + '\\' : typed
    const absolute = (dir: string) => dir === '' ? cwd.current : resolve_dir(dir, cwd.current)
    const read = (dir: string, filter: string) => {
      const base = absolute(dir)
      if (base === null) { setOpenList(null); return Promise.resolve(false) }
      return list_openable(base).then(items => {
        if (mine === openTicket.current) { setOpenList({ dir, base, filter: filter.toLowerCase(), items }); setAt(-1) }
        return true
      }, () => false)
    }
    const last = path.lastIndexOf('\\')
    const parent = path.slice(0, last + 1)
    const name = path.slice(last + 1)
    if (path === '' || name === '') { void read(parent, '').then(ok => { if (!ok && mine === openTicket.current) setOpenList(null) }); return }
    // 입력이 실제 폴더이면 그 안을, 아니면 상위 폴더에서 이름이 그 글자로 시작하는 것을
    void read(path + '\\', '').then(ok => ok || read(parent, name)).then(ok => { if (!ok && mine === openTicket.current) setOpenList(null) })
  }, [value, mode, cwdLoaded])
  const open_found = mode?.id === 'open' && openList ? openList.items.filter(e => e.name.toLowerCase().startsWith(openList.filter)).slice(0, 300) : []
  const open_path = (item: OpenEntry) => openList ? openList.base.replace(/[\\/]+$/, '') + '\\' + item.name : ''
  // 폴더면 그 안으로 들어가고(입력칸을 경로로 채움), 파일이면 연다
  const open_item = (item: OpenEntry) => {
    if (!openList) return
    if (item.isDir) { setValue(openList.dir + item.name + '\\'); setAt(-1); inputRef.current?.focus() }
    else on_open?.(open_path(item))
  }
  // Find: 터미널 화면의 단어(최근 출력이 먼저) 중 입력한 글자가 들어간 것만 보여 준다. 터미널에서 열었을 때만 쓸 수 있다
  const [words] = useState(() => get_words?.() ?? [])
  const words_found = mode?.id === 'find' ? words.filter(w => w.toLowerCase().includes(needle)).slice(0, 300) : []
  const past_found = mode?.id === 'history' ? past.filter(c => c.toLowerCase().includes(needle)) : []

  const rest = value.startsWith('>') ? value.slice(1).trim().toLowerCase() : null
  const menu = mode || rest === null ? [] : palette_commands.filter(c => (c.id !== 'find' || get_words) && c.name.toLowerCase().includes(rest))

  // 완성 모드: 입력칸을 명령줄로 보고 커서가 있는 마지막 낱말을 완성한다. 입력할 때마다 후보를 보여 주고 이어 쓰는 글자로 범위를 줄인다.
// 처음에는 아무것도 고르지 않는다
  // - 첫 낱말(구분자 없음): PATH 의 명령 + 터미널 현재 폴더의 폴더
  // - 경로 낱말(C:\ .\ ..\ src\ 등, / 도 받는다): 그 폴더의 항목. 상대 경로는 터미널 현재 폴더 기준
  useEffect(() => {
    if (mode?.id !== 'completion') return
    const { head, token, quoted } = split_line(value)
    const path = to_path(token)
    const first = head.trim() === ''
    const cut = path === null ? -1 : path.lastIndexOf('\\')
    if (!token || (path !== null && cut < 0) || (path === null && !first)) { setListing(null); return }
    const dir = path === null ? '' : path.slice(0, cut + 1)
    const prefix = path === null ? token : path.slice(cut + 1)
    const mine = ++ticket.current
    const show = (items: DirEntry[]) => {
      if (mine !== ticket.current) return
      const found = items.filter(e => e.name.toLowerCase().startsWith(prefix.toLowerCase()))
      setListing(found.length ? { head, quoted, dir, prefix, items: found } : null)
      setAt(-1)
    }
    if (dir) {
      if (folder.current?.dir === dir) { show(folder.current.items); return }
      const base = resolve_dir(dir, cwd.current)
      if (base === null) { show([]); return }
      void list_dir(base).catch(() => [] as DirEntry[]).then(items => { folder.current = { dir, items }; show(items) })
      return
    }
    // 첫 낱말: 명령과 현재 폴더의 폴더를 섞는다
    const dirs = cwd.current ? list_dir(cwd.current + '\\').catch(() => [] as DirEntry[]) : Promise.resolve([] as DirEntry[])
    void Promise.all([list_commands(prefix).catch(() => [] as string[]), dirs]).then(([names, entries]) => {
      const folders = entries.filter(e => e.isDir)
      const have = new Set(folders.map(e => e.name.toLowerCase()))
      const cmds: DirEntry[] = names.filter(n => !have.has(n.toLowerCase())).slice(0, 150).map(name => ({ name, isDir: false, cmd: true }))
      // 폴더가 명령 사이에 묻히지 않게 폴더를 먼저, 그 뒤에 명령을 이름순으로 둔다
      const by_name = (x: DirEntry, y: DirEntry) => x.name.toLowerCase().localeCompare(y.name.toLowerCase())
      show([...folders.sort(by_name), ...cmds.sort(by_name)])
    })
  }, [value, mode, cwdLoaded])

  const choose = (command: PaletteCommand) => {
    setMorph(`> ${command.name}`)
    setMode(command)
    setValue('')
    setListing(null)
    inputRef.current?.focus()
  }

  // 목록에서 고른 항목으로 마지막 낱말을 바꾼다 (폴더면 그 안으로 들어간다)
  const take = (l: Listing, item: DirEntry) => {
    setValue(compose_line(l.head, l.quoted, l.dir, item.name, item.isDir))
    inputRef.current?.focus()
  }

  // 고른 기록으로 입력칸을 채운다 (고쳐서 쓸 수 있다)
  const fill_history = (command: string) => { setValue(command); setAt(-1); inputRef.current?.focus() }

  const complete = () => {
    const { head, token } = split_line(value)
    if (/^[A-Za-z]:$/.test(token)) { setValue(head + token + '\\'); return }
    if (!listing) return
    if (at >= 0) { take(listing, listing.items[at]); return }
    if (listing.items.length === 1) { take(listing, listing.items[0]); return }
    const common = common_prefix(listing.items.map(e => e.name))
    if (common.length > listing.prefix.length) setValue(compose_line(listing.head, listing.quoted, listing.dir, common, false).replace(/"$/, ''))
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
    const history = mode.id === 'history'
    const open = mode.id === 'open'
    const find = mode.id === 'find'
    const count = history ? past_found.length : find ? words_found.length : open ? open_found.length : listing?.items.length ?? 0
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (count) setAt(a => e.key === 'ArrowDown' ? (a + 1) % count : a < 0 ? count - 1 : (a - 1 + count) % count)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      if (find) { if (at >= 0) fill_history(words_found[at]); else if (count === 1) fill_history(words_found[0]); else if (count > 1) setAt(0) }
      else if (open) {
        if (!openList || !open_found.length) return
        const item = at >= 0 ? open_found[at] : open_found.length === 1 ? open_found[0] : null
        if (item) { setValue(openList.dir + item.name + (item.isDir ? '\\' : '')); setAt(-1) }
        else {
          const common = common_prefix(open_found.map(e => e.name))
          if (common.length > openList.filter.length) setValue(openList.dir + common)
        }
      }
      else if (!history) complete()
      else if (at >= 0) fill_history(past_found[at])
      else if (count === 1) fill_history(past_found[0])
      else if (count > 1) setAt(0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (find) { const word = at >= 0 ? words_found[at] : value.trim(); if (word) on_pick(word) }
      else if (open) { const item = open_found[at >= 0 ? at : 0]; if (item) open_item(item) }
      else if (history && at >= 0) fill_history(past_found[at])
      else if (history) { if (value.trim()) on_pick(value.trim()) }
      else if (listing && at >= 0) take(listing, listing.items[at])
      else if (value.trim()) on_pick(normalize_line(value.trim()))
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
        <input ref={inputRef} value={value} spellCheck={false} placeholder={mode?.id === 'find' ? 'Words on screen  (Enter to insert)' : mode?.id === 'open' ? 'Open file  (path, Enter to open)' : mode?.id === 'history' ? 'Search history  (Tab to fill)' : mode ? 'Command or path  (Tab to complete)' : 'Type > for commands'}
          onChange={e => { setValue(e.target.value); setSelected(0); setAt(-1) }} onKeyDown={on_key} />
      </div>
      {(menu.length > 0 || listing || past_found.length > 0 || open_found.length > 0 || words_found.length > 0) && (
        <div className={'palette-list ' + drop} onMouseDown={e => e.preventDefault()}
          ref={el => el?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })}>
          {menu.map((c, i) => (
            <div key={c.id} className={'palette-item' + (i === Math.min(selected, menu.length - 1) ? ' on' : '')}
              onMouseEnter={() => setSelected(i)} onClick={() => choose(c)}>
              <c.icon size={15} /><span>{c.name}</span>
            </div>
          ))}
          {words_found.map((word, i) => (
            <div key={word} className={'palette-item' + (i === at ? ' on' : '')} onClick={() => on_pick(word)}>
              <TextSearch size={15} /><span>{word}</span>
            </div>
          ))}
          {open_found.map((item, i) => (
            <div key={item.name} className={'palette-item' + (i === at ? ' on' : '')} onClick={() => open_item(item)}>
              {item.isDir ? <Folder size={15} /> : <FileText size={15} />}<span>{item.name + (item.isDir ? '\\' : '')}</span>{!item.isDir && <em>{ago(item.modified)}</em>}
            </div>
          ))}
          {past_found.map((command, i) => (
            <div key={command} className={'palette-item' + (i === at ? ' on' : '')} onClick={() => fill_history(command)}>
              <TerminalIcon size={15} /><span>{command}</span>
            </div>
          ))}
          {mode && listing && listing.items.map((item, i) => (
            <div key={item.name} className={'palette-item' + (i === at ? ' on' : '')}
              onClick={() => take(listing, item)}>
              {item.isDir ? <Folder size={15} /> : item.cmd ? <TerminalIcon size={15} /> : <FileIcon size={15} />}<span>{item.name + (item.isDir ? '\\' : '')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
