import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Braces, ChevronRight, Copy, FileJson, FileText, Menu, Plus, Search, Trash2, Undo2 } from 'lucide-react'
import { list_fonts, open_settings_file, pick_path, read_autostart, write_autostart, type FontFamily, type Profile } from '../bridge'
import { clean_extensions, default_settings, json_appearance_keys, json_defaults, json_extensions_default, json_id, json_tab_width_default, json_tab_widths, json_theme_default, list_all_profiles, markdown_appearance_keys, markdown_defaults, md_theme_default, markdown_extensions_default, markdown_id, code_theme_default, resolve_appearance, type Appearance, type CloseOnExit, type QuickPalette, type ProfileOptions, type ProfileSettings, type Settings, busy_styles, type BusyTone } from '../settings'
import { BusyIndicator, busy_labels } from './BusyIndicator'
import { AppearanceEditor } from './AppearanceEditor'
import { IconPicker } from './IconPicker'
import { ProfileIcon } from './ProfileIcon'
import { ChordEditor } from './ChordEditor'
import { actions, resolve_bindings } from '../keybindings'

type Props = {
  settings: Settings
  detected: Profile[]
  on_save: (next: Settings) => Promise<void>
  on_preview: (draft: Settings | null) => void
  external_rev: number // 다른 프로세스가 설정을 바꿔 다시 읽을 때마다 바뀐다. 편집 중인 값은 버리고 새 설정으로 다시 시작한다
}

const action_help: Record<string, string> = {
  nextTab: '바로 오른쪽 탭으로 이동합니다. 마지막 탭에서는 첫 번째 탭으로 돌아갑니다.',
  scrollBottom: '위로 올려 본 화면을 가장 아래로 내립니다. 단독 키는 위로 올렸을 때만 동작하고, 아니면 프로그램에 전달됩니다.',
  clearBuffer: '지금 줄만 남기고 화면과 위로 쌓인 기록을 모두 지웁니다.',
  fontIncrease: '글꼴을 1pt씩 키웁니다. 모든 탭에 적용되고 저장됩니다. 문서 탭에서는 마크다운 글꼴이 바뀝니다.',
  fontDecrease: '글꼴을 1pt씩 줄입니다. 모든 탭에 적용되고 저장됩니다. 문서 탭에서는 마크다운 글꼴이 바뀝니다.',
  fontReset: '글꼴 크기를 기본값으로 되돌립니다. 문서 탭에서는 마크다운 글꼴 크기가 되돌아갑니다.',
  nextMonitor: '창을 다음 모니터로 옮깁니다. 기본 키는 Windows 기능이라 안내로만 표시합니다.',
  prevMonitor: '창을 이전 모니터로 옮깁니다. 기본 키는 Windows 기능이라 안내로만 표시합니다.',
}

type Item = { title: string; description: string; control: ReactNode; below?: ReactNode } // below: 카드 아래에 전체 폭으로 놓는 줄
type Sub = '' | '모양' | '터미널 에뮬레이션' | '고급'

// Windows Terminal 설정과 같은 Segoe Fluent 아이콘
const glyph = (code: string) => <span className="profile-icon segoe" style={{ fontSize: 18, width: 18, height: 18 }}>{code}</span>
const sections = [
  { name: '시작', icon: glyph('\uE755') },
  { name: '상호 작용', icon: glyph('\uE7C9') },
  { name: '모양', icon: glyph('\uE771') },
  { name: '작업', icon: glyph('\uE765') },
]
const add_page = 'add'
const md_page = 'markdown'
const json_page = 'json'

function Toggle({ value, on_change, field }: { value: boolean; on_change: (v: boolean) => void; field?: string }) {
  return (
    <label className="toggle">
      <span>{value ? '켬' : '끔'}</span>
      <input type="checkbox" data-field={field} checked={value} onChange={e => on_change(e.target.checked)} />
      <i />
    </label>
  )
}

// 확장자 목록 입력칸: 쉼표로 이어 쓴다. 입력을 마치면(포커스를 잃거나 Enter) 다듬어서 알린다
function ExtensionsInput({ value, field, on_commit }: { value: string[]; field: string; on_commit: (list: string[]) => void }) {
  const [text, setText] = useState(value.join(', '))
  useEffect(() => { setText(value.join(', ')) }, [value.join(',')])  // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { const list = clean_extensions(text) ?? []; setText(list.join(', ')); on_commit(list) }
  return <input type="text" data-field={field} value={text} spellCheck={false} placeholder="예: md, markdown"
    onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

// 공백 수 선택칸 (2, 4, 8)
function WidthSelect({ value, field, on_pick }: { value: number; field: string; on_pick: (n: number) => void }) {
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

function EnvEditor({ value, on_change }: { value: Record<string, string> | undefined; on_change: (v: Record<string, string> | undefined) => void }) {
  const [text, setText] = useState(() => format_env(value))
  return <textarea rows={4} value={text} placeholder={'이름=값 (한 줄에 하나)'}
    onChange={e => { setText(e.target.value); on_change(parse_env(e.target.value)) }} />
}

function number_or_unset(text: string): number | undefined {
  return text === '' ? undefined : Number(text)
}

export function SettingsPage({ settings, detected, on_save, on_preview, external_rev }: Props) {
  const [draft, setDraft] = useState(settings)
  useEffect(() => { on_preview(draft) }, [draft, on_preview])
  // 저장하지 않고 닫으면 화면을 저장된 값으로 되돌린다
  useEffect(() => () => on_preview(null), [on_preview])
  // Ctrl+= / Ctrl+- 로 바뀐 크기를 편집 중인 값에도 반영한다
  useEffect(() => { setDraft(d => ({ ...d, fontSize: settings.fontSize })) }, [settings.fontSize])
  // 마크다운 도구 줄에서 테마·글꼴·크기를 바꾸면 편집 중인 값에도 반영한다 (나중에 저장할 때 덮어쓰지 않도록)
  const md_saved = JSON.stringify(markdown_appearance_keys.map(k => settings.profiles[markdown_id]?.[k]))
  useEffect(() => {
    const saved = settings.profiles[markdown_id]
    setDraft(d => ({ ...d, profiles: { ...d.profiles, [markdown_id]: { ...d.profiles[markdown_id], ...Object.fromEntries(markdown_appearance_keys.map(k => [k, saved?.[k]])) } } }))
  }, [md_saved])  // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl+= 로 바뀐 JSON 글꼴 크기도 편집 중인 값에 반영한다
  const json_saved = JSON.stringify(json_appearance_keys.map(k => settings.profiles[json_id]?.[k]))
  useEffect(() => {
    const saved = settings.profiles[json_id]
    setDraft(d => ({ ...d, profiles: { ...d.profiles, [json_id]: { ...d.profiles[json_id], ...Object.fromEntries(json_appearance_keys.map(k => [k, saved?.[k]])) } } }))
  }, [json_saved])  // eslint-disable-line react-hooks/exhaustive-deps
  const [revision, setRevision] = useState(0)
  const [autostart, setAutostart] = useState(false)
  const [savedAutostart, setSavedAutostart] = useState(false)
  const [page, setPage] = useState(sections[0].name)
  const [sub, setSub] = useState<Sub>('')
  const [query, setQuery] = useState('')
  const [compact, setCompact] = useState(false)
  const [message, setMessage] = useState('')
  type NavDrag = { id: string; from: number; to: number; dy: number; shift: number; settling: boolean }
  const [navDrag, setNavDrag] = useState<NavDrag | null>(null)
  const stopNavDrag = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stopNavDrag.current?.(), [])

  // 스크롤바는 평소에 숨기고, 스크롤·휠·오른쪽 가장자리에 마우스가 있을 때만 잠시 보인다 (터미널 화면과 같은 방식)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current!
    const timers = new Map<Element, number>()
    const near = new Set<Element>()
    const show = (el: Element, ms: number) => {
      el.classList.add('bar-on')
      window.clearTimeout(timers.get(el))
      timers.set(el, window.setTimeout(() => { if (!near.has(el)) el.classList.remove('bar-on') }, ms))
    }
    const scroller = (t: EventTarget | null) => (t as Element | null)?.closest?.('.settings section, .settings nav') ?? null
    const on_scroll = (e: Event) => { const el = scroller(e.target); if (el) show(el, 1300) }
    const on_wheel = (e: WheelEvent) => { const el = scroller(e.target); if (el) show(el, 1300) }
    const on_move = (e: MouseEvent) => {
      const el = scroller(e.target)
      for (const o of [...near]) if (o !== el) { near.delete(o); show(o, 300) }
      if (!el) return
      const is_near = e.clientX >= el.getBoundingClientRect().right - 28
      if (is_near && !near.has(el)) { near.add(el); show(el, 1500) }
      else if (!is_near && near.has(el)) { near.delete(el); show(el, 500) }
    }
    root.addEventListener('scroll', on_scroll, true)
    root.addEventListener('wheel', on_wheel, { passive: true, capture: true })
    root.addEventListener('mousemove', on_move)
    return () => {
      root.removeEventListener('scroll', on_scroll, true)
      root.removeEventListener('wheel', on_wheel, true)
      root.removeEventListener('mousemove', on_move)
      timers.forEach(t => window.clearTimeout(t))
    }
  }, [])
  const [fonts, setFonts] = useState<FontFamily[]>([])
  useEffect(() => { void list_fonts().then(setFonts, () => {}) }, [])
  const profiles = list_all_profiles(detected, draft)
  const [source, setSource] = useState(profiles[0]?.id ?? '')

  useEffect(() => {
    void read_autostart().then(v => { setAutostart(v); setSavedAutostart(v) }, e => setMessage(String(e)))
  }, [])

  const patch = (change: Partial<Settings>) => { setMessage(''); setDraft(d => ({ ...d, ...change })) }
  const patch_profile = (id: string, change: ProfileSettings) => {
    setMessage('')
    setDraft(d => ({ ...d, profiles: { ...d.profiles, [id]: { ...d.profiles[id], ...change } } }))
  }
  const go = (next: string) => { setPage(next); setSub(''); setQuery('') }

  const add_profile = (copyFrom?: Profile) => {
    const id = crypto.randomUUID()
    let n = profiles.length + 1
    while (profiles.some(p => p.name === `Profile ${n}`)) n++
    let created: ProfileSettings = { custom: true, name: `Profile ${n}`, commandline: '%SystemRoot%\\System32\\cmd.exe' }
    if (copyFrom) {
      const own = draft.profiles[copyFrom.id] ?? {}
      const builtin: Record<string, string> = { powershell: 'powershell.exe', pwsh: 'pwsh.exe', cmd: '%SystemRoot%\\System32\\cmd.exe' }
      created = { ...structuredClone(own), custom: true, hidden: undefined, name: `${copyFrom.name} 복사본`,
        commandline: own.custom ? own.commandline : builtin[copyFrom.id] }
    }
    patch({ profiles: { ...draft.profiles, [id]: created } })
    go(`profile:${id}`)
  }

  const delete_profile = (id: string) => {
    const rest = { ...draft.profiles }
    delete rest[id]
    patch({ profiles: rest, defaultProfile: draft.defaultProfile === id ? (detected[0]?.id ?? '') : draft.defaultProfile })
    go(sections[0].name)
  }

  const save = async () => {
    const broken = Object.entries(draft.profiles).find(([, p]) => p.custom && (!p.name?.trim() || !p.commandline?.trim()))
    if (broken) {
      go(`profile:${broken[0]}`)
      setMessage('이름과 명령줄을 입력해 주세요.')
      return
    }
    try {
      if (autostart !== savedAutostart) {
        await write_autostart(autostart)
        setSavedAutostart(autostart)
      }
      await on_save(draft)
      setMessage('저장했습니다.')
    } catch (e) {
      setMessage(`저장하지 못했습니다: ${e}`)
    }
  }

  const cancel = () => {
    setDraft(settings)
    setAutostart(savedAutostart)
    setRevision(n => n + 1)
    if (page.startsWith('profile:') && !list_all_profiles(detected, settings).some(p => `profile:${p.id}` === page)) go(sections[0].name)
    setMessage('')
  }

  const seenRev = useRef(external_rev)
  useEffect(() => {
    if (seenRev.current === external_rev) return
    seenRev.current = external_rev
    cancel()
    setMessage('다른 창에서 설정이 바뀌어, 편집 중이던 값을 버리고 새 설정을 불러왔습니다.')
  }, [external_rev])  // eslint-disable-line react-hooks/exhaustive-deps

  const browse = (kind: 'folder' | 'program' | 'image', apply: (path: string) => void) => () => {
    void pick_path(kind).then(path => { if (path) apply(path) }, e => setMessage(String(e)))
  }

  const section_items: Record<string, Item[]> = {
    '시작': [
      { title: '기본 프로필', description: "'+' 를 누르면 열리는 프로필입니다.",
        control: (
          <select value={draft.defaultProfile} onChange={e => patch({ defaultProfile: e.target.value })}>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>) },
      { title: '터미널이 시작되는 경우', description: '프로그램을 켰을 때 표시할 항목입니다.',
        control: (
          <select value={draft.startup} onChange={e => patch({ startup: e.target.value as Settings['startup'] })}>
            <option value="default">기본 프로필이 있는 탭 열기</option>
            <option value="none">빈 화면</option>
          </select>) },
      { title: '컴퓨터 시작 시 실행', description: 'Windows 로그인할 때 터미널을 자동으로 시작합니다.',
        control: <Toggle value={autostart} on_change={v => { setMessage(''); setAutostart(v) }} /> },
    ],
    '상호 작용': [
      { title: '선택 시 자동 복사', description: '마우스로 선택한 내용을 바로 클립보드에 복사합니다.',
        control: <Toggle value={draft.copyOnSelect} on_change={v => patch({ copyOnSelect: v })} /> },
      { title: '우클릭 붙여넣기', description: '선택한 내용이 없을 때 우클릭하면 붙여넣습니다.',
        control: <Toggle value={draft.rightClickPaste} on_change={v => patch({ rightClickPaste: v })} /> },
      { title: '작업 중 표시', description: '프로그램이 작업 중일 때 탭 아이콘 옆에 보여 줄 애니메이션입니다. 모든 프로필에 같이 적용됩니다.',
        control: (
          <div className="busy-picker">
            {busy_styles.map(name => (
              <button key={name} data-busy-style={name} title={busy_labels[name]} className={draft.busyStyle === name ? 'selected' : ''}
                onClick={() => patch({ busyStyle: name })}>
                {name === 'off' ? '끔' : <BusyIndicator style={name} tone={draft.busyTone} />}
              </button>
            ))}
          </div>) },
      { title: '작업 중 표시 색 강도', description: '애니메이션 색의 진하기입니다.',
        control: (
          <select data-field="busyTone" value={draft.busyTone} onChange={e => patch({ busyTone: e.target.value as BusyTone })}>
            <option value="normal">기존</option><option value="soft">엷게</option><option value="softer">더 엷게</option>
          </select>) },
    ],
    // 키 조합은 다른 설정과 같이 저장 버튼을 눌러야 적용된다
    '작업': actions.map(a => ({
      title: a.name,
      description: action_help[a.id] ?? '',
      control: <ChordEditor key={`${a.id}-${revision}`} action={a} bindings={resolve_bindings(draft.keybindings)} on_change={next => patch({ keybindings: next })} />,
    })),
  }

  const editing = page.startsWith('profile:') ? page.slice(8) : null
  const target = profiles.find(p => p.id === editing)
  const own: ProfileSettings = editing ? draft.profiles[editing] ?? {} : {}
  const set_option = (change: ProfileOptions) => {
    if (editing) patch_profile(editing, change)
  }

  const cwd_item: Item = { title: '시작 디렉터리', description: '비워 두면 사용자 폴더에서 시작합니다.',
    control: (
      <div className="field">
        <div className="field-row">
          <input type="text" data-field="cwd" disabled={own.inheritCwd} value={own.cwd ?? ''} placeholder="예: D:\Workspace"
            onChange={e => set_option({ cwd: e.target.value || undefined })} />
          <button className="secondary" disabled={own.inheritCwd} onClick={browse('folder', path => set_option({ cwd: path }))}>찾아보기</button>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!own.inheritCwd} onChange={e => set_option({ inheritCwd: e.target.checked || undefined })} />
          상위 프로세스 디렉터리 사용
        </label>
      </div>) }

  const sub_items: Record<Exclude<Sub, '' | '모양'>, Item[]> = {
    '터미널 에뮬레이션': [
      { title: '스크롤 기록', description: '위로 올려 볼 수 있는 줄 수입니다. 비워 두면 10000',
        control: <input type="number" value={own.scrollback ?? ''} placeholder="10000" onChange={e => set_option({ scrollback: number_or_unset(e.target.value) })} /> },
      { title: 'TERM', description: '프로그램에 전달되는 터미널 종류입니다.',
        control: <input type="text" value={own.term ?? ''} placeholder="xterm-256color" onChange={e => set_option({ term: e.target.value || undefined })} /> },
    ],
    '고급': [
      { title: '환경변수', description: '이 프로필로 여는 셸에 추가됩니다. 새로 여는 탭부터 적용됩니다.',
        control: <EnvEditor key={`${editing}-${revision}`} value={own.env} on_change={env => set_option({ env })} /> },
      { title: '프로세스가 종료될 때', description: '명령이 끝났을 때 탭을 어떻게 할지 정합니다.',
        control: (
          <select data-field="closeOnExit" value={own.closeOnExit ?? ''} onChange={e => set_option({ closeOnExit: (e.target.value || undefined) as CloseOnExit | undefined })}>
            <option value="">기본값 사용 (정상 종료일 때만 닫기)</option><option value="auto">정상 종료일 때만 닫기</option><option value="close">항상 탭 닫기</option><option value="keep">항상 화면 유지</option>
          </select>) },
    ],
  }

  const custom = !!own.custom
  const profile_items: Item[] = !editing || !target ? [] : [
    { title: '이름', description: '드롭다운에 표시되는 프로필의 이름입니다.',
      control: <input type="text" data-field="name" disabled={!custom} value={custom ? own.name ?? '' : target.name} onChange={e => patch_profile(editing, { name: e.target.value })} /> },
    ...(custom ? [{ title: '명령줄', description: '실행할 프로그램과 옵션',
      control: (
        <div className="field-row" style={{ width: 420, maxWidth: '100%' }}>
          <input type="text" data-field="commandline" style={{ flex: 1 }} value={own.commandline ?? ''} onChange={e => patch_profile(editing, { commandline: e.target.value })} />
          <button className="secondary" onClick={browse('program', path => patch_profile(editing, { commandline: `"${path}"` }))}>찾아보기</button>
        </div>),
      below: <input type="text" data-field="arguments" style={{ width: '100%', maxWidth: '100%' }} value={own.arguments ?? ''} onChange={e => patch_profile(editing, { arguments: e.target.value || undefined })} /> }] : []),
    cwd_item,
    { title: '프로그램이 보낸 제목 따르기', description: '켜면 실행 중인 프로그램(예: Claude)이 정한 제목이 탭에 표시됩니다.',
      control: <Toggle field="followTitle" value={!!own.followTitle} on_change={v => patch_profile(editing, { followTitle: v || undefined })} /> },
    { title: '탭 색', description: '이 프로필 탭의 배경색입니다.',
      control: (
        <div className="field-row">
          <input type="color" data-field="tabColor" value={own.tabColor ?? '#0c0c0c'} onChange={e => patch_profile(editing, { tabColor: e.target.value })} />
          <button className="secondary" disabled={!own.tabColor} onClick={() => patch_profile(editing, { tabColor: undefined })}>없음</button>
        </div>) },
    { title: '이 프로필을 관리자 권한으로 실행', description: '열 때 Windows 확인 창이 뜨고, 관리자 권한의 새 터미널 창에서 열립니다. 이미 관리자 창이면 그 창에서 열립니다.',
      control: <Toggle field="admin" value={!!own.admin} on_change={v => patch_profile(editing, { admin: v || undefined })} /> },
    { title: '명령 팔레트 사용 (Alt+Space)', description: '기본은 꺼짐입니다. 꺼 두면 이 프로필에서는 앱이 이 키를 쓰지 않고, 실행 중인 프로그램에 그대로 전달합니다. (키 설정에서 바꾼 키도 같습니다)',
      control: <Toggle field="palette" value={own.palette === true} on_change={v => patch_profile(editing, { palette: v ? true : undefined })} /> },
    { title: '빠른 팔레트 (Ctrl+Space)', description: '이 키로 바로 열 모드를 고릅니다. 기본은 사용 안 함이며, 이때 앱이 이 키를 쓰지 않고 프로그램에 그대로 전달합니다.',
      control: (
        <select data-field="quickPalette" value={own.quickPalette ?? 'off'} onChange={e => patch_profile(editing, { quickPalette: e.target.value === 'off' ? undefined : e.target.value as QuickPalette })}>
          <option value="off">사용 안 함</option><option value="completion">자동완성 (Completion)</option><option value="history">History</option><option value="open">Open</option><option value="find">Find</option>
        </select>) },
    { title: '드롭다운에서 프로필 숨기기', description: '새 탭 메뉴에 나타나지 않습니다.',
      control: <Toggle value={!!own.hidden} on_change={v => patch_profile(editing, { hidden: v || undefined })} /> },
  ]

  // 전체 설정의 "모양"
  const global_appearance = (
    <AppearanceEditor fonts={fonts} value={draft}
      is_set={key => key !== 'mdTheme' && key !== 'jsonTheme' && draft[key] !== default_settings[key]}
      on_change={change => patch(change)}
      on_reset={keys => patch(Object.fromEntries(keys.filter(k => k !== 'mdTheme' && k !== 'jsonTheme').map(k => [k, default_settings[k as keyof Appearance]])))} />
  )
  // 프로필의 "모양": 자기 값이 없으면 전체 설정 값을 보여준다
  const scoped_appearance = () => (
    <AppearanceEditor key={`${editing}-${revision}`} fonts={fonts}
      value={resolve_appearance(draft, own)}
      is_set={key => own[key] !== undefined}
      on_change={change => set_option(change)}
      on_reset={keys => set_option(Object.fromEntries(keys.map(k => [k, undefined])) as Partial<Appearance>)} />
  )

  const needle = query.trim().toLowerCase()
  const found = Object.values(section_items).flat().filter(i => (i.title + i.description).toLowerCase().includes(needle))
  const cards = (items: Item[]) => items.map(i => (
    <div className={'card' + (i.below ? ' has-below' : '')} key={i.title}>
      <div className="card-text"><b>{i.title}</b><small>{i.description}</small></div>
      {i.control}
      {i.below && <div style={{ flexBasis: '100%' }}>{i.below}</div>}
    </div>
  ))
  const links = (names: Exclude<Sub, ''>[]) => names.map(name => (
    <button className="card link" key={name} onClick={() => setSub(name)}><span>{name}</span><ChevronRight size={17} /></button>
  ))

  let body: ReactNode
  if (needle) {
    body = <><h1>검색 결과</h1>{cards(found)}{found.length === 0 && <p className="muted">일치하는 설정이 없습니다.</p>}</>
  } else if (page === add_page) {
    body = (
      <>
        <h1>새 프로필 추가</h1>
        <button className="primary action" onClick={() => add_profile()}><Plus size={17} />새 빈 프로필</button>
        <div className="card spaced">
          <div className="card-text"><b>프로필 복제</b></div>
          <select value={source} onChange={e => setSource(e.target.value)}>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <button className="primary action" onClick={() => { const p = profiles.find(p => p.id === source) ?? profiles[0]; if (p) add_profile(p) }}><Copy size={16} />중복</button>
      </>)
  } else if (page === md_page) {
    const md_own: ProfileSettings = draft.profiles[markdown_id] ?? {}
    body = (
      <>
        <h1>마크다운</h1>
        {cards([{ title: '시작할 때 도구 줄 고정', description: '끄면 도구 줄을 숨겨 두고, 문서 위쪽에 마우스를 올릴 때만 나타납니다.',
          control: <Toggle value={md_own.pinToolbar !== false} on_change={v => patch_profile(markdown_id, { pinToolbar: v ? undefined : false })} /> },
        { title: '여는 확장자', description: '이 확장자의 파일을 마크다운 미리보기로 엽니다. 쉼표로 이어 쓰며, 끌어다 놓기·실행 인수·명령 팔레트의 Open 에 같이 쓰입니다.',
          control: <ExtensionsInput field="markdown-extensions" value={md_own.extensions ?? markdown_extensions_default}
            on_commit={list => patch_profile(markdown_id, { extensions: list })} /> }])}
        <AppearanceEditor key={`md-${revision}`} fonts={fonts} markdown
          value={resolve_appearance(markdown_defaults, md_own)}
          md_theme={md_own.mdTheme ?? md_theme_default}
          on_md_theme={name => patch_profile(markdown_id, { mdTheme: name === md_theme_default ? undefined : name })}
          code_theme={md_own.codeTheme ?? code_theme_default}
          on_code_theme={name => patch_profile(markdown_id, { codeTheme: name === code_theme_default ? undefined : name })}
          is_set={key => md_own[key] !== undefined}
          on_change={change => patch_profile(markdown_id, change)}
          on_reset={keys => patch_profile(markdown_id, Object.fromEntries(keys.map(k => [k, undefined])) as Partial<Appearance>)} />
      </>)
  } else if (page === json_page) {
    const json_own: ProfileSettings = draft.profiles[json_id] ?? {}
    body = (
      <>
        <h1>JSON</h1>
        {cards([
          { title: '시작할 때 도구 줄 고정', description: '끄면 도구 줄을 숨겨 두고, 편집기 위쪽에 마우스를 올릴 때만 나타납니다.',
            control: <Toggle value={json_own.pinToolbar !== false} on_change={v => patch_profile(json_id, { pinToolbar: v ? undefined : false })} /> },
          { title: '탭을 공백으로 바꾸기', description: '켜면 파일을 열 때와 저장할 때 문서의 탭 글자를 모두 오른쪽 칸 수(2, 4, 8)의 공백으로 바꾸고, Tab 키도 공백을 넣습니다. 바뀐 내용은 저장하지 않은 변경으로 표시됩니다.',
            control: (
              <div className="tab-spaces">
                {json_own.tabToSpaces !== false && <WidthSelect field="tab-width" value={json_own.tabWidth ?? json_tab_width_default} on_pick={n => patch_profile(json_id, { tabWidth: n === json_tab_width_default ? undefined : n })} />}
                <Toggle field="tab-to-spaces" value={json_own.tabToSpaces !== false} on_change={v => patch_profile(json_id, { tabToSpaces: v ? undefined : false })} />
              </div>
            ) },
          { title: '파일 끝 공백 지우기', description: '켜면 파일을 열 때와 저장할 때 파일 맨 끝의 공백·탭·빈 줄·줄바꿈을 모두 지웁니다.',
            control: <Toggle field="trim-end" value={json_own.trimEnd !== false} on_change={v => patch_profile(json_id, { trimEnd: v ? undefined : false })} /> },
          { title: 'JSON 확장자', description: '이 확장자의 파일을 JSON 편집기(Beautify, Minify, 접기, 문법 검사)로 엽니다. 값이 하나인 파일도, 한 줄에 하나씩 이어진 파일(.jsonl 등)도 같은 방식으로 다룹니다. 쉼표로 이어 쓰며, 끌어다 놓기·실행 인수·명령 팔레트의 Open 에 같이 쓰입니다.',
            control: <ExtensionsInput field="json-extensions" value={json_own.extensions ?? json_extensions_default}
              on_commit={list => patch_profile(json_id, { extensions: list })} /> },
        ])}
        <AppearanceEditor key={`json-${revision}`} fonts={fonts} json
          value={resolve_appearance(json_defaults, json_own)}
          json_theme={json_own.jsonTheme ?? json_theme_default}
          on_json_theme={name => patch_profile(json_id, { jsonTheme: name === json_theme_default ? undefined : name })}
          is_set={key => json_own[key] !== undefined}
          on_change={change => patch_profile(json_id, change)}
          on_reset={keys => patch_profile(json_id, Object.fromEntries(keys.map(k => [k, undefined])) as Partial<Appearance>)} />
      </>)
  } else if (editing !== null) {
    const heading = custom ? own.name || '이름 없음' : target?.name
    body = sub ? (
      <>
        <h1><button className="crumb" onClick={() => setSub('')}>{heading}</button> <ChevronRight size={18} /> {sub}</h1>
        {sub === '모양' ? scoped_appearance() : cards(sub_items[sub])}
      </>
    ) : (
      <>
        <h1>{heading}</h1>
        {editing && target && <>
          {cards(profile_items.slice(0, custom ? 3 : 2))}
          <IconPicker key={`${editing}-${revision}`} profileId={editing} value={own.icon}
            on_change={icon => patch_profile(editing, { icon })}
            on_browse={browse('image', path => patch_profile(editing, { icon: path }))} />
          {cards(profile_items.slice(custom ? 3 : 2))}
        </>}
        <h2>추가 설정</h2>
        {links(['모양', '터미널 에뮬레이션', '고급'])}
        {custom && <button className="danger action" onClick={() => delete_profile(editing)}><Trash2 size={16} />프로필 삭제</button>}
      </>)
  } else {
    const bound = resolve_bindings(draft.keybindings)
    const keys_changed = actions.some(a => bound[a.id] !== a.fallback)
    const reset_all = page === '작업' && (
      <button className="secondary action" data-field="keys-reset-all" disabled={!keys_changed}
        title="모든 동작의 키를 기본값으로 되돌립니다 (저장 전까지는 취소할 수 있습니다)"
        onClick={() => { patch({ keybindings: {} }); setRevision(r => r + 1) }}><Undo2 size={16} />모두 기본값으로 되돌리기</button>
    )
    body = <><h1>{page}</h1>{page === '모양' ? global_appearance : cards(section_items[page] ?? [])}{reset_all}</>
  }

  // 왼쪽 메뉴의 프로필 항목을 끌어서 순서를 바꾼다 (탭 이동과 같은 방식: 끌려 다니다가 이웃의 절반을 넘으면 자리가 바뀐다)
  const start_nav_drag = (e: React.PointerEvent, id: string) => {
    suppressClick.current = false
    if (e.button !== 0 || stopNavDrag.current) return
    const rects = [...(e.currentTarget.parentElement?.querySelectorAll('.nav-item[data-profile]') ?? [])].map(n => n.getBoundingClientRect())
    const from = profiles.findIndex(p => p.id === id)
    const self = rects[from]
    if (!self || rects.length < 2) return
    const gap = rects[1].top - rects[0].bottom
    const shift = self.height + gap
    const startY = e.clientY
    let state: NavDrag | null = null
    let timer = 0
    const on_move = (ev: PointerEvent) => {
      const raw = ev.clientY - startY
      if (!state && Math.abs(raw) < 5) return
      suppressClick.current = true
      const dy = Math.min(Math.max(raw, rects[0].top - self.top), rects[rects.length - 1].bottom - self.bottom)
      let to = from
      rects.forEach((r, i) => {
        const middle = r.top + r.height / 2
        if (i > from && self.bottom + dy > middle) to = Math.max(to, i)
        if (i < from && self.top + dy < middle) to = Math.min(to, i)
      })
      state = { id, from, to, dy, shift, settling: false }
      setNavDrag(state)
    }
    const detach = () => {
      window.removeEventListener('pointermove', on_move)
      window.removeEventListener('pointerup', on_up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', on_key, true)
    }
    const finish = () => { detach(); window.clearTimeout(timer); stopNavDrag.current = null; setNavDrag(null) }
    const cancel = () => finish()
    const on_key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish() } }
    const on_up = () => {
      detach()
      if (!state) { finish(); return }
      const { to } = state
      const settle = to > from ? rects[to].bottom - self.bottom : to < from ? rects[to].top - self.top : 0
      setNavDrag({ ...state, dy: settle, settling: true })
      timer = window.setTimeout(() => {
        finish()
        if (to !== from) {
          const ids = profiles.map(p => p.id)
          ids.splice(to, 0, ids.splice(from, 1)[0])
          patch({ profileOrder: ids })
        }
      }, 180)
    }
    window.addEventListener('pointermove', on_move)
    window.addEventListener('pointerup', on_up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', on_key, true)
    stopNavDrag.current = finish
  }

  const nav_item = (key: string, label: string, icon: ReactNode, profileIndex = -1) => {
    let style: React.CSSProperties | undefined
    if (navDrag && profileIndex >= 0) {
      if (profiles[profileIndex].id === navDrag.id) {
        style = { transform: `translateY(${navDrag.dy}px)`, zIndex: 2, position: 'relative', background: '#3a3a3a',
          transition: navDrag.settling ? 'transform 180ms ease' : 'none' }
      } else {
        let move = 0
        if (profileIndex > navDrag.from && profileIndex <= navDrag.to) move = -navDrag.shift
        if (profileIndex < navDrag.from && profileIndex >= navDrag.to) move = navDrag.shift
        style = { transform: `translateY(${move}px)`, transition: 'transform 180ms ease' }
      }
    }
    return (
    <button key={key} title={label} data-page={key} style={style}
      data-profile={profileIndex >= 0 ? profiles[profileIndex].id : undefined}
      onPointerDown={profileIndex >= 0 ? e => start_nav_drag(e, profiles[profileIndex].id) : undefined}
      className={'nav-item' + (!needle && key === page ? ' on' : '')}
      onClick={() => { if (suppressClick.current) { suppressClick.current = false; return } go(key) }}>
      {icon}{!compact && <span>{label}</span>}
    </button>
    )
  }

  return (
    <div ref={rootRef} className={'settings' + (compact ? ' compact' : '')}>
      <div className="settings-main">
        <nav>
          <button className="nav-toggle" title="메뉴" onClick={() => setCompact(v => !v)}><Menu size={20} /></button>
          {!compact && (
            <div className="settings-search">
              <input type="text" value={query} placeholder="설정 검색" onChange={e => setQuery(e.target.value)} />
              <Search size={15} />
            </div>
          )}
          {sections.map(s => nav_item(s.name, s.name, s.icon))}
          {!compact && <div className="nav-group">프로필</div>}
          {profiles.map((p, i) => nav_item(`profile:${p.id}`, p.name, <ProfileIcon id={p.id} icon={draft.profiles[p.id]?.icon} admin={draft.profiles[p.id]?.admin} size={18} />, i))}
          {nav_item(md_page, '마크다운', <FileText size={18} />)}
          {nav_item(json_page, 'JSON', <Braces size={18} />)}
          {nav_item(add_page, '새 프로필 추가', <Plus size={18} />)}
        </nav>
        <section>{body}</section>
      </div>
      <footer>
        <button className="json-link" onClick={() => void open_settings_file().catch(e => setMessage(String(e)))}>
          <FileJson size={18} /><span>Json 파일 열기</span>
        </button>
        <span className="message">{message}</span>
        <button className="primary" onClick={() => void save()}>저장</button>
        <button className="secondary" onClick={cancel}>변경 내용 취소</button>
      </footer>
    </div>
  )
}
